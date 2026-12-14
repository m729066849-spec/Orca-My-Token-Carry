import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { defaultPrompts, RULE_MARKER } from '../src/orchestration.mjs'

const repo = process.cwd()
const server = 'mcp/omtc-orchestration.mjs'
type Format = 'line' | 'length'
type McpCall = (method: string, params?: unknown) => Promise<any>

async function withMcp(
  cwd: string,
  args: string[],
  format: Format,
  overrides: NodeJS.ProcessEnv,
  work: (call: McpCall) => Promise<void>
) {
  const env = {
    ...process.env,
    OMCZ_STORAGE_PATH: '',
    OMCZ_BOTS_DIR: join(cwd, 'isolated-bots'),
    OMCZ_CALLER_CWD: cwd,
    OMCZ_CALLER_PPID: '0',
    ORCA_USER_DATA_PATH: cwd,
    ORCA_AGENT_SESSION_ID: '',
    ORCA_TERMINAL_HANDLE: '',
    ORCA_BOT_TOOLS_TOKEN: '',
    ...overrides
  }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  const closed = once(child, 'close')
  const timeout = setTimeout(() => child.kill(), 8_000)
  child.stderr.resume()
  const output = child.stdout[Symbol.asyncIterator]()
  let buffered = Buffer.alloc(0)
  let id = 0

  async function receive() {
    while (true) {
      const separator = format === 'length' ? '\r\n\r\n' : '\n'
      const split = buffered.indexOf(separator)
      if (split >= 0) {
        const start = split + separator.length
        if (format === 'line') {
          const response = JSON.parse(buffered.subarray(0, split).toString())
          buffered = buffered.subarray(start)
          return response
        }
        const header = buffered.subarray(0, split).toString()
        const length = /^Content-Length: (\d+)$/.exec(header)
        assert.ok(length, header)
        const end = start + Number(length[1])
        if (buffered.length >= end) {
          const response = JSON.parse(buffered.subarray(start, end).toString())
          buffered = buffered.subarray(end)
          return response
        }
      }
      const next = await output.next()
      assert.ok(!next.done, 'MCP stdout closed before sending a response')
      buffered = Buffer.concat([buffered, next.value])
    }
  }

  try {
    await work(async (method, params) => {
      const request = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
      const data = format === 'length' ? `Content-Length: ${Buffer.byteLength(request)}\r\n\r\n${request}` : request + '\n'
      if (format === 'length') {
        child.stdin.write(data.slice(0, 7))
        await new Promise<void>(resolve => setImmediate(resolve))
        child.stdin.write(data.slice(7))
      } else {
        child.stdin.write(data)
      }
      const response = await receive()
      assert.equal(response.id, id)
      assert.equal(response.jsonrpc, '2.0')
      assert.equal(response.error, undefined)
      return response.result
    })
  } finally {
    child.stdin.end()
    const [code] = await closed
    clearTimeout(timeout)
    assert.equal(code, 0)
  }
}

