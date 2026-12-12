import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  classifyDepthTier,
  classifyTaskCategory,
  extractRealUserPrompt,
  transcriptParser,
  type HistorySession,
  type LiveAgentInfo,
  type Measurement,
  type Workspace
} from './audit'
import {
  fallbackKernelCatalog,
  parseAgentModelsPayload,
  parseInstalledAgents,
  parseLiveAgentsPayload,
  type KernelBridge
} from './kernel'
import {
  compileOrchestrationPrompt,
  configDefaults,
  defaultRoutingRules,
  occupancyCategories,
  RULE_MARKER,
  type KernelCatalog,
  type OccupancyCategory
} from './protocol'
import * as main from './worker'

const workspaces: Workspace[] = [
  { id: 'local', hostId: 'local', path: 'F:/project', kind: 'folder', branch: null, name: 'local-app' },
  { id: 'ssh-prod', hostId: 'ssh:prod', path: '/srv/project', kind: 'folder', branch: null, name: 'prod-ssh' }
]

function emptyOcc(): Record<OccupancyCategory, number> {
  return {
    file_read: 0,
    search_grep: 0,
    shell_logs: 0,
    large_payload: 0,
    code_edit: 0,
    reasoning_reply: 0,
    prompt_system: 0
  }
}

function measured(id: string, patch: Partial<Measurement> = {}): Measurement {
  const bytes = { ...emptyOcc(), file_read: 40_000, reasoning_reply: 20_000 }
  const tokens = { ...emptyOcc(), file_read: 10_500, reasoning_reply: 5_200 }
  return {
    id,
    agent: 'codex',
    title: `任务 ${id}`,
    model: 'gpt-6.2-sol',
    turns: 12,
    currentContext: 45_000,
    peakContext: 60_000,
    totalInputTokens: 240_000,
    totalTokens: 260_000,
    updatedAt: 1000,
    toolOutputBytes: 40_000,
    toolCalls: 4,
    readCalls: 3,
    writeCalls: 1,
    occupancyBytes: bytes,
    occupancyTokens: tokens,
    topConsumers: [{ category: 'file_read', label: 'src/worker.ts', kb: 39.1, tokens: 10_500, turn: 4 }],
    touchedPaths: ['src/worker.ts'],
    ...patch
  }
}

function history(id: string, overrides: Partial<HistorySession> = {}): HistorySession {
  return {
    sessionId: id,
    agent: 'codex',
    title: `后端接口 ${id}`,
    messageCount: 24,
    totalTokens: 99_999,
    workspaceId: 'local',
    running: true,
    hostId: 'local',
    branch: null,
    updatedAt: 1000,
    createdAt: 500,
    ...overrides
  }
}

function createMockKernel(options?: {
  catalog?: KernelCatalog
  liveAgents?: LiveAgentInfo[]
  onChatSend?: (id: string, text: string) => { ok: boolean; detail: string }
}): KernelBridge & { sentChats: { id: string; text: string }[] } {
  const sentChats: { id: string; text: string }[] = []
  return {
    sentChats,
    resolveCli: () => 'orca',
    async fetchCatalog() {
      return options?.catalog ?? { ...fallbackKernelCatalog(), syncedAt: 123456, source: 'live' }
    },
    async listLiveAgents() {
      return options?.liveAgents ?? []
    },
    async sendChatMessage(id: string, text: string) {
      sentChats.push({ id, text })
      return options?.onChatSend ? options.onChatSend(id, text) : { ok: true, detail: `已通过 Chat 通道投递 ${text}` }
    }
  }
}

