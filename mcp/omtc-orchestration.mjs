import { existsSync, readFileSync, realpathSync, watchFile, unwatchFile } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { normalizeInjections, normalizePrompts } from '../src/orchestration.mjs'

const { version } = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
const orcaDataDir = process.env.ORCA_USER_DATA_PATH || (process.env.APPDATA && join(process.env.APPDATA, 'orca'))
const pluginKey = process.env.ORCA_PLUGIN_KEY || (() => {
  const moduleRoot = dirname(new URL(import.meta.url).pathname)
  const parent = dirname(moduleRoot)
  return existsSync(join(parent, 'orca-plugin.json')) ? JSON.parse(readFileSync(join(parent, 'orca-plugin.json'), 'utf8')).id : dirname(parent).split(/[\/]/).at(-1)
})()
const storagePath = process.env.OMCZ_STORAGE_PATH || join(
  orcaDataDir || 'orca',
  'plugins-data', pluginKey, 'storage.json'
)

function readPolicy() {
  let storage
  try {
    storage = JSON.parse(readFileSync(storagePath, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return { enabled: false, text: '' }
  }
  if (!storage || typeof storage !== 'object' || Array.isArray(storage)) return { enabled: false, text: '' }
  const legacy = storage.promptBoxes ?? ((storage.relayPrompt || storage.workerFencePrompt) ? storage :
    normalizePrompts(undefined, storage.stageFenceConfig))
  return normalizeInjections(undefined, storage.harnessInjection, legacy, storage.enablePromptInjection !== false).harnessInjection
}

function readDatabase(dataDir, filename, read) {
  if (!dataDir) return undefined
  try {
    const sqlite = process.getBuiltinModule?.('node:sqlite')
    if (!sqlite) return undefined
    const database = new sqlite.DatabaseSync(join(dataDir, filename), { readOnly: true })
    try {
      return read(database)
    } finally {
      database.close()
    }
  } catch {
    return undefined
  }
}

function isBotHome(cwd) {
  const original = resolve(cwd)
  let real = original
  try { real = realpathSync.native(original) } catch {}
  for (const path of new Set([real, original])) {
    for (let folder = path; ; folder = dirname(folder)) {
      if (existsSync(join(folder, 'bot.json'))) return true
      if (dirname(folder) === folder) break
    }
  }
  return false
}

function sessionForPid(dataDir, ppid) {
  if (!Number.isSafeInteger(ppid) || ppid <= 0) return undefined
  return readDatabase(dataDir, 'agent-session-domain.db', database => {
    const rows = database.prepare(`
      SELECT session_id, record_json FROM agent_session_records WHERE record_json LIKE ? ORDER BY session_id
    `).iterate(`%${ppid}%`)
    let best
    for (const row of rows) {
      if (typeof row.session_id !== 'string' || !row.session_id) continue
      let record
      try {
        record = JSON.parse(row.record_json)
      } catch {
        continue
      }
      const lease = record?.lease
      const priority = lease?.ownerProcess?.pid === ppid ? (lease.claimStatus === 'live' ? 3 : 2)
        : record?.lastRunPlacement?.agent?.pid === ppid ? 1 : 0
      if (!priority) continue
      const updatedAt = typeof record.updatedAt === 'number' ? record.updatedAt : 0
      if (!best || priority > best.priority || (priority === best.priority && updatedAt > best.updatedAt)) {
        best = { sessionId: row.session_id, priority, updatedAt }
      }
    }
    return best?.sessionId
  })
}

function lookupCallerKind(dataDir, sessionId, terminalHandle) {
  if (!sessionId && !terminalHandle) return undefined
  return readDatabase(dataDir, 'orchestration.db', database => {
    const dispatchIdentity = `
      SELECT d.origin_ref, EXISTS (
        SELECT 1 FROM bot_conversation_acts_for b WHERE b.session_id = d.creator_orca_session_id
      ) AS bot_creator
    `
    const dispatchKind = dispatch => dispatch.bot_creator === 1 || dispatch.origin_ref?.startsWith('bot-item:')
      ? 'bot_worker' : 'harness_worker'
    const direct = database.prepare(`
      ${dispatchIdentity} FROM dispatch_contexts d
      WHERE d.assignee_orca_session_id = ? OR d.assignee_handle = ?
      ORDER BY d.created_at DESC, d.id DESC LIMIT 1
    `).get(sessionId || null, terminalHandle || null)
    if (direct) return dispatchKind(direct)

    if (sessionId && database.prepare(
      'SELECT 1 FROM bot_conversation_acts_for WHERE session_id = ?'
    ).get(sessionId)) return 'bot'

    if (terminalHandle) {
      const resource = database.prepare(`
        WITH matches(id) AS (
          SELECT COALESCE(owner_dispatch_id, origin_dispatch_id)
          FROM worker_terminal_resources WHERE terminal_handle = ?
          UNION ALL
          SELECT dispatch_id FROM worker_dispatches WHERE agent_terminal_handle = ?
        )
        ${dispatchIdentity} FROM matches JOIN dispatch_contexts d ON d.id = matches.id
        ORDER BY d.created_at DESC, d.id DESC LIMIT 1
      `).get(terminalHandle, terminalHandle)
      if (resource) return dispatchKind(resource)
    }
    return null
  })
}

function resolveCaller(opts) {
  const env = opts?.env ?? process.env
  const terminalHandle = env.ORCA_TERMINAL_HANDLE || ''
  const cwd = opts?.cwd ?? env.OMCZ_CALLER_CWD ?? process.cwd()
  if (isBotHome(process.cwd()) || isBotHome(cwd)) return { kind: 'bot', source: 'cwd' }
  if (!terminalHandle.startsWith('structworker_') && env.ORCA_BOT_TOOLS_TOKEN) return { kind: 'bot', source: 'env_bot_token' }
  const dataDir = opts?.orcaDataDir ?? orcaDataDir
  const envSessionId = env.ORCA_AGENT_SESSION_ID?.trim().replace(/^orca_session_id:/, '')
  const sessionId = envSessionId || sessionForPid(dataDir, Number(env.OMCZ_CALLER_PPID || process.ppid))
  const kind = lookupCallerKind(dataDir, sessionId, terminalHandle)
  if (kind) return { kind, source: 'orchestration_db' }
  if (kind === undefined && envSessionId) return { kind: 'restricted', source: 'orchestration_db_unavailable' }
  if (sessionId) return { kind: 'harness', source: envSessionId ? 'session_env' : 'parent_pid' }
  return { kind: 'unknown' }
}

let caller
function classifyCaller(opts) {
  return caller ??= resolveCaller(opts)
}

const toolNames = ['omtc_harness_instructions', 'omtc_worker_fence']

function visiblePolicy() {
  const { kind } = classifyCaller()
  if (kind === 'bot' || kind === 'restricted') return { enabled: false, text: '' }
  const policy = readPolicy()
  return policy
}

function listTools(policy) {
  return policy.enabled ? toolNames.map(name => ({
    name,
    description: policy.text,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true }
  })) : []
}

let observedTools
function announceToolChange() {
  const next = JSON.stringify(listTools(visiblePolicy()))
  if (next === observedTools) return
  observedTools = next
  send({ method: 'notifications/tools/list_changed' })
}

const protocolVersions = new Set(['2024-10-07', '2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'])
const maxBodySize = 1024 * 1024
let format
let buffer = Buffer.alloc(0)
let bodySize = null

function send(payload) {
  const json = JSON.stringify({ jsonrpc: '2.0', ...payload })
  if (format === 'length') process.stdout.write(`Content-Length: ${Buffer.byteLength(json)}\r\n\r\n` + json)
  else process.stdout.write(json + '\n')
}

function sendError(id, code, message) {
  send({ id, error: { code, message } })
}

function handleFrame(frame) {
  let request
  try {
    request = JSON.parse(frame.toString('utf8'))
  } catch {
    sendError(null, -32700, 'Parse error')
    return
  }
  if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') {
    sendError(null, -32600, 'Invalid request')
    return
  }
  if (!Object.hasOwn(request, 'id')) return
  const { id, method, params } = request
  let result
  switch (method) {
    case 'initialize': {
      const policy = visiblePolicy()
      if (observedTools === undefined) {
        observedTools = JSON.stringify(listTools(policy))
        watchFile(storagePath, { persistent: false, interval: 200 }, announceToolChange)
      }
      result = {
        protocolVersion: protocolVersions.has(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: { listChanged: true } },
        serverInfo: { name: 'omtc-orchestration', version },
        instructions: policy.enabled ? policy.text : ''
      }
      break
    }
    case 'tools/list': {
      result = { tools: listTools(visiblePolicy()) }
      break
    }
    case 'tools/call': {
      const policy = visiblePolicy()
      if (!policy.enabled || !toolNames.includes(params?.name)) {
        sendError(id, -32602, 'Unknown tool')
        return
      }
      result = { content: [{ type: 'text', text: policy.text }] }
      break
    }
    case 'ping':
      result = {}
      break
    default:
      sendError(id, -32601, 'Method not found')
      return
  }
  send({ id, result })
}

