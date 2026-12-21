import { spawn, execFile } from 'node:child_process'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync
} from 'node:fs'
import { createServer } from 'node:http'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { loadHubToken } from '../src/mcp-hub-state.mjs'
import { createHubLogger, captureHubStderr, redactHubLog } from '../src/mcp-hub-log.mjs'

const execFileAsync = promisify(execFile)

const DEFAULT_HOST = '127.0.0.1'
const MAX_BODY_BYTES = 1024 * 1024
const DEFAULT_RPC_TIMEOUT_MS = 120_000
const DEFAULT_IDLE_CHECK_MS = 10_000
const DEFAULT_SENTINEL_INTERVAL_MS = 250
const DEFAULT_WORKER_GRACE_MS = 4000
const DEFAULT_BACKOFF_MS = [200, 1000, 5000]
const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2024-10-07',
  '2024-11-05',
  '2025-03-26',
  '2025-06-18',
  '2025-11-25'
])
const LOCAL_HOST_RE = /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/i
const CLIENT_EXECUTABLES = new Set(['claude.exe', 'codex.exe', 'agy.exe'])
const SYNC_SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4))

function sleepSync(ms) {
  Atomics.wait(SYNC_SLEEP_BUFFER, 0, 0, ms)
}

function safeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false
  const a = Buffer.from(left, 'utf8')
  const b = Buffer.from(right, 'utf8')
  if (a.length !== b.length || a.length === 0) return false
  return timingSafeEqual(a, b)
}

function isPidAliveDefault(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function writeFileAtomicSync(targetPath, content, mode = 0o600) {
  const dir = dirname(targetPath)
  mkdirSync(dir, { recursive: true })
  const tempPath = join(dir, `.omtc-hub-${randomUUID()}.tmp`)
  const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8')
  let fd
  try {
    fd = openSync(tempPath, 'wx', mode)
    let offset = 0
    while (offset < data.length) {
      offset += writeSync(fd, data, offset, data.length - offset)
    }
    closeSync(fd)
    fd = undefined
    for (let attempt = 0; ; attempt++) {
      try {
        renameSync(tempPath, targetPath)
        return
      } catch (error) {
        const code = error?.code
        if (process.platform !== 'win32' || attempt >= 3 || (code !== 'EBUSY' && code !== 'EPERM')) {
          throw error
        }
        sleepSync(40)
      }
    }
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd) } catch {}
    }
    try { unlinkSync(tempPath) } catch {}
  }
}

function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

function splitLinesWithOffsets(body) {
  const lines = []
  let offset = 0
  for (const raw of body.split(/(?<=\n)/)) {
    lines.push({
      raw,
      content: raw.replace(/\r?\n$/, ''),
      start: offset,
      end: offset + raw.length
    })
    offset += raw.length
  }
  return lines
}

function stripTomlComment(line) {
  let quote = ''
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (quote) {
      if (ch === '\\' && quote[0] === '"') i++
      else if (line.startsWith(quote, i)) {
        i += quote.length - 1
        quote = ''
      }
    } else if (ch === '#') {
      return line.slice(0, i)
    } else if (ch === '"' || ch === "'") {
      const triple = ch.repeat(3)
      quote = line.startsWith(triple, i) ? triple : ch
      i += quote.length - 1
    }
  }
  return line
}

function parseTomlHeaderSegments(content) {
  const trimmed = stripTomlComment(content).trim()
  if (!trimmed.startsWith('[') || trimmed.startsWith('[[')) return null
  if (!trimmed.endsWith(']')) return null
  const inner = trimmed.slice(1, -1).trim()
  if (!inner) return null
  const segments = []
  let i = 0
  while (i < inner.length) {
    while (i < inner.length && (inner[i] === ' ' || inner[i] === '\t')) i++
    if (i >= inner.length) break
    const ch = inner[i]
    if (ch === '"' || ch === "'") {
      const q = ch
      i++
      let value = ''
      while (i < inner.length) {
        const cur = inner[i]
        if (q === '"' && cur === '\\') {
          const next = inner[i + 1] ?? ''
          if (next === 'n') value += '\n'
          else if (next === 'r') value += '\r'
          else if (next === 't') value += '\t'
          else value += next
          i += 2
          continue
        }
        if (cur === q) {
          i++
          break
        }
        value += cur
        i++
      }
      segments.push(value)
    } else {
      let value = ''
      while (i < inner.length && inner[i] !== '.' && inner[i] !== ' ' && inner[i] !== '\t') {
        value += inner[i]
        i++
      }
      if (!value) return null
      segments.push(value)
    }
    while (i < inner.length && (inner[i] === ' ' || inner[i] === '\t')) i++
    if (i < inner.length) {
      if (inner[i] !== '.') return null
      i++
    }
  }
  return segments.length ? segments : null
}

function advanceTomlScannerState(content, state) {
  for (let i = 0; i < content.length; i++) {
    const ch = content[i]
    if (state.quote) {
      if (ch === '\\' && state.quote[0] === '"') {
        i++
      } else if (content.startsWith(state.quote, i)) {
        i += state.quote.length - 1
        if (state.quote.length === 3) {
          while (content[i + 1] === ch) i++
        }
        state.quote = ''
      }
    } else if (ch === '#') {
      break
    } else if (ch === '"' || ch === "'") {
      const triple = ch.repeat(3)
      state.quote = content.startsWith(triple, i) ? triple : ch
      i += state.quote.length - 1
    } else if (ch === '[') {
      state.depth++
    } else if (ch === ']') {
      state.depth = Math.max(0, state.depth - 1)
    }
  }
}

function findTomlServerSpans(body, serverKey) {
  const lines = splitLinesWithOffsets(body)
  const sections = []
  const state = { depth: 0, quote: '' }
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    if (state.depth === 0 && !state.quote) {
      const trimmed = line.content.trimStart()
      if (trimmed.startsWith('[')) {
        const segments = parseTomlHeaderSegments(trimmed)
        sections.push({
          lineIndex: idx,
          start: line.start,
          segments
        })
      }
    }
    advanceTomlScannerState(line.content, state)
  }

  const spans = []
  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx]
    if (!sec.segments || sec.segments[0] !== 'mcp_servers' || sec.segments[1] !== serverKey) {
      continue
    }
    const endLineExclusive = sIdx + 1 < sections.length ? sections[sIdx + 1].lineIndex : lines.length
    let contentEndLine = endLineExclusive
    while (contentEndLine > sec.lineIndex + 1) {
      const prev = lines[contentEndLine - 1].content.trim()
      if (prev === '') {
        contentEndLine--
      } else {
        break
      }
    }
    // Preserve comment lines immediately preceding the next section when separated by a blank line.
    if (sIdx + 1 < sections.length && contentEndLine > sec.lineIndex + 1) {
      let probe = contentEndLine
      while (probe > sec.lineIndex + 1 && lines[probe - 1].content.trim().startsWith('#')) {
        probe--
      }
      if (probe < contentEndLine && probe > sec.lineIndex + 1 && lines[probe - 1].content.trim() === '') {
        contentEndLine = probe
        while (contentEndLine > sec.lineIndex + 1 && lines[contentEndLine - 1].content.trim() === '') {
          contentEndLine--
        }
      }
    }
    const endOffset = contentEndLine < lines.length ? lines[contentEndLine].start : body.length
    spans.push({ start: sec.start, end: endOffset })
  }

  const merged = []
  for (const span of spans) {
    const last = merged[merged.length - 1]
    if (last) {
      const gap = body.slice(last.end, span.start)
      if (/^[ \t\r\n]*$/.test(gap)) {
        last.end = span.end
        continue
      }
    }
    merged.push({ ...span })
  }
  return merged
}

