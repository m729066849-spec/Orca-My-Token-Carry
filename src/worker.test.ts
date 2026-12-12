import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import { transcriptParser, type HistorySession, type Measurement, type Workspace } from './audit'
import { configDefaults } from './protocol'
import * as main from './worker'

const workspaceIds = ['local', 'ssh', 'runtime', 'wsl-localhost', 'wsl-dollar', 'wsl-forward']
const workspaces: Workspace[] = [
  { id: 'local', hostId: 'local', path: 'F:/project' },
  { id: 'ssh', hostId: 'ssh:alpha', path: '/srv/project' },
  { id: 'runtime', hostId: 'runtime:remote', path: 'F:/project' },
  { id: 'wsl-localhost', hostId: 'local', path: String.raw`\\wsl.localhost\Ubuntu\project` },
  { id: 'wsl-dollar', hostId: null, path: String.raw`\\wsl$\Ubuntu\project` },
  { id: 'wsl-forward', hostId: 'local', path: '//wsl.localhost/Ubuntu/project' }
].map(workspace => ({ ...workspace, kind: 'folder', branch: null, name: workspace.id }))

function measured(id: string, patch: Partial<Measurement>): Measurement {
  return {
    id, agent: 'codex', model: 'gpt-6.2-sol', turns: 12, currentContext: 45000, peakContext: 80000,
    updatedAt: 1, totalTokens: 100, toolCalls: 0, readCalls: 0, writeCalls: 0, toolOutputBytes: 0,
    ...patch
  }
}

function history(id: string, messages = 24): HistorySession {
  return {
    sessionId: id, agent: 'codex', title: '后端接口', messageCount: messages, totalTokens: 99999,
    workspaceId: 'local', running: true, hostId: 'local', branch: null, updatedAt: 1, createdAt: 1
  }
}

async function fixture(raw: Measurement[] = [], fallback: HistorySession[] = []) {
  const historyRows = [...raw.map(row => history(row.id)), ...fallback]
  const agents = historyRows.map(row => ({
    sessionId: row.sessionId, terminalId: `t-${row.sessionId}`, title: 'Codex', agent: 'codex', state: 'done', stateStartedAt: 1
  }))
  const context = { workspaceId: 'local', displayName: '本机', branch: '', terminals: agents.map(agent => ({ id: agent.terminalId })) }
  const host = mockHost({
    results: {
      'workspace.list': { workspaces, truncated: false }, 'workspace.readContext': context,
      'agents.list': { agents }, 'agent.listSessions': { sessions: historyRows, truncated: false }
    },
    settings: configDefaults
  })
  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) => main.default(orca, { async scan(_signal, publish) { publish({ raw, indexes: [] }) } }),
    deactivate: main.deactivate
  }, { host })
  await worker.request('dispatch.get')
  if (raw.length) await worker.request('dispatch.refresh')
  return worker
}

async function prompt(worker: Awaited<ReturnType<typeof fixture>>, terminalId: string,
  inputKind: 'orchestration' | 'driving' | 'launch' = 'orchestration', text = '继续任务') {
  return worker.hooks.fire('agent.prompt.before', { agent: 'codex', terminalId, inputKind, prompt: text })
}