test('MCP newline frames initialize, list and call tools using live storage and defaults on missing storage', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-lines-'))
  const storage = join(temp, 'storage.json')
  const config = (taskName: string, customRule: string) => ({
    routingRules: [{ taskName, agent: 'codex', model: 'fixture-model', effort: 'high' }],
    stageFenceConfig: { customRule },
    unrelated: 'synthetic-private-value'
  })
  try {
    await writeFile(storage, JSON.stringify(config('录入路由', '初始围栏规则')))
    await withMcp(temp, [join(repo, server)], 'line', { OMCZ_STORAGE_PATH: storage, ORCA_BOT_TOOLS_TOKEN: 'fixture' }, async call => {
      const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {} })
      assert.equal(init.protocolVersion, '2025-06-18')
      assert.match(init.instructions, /录入路由/)
      assert.match(init.instructions, /初始围栏规则/)
      assert.match(init.instructions, /四棒拆单/u)
      assert.doesNotMatch(init.instructions, /synthetic-private-value/)
      const listed = await call('tools/list')
      assert.deepEqual(listed.tools.map(tool => tool.name),
        ['omtc_route_lookup', 'omtc_stage_playbook', 'omtc_worker_fence'])
      assert.ok(listed.tools.every(tool => tool.annotations.readOnlyHint === true))
      assert.match(listed.tools[0].description, /录入路由/)
      assert.match(listed.tools[1].description, /③/)
      assert.match(listed.tools[2].description, /初始围栏规则/)

      await writeFile(storage, JSON.stringify(config('热更路由', '热更围栏规则')))
      const route = await call('tools/call', { name: 'omtc_route_lookup', arguments: { task: '热更' } })
      assert.match(route.content[0].text, /热更路由/)
      const fence = await call('tools/call', { name: 'omtc_worker_fence' })
      assert.match(fence.content[0].text, /热更围栏规则/)

      const relayPrompt = { enabled: true, text: '定制协调指令\n  保留内部缩进' }
      const workerFencePrompt = { enabled: true, text: '定制执行指令\n  保留内部缩进' }
      const state = { routingRules: [], stageFenceConfig: { customRule: '旧围栏规则' } }
      const toolText = async (name: string) => (await call('tools/call', { name })).content[0].text
      const instructions = async () => (await call('initialize', { protocolVersion: '2025-06-18' })).instructions
      await writeFile(storage, JSON.stringify({ ...state, promptBoxes: { relayPrompt, workerFencePrompt } }))
      assert.equal(await instructions(), [RULE_MARKER, relayPrompt.text, workerFencePrompt.text].join('\n\n'))
      assert.equal(await toolText('omtc_stage_playbook'), relayPrompt.text)
      assert.equal(await toolText('omtc_worker_fence'), workerFencePrompt.text)

      await writeFile(storage, JSON.stringify({
        ...state,
        promptBoxes: {
          relayPrompt: { ...relayPrompt, enabled: false },
          workerFencePrompt: { ...workerFencePrompt, enabled: false }
        }
      }))
      assert.equal(await instructions(), '')
      assert.equal(await toolText('omtc_stage_playbook'), '四棒拆单教案已停用。')
      assert.equal(await toolText('omtc_worker_fence'), 'Worker 职责围栏已停用。')

      await writeFile(storage, JSON.stringify({ ...state, relayPrompt, workerFencePrompt: { enabled: true, text: ' ' } }))
      assert.equal(await instructions(), [RULE_MARKER, relayPrompt.text].join('\n\n'))
      assert.equal(await toolText('omtc_stage_playbook'), relayPrompt.text)
      assert.equal(await toolText('omtc_worker_fence'), 'Worker 职责围栏已停用。')

      await rm(storage)
      const fallback = await call('tools/call', { name: 'omtc_route_lookup' })
      assert.match(fallback.content[0].text, /检索调研/)
      const initAfterRemoval = await call('initialize', { protocolVersion: '2024-11-05' })
      assert.match(initAfterRemoval.instructions, /static_only/)
      assert.doesNotMatch(initAfterRemoval.instructions, /热更/)
      assert.equal(await toolText('omtc_stage_playbook'), defaultPrompts.relayPrompt.text)
      assert.equal(await toolText('omtc_worker_fence'), defaultPrompts.workerFencePrompt.text)
    })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

test('manifest MCP command starts the installed server from an unrelated workspace using Content-Length frames', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-installed-'))
  const dataDir = join(temp, 'user-data')
  const plugin = 'local.token-dispatch-console'
  const root = join(dataDir, 'plugins', plugin)
  const hash = 'f'.repeat(64)
  const install = join(root, hash)
  const storageDir = join(dataDir, 'plugins-data', plugin)
  try {
    await Promise.all(['mcp', 'src'].map(dir => mkdir(join(install, dir), { recursive: true })))
    await mkdir(storageDir, { recursive: true })
    await Promise.all([
      copyFile(join(repo, server), join(install, server)),
      copyFile(join(repo, 'src/orchestration.mjs'), join(install, 'src/orchestration.mjs')),
      writeFile(join(root, 'current'), hash),
      writeFile(join(storageDir, 'storage.json'), JSON.stringify({
        injectionScope: 'all',
        stageFenceConfig: { playbookEnabled: false, customRule: '隔离安装围栏' }
      }))
    ])
    const manifest = JSON.parse(await readFile(join(repo, 'orca-plugin.json'), 'utf8'))
    const [mcp] = manifest.contributes.mcpServers
    // Use an unavailable development directory so only the managed install can answer.
    const args = [...mcp.args.slice(0, -1), join(temp, 'missing-development-folder')]
    await withMcp(temp, args, 'length', { ORCA_USER_DATA_PATH: dataDir }, async call => {
      const init = await call('initialize', { protocolVersion: '2024-11-05' })
      assert.equal(init.protocolVersion, '2024-11-05')
      assert.match(init.instructions, /隔离安装围栏/)
      assert.match(init.instructions, /检索调研/)
      assert.doesNotMatch(init.instructions, /四棒拆单/)
      const listed = await call('tools/list')
      assert.equal(listed.tools.length, 3)
      const reply = await call('tools/call', { name: 'omtc_stage_playbook' })
      assert.match(reply.content[0].text, /已停用/)
    })
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})

