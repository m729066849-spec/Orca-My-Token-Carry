import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  watch,
  writeSync,
  type FSWatcher
} from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, rename, unlink } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { env, execPath, pid as currentProcessPid, platform, ppid as parentProcessPid } from 'node:process'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { resolvePluginDataPaths } from './plugin-data-paths.mjs'
import { loadHubToken, migrateHubLedger, isHubToken, writeHubFileAtomic } from './mcp-hub-state.mjs'
import { createHubLogger, redactHubLog, captureHubStderr } from './mcp-hub-log.mjs'
import {
  DEFAULT_GLOBAL_SETTINGS,
  normalizeMcpHubStorage,
  type GlobalSettings,
  type McpClientKind,
  type McpConfigSourceRef,
  type McpHubActionResult,
  type McpHubState,
  type McpHubStorage,
  type McpHubSummary,
  type McpManagedServerItem,
  type McpPoolClassification,
  type McpServerRuntimeState
} from './protocol'

const execFileAsync = promisify(execFile)
const SYNC_SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4))
const WATCH_DEBOUNCE_MS = 300

const SENSITIVE_ARG_FLAGS = new Set([
  '--token',
  '--api-key',
  '--apikey',
  '--secret',
  '--password',
  '--passwd',
  '--pass',
  '--pwd',
  '--auth',
  '--bearer',
  '--access-token',
  '--refresh-token',
  '--client-secret',
  '--private-key',
  '--credential'
])

const KEY_VALUE_ARG_PREFIX_RE = /^(--?[a-z0-9_.-]+|[a-z_][a-z0-9_]*)=/i
const SENSITIVE_KEY_RE =
  /(token|secret|password|passwd|api[_-]?key|apikey|auth|bearer|credential|private[_-]?key|(?:^|[-_.])(?:pass|pwd)(?:$|[-_.]))/i

const PRIVATE_ENV_KEYS = new Set([
  'ORCA_AGENT_SESSION_ID',
  'ORCA_TERMINAL_HANDLE',
  'ORCA_BOT_TOOLS_TOKEN',
  'OMCZ_CALLER_PPID',
  'OMCZ_CALLER_CWD',
  'CODEX_HOME'
])

const GENERIC_RUNTIMES = new Set([
  'node',
  'node.exe',
  'npm',
  'npm.cmd',
  'npx',
  'npx.cmd',
  'python',
  'python.exe',
  'python3',
  'python3.exe',
  'uv',
  'uv.exe',
  'uvx',
  'uvx.exe',
  'cmd',
  'cmd.exe',
  'powershell',
  'powershell.exe',
  'pwsh',
  'pwsh.exe',
  'deno',
  'deno.exe',
  'bun',
  'bun.exe'
])

export type McpProcessRow = {
  processId: number
  parentProcessId: number
  name: string
  commandLine: string
  memoryBytes?: number
}

export type McpRawServerDef = {
  transport: 'stdio' | 'http' | 'sse' | 'ws'
  command?: string
  args?: string[]
  env?: Record<string, string>
  envVars?: string[]
  cwd?: string
  url?: string
  headers?: Record<string, string>
  rawJson?: Record<string, unknown>
  rawTomlBlock?: string
}

export type McpDiscoveredSource = {
  client: McpClientKind
  configPath: string
  scope: McpConfigSourceRef['scope']
  serverKey: string
  format: 'json' | 'toml'
  jsonContainer?: 'root' | 'project'
  projectKey?: string | null
  def: McpRawServerDef
  patchedByHub: boolean
  patchedServerId?: string | null
}

export type McpLedgerEntry = {
  client: McpClientKind
  scope: McpConfigSourceRef['scope']
  configPath: string
  format: 'json' | 'toml'
  serverKey: string
  serverId?: string
  jsonContainer?: 'root' | 'project'
  projectKey?: string | null
  existed: boolean
  originalJsonValue: Record<string, unknown> | null
  originalTomlBlock: string | null
  patchedSha256: string
  updatedAt: number
}

export type McpBackupLedger = {
  version: 1
  state: McpHubState['ledgerState']
  port: number
  updatedAt: number
  entries: McpLedgerEntry[]
}

export type McpHubDaemonServerSnapshot = {
  id: string
  enabled: boolean
  runtimeState: McpServerRuntimeState
  pid: number | null
  inFlightRequests: number
  totalRoutedRequests: number
  lastRpcAt: number | null
}

export type McpHubDaemonStatus = {
  ok?: boolean
  online?: boolean
  pid: number | null
  port: number
  orcaPid: number | null
  workerDetached?: boolean
  servers: McpHubDaemonServerSnapshot[]
}

export type McpHubManagerDeps = {
  settings?: () => GlobalSettings
  now?: () => number
  enableBackground?: boolean
  dataDir?: string
  ledgerPath?: string
  lockPath?: string
  hubScriptPath?: string
  nodeExecutable?: string
  claudeConfigPath?: string | null
  codexConfigPath?: string | null
  codexAccountsDir?: string | null
  agyConfigPath?: string | null
  agyPluginsDir?: string | null
  workspaceRoots?: () => string[]
  processSnapshot?: (signal?: AbortSignal) => Promise<McpProcessRow[]>
  resolveOrcaPid?: () => Promise<number | null>
  spawnDaemon?: (spec: {
    command: string
    args: string[]
    env: Record<string, string>
  }) => Promise<{ pid: number; port: number; token: string; adminToken: string }>
  daemonRequest?: (
    method: 'GET' | 'POST',
    url: string,
    headers: Record<string, string>,
    body?: unknown,
    timeoutMs?: number
  ) => Promise<{ status: number; body: unknown }>
  onStateChange?: (state: McpHubState) => void
  log?: (message: string) => void
}

export type McpHubManager = {
  getState(): McpHubState
  getSummary(): McpHubSummary
  hydrate(raw: unknown): void
  snapshotStorage(): McpHubStorage
  rescan(options?: { applyTakeover?: boolean; signal?: AbortSignal }): Promise<McpHubState>
  setServerEnabled(id: string, enabled: boolean, signal?: AbortSignal): Promise<McpHubActionResult>
  hibernateServer(id: string, signal?: AbortSignal): Promise<McpHubActionResult>
  restoreNative(signal?: AbortSignal): Promise<McpHubActionResult>
  applyTakeover(signal?: AbortSignal): Promise<McpHubActionResult>
  handleSettingsChanged(previous: GlobalSettings, next: GlobalSettings, signal?: AbortSignal): Promise<void>
  handleWorkerDispose(options?: { restoreImmediately?: boolean }): Promise<void>
  dispose(): void
}

function sleepSync(ms: number): void {
  Atomics.wait(SYNC_SLEEP_BUFFER, 0, 0, ms)
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException)?.code
}

function sha256Hex(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex')
}