test('injects orchestrated prompts once and leaves driving prompts alone', async () => {
  const worker = await fixture()
  try {
    const result = await prompt(worker, 't-new')
    if (result.kind !== 'continue') throw new Error(result.reason)
    assert.ok(result.event.prompt.startsWith(main.RULE_MARKER))
    assert.ok(result.event.prompt.includes(configDefaults.orchestrationPromptRule))
    assert.deepEqual(await prompt(worker, 't-new', 'orchestration', result.event.prompt), result)
    for (const inputKind of ['driving', 'launch'] as const) {
      const result = await prompt(worker, 't-new', inputKind)
      assert.equal(result.kind === 'continue' && result.event.prompt, '继续任务')
    }
    await worker.request('dispatch.config.save', { config: { ...configDefaults, injectOnLaunch: true, orchestrationPromptRule: '使用本地验证。' } })
    const launch = await prompt(worker, 't-new', 'launch')
    assert.ok(launch.kind === 'continue' && launch.event.prompt.includes('使用本地验证。'))
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('handles both threshold boundaries, latest context after compaction, and estimated history', async () => {
  const worker = await fixture([
    measured('turns', { turns: 40 }),
    measured('context', { currentContext: 150000, peakContext: 172000 }),
    measured('compacted', { currentContext: 50000, peakContext: 300000 })
  ], [history('estimated', 100)])
  try {
    for (const id of ['t-turns', 't-context']) {
      const result = await prompt(worker, id, 'driving')
      if (result.kind !== 'continue') throw new Error(result.reason)
      assert.ok(result.event.prompt.startsWith(main.HANDOFF_MARKER), id)
      assert.deepEqual(await prompt(worker, id, 'driving', result.event.prompt), result)
    }
    await worker.request('dispatch.config.save', { config: { ...configDefaults, circuitBreakerMode: 'hard-deny' } })
    for (const id of ['t-turns', 't-context']) {
      assert.deepEqual(await prompt(worker, id), {
        kind: 'deny', reason: '该会话已触发 40轮/15万上下文强制切分红线，请开启新干净 Worker 接力以阻断历史重刷'
      })
      const driving = await prompt(worker, id, 'driving')
      assert.equal(driving.kind === 'continue' && driving.event.prompt, '继续任务')
    }
    for (const id of ['t-compacted', 't-estimated', 't-other']) {
      const result = await prompt(worker, id)
      assert.ok(result.kind === 'continue' && result.event.prompt.startsWith(main.RULE_MARKER))
    }
    const handoff = await worker.request('dispatch.handoff', { key: 'codex:context' })
    assert.equal(handoff.text.split('\n').length, 10)
    for (const command of ['/compact', '--chat new', 'new-chat']) assert.ok(handoff.text.includes(command))
    assert.ok(worker.host.calls.some(call => call.method === 'statusBar.update' && JSON.stringify(call.params).includes('danger')))
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('adds a default model only to known local model-free Codex launches', async () => {
  const worker = await fixture()
  try {
    const launch = async (workspaceId: string | null, command: string, agent = 'codex') => {
      const result = await worker.hooks.fire('agent.launch.before', { agent, workspaceId, workspaceKind: 'folder', command, env: {} })
      return result.kind === 'continue' && result.event.command
    }
    assert.equal(await launch('local', 'codex --yolo'), 'codex --yolo --model gpt-6.2-sol')
    for (const id of [...workspaceIds.slice(1), 'unknown', null]) assert.equal(await launch(id, 'codex'), 'codex')
    for (const command of ['codex --model existing', 'codex --model=existing', 'codex -m existing', 'codex -mexisting']) {
      assert.equal(await launch('local', command), command)
    }
    assert.equal(await launch('local', 'claude', 'claude'), 'claude')
    await worker.request('dispatch.config.save', { config: { ...configDefaults, defaultCodexModel: 'keep' } })
    assert.equal(await launch('local', 'codex'), 'codex')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('aggregates sessions once and reports billable-work estimates from observed read-heavy work', async () => {
  const worker = await fixture([
    measured('scout', { currentContext: 112500, toolCalls: 4, readCalls: 3, totalTokens: 400, task: '调研探路' }),
    measured('large', { toolOutputBytes: 2 * 1024 * 1024 }),
    measured('free', { model: 'kk-gpt/hy4flash-free', totalTokens: 400 }),
    measured('snowball', { turns: 41 }),
    measured('efficient', { toolCalls: 2, writeCalls: 1 })
  ])
  try {
    const result = await worker.request('dispatch.get')
    assert.deepEqual(result.summary, {
      sessionCount: 5, totalTokens: 1100, subscriptionTokens: 700, subscriptionShare: 700 / 1100,
      conservativeSavingsTokens: 100, nearCount: 1, overCount: 1
    })
    assert.deepEqual(result.sessions.map(row => row.wasteCategory), ['A_PAID_SCOUT', 'B_LARGE_IO', 'FREE_POOL', 'C_SNOWBALL', 'E_EFFICIENT'])
    const alerts = await worker.request('dispatch.get', { view: 'alerts' })
    assert.deepEqual(alerts.sessions.map(row => row.key), ['codex:snowball', 'codex:scout'])
    const selection = await worker.request('dispatch.get', { wasteCategory: 'A_PAID_SCOUT', taskCategory: '调研探路' })
    assert.equal(selection.totalMatches, 1)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('deduplicates Claude snapshots, Codex cumulative records, and Antigravity steps', () => {
  const parse = (agent: Measurement['agent'], rows: unknown[]) => {
    const parser = transcriptParser(agent, 'sample')
    rows.forEach(row => parser.add(JSON.stringify(row)))
    return parser.finish()
  }
  const claude = parse('claude', [
    { type: 'user', uuid: 'u', message: { content: '定位日志' } },
    { type: 'assistant', message: { id: 'm', usage: { input_tokens: 20, cache_read_input_tokens: 50, output_tokens: 1 },
      content: [{ id: 'read', type: 'tool_use', name: 'Read' }] } },
    { type: 'assistant', message: { id: 'm', usage: { input_tokens: 20, cache_read_input_tokens: 50, output_tokens: 10 },
      content: [{ id: 'read', type: 'tool_use', name: 'Read' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'read', content: '你好' }] } }
  ])
  assert.equal(claude?.turns, 1)
  assert.equal(claude?.totalTokens, 80)
  assert.equal(claude?.currentContext, 70)
  assert.equal(claude?.toolCalls, 1)
  assert.equal(claude?.toolOutputBytes, 6)

  const tokenCount = (input: number, cached: number, totalInput: number) => ({
    type: 'event_msg', payload: { type: 'token_count', info: {
      last_token_usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: 5, reasoning_output_tokens: 3 },
      total_token_usage: { input_tokens: totalInput, cached_input_tokens: cached, output_tokens: totalInput === input ? 5 : 10 }
    } }
  })
  const codex = parse('codex', [tokenCount(170000, 150000, 170000), tokenCount(170000, 150000, 170000), tokenCount(40000, 35000, 210000)])
  assert.equal(codex?.totalTokens, 210010)
  assert.equal(codex?.currentContext, 40000)
  assert.equal(codex?.peakContext, 170000)
  const fallback = parse('codex', [{ type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: {
    input_tokens: 30, cached_input_tokens: 20, output_tokens: 5
  } } } }])
  assert.equal(fallback?.totalTokens, 35)

  const step = { step_index: 1, model: 'gemini-4-neon', input_tokens: 30000, cache_read_tokens: 70000, output_tokens: 50 }
  const agy = parse('antigravity', [{ step_index: 0, type: 'USER_INPUT', content: '前端 UI' }, step, step])
  assert.equal(agy?.totalTokens, 100050)
  assert.equal(agy?.turns, 1)
  assert.equal(agy?.task, '前端/UI')

  const tail = transcriptParser('claude', 'tail')
  tail.add(JSON.stringify({ type: 'assistant', message: { id: 'tail', usage: { input_tokens: 5, output_tokens: 2 } } }))
  assert.equal(tail.finish()?.totalTokens, 7)
  tail.add(JSON.stringify({ type: 'assistant', message: { id: 'tail', usage: { input_tokens: 5, output_tokens: 6 } } }))
  assert.equal(tail.finish()?.totalTokens, 11)
  assert.equal(tail.finish()?.totalTokens, 11)
})
