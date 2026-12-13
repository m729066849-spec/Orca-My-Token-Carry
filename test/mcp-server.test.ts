import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { defaultPrompts, RULE_MARKER } from '../src/orchestration.mjs'

const repo = process.cwd()
const server = 'mcp/omtc-orchestration.mjs'
type Format = 'line' | 'length'

async function withMcp(
  cwd: string,
  args: string[],
  format: Format,
  overrides: NodeJS.ProcessEnv,
  work: (call: (method: string, params?: unknown) => Promise<any>) => Promise<void>
) {
  const env = { ...process.env, OMCZ_STORAGE_PATH: '', ORCA_USER_DATA_PATH: cwd, ...overrides }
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
    await withMcp(repo, [server], 'line', { OMCZ_STORAGE_PATH: storage }, async call => {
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
      writeFile(join(storageDir, 'storage.json'), JSON.stringify({ stageFenceConfig: { playbookEnabled: false, customRule: '隔离安装围栏' } }))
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