function patchCodexServerBlockInTomlText(rawText, serverKey, replacementBlock) {
  const bom = rawText.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = rawText.slice(bom.length)
  const eol = detectEol(body)
  const normalizedReplacement = replacementBlock
    ? replacementBlock.replace(/\r?\n/g, eol)
    : ''
  const spans = findTomlServerSpans(body, serverKey)

  if (!spans.length) {
    if (!normalizedReplacement) return rawText
    const trimmedTail = body.replace(/[ \t\r\n]+$/, '')
    const sep = trimmedTail.length ? eol + eol : ''
    const suffix = normalizedReplacement.endsWith(eol) ? normalizedReplacement : normalizedReplacement + eol
    return bom + trimmedTail + sep + suffix
  }

  const first = spans[0]
  let out = body.slice(0, first.start)
  let cursor = first.start
  for (let i = 0; i < spans.length; i++) {
    const span = spans[i]
    if (i > 0) {
      out += body.slice(cursor, span.start)
    }
    if (i === 0 && normalizedReplacement) {
      const hasAfter = span.end < body.length || spans.length > 1
      let block = normalizedReplacement
      if (hasAfter && !block.endsWith('\n')) block += eol
      out += block
    }
    cursor = span.end
  }
  out += body.slice(cursor)

  if (!normalizedReplacement) {
    out = out.replace(/(\r?\n){3,}/g, eol + eol).replace(/^\r?\n+/, '')
    if (out && !out.endsWith('\n')) out += eol
  }
  return bom + out
}

function detectJsonIndent(body) {
  const match = /^([ \t]+)"/m.exec(body)
  return match ? match[1] : '  '
}

export function restoreLedgerToNativeSync(ledgerPath) {
  if (!ledgerPath || !existsSync(ledgerPath)) {
    return { ok: true, restoredFiles: 0, restoredEntries: 0, errors: [] }
  }
  let ledger
  try {
    const raw = readFileSync(ledgerPath, 'utf8').replace(/^\uFEFF/, '')
    if (!raw.trim()) return { ok: true, restoredFiles: 0, restoredEntries: 0, errors: [] }
    ledger = JSON.parse(raw)
  } catch (error) {
    return {
      ok: false,
      restoredFiles: 0,
      restoredEntries: 0,
      errors: [`读取备份账本失败: ${error?.message ?? String(error)}`]
    }
  }

  const entries = Array.isArray(ledger?.entries) ? ledger.entries : []
  if ((ledger?.state === 'native' && entries.length === 0) || entries.length === 0) {
    return { ok: true, restoredFiles: 0, restoredEntries: 0, errors: [] }
  }

  const byFile = new Map()
  for (const entry of entries) {
    if (!entry || typeof entry.configPath !== 'string' || !entry.configPath) continue
    const list = byFile.get(entry.configPath) ?? []
    list.push(entry)
    byFile.set(entry.configPath, list)
  }

  let restoredFiles = 0
  let restoredEntries = 0
  const errors = []
  const failedEntries = []

  for (const [configPath, fileEntries] of byFile) {
    try {
      if (!existsSync(configPath)) {
        restoredEntries += fileEntries.length
        continue
      }
      const stat = lstatSync(configPath)
      if (!stat.isFile()) {
        errors.push(`目标配置不是普通文件: ${configPath}`)
        failedEntries.push(...fileEntries)
        continue
      }
      const rawBytes = readFileSync(configPath)
      const rawText = rawBytes.toString('utf8')
      const format = fileEntries[0]?.format === 'toml' ? 'toml' : 'json'

      if (format === 'toml') {
        let nextText = rawText
        for (const entry of fileEntries) {
          const replacement = entry.existed ? (entry.originalTomlBlock ?? '') : ''
          nextText = patchCodexServerBlockInTomlText(nextText, entry.serverKey, replacement)
        }
        if (nextText !== rawText) {
          writeFileAtomicSync(configPath, Buffer.from(nextText, 'utf8'), stat.mode)
        }
        restoredFiles++
        restoredEntries += fileEntries.length
        continue
      }

      const bom = rawText.startsWith('\uFEFF') ? '\uFEFF' : ''
      const body = rawText.slice(bom.length)
      const eol = detectEol(body)
      const trimmed = body.trim()
      if (!trimmed) {
        restoredEntries += fileEntries.length
        continue
      }
      const doc = JSON.parse(trimmed)
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
        errors.push(`JSON 配置根对象无效: ${configPath}`)
        failedEntries.push(...fileEntries)
        continue
      }

      let mutated = false
      for (const entry of fileEntries) {
        let container
        if (entry.jsonContainer === 'project' && entry.projectKey) {
          const projects = doc.projects && typeof doc.projects === 'object' ? doc.projects : null
          const proj = projects && projects[entry.projectKey] && typeof projects[entry.projectKey] === 'object'
            ? projects[entry.projectKey]
            : null
          if (proj) {
            if (!proj.mcpServers || typeof proj.mcpServers !== 'object') {
              if (!entry.existed) continue
              proj.mcpServers = {}
            }
            container = proj.mcpServers
          }
        } else {
          if (!doc.mcpServers || typeof doc.mcpServers !== 'object') {
            if (!entry.existed) continue
            doc.mcpServers = {}
          }
          container = doc.mcpServers
        }
        if (!container) continue

        if (entry.existed && entry.originalJsonValue !== undefined) {
          container[entry.serverKey] = structuredClone(entry.originalJsonValue)
          mutated = true
        } else if (Object.hasOwn(container, entry.serverKey)) {
          delete container[entry.serverKey]
          mutated = true
        }
      }

      if (mutated) {
        const indent = detectJsonIndent(body)
        const trailing = body.endsWith('\n') ? eol : ''
        const serialized = JSON.stringify(doc, null, indent).replace(/\n/g, eol) + trailing
        writeFileAtomicSync(configPath, Buffer.from(bom + serialized, 'utf8'), stat.mode)
      }
      restoredFiles++
      restoredEntries += fileEntries.length
    } catch (error) {
      errors.push(`回滚 ${configPath} 失败: ${error?.message ?? String(error)}`)
      failedEntries.push(...fileEntries)
    }
  }

  try {
    const nextLedger = {
      version: 1,
      state: failedEntries.length ? 'rolling_back' : 'native',
      port: ledger?.port ?? 18971,
      updatedAt: Date.now(),
      entries: failedEntries
    }
    writeFileAtomicSync(ledgerPath, JSON.stringify(nextLedger, null, 2) + '\n')
  } catch (error) {
    errors.push(`更新账本状态失败: ${error?.message ?? String(error)}`)
  }

  return {
    ok: errors.length === 0,
    restoredFiles,
    restoredEntries,
    errors
  }
}