const scopeToolContent = {
  omtc_route_lookup: '隔离测试路由',
  omtc_stage_playbook: '隔离协调正文',
  omtc_worker_fence: '隔离围栏正文'
}

function scopePolicy(injectionScope: 'all' | 'bot_only') {
  return JSON.stringify({
    injectionScope,
    routingRules: [{ taskName: scopeToolContent.omtc_route_lookup, agent: 'codex', model: 'fixture-model' }],
    promptBoxes: {
      relayPrompt: { enabled: true, text: scopeToolContent.omtc_stage_playbook },
      workerFencePrompt: { enabled: true, text: scopeToolContent.omtc_worker_fence }
    }
  })
}

function writeFixtureDatabase(dir: string, filename: string, write: (database: DatabaseSync) => void) {
  const database = new DatabaseSync(join(dir, filename))
  try {
    write(database)
  } finally {
    database.close()
  }
}

function seedCallerDatabases(dir: string) {
  writeFixtureDatabase(dir, 'orchestration.db', database => database.exec(`
    CREATE TABLE bot_conversation_acts_for (session_id TEXT PRIMARY KEY);
    CREATE TABLE dispatch_contexts (
      id TEXT PRIMARY KEY, assignee_orca_session_id TEXT, assignee_handle TEXT,
      creator_orca_session_id TEXT, origin_ref TEXT, created_at INTEGER
    );
    CREATE TABLE worker_terminal_resources (terminal_handle TEXT, owner_dispatch_id TEXT, origin_dispatch_id TEXT);
    CREATE TABLE worker_dispatches (dispatch_id TEXT PRIMARY KEY, agent_terminal_handle TEXT);
    CREATE TABLE worker_bound_terminals (terminal_handle TEXT, dispatch_id TEXT, role TEXT);
    INSERT INTO bot_conversation_acts_for VALUES ('bot-coordinator');
    INSERT INTO dispatch_contexts VALUES
      ('older-claude', 'claude-bot-worker', 'structworker_claude', NULL, NULL, 0),
      ('claude', 'claude-bot-worker', 'structworker_claude', NULL, 'bot-item:1', 1),
      ('codex', 'codex-bot-worker', 'structworker_codex', 'bot-coordinator', NULL, 2),
      ('harness', 'harness-worker', 'structworker_harness', NULL, NULL, 3);
    INSERT INTO worker_terminal_resources VALUES ('terminal-resource', 'codex', 'harness');
    INSERT INTO worker_dispatches VALUES ('claude', 'agent-terminal');
    INSERT INTO worker_bound_terminals VALUES ('setup-terminal', 'claude', 'setup');
  `))
  writeFixtureDatabase(dir, 'agent-session-domain.db', database => {
    database.exec('CREATE TABLE agent_session_records (session_id TEXT PRIMARY KEY, record_json TEXT)')
    const add = database.prepare('INSERT INTO agent_session_records VALUES (?, ?)')
    const owner = (pid: number, claimStatus: string) => ({ ownerProcess: { pid }, claimStatus })
    const placement = (pid: number) => ({ agent: { pid } })
    const records = {
      'codex-bot-worker': { updatedAt: 40, lease: owner(44001, 'live') },
      'older-live': { updatedAt: 20, lease: owner(44001, 'live') },
      'newer-stale': { updatedAt: 60, lease: owner(44001, 'released') },
      'newer-placement': { updatedAt: 70, lastRunPlacement: placement(44001) },
      'different-pid': { updatedAt: 80, lease: owner(144001, 'live') },
      'codex-harness': { updatedAt: 90, lease: owner(44002, 'live') },
      'claude-bot-worker': { updatedAt: 100, lastRunPlacement: placement(44003) }
    }
    for (const [sessionId, record] of Object.entries(records)) add.run(sessionId, JSON.stringify(record))
    add.run('bad-row', '{"pid":44001')
  })
}

async function assertFullScope(call: McpCall) {
  const { instructions } = await call('initialize')
  assert.ok(instructions.startsWith(RULE_MARKER))
  const { tools } = await call('tools/list')
  assert.deepEqual(tools.map(tool => tool.name), Object.keys(scopeToolContent))
  for (const tool of tools) {
    const content = scopeToolContent[tool.name as keyof typeof scopeToolContent]
    assert.ok(instructions.includes(content))
    assert.ok(tool.description.includes(content))
  }
}

