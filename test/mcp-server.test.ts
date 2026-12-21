import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'


const repo = fileURLToPath(new URL('..', import.meta.url))
const server = 'mcp/omtc-orchestration.mjs'
type Format = 'line' | 'length'
type McpCall = (method: string, params?: unknown, errorCode?: number) => Promise<any>

async function withMcp(
  cwd: string,
  args: string[],
  format: Format,
  overrides: NodeJS.ProcessEnv,
  work: (call: McpCall, notification: () => Promise<any>) => Promise<void>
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
  const notifications: any[] = []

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
    await work(async (method, params, errorCode) => {
      const request = JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params })
      const data = format === 'length' ? `Content-Length: ${Buffer.byteLength(request)}\r\n\r\n${request}` : request + '\n'
      if (format === 'length') {
        child.stdin.write(data.slice(0, 7))
        await new Promise<void>(resolve => setImmediate(resolve))
        child.stdin.write(data.slice(7))
      } else {
        child.stdin.write(data)
      }
      let response = await receive()
      while (!Object.hasOwn(response, 'id')) {
        notifications.push(response)
        response = await receive()
      }
      assert.equal(response.id, id)
      assert.equal(response.jsonrpc, '2.0')
      assert.equal(response.error?.code, errorCode)
      return response.result
    }, async () => notifications.shift() ?? receive())
  } finally {
    child.stdin.end()
    const [code] = await closed
    clearTimeout(timeout)
    assert.equal(code, 0)
  }
}

const harnessText = '  隔离 Harness 正文\r\n末尾保留  '
const botText = '隔离 Bot 正文'
const routeName = '隔离模型路由'
const toolNames = ['omtc_harness_instructions', 'omtc_worker_fence']

function policy(text = harnessText, enabled = true) {
  return JSON.stringify({
    routingRules: [{ taskName: routeName, agent: 'codex', model: 'fixture-model' }],
    botInjection: { enabled: true, includeRouting: true, text: botText },
    harnessInjection: { enabled, text }
  })
}

async function assertHarness(call: McpCall, text = harnessText) {
  const init = await call('initialize')
  assert.equal(init.instructions, text)
  assert.equal(init.capabilities.tools.listChanged, true)
  const { tools } = await call('tools/list')
  assert.deepEqual(tools.map(tool => tool.name), toolNames)
  for (const tool of tools) {
    assert.equal(tool.description, text)
    assert.deepEqual((await call('tools/call', { name: tool.name })).content, [{ type: 'text', text }])
  }
  assert.doesNotMatch(JSON.stringify({ init, tools }), new RegExp(botText + '|' + routeName + '|fixture-model'))
}

async function assertExcluded(call: McpCall) {
  assert.equal((await call('initialize')).instructions, '')
  assert.deepEqual((await call('tools/list')).tools, [])
  await call('tools/call', { name: toolNames[1] }, -32602)
}

test('MCP announces Harness tool changes from an atomic storage refresh and revokes disabled tools', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-lines-'))
  const storage = join(temp, 'storage.json')
  try {
    await writeFile(storage, policy())
    await withMcp(temp, [join(repo, server)], 'line', { OMCZ_STORAGE_PATH: storage }, async (call, notification) => {
      await assertHarness(call)
      await call('tools/call', { name: 'omtc_route_lookup' }, -32602)
      const update = join(temp, 'storage.new')
      await writeFile(update, policy('新版 Harness 提示词'))
      await rename(update, storage)
      assert.deepEqual(await notification(), { jsonrpc: '2.0', method: 'notifications/tools/list_changed' })
      await assertHarness(call, '新版 Harness 提示词')
      await writeFile(storage, policy('新版 Harness 提示词', false))
      assert.equal((await notification()).method, 'notifications/tools/list_changed')
      await assertExcluded(call)
      await writeFile(storage, policy())
      assert.equal((await notification()).method, 'notifications/tools/list_changed')
      await assertHarness(call)
    })
  } finally { await rm(temp, { recursive: true, force: true }) }
})