async function defaultHasLiveClients() {
  if (process.platform !== 'win32') return true
  try {
    const { stdout } = await execFileAsync('tasklist.exe', ['/FO', 'CSV', '/NH'], {
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 2 * 1024 * 1024
    })
    for (const line of stdout.split(/\r?\n/)) {
      const match = /^"([^"]+)"/.exec(line.trim())
      if (match && CLIENT_EXECUTABLES.has(match[1].toLowerCase())) {
        return true
      }
    }
    return false
  } catch {
    // Fail-closed: if tasklist fails, assume clients may still be alive.
    return true
  }
}

function readRequestBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = []
    let total = 0
    let done = false
    req.on('data', chunk => {
      if (done) return
      total += chunk.length
      if (total > limit) {
        done = true
        rejectBody(Object.assign(new Error('payload_too_large'), { statusCode: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (done) return
      done = true
      resolveBody(Buffer.concat(chunks).toString('utf8'))
    })
    req.on('error', err => {
      if (done) return
      done = true
      rejectBody(err)
    })
  })
}

function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.destroyed || res.writableEnded || res.headersSent) return
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  })
  res.end(JSON.stringify(payload))
}

function sendSseSingle(res, payload, extraHeaders = {}) {
  if (res.destroyed || res.writableEnded || res.headersSent) return
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-store',
    Connection: 'keep-alive',
    ...extraHeaders
  })
  res.end(`event: message\ndata: ${JSON.stringify(payload)}\n\n`)
}

function parseBearerToken(headerValue) {
  if (typeof headerValue !== 'string') return null
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim())
  return match ? match[1].trim() : null
}

function cloneResultWithClientProtocol(cachedResult, requestedVersion) {
  if (!cachedResult || typeof cachedResult !== 'object') return cachedResult
  if (typeof requestedVersion === 'string' && SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)) {
    return { ...cachedResult, protocolVersion: requestedVersion }
  }
  return cachedResult
}