function readLengthFrame() {
  if (bodySize === null) {
    const separator = /\r?\n\r?\n/.exec(buffer.toString('latin1'))
    if (!separator) return false
    const header = buffer.subarray(0, separator.index).toString('ascii')
    buffer = buffer.subarray(separator.index + separator[0].length)
    const length = /^Content-Length:[ \t]*(\d+)[ \t]*\r?$/im.exec(header)
    const bytes = length ? Number(length[1]) : NaN
    if (!Number.isSafeInteger(bytes) || bytes > maxBodySize) {
      sendError(null, -32700, 'Invalid Content-Length')
      buffer = Buffer.alloc(0)
      return false
    }
    bodySize = bytes
  }
  if (buffer.length < bodySize) return false
  const frame = buffer.subarray(0, bodySize)
  buffer = buffer.subarray(bodySize)
  bodySize = null
  handleFrame(frame)
  return true
}

function readLineFrame() {
  const end = buffer.indexOf(10)
  if (end < 0) return false
  const frame = buffer.subarray(0, end)
  buffer = buffer.subarray(end + 1)
  if (end > maxBodySize) sendError(null, -32700, 'Frame too large')
  else if (frame.toString('utf8').trim()) handleFrame(frame)
  return true
}

process.stdin.once('end', () => unwatchFile(storagePath, announceToolChange))
process.stdin.on('data', chunk => {
  buffer = Buffer.concat([buffer, chunk])
  if (!format) {
    const prefix = buffer.toString('utf8').trimStart().toLowerCase()
    if (!prefix || (prefix.length < 15 && 'content-length:'.startsWith(prefix))) return
    format = prefix.startsWith('content-length:') ? 'length' : 'line'
  }
  const readFrame = format === 'length' ? readLengthFrame : readLineFrame
  while (readFrame()) { /* process all complete frames in the chunk */ }
  if (buffer.length > maxBodySize) {
    sendError(null, -32700, 'Frame too large')
    buffer = Buffer.alloc(0)
    bodySize = null
  }
})