async function createFixture(options?: {
  raw?: Measurement[]
  extraHistory?: HistorySession[]
  liveAgents?: LiveAgentInfo[]
  catalog?: KernelCatalog
  now?: () => number
  onScan?: () => Measurement[]
}) {
  const rawList = options?.raw ?? []
  const historyRows = [...rawList.map(row => history(row.id, { agent: row.agent, title: row.title ?? row.id })), ...(options?.extraHistory ?? [])]
  const agents = historyRows.map(row => ({
    sessionId: row.sessionId,
    terminalId: `t-${row.sessionId}`,
    title: row.title,
    agent: row.agent,
    state: 'done' as const,
    stateStartedAt: 1
  }))
  const context = {
    workspaceId: 'local',
    displayName: 'local-app',
    branch: 'main',
    terminals: agents.map(agent => ({ id: agent.terminalId }))
  }
  const host = mockHost({
    results: {
      'workspace.list': { workspaces, truncated: false },
      'workspace.readContext': context,
      'agents.list': { agents },
      'agent.listSessions': { sessions: historyRows, truncated: false },
      'terminal.sendText': { accepted: true },
      'notifications.show': { delivered: true }
    },
    settings: {
      enablePromptInjection: configDefaults.enablePromptInjection,
      autoCompactEnabled: configDefaults.autoCompactEnabled,
      maxContextTokens: configDefaults.maxContextTokens,
      maxTurnsInterval: configDefaults.maxTurnsInterval,
      compactCommand: configDefaults.compactCommand,
      extraOrchestrationNotes: configDefaults.extraOrchestrationNotes
    }
  })

  const kernel = createMockKernel({ catalog: options?.catalog, liveAgents: options?.liveAgents })
  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) =>
      main.default(orca, {
        files: {
          async scan(_signal, publish) {
            const rows = options?.onScan ? options.onScan() : rawList
            publish({ raw: rows, indexes: [] })
          }
        },
        kernel,
        now: options?.now
      }),
    deactivate: main.deactivate
  }, { host })

  await worker.request('dispatch.get')
  if (rawList.length || options?.onScan) {
    await worker.request('dispatch.refresh')
  }
  return { worker, host, kernel }
}

test('contains zero deprecated billing, pool, gateway, handoff, or launch-override concepts', () => {
  const root = process.cwd()
  const filesToCheck = [
    'orca-plugin.json',
    'src/protocol.ts',
    'src/audit.ts',
    'src/audit-files.ts',
    'src/kernel.ts',
    'src/worker.ts',
    'src/panel.html',
    'src/panel.css',
    'src/panel-ui.js'
  ]
  const forbidden = [
    '免费池',
    '付费池',
    '订阅池占比',
    '可剥离额度',
    'Gateway',
    'hard-deny',
    'soft-handoff',
    'injectOnLaunch',
    'defaultCodexModel',
    'agent.launch.before',
    'HANDOFF_MARKER',
    'wasteCategory'
  ]
  for (const rel of filesToCheck) {
    const content = readFileSync(join(root, rel), 'utf8')
    for (const term of forbidden) {
      assert.equal(content.includes(term), false, `Found forbidden term "${term}" in ${rel}`)
    }
  }
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))
  assert.equal(manifest.id, 'token-dispatch-console')
  assert.equal(manifest.version, '0.2.0')
  assert.equal(manifest.engines.orca, '>=1.4.291')
  assert.deepEqual(manifest.contributes.hooks, [{ event: 'agent.prompt.before', onError: 'pass' }])
  assert.equal(manifest.contributes.panels[0].ui, 'html')
  assert.equal(manifest.contributes.panels[0].whenHidden, 'keep')
})