export function createMcpHubServer(options = {}) {
  const host = DEFAULT_HOST
  const requestedPort = Number.isInteger(options.port) ? options.port : 18971
  const dataDir = options.dataDir || (options.lockPath ? dirname(options.lockPath) : options.ledgerPath ? dirname(options.ledgerPath) : null)
  const capabilityToken = options.token || (dataDir ? loadHubToken(dataDir, options.legacyDir, options.ledgerPath, options.lockPath) : randomBytes(24).toString('hex'))
  const adminToken = options.adminToken || randomBytes(24).toString('hex')
  let ledgerPath = options.ledgerPath || null
  let lockPath = options.lockPath || null
  let log = createHubLogger(options.logPath || (dataDir ? join(dataDir, 'mcp-hub.log') : null), [capabilityToken, adminToken])
  const orcaPid = Number.isSafeInteger(options.orcaPid) && options.orcaPid > 0 ? options.orcaPid : null
  const now = options.now || (() => Date.now())
  const isPidAlive = options.isPidAlive || isPidAliveDefault
  const hasLiveClients = options.hasLiveClients || defaultHasLiveClients
  const sentinelIntervalMs = Number.isFinite(options.sentinelIntervalMs) && options.sentinelIntervalMs >= 20
    ? options.sentinelIntervalMs
    : DEFAULT_SENTINEL_INTERVAL_MS
  const idleCheckIntervalMs = Number.isFinite(options.idleCheckIntervalMs) && options.idleCheckIntervalMs >= 20
    ? options.idleCheckIntervalMs
    : DEFAULT_IDLE_CHECK_MS
  const workerGraceMs = Number.isFinite(options.workerGraceMs) && options.workerGraceMs >= 20
    ? options.workerGraceMs
    : DEFAULT_WORKER_GRACE_MS
  const rpcTimeoutMs = Number.isFinite(options.rpcTimeoutMs) && options.rpcTimeoutMs >= 100
    ? options.rpcTimeoutMs
    : DEFAULT_RPC_TIMEOUT_MS
  const backoffScheduleMs = Array.isArray(options.backoffScheduleMs) && options.backoffScheduleMs.length
    ? options.backoffScheduleMs
    : DEFAULT_BACKOFF_MS
  const exitOnShutdown = options.exitOnShutdown === true

  let idleMinutes = Number.isFinite(options.idleMinutes) && options.idleMinutes > 0
    ? options.idleMinutes
    : 15
  let idleTimeoutMs = Number.isFinite(options.idleTimeoutMs) && options.idleTimeoutMs > 0
    ? options.idleTimeoutMs
    : idleMinutes * 60_000

  let actualPort = requestedPort
  let closed = false
  let closing = false
  let closingPromise = null
  let workerGraceTimer = null
  let sentinelTimer = null
  let idleTimer = null
  let checkingIdleClients = false
  let globalMuxSeq = 0

  /** @type {Map<string, any>} */
  const pool = new Map()
  const children = new Set()
  const sockets = new Set()

  function createEntry(spec) {
    return {
      id: spec.id,
      command: spec.command,
      args: Array.isArray(spec.args) ? spec.args.map(String) : [],
      env: spec.env && typeof spec.env === 'object' ? { ...spec.env } : {},
      cwd: typeof spec.cwd === 'string' && spec.cwd.trim() ? spec.cwd : undefined,
      enabled: spec.enabled !== false,
      state: 'shared_hibernated',
      child: null,
      pid: null,
      pending: new Map(),
      initPromise: null,
      initResult: null,
      toolsCache: null,
      inFlightRequests: 0,
      totalRoutedRequests: 0,
      lastRpcAt: null,
      consecutiveCrashes: 0,
      nextRetryAt: 0,
      stdoutBuffer: Buffer.alloc(0),
      stdoutBodySize: null,
      sseClients: new Map(),
      sessions: new Set()
    }
  }

  function syncPool(servers) {
    const nextIds = new Set()
    for (const spec of Array.isArray(servers) ? servers : []) {
      if (!spec || typeof spec.id !== 'string' || !spec.id.trim()) continue
      const id = spec.id.trim()
      nextIds.add(id)
      const prev = pool.get(id)
      if (!prev) {
        pool.set(id, createEntry({ ...spec, id }))
        continue
      }
      const nextArgs = Array.isArray(spec.args) ? spec.args.map(String) : []
      const nextEnv = spec.env && typeof spec.env === 'object' ? { ...spec.env } : {}
      const nextCwd = typeof spec.cwd === 'string' && spec.cwd.trim() ? spec.cwd : undefined
      const definitionChanged =
        prev.command !== spec.command ||
        JSON.stringify(prev.args) !== JSON.stringify(nextArgs) ||
        JSON.stringify(prev.env) !== JSON.stringify(nextEnv) ||
        prev.cwd !== nextCwd
      prev.command = spec.command
      prev.args = nextArgs
      prev.env = nextEnv
      prev.cwd = nextCwd
      prev.enabled = spec.enabled !== false
      if (!prev.enabled || definitionChanged) {
        void hibernateEntry(prev, prev.enabled ? 'config_changed' : 'disabled')
      }
    }
    for (const [id, entry] of pool) {
      if (!nextIds.has(id)) {
        void hibernateEntry(entry, 'removed')
        for (const res of entry.sseClients.keys()) {
          try { res.destroy() } catch {}
        }
        entry.sseClients.clear()
        pool.delete(id)
      }
    }
  }

  if (Array.isArray(options.servers)) {
    syncPool(options.servers)
  }

  function rejectAllPending(entry, code, message) {
    for (const [muxId, reqRec] of entry.pending) {
      entry.pending.delete(muxId)
      clearTimeout(reqRec.timer)
      if (reqRec.countedInFlight && entry.inFlightRequests > 0) {
        entry.inFlightRequests--
      }
      reqRec.reject(Object.assign(new Error(message), { jsonRpcCode: code }))
    }
  }

  function writeChildJson(entry, payload) {
    if (!entry.child || !entry.child.stdin || entry.child.stdin.destroyed || !entry.child.stdin.writable) {
      throw Object.assign(new Error('MCP 子进程输入流不可用'), { jsonRpcCode: -32000 })
    }
    entry.child.stdin.write(JSON.stringify(payload) + '\n')
  }

  function broadcastSse(entry, payload) {
    if (!entry.sseClients.size) return
    const frame = `event: message\ndata: ${JSON.stringify(payload)}\n\n`
    for (const [res, heartbeat] of entry.sseClients) {
      try {
        if (res.destroyed || res.writableEnded) {
          clearInterval(heartbeat)
          entry.sseClients.delete(res)
        } else {
          res.write(frame)
        }
      } catch {
        clearInterval(heartbeat)
        entry.sseClients.delete(res)
      }
    }
  }

  function handleChildMessage(entry, child, rawFrame) {
    if (entry.child !== child) return
    let msg
    try {
      msg = JSON.parse(rawFrame.toString('utf8'))
    } catch {
      return
    }
    if (!msg || typeof msg !== 'object') return

    if (Object.hasOwn(msg, 'id') && msg.id !== null && msg.id !== undefined) {
      const pendingRec = entry.pending.get(msg.id)
      if (!pendingRec) return
      entry.pending.delete(msg.id)
      clearTimeout(pendingRec.timer)
      if (pendingRec.countedInFlight && entry.inFlightRequests > 0) {
        entry.inFlightRequests--
      }
      if (Object.hasOwn(msg, 'error')) {
        pendingRec.resolve({
          jsonrpc: '2.0',
          id: pendingRec.originalId,
          error: msg.error
        })
      } else {
        if (pendingRec.method !== 'initialize') {
          entry.consecutiveCrashes = 0
        }
        pendingRec.resolve({
          jsonrpc: '2.0',
          id: pendingRec.originalId,
          result: msg.result ?? {}
        })
      }
      return
    }

    if (typeof msg.method === 'string') {
      if (msg.method === 'notifications/tools/list_changed') {
        entry.toolsCache = null
      }
      broadcastSse(entry, msg)
    }
  }

  function drainStdoutBuffer(entry, child) {
    while (entry.stdoutBuffer.length > 0 && entry.child === child) {
      if (entry.stdoutBodySize === null) {
        let trimIdx = 0
        while (
          trimIdx < entry.stdoutBuffer.length &&
          (entry.stdoutBuffer[trimIdx] === 10 ||
            entry.stdoutBuffer[trimIdx] === 13 ||
            entry.stdoutBuffer[trimIdx] === 32 ||
            entry.stdoutBuffer[trimIdx] === 9)
        ) {
          trimIdx++
        }
        if (trimIdx > 0) {
          entry.stdoutBuffer = entry.stdoutBuffer.subarray(trimIdx)
        }
        if (entry.stdoutBuffer.length === 0) break

        const headPreview = entry.stdoutBuffer.subarray(0, Math.min(32, entry.stdoutBuffer.length)).toString('ascii').toLowerCase()
        if (headPreview.length < 15 && 'content-length:'.startsWith(headPreview)) {
          break
        }
        if (headPreview.startsWith('content-length:')) {
          const textHeader = entry.stdoutBuffer.subarray(0, Math.min(2048, entry.stdoutBuffer.length)).toString('latin1')
          const sepMatch = /\r?\n\r?\n/.exec(textHeader)
          if (!sepMatch) break
          const headerText = textHeader.slice(0, sepMatch.index)
          const lenMatch = /^Content-Length:[ \t]*(\d+)[ \t]*\r?$/im.exec(headerText)
          const bytes = lenMatch ? Number(lenMatch[1]) : NaN
          if (!Number.isSafeInteger(bytes) || bytes < 0 || bytes > MAX_BODY_BYTES) {
            entry.stdoutBuffer = Buffer.alloc(0)
            entry.stdoutBodySize = null
            break
          }
          entry.stdoutBuffer = entry.stdoutBuffer.subarray(sepMatch.index + sepMatch[0].length)
          entry.stdoutBodySize = bytes
        } else {
          const nlIdx = entry.stdoutBuffer.indexOf(10)
          if (nlIdx < 0) {
            if (entry.stdoutBuffer.length > MAX_BODY_BYTES) {
              entry.stdoutBuffer = Buffer.alloc(0)
            }
            break
          }
          const line = entry.stdoutBuffer.subarray(0, nlIdx)
          entry.stdoutBuffer = entry.stdoutBuffer.subarray(nlIdx + 1)
          if (line.length > MAX_BODY_BYTES) continue
          const textLine = line.toString('utf8').trim()
          if (textLine.startsWith('{')) {
            handleChildMessage(entry, child, line)
          }
          continue
        }
      }

      if (entry.stdoutBodySize !== null) {
        if (entry.stdoutBuffer.length < entry.stdoutBodySize) break
        const frame = entry.stdoutBuffer.subarray(0, entry.stdoutBodySize)
        entry.stdoutBuffer = entry.stdoutBuffer.subarray(entry.stdoutBodySize)
        entry.stdoutBodySize = null
        handleChildMessage(entry, child, frame)
      }
    }
  }

  function handleChildCrash(entry, child, reason) {
    if (entry.child !== child) return
    entry.child = null
    entry.pid = null
    entry.initPromise = null
    entry.initResult = null
    entry.toolsCache = null
    entry.stdoutBuffer = Buffer.alloc(0)
    entry.stdoutBodySize = null
    rejectAllPending(entry, -32000, reason)
    if (closed) {
      entry.state = 'shared_hibernated'
      return
    }
    entry.consecutiveCrashes++
    const idx = Math.min(entry.consecutiveCrashes - 1, backoffScheduleMs.length - 1)
    const delayMs = backoffScheduleMs[idx] ?? 200
    entry.nextRetryAt = now() + delayMs
    entry.state = 'crashed_backoff'
  }

  function killChildTree(child) {
    if (!child || child.killed) return
    try {
      child.stdin?.end()
    } catch {}
    try {
      child.kill('SIGTERM')
    } catch {}
    const timer = setTimeout(() => {
      try {
        if (!child.killed) child.kill('SIGKILL')
      } catch {}
    }, 500)
    timer.unref?.()
  }

  function killAllChildrenSync() {
    for (const entry of pool.values()) {
      entry.child = null
      entry.pid = null
      entry.initPromise = null
      entry.initResult = null
      entry.toolsCache = null
      entry.state = 'shared_hibernated'
      rejectAllPending(entry, -32000, 'MCP 共享中枢已停止')
    }
    // Include children detached from pool entries by hibernation or removal.
    for (const child of children) {
      try { child.kill('SIGKILL') } catch {}
    }
  }

  function waitForChildren() {
    if (!children.size) return Promise.resolve()
    return new Promise(resolveChildren => {
      const listeners = new Map()
      const finish = () => {
        clearTimeout(timer)
        for (const [child, listener] of listeners) {
          child.off('close', listener)
          child.stdin?.destroy()
          child.stdout?.destroy()
          child.stderr?.destroy()
          child.unref()
        }
        listeners.clear()
        resolveChildren()
      }
      const timer = setTimeout(finish, 1800)
      for (const child of children) {
        const onClose = () => {
          listeners.delete(child)
          if (!listeners.size) finish()
        }
        listeners.set(child, onClose)
        child.once('close', onClose)
      }
    })
  }

  async function hibernateEntry(entry, _reason = 'manual') {
    const child = entry.child
    entry.child = null
    entry.pid = null
    entry.initPromise = null
    entry.initResult = null
    entry.toolsCache = null
    entry.stdoutBuffer = Buffer.alloc(0)
    entry.stdoutBodySize = null
    entry.nextRetryAt = 0
    entry.state = 'shared_hibernated'
    rejectAllPending(entry, -32000, 'MCP 子进程已休眠释放')
    if (child) {
      killChildTree(child)
    }
  }

  function sendInternalChildRequest(entry, method, params, countedInFlight = true, timeoutMs = rpcTimeoutMs) {
    return new Promise((resolveRpc, rejectRpc) => {
      if (!entry.child) {
        rejectRpc(Object.assign(new Error('MCP 子进程未启动'), { jsonRpcCode: -32000 }))
        return
      }
      const muxId = ++globalMuxSeq
      if (countedInFlight) entry.inFlightRequests++
      const timer = setTimeout(() => {
        if (!entry.pending.delete(muxId)) return
        if (countedInFlight && entry.inFlightRequests > 0) entry.inFlightRequests--
        rejectRpc(Object.assign(new Error(`MCP 请求超时 (${method})`), { jsonRpcCode: -32001 }))
      }, timeoutMs)
      timer.unref?.()
      entry.pending.set(muxId, {
        originalId: muxId,
        method,
        countedInFlight,
        resolve: resolveRpc,
        reject: rejectRpc,
        timer
      })
      try {
        writeChildJson(entry, {
          jsonrpc: '2.0',
          id: muxId,
          method,
          ...(params !== undefined ? { params } : {})
        })
      } catch (error) {
        entry.pending.delete(muxId)
        clearTimeout(timer)
        if (countedInFlight && entry.inFlightRequests > 0) entry.inFlightRequests--
        rejectRpc(error)
      }
    })
  }

  async function spawnAndInitialize(entry, requestedProtocolVersion) {
    const nowTs = now()
    if (entry.nextRetryAt > nowTs) {
      const waitMs = entry.nextRetryAt - nowTs
      await new Promise(resolveWait => {
        const t = setTimeout(resolveWait, waitMs)
        t.unref?.()
      })
    }
    if (closed || !entry.enabled) {
      throw Object.assign(new Error('MCP 服务当前未启用'), { jsonRpcCode: -32000 })
    }

    const childEnv = { ...process.env, ...entry.env }
    delete childEnv.NODE_OPTIONS
    const child = spawn(entry.command, entry.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: childEnv,
      cwd: entry.cwd,
      windowsHide: true
    })
    children.add(child)
    child.once('close', () => children.delete(child))

    entry.child = child
    entry.pid = child.pid ?? null
    entry.stdoutBuffer = Buffer.alloc(0)
    entry.stdoutBodySize = null

    child.stdout.on('data', chunk => {
      if (entry.child !== child) return
      entry.stdoutBuffer = Buffer.concat([entry.stdoutBuffer, chunk])
      drainStdoutBuffer(entry, child)
    })

    captureHubStderr(child.stderr, message => log(message), `upstream ${entry.id}`)

    child.on('error', err => {
      if (closing) return
      log(`upstream ${entry.id} process error: ${err.stack ?? err.message}`)
      handleChildCrash(entry, child, `MCP 子进程启动失败: ${err.message}`)
    })

    child.on('exit', (code, sig) => {
      if (closing) return
      log(`upstream ${entry.id} exited (code=${code}, signal=${sig})`)
      handleChildCrash(entry, child, `MCP 子进程异常退出 (code=${code ?? 'null'}, signal=${sig ?? 'none'})`)
    })

    const protoVersion =
      typeof requestedProtocolVersion === 'string' && SUPPORTED_PROTOCOL_VERSIONS.has(requestedProtocolVersion)
        ? requestedProtocolVersion
        : '2025-11-25'

    const initEnvelope = await sendInternalChildRequest(
      entry,
      'initialize',
      {
        protocolVersion: protoVersion,
        capabilities: {},
        clientInfo: { name: 'omtc-mcp-hub', version: '0.8.0' }
      },
      true,
      Math.min(rpcTimeoutMs, 30_000)
    )
    if (Object.hasOwn(initEnvelope, 'error')) {
      throw Object.assign(new Error(initEnvelope.error?.message || 'MCP initialize 失败'), {
        jsonRpcCode: initEnvelope.error?.code ?? -32000
      })
    }
    entry.initResult = initEnvelope.result ?? {}
    entry.state = 'shared_running'
    try {
      writeChildJson(entry, {
        jsonrpc: '2.0',
        method: 'notifications/initialized'
      })
    } catch {}
    return entry.initResult
  }

  async function ensureInitialized(entry, requestedProtocolVersion) {
    if (!entry.enabled) {
      throw Object.assign(new Error('MCP 服务已在池中禁用'), { jsonRpcCode: -32000 })
    }
    if (entry.child && entry.initResult) {
      return entry.initResult
    }
    if (!entry.initPromise) {
      entry.initPromise = spawnAndInitialize(entry, requestedProtocolVersion).finally(() => {
        if (entry.child === null || !entry.initResult) {
          entry.initPromise = null
        }
      })
    }
    return entry.initPromise
  }

  async function routeJsonRpcMessage(entry, message) {
    if (!message || typeof message !== 'object' || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
      return {
        isNotification: !Object.hasOwn(message ?? {}, 'id'),
        response: { jsonrpc: '2.0', id: message?.id ?? null, error: { code: -32600, message: 'Invalid Request' } }
      }
    }

    const hasId = Object.hasOwn(message, 'id') && message.id !== undefined
    const { id, method, params } = message

    if (!hasId) {
      if (method === 'notifications/initialized') {
        return { isNotification: true, response: null }
      }
      if (entry.child && entry.initResult) {
        try {
          writeChildJson(entry, message)
        } catch {}
      }
      return { isNotification: true, response: null }
    }

    entry.totalRoutedRequests++
    entry.lastRpcAt = now()

    try {
      if (method === 'initialize') {
        const result = await ensureInitialized(entry, params?.protocolVersion)
        return {
          isNotification: false,
          response: {
            jsonrpc: '2.0',
            id,
            result: cloneResultWithClientProtocol(result, params?.protocolVersion)
          }
        }
      }

      await ensureInitialized(entry, undefined)

      if (method === 'tools/list' && (!params || !params.cursor) && entry.toolsCache !== null) {
        return {
          isNotification: false,
          response: { jsonrpc: '2.0', id, result: entry.toolsCache }
        }
      }

      const childResp = await sendInternalChildRequest(entry, method, params, true, rpcTimeoutMs)
      entry.lastRpcAt = now()

      if (method === 'tools/list' && (!params || !params.cursor) && !Object.hasOwn(childResp, 'error')) {
        entry.toolsCache = childResp.result ?? { tools: [] }
      }

      return {
        isNotification: false,
        response: Object.hasOwn(childResp, 'error')
          ? { jsonrpc: '2.0', id, error: childResp.error }
          : { jsonrpc: '2.0', id, result: childResp.result ?? {} }
      }
    } catch (error) {
      return {
        isNotification: false,
        response: {
          jsonrpc: '2.0',
          id,
          error: {
            code: typeof error?.jsonRpcCode === 'number' ? error.jsonRpcCode : -32000,
            message: error?.message || 'MCP 路由调用失败'
          }
        }
      }
    }
  }

  function getSnapshotPayload() {
    const servers = []
    for (const entry of pool.values()) {
      servers.push({
        id: entry.id,
        enabled: entry.enabled,
        runtimeState: entry.state,
        pid: entry.pid,
        inFlightRequests: entry.inFlightRequests,
        totalRoutedRequests: entry.totalRoutedRequests,
        lastRpcAt: entry.lastRpcAt,
        sseClientCount: entry.sseClients.size,
        consecutiveCrashes: entry.consecutiveCrashes
      })
    }
    return {
      ok: true,
      pid: process.pid,
      port: actualPort,
      orcaPid,
      idleMinutes,
      workerDetached: workerGraceTimer !== null,
      servers
    }
  }

  function handleFatalTeardown(reason) {
    if (closed) return
    if (ledgerPath) {
      restoreLedgerToNativeSync(ledgerPath)
    }
    killAllChildrenSync()
    if (lockPath) {
      try { unlinkSync(lockPath) } catch {}
    }
    if (exitOnShutdown) {
      try { server.close() } catch {}
      process.exit(0)
    }
    void close().finally(() => {
      options.onShutdown?.({ reason })
    })
  }

  function validateHttpSecurity(req, res) {
    if (req.method === 'OPTIONS') {
      sendJson(res, 403, { error: 'forbidden' })
      return false
    }
    if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) {
      sendJson(res, 403, { error: 'forbidden' })
      return false
    }
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim() : ''
    if (!LOCAL_HOST_RE.test(hostHeader)) {
      sendJson(res, 403, { error: 'forbidden' })
      return false
    }
    return true
  }

  async function handleInternalRoute(req, res, pathname) {
    const headerToken = typeof req.headers['x-omtc-admin-token'] === 'string'
      ? req.headers['x-omtc-admin-token'].trim()
      : ''
    if (!safeEqual(headerToken, adminToken)) {
      sendJson(res, 401, { error: 'unauthorized' })
      return
    }

    if (req.method === 'GET' && pathname === '/internal/health') {
      sendJson(res, 200, getSnapshotPayload())
      return
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' })
      return
    }

    let body = {}
    try {
      const raw = await readRequestBody(req)
      if (raw.trim()) body = JSON.parse(raw)
    } catch (error) {
      if (error?.statusCode === 413) {
        sendJson(res, 413, { error: 'payload_too_large' })
      } else {
        sendJson(res, 400, { error: 'invalid_json' })
      }
      return
    }

    if (pathname === '/internal/sync-pool') {
      if (Number.isFinite(body?.idleMinutes) && body.idleMinutes > 0) {
        idleMinutes = body.idleMinutes
        if (!Number.isFinite(options.idleTimeoutMs)) {
          idleTimeoutMs = idleMinutes * 60_000
        }
      }
      if (Array.isArray(body?.servers)) {
        syncPool(body.servers)
      }
      sendJson(res, 200, getSnapshotPayload())
      return
    }

    if (pathname === '/internal/hibernate') {
      const targetId = typeof body?.id === 'string' ? body.id.trim() : ''
      if (targetId) {
        const entry = pool.get(targetId)
        if (!entry) {
          sendJson(res, 404, { error: 'unknown_server' })
          return
        }
        await hibernateEntry(entry, 'manual')
      } else {
        for (const entry of pool.values()) {
          await hibernateEntry(entry, 'manual_all')
        }
      }
      sendJson(res, 200, getSnapshotPayload())
      return
    }

    if (pathname === '/internal/restore-native') {
      for (const entry of pool.values()) {
        await hibernateEntry(entry, 'restore_native')
      }
      const targetLedger = typeof body?.ledgerPath === 'string' && body.ledgerPath.trim()
        ? body.ledgerPath.trim()
        : ledgerPath
      const restore = restoreLedgerToNativeSync(targetLedger)
      sendJson(res, 200, { ...restore, ...getSnapshotPayload() })
      return
    }

    if (pathname === '/internal/worker-attached') {
      if (!closing && typeof body?.ledgerPath === 'string' && typeof body?.lockPath === 'string' && typeof body?.logPath === 'string') {
        ledgerPath = body.ledgerPath
        lockPath = body.lockPath
        log.close()
        log = createHubLogger(body.logPath, [capabilityToken, adminToken])
      }
      if (workerGraceTimer) {
        clearTimeout(workerGraceTimer)
        workerGraceTimer = null
      }
      sendJson(res, 200, { ok: true, attached: true, ...getSnapshotPayload() })
      return
    }

    if (pathname === '/internal/worker-detached') {
      if (!workerGraceTimer) {
        workerGraceTimer = setTimeout(() => {
          workerGraceTimer = null
          handleFatalTeardown('worker_detached_timeout')
        }, workerGraceMs)
        workerGraceTimer.unref?.()
      }
      sendJson(res, 200, { ok: true, graceMs: workerGraceMs })
      return
    }

    if (pathname === '/internal/shutdown') {
      if (body?.restoreNative !== false && ledgerPath) {
        restoreLedgerToNativeSync(ledgerPath)
      }
      sendJson(res, 200, { ok: true, shuttingDown: true })
      setImmediate(() => handleFatalTeardown('internal_shutdown'))
      return
    }

    sendJson(res, 404, { error: 'not_found' })
  }

  async function handleMcpRoute(req, res, pathname) {
    const parts = pathname.slice('/mcp/'.length).split('/').filter(Boolean)
    let serverId = ''
    let pathToken = null
    if (parts.length === 2) {
      pathToken = parts[0]
      serverId = parts[1]
    } else if (parts.length === 1) {
      serverId = parts[0]
    } else {
      sendJson(res, 404, { error: 'not_found' })
      return
    }

    try {
      serverId = decodeURIComponent(serverId)
      if (pathToken !== null) pathToken = decodeURIComponent(pathToken)
    } catch {
      sendJson(res, 400, { error: 'invalid_path' })
      return
    }

    const bearer = parseBearerToken(req.headers.authorization)
    if (pathToken !== null) {
      if (!safeEqual(pathToken, capabilityToken)) {
        sendJson(res, 401, { error: 'unauthorized' })
        return
      }
      if (req.headers.authorization !== undefined && !safeEqual(bearer ?? '', capabilityToken)) {
        sendJson(res, 401, { error: 'unauthorized' })
        return
      }
    } else if (!safeEqual(bearer ?? '', capabilityToken)) {
      sendJson(res, 401, { error: 'unauthorized' })
      return
    }

    const entry = pool.get(serverId)
    if (!entry || !entry.enabled) {
      sendJson(res, 404, { error: 'unknown_server' })
      return
    }

    const incomingSid = typeof req.headers['mcp-session-id'] === 'string' && req.headers['mcp-session-id'].trim()
      ? req.headers['mcp-session-id'].trim()
      : null

    if (req.method === 'DELETE') {
      if (incomingSid) entry.sessions.delete(incomingSid)
      res.writeHead(204)
      res.end()
      return
    }

    if (req.method === 'GET') {
      const sid = incomingSid || randomUUID()
      entry.sessions.add(sid)
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-store',
        Connection: 'keep-alive',
        'Mcp-Session-Id': sid
      })
      res.write(': connected\n\n')
      const heartbeat = setInterval(() => {
        try {
          if (res.destroyed || res.writableEnded) {
            clearInterval(heartbeat)
            entry.sseClients.delete(res)
          } else {
            res.write(': ping\n\n')
          }
        } catch {
          clearInterval(heartbeat)
          entry.sseClients.delete(res)
        }
      }, 25_000)
      heartbeat.unref?.()
      entry.sseClients.set(res, heartbeat)
      res.once('close', () => {
        clearInterval(heartbeat)
        entry.sseClients.delete(res)
      })
      return
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' })
      return
    }

    let rawBody = ''
    try {
      rawBody = await readRequestBody(req)
    } catch (error) {
      if (error?.statusCode === 413) {
        sendJson(res, 413, { error: 'payload_too_large' })
      } else {
        sendJson(res, 400, { error: 'read_error' })
      }
      return
    }

    let parsed
    try {
      parsed = JSON.parse(rawBody)
    } catch {
      sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      return
    }

    const sid = incomingSid || randomUUID()
    entry.sessions.add(sid)
    const accept = String(req.headers.accept ?? '').toLowerCase()
    const preferSseOnly = accept.includes('text/event-stream') && !accept.includes('application/json') && !accept.includes('*/*')

    if (Array.isArray(parsed)) {
      if (!parsed.length) {
        sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } })
        return
      }
      const results = await Promise.all(parsed.map(item => routeJsonRpcMessage(entry, item)))
      const responses = results.filter(r => !r.isNotification && r.response !== null).map(r => r.response)
      if (!responses.length) {
        res.writeHead(202, { 'Mcp-Session-Id': sid })
        res.end()
        return
      }
      if (preferSseOnly) sendSseSingle(res, responses, { 'Mcp-Session-Id': sid })
      else sendJson(res, 200, responses, { 'Mcp-Session-Id': sid })
      return
    }

    const outcome = await routeJsonRpcMessage(entry, parsed)
    if (outcome.isNotification || outcome.response === null) {
      res.writeHead(202, { 'Mcp-Session-Id': sid })
      res.end()
      return
    }
    if (preferSseOnly) sendSseSingle(res, outcome.response, { 'Mcp-Session-Id': sid })
    else sendJson(res, 200, outcome.response, { 'Mcp-Session-Id': sid })
  }

  const server = createServer((req, res) => {
    if (!validateHttpSecurity(req, res)) return
    let url
    try {
      url = new URL(req.url || '/', `http://${host}`)
    } catch {
      sendJson(res, 400, { error: 'invalid_url' })
      return
    }
    const { pathname } = url
    if (req.method === 'GET' && pathname === '/health') {
      sendJson(res, 200, { ok: true, pid: process.pid, port: actualPort })
      return
    }
    if (pathname.startsWith('/internal/')) {
      void handleInternalRoute(req, res, pathname).catch(error => {
        log(`internal route failed: ${error?.stack ?? error}`)
        sendJson(res, 500, { error: 'internal_error' })
      })
      return
    }
    if (pathname.startsWith('/mcp/')) {
      void handleMcpRoute(req, res, pathname).catch(error => {
        log(`MCP route failed: ${error?.stack ?? error}`)
        sendJson(res, 500, { error: 'internal_error' })
      })
      return
    }
    sendJson(res, 404, { error: 'not_found' })
  })

  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })

  async function runIdleSweep() {
    if (closed || checkingIdleClients) return
    const currentTs = now()
    for (const entry of pool.values()) {
      if (
        entry.child &&
        entry.inFlightRequests === 0 &&
        entry.lastRpcAt !== null &&
        currentTs - entry.lastRpcAt >= idleTimeoutMs
      ) {
        await hibernateEntry(entry, 'idle_timeout')
      }
    }

    const runningEntries = [...pool.values()].filter(e => e.child !== null)
    if (!runningEntries.length) return
    const allIdle = runningEntries.every(e => e.inFlightRequests === 0 && e.sseClients.size === 0)
    if (!allIdle) return

    checkingIdleClients = true
    try {
      const live = await hasLiveClients()
      if (live || closed) return
      for (const entry of pool.values()) {
        if (entry.child && entry.inFlightRequests === 0 && entry.sseClients.size === 0) {
          await hibernateEntry(entry, 'clients_zero')
        }
      }
    } finally {
      checkingIdleClients = false
    }
  }

  function startTimers() {
    if (orcaPid) {
      sentinelTimer = setInterval(() => {
        if (closed) return
        if (!isPidAlive(orcaPid)) {
          handleFatalTeardown('parent_pid_gone')
        }
      }, sentinelIntervalMs)
      sentinelTimer.unref?.()
    }
    idleTimer = setInterval(() => {
      void runIdleSweep()
    }, idleCheckIntervalMs)
    idleTimer.unref?.()
  }

  function stopTimers() {
    if (sentinelTimer) { clearInterval(sentinelTimer); sentinelTimer = null }
    if (idleTimer) { clearInterval(idleTimer); idleTimer = null }
    if (workerGraceTimer) { clearTimeout(workerGraceTimer); workerGraceTimer = null }
  }

  async function start() {
    await new Promise((resolveListen, rejectListen) => {
      server.once('error', rejectListen)
      server.listen(requestedPort, host, () => {
        server.off('error', rejectListen)
        const address = server.address()
        actualPort = typeof address === 'object' && address ? address.port : requestedPort
        resolveListen()
      })
    })
    startTimers()
    return {
      port: actualPort,
      token: capabilityToken,
      adminToken
    }
  }

  async function close() {
    if (closingPromise) return closingPromise
    closing = true
    log.close()
    closingPromise = (async () => {
      closed = true
      stopTimers()
      for (const entry of pool.values()) {
        for (const [res, hb] of entry.sseClients) {
          clearInterval(hb)
          try { res.destroy() } catch {}
        }
        entry.sseClients.clear()
      }
      const childrenClosed = waitForChildren()
      killAllChildrenSync()
      for (const socket of sockets) {
        try { socket.destroy() } catch {}
      }
      sockets.clear()
      await Promise.all([childrenClosed, new Promise(resolveClose => {
        server.close(() => resolveClose())
      })])
    })()
    return closingPromise
  }

  return {
    start,
    close,
    syncPool,
    getSnapshot: getSnapshotPayload,
    runIdleSweep,
    get port() { return actualPort },
    get token() { return capabilityToken },
    get adminToken() { return adminToken }
  }
}

function parseCliArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i]
    if (!key.startsWith('--')) continue
    const val = argv[i + 1]
    if (val !== undefined && !val.startsWith('--')) {
      out[key.slice(2)] = val
      i++
    } else {
      out[key.slice(2)] = 'true'
    }
  }
  return out
}

async function runCli() {
  const args = parseCliArgs(process.argv.slice(2))
  const port = Number(args.port || process.env.OMTC_HUB_PORT || 18971)
  const orcaPid = Number(args['orca-pid'] || process.env.OMTC_HUB_ORCA_PID || 0) || null
  const ledgerPath = args.ledger || process.env.OMTC_HUB_LEDGER || null
  const lockPath = args.lock || process.env.OMTC_HUB_LOCK || null
  const idleMinutes = Number(args['idle-minutes'] || process.env.OMTC_HUB_IDLE_MINUTES || 15)
  const dataDir = lockPath ? dirname(lockPath) : ledgerPath ? dirname(ledgerPath) : null
  const token = process.env.OMTC_HUB_TOKEN || (dataDir ? loadHubToken(dataDir, null, ledgerPath || undefined, lockPath || undefined) : randomBytes(24).toString('hex'))
  const adminToken = process.env.OMTC_HUB_ADMIN_TOKEN || randomBytes(24).toString('hex')

  let initialServers = []
  const serversJson = process.env.OMTC_HUB_INITIAL_SERVERS
  if (serversJson) {
    try {
      const parsed = JSON.parse(serversJson)
      if (Array.isArray(parsed)) initialServers = parsed
    } catch {}
  }

  const hub = createMcpHubServer({
    port,
    token,
    adminToken,
    orcaPid,
    ledgerPath,
    lockPath,
    logPath: process.env.OMTC_HUB_LOG,
    idleMinutes,
    servers: initialServers,
    exitOnShutdown: true
  })

  const bound = await hub.start()
  if (lockPath) {
    writeFileAtomicSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        port: bound.port,
        token,
        adminToken,
        orcaPid,
        startedAt: Date.now()
      }, null, 2) + '\n'
    )
  }

  const handleExitSignal = () => {
    if (ledgerPath) restoreLedgerToNativeSync(ledgerPath)
    if (lockPath) {
      try { unlinkSync(lockPath) } catch {}
    }
    void hub.close().finally(() => process.exit(0))
  }
  process.once('SIGTERM', handleExitSignal)
  process.once('SIGINT', handleExitSignal)
}

const isDirectEntry = Boolean(
  process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url
)
if (isDirectEntry) {
  const args = parseCliArgs(process.argv.slice(2))
  const lockPath = args.lock || process.env.OMTC_HUB_LOCK
  const ledgerPath = args.ledger || process.env.OMTC_HUB_LEDGER
  const logPath = process.env.OMTC_HUB_LOG || ((lockPath || ledgerPath) ? join(dirname(lockPath || ledgerPath), 'mcp-hub.log') : null)
  const secrets = [process.env.OMTC_HUB_TOKEN, process.env.OMTC_HUB_ADMIN_TOKEN].filter(Boolean)
  const log = createHubLogger(logPath, secrets)
  const stderrWrite = process.stderr.write.bind(process.stderr)
  // All direct-entry stderr goes through the same bounded, redacted sink.
  process.stderr.write = (chunk, encoding, callback) => {
    const text = redactHubLog(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk, secrets)
    log(text)
    stderrWrite(text)
    const done = typeof encoding === 'function' ? encoding : callback
    done?.()
    return true
  }
  runCli().catch(error => {
    process.stderr.write(`MCP Hub fatal error: ${error?.stack ?? error}\n`)
    process.exit(1)
  })
}