function detectEol(text: string): '\r\n' | '\n' {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

function detectJsonIndent(body: string): string {
  const match = /^([ \t]+)"/m.exec(body)
  return match ? match[1] : '  '
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null
}

function normalizePathCompare(path: string): string {
  return path.replace(/\\/g, '/').toLowerCase()
}

function writeFileAtomicSync(targetPath: string, content: Buffer | string, mode = 0o600): void {
  const dir = dirname(targetPath)
  mkdirSync(dir, { recursive: true })
  const tempPath = join(dir, `.omtc-hub-${randomUUID()}.tmp`)
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  let fd: number | undefined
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
        const code = errorCode(error)
        if (platform !== 'win32' || attempt >= 3 || (code !== 'EBUSY' && code !== 'EPERM')) {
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

async function writeFileAtomicAsync(
  targetPath: string,
  content: Buffer | string,
  expectedOriginal?: Buffer | null,
  mode = 0o600
): Promise<void> {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
  const dir = dirname(targetPath)
  await mkdir(dir, { recursive: true })
  const tempPath = join(dir, `.omtc-hub-${randomUUID()}.tmp`)
  const handle = await open(tempPath, 'wx', mode)
  try {
    try {
      await handle.writeFile(data)
    } finally {
      await handle.close()
    }
    for (let attempt = 0; ; attempt++) {
      if (expectedOriginal !== undefined && expectedOriginal !== null) {
        const current = await readFile(targetPath).catch(() => null)
        if (!current || !current.equals(expectedOriginal)) {
          throw new Error(`配置文件在写入期间被外部修改: ${targetPath}`)
        }
      }
      try {
        await rename(tempPath, targetPath)
        return
      } catch (error) {
        const code = errorCode(error)
        if (platform !== 'win32' || attempt >= 3 || (code !== 'EBUSY' && code !== 'EPERM')) {
          throw error
        }
        await delay(40)
      }
    }
  } finally {
    await unlink(tempPath).catch(err => {
      if (errorCode(err) !== 'ENOENT') throw err
    })
  }
}

function isRelativePathToken(token: string): boolean {
  const trimmed = token.trim()
  if (!trimmed) return false
  const checkToken = (value: string): boolean => {
    if (value === '.' || value === '..') return true
    if (
      value.startsWith('./') ||
      value.startsWith('.\\') ||
      value.startsWith('../') ||
      value.startsWith('..\\')
    ) {
      return true
    }
    if (/\$\{(?:workspaceFolder|workspaceRoot|cwd|env:[^}]+)\}|%cwd%|%cd%/i.test(value)) {
      return true
    }
    return false
  }
  if (checkToken(trimmed)) return true
  const eqIdx = trimmed.indexOf('=')
  if (eqIdx > 0 && trimmed.startsWith('-')) {
    return checkToken(trimmed.slice(eqIdx + 1))
  }
  return false
}

export function classifyMcpServer(
  serverKey: string,
  def: McpRawServerDef
): { classification: McpPoolClassification; exemptReason: string | null } {
  const cleanKey = serverKey.trim()
  const cmd = (def.command ?? '').trim()
  const args = def.args ?? []
  const cmdBase = basename(cmd).toLowerCase()

  if (
    cmdBase === 'orca' ||
    cmdBase === 'orca.exe' ||
    cmdBase === 'orca.cmd' ||
    cmdBase === 'orca.bat' ||
    (args.includes('mcp') && args.includes('stdio-bridge'))
  ) {
    return {
      classification: 'exempt',
      exemptReason: '关联 Orca CLI 或 stdio-bridge，依赖当前运行上下文'
    }
  }

  const envKeys = new Set([
    ...Object.keys(def.env ?? {}),
    ...(def.envVars ?? [])
  ])
  const hasNodeReplEnv = [...envKeys].some(k => k.toUpperCase().startsWith('NODE_REPL_'))
  if (cleanKey === 'node_repl' || hasNodeReplEnv || args.some(a => a.toLowerCase().includes('node_repl'))) {
    return {
      classification: 'exempt',
      exemptReason: 'Codex node_repl 强绑定每账号 CODEX_HOME 与会话环境变量'
    }
  }

  for (const key of envKeys) {
    const upper = key.toUpperCase()
    if (PRIVATE_ENV_KEYS.has(upper) || upper.startsWith('NODE_REPL_')) {
      return {
        classification: 'exempt',
        exemptReason: `环境变量包含私有上下文 (${key})`
      }
    }
  }

  if (def.transport !== 'stdio' || (def.url && !cmd)) {
    return {
      classification: 'exempt',
      exemptReason: '原生远程 HTTP/SSE/WS 服务，无需 Stdio 复用'
    }
  }

  if (!cmd) {
    return {
      classification: 'exempt',
      exemptReason: '缺少可执行的 stdio 命令'
    }
  }

  if (isRelativePathToken(cmd) || args.some(isRelativePathToken) || (def.cwd && isRelativePathToken(def.cwd))) {
    return {
      classification: 'exempt',
      exemptReason: '命令或参数包含相对路径或工作区变量，跨会话共享不安全'
    }
  }

  return { classification: 'poolable', exemptReason: null }
}

function redactTokenInUrl(value: string): string {
  return value
    .replace(/([a-z][a-z0-9+.-]*:\/\/)([^/?#\s]+)@/gi, '$1***@')
    .replace(/(\/mcp\/)([^/?#\s]+)(\/[^/?#\s]+)/gi, '$1***$3')
    .replace(
      /([?&](?:token|key|api[_-]?key|apikey|secret|password|passwd|pass|pwd|auth|access[_-]?token|refresh[_-]?token|client[_-]?secret|private[_-]?key|bearer|credential)=)([^&#\s"']+)/gi,
      '$1***'
    )
}

export function redactCommandPreview(command?: string, args: readonly string[] = []): string {
  const parts: string[] = []
  if (command && command.trim()) {
    parts.push(redactTokenInUrl(command.trim()))
  }
  let maskNext = false
  for (const rawArg of args) {
    const arg = String(rawArg)
    if (maskNext) {
      parts.push('***')
      maskNext = false
      continue
    }
    const lower = arg.toLowerCase()
    if (SENSITIVE_ARG_FLAGS.has(lower)) {
      parts.push(arg)
      maskNext = true
      continue
    }
    const kvMatch = KEY_VALUE_ARG_PREFIX_RE.exec(arg)
    if (kvMatch && !kvMatch[1].includes('://')) {
      const k = kvMatch[1]
      const v = arg.slice(kvMatch[0].length)
      if (SENSITIVE_KEY_RE.test(k)) {
        parts.push(`${k}=***`)
      } else {
        const redactedValue = redactTokenInUrl(v).replace(/\bBearer\s+\S+/gi, 'Bearer ***')
        parts.push(`${k}=${redactedValue}`)
      }
      continue
    }
    if (/^Bearer\s+/i.test(arg)) {
      parts.push('Bearer ***')
      continue
    }
    parts.push(redactTokenInUrl(arg))
  }
  const joined = parts.join(' ').trim()
  return joined.length > 260 ? joined.slice(0, 257) + '...' : joined
}

export function formatSharedEndpointPreview(port: number, serverId: string): string {
  return `http://127.0.0.1:${port}/mcp/***/${serverId}`
}

type TomlLine = {
  raw: string
  content: string
  start: number
  end: number
}

function splitLinesWithOffsets(body: string): TomlLine[] {
  const lines: TomlLine[] = []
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

function stripTomlComment(line: string): string {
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

function parseTomlHeaderSegments(content: string): string[] | null {
  const trimmed = stripTomlComment(content).trim()
  if (!trimmed.startsWith('[') || trimmed.startsWith('[[')) return null
  if (!trimmed.endsWith(']')) return null
  const inner = trimmed.slice(1, -1).trim()
  if (!inner) return null
  const segments: string[] = []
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

function advanceTomlScannerState(content: string, state: { depth: number; quote: string }): void {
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

function parseTomlValue(rawValue: string): unknown {
  let idx = 0
  const text = rawValue.trim()

  const skipWsAndComments = () => {
    while (idx < text.length) {
      const ch = text[idx]
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
        idx++
      } else if (ch === '#') {
        while (idx < text.length && text[idx] !== '\n') idx++
      } else {
        break
      }
    }
  }

  const readString = (): string => {
    const ch = text[idx]
    const triple = ch.repeat(3)
    const isTriple = text.startsWith(triple, idx)
    const delim = isTriple ? triple : ch
    idx += delim.length
    if (isTriple && text[idx] === '\r') idx++
    if (isTriple && text[idx] === '\n') idx++
    let out = ''
    while (idx < text.length) {
      if (text.startsWith(delim, idx)) {
        idx += delim.length
        return out
      }
      const cur = text[idx]
      if (ch === '"' && cur === '\\') {
        const next = text[idx + 1] ?? ''
        if (next === 'n') { out += '\n'; idx += 2 }
        else if (next === 'r') { out += '\r'; idx += 2 }
        else if (next === 't') { out += '\t'; idx += 2 }
        else if (next === '"' || next === '\\') { out += next; idx += 2 }
        else if (isTriple && (next === '\n' || next === '\r')) {
          idx++
          while (idx < text.length && (text[idx] === ' ' || text[idx] === '\t' || text[idx] === '\r' || text[idx] === '\n')) idx++
        } else {
          out += next
          idx += 2
        }
      } else {
        out += cur
        idx++
      }
    }
    return out
  }

  const readKey = (): string => {
    skipWsAndComments()
    if (text[idx] === '"' || text[idx] === "'") return readString()
    let k = ''
    while (idx < text.length && /[A-Za-z0-9_-]/.test(text[idx])) {
      k += text[idx]
      idx++
    }
    return k
  }

  const readValue = (): unknown => {
    skipWsAndComments()
    const ch = text[idx]
    if (ch === '"' || ch === "'") return readString()
    if (ch === '[') {
      idx++
      const arr: unknown[] = []
      while (idx < text.length) {
        skipWsAndComments()
        if (text[idx] === ']') {
          idx++
          return arr
        }
        arr.push(readValue())
        skipWsAndComments()
        if (text[idx] === ',') idx++
      }
      return arr
    }
    if (ch === '{') {
      idx++
      const obj: Record<string, unknown> = {}
      while (idx < text.length) {
        skipWsAndComments()
        if (text[idx] === '}') {
          idx++
          return obj
        }
        const key = readKey()
        skipWsAndComments()
        if (text[idx] === '=') idx++
        obj[key] = readValue()
        skipWsAndComments()
        if (text[idx] === ',') idx++
      }
      return obj
    }
    let token = ''
    while (idx < text.length && !/[,\]}\r\n#]/.test(text[idx])) {
      token += text[idx]
      idx++
    }
    const clean = token.trim()
    if (clean === 'true') return true
    if (clean === 'false') return false
    if (/^[+-]?\d+(?:_\d+)*$/.test(clean)) return Number(clean.replace(/_/g, ''))
    return clean
  }

  return readValue()
}

function parseTomlSectionAssignments(sectionBody: string): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  const lines = sectionBody.split(/(?<=\n)/)
  let i = 0
  while (i < lines.length) {
    const rawLine = lines[i]
    const trimmed = stripTomlComment(rawLine).trim()
    if (!trimmed) {
      i++
      continue
    }
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx <= 0) {
      i++
      continue
    }
    const rawKey = trimmed.slice(0, eqIdx).trim()
    const key = (rawKey.startsWith('"') || rawKey.startsWith("'"))
      ? String(parseTomlValue(rawKey))
      : rawKey
    let rhs = rawLine.slice(rawLine.indexOf('=') + 1)
    const state = { depth: 0, quote: '' }
    advanceTomlScannerState(rhs, state)
    while ((state.depth > 0 || state.quote) && i + 1 < lines.length) {
      i++
      rhs += lines[i]
      advanceTomlScannerState(lines[i], state)
    }
    result[key] = parseTomlValue(rhs)
    i++
  }
  return result
}

function findTomlServerSpans(body: string, serverKey: string): Array<{ start: number; end: number }> {
  const lines = splitLinesWithOffsets(body)
  const sections: Array<{ lineIndex: number; start: number; segments: string[] | null }> = []
  const state = { depth: 0, quote: '' }
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    if (state.depth === 0 && !state.quote) {
      const trimmed = line.content.trimStart()
      if (trimmed.startsWith('[')) {
        sections.push({
          lineIndex: idx,
          start: line.start,
          segments: parseTomlHeaderSegments(trimmed)
        })
      }
    }
    advanceTomlScannerState(line.content, state)
  }

  const spans: Array<{ start: number; end: number }> = []
  for (let sIdx = 0; sIdx < sections.length; sIdx++) {
    const sec = sections[sIdx]
    if (!sec.segments || sec.segments[0] !== 'mcp_servers' || sec.segments[1] !== serverKey) continue
    const endLineExclusive = sIdx + 1 < sections.length ? sections[sIdx + 1].lineIndex : lines.length
    let contentEndLine = endLineExclusive
    while (contentEndLine > sec.lineIndex + 1) {
      if (lines[contentEndLine - 1].content.trim() === '') contentEndLine--
      else break
    }
    if (sIdx + 1 < sections.length && contentEndLine > sec.lineIndex + 1) {
      let probe = contentEndLine
      while (probe > sec.lineIndex + 1 && lines[probe - 1].content.trim().startsWith('#')) probe--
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

  const merged: Array<{ start: number; end: number }> = []
  for (const span of spans) {
    const last = merged[merged.length - 1]
    if (last && /^[ \t\r\n]*$/.test(body.slice(last.end, span.start))) {
      last.end = span.end
      continue
    }
    merged.push({ ...span })
  }
  return merged
}

export function formatTomlKeySegment(key: string): string {
  return /^[A-Za-z0-9_-]+$/.test(key) ? key : JSON.stringify(key)
}

export function buildCodexPatchedTomlBlock(
  serverKey: string,
  url: string,
  token: string,
  eol: '\r\n' | '\n' = '\n'
): string {
  const keySeg = formatTomlKeySegment(serverKey)
  return [
    `[mcp_servers.${keySeg}]`,
    `url = ${JSON.stringify(url)}`,
    '',
    `[mcp_servers.${keySeg}.http_headers]`,
    `Authorization = ${JSON.stringify(`Bearer ${token}`)}`
  ].join(eol) + eol
}

export function patchCodexMcpServerInToml(
  rawText: string,
  serverKey: string,
  replacementBlock: string
): string {
  const bom = rawText.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = rawText.slice(bom.length)
  const eol = detectEol(body)
  const normalizedReplacement = replacementBlock ? replacementBlock.replace(/\r?\n/g, eol) : ''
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
    if (i > 0) out += body.slice(cursor, span.start)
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

export type ParsedCodexMcpServer = {
  serverKey: string
  def: McpRawServerDef
  rawTomlBlock: string
}

export function parseCodexMcpServersFromToml(rawText: string): ParsedCodexMcpServer[] {
  const bom = rawText.startsWith('\uFEFF') ? '\uFEFF' : ''
  const body = rawText.slice(bom.length)
  const lines = splitLinesWithOffsets(body)
  const sections: Array<{
    lineIndex: number
    headerEndOffset: number
    start: number
    end: number
    segments: string[] | null
  }> = []

  const state = { depth: 0, quote: '' }
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]
    if (state.depth === 0 && !state.quote) {
      const trimmed = line.content.trimStart()
      if (trimmed.startsWith('[')) {
        sections.push({
          lineIndex: idx,
          headerEndOffset: line.end,
          start: line.start,
          end: body.length,
          segments: parseTomlHeaderSegments(trimmed)
        })
      }
    }
    advanceTomlScannerState(line.content, state)
  }

  for (let i = 0; i < sections.length; i++) {
    sections[i].end = i + 1 < sections.length ? sections[i + 1].start : body.length
  }

  const byKey = new Map<string, {
    rootFields: Record<string, unknown>
    env: Record<string, string>
    headers: Record<string, string>
  }>()

  for (const sec of sections) {
    if (!sec.segments || sec.segments[0] !== 'mcp_servers' || !sec.segments[1]) continue
    const serverKey = sec.segments[1]
    const entry = byKey.get(serverKey) ?? { rootFields: {}, env: {}, headers: {} }
    const assignments = parseTomlSectionAssignments(body.slice(sec.headerEndOffset, sec.end))

    if (sec.segments.length === 2) {
      Object.assign(entry.rootFields, assignments)
      if (isRecord(assignments.env)) {
        for (const [k, v] of Object.entries(assignments.env)) {
          entry.env[k] = String(v ?? '')
        }
      }
      if (isRecord(assignments.http_headers)) {
        for (const [k, v] of Object.entries(assignments.http_headers)) {
          entry.headers[k] = String(v ?? '')
        }
      }
      if (isRecord(assignments.headers)) {
        for (const [k, v] of Object.entries(assignments.headers)) {
          entry.headers[k] = String(v ?? '')
        }
      }
    } else if (sec.segments[2] === 'env') {
      for (const [k, v] of Object.entries(assignments)) {
        entry.env[k] = String(v ?? '')
      }
    } else if (sec.segments[2] === 'http_headers' || sec.segments[2] === 'headers') {
      for (const [k, v] of Object.entries(assignments)) {
        entry.headers[k] = String(v ?? '')
      }
    }
    byKey.set(serverKey, entry)
  }

  const results: ParsedCodexMcpServer[] = []
  for (const [serverKey, entry] of byKey) {
    const spans = findTomlServerSpans(body, serverKey)
    const rawTomlBlock = spans.map(s => body.slice(s.start, s.end)).join('')
    const url = typeof entry.rootFields.url === 'string' ? entry.rootFields.url : undefined
    const command = typeof entry.rootFields.command === 'string' ? entry.rootFields.command : undefined
    const args = Array.isArray(entry.rootFields.args) ? entry.rootFields.args.map(String) : []
    const envVars = Array.isArray(entry.rootFields.env_vars) ? entry.rootFields.env_vars.map(String) : undefined
    const cwd = typeof entry.rootFields.cwd === 'string' ? entry.rootFields.cwd : undefined
    const rawType = typeof entry.rootFields.type === 'string' ? entry.rootFields.type.toLowerCase() : ''
    const transport: McpRawServerDef['transport'] = url
      ? (rawType === 'sse' ? 'sse' : rawType === 'ws' ? 'ws' : 'http')
      : 'stdio'

    results.push({
      serverKey,
      rawTomlBlock,
      def: {
        transport,
        ...(command !== undefined ? { command } : {}),
        ...(args.length ? { args } : {}),
        ...(Object.keys(entry.env).length ? { env: entry.env } : {}),
        ...(envVars ? { envVars } : {}),
        ...(cwd ? { cwd } : {}),
        ...(url ? { url } : {}),
        ...(Object.keys(entry.headers).length ? { headers: entry.headers } : {}),
        rawTomlBlock
      }
    })
  }
  return results
}

export function restoreMcpHubLedgerSync(ledgerPath: string): {
  ok: boolean
  restoredFiles: number
  restoredEntries: number
  errors: string[]
} {
  if (!ledgerPath || !existsSync(ledgerPath)) {
    return { ok: true, restoredFiles: 0, restoredEntries: 0, errors: [] }
  }
  let ledger: McpBackupLedger
  try {
    const raw = readFileSync(ledgerPath, 'utf8').replace(/^\uFEFF/, '')
    if (!raw.trim()) return { ok: true, restoredFiles: 0, restoredEntries: 0, errors: [] }
    ledger = JSON.parse(raw) as McpBackupLedger
  } catch (error) {
    return {
      ok: false,
      restoredFiles: 0,
      restoredEntries: 0,
      errors: [`读取备份账本失败: ${error instanceof Error ? error.message : String(error)}`]
    }
  }

  const entries = Array.isArray(ledger?.entries) ? ledger.entries : []
  if ((ledger?.state === 'native' && entries.length === 0) || entries.length === 0) {
    return { ok: true, restoredFiles: 0, restoredEntries: 0, errors: [] }
  }

  const byFile = new Map<string, McpLedgerEntry[]>()
  for (const entry of entries) {
    if (!entry || typeof entry.configPath !== 'string' || !entry.configPath) continue
    const list = byFile.get(entry.configPath) ?? []
    list.push(entry)
    byFile.set(entry.configPath, list)
  }

  let restoredFiles = 0
  let restoredEntries = 0
  const errors: string[] = []
  const failedEntries: McpLedgerEntry[] = []

  for (const [configPath, fileEntries] of byFile) {
    try {
      if (!existsSync(configPath)) {
        restoredEntries += fileEntries.length
        continue
      }
      const meta = lstatSync(configPath)
      if (!meta.isFile()) {
        errors.push(`目标配置不是普通文件: ${configPath}`)
        failedEntries.push(...fileEntries)
        continue
      }
      const rawText = readFileSync(configPath, 'utf8')
      if (fileEntries[0]?.format === 'toml') {
        let nextText = rawText
        for (const entry of fileEntries) {
          const replacement = entry.existed ? (entry.originalTomlBlock ?? '') : ''
          nextText = patchCodexMcpServerInToml(nextText, entry.serverKey, replacement)
        }
        if (nextText !== rawText) {
          writeFileAtomicSync(configPath, nextText, meta.mode)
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
      const doc = JSON.parse(trimmed) as Record<string, unknown>
      if (!isRecord(doc)) {
        errors.push(`JSON 配置根对象无效: ${configPath}`)
        failedEntries.push(...fileEntries)
        continue
      }

      let mutated = false
      for (const entry of fileEntries) {
        let container: Record<string, unknown> | null = null
        if (entry.jsonContainer === 'project' && entry.projectKey) {
          const projects = asRecord(doc.projects)
          const proj = projects ? asRecord(projects[entry.projectKey]) : null
          if (proj) {
            let servers = asRecord(proj.mcpServers)
            if (!servers) {
              if (!entry.existed) continue
              servers = {}
              proj.mcpServers = servers
            }
            container = servers
          }
        } else {
          let servers = asRecord(doc.mcpServers)
          if (!servers) {
            if (!entry.existed) continue
            servers = {}
            doc.mcpServers = servers
          }
          container = servers
        }
        if (!container) continue

        if (entry.existed && entry.originalJsonValue) {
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
        writeFileAtomicSync(configPath, bom + serialized, meta.mode)
      }
      restoredFiles++
      restoredEntries += fileEntries.length
    } catch (error) {
      errors.push(`回滚 ${configPath} 失败: ${error instanceof Error ? error.message : String(error)}`)
      failedEntries.push(...fileEntries)
    }
  }

  try {
    const nextLedger: McpBackupLedger = {
      version: 1,
      state: failedEntries.length ? 'rolling_back' : 'native',
      port: ledger?.port ?? 18971,
      updatedAt: Date.now(),
      entries: failedEntries
    }
    writeFileAtomicSync(ledgerPath, JSON.stringify(nextLedger, null, 2) + '\n')
  } catch (error) {
    errors.push(`更新账本状态失败: ${error instanceof Error ? error.message : String(error)}`)
  }

  return { ok: errors.length === 0, restoredFiles, restoredEntries, errors }
}

export function resolveLightNodeExecutable(explicitNode?: string): {
  command: string
  extraEnv: Record<string, string>
} {
  const candidates = [
    explicitNode,
    env.OMTC_NODE_EXE,
    env.ORCA_NODE_EXE
  ].filter((v): v is string => Boolean(v && v.trim()))

  for (const cand of candidates) {
    if (existsSync(cand.trim())) return { command: cand.trim(), extraEnv: {} }
  }

  const pathDirs = (env.PATH || env.Path || '').split(platform === 'win32' ? ';' : ':')
  for (const dir of pathDirs) {
    if (!dir.trim()) continue
    const candidate = join(dir.trim(), platform === 'win32' ? 'node.exe' : 'node')
    if (existsSync(candidate)) return { command: candidate, extraEnv: {} }
  }

  const wellKnown = [
    join(dirname(execPath), 'resources', 'bin', 'node.exe'),
    env.ProgramFiles ? join(env.ProgramFiles, 'nodejs', 'node.exe') : '',
    env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Programs', 'nodejs', 'node.exe') : '',
    'D:\\rea-suite\\node-v24.22.0\\node.exe'
  ].filter(Boolean)

  for (const cand of wellKnown) {
    if (existsSync(cand)) return { command: cand, extraEnv: {} }
  }

  return {
    command: execPath,
    extraEnv: { ELECTRON_RUN_AS_NODE: '1' }
  }
}

function resolveDefaultHubScriptPath(explicitPath?: string, isolatedDir?: string): string {
  if (explicitPath && explicitPath.trim()) return explicitPath.trim()
  const moduleDir = dirname(fileURLToPath(import.meta.url))
  const adjacent = resolve(moduleDir, '..', 'mcp', 'omtc-mcp-hub.mjs')
  if (existsSync(adjacent)) return adjacent

  const data = isolatedDir
    ? (basename(dirname(isolatedDir)) === 'plugins-data' ? dirname(dirname(isolatedDir)) : undefined)
    : env.ORCA_USER_DATA_PATH || (env.APPDATA && join(env.APPDATA, 'orca'))
  if (data) {
    const pluginId = (() => { try { return JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'orca-plugin.json'), 'utf8')).id } catch { return '' } })()
    const pluginRoot = (() => { try { for (const entry of readdirSync(join(data, 'plugins'), { withFileTypes: true })) { if (!entry.isDirectory()) continue; const root = join(data, 'plugins', entry.name); try { const hash = readFileSync(join(root, 'current'), 'utf8').trim(); const manifest = JSON.parse(readFileSync(join(root, hash, 'orca-plugin.json'), 'utf8')); if (manifest.id === pluginId || entry.name.endsWith('.' + pluginId)) return root } catch {} } } catch {} return '' })()
    try {
      if (!pluginRoot) throw new Error('plugin_not_found')
      const hash = readFileSync(join(pluginRoot, 'current'), 'utf8').trim()
      if (/^[a-f0-9]{64}$/.test(hash)) {
        const installed = join(pluginRoot, hash, 'mcp', 'omtc-mcp-hub.mjs')
        if (existsSync(installed)) return installed
      }
    } catch {}
  }

  return join(process.cwd(), 'mcp', 'omtc-mcp-hub.mjs')
}

async function defaultProcessSnapshot(signal?: AbortSignal): Promise<McpProcessRow[]> {
  if (platform !== 'win32') return []
  const script =
    '@(Get-CimInstance Win32_Process | ForEach-Object { ' +
    '[pscustomobject]@{ processId=[int]$_.ProcessId; parentProcessId=[int]$_.ParentProcessId; name=[string]$_.Name; commandLine=[string]$_.CommandLine; memoryBytes=[double]$_.WorkingSetSize } ' +
    '}) | ConvertTo-Json -Compress'
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 8_000, maxBuffer: 8 * 1024 * 1024, signal }
    )
    const trimmed = stdout.trim()
    if (!trimmed) return []
    const parsed = JSON.parse(trimmed)
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list.flatMap(item => {
      if (!isRecord(item)) return []
      const processId = typeof item.processId === 'number' ? item.processId : 0
      if (processId <= 0) return []
      return [{
        processId,
        parentProcessId: typeof item.parentProcessId === 'number' ? item.parentProcessId : 0,
        name: typeof item.name === 'string' ? item.name.trim() : '',
        commandLine: typeof item.commandLine === 'string' ? item.commandLine.trim() : '',
        memoryBytes: typeof item.memoryBytes === 'number' && Number.isFinite(item.memoryBytes) ? item.memoryBytes : 0
      }]
    })
  } catch {
    return []
  }
}

async function defaultDaemonRequest(
  method: 'GET' | 'POST',
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  timeoutMs = 3000
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolveReq, rejectReq) => {
    const parsed = new URL(url)
    const payload = body !== undefined ? JSON.stringify(body) : undefined
    const reqHeaders: Record<string, string> = { ...headers }
    if (payload !== undefined) {
      reqHeaders['Content-Type'] = 'application/json'
      reqHeaders['Content-Length'] = String(Buffer.byteLength(payload))
    }
    const req = httpRequest(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: parsed.pathname + parsed.search,
        method,
        headers: reqHeaders,
        timeout: timeoutMs
      },
      res => {
        const chunks: Buffer[] = []
        res.on('data', c => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json: unknown = text
          try { json = text.trim() ? JSON.parse(text) : {} } catch {}
          resolveReq({ status: res.statusCode ?? 0, body: json })
        })
      }
    )
    req.on('timeout', () => {
      req.destroy(new Error('MCP 共享中枢管理接口超时'))
    })
    req.on('error', rejectReq)
    if (payload !== undefined) req.write(payload)
    req.end()
  })
}

function isPidAlive(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return errorCode(error) === 'EPERM'
  }
}

function parsePatchedHubUrl(url: string): { port: number; serverId: string } | null {
  const match = /^http:\/\/127\.0\.0\.1:(\d+)\/mcp\/(?:[^/?#]+\/)?([^/?#]+)$/i.exec(url.trim())
  if (!match) return null
  return {
    port: Number(match[1]),
    serverId: decodeURIComponent(match[2])
  }
}

function normalizeJsonServerDef(raw: Record<string, unknown>): McpRawServerDef {
  const url = typeof raw.url === 'string' && raw.url.trim()
    ? raw.url.trim()
    : typeof raw.serverUrl === 'string' && raw.serverUrl.trim()
      ? raw.serverUrl.trim()
      : undefined
  const rawType = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : ''
  const command = typeof raw.command === 'string' ? raw.command.trim() : undefined
  const args = Array.isArray(raw.args) ? raw.args.map(String) : []
  const envMap: Record<string, string> = {}
  if (isRecord(raw.env)) {
    for (const [k, v] of Object.entries(raw.env)) {
      envMap[k] = String(v ?? '')
    }
  }
  const headersMap: Record<string, string> = {}
  if (isRecord(raw.headers)) {
    for (const [k, v] of Object.entries(raw.headers)) {
      headersMap[k] = String(v ?? '')
    }
  }
  const transport: McpRawServerDef['transport'] = url
    ? (rawType === 'sse' ? 'sse' : rawType === 'ws' ? 'ws' : 'http')
    : 'stdio'

  return {
    transport,
    ...(command !== undefined ? { command } : {}),
    ...(args.length ? { args } : {}),
    ...(Object.keys(envMap).length ? { env: envMap } : {}),
    ...(typeof raw.cwd === 'string' && raw.cwd.trim() ? { cwd: raw.cwd.trim() } : {}),
    ...(url ? { url } : {}),
    ...(Object.keys(headersMap).length ? { headers: headersMap } : {}),
    rawJson: structuredClone(raw)
  }
}

function sanitizeServerId(name: string): string {
  const clean = name.trim().replace(/[^a-zA-Z0-9._-]/g, '_')
  return clean || 'mcp-server'
}

function serverDefinitionSignature(def: McpRawServerDef): string {
  const sortedEnv = Object.entries(def.env ?? {}).sort(([a], [b]) => a.localeCompare(b))
  const normCmd = platform === 'win32'
    ? (def.command ?? '').replace(/\\/g, '/').toLowerCase()
    : (def.command ?? '')
  return JSON.stringify([
    def.transport,
    normCmd,
    def.args ?? [],
    sortedEnv,
    def.cwd ?? '',
    def.url ?? ''
  ])
}

function processMatchesServer(proc: McpProcessRow, item: { id: string; def: McpRawServerDef }): boolean {
  const cmdLine = proc.commandLine.toLowerCase()
  if (!cmdLine) return false
  if (cmdLine.includes('omtc-mcp-hub.mjs')) return false

  const command = (item.def.command ?? '').trim()
  const args = item.def.args ?? []
  const cmdBase = basename(command).toLowerCase()

  const meaningfulArgs = args.filter(a => {
    const clean = a.trim()
    if (!clean || clean.startsWith('-')) return false
    if (clean.length < 4) return false
    return !GENERIC_RUNTIMES.has(basename(clean).toLowerCase())
  })

  if (meaningfulArgs.length > 0) {
    const primary = meaningfulArgs[0].replace(/\\/g, '/').toLowerCase()
    const primaryBase = basename(primary)
    if (cmdLine.replace(/\\/g, '/').includes(primary) || (primaryBase.length >= 6 && cmdLine.includes(primaryBase))) {
      return true
    }
  }

  if (cmdBase && !GENERIC_RUNTIMES.has(cmdBase)) {
    return cmdLine.includes(cmdBase)
  }

  if (item.id.length >= 5 && cmdLine.includes(item.id.toLowerCase())) {
    return true
  }
  return false
}

function collectSubtreeMemory(processes: McpProcessRow[], rootPid: number | null): number {
  if (!rootPid || rootPid <= 0) return 0
  const byPid = new Map(processes.map(p => [p.processId, p]))
  const root = byPid.get(rootPid)
  if (!root) return 0
  const children = new Map<number, number[]>()
  for (const row of processes) {
    if (row.processId <= 0 || row.processId === row.parentProcessId) continue
    const list = children.get(row.parentProcessId) ?? []
    list.push(row.processId)
    children.set(row.parentProcessId, list)
  }
  let total = Math.max(0, root.memoryBytes ?? 0)
  const visited = new Set<number>([rootPid])
  const stack = [rootPid]
  while (stack.length) {
    const cur = stack.pop()!
    for (const child of children.get(cur) ?? []) {
      if (visited.has(child)) continue
      visited.add(child)
      stack.push(child)
      total += Math.max(0, byPid.get(child)?.memoryBytes ?? 0)
    }
  }
  return total
}

function collectSubtreePidSet(processes: McpProcessRow[], rootPid: number | null): Set<number> {
  const set = new Set<number>()
  if (!rootPid || rootPid <= 0) return set
  const children = new Map<number, number[]>()
  for (const row of processes) {
    if (row.processId <= 0 || row.processId === row.parentProcessId) continue
    const list = children.get(row.parentProcessId) ?? []
    list.push(row.processId)
    children.set(row.parentProcessId, list)
  }
  const stack = [rootPid]
  set.add(rootPid)
  while (stack.length) {
    const cur = stack.pop()!
    for (const child of children.get(cur) ?? []) {
      if (set.has(child)) continue
      set.add(child)
      stack.push(child)
    }
  }
  return set
}

export function createMcpHubManager(deps: McpHubManagerDeps = {}): McpHubManager {
  const now = deps.now ?? Date.now
  const settings = deps.settings ?? (() => DEFAULT_GLOBAL_SETTINGS)
  const enableBackground = deps.enableBackground === true
  const hasInjectedSources = Boolean(
    deps.claudeConfigPath !== undefined ||
    deps.codexConfigPath !== undefined ||
    deps.codexAccountsDir !== undefined ||
    deps.agyConfigPath !== undefined ||
    deps.agyPluginsDir !== undefined ||
    deps.dataDir !== undefined ||
    deps.ledgerPath !== undefined ||
    deps.lockPath !== undefined
  )
  const allowHostFiles = enableBackground || hasInjectedSources
  const { dataDir, legacyDir } = resolvePluginDataPaths({
    modulePath: fileURLToPath(import.meta.url),
    dataDir: deps.dataDir ?? (deps.ledgerPath ? dirname(deps.ledgerPath) : deps.lockPath ? dirname(deps.lockPath) : undefined),
    scan: allowHostFiles
  })
  const ledgerPath = deps.ledgerPath ?? join(dataDir, 'mcp-hub-backup-ledger.json')
  const lockPath = deps.lockPath ?? join(dataDir, 'mcp-hub.lock.json')
  const logPath = join(dataDir, 'mcp-hub.log')
  const logSecrets: string[] = []
  const logToDisk = createHubLogger(logPath, logSecrets)
  const logDiagnostic = (message: unknown): void => {
    logToDisk(message)
    deps.log?.(redactHubLog(message, logSecrets))
  }
  if (allowHostFiles) migrateHubLedger(dataDir, legacyDir, ledgerPath)
  const hubScriptPath = resolveDefaultHubScriptPath(deps.hubScriptPath, hasInjectedSources ? dataDir : undefined)
  const daemonRequest = deps.daemonRequest ?? defaultDaemonRequest
  const processSnapshot = deps.processSnapshot ?? (enableBackground ? defaultProcessSnapshot : async () => [])

  let storage: McpHubStorage = normalizeMcpHubStorage(null)
  let disposed = false
  let operationQueue = Promise.resolve()
  let watchTimer: ReturnType<typeof setTimeout> | undefined
  const watchers = new Map<string, FSWatcher>()
  const selfWrittenHashes = new Map<string, string>()
  const peakSingleBytesByServer = new Map<string, number>()

  let currentDaemon: {
    pid: number | null
    port: number
    token: string
    adminToken: string
    orcaPid: number | null
    online: boolean
  } = {
    pid: null,
    port: settings().mcpHubPort,
    token: '',
    adminToken: '',
    orcaPid: null,
    online: false
  }

  type GroupedServer = {
    id: string
    displayName: string
    classification: McpPoolClassification
    exemptReason: string | null
    enabled: boolean
    def: McpRawServerDef
    sources: McpDiscoveredSource[]
  }
  let lastGroups: GroupedServer[] = []

  const buildSummary = (
    servers: McpManagedServerItem[],
    ledgerBackedUpCount: number,
    daemonOnline: boolean,
    port: number,
    sentinelHealthy: boolean
  ): McpHubSummary => {
    const cur = settings()
    const poolable = servers.filter(s => s.classification === 'poolable')
    const exempt = servers.filter(s => s.classification === 'exempt')
    const activeChildCount = poolable.filter(s => s.runtimeState === 'shared_running').length
    const hibernatedChildCount = poolable.filter(s => s.runtimeState === 'shared_hibernated').length
    const savedMemoryBytes = poolable.reduce((sum, s) => sum + s.savedMemoryBytes, 0)
    return {
      enabled: cur.mcpHubEnabled,
      autoTakeover: cur.mcpHubAutoTakeover,
      daemonOnline,
      port,
      managedCount: servers.length,
      poolableCount: poolable.length,
      exemptCount: exempt.length,
      activeChildCount,
      hibernatedChildCount,
      savedMemoryBytes,
      ledgerBackedUpCount,
      sentinelHealthy
    }
  }

  let state: McpHubState = {
    summary: buildSummary([], 0, false, settings().mcpHubPort, false),
    daemonPid: null,
    orcaPid: null,
    watchedConfigCount: 0,
    ledgerState: 'native',
    lastScanAt: null,
    lastEventNote: null,
    servers: []
  }

  function resolveConfigLocations() {
    const home = homedir()
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming')
    const claudeConfigPath = deps.claudeConfigPath !== undefined
      ? deps.claudeConfigPath
      : (enableBackground ? join(home, '.claude.json') : null)
    const codexConfigPath = deps.codexConfigPath !== undefined
      ? deps.codexConfigPath
      : (enableBackground ? join(home, '.codex', 'config.toml') : null)
    const codexAccountsDir = deps.codexAccountsDir !== undefined
      ? deps.codexAccountsDir
      : (enableBackground ? join(appData, 'orca', 'codex-accounts') : null)
    const agyConfigPath = deps.agyConfigPath !== undefined
      ? deps.agyConfigPath
      : (enableBackground ? join(home, '.gemini', 'config', 'mcp_config.json') : null)
    const agyPluginsDir = deps.agyPluginsDir !== undefined
      ? deps.agyPluginsDir
      : (enableBackground ? join(home, '.gemini', 'config', 'plugins') : null)

    return {
      claudeConfigPath,
      codexConfigPath,
      codexAccountsDir,
      agyConfigPath,
      agyPluginsDir
    }
  }

  function readLedger(): McpBackupLedger {
    if (!allowHostFiles) {
      return { version: 1, state: 'native', port: settings().mcpHubPort, updatedAt: 0, entries: [] }
    }
    try {
      if (!existsSync(ledgerPath)) {
        return { version: 1, state: 'native', port: settings().mcpHubPort, updatedAt: 0, entries: [] }
      }
      const raw = readFileSync(ledgerPath, 'utf8').replace(/^\uFEFF/, '')
      if (!raw.trim()) {
        return { version: 1, state: 'native', port: settings().mcpHubPort, updatedAt: 0, entries: [] }
      }
      const parsed = JSON.parse(raw) as McpBackupLedger
      return {
        version: 1,
        state: parsed.state || 'native',
        port: typeof parsed.port === 'number' ? parsed.port : settings().mcpHubPort,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
        entries: Array.isArray(parsed.entries) ? parsed.entries : []
      }
    } catch {
      return { version: 1, state: 'native', port: settings().mcpHubPort, updatedAt: 0, entries: [] }
    }
  }

  function writeLedgerSync(ledger: McpBackupLedger): void {
    writeFileAtomicSync(ledgerPath, JSON.stringify(ledger, null, 2) + '\n')
  }

  async function resolveOrcaRootPid(processes?: McpProcessRow[]): Promise<number | null> {
    if (deps.resolveOrcaPid) {
      return deps.resolveOrcaPid()
    }
    const rows = processes ?? await processSnapshot().catch(() => [])
    if (rows.length > 0) {
      const byPid = new Map(rows.map(p => [p.processId, p]))
      let cursor = currentProcessPid
      const visited = new Set<number>()
      let topOrcaPid: number | null = null
      while (cursor > 0 && !visited.has(cursor)) {
        visited.add(cursor)
        const proc = byPid.get(cursor)
        if (!proc) break
        if (proc.name.toLowerCase() === 'orca.exe') {
          topOrcaPid = proc.processId
        }
        cursor = proc.parentProcessId
      }
      if (topOrcaPid) return topOrcaPid
    }
    return parentProcessPid > 0 ? parentProcessPid : currentProcessPid
  }

  async function scanAllSources(ledger: McpBackupLedger): Promise<{
    sources: McpDiscoveredSource[]
    watchedPaths: string[]
  }> {
    const locations = resolveConfigLocations()
    const sources: McpDiscoveredSource[] = []
    const watchedPaths: string[] = []

    const findLedgerOriginal = (
      configPath: string,
      serverKey: string,
      jsonContainer?: 'root' | 'project',
      projectKey?: string | null
    ): McpLedgerEntry | undefined => {
      const targetNorm = normalizePathCompare(configPath)
      return ledger.entries.find(e =>
        normalizePathCompare(e.configPath) === targetNorm &&
        e.serverKey === serverKey &&
        (e.jsonContainer ?? 'root') === (jsonContainer ?? 'root') &&
        (e.projectKey ?? null) === (projectKey ?? null)
      )
    }

    const resolvePatchedOrRaw = (
      client: McpClientKind,
      configPath: string,
      scope: McpConfigSourceRef['scope'],
      serverKey: string,
      format: 'json' | 'toml',
      def: McpRawServerDef,
      jsonContainer?: 'root' | 'project',
      projectKey?: string | null
    ): McpDiscoveredSource => {
      const hubMatch = def.url ? parsePatchedHubUrl(def.url) : null
      if (!hubMatch) {
        return {
          client,
          configPath,
          scope,
          serverKey,
          format,
          ...(jsonContainer ? { jsonContainer, projectKey: projectKey ?? null } : {}),
          def,
          patchedByHub: false
        }
      }
      const backup = findLedgerOriginal(configPath, serverKey, jsonContainer, projectKey)
      let restoredDef = def
      if (backup?.existed) {
        if (format === 'json' && backup.originalJsonValue) {
          restoredDef = normalizeJsonServerDef(backup.originalJsonValue)
        } else if (format === 'toml' && backup.originalTomlBlock) {
          const parsedOriginal = parseCodexMcpServersFromToml(backup.originalTomlBlock)
          const match = parsedOriginal.find(p => p.serverKey === serverKey) ?? parsedOriginal[0]
          if (match) restoredDef = match.def
        }
      }
      return {
        client,
        configPath,
        scope,
        serverKey,
        format,
        ...(jsonContainer ? { jsonContainer, projectKey: projectKey ?? null } : {}),
        def: restoredDef,
        patchedByHub: true,
        patchedServerId: backup?.serverId ?? hubMatch.serverId
      }
    }

    const scanJsonConfig = async (
      client: McpClientKind,
      configPath: string,
      scope: McpConfigSourceRef['scope'],
      includeProjects: boolean
    ) => {
      watchedPaths.push(configPath)
      try {
        const meta = await lstat(configPath)
        if (!meta.isFile()) return
        const text = (await readFile(configPath, 'utf8')).replace(/^\uFEFF/, '').trim()
        if (!text) return
        const doc = JSON.parse(text) as unknown
        if (!isRecord(doc)) return
        if (isRecord(doc.mcpServers)) {
          for (const [serverKey, val] of Object.entries(doc.mcpServers)) {
            if (!isRecord(val)) continue
            sources.push(resolvePatchedOrRaw(
              client, configPath, scope, serverKey, 'json', normalizeJsonServerDef(val), 'root', null
            ))
          }
        }
        if (includeProjects && isRecord(doc.projects)) {
          for (const [projectKey, projVal] of Object.entries(doc.projects)) {
            if (!isRecord(projVal) || !isRecord(projVal.mcpServers)) continue
            for (const [serverKey, val] of Object.entries(projVal.mcpServers)) {
              if (!isRecord(val)) continue
              sources.push(resolvePatchedOrRaw(
                client, configPath, 'project', serverKey, 'json', normalizeJsonServerDef(val), 'project', projectKey
              ))
            }
          }
        }
      } catch {
        // Ignore absent or partially written JSON files on scan.
      }
    }

    const scanTomlConfig = async (
      configPath: string,
      scope: 'global' | 'account'
    ) => {
      watchedPaths.push(configPath)
      try {
        const meta = await lstat(configPath)
        if (!meta.isFile()) return
        const text = await readFile(configPath, 'utf8')
        if (!text.trim()) return
        for (const item of parseCodexMcpServersFromToml(text)) {
          sources.push(resolvePatchedOrRaw(
            'codex', configPath, scope, item.serverKey, 'toml', item.def
          ))
        }
      } catch {
        // Ignore absent or unreadable TOML files.
      }
    }

    if (locations.claudeConfigPath) {
      await scanJsonConfig('claude', locations.claudeConfigPath, 'global', true)
    }

    const wsRoots = deps.workspaceRoots?.() ?? []
    const seenMcpJson = new Set<string>()
    for (const root of wsRoots) {
      if (!root?.trim()) continue
      const mcpJsonPath = join(root.trim(), '.mcp.json')
      const key = normalizePathCompare(mcpJsonPath)
      if (seenMcpJson.has(key)) continue
      seenMcpJson.add(key)
      await scanJsonConfig('claude', mcpJsonPath, 'project', false)
    }

    if (locations.codexConfigPath) {
      await scanTomlConfig(locations.codexConfigPath, 'global')
    }

    if (locations.codexAccountsDir) {
      try {
        const entries = await readdir(locations.codexAccountsDir, { withFileTypes: true })
        for (const dirent of entries) {
          if (!dirent.isDirectory()) continue
          await scanTomlConfig(join(locations.codexAccountsDir, dirent.name, 'home', 'config.toml'), 'account')
        }
      } catch {}
    }

    if (locations.agyConfigPath) {
      await scanJsonConfig('agy', locations.agyConfigPath, 'global', false)
    }

    if (locations.agyPluginsDir) {
      try {
        const entries = await readdir(locations.agyPluginsDir, { withFileTypes: true })
        for (const dirent of entries) {
          if (!dirent.isDirectory()) continue
          await scanJsonConfig('agy', join(locations.agyPluginsDir, dirent.name, 'mcp_config.json'), 'plugin', false)
        }
      } catch {}
    }

    return { sources, watchedPaths }
  }

  function groupSources(sources: McpDiscoveredSource[]): GroupedServer[] {
    const bucketByName = new Map<string, Array<{
      sig: string
      serverKey: string
      classification: McpPoolClassification
      exemptReason: string | null
      def: McpRawServerDef
      sources: McpDiscoveredSource[]
      patchedIdHint: string | null
    }>>()

    for (const src of sources) {
      const sig = serverDefinitionSignature(src.def)
      const list = bucketByName.get(src.serverKey) ?? []
      let bucket = list.find(b => b.sig === sig)
      if (!bucket) {
        const { classification, exemptReason } = classifyMcpServer(src.serverKey, src.def)
        bucket = {
          sig,
          serverKey: src.serverKey,
          classification,
          exemptReason,
          def: src.def,
          sources: [],
          patchedIdHint: src.patchedServerId ?? null
        }
        list.push(bucket)
        bucketByName.set(src.serverKey, list)
      }
      if (!bucket.patchedIdHint && src.patchedServerId) {
        bucket.patchedIdHint = src.patchedServerId
      }
      bucket.sources.push(src)
    }

    const usedIds = new Set<string>()
    const groups: GroupedServer[] = []
    for (const [serverKey, list] of bucketByName) {
      for (let i = 0; i < list.length; i++) {
        const bucket = list[i]
        const baseId = sanitizeServerId(serverKey)
        let id = bucket.patchedIdHint && !usedIds.has(bucket.patchedIdHint)
          ? bucket.patchedIdHint
          : list.length === 1 && !usedIds.has(baseId)
            ? baseId
            : `${baseId}-${sha256Hex(bucket.sig).slice(0, 6)}`
        while (usedIds.has(id)) {
          id = `${baseId}-${sha256Hex(bucket.sig + id).slice(0, 6)}`
        }
        usedIds.add(id)
        const override = storage.serverOverrides[id]
        const enabled = bucket.classification === 'poolable'
          ? (typeof override === 'boolean' ? override : true)
          : false
        groups.push({
          id,
          displayName: serverKey,
          classification: bucket.classification,
          exemptReason: bucket.exemptReason,
          enabled,
          def: bucket.def,
          sources: bucket.sources
        })
      }
    }

    groups.sort((a, b) => a.id.localeCompare(b.id))
    return groups
  }

  function buildManagedItems(
    groups: GroupedServer[],
    daemonStatus: McpHubDaemonStatus | null,
    processes: McpProcessRow[]
  ): McpManagedServerItem[] {
    const daemonMap = new Map((daemonStatus?.servers ?? []).map(s => [s.id, s]))
    const daemonTreePids = collectSubtreePidSet(processes, daemonStatus?.pid ?? null)
    const activePort = daemonStatus?.online ? daemonStatus.port : currentDaemon.port

    return groups.map(group => {
      const ds = daemonMap.get(group.id)
      const clients = [...new Set(group.sources.map(s => s.client))]
      const anyPatched = group.sources.some(s => s.patchedByHub)
      const allPatched = group.sources.length > 0 && group.sources.every(s => s.patchedByHub)
      const commandPreview = redactCommandPreview(group.def.command, group.def.args) ||
        (group.def.url ? redactTokenInUrl(group.def.url) : group.displayName)

      let runtimeState: McpServerRuntimeState
      if (group.classification === 'exempt') {
        runtimeState = 'exempt_isolated'
      } else if (anyPatched && ds) {
        runtimeState = ds.runtimeState
      } else if (anyPatched && !daemonStatus?.online) {
        runtimeState = 'native_stdio'
      } else {
        runtimeState = 'native_stdio'
      }

      const sharedPid = runtimeState === 'shared_running' ? (ds?.pid ?? null) : null
      const sharedTreeSet = collectSubtreePidSet(processes, sharedPid)
      const rawMatches = processes.filter(proc => {
        if (daemonTreePids.has(proc.processId) || sharedTreeSet.has(proc.processId)) return false
        return processMatchesServer(proc, { id: group.id, def: group.def })
      })
      const rawProcessCount = rawMatches.length
      const rawMemoryBytes = rawMatches.reduce((sum, p) => sum + Math.max(0, p.memoryBytes ?? 0), 0)

      const sharedProcessCount = sharedPid ? 1 : 0
      const sharedMemoryBytes = sharedPid ? collectSubtreeMemory(processes, sharedPid) : 0

      if (sharedMemoryBytes > 0) {
        peakSingleBytesByServer.set(group.id, sharedMemoryBytes)
      } else if (rawProcessCount > 0 && rawMemoryBytes > 0) {
        peakSingleBytesByServer.set(group.id, Math.round(rawMemoryBytes / rawProcessCount))
      }

      let savedMemoryBytes = 0
      if (anyPatched && group.classification === 'poolable') {
        const peakUnit = peakSingleBytesByServer.get(group.id) ?? 0
        const baseline = rawMemoryBytes > 0
          ? rawMemoryBytes
          : peakUnit > 0
            ? peakUnit * Math.max(1, clients.length)
            : 0
        savedMemoryBytes = Math.max(0, baseline - sharedMemoryBytes)
      }

      return {
        id: group.id,
        displayName: group.displayName,
        classification: group.classification,
        exemptReason: group.exemptReason,
        enabled: group.enabled,
        runtimeState,
        clients,
        sources: group.sources.map(s => ({
          client: s.client,
          configPath: s.configPath,
          scope: s.scope,
          currentlyPatched: s.patchedByHub
        })),
        commandPreview,
        sharedEndpointPreview: group.classification === 'poolable' && (allPatched || anyPatched)
          ? formatSharedEndpointPreview(activePort, group.id)
          : null,
        rawProcessCount,
        rawMemoryBytes,
        sharedProcessCount,
        sharedMemoryBytes,
        savedMemoryBytes,
        inFlightRequests: ds?.inFlightRequests ?? 0,
        totalRoutedRequests: ds?.totalRoutedRequests ?? 0,
        lastRpcAt: ds?.lastRpcAt ?? null,
        sharedPid
      }
    })
  }

  function refreshWatchers(watchedPaths: string[]): number {
    if (!enableBackground && !hasInjectedSources) return 0
    if (disposed) return 0
    const desired = new Set<string>()
    for (const filePath of watchedPaths) {
      if (existsSync(filePath)) desired.add(filePath)
      const parent = dirname(filePath)
      if (existsSync(parent)) desired.add(parent)
    }

    for (const [watched, w] of watchers) {
      if (!desired.has(watched)) {
        w.close()
        watchers.delete(watched)
      }
    }

    for (const target of desired) {
      if (watchers.has(target)) continue
      try {
        const w = watch(target, { persistent: false }, (_event, filename) => {
          if (disposed) return
          const candidatePath = filename ? join(target, String(filename)) : target
          const expectedHash = selfWrittenHashes.get(normalizePathCompare(candidatePath)) ??
            selfWrittenHashes.get(normalizePathCompare(target))
          if (expectedHash) {
            try {
              const curHash = sha256Hex(readFileSync(existsSync(candidatePath) ? candidatePath : target))
              if (curHash === expectedHash) return
            } catch {}
          }
          clearTimeout(watchTimer)
          watchTimer = setTimeout(() => {
            if (!disposed) {
              void rescan({ applyTakeover: settings().mcpHubAutoTakeover && settings().mcpHubEnabled })
            }
          }, WATCH_DEBOUNCE_MS)
          watchTimer.unref?.()
        })
        w.on('error', () => {
          w.close()
          if (watchers.get(target) === w) watchers.delete(target)
        })
        watchers.set(target, w)
      } catch {}
    }

    return watchers.size
  }

  async function probeDaemon(): Promise<McpHubDaemonStatus | null> {
    if (!allowHostFiles && !deps.daemonRequest) return null
    if (allowHostFiles && !currentDaemon.token) {
      const candidates = [...new Set([lockPath, ...(legacyDir ? [join(legacyDir, 'mcp-hub.lock.json')] : [])])]
      for (const candidate of candidates) {
        try {
          const lockRaw = JSON.parse(readFileSync(candidate, 'utf8')) as Record<string, unknown>
          if (
            typeof lockRaw.pid === 'number' &&
            typeof lockRaw.port === 'number' &&
            isHubToken(lockRaw.token) &&
            typeof lockRaw.adminToken === 'string'
          ) {
            const stableToken = loadHubToken(dataDir, legacyDir, ledgerPath, lockPath)
            if (lockRaw.token !== stableToken) continue
            const health = await daemonRequest(
              'GET',
              `http://127.0.0.1:${lockRaw.port}/internal/health`,
              { 'x-omtc-admin-token': lockRaw.adminToken },
              undefined,
              1500
            )
            if (health.status !== 200 || !isRecord(health.body) || health.body.ok !== true) continue
            logSecrets.push(lockRaw.token, lockRaw.adminToken)
            if (candidate !== lockPath) writeHubFileAtomic(lockPath, JSON.stringify(lockRaw) + '\n')
            currentDaemon = {
              pid: lockRaw.pid,
              port: lockRaw.port,
              token: lockRaw.token,
              adminToken: lockRaw.adminToken,
              orcaPid: typeof lockRaw.orcaPid === 'number' ? lockRaw.orcaPid : null,
              online: false
            }
            break
          }
        } catch {}
      }
    }

    if (!currentDaemon.adminToken || !currentDaemon.port) return null
    try {
      const resp = await daemonRequest(
        'GET',
        `http://127.0.0.1:${currentDaemon.port}/internal/health`,
        { 'x-omtc-admin-token': currentDaemon.adminToken },
        undefined,
        1500
      )
      if (resp.status === 200 && isRecord(resp.body) && resp.body.ok === true) {
        const body = resp.body as McpHubDaemonStatus
        currentDaemon = {
          ...currentDaemon,
          pid: typeof body.pid === 'number' ? body.pid : currentDaemon.pid,
          port: typeof body.port === 'number' ? body.port : currentDaemon.port,
          orcaPid: typeof body.orcaPid === 'number' ? body.orcaPid : currentDaemon.orcaPid,
          online: true
        }
        return { ...body, online: true } as McpHubDaemonStatus
      }
    } catch {}
    currentDaemon.online = false
    return null
  }

  async function ensureDaemonRunning(groups: GroupedServer[]): Promise<McpHubDaemonStatus> {
    const cur = settings()
    const poolPayload = groups
      .filter(g => g.classification === 'poolable')
      .map(g => ({
        id: g.id,
        command: g.def.command ?? '',
        args: g.def.args ?? [],
        env: g.def.env ?? {},
        cwd: g.def.cwd,
        enabled: g.enabled
      }))

    const existing = await probeDaemon()
    if (existing && existing.online && existing.port === cur.mcpHubPort) {
      await daemonRequest(
        'POST',
        `http://127.0.0.1:${existing.port}/internal/worker-attached`,
        { 'x-omtc-admin-token': currentDaemon.adminToken },
        { ledgerPath, lockPath, logPath },
        1500
      ).catch(() => {})
      const synced = await daemonRequest(
        'POST',
        `http://127.0.0.1:${existing.port}/internal/sync-pool`,
        { 'x-omtc-admin-token': currentDaemon.adminToken },
        { idleMinutes: cur.mcpHubIdleMinutes, servers: poolPayload },
        2000
      )
      if (synced.status === 200 && isRecord(synced.body)) {
        return { ...(synced.body as McpHubDaemonStatus), online: true }
      }
      return existing
    }

    if (existing && existing.online && existing.port !== cur.mcpHubPort) {
      await daemonRequest(
        'POST',
        `http://127.0.0.1:${existing.port}/internal/shutdown`,
        { 'x-omtc-admin-token': currentDaemon.adminToken },
        { restoreNative: false },
        1500
      ).catch(() => {})
      currentDaemon.online = false
      await delay(100)
    }

    const orcaPid = await resolveOrcaRootPid()
    const token = loadHubToken(dataDir, legacyDir, ledgerPath, lockPath)
    const adminToken = randomBytes(24).toString('hex')
    logSecrets.push(token, adminToken)
    const port = cur.mcpHubPort

    if (deps.spawnDaemon) {
      const nodeSpec = resolveLightNodeExecutable(deps.nodeExecutable)
      const spawned = await deps.spawnDaemon({
        command: nodeSpec.command,
        args: [
          hubScriptPath,
          '--port',
          String(port),
          ...(orcaPid ? ['--orca-pid', String(orcaPid)] : []),
          '--ledger',
          ledgerPath,
          '--lock',
          lockPath,
          '--idle-minutes',
          String(cur.mcpHubIdleMinutes)
        ],
        env: {
          ...nodeSpec.extraEnv,
          OMTC_HUB_TOKEN: token,
          OMTC_HUB_ADMIN_TOKEN: adminToken,
          OMTC_HUB_LOG: logPath,
          OMTC_HUB_INITIAL_SERVERS: JSON.stringify(poolPayload)
        }
      })
      currentDaemon = {
        pid: spawned.pid,
        port: spawned.port,
        token: spawned.token,
        adminToken: spawned.adminToken,
        orcaPid,
        online: true
      }
      const health = await probeDaemon()
      return health ?? {
        ok: true,
        pid: spawned.pid,
        port: spawned.port,
        orcaPid,
        servers: poolPayload.map(s => ({
          id: s.id,
          enabled: s.enabled,
          runtimeState: 'shared_hibernated',
          pid: null,
          inFlightRequests: 0,
          totalRoutedRequests: 0,
          lastRpcAt: null
        }))
      }
    }

    const nodeSpec = resolveLightNodeExecutable(deps.nodeExecutable)
    await mkdir(dirname(lockPath), { recursive: true })
    const spawnEnv: Record<string, string> = {
      ...Object.fromEntries(Object.entries(env).filter((pair): pair is [string, string] => typeof pair[1] === 'string')),
      ...nodeSpec.extraEnv,
      OMTC_HUB_TOKEN: token,
      OMTC_HUB_ADMIN_TOKEN: adminToken,
      OMTC_HUB_LOG: logPath,
      OMTC_HUB_INITIAL_SERVERS: JSON.stringify(poolPayload)
    }
    if (!nodeSpec.extraEnv.ELECTRON_RUN_AS_NODE) {
      delete spawnEnv.ELECTRON_RUN_AS_NODE
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(
        nodeSpec.command,
        [
          hubScriptPath,
          '--port',
          String(port),
          ...(orcaPid ? ['--orca-pid', String(orcaPid)] : []),
          '--ledger',
          ledgerPath,
          '--lock',
          lockPath,
          '--idle-minutes',
          String(cur.mcpHubIdleMinutes)
        ],
        {
          detached: true,
          stdio: ['ignore', 'ignore', 'pipe'],
          windowsHide: true,
          env: spawnEnv
        }
      )
    } catch (error) {
      logDiagnostic(`MCP Hub spawn failed: ${String(error)}`)
      throw error
    }
    if (child.stderr) captureHubStderr(child.stderr, logDiagnostic, 'MCP Hub')
    let startupError: Error | undefined
    child.on('error', error => {
      startupError = error
      logDiagnostic(`MCP Hub process error: ${error.stack ?? error.message}`)
    })
    child.on('exit', (code, signal) => logDiagnostic(`MCP Hub exited (code=${code}, signal=${signal})`))
    child.unref()

    currentDaemon = {
      pid: child.pid ?? null,
      port,
      token,
      adminToken,
      orcaPid,
      online: false
    }

    for (let attempt = 0; attempt < 40; attempt++) {
      await delay(75)
      if (startupError) throw startupError
      const status = await probeDaemon()
      if (status?.online) {
        return status
      }
    }
    logDiagnostic(`MCP Hub startup timed out (port=${port}, pid=${child.pid ?? 'unknown'})`)
    throw new Error(`MCP 共享中枢守护进程启动超时 (port=${port})`)
  }

  async function applyWalTakeover(groups: GroupedServer[], daemon: McpHubDaemonStatus): Promise<number> {
    const existingLedger = readLedger()
    if (existingLedger.state === 'applying' || existingLedger.state === 'rolling_back') {
      restoreMcpHubLedgerSync(ledgerPath)
    }
    const baseLedger = readLedger()
    const preservedEntries = baseLedger.entries.map(entry => ({ ...entry }))

    type PendingFilePatch = {
      format: 'json' | 'toml'
      sources: Array<{
        group: GroupedServer
        src: McpDiscoveredSource
      }>
    }
    const patchesByFile = new Map<string, PendingFilePatch>()
    const newLedgerEntries: McpLedgerEntry[] = []

    for (const group of groups) {
      if (group.classification !== 'poolable' || !group.enabled) continue
      for (const src of group.sources) {
        // src.def can be the ledger's native stdio backup. Compare the fully
        // rendered target with fresh disk bytes below, including auth and route.
        const fileBucket = patchesByFile.get(src.configPath) ?? {
          format: src.format,
          sources: []
        }
        fileBucket.sources.push({ group, src })
        patchesByFile.set(src.configPath, fileBucket)
      }
    }

    if (patchesByFile.size === 0) {
      return 0
    }

    const fileCache = new Map<string, { rawBytes: Buffer; rawText: string; mode: number }>()
    for (const [configPath, patchSpec] of patchesByFile) {
      const meta = await lstat(configPath)
      if (!meta.isFile()) throw new Error(`配置文件不是普通文件: ${configPath}`)
      const rawBytes = await readFile(configPath)
      const rawText = rawBytes.toString('utf8')
      fileCache.set(configPath, { rawBytes, rawText, mode: meta.mode })

      const jsonBody = rawText.replace(/^\uFEFF/, '').trim()
      const parsedJson = patchSpec.format === 'json'
        ? (jsonBody ? JSON.parse(jsonBody) : {}) as Record<string, unknown>
        : null

      for (const { group, src } of patchSpec.sources) {
        const existingBackup = preservedEntries.find(e =>
          normalizePathCompare(e.configPath) === normalizePathCompare(configPath) &&
          e.serverKey === src.serverKey &&
          (e.jsonContainer ?? 'root') === (src.jsonContainer ?? 'root') &&
          (e.projectKey ?? null) === (src.projectKey ?? null)
        )
        if (existingBackup) {
          existingBackup.serverId = group.id
          continue
        }

        if (patchSpec.format === 'toml') {
          const parsed = parseCodexMcpServersFromToml(rawText).find(p => p.serverKey === src.serverKey)
          newLedgerEntries.push({
            client: src.client,
            scope: src.scope,
            configPath,
            format: 'toml',
            serverKey: src.serverKey,
            serverId: group.id,
            existed: Boolean(parsed),
            originalJsonValue: null,
            originalTomlBlock: parsed?.rawTomlBlock ?? null,
            patchedSha256: '',
            updatedAt: now()
          })
        } else {
          let originalVal: Record<string, unknown> | null = null
          if (parsedJson) {
            if (src.jsonContainer === 'project' && src.projectKey) {
              const projects = asRecord(parsedJson.projects)
              const proj = projects ? asRecord(projects[src.projectKey]) : null
              const serversObj = proj ? asRecord(proj.mcpServers) : null
              const existingEntry = serversObj ? asRecord(serversObj[src.serverKey]) : null
              if (existingEntry) {
                originalVal = structuredClone(existingEntry)
              }
            } else {
              const serversObj = asRecord(parsedJson.mcpServers)
              const existingEntry = serversObj ? asRecord(serversObj[src.serverKey]) : null
              if (existingEntry) {
                originalVal = structuredClone(existingEntry)
              }
            }
          }
          newLedgerEntries.push({
            client: src.client,
            scope: src.scope,
            configPath,
            format: 'json',
            serverKey: src.serverKey,
            serverId: group.id,
            jsonContainer: src.jsonContainer ?? 'root',
            projectKey: src.projectKey ?? null,
            existed: originalVal !== null,
            originalJsonValue: originalVal,
            originalTomlBlock: null,
            patchedSha256: '',
            updatedAt: now()
          })
        }
      }
    }

    const combinedEntries = [...preservedEntries, ...newLedgerEntries]
    const pendingWrites = new Map<string, Buffer>()
    for (const [configPath, patchSpec] of patchesByFile) {
      const cached = fileCache.get(configPath)!
      let nextText: string
      if (patchSpec.format === 'toml') {
        let working = cached.rawText
        const bom = working.startsWith('\uFEFF') ? '\uFEFF' : ''
        const eol = detectEol(working.slice(bom.length))
        for (const { group, src } of patchSpec.sources) {
          const url = `http://127.0.0.1:${daemon.port}/mcp/${currentDaemon.token}/${group.id}`
          const block = buildCodexPatchedTomlBlock(src.serverKey, url, currentDaemon.token, eol)
          working = patchCodexMcpServerInToml(working, src.serverKey, block)
        }
        nextText = working
      } else {
        const bom = cached.rawText.startsWith('\uFEFF') ? '\uFEFF' : ''
        const body = cached.rawText.slice(bom.length)
        const eol = detectEol(body)
        const indent = detectJsonIndent(body)
        const trailing = body.endsWith('\n') ? eol : ''
        const doc = (body.trim() ? JSON.parse(body) : {}) as Record<string, unknown>

        for (const { group, src } of patchSpec.sources) {
          const url = `http://127.0.0.1:${daemon.port}/mcp/${currentDaemon.token}/${group.id}`
          const payload = src.client === 'claude'
            ? { type: 'http', url, headers: { Authorization: `Bearer ${currentDaemon.token}` } }
            : { url, headers: { Authorization: `Bearer ${currentDaemon.token}` } }

          if (src.jsonContainer === 'project' && src.projectKey) {
            if (!isRecord(doc.projects)) doc.projects = {}
            const projects = doc.projects as Record<string, unknown>
            if (!isRecord(projects[src.projectKey])) projects[src.projectKey] = {}
            const proj = projects[src.projectKey] as Record<string, unknown>
            if (!isRecord(proj.mcpServers)) proj.mcpServers = {}
            ;(proj.mcpServers as Record<string, unknown>)[src.serverKey] = payload
          } else {
            if (!isRecord(doc.mcpServers)) doc.mcpServers = {}
            ;(doc.mcpServers as Record<string, unknown>)[src.serverKey] = payload
          }
        }
        nextText = bom + JSON.stringify(doc, null, indent).replace(/\n/g, eol) + trailing
      }

      const nextBytes = Buffer.from(nextText, 'utf8')
      const nextHash = sha256Hex(nextBytes)
      if (!nextBytes.equals(cached.rawBytes)) pendingWrites.set(configPath, nextBytes)
      for (const entry of combinedEntries) {
        if (normalizePathCompare(entry.configPath) === normalizePathCompare(configPath) && entry.patchedSha256 !== nextHash) {
          entry.patchedSha256 = nextHash
          entry.updatedAt = now()
        }
      }
    }

    if (!pendingWrites.size && baseLedger.state === 'applied' && baseLedger.port === daemon.port &&
      JSON.stringify(combinedEntries) === JSON.stringify(baseLedger.entries)) {
      return 0
    }

    writeLedgerSync({
      version: 1,
      state: 'applying',
      port: daemon.port,
      updatedAt: now(),
      entries: combinedEntries
    })

    try {
      for (const [configPath, nextBytes] of pendingWrites) {
        const cached = fileCache.get(configPath)!
        selfWrittenHashes.set(normalizePathCompare(configPath), sha256Hex(nextBytes))
        await writeFileAtomicAsync(configPath, nextBytes, cached.rawBytes, cached.mode)
      }

      writeLedgerSync({
        version: 1,
        state: 'applied',
        port: daemon.port,
        updatedAt: now(),
        entries: combinedEntries
      })
      return pendingWrites.size
    } catch (error) {
      restoreMcpHubLedgerSync(ledgerPath)
      throw error
    }
  }

  async function restoreSingleServerSources(serverId: string): Promise<void> {
    const ledger = readLedger()
    if (!ledger.entries.length) return
    const group = lastGroups.find(g => g.id === serverId)
    const targetEntries = ledger.entries.filter(e =>
      e.serverId === serverId ||
      (group && group.sources.some(s =>
        normalizePathCompare(s.configPath) === normalizePathCompare(e.configPath) &&
        s.serverKey === e.serverKey &&
        (s.jsonContainer ?? 'root') === (e.jsonContainer ?? 'root') &&
        (s.projectKey ?? null) === (e.projectKey ?? null)
      ))
    )
    if (!targetEntries.length) return

    const targetSet = new Set(targetEntries)
    const byFile = new Map<string, McpLedgerEntry[]>()
    for (const entry of targetEntries) {
      const list = byFile.get(entry.configPath) ?? []
      list.push(entry)
      byFile.set(entry.configPath, list)
    }

    for (const [configPath, entries] of byFile) {
      if (!existsSync(configPath)) continue
      const meta = await lstat(configPath)
      if (!meta.isFile()) continue
      const rawBytes = await readFile(configPath)
      const rawText = rawBytes.toString('utf8')

      let nextText = rawText
      if (entries[0]?.format === 'toml') {
        for (const entry of entries) {
          nextText = patchCodexMcpServerInToml(nextText, entry.serverKey, entry.existed ? (entry.originalTomlBlock ?? '') : '')
        }
      } else {
        const bom = rawText.startsWith('\uFEFF') ? '\uFEFF' : ''
        const body = rawText.slice(bom.length)
        const eol = detectEol(body)
        const indent = detectJsonIndent(body)
        const trailing = body.endsWith('\n') ? eol : ''
        const doc = JSON.parse(body.trim()) as Record<string, unknown>
        if (isRecord(doc)) {
          for (const entry of entries) {
            let container: Record<string, unknown> | null = null
            if (entry.jsonContainer === 'project' && entry.projectKey) {
              const projects = asRecord(doc.projects)
              const proj = projects ? asRecord(projects[entry.projectKey]) : null
              if (proj) {
                let servers = asRecord(proj.mcpServers)
                if (!servers) {
                  servers = {}
                  proj.mcpServers = servers
                }
                container = servers
              }
            } else {
              let servers = asRecord(doc.mcpServers)
              if (!servers) {
                servers = {}
                doc.mcpServers = servers
              }
              container = servers
            }
            if (!container) continue
            if (entry.existed && entry.originalJsonValue) {
              container[entry.serverKey] = structuredClone(entry.originalJsonValue)
            } else {
              delete container[entry.serverKey]
            }
          }
          nextText = bom + JSON.stringify(doc, null, indent).replace(/\n/g, eol) + trailing
        }
      }

      if (nextText !== rawText) {
        const nextBytes = Buffer.from(nextText, 'utf8')
        selfWrittenHashes.set(normalizePathCompare(configPath), sha256Hex(nextBytes))
        await writeFileAtomicAsync(configPath, nextBytes, rawBytes, meta.mode)
      }
    }

    const remaining = ledger.entries.filter(e => !targetSet.has(e))
    writeLedgerSync({
      version: 1,
      state: remaining.length ? 'applied' : 'native',
      port: ledger.port,
      updatedAt: now(),
      entries: remaining
    })
  }

  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = operationQueue.then(work)
    operationQueue = next.then(() => {}, () => {})
    return next
  }

  function rescan(options: { applyTakeover?: boolean; signal?: AbortSignal } = {}): Promise<McpHubState> {
    return enqueue(() => performScan({
      applyTakeover: options.applyTakeover,
      signal: options.signal
    }))
  }

  async function performScan(options: { applyTakeover?: boolean; signal?: AbortSignal; note?: string } = {}): Promise<McpHubState> {
    if (disposed) return state
    const cur = settings()
    let ledger = readLedger()
    if (ledger.state === 'applying' || ledger.state === 'rolling_back') {
      restoreMcpHubLedgerSync(ledgerPath)
      ledger = readLedger()
    }

    const { sources, watchedPaths } = await scanAllSources(ledger)
    const groups = groupSources(sources)
    lastGroups = groups

    const processes = await processSnapshot(options.signal).catch(() => [])
    let daemonStatus = await probeDaemon()

    const shouldApplyTakeover = Boolean(
      !disposed &&
      options.applyTakeover &&
      cur.mcpHubEnabled &&
      groups.some(g => g.classification === 'poolable' && g.enabled)
    )

    let eventNote = options.note ?? null
    if (shouldApplyTakeover) {
      try {
        daemonStatus = await ensureDaemonRunning(groups)
      } catch (error) {
        logDiagnostic(`MCP Hub startup failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
        throw error
      }
      const modified = await applyWalTakeover(groups, daemonStatus)
      ledger = readLedger()
      if (modified > 0) {
        eventNote = `已自动接管 ${modified} 个配置文件至本地 MCP 共享中枢`
      }
      const rescanned = await scanAllSources(ledger)
      lastGroups = groupSources(rescanned.sources)
      daemonStatus = await probeDaemon()
    } else if (daemonStatus?.online) {
      const poolPayload = lastGroups
        .filter(g => g.classification === 'poolable')
        .map(g => ({
          id: g.id,
          command: g.def.command ?? '',
          args: g.def.args ?? [],
          env: g.def.env ?? {},
          cwd: g.def.cwd,
          enabled: g.enabled
        }))
      await daemonRequest(
        'POST',
        `http://127.0.0.1:${daemonStatus.port}/internal/sync-pool`,
        { 'x-omtc-admin-token': currentDaemon.adminToken },
        { idleMinutes: cur.mcpHubIdleMinutes, servers: poolPayload },
        1500
      ).then(r => {
        if (r.status === 200 && isRecord(r.body)) {
          daemonStatus = { ...(r.body as McpHubDaemonStatus), online: true }
        }
      }).catch(() => {})
    }

    const watchedConfigCount = refreshWatchers(watchedPaths)
    const items = buildManagedItems(lastGroups, daemonStatus, processes)
    const daemonOnline = Boolean(daemonStatus?.online)
    const orcaPid = daemonStatus?.orcaPid ?? currentDaemon.orcaPid ?? (enableBackground ? await resolveOrcaRootPid(processes) : null)
    const port = daemonOnline && daemonStatus ? daemonStatus.port : cur.mcpHubPort
    const sentinelHealthy = daemonOnline && Boolean(orcaPid && isPidAlive(orcaPid))
    const ledgerBackedUpCount = ledger.entries.length

    state = {
      summary: buildSummary(items, ledgerBackedUpCount, daemonOnline, port, sentinelHealthy),
      daemonPid: daemonOnline ? (daemonStatus?.pid ?? currentDaemon.pid) : null,
      orcaPid,
      watchedConfigCount,
      ledgerState: ledger.state,
      lastScanAt: now(),
      lastEventNote: eventNote ?? state.lastEventNote,
      servers: items
    }
    deps.onStateChange?.(state)
    return state
  }

  return {
    getState() {
      return state
    },
    getSummary() {
      return state.summary
    },
    hydrate(raw: unknown) {
      storage = normalizeMcpHubStorage(raw)
      const cur = settings()
      state = {
        ...state,
        summary: {
          ...state.summary,
          enabled: cur.mcpHubEnabled,
          autoTakeover: cur.mcpHubAutoTakeover,
          port: state.summary.daemonOnline ? state.summary.port : cur.mcpHubPort
        }
      }
    },
    snapshotStorage() {
      return storage
    },
    rescan,
    setServerEnabled(id: string, enabled: boolean, signal?: AbortSignal) {
      return enqueue(async (): Promise<McpHubActionResult> => {
        storage = {
          serverOverrides: { ...storage.serverOverrides, [id]: enabled },
          updatedAt: now()
        }
        if (!enabled) {
          await restoreSingleServerSources(id)
          if (currentDaemon.online && currentDaemon.adminToken) {
            await daemonRequest(
              'POST',
              `http://127.0.0.1:${currentDaemon.port}/internal/hibernate`,
              { 'x-omtc-admin-token': currentDaemon.adminToken },
              { id },
              1500
            ).catch(() => {})
          }
          const next = await performScan({
            applyTakeover: false,
            signal,
            note: `已停用 ${id} 池化并恢复其原生 stdio 配置`
          })
          return { ok: true, message: `已停用 ${id} 并恢复原生 stdio`, state: next }
        }
        const cur = settings()
        const next = await performScan({
          applyTakeover: cur.mcpHubEnabled && cur.mcpHubAutoTakeover,
          signal,
          note: `已启用 ${id} 加入共享池`
        })
        return { ok: true, message: `已启用 ${id}`, state: next }
      })
    },
    hibernateServer(id: string, signal?: AbortSignal) {
      return enqueue(async (): Promise<McpHubActionResult> => {
        const daemon = await probeDaemon()
        if (!daemon?.online) {
          const next = await performScan({ applyTakeover: false, signal, note: '共享中枢未在线，无需休眠子进程' })
          return { ok: false, message: 'MCP 共享中枢当前未运行', state: next }
        }
        const resp = await daemonRequest(
          'POST',
          `http://127.0.0.1:${daemon.port}/internal/hibernate`,
          { 'x-omtc-admin-token': currentDaemon.adminToken },
          { id },
          2000
        )
        const ok = resp.status === 200
        const next = await performScan({
          applyTakeover: false,
          signal,
          note: ok ? `已休眠 ${id} 共享子进程 (0 MB)` : `休眠 ${id} 失败`
        })
        return { ok, message: ok ? `已休眠 ${id}` : `休眠 ${id} 失败`, state: next }
      })
    },
    restoreNative(signal?: AbortSignal) {
      return enqueue(async (): Promise<McpHubActionResult> => {
        const beforeLedger = readLedger()
        const daemon = await probeDaemon()
        let ok = true
        let message = '已按备份账本恢复三端原生 stdio 配置'
        if (daemon?.online) {
          const resp = await daemonRequest(
            'POST',
            `http://127.0.0.1:${daemon.port}/internal/restore-native`,
            { 'x-omtc-admin-token': currentDaemon.adminToken },
            { ledgerPath },
            3000
          ).catch(() => null)
          if (!resp || resp.status !== 200) {
            message = '中枢管理接口未确认，已改用本地账本还原原生 stdio'
          }
        }
        if (allowHostFiles) {
          // Always run local WAL rollback as well so restoration never depends on daemon reachability.
          const localRes = restoreMcpHubLedgerSync(ledgerPath)
          if (!localRes.ok) {
            ok = false
            message = localRes.errors.join('；')
          }
          for (const entry of beforeLedger.entries) {
            const norm = normalizePathCompare(entry.configPath)
            try {
              if (existsSync(entry.configPath)) selfWrittenHashes.set(norm, sha256Hex(readFileSync(entry.configPath)))
            } catch {}
          }
        }
        const next = await performScan({ applyTakeover: false, signal, note: message })
        return { ok, message, state: next }
      })
    },
    applyTakeover(signal?: AbortSignal) {
      return enqueue(async (): Promise<McpHubActionResult> => {
        if (!settings().mcpHubEnabled) {
          const next = await performScan({ applyTakeover: false, signal, note: 'MCP 共享中枢总开关已关闭' })
          return { ok: false, message: '请先开启 MCP 共享中枢总开关', state: next }
        }
        try {
          const next = await performScan({ applyTakeover: true, signal })
          return { ok: true, message: '已完成可池化 MCP 共享接管', state: next }
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error)
          const next = await performScan({ applyTakeover: false, signal, note: msg }).catch(() => state)
          return { ok: false, message: msg, state: next }
        }
      })
    },
    async handleSettingsChanged(previous: GlobalSettings, next: GlobalSettings, signal?: AbortSignal) {
      if (previous.mcpHubEnabled && !next.mcpHubEnabled) {
        await this.restoreNative(signal)
        state = {
          ...state,
          summary: { ...state.summary, enabled: false, autoTakeover: next.mcpHubAutoTakeover }
        }
        return
      }
      if (previous.mcpHubAutoTakeover && !next.mcpHubAutoTakeover) {
        // Turning off automatic takeover also restores external MCP configs from the WAL ledger
        // so disabling takeover never leaves hub URLs behind in third-party config files.
        await this.restoreNative(signal)
        return
      }
      if (!previous.mcpHubEnabled && next.mcpHubEnabled) {
        await this.rescan({ applyTakeover: next.mcpHubAutoTakeover, signal })
        return
      }
      if (previous.mcpHubPort !== next.mcpHubPort || previous.mcpHubIdleMinutes !== next.mcpHubIdleMinutes) {
        await this.rescan({ applyTakeover: next.mcpHubEnabled && next.mcpHubAutoTakeover, signal })
        return
      }
      if (!previous.mcpHubAutoTakeover && next.mcpHubAutoTakeover && next.mcpHubEnabled) {
        await this.rescan({ applyTakeover: true, signal })
        return
      }
      state = {
        ...state,
        summary: {
          ...state.summary,
          enabled: next.mcpHubEnabled,
          autoTakeover: next.mcpHubAutoTakeover,
          port: state.summary.daemonOnline ? state.summary.port : next.mcpHubPort
        }
      }
    },
    async handleWorkerDispose(_options: { restoreImmediately?: boolean } = {}) {
      // Always restore external MCP configs on worker teardown (disable/uninstall/hot-update),
      // never gated on mcpHubEnabled. Run the synchronous ledger rollback first so it completes
      // even if the hub daemon is unresponsive, then ask the daemon to shut down and restore.
      if (allowHostFiles) {
        restoreMcpHubLedgerSync(ledgerPath)
      }
      let daemon = currentDaemon.online ? currentDaemon : null
      if (!daemon && (allowHostFiles || deps.daemonRequest)) {
        daemon = await probeDaemon().catch(() => null)
      }
      if (daemon?.online && currentDaemon.adminToken) {
        const resp = await daemonRequest(
          'POST',
          `http://127.0.0.1:${daemon.port}/internal/shutdown`,
          { 'x-omtc-admin-token': currentDaemon.adminToken },
          { restoreNative: true },
          1500
        ).catch(() => null)
        if (resp?.status === 200) {
          currentDaemon.online = false
          return
        }
        await daemonRequest(
          'POST',
          `http://127.0.0.1:${daemon.port}/internal/worker-detached`,
          { 'x-omtc-admin-token': currentDaemon.adminToken },
          {},
          800
        ).catch(() => {})
      }
      if (allowHostFiles) {
        restoreMcpHubLedgerSync(ledgerPath)
      }
    },
    dispose() {
      disposed = true
      clearTimeout(watchTimer)
      watchTimer = undefined
      for (const w of watchers.values()) {
        try { w.close() } catch {}
      }
      watchers.clear()
    }
  }
}
