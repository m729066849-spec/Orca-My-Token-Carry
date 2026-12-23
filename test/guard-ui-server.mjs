// Isolated, in-memory HTTP fixture for reproducible floating-card UI checks.
// Run: node test/guard-ui-server.mjs; open the printed loopback URL at 480x820.
import { buildBoardTopology } from '../src/board-topology.ts'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { DEFAULT_COMPACT_RULES_BY_AGENT } from '../src/compact-rules.ts'
import { defaultPrompts, defaultRoutingRules, normalizeInjections } from '../src/orchestration.mjs'

const DEFAULT_GLOBAL_SETTINGS = {
  tpsYellowMin: 40,
  tpsGreenMin: 90,
  tpsBlueMin: 150,
  tpsRainbowMin: 300,
  tpsGaugeMax: 480,
  contextRedlinePct: 85,
  refetchHotMultiplier: 100,
  activePollSec: 5,
  idlePollSec: 30,
  historyWindowDays: 30,
  overviewPageSize: 10,
  freezeWhenHidden: true,
  lowPowerRender: true,
  boardOceanEnabled: true,
  boardOceanLayout: 'horizon',
  boardOceanTempo: 'linked',
  boardOceanTone: 'subtle',
  boardOceanFps: 30,
  compactCooldownMinutes: 3,
  compactCooldownTurns: 8,
  minTurnsContextFloorK: 50,
  bootDormantSkipHours: 2,
  guardShowWaiting: false,
  boardShortcut: 'Alt+B',
  agyAutoRetryOnZeroSecFail: true,
  memoryAutoT0Enabled: true,
  memoryAutoT1Enabled: true,
  memoryAutoT1ThresholdPct: 85,
  memoryScanIntervalSec: 90,
  mcpHubEnabled: true,
  mcpHubAutoTakeover: true,
  mcpHubPort: 18971,
  mcpHubIdleMinutes: 15,
  botShareEnabled: false,
  botShareBotId: "",
  botSharePort: 0,
  botShareLanEnabled: false,
  botSharePublicOrigin: ""
}

function clampGlobalInt(value, fallback, min, max) {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : Math.round(fallback)
  return Math.min(max, Math.max(min, num))
}

function normalizeGlobalSettings(raw, fallback = DEFAULT_GLOBAL_SETTINGS) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const fb = fallback && typeof fallback === 'object' ? fallback : DEFAULT_GLOBAL_SETTINGS
  const baseInt = key => (typeof fb[key] === 'number' && Number.isFinite(fb[key]) ? fb[key] : DEFAULT_GLOBAL_SETTINGS[key])
  const baseBool = key => (typeof fb[key] === 'boolean' ? fb[key] : DEFAULT_GLOBAL_SETTINGS[key])
  const pickBool = key => (typeof source[key] === 'boolean' ? source[key] : baseBool(key))
  const pick = (key, options) =>
    options.find(v => v === source[key]) ?? options.find(v => v === fb[key]) ?? DEFAULT_GLOBAL_SETTINGS[key]
  const tpsYellowMin = clampGlobalInt(source.tpsYellowMin, baseInt('tpsYellowMin'), 5, 1500)
  const tpsGreenMin = clampGlobalInt(source.tpsGreenMin, baseInt('tpsGreenMin'), tpsYellowMin + 5, 2980)
  const tpsBlueMin = clampGlobalInt(source.tpsBlueMin, baseInt('tpsBlueMin'), tpsGreenMin + 5, 2985)
  const tpsRainbowMin = clampGlobalInt(source.tpsRainbowMin, baseInt('tpsRainbowMin'), tpsBlueMin + 5, 2990)
  const tpsGaugeMax = clampGlobalInt(source.tpsGaugeMax, baseInt('tpsGaugeMax'), tpsRainbowMin + 10, 3000)
  return {
    tpsYellowMin,
    tpsGreenMin,
    tpsBlueMin,
    tpsRainbowMin,
    tpsGaugeMax,
    contextRedlinePct: clampGlobalInt(source.contextRedlinePct, baseInt('contextRedlinePct'), 50, 98),
    refetchHotMultiplier: clampGlobalInt(source.refetchHotMultiplier, baseInt('refetchHotMultiplier'), 6, 500),
    activePollSec: clampGlobalInt(source.activePollSec, baseInt('activePollSec'), 2, 30),
    idlePollSec: clampGlobalInt(source.idlePollSec, baseInt('idlePollSec'), 10, 180),
    historyWindowDays: clampGlobalInt(source.historyWindowDays, baseInt('historyWindowDays'), 0, 365),
    overviewPageSize: clampGlobalInt(source.overviewPageSize, baseInt('overviewPageSize'), 5, 50),
    freezeWhenHidden: pickBool('freezeWhenHidden'),
    lowPowerRender: pickBool('lowPowerRender'),
    boardOceanEnabled: pickBool('boardOceanEnabled'),
    boardOceanLayout: pick('boardOceanLayout', ['horizon', 'free']),
    boardOceanTempo: pick('boardOceanTempo', ['linked', 'cruise']),
    boardOceanTone: pick('boardOceanTone', ['subtle', 'crisp', 'wireframe']),
    boardOceanFps: pick('boardOceanFps', [24, 30, 60]),
    compactCooldownMinutes: clampGlobalInt(source.compactCooldownMinutes, baseInt('compactCooldownMinutes'), 1, 60),
    compactCooldownTurns: clampGlobalInt(source.compactCooldownTurns, baseInt('compactCooldownTurns'), 1, 100),
    minTurnsContextFloorK: clampGlobalInt(source.minTurnsContextFloorK, baseInt('minTurnsContextFloorK'), 10, 500),
    bootDormantSkipHours: clampGlobalInt(source.bootDormantSkipHours, baseInt('bootDormantSkipHours'), 1, 48),
    guardShowWaiting: pickBool('guardShowWaiting'),
    boardShortcut: typeof source.boardShortcut === 'string' ? source.boardShortcut : fb.boardShortcut,
    agyAutoRetryOnZeroSecFail: pickBool('agyAutoRetryOnZeroSecFail'),
    memoryAutoT0Enabled: pickBool('memoryAutoT0Enabled'),
    memoryAutoT1Enabled: pickBool('memoryAutoT1Enabled'),
    memoryAutoT1ThresholdPct: clampGlobalInt(source.memoryAutoT1ThresholdPct, baseInt('memoryAutoT1ThresholdPct'), 65, 96),
    memoryScanIntervalSec: clampGlobalInt(source.memoryScanIntervalSec, baseInt('memoryScanIntervalSec'), 45, 300),
    mcpHubEnabled: pickBool('mcpHubEnabled'),
    mcpHubAutoTakeover: pickBool('mcpHubAutoTakeover'),
    mcpHubPort: clampGlobalInt(source.mcpHubPort, baseInt('mcpHubPort'), 10240, 65500),
    mcpHubIdleMinutes: clampGlobalInt(source.mcpHubIdleMinutes, baseInt('mcpHubIdleMinutes'), 1, 240),
    botShareEnabled: pickBool('botShareEnabled'),
    botShareBotId: typeof source.botShareBotId === 'string' ? source.botShareBotId.trim().slice(0, 128) : (typeof fb.botShareBotId === 'string' ? fb.botShareBotId : ''),
    botSharePort: clampGlobalInt(source.botSharePort, baseInt('botSharePort'), 0, 65535),
    botShareLanEnabled: pickBool('botShareLanEnabled'),
    botSharePublicOrigin: typeof source.botSharePublicOrigin === 'string' ? source.botSharePublicOrigin.trim().slice(0, 500) : (typeof fb.botSharePublicOrigin === 'string' ? fb.botSharePublicOrigin : '')
  }
}