test('parses 7-category occupancy breakdown, top 5 consumers, and deduplicates Claude/Codex/Antigravity', () => {
  const bigJson = JSON.stringify({ records: Array.from({ length: 1600 }, (_, i) => ({ id: i, payload: 'abcdefghij1234567890' })) })
  assert.ok(Buffer.byteLength(bigJson) >= 32 * 1024)

  const claudeParser = transcriptParser('claude', 'c1')
  const claudeRows = [
    { type: 'user', uuid: 'u0', message: { content: '# AGENTS.md\nTemplate header\n' } },
    { type: 'user', uuid: 'u1', message: { content: '排查前端面板样式异常并分析抓包 JSON' } },
    {
      type: 'assistant',
      message: {
        id: 'm1',
        model: 'kk-gpt/deepseek-v4.1-flash-1017',
        usage: { input_tokens: 1000, cache_read_input_tokens: 2000, output_tokens: 300 },
        content: [
          { type: 'thinking', thinking: '分析样式与接口载荷结构...' },
          { type: 'text', text: '我先读取 panel.css 并搜索选择器。' },
          { id: 't_read', type: 'tool_use', name: 'Read', input: { file_path: 'src/panel.css' } },
          { id: 't_grep', type: 'tool_use', name: 'Grep', input: { pattern: 'occ-bar', path: 'src/' } },
          { id: 't_bash', type: 'tool_use', name: 'Bash', input: { command: 'npm test' } },
          { id: 't_fetch', type: 'tool_use', name: 'WebFetch', input: { url: 'https://example.local/api/dump' } },
          { id: 't_edit', type: 'tool_use', name: 'Edit', input: { file_path: 'src/panel.css', new_string: '.card { padding: 12px; }'.repeat(80) } }
        ]
      }
    },
    // Duplicate message.id snapshot (streaming update) must deduplicate cleanly
    {
      type: 'assistant',
      message: {
        id: 'm1',
        model: 'kk-gpt/deepseek-v4.1-flash-1017',
        usage: { input_tokens: 1000, cache_read_input_tokens: 2000, output_tokens: 500 },
        content: [
          { type: 'text', text: '我先读取 panel.css 并搜索选择器。' },
          { id: 't_read', type: 'tool_use', name: 'Read', input: { file_path: 'src/panel.css' } }
        ]
      }
    },
    {
      type: 'user',
      uuid: 'u2',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 't_read', content: 'body { color: var(--orca-foreground); }\n'.repeat(200) },
          { type: 'tool_result', tool_use_id: 't_grep', content: 'src/panel.css:120: .occ-bar\n'.repeat(50) },
          { type: 'tool_result', tool_use_id: 't_bash', content: 'FAIL tests/ui.test.ts\nAssertionError\n'.repeat(120) },
          { type: 'tool_result', tool_use_id: 't_fetch', content: bigJson }
        ]
      }
    }
  ]
  for (const row of claudeRows) claudeParser.add(JSON.stringify(row))
  const claudeRes = claudeParser.finish()
  assert.ok(claudeRes)
  assert.equal(claudeRes.turns, 2)
  assert.equal(claudeRes.currentContext, 3000)
  assert.equal(claudeRes.totalTokens, 3500)
  assert.equal(claudeRes.toolCalls, 5)
  for (const cat of occupancyCategories) {
    assert.ok(claudeRes.occupancyBytes[cat] > 0, `Expected category ${cat} > 0`)
  }
  assert.equal(claudeRes.topConsumers.length, 5)
  assert.equal(claudeRes.topConsumers[0].category, 'large_payload')
  assert.ok(claudeRes.topConsumers[0].kb >= 32)

  // Codex deduplication + cumulative input
  const codexParser = transcriptParser('codex', 'cx1')
  const tc = (input: number, totalInput: number) => ({
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        last_token_usage: { input_tokens: input, output_tokens: 500 },
        total_token_usage: { input_tokens: totalInput, output_tokens: 1000 }
      }
    }
  })
  codexParser.add(JSON.stringify(tc(180_000, 180_000)))
  codexParser.add(JSON.stringify(tc(180_000, 180_000)))
  codexParser.add(JSON.stringify(tc(45_000, 900_000)))
  const codexRes = codexParser.finish()
  assert.equal(codexRes?.currentContext, 45_000)
  assert.equal(codexRes?.peakContext, 180_000)
  assert.equal(codexRes?.totalInputTokens, 900_000)

  // Antigravity step_index deduplication + GENERIC tool output matching
  const agyParser = transcriptParser('antigravity', 'ag1')
  const agyPlan = {
    step_index: 1,
    type: 'PLANNER_RESPONSE',
    model: 'gemini-4-neon',
    input_tokens: 30_000,
    cache_read_tokens: 70_000,
    output_tokens: 400,
    thinking: '思考布局方案'.repeat(60),
    tool_calls: [{ id: 'c1', name: 'read_file', args: { Path: 'src/panel.html' } }]
  }
  agyParser.add(JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '优化前端侧边栏 HTML 样式' }))
  agyParser.add(JSON.stringify(agyPlan))
  agyParser.add(JSON.stringify(agyPlan)) // duplicate step_index
  agyParser.add(JSON.stringify({ step_index: 2, type: 'GENERIC', content: '<html><body>...</body></html>'.repeat(150) }))
  const agyRes = agyParser.finish()
  assert.equal(agyRes?.turns, 1)
  assert.equal(agyRes?.totalTokens, 100_400)
  assert.ok((agyRes?.occupancyBytes.file_read ?? 0) > 0)
  assert.ok((agyRes?.occupancyBytes.reasoning_reply ?? 0) > 0)
})

