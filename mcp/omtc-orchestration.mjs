import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import {
  compilePrompts,
  compileRoutingMatrix,
  defaultRoutingRules,
  migrateRoutingRule,
  normalizeInjectionScope,
  normalizePrompts,
  normalizeStageFence,
  scopeAllowsCaller
} from '../src/orchestration.mjs'

const orcaDataDir = process.env.ORCA_USER_DATA_PATH || (process.env.APPDATA && join(process.env.APPDATA, 'orca'))
const storagePath = process.env.OMCZ_STORAGE_PATH || join(
  orcaDataDir || 'orca',
  'plugins-data', 'local.token-dispatch-console', 'storage.json'
)

function readPolicy() {
  let storage
  try {
    storage = JSON.parse(readFileSync(storagePath, 'utf8').replace(/^\uFEFF/, ''))
  } catch { /* use the defaults */ }
  const rules = Array.isArray(storage?.routingRules)
    ? storage.routingRules.map(migrateRoutingRule).filter(Boolean).slice(0, 32)
    : defaultRoutingRules
  const rawPrompts = storage?.promptBoxes ?? ((storage?.relayPrompt || storage?.workerFencePrompt)
    ? { relayPrompt: storage.relayPrompt, workerFencePrompt: storage.workerFencePrompt }
    : undefined)
  const stageFenceConfig = normalizeStageFence(storage?.stageFenceConfig)
  const prompts = normalizePrompts(rawPrompts, storage?.stageFenceConfig)
  return { rules, prompts, stageFenceConfig, injectionScope: normalizeInjectionScope(storage?.injectionScope) }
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

function isBotHome(cwd, botsDir) {
  const root = resolve(botsDir)
  const folder = relative(root, resolve(cwd))
  const [name] = folder.split(sep)
  if (!name || name === '..' || isAbsolute(folder)) return false
  const conventionalRoot = process.platform === 'win32' ? root.toLowerCase() : root
  return existsSync(join(root, name, 'bot.json')) ||
    (basename(conventionalRoot) === 'bots' && basename(dirname(conventionalRoot)) === '.orca')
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
    return undefined
  })
}

function resolveCaller(opts) {
  const env = opts?.env ?? process.env
  const terminalHandle = env.ORCA_TERMINAL_HANDLE || ''
  if (!terminalHandle.startsWith('structworker_')) {
    const cwd = opts?.cwd ?? env.OMCZ_CALLER_CWD ?? process.cwd()
    const botsDir = opts?.botsDir ?? env.OMCZ_BOTS_DIR ?? join(homedir(), '.orca', 'bots')
    if (isBotHome(cwd, botsDir)) return { kind: 'bot', source: 'cwd' }
    if (env.ORCA_BOT_TOOLS_TOKEN) return { kind: 'bot', source: 'env_bot_token' }
  }
  const dataDir = opts?.orcaDataDir ?? orcaDataDir
  const envSessionId = env.ORCA_AGENT_SESSION_ID?.trim().replace(/^orca_session_id:/, '')
  const sessionId = envSessionId || sessionForPid(dataDir, Number(env.OMCZ_CALLER_PPID || process.ppid))
  const kind = lookupCallerKind(dataDir, sessionId, terminalHandle)
  if (kind) return { kind, source: 'orchestration_db' }
  if (sessionId) return { kind: 'harness', source: envSessionId ? 'session_env' : 'parent_pid' }
  return { kind: 'unknown' }
}

let caller
function classifyCaller(opts) {
  return caller ??= resolveCaller(opts)
}

const tools = [
  {
    name: 'omtc_route_lookup',
    summary: '读取任务类型、主路由与备选路由。',
    properties: { task: { type: 'string', description: '可选任务名称、规则 ID 或关键词。' } },
    render: ({ rules }, args) => {
      const task = typeof args?.task === 'string' ? args.task.trim().toLowerCase() : ''
      const matching = task ? rules.filter(rule =>
        [rule.id, rule.taskName, rule.taskDesc].some(value => value.toLowerCase().includes(task))) : rules
      return compileRoutingMatrix(matching) || (task ? '没有匹配的可用路由。' : '当前没有可用路由。')
    }
  },
  {
    name: 'omtc_stage_playbook',
    summary: '读取协调层长程四棒拆单教案。',
    properties: {},
    render: ({ prompts: { relayPrompt } }) => (relayPrompt.enabled && relayPrompt.text) || '四棒拆单教案已停用。'
  },
  {
    name: 'omtc_worker_fence',
    summary: '读取当前 Worker 的职责与自检边界。',
    properties: {},
    render: ({ prompts: { workerFencePrompt } }) => (workerFencePrompt.enabled && workerFencePrompt.text) || 'Worker 职责围栏已停用。'
  }
]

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
      const { rules, prompts, injectionScope } = readPolicy()
      const allowsPassive = scopeAllowsCaller(injectionScope, classifyCaller().kind)
      result = {
        protocolVersion: protocolVersions.has(params?.protocolVersion) ? params.protocolVersion : '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'omtc-orchestration', version: '0.3.1' },
        instructions: allowsPassive ? compilePrompts(prompts, rules) : ''
      }
      break
    }
    case 'tools/list': {
      const policy = readPolicy()
      const allowsPassive = scopeAllowsCaller(policy.injectionScope, classifyCaller().kind)
      result = {
        tools: tools.map(tool => ({
          name: tool.name,
          description: allowsPassive ? tool.summary + '\n\n' + tool.render(policy) : tool.summary,
          inputSchema: { type: 'object', properties: tool.properties, additionalProperties: false },
          annotations: { readOnlyHint: true }
        }))
      }
      break
    }
    case 'tools/call': {
      const policy = readPolicy()
      const tool = tools.find(tool => tool.name === params?.name)
      if (!tool) {
        sendError(id, -32602, 'Unknown tool')
        return
      }
      result = { content: [{ type: 'text', text: tool.render(policy, params.arguments) }] }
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