const config = {
  autoCompactEnabled: true, guardShowWaiting: false, syncCodexAutoCompactLimit: true,
  maxContextTokens: 800000, maxTurnsInterval: 200, compactCommand: '/compact',
  agentRoutesIngestMode: 'auto', routingRules: defaultRoutingRules,
  ...normalizeInjections({ enabled: false }, { enabled: true }, defaultPrompts),
  compactRulesByAgent: structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT), guardConfigRevision: 1
}
const liveCatalog = {
  catalogVersion: 2,
  syncedAt: Date.now(),
  source: 'live',
  agents: [
    { id: 'codex', name: 'Codex', default: true, models: [
      { id: 'gpt-6.2-sol', label: 'GPT 6.2 Sol', isDefault: true, efforts: [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }], defaultEffort: 'high' },
      { id: 'auto/gpt-6.2-sol', label: 'Auto GPT 6.2 Sol', isDefault: false, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' },
      { id: 'gpt-6.3-astra', label: 'GPT 6.3 Astra', isDefault: false, efforts: [{ value: 'xhigh', label: 'XHigh' }], defaultEffort: 'xhigh' }
    ] },
    { id: 'claude', name: 'Claude', default: false, models: [
      { id: 'auto/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' },
      { id: 'kk-gpt/deepseek-v4.1-flash[1m]', label: 'DeepSeek V4.1 Flash 1M', isDefault: false, efforts: [{ value: 'medium', label: 'Medium' }], defaultEffort: 'medium' }
    ] },
    { id: 'antigravity', name: 'Antigravity', default: false, models: [
      { id: 'gemini-pro-orchestrator-neon', label: 'Gemini Pro Orchestrator Neon', isDefault: true, efforts: [] },
      { id: 'gemini-pro-orchestrator', label: 'Gemini Pro Orchestrator', isDefault: false, efforts: [] }
    ] },
    { id: 'dsh', name: 'DeepSeek Harness', default: false, models: [
      { id: '["dsh","deepseek-v4.1-flash"]', label: 'DeepSeek V4.1 Flash', isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' }
    ] }
  ]
}
config.routingRules = structuredClone(defaultRoutingRules)
const invalidTargets = [
  { agent: 'claude', model: 'group/auto-deepseek-v4-1-flash', effort: '' },
  { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash[1m]', effort: 'xhigh' },
  { agent: 'codex', model: 'gpt-6.1-terra', effort: 'high' },
  { agent: 'codex', model: 'gpt-6.1-sol', effort: 'high' },
  { agent: 'codex', model: 'gpt-6.2-sol', effort: 'invalid' },
  { agent: 'codex', model: 'gpt-6.3-astra', effort: 'high' }
]
invalidTargets.forEach((target, index) => {
  if (config.routingRules[index]) config.routingRules[index].primary = target
})
let globalSettings = { ...DEFAULT_GLOBAL_SETTINGS }
let globalSettingsRevision = 1
let botSharePaired = false
const botShareVisitors = []
const botShareKeys = ['botShareEnabled', 'botShareBotId', 'botSharePort', 'botShareLanEnabled', 'botSharePublicOrigin']

function botShareStatus() {
  const { botShareEnabled: enabled, botShareBotId: botId, botShareLanEnabled: lan, botSharePort, botSharePublicOrigin } = globalSettings
  const running = enabled && botSharePaired && botId === 'bot-demo'
  const port = running ? botSharePort || 18972 : null
  return {
    enabled, running, connected: botSharePaired, paired: botSharePaired, botId,
    address: running ? (lan && botSharePublicOrigin.split(',')[0].trim() || 'http://127.0.0.1:' + port) : null,
    bind: running ? (lan ? '0.0.0.0' : '127.0.0.1') : null, port, error: null,
    bots: [{ id: 'bot-demo', name: '演示 Bot', agent: 'codex', paused: false }], visitors: botShareVisitors
  }
}

let settingsOpen = false
let windowVisible = true
const calls = []
const clients = new Set()
const guardBotsDir = process.env.ORCA_BOTS_DIR || join(homedir(), '.orca', 'bots')
const knownBotFolders = new Set(['research-bot'])
let revision = 1
const boardStarted = Date.now()
let boardWindow = { width: 650, height: 420, dockMode: 'horizontal', directionByMode: { horizontal: 'lr', vertical: 'lr' }, visible: true, drawerState: 'expanded', pinned: false, handleArmed: false, bounds: null }
let boardSize = 4
let longBoardContext = false
let idleOnly = false
let inlineWs = false
let boardRevision = 0
const presentation = () => ({ windowState: boardWindow, globalSettings, boardPresentation: { visible: boardWindow.visible, dockMode: boardWindow.dockMode, pinned: boardWindow.pinned },
  oceanSettings: Object.fromEntries(['boardOceanEnabled', 'boardOceanLayout', 'boardOceanTempo', 'boardOceanTone', 'boardOceanFps', 'lowPowerRender'].map(key => [key, globalSettings[key]])), revision: boardRevision })
function pushPresentation() {
  boardRevision++
  emit('board.presentation', presentation())
}
function boardState(scope, query = {}) {
  const now = Date.now()
  if (inlineWs) return inlineWsBoardState(scope, query, now)
  const ledger = Array.from({ length: boardSize }, (_, i) => {
    const index = i % 5
    const group = Math.floor(i / 20)
    const repo = boardSize > 200 ? group % 3 === 2 : index === 3 || index === 4
    const waiting = !idleOnly && index === 1
    const active = !idleOnly && !waiting && index !== 2
    const id = ['run', 'wait', 'idle', 'repo-run', 'blocked'][index] + (i < 5 ? '' : '-' + i)
    const agent = ['codex', 'claude', 'antigravity', 'codex', 'claude'][index]
    const primary = [164.2 + boardRevision % 7, 62.5, null, 91.5, 31][index]
    return {
      key: 'session:' + id, sessionId: id, agent, title: ['运行会话', '静默等待会话', '在线空闲会话', 'UI worktree change', '待确认操作'][index] + (i >= 5 ? ' ' + i : ''),
      workspaceId: boardSize > 200 ? 'stress-' + Math.floor(i / 20) : repo ? (index === 4 ? 'sub' : 'feature') : 'main', parentWorktreeId: boardSize <= 200 && index === 4 ? 'feature' : null,
      workspace: longBoardContext ? (index === 0 ? '全局看板长中文工作区名称用于检查单行省略与上下边界完整显示' : 'omtc-global-board-very-long-hyphenated-workspace-for-context-overflow-verification') : repo ? 'omtc-global-board' : 'research',
      hostId: longBoardContext && index === 3 ? 'ssh:board-fixture.example.internal:2222' : null,
      botName: repo ? null : boardSize > 200 ? 'Research Bot ' + Math.floor(group / 3) : 'Research Bot',
      liveKind: repo ? 'terminal' : 'chat', orcaSessionId: repo ? null : 'chat-' + id, terminalId: repo ? 'term-' + id : null,
      model: { codex: 'auto/gpt-6.3-astra', claude: 'claude-opus', antigravity: 'gemini' }[agent],
      running: true, isActivelyRunning: active, liveState: active ? (index === 4 ? 'blocked' : 'working') : 'done',
      compactStatus: waiting ? 'waiting_idle' : 'waterline_ok', needsCompact: waiting || index === 3,
      activeHopStartedAt: active ? boardStarted - 18000 : null, idleRequiredMs: 300000, idleMs: now - boardStarted + 12000, updatedAt: now - i,
      lastHopTps: primary, effectiveTps: index === 0 ? 158.7 : primary, tpsPrecision: index === 1 ? 'estimated' : 'measured', activeHopIndex: active ? 7 : null, tpsHopCount: 6,
      currentContext: index === 3 ? 176000 : 74200, peakContext: index === 3 ? 190000 : 96000, totalTokens: 300000, cachedInputTokens: 160000, freshInputTokens: 95000, totalOutputTokens: 45000, hasTokenBreakdown: true, turns: 18, refetchMultiplier: index === 3 ? 120 : 1.2
    }
  })
  return { ...buildBoardTopology({ ledger, scope, idleLimit: query.idleLimit, expandedLimits: query.expandedLimits, windowState: boardWindow, generatedAt: now,
    settings: { ...globalSettings, maxContextTokens: 200000, maxTurnsInterval: 40 },
    workspaces: boardSize > 200 ? Array.from({ length: Math.ceil(boardSize / 20) }, (_, i) => ({ id: 'stress-' + i, name: 'bench', branch: 'branch/' + i })) : [{ id: 'main', name: 'research', branch: 'main', isBotHome: true }, { id: 'feature', name: 'omtc-global-board', branch: 'feature/board' }, { id: 'sub', name: 'omtc-global-board', branch: 'feature/detail' }]
  }), ...presentation() }
}
// Demo fixture for v2.2: one Bot with 8 repos (3 share offerpai_backend, one idle) plus standalone worktrees.
function inlineWsBoardState(scope, query, now) {
  const group = (i, repo, branch, running, waiting, idle, extra = {}) => ({
    key: 'session:' + repo + '-' + branch, sessionId: repo + '-' + branch, agent: 'codex', title: repo + ' ' + branch,
    workspaceId: 'ws-' + i, workspace: repo, botName: 'Research Bot', liveKind: 'chat', orcaSessionId: 'chat-' + repo + '-' + branch,
    model: 'auto/gpt-6.3-astra', running: true, isActivelyRunning: running, liveState: running ? 'working' : 'done',
    compactStatus: waiting ? 'waiting_idle' : 'waterline_ok', needsCompact: false, activeHopStartedAt: running ? boardStarted - 8000 : null,
    idleRequiredMs: 300000, idleMs: now - boardStarted + 12000, updatedAt: now - i,
    lastHopTps: running ? 80 + i * 7 : null, effectiveTps: running ? 80 + i * 7 : waiting ? 40 : null, tpsPrecision: 'measured',
    currentContext: 60000, peakContext: 80000, totalTokens: 120000, cachedInputTokens: 70000, freshInputTokens: 30000, totalOutputTokens: 20000, hasTokenBreakdown: true,
    turns: 10, refetchMultiplier: 1.1, ...extra
  })
  const ledger = [
    group(0, 'offerpai_backend', 'main', true, false, false),
    group(1, 'offerpai_backend', 'feature/api', true, false, false),
    group(2, 'offerpai_backend', 'feature/fix', false, false, true),
    group(3, 'offerpai_web_work', 'main', true, false, false),
    group(4, 'offerpai_platform', 'main', false, true, false),
    group(5, 'ingest_factory', 'main', false, false, true),
    group(6, 'xingqiu_backend', 'main', false, false, true),
    group(7, '233_client', 'main', false, false, true),
    group(8, 'omtc_plugin', 'main', false, false, true),
    group(9, 'exam_admin', 'main', false, false, true),
    group(10, 'offerpai_data_hub', 'main', false, false, true),
    group(11, 'research', 'main', true, false, false, { botName: null }),
    group(12, 'games', 'main', true, false, false, { botName: null })
  ]
  const workspaces = ledger.map(row => ({ id: row.workspaceId, name: row.workspace, project: row.workspace, branch: row.workspaceId, botName: row.botName, botFolder: row.botName ? 'C:/bots/' + row.botName.toLowerCase().replace(/ /g, '-') : null, isBotHome: row.workspaceId === 'ws-0' }))
  return { ...buildBoardTopology({ ledger, workspaces, scope, idleLimit: query.idleLimit, expandedLimits: query.expandedLimits, windowState: boardWindow, generatedAt: now,
    settings: { ...globalSettings, maxContextTokens: 200000, maxTurnsInterval: 40 } }), ...presentation() }
}
function changeBoard(drawerState, pinned = boardWindow.pinned) {
  boardWindow = { ...boardWindow, drawerState, pinned, visible: drawerState === 'expanded', handleArmed: drawerState !== 'closed' }
  pushPresentation()
  emit('board.changed', { revision: ++boardRevision, windowState: boardWindow })
  return boardWindow
}
const lastAgentReplyAt = Date.now() - 12_000
const GB = 1024 * 1024 * 1024
const MB = 1024 * 1024
let memoryRevision = 1
let memoryTotalFreedBytes = 1.42 * GB
let memoryLastScanAt = Date.now() - 18_000
const memoryPinnedIds = new Set()
let memoryItems = [
  {
    id: 'terminal:dead-term-1',
    kind: 'terminal',
    tier: 'T0',
    baseTier: 'T0',
    title: 'powershell (exited)',
    subtitle: 'F:/worktrees/omtc-old-shell',
    worktreeId: 'wt-old-shell',
    worktreePath: 'F:/worktrees/omtc-old-shell',
    agent: null,
    memoryBytes: 64 * MB,
    cpuPct: 0,
    pinned: false,
    shields: [],
    canReclaim: true,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转工作区',
    actionLabel: '关闭死终端页签',
    reason: '终端已退出，无同页签存活窗格',
    updatedAt: Date.now() - 420_000
  },
  {
    id: 'terminal:live-vite-5175',
    kind: 'terminal',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: 'vite dev --port 5175',
    subtitle: 'F:/projects/web-console',
    worktreeId: 'wt-vite-5175',
    worktreePath: 'F:/projects/web-console',
    agent: null,
    memoryBytes: 268 * MB,
    cpuPct: 2.8,
    pinned: false,
    shields: [{ kind: 'active_port_or_cpu', label: '端口或 CPU 活跃', detail: '存在活跃端口或高 CPU 占用' }],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转终端',
    actionLabel: '运行中',
    reason: '终端仍处于存活态',
    updatedAt: Date.now() - 15_000
  },
  {
    id: 'tab:page-old-preview',
    kind: 'browser_tab',
    tier: 'T0',
    baseTier: 'T0',
    title: 'chat-scratch · 旧视觉预览页 v1',
    subtitle: 'file:///C:/Users/Administrator/AppData/Roaming/orca/chat-scratch/preview-v1.html',
    worktreeId: 'wt-ui-preview',
    worktreePath: null,
    agent: null,
    memoryBytes: 185 * MB,
    cpuPct: 0.1,
    pinned: false,
    shields: [],
    canReclaim: true,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转页签',
    actionLabel: '关闭旧预览',
    reason: '旧 chat-scratch 预览页（非最新 generation，批注为空）',
    updatedAt: Date.now() - 900_000
  },
  {
    id: 'tab:page-normal-docs',
    kind: 'browser_tab',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: 'Orca Console · 本地调试页',
    subtitle: 'http://localhost:5175/console',
    worktreeId: 'wt-vite-5175',
    worktreePath: 'F:/projects/web-console',
    agent: null,
    memoryBytes: 0,
    cpuPct: 0,
    pinned: false,
    shields: [],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转页签',
    actionLabel: '受保护',
    reason: '普通打开网页页签',
    updatedAt: Date.now() - 120_000
  },
  {
    id: 'worker:ctx_settled_worker_1',
    kind: 'worker',
    tier: 'T0',
    baseTier: 'T0',
    title: '已结算 Worker · v0.7.0 后端测绘',
    subtitle: 'codex · reclaimable',
    worktreeId: 'wt-survey',
    worktreePath: null,
    agent: 'codex',
    memoryBytes: 240 * MB,
    cpuPct: 0,
    pinned: false,
    shields: [],
    canReclaim: true,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转工作区',
    actionLabel: '释放 Worker',
    reason: '已结算 Worker 待释放终端资源',
    updatedAt: Date.now() - 600_000
  },
  {
    id: 'worker:ctx_live_worker_2',
    kind: 'worker',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: '运行中 Worker · 静态检查守护',
    subtitle: 'antigravity · live',
    worktreeId: 'wt-active-work',
    worktreePath: 'C:/dev/omtc',
    agent: 'antigravity',
    memoryBytes: 540 * MB,
    cpuPct: 4.1,
    pinned: false,
    shields: [{ kind: 'active_work', label: '活动工作', detail: 'Worker 仍在运行' }],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转终端',
    actionLabel: '运行中',
    reason: 'Worker 仍在线',
    updatedAt: Date.now() - 25_000
  },
  {
    id: 'look_around:la-run-1',
    kind: 'look_around',
    tier: 'T0',
    baseTier: 'T0',
    title: 'Bot 只读巡检残影 · 夜间巡检',
    subtitle: 'claude · 已完结巡检',
    worktreeId: 'wt-patrol',
    worktreePath: 'F:/worktrees/patrol',
    agent: 'claude',
    memoryBytes: 310 * MB,
    cpuPct: 0,
    pinned: false,
    shields: [],
    canReclaim: true,
    canHibernatePid: true,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转会话',
    actionLabel: '清理巡检残影',
    reason: '已完结单次只读巡检进程',
    updatedAt: Date.now() - 1_200_000
  },
  {
    id: 'agent:chat-done-branch-1',
    kind: 'chat',
    tier: 'T1',
    baseTier: 'T1',
    title: '已完成支线对话 · 指标梳理与对齐',
    subtitle: 'antigravity · done',
    worktreeId: 'wt-branch-done',
    worktreePath: 'F:/worktrees/branch-done',
    agent: 'antigravity',
    memoryBytes: 760 * MB,
    cpuPct: 0.1,
    pinned: false,
    shields: [],
    canReclaim: true,
    canHibernatePid: true,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转会话',
    actionLabel: '安全休眠',
    reason: '已完结支线会话，休眠仅回收进程并保留全部记录',
    updatedAt: Date.now() - 1_800_000
  },
  {
    id: 'agent:bot-home-main',
    kind: 'chat',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: 'Home',
    subtitle: 'claude · done',
    worktreeId: 'folder:bot-main',
    worktreePath: null,
    agent: 'claude',
    memoryBytes: 880 * MB,
    cpuPct: 0.2,
    pinned: false,
    shields: [{ kind: 'core_focus_or_pinned', label: '焦点或钉住', detail: 'Bot 主 Home 会话' }],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转会话',
    actionLabel: '受保护',
    reason: 'Bot 主 Home 会话',
    updatedAt: Date.now() - 300_000
  },
  {
    id: 'agent:chat-port-5175',
    kind: 'chat',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: '前端开发服务 · Vite :5175',
    subtitle: 'antigravity · done',
    worktreeId: 'wt-vite-5175',
    worktreePath: 'F:/projects/web-console',
    agent: 'antigravity',
    memoryBytes: 640 * MB,
    cpuPct: 3.4,
    pinned: false,
    shields: [{ kind: 'active_port_or_cpu', label: '端口或 CPU 活跃', detail: '所属工作区监听本地端口 :5175' }],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转会话',
    actionLabel: '受保护',
    reason: '所属工作区监听本地端口 :5175',
    updatedAt: Date.now() - 240_000
  },
  {
    id: 'agent:chat-active-work',
    kind: 'chat',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: '核心编码会话 · v0.7.0 执行中',
    subtitle: 'codex · working',
    worktreeId: 'wt-active-work',
    worktreePath: 'C:/dev/omtc',
    agent: 'codex',
    memoryBytes: 1.24 * GB,
    cpuPct: 12.6,
    pinned: false,
    shields: [{ kind: 'active_work', label: '活动工作', detail: '会话处于 working 状态且关联开放 Bot Item' }],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转会话',
    actionLabel: '受保护',
    reason: '会话处于 working 状态',
    updatedAt: Date.now() - 10_000
  },
  {
    id: 'agent:chat-cron-patrol',
    kind: 'chat',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: '定时巡检会话 · 每小时汇总',
    subtitle: 'claude · done',
    worktreeId: 'wt-cron',
    worktreePath: 'F:/worktrees/cron-patrol',
    agent: 'claude',
    memoryBytes: 420 * MB,
    cpuPct: 0,
    pinned: false,
    shields: [{ kind: 'scheduled_wakeup', label: '定时唤醒', detail: '绑定启用中的定时任务' }],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转会话',
    actionLabel: '受保护',
    reason: '绑定启用中的定时任务',
    updatedAt: Date.now() - 600_000
  },
  {
    id: 'agent:chat-codex-ambiguous',
    kind: 'chat',
    tier: 'PROTECTED',
    baseTier: 'PROTECTED',
    title: 'Codex 归因待核验支线',
    subtitle: 'codex · done',
    worktreeId: 'wt-codex-ambig',
    worktreePath: 'F:/worktrees/codex-ambig',
    agent: 'codex',
    memoryBytes: 510 * MB,
    cpuPct: 0,
    pinned: false,
    shields: [],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: true,
    canOpenWindow: true,
    openLabel: '跳转会话',
    actionLabel: '归因不明',
    reason: 'Codex 进程归因未满足四项安全条件',
    updatedAt: Date.now() - 950_000
  },
  {
    id: 'holdout:wt-dirty-feature',
    kind: 'worktree_holdout',
    tier: 'T2',
    baseTier: 'T2',
    title: 'feature-memory-audit (未提交改动)',
    subtitle: 'F:/worktrees/feature-memory-audit',
    worktreeId: 'wt-dirty-feature',
    worktreePath: 'F:/worktrees/feature-memory-audit',
    agent: null,
    memoryBytes: 0,
    cpuPct: 0,
    pinned: false,
    shields: [{ kind: 'unsaved_assets', label: '未保存资产', detail: '存在未提交改动与 4 个忽略文件' }],
    canReclaim: false,
    canHibernatePid: false,
    attributionAmbiguous: false,
    canOpenWindow: true,
    openLabel: '跳转工作区',
    actionLabel: '查看工作树/差异',
    reason: '仅支持只读体检与跳转工作区或打开未提交 Diff，严禁删除工作树',
    updatedAt: null
  }
]
let memoryHistory = [
  {
    id: 'hist-init-1',
    at: Date.now() - 320_000,
    trigger: 'auto_t0',
    targetId: 'tab:page-prev-0',
    title: 'chat-scratch · 旧预览页 v0',
    tier: 'T0',
    freedBytes: 210 * MB,
    ok: true,
    detail: '已关闭旧 chat-scratch 预览页签'
  }
]

function projectMemoryItem(raw) {
  const pinned = memoryPinnedIds.has(raw.id)
  const baseShields = raw.shields.filter(s => !(s.kind === 'core_focus_or_pinned' && s.detail === '用户已钉住'))
  const shields = pinned ? [...baseShields, { kind: 'core_focus_or_pinned', label: '焦点或钉住', detail: '用户已钉住' }] : baseShields
  const blocked = shields.length > 0 || raw.baseTier === 'T2' || raw.attributionAmbiguous
  const tier = raw.baseTier === 'T2' ? 'T2' : (shields.length > 0 ? 'PROTECTED' : raw.baseTier)
  const canReclaim = !blocked && (tier === 'T0' || tier === 'T1')
  const { baseTier: _omit, ...rest } = raw
  return {
    ...rest,
    tier,
    pinned,
    shields,
    canReclaim,
    canHibernatePid: raw.canHibernatePid && !blocked,
    actionLabel: raw.baseTier === 'T2' ? raw.actionLabel : (shields.length > 0 ? '受保护' : raw.actionLabel)
  }
}

function buildMemorySummary(items) {
  const hostTotalBytes = 32 * GB
  const orcaAppMainBytes = 1.15 * GB
  const orcaAppRendererBytes = 5.65 * GB
  const orcaAppOtherBytes = 1.2 * GB
  const orcaAppBytes = orcaAppMainBytes + orcaAppRendererBytes + orcaAppOtherBytes
  const orcaTerminalBytes = items.filter(i => i.kind === 'terminal').reduce((s, i) => s + (i.memoryBytes || 0), 0)
  const orcaAgentBytes = items.filter(i => i.kind !== 'terminal' && i.kind !== 'browser_tab').reduce((sum, item) => sum + (item.memoryBytes || 0), 0) + 2.3 * GB
  const orcaTotalBytes = orcaAppBytes + orcaAgentBytes
  const hostUsedBytes = Math.min(hostTotalBytes, 14.2 * GB + orcaAgentBytes)
  const hostUsagePct = Number(((hostUsedBytes / hostTotalBytes) * 100).toFixed(1))
  const t0 = items.filter(i => i.tier === 'T0' && i.canReclaim)
  const t1 = items.filter(i => i.tier === 'T1' && i.canReclaim)
  const t2 = items.filter(i => i.tier === 'T2')
  return {
    hostTotalBytes,
    hostUsedBytes,
    hostUsagePct,
    orcaTotalBytes,
    orcaAppBytes,
    orcaAppMainBytes,
    orcaAppRendererBytes,
    orcaAppOtherBytes,
    orcaTerminalBytes,
    orcaAgentBytes,
    reclaimableBytes: items.filter(i => i.canReclaim).reduce((s, i) => s + i.memoryBytes, 0),
    t0Count: t0.length,
    t0Bytes: t0.reduce((s, i) => s + i.memoryBytes, 0),
    t1Count: t1.length,
    t1Bytes: t1.reduce((s, i) => s + i.memoryBytes, 0),
    t2Count: t2.length,
    shieldedCount: items.filter(i => i.shields.length > 0).length,
    totalFreedBytes: memoryTotalFreedBytes,
    lastScanAt: memoryLastScanAt,
    scanning: false,
    autoT1ThresholdPct: globalSettings.memoryAutoT1ThresholdPct,
    pressureActive: hostUsagePct >= globalSettings.memoryAutoT1ThresholdPct
  }
}

function buildMemoryState() {
  const items = memoryItems.map(projectMemoryItem).sort((a, b) =>
    (b.memoryBytes - a.memoryBytes) ||
    (b.cpuPct - a.cpuPct) ||
    ((b.canReclaim ? 1 : 0) - (a.canReclaim ? 1 : 0))
  )
  return {
    summary: buildMemorySummary(items),
    items,
    history: memoryHistory.slice(-40),
    pinnedIds: [...memoryPinnedIds],
    revision: memoryRevision
  }
}

function emit(name, value) {
  for (const client of clients) client.write(`event: ${name}\ndata: ${JSON.stringify(value)}\n\n`)
}

let mcpHubDaemonOnline = true
let mcpHubLedgerState = 'applied'
let mcpHubLastScanAt = Date.now() - 8_000
let mcpHubLastEventNote = '已自动接管 3 份配置文件至本地 MCP 共享中枢'
let mcpHubServers = [
  {
    id: 'ssh-mcp-server',
    displayName: 'ssh-mcp-server',
    classification: 'poolable',
    exemptReason: null,
    enabled: true,
    runtimeState: 'shared_running',
    clients: ['claude', 'codex', 'agy'],
    sources: [
      { client: 'claude', configPath: 'C:/Users/Administrator/.claude.json', scope: 'global', currentlyPatched: true },
      { client: 'codex', configPath: 'C:/Users/Administrator/.codex/config.toml', scope: 'global', currentlyPatched: true },
      { client: 'agy', configPath: 'C:/Users/Administrator/.gemini/antigravity/mcp_config.json', scope: 'global', currentlyPatched: true }
    ],
    commandPreview: 'npx -y @fangjunjie/ssh-mcp-server --token ***',
    sharedEndpointPreview: 'http://127.0.0.1:18971/mcp/***/ssh-mcp-server',
    rawProcessCount: 5,
    rawMemoryBytes: 420 * MB,
    sharedProcessCount: 1,
    sharedMemoryBytes: 86 * MB,
    savedMemoryBytes: 334 * MB,
    inFlightRequests: 1,
    totalRoutedRequests: 48,
    lastRpcAt: Date.now() - 15_000,
    sharedPid: 24108
  },
  {
    id: 'context7',
    displayName: 'context7',
    classification: 'poolable',
    exemptReason: null,
    enabled: true,
    runtimeState: 'shared_hibernated',
    clients: ['claude', 'codex'],
    sources: [
      { client: 'claude', configPath: 'C:/Users/Administrator/.claude.json', scope: 'global', currentlyPatched: true },
      { client: 'codex', configPath: 'C:/Users/Administrator/.codex/config.toml', scope: 'global', currentlyPatched: true }
    ],
    commandPreview: 'npx -y @upstash/context7-mcp',
    sharedEndpointPreview: 'http://127.0.0.1:18971/mcp/***/context7',
    rawProcessCount: 3,
    rawMemoryBytes: 240 * MB,
    sharedProcessCount: 0,
    sharedMemoryBytes: 0,
    savedMemoryBytes: 240 * MB,
    inFlightRequests: 0,
    totalRoutedRequests: 19,
    lastRpcAt: Date.now() - 960_000,
    sharedPid: null
  },
  {
    id: 'omtc-orchestration',
    displayName: 'omtc-orchestration',
    classification: 'exempt',
    exemptReason: 'omtc-orchestration 依赖调用方工作目录与 PID 身份隔离',
    enabled: true,
    runtimeState: 'exempt_isolated',
    clients: ['claude', 'codex', 'agy'],
    sources: [
      { client: 'claude', configPath: 'C:/Users/Administrator/.claude.json', scope: 'plugin', currentlyPatched: false }
    ],
    commandPreview: 'node C:/dev/omtc/mcp/omtc-orchestration.mjs',
    sharedEndpointPreview: null,
    rawProcessCount: 1,
    rawMemoryBytes: 42 * MB,
    sharedProcessCount: 0,
    sharedMemoryBytes: 0,
    savedMemoryBytes: 0,
    inFlightRequests: 0,
    totalRoutedRequests: 0,
    lastRpcAt: null,
    sharedPid: null
  },
  {
    id: 'orca-stdio-bridge',
    displayName: 'orca-stdio-bridge',
    classification: 'exempt',
    exemptReason: '关联 Orca CLI 或 stdio-bridge，依赖当前运行上下文',
    enabled: true,
    runtimeState: 'exempt_isolated',
    clients: ['codex'],
    sources: [
      { client: 'codex', configPath: 'C:/Users/Administrator/.codex/config.toml', scope: 'global', currentlyPatched: false }
    ],
    commandPreview: 'orca mcp stdio-bridge',
    sharedEndpointPreview: null,
    rawProcessCount: 1,
    rawMemoryBytes: 38 * MB,
    sharedProcessCount: 0,
    sharedMemoryBytes: 0,
    savedMemoryBytes: 0,
    inFlightRequests: 0,
    totalRoutedRequests: 0,
    lastRpcAt: null,
    sharedPid: null
  }
]

function buildMcpHubState() {
  const port = globalSettings.mcpHubPort
  const servers = mcpHubServers.map(item => {
    const isTakenOver = item.classification === 'poolable' && item.enabled && mcpHubDaemonOnline && mcpHubLedgerState === 'applied'
    return {
      ...item,
      sharedEndpointPreview: isTakenOver ? `http://127.0.0.1:${port}/mcp/***/${item.id}` : null,
      sources: item.sources.map(src => ({ ...src, currentlyPatched: isTakenOver }))
    }
  })
  const poolable = servers.filter(s => s.classification === 'poolable')
  const exempt = servers.filter(s => s.classification === 'exempt')
  const activeChildCount = servers.filter(s => s.runtimeState === 'shared_running').length
  const hibernatedChildCount = servers.filter(s => s.runtimeState === 'shared_hibernated').length
  const savedMemoryBytes = servers.reduce((sum, s) => sum + (s.savedMemoryBytes || 0), 0)
  const ledgerBackedUpCount = mcpHubLedgerState === 'applied'
    ? servers.reduce((sum, s) => sum + s.sources.filter(src => src.currentlyPatched).length, 0)
    : 0
  return {
    summary: {
      enabled: globalSettings.mcpHubEnabled,
      autoTakeover: globalSettings.mcpHubAutoTakeover,
      daemonOnline: mcpHubDaemonOnline,
      port,
      managedCount: servers.length,
      poolableCount: poolable.length,
      exemptCount: exempt.length,
      activeChildCount,
      hibernatedChildCount,
      savedMemoryBytes,
      ledgerBackedUpCount,
      sentinelHealthy: mcpHubDaemonOnline
    },
    daemonPid: mcpHubDaemonOnline ? 18971 : null,
    orcaPid: 12044,
    watchedConfigCount: 3,
    ledgerState: mcpHubLedgerState,
    lastScanAt: mcpHubLastScanAt,
    lastEventNote: mcpHubLastEventNote,
    servers
  }
}

function statePayload() {
  return {
    revision,
    guardRevision: revision,
    scanning: false,
    globalSettings,
    windowState: { visible: windowVisible },
    globalSettingsRevision,
    memorySummary: buildMemoryState().summary,
    mcpHubSummary: buildMcpHubState().summary
  }
}
function botSyncStatus() {
  return { syncedBots: config.botInjection.enabled ? 3 : 0, totalBots: 3, watching: true, lastError: null }
}
const FIXTURE_PROFILES = {
  antigravity: {
    model: 'gemini-4-neon',
    currentContext: 120_000,
    peakContext: 148_000,
    effectiveTps: 28.4,
    lastHopTps: 34.5,
    hopP50Tps: 25.0,
    hopP90Tps: 36.2,
    tpsOutputTokens: 284,
    tpsHopCount: 4,
    tpsPrecision: 'estimated',
    dominantOccupancy: 'file_read',
    occupancyBreakdown: [
      { category: 'file_read', share: 38, tokens: 45_600, bytes: 182_400 },
      { category: 'search_grep', share: 16, tokens: 19_200, bytes: 76_800 },
      { category: 'shell_logs', share: 14, tokens: 16_800, bytes: 67_200 },
      { category: 'code_edit', share: 12, tokens: 14_400, bytes: 57_600 },
      { category: 'reasoning_reply', share: 11, tokens: 13_200, bytes: 52_800 },
      { category: 'prompt_system', share: 6, tokens: 7_200, bytes: 28_800 },
      { category: 'large_payload', share: 3, tokens: 3_600, bytes: 14_400 }
    ],
    topConsumers: [
      { category: 'file_read', label: 'src/panel-ui.js', turn: 6, kb: 68.4, tokens: 17_100 },
      { category: 'file_read', label: 'src/panel.css', turn: 8, kb: 54.2, tokens: 13_550 },
      { category: 'search_grep', label: 'grep renderGuardTab', turn: 4, kb: 22.8, tokens: 5_700 }
    ]
  },
  codex: {
    model: 'gpt-6.2-sol',
    currentContext: 152_000,
    peakContext: 188_000,
    effectiveTps: 128.5,
    lastHopTps: 186.0,
    hopP50Tps: 118.0,
    hopP90Tps: 192.0,
    tpsOutputTokens: 1_285,
    tpsHopCount: 4,
    tpsPrecision: 'measured',
    dominantOccupancy: 'shell_logs',
    occupancyBreakdown: [
      { category: 'shell_logs', share: 34, tokens: 51_680, bytes: 206_720 },
      { category: 'file_read', share: 24, tokens: 36_480, bytes: 145_920 },
      { category: 'code_edit', share: 18, tokens: 27_360, bytes: 109_440 },
      { category: 'reasoning_reply', share: 11, tokens: 16_720, bytes: 66_880 },
      { category: 'search_grep', share: 6, tokens: 9_120, bytes: 36_480 },
      { category: 'prompt_system', share: 5, tokens: 7_600, bytes: 30_400 },
      { category: 'large_payload', share: 2, tokens: 3_040, bytes: 12_160 }
    ],
    topConsumers: [
      { category: 'shell_logs', label: 'orca plugin test . --json', turn: 9, kb: 84.5, tokens: 21_125 },
      { category: 'file_read', label: 'src/worker.test.ts', turn: 7, kb: 61.0, tokens: 15_250 },
      { category: 'code_edit', label: 'patch src/worker.ts', turn: 10, kb: 32.4, tokens: 8_100 }
    ]
  },
  claude: {
    model: 'kk-gpt/deepseek-v4.1-flash-1017',
    currentContext: 140_000,
    peakContext: 196_000,
    effectiveTps: 318.0,
    lastHopTps: 365.0,
    hopP50Tps: 304.0,
    hopP90Tps: 382.0,
    tpsOutputTokens: 3_180,
    tpsHopCount: 6,
    tpsPrecision: 'measured',
    dominantOccupancy: 'code_edit',
    occupancyBreakdown: [
      { category: 'code_edit', share: 32, tokens: 44_800, bytes: 179_200 },
      { category: 'file_read', share: 26, tokens: 36_400, bytes: 145_600 },
      { category: 'reasoning_reply', share: 17, tokens: 23_800, bytes: 95_200 },
      { category: 'search_grep', share: 10, tokens: 14_000, bytes: 56_000 },
      { category: 'shell_logs', share: 8, tokens: 11_200, bytes: 44_800 },
      { category: 'prompt_system', share: 5, tokens: 7_000, bytes: 28_000 },
      { category: 'large_payload', share: 2, tokens: 2_800, bytes: 11_200 }
    ],
    topConsumers: [
      { category: 'code_edit', label: 'renderCockpitCard SVG', turn: 8, kb: 72.0, tokens: 18_000 },
      { category: 'file_read', label: 'src/panel-ui.js', turn: 3, kb: 58.6, tokens: 14_650 },
      { category: 'reasoning_reply', label: '7-layer geometry audit', turn: 10, kb: 38.2, tokens: 9_550 }
    ]
  }
}

function guard() {
  const codex = config.compactRulesByAgent.codex
  const requested = codex.syncNativeConfig
  const managesCodex = config.autoCompactEnabled && codex.enabled && requested
  const yielded = managesCodex && codex.idleGateEnabled
  const nativeEnabled = managesCodex && !codex.idleGateEnabled
  const onlineSessions = Object.entries(config.compactRulesByAgent).map(([agent, effectiveRule], index) => {
    const profile = FIXTURE_PROFILES[agent] || FIXTURE_PROFILES.codex
    const currentContext = profile.currentContext
    const cachedInputTokens = 36_000_000 - index * 8_000_000
    const freshInputTokens = 14_000_000 + index * 2_000_000
    const totalOutputTokens = 2_000_000 + index * 500_000
    const totalInputTokens = cachedInputTokens + freshInputTokens
    const waterlineRatio = currentContext / effectiveRule.maxContextTokens
    const activeHopStartedAt = agent === 'codex' ? lastAgentReplyAt : agent === 'claude' ? lastAgentReplyAt - 1500 : null
    return {
      key: agent + ':fixture', sessionId: 'fixture-' + agent, orcaSessionId: agent, agent, model: profile.model,
      title: '真实归属规则水位示例 · ' + agent,
      workspace: '隔离UI夹具', liveKind: 'chat', liveState: 'working', isActivelyRunning: true, running: true,
      currentContext, peakContext: profile.peakContext, updatedAt: lastAgentReplyAt + (index === 1 ? 3 : index),
      totalInputTokens, totalTokens: totalInputTokens + totalOutputTokens,
      cachedInputTokens, freshInputTokens, totalOutputTokens, hasTokenBreakdown: true,
      effectiveTps: profile.effectiveTps, tpsOutputTokens: profile.tpsOutputTokens, tpsHopCount: profile.tpsHopCount, netLlmDurationMs: 10_000,
      lastHopTps: profile.lastHopTps, lastHopAt: lastAgentReplyAt, hopP50Tps: profile.hopP50Tps, hopP90Tps: profile.hopP90Tps,
      strippedToolDurationMs: 3800, tpsPrecision: profile.tpsPrecision,
      activeHopStartedAt, activeHopIndex: activeHopStartedAt === null ? null : profile.tpsHopCount + 1,
      turns: 10 + index * 6, toolSteps: 2 + index * 3, effectiveRule, ruleAgent: agent, depthTier: 'deep_long', taskCategory: 'code_research',
      dominantOccupancy: profile.dominantOccupancy, occupancyBreakdown: profile.occupancyBreakdown, topConsumers: profile.topConsumers,
      refetchMultiplier: Number((totalInputTokens / Math.max(1, profile.peakContext)).toFixed(1)),
      effectiveGuardEnabled: config.autoCompactEnabled && effectiveRule.enabled, waterlineRatio,
      waterlineTone: waterlineRatio >= 0.85 ? 'danger' : waterlineRatio >= 0.70 ? 'warning' : 'success', needsCompact: false,
      idleMs: 0, idleRequiredMs: effectiveRule.idleGateMinutes * 60_000, idleGateEnabled: effectiveRule.idleGateEnabled,
      compactStatus: 'waterline_ok', compactCapability: agent === 'codex' && nativeEnabled ? 'engine_native_auto' : 'auto_supported'
    }
  })
  const agy = onlineSessions[0]
  const idleMs = Date.now() - lastAgentReplyAt
  if (agy.effectiveGuardEnabled && agy.idleGateEnabled && idleMs < agy.idleRequiredMs) {
    onlineSessions.push({
      ...agy,
      key: 'antigravity:idle', sessionId: 'fixture-waiting-idle', model: 'gemini-4-carbon',
      title: '超限会话静默倒计时', liveState: 'done', isActivelyRunning: false,
      effectiveTps: 62.5, lastHopTps: 58.0, hopP50Tps: 55.0, hopP90Tps: 71.0, activeHopStartedAt: null, activeHopIndex: null,
      currentContext: agy.effectiveRule.maxContextTokens + 40_000, peakContext: agy.effectiveRule.maxContextTokens + 56_000,
      waterlineRatio: 1.25, waterlineTone: 'danger', needsCompact: true, depthTier: 'over_threshold',
      compactStatus: 'waiting_idle', idleBlockedReason: 'waiting_idle', idleMs, lastAgentReplyAt, updatedAt: lastAgentReplyAt - 60_000
    })
  }
  return { config, compactRulesByAgent: config.compactRulesByAgent, guardConfigRevision: revision,
    codexEngineSync: { requested, enabled: nativeEnabled, synced: nativeEnabled, configuredLimit: nativeEnabled ? codex.maxContextTokens : null, ...(yielded ? { yielded: true } : {}),
      configPath: 'C:/Users/这是一段很长的用户目录名称/包含长路径和中文的隔离布局验证/.codex/config.toml' },
    onlineSessions, hiddenIdleCount: 3, waitingCount: 0, compactDailyStat: { day: '2026-12-17', autoOk: 2, manualRemind: 0 }, compactLogs: [], scanning: false,
    globalSettings, globalSettingsRevision }
}
function request(name, input) {
  calls.push({ name, input })
  if (name === 'botShare.status') return botShareStatus()
  if (name === 'botShare.pairStart' || name === 'botShare.revokeDevice') {
    botSharePaired = name === 'botShare.pairStart'
    const status = botShareStatus()
    emit('botShare.changed', status)
    return status
  }
  if (name === 'botShare.visitor.create') {
    const status = botShareStatus()
    if (!status.running) throw new Error('共享服务未启动')
    const visitor = {
      id: 'demo-visitor-' + (botShareVisitors.length + 1), label: String(input?.label || '访客').slice(0, 128),
      botId: status.botId, createdAt: Date.now(), revokedAt: null, sessionCount: 0
    }
    botShareVisitors.unshift(visitor)
    emit('botShare.changed', botShareStatus())
    const token = 'fixture-only-' + visitor.id
    return { visitor, token, url: status.address + '/share/?token=' + token }
  }
  if (name === 'botShare.visitor.revoke') {
    const visitor = botShareVisitors.find(entry => entry.id === input?.id && entry.revokedAt === null)
    if (!visitor) return false
    visitor.revokedAt = Date.now()
    emit('botShare.changed', botShareStatus())
    return true
  }
  if (name === 'botShare.visitor.list') return botShareVisitors
  if (name === 'board.getState') return boardState(input?.scope, input)
  if (name === 'board.openWindow') return changeBoard('expanded')
  if (name === 'board.tuckWindow') return changeBoard('tucked')
  if (name === 'board.closeWindow') return changeBoard('tucked')
  if (name === 'board.setPinned') return changeBoard(boardWindow.drawerState, Boolean(input?.pinned))
  if (name === 'board.setDockMode') {
    boardWindow = { ...boardWindow, dockMode: input?.mode === 'vertical' ? 'vertical' : 'horizontal' }
    pushPresentation()
    return boardWindow
  }
  if (name === 'board.setDirection') {
    const mode = boardWindow.dockMode === 'vertical' ? 'vertical' : 'horizontal'
    boardWindow = { ...boardWindow, directionByMode: { ...boardWindow.directionByMode, [mode]: input?.direction === 'tb' ? 'tb' : 'lr' } }
    pushPresentation()
    return boardWindow
  }
  if (name === 'board.openNode') {
    const all = boardState('all', { idleLimit: boardSize })
    const row = all.sessions.find(item => item.key === input?.key)
    const tree = input?.kind === 'bot' ? all.bots.some(item => item.id === input.id)
      : input?.kind === 'worktree' && [...all.standaloneWorktrees, ...all.managedWorktrees].some(item => item.id === input.id)
    if (!tree && !row) return { ok: false, reason: 'not_found', hint: '目标已离线', windowState: boardWindow }
    return { ok: true, mode: tree ? 'opened_workspace' : row.terminalId ? 'focused_terminal' : 'focused_chat', hint: '已激活目标', windowState: changeBoard(boardWindow.pinned ? 'expanded' : 'tucked') }
  }
  if (name === 'dispatch.config.get') return config
  if (name === 'guard.getState') return guard()
  if (name === 'dispatch.get') {
    const activeRows = guard().onlineSessions
    const claudeRule = config.compactRulesByAgent.claude
    const idleHistoryRow = {
      ...activeRows[2],
      key: 'claude:history-idle', sessionId: 'fixture-history-idle', orcaSessionId: null,
      model: 'claude-opus-4-6', title: '历史离线会话（熄火暗态样例）',
      liveKind: null, liveState: 'done', isActivelyRunning: false, running: false,
      currentContext: 84_000, peakContext: 175_000, updatedAt: lastAgentReplyAt - 3_600_000,
      totalInputTokens: 9_800_000, totalTokens: 10_400_000,
      cachedInputTokens: 7_200_000, freshInputTokens: 2_600_000, totalOutputTokens: 600_000, hasTokenBreakdown: true,
      effectiveTps: 72.4, lastHopTps: 68.0, hopP50Tps: 66.0, hopP90Tps: 84.0, tpsHopCount: 12,
      activeHopStartedAt: null, activeHopIndex: null, turns: 18, toolSteps: 9,
      effectiveRule: claudeRule, waterlineRatio: 84_000 / claudeRule.maxContextTokens, waterlineTone: 'success',
      needsCompact: false, depthTier: 'medium_normal', taskCategory: 'frontend_ui',
      compactStatus: 'waterline_ok', refetchMultiplier: 5.6
    }
    const rows = [...activeRows, idleHistoryRow]
    const search = (input?.search ?? '').trim().toLowerCase()
    const sessions = rows.filter(row =>
      (!input?.depthTier || row.depthTier === input.depthTier) &&
      (!input?.taskCategory || row.taskCategory === input.taskCategory) &&
      (!input?.dominantOccupancy || row.dominantOccupancy === input.dominantOccupancy) &&
      (!search || [row.title, row.workspace, row.agent, row.model || ''].some(value => value.toLowerCase().includes(search))))
    sessions.sort((left, right) => {
      const byRecent = right.updatedAt - left.updatedAt
      const byTotal = right.totalTokens - left.totalTokens
      if (input?.sortBy === 'effective_tps') return (right.effectiveTps ?? -1) - (left.effectiveTps ?? -1) || byTotal || byRecent
      if (input?.sortBy === 'current_context') return right.currentContext - left.currentContext || byTotal || byRecent
      return input?.sortBy === 'total_tokens' ? byTotal || byRecent : byRecent
    })
    const pageSize = Math.min(100, Math.max(5, Number.isSafeInteger(input?.pageSize) && input.pageSize > 0 ? input.pageSize : globalSettings.overviewPageSize))
    const maxPage = Math.max(0, Math.ceil(sessions.length / pageSize) - 1)
    const page = Math.min(Math.max(0, Number.isSafeInteger(input?.page) ? input.page : 0), maxPage)
    const pagedSessions = sessions.slice(page * pageSize, (page + 1) * pageSize)
    const summary = {
      sessionCount: rows.length,
      onlineCount: rows.filter(r => r.running).length,
      overThresholdCount: rows.filter(r => r.needsCompact).length,
      megaSnowballCount: 0,
      totalTokens: rows.reduce((total, row) => total + row.totalTokens, 0),
      globalOccupancy: FIXTURE_PROFILES.codex.occupancyBreakdown,
      depthCounts: { deep_long: 3, over_threshold: 1, medium_normal: 1 }
    }
    return { globalSettings, globalSettingsRevision, sessions: pagedSessions, totalMatches: sessions.length, page, pageSize, scanning: false, summary, memorySummary: buildMemoryState().summary, mcpHubSummary: buildMcpHubState().summary }
  }
  if (name === 'mcpHub.getState') return buildMcpHubState()
  if (name === 'mcpHub.rescan') {
    mcpHubLastScanAt = Date.now()
    if (input?.applyTakeover && globalSettings.mcpHubEnabled) {
      mcpHubDaemonOnline = true
      mcpHubLedgerState = 'applied'
      mcpHubLastEventNote = '重新扫描并接管全部可池化 MCP 服务'
    } else {
      mcpHubLastEventNote = '已完成三端 MCP 配置只读扫描'
    }
    const next = buildMcpHubState()
    emit('mcpHub.changed', next)
    emit('state', statePayload())
    return next
  }
  if (name === 'mcpHub.setServerEnabled') {
    const id = String(input?.id || '').trim()
    const enabled = Boolean(input?.enabled)
    const target = mcpHubServers.find(s => s.id === id)
    if (!target || target.classification !== 'poolable') {
      const cur = buildMcpHubState()
      return { ok: false, message: '未找到可池化 MCP 服务', state: cur }
    }
    target.enabled = enabled
    if (!enabled) {
      target.runtimeState = 'native_stdio'
      target.sharedProcessCount = 0
      target.sharedMemoryBytes = 0
      target.savedMemoryBytes = 0
      target.sharedPid = null
      mcpHubLastEventNote = `已停用 ${id} 池化并恢复其原生 stdio 配置`
    } else {
      target.runtimeState = mcpHubDaemonOnline && mcpHubLedgerState === 'applied' ? 'shared_hibernated' : 'native_stdio'
      target.savedMemoryBytes = target.runtimeState === 'shared_hibernated' ? target.rawMemoryBytes : 0
      mcpHubLastEventNote = `已启用 ${id} 加入共享池`
    }
    const next = buildMcpHubState()
    emit('mcpHub.changed', next)
    emit('state', statePayload())
    return { ok: true, message: enabled ? `已启用 ${id}` : `已停用 ${id} 并恢复原生 stdio`, state: next }
  }
  if (name === 'mcpHub.hibernateServer') {
    const id = String(input?.id || '').trim()
    const target = mcpHubServers.find(s => s.id === id)
    if (!target || target.classification !== 'poolable' || !mcpHubDaemonOnline) {
      const cur = buildMcpHubState()
      return { ok: false, message: '目标服务当前无需休眠', state: cur }
    }
    target.runtimeState = 'shared_hibernated'
    target.sharedProcessCount = 0
    target.sharedMemoryBytes = 0
    target.savedMemoryBytes = target.rawMemoryBytes
    target.sharedPid = null
    target.inFlightRequests = 0
    mcpHubLastEventNote = `已休眠 ${id} 共享子进程 (0 MB)`
    const next = buildMcpHubState()
    emit('mcpHub.changed', next)
    emit('state', statePayload())
    return { ok: true, message: `已休眠 ${id}`, state: next }
  }
  if (name === 'mcpHub.restoreNative') {
    mcpHubDaemonOnline = false
    mcpHubLedgerState = 'native'
    for (const item of mcpHubServers) {
      if (item.classification === 'poolable') {
        item.runtimeState = 'native_stdio'
        item.sharedProcessCount = 0
        item.sharedMemoryBytes = 0
        item.savedMemoryBytes = 0
        item.sharedPid = null
        item.inFlightRequests = 0
      }
    }
    mcpHubLastEventNote = '已按备份账本恢复三端原生 stdio 配置'
    const next = buildMcpHubState()
    emit('mcpHub.changed', next)
    emit('state', statePayload())
    return { ok: true, message: mcpHubLastEventNote, state: next }
  }
  if (name === 'mcpHub.applyTakeover') {
    if (!globalSettings.mcpHubEnabled) {
      const cur = buildMcpHubState()
      return { ok: false, message: '请先开启 MCP 共享中枢总开关', state: cur }
    }
    mcpHubDaemonOnline = true
    mcpHubLedgerState = 'applied'
    for (const item of mcpHubServers) {
      if (item.classification === 'poolable' && item.enabled) {
        item.runtimeState = 'shared_hibernated'
        item.sharedProcessCount = 0
        item.sharedMemoryBytes = 0
        item.savedMemoryBytes = item.rawMemoryBytes
        item.sharedPid = null
      }
    }
    mcpHubLastEventNote = '已完成可池化 MCP 共享接管'
    const next = buildMcpHubState()
    emit('mcpHub.changed', next)
    emit('state', statePayload())
    return { ok: true, message: mcpHubLastEventNote, state: next }
  }
  if (name === 'memory.getState') return buildMemoryState()
  if (name === 'memory.refresh') {
    memoryLastScanAt = Date.now()
    memoryRevision++
    const next = buildMemoryState()
    emit('memory.changed', next)
    emit('state', statePayload())
    return next
  }
  if (name === 'memory.setPin') {
    const id = String(input?.id || '').trim()
    if (!id) throw Object.assign(new Error('目标资源 ID 无效'), { code: 'invalid_params' })
    if (input?.pinned) memoryPinnedIds.add(id)
    else memoryPinnedIds.delete(id)
    memoryRevision++
    const next = buildMemoryState()
    emit('memory.changed', next)
    emit('state', statePayload())
    return next
  }
  if (name === 'memory.reclaimOne') {
    const id = String(input?.id || '').trim()
    const current = buildMemoryState()
    const target = current.items.find(i => i.id === id)
    if (!target || !target.canReclaim || target.shields.length > 0) {
      return { ok: false, reclaimedCount: 0, freedBytes: 0, skippedCount: 1, entries: [], state: current }
    }
    memoryItems = memoryItems.filter(i => i.id !== id)
    memoryTotalFreedBytes += target.memoryBytes
    const entry = {
      id: `${Date.now()}-${id}`,
      at: Date.now(),
      trigger: 'manual_one',
      targetId: id,
      title: target.title,
      tier: target.tier,
      freedBytes: target.memoryBytes,
      ok: true,
      detail: target.tier === 'T1' ? '已安全休眠进程并保留全部聊天记录' : `已完成 ${target.actionLabel}`
    }
    memoryHistory = [...memoryHistory, entry].slice(-40)
    memoryRevision++
    const next = buildMemoryState()
    emit('memory.changed', next)
    emit('state', statePayload())
    return { ok: true, reclaimedCount: 1, freedBytes: target.memoryBytes, skippedCount: 0, entries: [entry], state: next }
  }
  if (name === 'memory.reclaimSmart') {
    const includeT1 = input?.includeT1 !== false
    const current = buildMemoryState()
    const targets = current.items.filter(i => i.canReclaim && i.shields.length === 0 && (i.tier === 'T0' || (includeT1 && i.tier === 'T1')))
    const entries = []
    let freedBytes = 0
    for (const target of targets) {
      memoryItems = memoryItems.filter(i => i.id !== target.id)
      freedBytes += target.memoryBytes
      memoryTotalFreedBytes += target.memoryBytes
      entries.push({
        id: `${Date.now()}-${target.id}`,
        at: Date.now(),
        trigger: 'manual_smart',
        targetId: target.id,
        title: target.title,
        tier: target.tier,
        freedBytes: target.memoryBytes,
        ok: true,
        detail: target.tier === 'T1' ? '已安全休眠进程并保留全部聊天记录' : `已完成 ${target.actionLabel}`
      })
    }
    if (entries.length) {
      memoryHistory = [...memoryHistory, ...entries].slice(-40)
      memoryRevision++
    }
    const next = buildMemoryState()
    emit('memory.changed', next)
    emit('state', statePayload())
    return { ok: true, reclaimedCount: entries.length, freedBytes, skippedCount: 0, entries, state: next }
  }
  if (name === 'memory.openHoldout') {
    const id = String(input?.id || '').trim()
    const mode = input?.mode === 'diff' ? 'diff' : 'workspace'
    const target = buildMemoryState().items.find(i => i.id === id && i.kind === 'worktree_holdout')
    if (!target) return { ok: false, opened: false, detail: '未找到受保护工作树' }
    return {
      ok: true,
      opened: true,
      detail: mode === 'diff' ? `已打开未提交改动 Diff (${target.worktreePath})` : `已跳转打开工作区 (${target.title})`
    }
  }
  if (name === 'memory.openItem') {
    const id = String(input?.id || '').trim()
    const mode = input?.mode === 'diff' ? 'diff' : 'default'
    const target = buildMemoryState().items.find(i => i.id === id)
    if (!target) return { ok: false, opened: false, detail: '未找到目标内存对象' }
    if (target.kind === 'worktree_holdout' && mode === 'diff') {
      return { ok: true, opened: true, detail: `已打开未提交改动 Diff (${target.worktreePath})` }
    }
    return {
      ok: true,
      opened: true,
      detail: `已${target.openLabel || '跳转窗口'} (${target.title})`
    }
  }
  if (name === 'settings.get') return { globalSettings, globalSettingsRevision, memorySummary: buildMemoryState().summary, mcpHubSummary: buildMcpHubState().summary }
  if (name === 'settings.patch') {
    const patch = input?.patch
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw Object.assign(new Error('全局设置载荷无效'), { code: 'invalid_params' })
    }
    const prev = globalSettings
    globalSettings = normalizeGlobalSettings({ ...globalSettings, ...patch }, globalSettings)
    globalSettingsRevision++
    if (prev.guardShowWaiting !== globalSettings.guardShowWaiting) {
      config.guardShowWaiting = globalSettings.guardShowWaiting
      emit('dispatch.config.changed', config)
    }
    if (prev.mcpHubEnabled && !globalSettings.mcpHubEnabled) {
      mcpHubDaemonOnline = false
      mcpHubLedgerState = 'native'
      for (const item of mcpHubServers) {
        if (item.classification === 'poolable') {
          item.runtimeState = 'native_stdio'
          item.sharedProcessCount = 0
          item.sharedMemoryBytes = 0
          item.savedMemoryBytes = 0
          item.sharedPid = null
        }
      }
      mcpHubLastEventNote = '已关闭总开关并恢复三端原生 stdio'
    }
    const settingsRes = { globalSettings, globalSettingsRevision, memorySummary: buildMemoryState().summary, mcpHubSummary: buildMcpHubState().summary }
    pushPresentation()
    emit('settings.changed', settingsRes)
    if (prev.memoryAutoT1ThresholdPct !== globalSettings.memoryAutoT1ThresholdPct) {
      emit('memory.changed', buildMemoryState())
    }
    if (
      prev.mcpHubEnabled !== globalSettings.mcpHubEnabled ||
      prev.mcpHubAutoTakeover !== globalSettings.mcpHubAutoTakeover ||
      prev.mcpHubPort !== globalSettings.mcpHubPort ||
      prev.mcpHubIdleMinutes !== globalSettings.mcpHubIdleMinutes
    ) {
      emit('mcpHub.changed', buildMcpHubState())
    }
    if (botShareKeys.some(key => prev[key] !== globalSettings[key])) emit('botShare.changed', botShareStatus())
    emit('state', statePayload())
    return settingsRes
  }
  if (name === 'settings.reset') {
    const prev = globalSettings
    globalSettings = { ...DEFAULT_GLOBAL_SETTINGS }
    globalSettingsRevision++
    if (prev.guardShowWaiting !== globalSettings.guardShowWaiting) {
      config.guardShowWaiting = globalSettings.guardShowWaiting
      emit('dispatch.config.changed', config)
    }
    const settingsRes = { globalSettings, globalSettingsRevision, memorySummary: buildMemoryState().summary, mcpHubSummary: buildMcpHubState().summary }
    pushPresentation()
    emit('settings.changed', settingsRes)
    emit('memory.changed', buildMemoryState())
    emit('mcpHub.changed', buildMcpHubState())
    if (botShareKeys.some(key => prev[key] !== globalSettings[key])) emit('botShare.changed', botShareStatus())
    emit('state', statePayload())
    return settingsRes
  }
  if (name === 'window.resetLayout') {
    const mode = input?.mode ?? 'all'
    return { ok: true, mode, compactBounds: { x: 2988, y: 740, w: 480, h: 820 }, visible: windowVisible, settingsOpen }
  }
  if (name === 'window.setSettingsOpen') {
    settingsOpen = Boolean(input?.open)
    return { ok: true, settingsOpen, visible: windowVisible }
  }
  if (name === 'kernel.getModels' || name === 'kernel.refreshModels') return liveCatalog
  if (name === 'dispatch.botSync.get') return botSyncStatus()
  if (name === 'dispatch.injections.patch') {
    for (const key of ['botInjection', 'harnessInjection']) Object.assign(config[key], input[key])
    emit('dispatch.config.changed', config)
    emit('dispatch.botSync.changed', botSyncStatus())
    return config
  }
  if (name === 'guard.rules.patch' || name === 'guard.rules.reset') {
    if (input.expectedRevision !== undefined && input.expectedRevision !== revision) throw Object.assign(new Error('revision conflict'), { code: 'revision_conflict' })
    Object.assign(config.compactRulesByAgent[input.agent], name.endsWith('reset') ? DEFAULT_COMPACT_RULES_BY_AGENT[input.agent] : input.patch)
    config.guardConfigRevision = ++revision
    emit('dispatch.config.changed', config)
    emit('guard.changed', { revision })
    return { agent: input.agent, rule: config.compactRulesByAgent[input.agent], compactRulesByAgent: config.compactRulesByAgent, guardConfigRevision: revision, mutationId: input.mutationId, codexEngineSync: guard().codexEngineSync }
  }
  if (name === 'guard.setEnabled') { config.autoCompactEnabled = input.enabled; return { autoCompactEnabled: input.enabled } }
  if (name === 'guard.preferences.patch') {
    config.guardShowWaiting = Boolean(input.guardShowWaiting)
    if (globalSettings.guardShowWaiting !== config.guardShowWaiting) {
      globalSettings = normalizeGlobalSettings({ ...globalSettings, guardShowWaiting: config.guardShowWaiting }, globalSettings)
      globalSettingsRevision++
      emit('settings.changed', { globalSettings, globalSettingsRevision })
      emit('state', statePayload())
    }
    return { guardShowWaiting: config.guardShowWaiting }
  }
  if (name === 'dispatch.config.save') {
    if (input?.config?.compactCommand !== undefined) config.compactCommand = input.config.compactCommand
    if (input?.config?.agentRoutesIngestMode !== undefined) config.agentRoutesIngestMode = input.config.agentRoutesIngestMode
    if (Array.isArray(input?.config?.routingRules)) config.routingRules = structuredClone(input.config.routingRules)
    emit('dispatch.config.changed', config)
    return config
  }
  return { ok: true }
}
const shim = `if (document.documentElement && document.documentElement.classList) { document.documentElement.classList.add('dark'); document.documentElement.classList.remove('light'); }\nconst events = new EventSource('/events'); const handlers = new Map(); window.orca = {plugin:{async request(name,input){const r=await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,input})});const v=await r.json();if(v.error)throw Object.assign(new Error(v.error.message),{code:v.error.code});return v.output},on(name,fn){if(!handlers.has(name)){handlers.set(name,new Set());events.addEventListener(name,e=>{for(const h of handlers.get(name))h(JSON.parse(e.data))})}handlers.get(name).add(fn);return{dispose(){handlers.get(name).delete(fn)}}}},on(){}}; window.guardFixture = {async calls(){return (await fetch('/calls')).json()}, emitStorm(){return fetch('/storm',{method:'POST'})}, toggleSettings(open){return fetch('/toggle-settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(open===undefined?{}:{open})}).then(r=>r.json())}, setVisibility(visible){return fetch('/visibility',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(visible===undefined?{}:{visible})}).then(r=>r.json())}};`
const server = createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, 'http://localhost')
    const path = parsedUrl.pathname
    if (path === '/board' || path === '/board/') {
      boardSize = parsedUrl.searchParams.has('stress') ? clampGlobalInt(Number(parsedUrl.searchParams.get('stress')), 1500, 1, 10000) : 4
      idleOnly = parsedUrl.searchParams.get('idle') === '1'
      longBoardContext = parsedUrl.searchParams.get('context') === 'long'
      inlineWs = parsedUrl.searchParams.get('inlineWs') === '1'
      windowVisible = parsedUrl.searchParams.get('hostHidden') !== '1'
      boardWindow = { ...boardWindow, visible: true, drawerState: 'expanded', handleArmed: true }
    }
    if (path === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write(': ready\n\n'); clients.add(res); res.on('close', () => clients.delete(res)); return
    }
    if (path === '/calls') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(calls)); return }
    if (path === '/storm') {
      if (parsedUrl.searchParams.has('size')) boardSize = clampGlobalInt(Number(parsedUrl.searchParams.get('size')), 4, 0, 10000)
      if (parsedUrl.searchParams.has('idle')) idleOnly = parsedUrl.searchParams.get('idle') === '1'
      emit('board.changed', { revision: ++boardRevision, windowState: boardWindow })
      emit('dispatch.changed', { revision }); emit('guard.changed', { revision }); emit('dispatch.config.changed', config); emit('memory.changed', buildMemoryState()); emit('mcpHub.changed', buildMcpHubState()); emit('state', statePayload()); res.end('{}'); return }
    if (path === '/toggle-settings') {
      let body = ''; for await (const chunk of req) body += chunk
      let payload = {}
      try { if (body.trim()) payload = JSON.parse(body) } catch {}
      const openParam = parsedUrl.searchParams.get('open')
      if (typeof payload.open === 'boolean') settingsOpen = payload.open
      else if (openParam === 'true' || openParam === 'false') settingsOpen = openParam === 'true'
      else settingsOpen = !settingsOpen
      emit('ui', { type: 'ui', event: 'settings-toggle', open: settingsOpen })
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, open: settingsOpen }))
      return
    }
    if (path === '/visibility') {
      let body = ''; for await (const chunk of req) body += chunk
      let payload = {}
      try { if (body.trim()) payload = JSON.parse(body) } catch {}
      const visParam = parsedUrl.searchParams.get('visible')
      if (typeof payload.visible === 'boolean') windowVisible = payload.visible
      else if (visParam === 'true' || visParam === 'false') windowVisible = visParam === 'true'
      else windowVisible = !windowVisible
      boardWindow = { ...boardWindow, visible: windowVisible, drawerState: windowVisible ? 'expanded' : 'tucked' }
      pushPresentation()
      emit('ui', { type: 'ui', event: 'visibility', visible: windowVisible })
      if (windowVisible) emit('state', statePayload())
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({ ok: true, visible: windowVisible }))
      return
    }
    if (path === '/rpc') {
      let body = ''; for await (const chunk of req) body += chunk
      const { name, input } = JSON.parse(body)
      res.setHeader('content-type', 'application/json')
      try { res.end(JSON.stringify({ output: request(name, input) })) }
      catch (error) { res.end(JSON.stringify({ error: { message: error.message, code: error.code } })) }
      return
    }
    if (path === '/fixture.js') { res.setHeader('content-type', 'text/javascript'); res.end(shim); return }
    if (path === '/favicon.ico') { res.writeHead(204).end(); return }
    if (path === '/api/bot-avatar' && req.method === 'GET') {
      const folder = parsedUrl.searchParams.get('bot') || ''
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(folder) || !knownBotFolders.has(folder)) { res.writeHead(404).end(); return }
      try { const image = await readFile(join(guardBotsDir, folder, 'avatar.png')); res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }); res.end(image) }
      catch { res.writeHead(404).end() }
      return
    }
    const asset = path === '/' ? 'panel.html' : path === '/board' || path === '/board/' ? 'board.html' : path.slice(1)
    if (!['panel.html', 'panel-ui.js', 'panel.css', 'board.html', 'board-ui.js', 'board.css'].includes(asset)) { res.writeHead(404).end(); return }
    let body = await readFile(new URL('../src/' + asset, import.meta.url), 'utf8')
    if (asset === 'panel.html') body = body.replace('<script type="module"', '<script src="/fixture.js"></script><script type="module"')
    if (asset === 'board.html') body = body.replace('<script src="/board-ui.js"></script>', '<script src="/fixture.js"></script><script src="/board-ui.js"></script>')
    res.setHeader('content-type', asset.endsWith('.html') ? 'text/html' : asset.endsWith('.css') ? 'text/css' : 'text/javascript')
    res.end(body)
  } catch (error) { res.writeHead(500).end(error.message) }
})
server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/`))
process.on('SIGINT', () => { for (const client of clients) client.end(); server.close(); })