test('classifies all 10 task categories and 6 depth tiers accurately', () => {
  assert.equal(
    extractRealUserPrompt('You are a worker...\n=== TASK ===\n开发数据库迁移脚本'),
    '开发数据库迁移脚本'
  )
  assert.equal(extractRealUserPrompt('# AGENTS.md\nrules'), '')

  const samples: [Parameters<typeof classifyTaskCategory>[0], string][] = [
    [{ prompt: '调研整个代码库架构并梳理模块依赖' }, 'code_research'],
    [{ prompt: '排查线上 500 报错和崩溃日志定位根因' }, 'bug_log_diag'],
    [{ prompt: '重构侧边栏前端界面样式和 CSS 动画' }, 'frontend_ui'],
    [{ prompt: '开发用户鉴权后端 API 接口与业务服务' }, 'backend_api'],
    [{ prompt: '编写 Postgres 数据库建表与 migration 迁移脚本' }, 'database_sql'],
    [{ prompt: '抓包逆向加密签名协议与采集爬虫对接' }, 'protocol_crawl'],
    [{ prompt: '配置 Docker 容器与 Nginx 运维部署发版流水线' }, 'devops_deploy'],
    [{ prompt: '编写 pytest 单测回归用例和压测基准 benchmark' }, 'testing_bench'],
    [{ prompt: '重构 Orca 插件工程基建与 orca-plugin.json 校验' }, 'plugin_infra'],
    [{ prompt: '主脑需求拆解与多 Worker 编排调度方案' }, 'planning_coord']
  ]
  for (const [input, expected] of samples) {
    assert.equal(classifyTaskCategory(input), expected)
  }

  assert.equal(classifyDepthTier(6, 20_000, 25_000, false), 'short_light')
  assert.equal(classifyDepthTier(18, 65_000, 80_000, false), 'medium_normal')
  assert.equal(classifyDepthTier(30, 120_000, 130_000, false), 'deep_long')
  assert.equal(classifyDepthTier(35, 160_000, 160_000, true), 'over_threshold')
  assert.equal(classifyDepthTier(85, 120_000, 220_000, true), 'mega_snowball')
  assert.equal(classifyDepthTier(10, 180_000, 180_000, true), 'burst_heavy')
})