async function assertPassiveScopeHidden(call: McpCall) {
  assert.equal((await call('initialize')).instructions, '')
  const { tools } = await call('tools/list')
  assert.deepEqual(tools.map(tool => tool.name), Object.keys(scopeToolContent))
  for (const { name, description } of tools) {
    assert.match(description, /^[^\r\n]+$/u)
    assert.ok(!description.includes(RULE_MARKER))
    for (const content of Object.values(scopeToolContent)) assert.ok(!description.includes(content))
    const reply = await call('tools/call', { name })
    assert.ok(reply.content[0].text.includes(scopeToolContent[name as keyof typeof scopeToolContent]))
  }
}

const callerCases: {
  name: string
  env?: NodeJS.ProcessEnv
  botHome?: boolean
  passive: boolean
  cacheSessionId?: string
}[] = [
  { name: 'Bot home with bot.json', botHome: true, passive: true },
  { name: 'Bot coordinator session', env: { ORCA_AGENT_SESSION_ID: 'bot-coordinator' }, passive: true },
  {
    name: 'Claude Bot Worker',
    env: { ORCA_AGENT_SESSION_ID: 'claude-bot-worker', ORCA_TERMINAL_HANDLE: 'structworker_claude' },
    passive: true
  },
  { name: 'Codex Bot Worker using the freshest live PID match', env: { OMCZ_CALLER_PPID: '44001' }, passive: true },
  { name: 'Bot Worker using last run placement', env: { OMCZ_CALLER_PPID: '44003' }, passive: true },
  { name: 'Bot Worker using its terminal resource', env: { ORCA_TERMINAL_HANDLE: 'terminal-resource' }, passive: true },
  { name: 'Bot Worker using its agent terminal', env: { ORCA_TERMINAL_HANDLE: 'agent-terminal' }, passive: true },
  { name: 'Claude Harness Chat', env: { ORCA_AGENT_SESSION_ID: 'claude-harness' }, cacheSessionId: 'claude-harness', passive: false },
  { name: 'Codex Harness Chat', env: { OMCZ_CALLER_PPID: '44002' }, cacheSessionId: 'codex-harness', passive: false },
  {
    name: 'Harness Worker in Bot cwd with an inherited Bot token',
    botHome: true,
    env: { ORCA_AGENT_SESSION_ID: 'harness-worker', ORCA_TERMINAL_HANDLE: 'structworker_harness', ORCA_BOT_TOOLS_TOKEN: 'fixture' },
    passive: false
  },
  { name: 'worker setup shell', env: { ORCA_TERMINAL_HANDLE: 'setup-terminal' }, passive: false }
]

for (const { name, env, botHome, passive, cacheSessionId } of callerCases) {
  test(`MCP scope for ${name}`, async () => {
    const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-scope-'))
    const storage = join(temp, 'storage.json')
    const botsDir = join(temp, 'bots')
    const bot = join(botsDir, 'bot-a')
    const nested = join(bot, 'nested')
    try {
      await mkdir(nested, { recursive: true })
      await writeFile(join(bot, 'bot.json'), '{}')
      await writeFile(storage, scopePolicy('bot_only'))
      seedCallerDatabases(temp)
      await withMcp(temp, [join(repo, server)], 'line', {
        OMCZ_STORAGE_PATH: storage,
        OMCZ_BOTS_DIR: botsDir,
        OMCZ_CALLER_CWD: botHome ? nested : temp,
        ...env
      }, async call => {
        if (passive) {
          await assertFullScope(call)
        } else {
          await assertPassiveScopeHidden(call)
          if (cacheSessionId) {
            writeFixtureDatabase(temp, 'orchestration.db', database =>
              database.prepare('INSERT INTO bot_conversation_acts_for VALUES (?)').run(cacheSessionId))
            assert.equal((await call('initialize')).instructions, '')
          }
          await writeFile(storage, scopePolicy('all'))
          await assertFullScope(call)
        }
      })
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  })
}

test('MCP handles missing identity databases and applies scope changes for the cached unknown caller', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-missing-'))
  const storage = join(temp, 'storage.json')
  try {
    const legacyPolicy = JSON.parse(scopePolicy('bot_only'))
    delete legacyPolicy.injectionScope
    await writeFile(storage, JSON.stringify(legacyPolicy))
    await withMcp(temp, [join(repo, server)], 'line', {
      OMCZ_STORAGE_PATH: storage,
      OMCZ_CALLER_PPID: '44009',
      ORCA_TERMINAL_HANDLE: 'unrecognized-terminal'
    }, async call => {
      await assertPassiveScopeHidden(call)
      await writeFile(storage, scopePolicy('all'))
      await assertFullScope(call)
    })
    assert.deepEqual(await readdir(temp), ['storage.json'])
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
})