test('manifest MCP command locates installed files from an unrelated workspace with Content-Length frames', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-installed-'))
  const dataDir = join(temp, 'user-data')
  const plugin = 'publisher.token-dispatch-console'
  const root = join(dataDir, 'plugins', plugin)
  const hash = 'f'.repeat(64)
  const install = join(root, hash)
  const storageDir = join(dataDir, 'plugins-data', plugin)
  try {
    await Promise.all(['mcp', 'src'].map(dir => mkdir(join(install, dir), { recursive: true })))
    await mkdir(join(temp, 'src'), { recursive: true })
    await mkdir(storageDir, { recursive: true })
    await Promise.all([
      ...['orca-plugin.json', server, 'src/orchestration.mjs', 'src/plugin-data-paths.mjs'].map(path => copyFile(join(repo, path), join(install, path))),
      writeFile(join(root, 'current'), hash),
      writeFile(join(storageDir, 'storage.json'), policy())
    ])
    const manifest = JSON.parse(await readFile(join(repo, 'orca-plugin.json'), 'utf8'))
    const [mcp] = manifest.contributes.mcpServers
    const args = [...mcp.args.slice(0, -1), join(temp, 'missing-development-folder')]
    await withMcp(temp, args, 'length', { ORCA_USER_DATA_PATH: dataDir }, async call => {
      const init = await call('initialize', { protocolVersion: '2024-11-05' })
      assert.equal(init.protocolVersion, '2024-11-05')
      assert.equal(init.serverInfo.version, manifest.version)
      await assertHarness(call)
    })
  } finally { await rm(temp, { recursive: true, force: true }) }
})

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

const callerCases: { name: string; env?: NodeJS.ProcessEnv; botCwd?: boolean; excluded?: boolean }[] = [
  { name: 'Bot cwd even with a structured worker handle', env: { ORCA_TERMINAL_HANDLE: 'structworker_harness' }, botCwd: true, excluded: true },
  { name: 'Bot token', env: { ORCA_BOT_TOOLS_TOKEN: 'fixture' }, excluded: true },
  { name: 'Bot coordinator by session identity', env: { ORCA_AGENT_SESSION_ID: 'bot-coordinator' }, excluded: true },
  { name: 'child Worker from a Bot by terminal identity', env: { ORCA_TERMINAL_HANDLE: 'terminal-resource' } },
  { name: 'child Worker from a Bot by process identity', env: { OMCZ_CALLER_PPID: '44001' } },
  { name: 'Harness Worker', env: { ORCA_TERMINAL_HANDLE: 'structworker_harness' } },
  { name: 'manual Harness' }
]

for (const { name, env, botCwd, excluded } of callerCases) {
  test('MCP only exposes Harness to eligible callers · ' + name, async () => {
    const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-caller-'))
    const storage = join(temp, 'storage.json')
    const bot = join(temp, 'isolated-bots', 'bot-a')
    const nested = join(bot, 'nested')
    try {
      await mkdir(nested, { recursive: true })
      await writeFile(join(bot, 'bot.json'), '{}')
      await writeFile(storage, policy())
      seedCallerDatabases(temp)
      await withMcp(botCwd ? nested : temp, [join(repo, server)], 'line', {
        OMCZ_STORAGE_PATH: storage, ORCA_USER_DATA_PATH: temp, OMCZ_CALLER_CWD: temp, ...env
      }, excluded ? assertExcluded : call => assertHarness(call))
    } finally { await rm(temp, { recursive: true, force: true }) }
  })
}

test('MCP migrates legacy Harness text without exposing Bot text and handles missing storage', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'omtc-mcp-legacy-'))
  const storage = join(temp, 'storage.json')
  try {
    await withMcp(temp, [join(repo, server)], 'line', { OMCZ_STORAGE_PATH: storage }, assertExcluded)
    await writeFile(storage, JSON.stringify({
      promptBoxes: { relayPrompt: { enabled: true, text: botText }, workerFencePrompt: { enabled: true, text: harnessText } }
    }))
    await withMcp(temp, [join(repo, server)], 'line', { OMCZ_STORAGE_PATH: storage }, call => assertHarness(call))
  } finally { await rm(temp, { recursive: true, force: true }) }
})