test('parses kernel CLI payloads and compiles UI routing matrix synchronously into agent.prompt.before', async () => {
  const installed = parseInstalledAgents({
    ok: true,
    result: { agents: [{ id: 'claude', name: 'Claude', default: true }, { id: 'codex', name: 'Codex', default: false }] }
  })
  assert.equal(installed.length, 2)
  const models = parseAgentModelsPayload({
    ok: true,
    result: {
      models: [{
        id: 'gpt-6.2-sol',
        label: 'GPT-6.2-Sol',
        isDefault: false,
        defaultEffort: 'medium',
        efforts: [{ value: 'high', label: 'High' }]
      }]
    }
  })
  assert.equal(models[0].id, 'gpt-6.2-sol')
  assert.equal(models[0].efforts[0].value, 'high')

  const live = parseLiveAgentsPayload({
    ok: true,
    result: {
      agents: [{
        orcaSessionId: '420c4465-8338-4d67-89a1-c530a8d1494a',
        kind: 'chat',
        agent: 'antigravity',
        state: 'done',
        paneKey: 'structured-agent-session-420c4465-8338-4d67-89a1-c530a8d1494a:abc',
        workspace: 'local-app',
        title: '编排主脑',
        updatedAt: 5000
      }]
    }
  })
  assert.equal(live.length, 1)
  assert.equal(live[0].kind, 'chat')

  const { worker } = await createFixture()
  try {
    const t0 = performance.now()
    const orch = await worker.hooks.fire('agent.prompt.before', {
      agent: 'antigravity',
      terminalId: 't-main',
      inputKind: 'orchestration',
      prompt: '请拆分本需求并分派子任务'
    })
    const elapsed = performance.now() - t0
    assert.ok(elapsed < 50, `Hook took ${elapsed}ms`)
    assert.equal(orch.kind, 'continue')
    if (orch.kind !== 'continue') throw new Error('expected continue')
    assert.ok(orch.event.prompt.startsWith(RULE_MARKER))
    assert.ok(orch.event.prompt.includes('--agent claude --model kk-gpt/deepseek-v4.1-flash-1017'))
    assert.ok(orch.event.prompt.includes('--agent antigravity --model gemini-4-neon --effort high'))
    assert.ok(orch.event.prompt.includes('--agent codex --model gpt-6.3-astra --effort xhigh'))

    // Idempotent if already marked
    const second = await worker.hooks.fire('agent.prompt.before', {
      agent: 'antigravity',
      terminalId: 't-main',
      inputKind: 'orchestration',
      prompt: orch.event.prompt
    })
    assert.deepEqual(second, orch)

    // Never injects on driving or launch
    for (const inputKind of ['driving', 'launch'] as const) {
      const untouched = await worker.hooks.fire('agent.prompt.before', {
        agent: 'codex',
        terminalId: 't-main',
        inputKind,
        prompt: '继续执行测试'
      })
      assert.equal(untouched.kind === 'continue' && untouched.event.prompt, '继续执行测试')
    }

    // Custom routing update hot-reloads in memory immediately
    const customRules = [
      ...defaultRoutingRules.slice(0, 1),
      {
        id: 'custom-sql',
        icon: '🗄️',
        taskName: 'SQL 调优',
        description: '慢查询分析',
        agent: 'codex',
        model: 'gpt-6.2-sol',
        effort: 'max',
        enabled: true
      }
    ]
    await worker.request('dispatch.config.save', {
      config: { ...configDefaults, routingRules: customRules, extraOrchestrationNotes: '优先跑单测。' }
    })
    const updated = await worker.hooks.fire('agent.prompt.before', {
      agent: 'codex',
      terminalId: 't-main',
      inputKind: 'orchestration',
      prompt: '分派任务'
    })
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('SQL 调优'))
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('--effort max'))
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('优先跑单测。'))

    const catalog = await worker.request('kernel.refreshModels')
    assert.ok(catalog.agents.length >= 3)
    assert.equal(compileOrchestrationPrompt({ ...configDefaults, routingRules: [], extraOrchestrationNotes: '' }), '')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('auto-/compact guard fires only on working->done/waiting safe points, respects cooldown, and supports manual compact & chat channel', async () => {
  let clock = 1_000_000
  let currentTurns = 42
  let currentCtx = 165_000
  const chatId = '420c4465-8338-4d67-89a1-c530a8d1494a'

  const { worker, host, kernel } = await createFixture({
    now: () => clock,
    onScan: () => [
      measured('tui-hot', { turns: currentTurns, currentContext: currentCtx, peakContext: 260_000, totalInputTokens: 2_600_000 }),
      measured('tui-low-ctx', { turns: 45, currentContext: 30_000, peakContext: 35_000 }),
      measured(chatId, { agent: 'antigravity', turns: 44, currentContext: 175_000, peakContext: 185_000 })
    ],
    liveAgents: [
      {
        orcaSessionId: chatId,
        kind: 'chat',
        agent: 'antigravity',
        state: 'working',
        worktreeId: 'local',
        workspace: 'local-app',
        paneKey: `structured-agent-session-${chatId}:pane-1`,
        terminalId: null,
        title: '结构化 Chat 会话',
        updatedAt: 1000
      }
    ]
  })

  try {
    // Must NEVER auto-fire on startup for static over-threshold sessions
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    assert.equal(kernel.sentChats.length, 0)

    // Verify ledger normalized occupancy sum === 100 and refetchMultiplier
    const page = await worker.request('dispatch.get')
    const hotRow = page.sessions.find(s => s.sessionId === 'tui-hot')
    assert.ok(hotRow)
    assert.equal(hotRow.depthTier, 'mega_snowball')
    assert.equal(hotRow.refetchMultiplier, 10)
    assert.equal(hotRow.occupancyBreakdown.reduce((sum, i) => sum + i.share, 0), 100)

    // Turn-only session with currentContext < 50k must NOT trigger auto-compact
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-low',
      terminalId: 't-tui-low-ctx',
      sessionId: 'tui-low-ctx',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-low',
      terminalId: 't-tui-low-ctx',
      sessionId: 'tui-low-ctx',
      state: 'done',
      receivedAt: clock + 1000
    })
    assert.equal(host.callsOf('terminal.sendText').length, 0)

    // Over-threshold TUI session: working -> done triggers terminal.sendText('/compact')
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'done',
      receivedAt: clock + 1000
    })
    assert.equal(host.callsOf('terminal.sendText').length, 1)
    assert.deepEqual(host.callsOf('terminal.sendText')[0], {
      terminalId: 't-tui-hot',
      text: '/compact',
      enter: true
    })

    // Cooldown lock: only +5 turns and +60s -> blocked!
    clock += 60_000
    currentTurns += 5
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'waiting',
      receivedAt: clock + 500
    })
    assert.equal(host.callsOf('terminal.sendText').length, 1)

    // Cooldown satisfied: >=180s AND >=8 new turns -> triggers again!
    clock += 130_000
    currentTurns += 4
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'waiting',
      receivedAt: clock + 500
    })
    assert.equal(host.callsOf('terminal.sendText').length, 2)

    // Structured Chat session: working -> done routes via kernel.sendChatMessage
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: `structured-agent-session-${chatId}:pane-1`,
      sessionId: chatId,
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: `structured-agent-session-${chatId}:pane-1`,
      sessionId: chatId,
      state: 'done',
      receivedAt: clock + 500
    })
    assert.equal(kernel.sentChats.length, 1)
    assert.deepEqual(kernel.sentChats[0], { id: chatId, text: '/compact' })

    // Manual compact via panel handler
    const manualRes = await worker.request('session.sendCompact', { key: `antigravity:${chatId}` })
    assert.equal(manualRes.ok, true)
    assert.equal(manualRes.entry.trigger, 'manual')
    assert.equal(manualRes.entry.channel, 'chat')

    const guard = await worker.request('guard.getState')
    assert.ok(guard.onlineSessions.length >= 2)
    assert.equal(guard.compactLogs.length, 4)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})
