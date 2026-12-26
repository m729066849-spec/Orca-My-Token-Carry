import { DEFAULT_INJECTION_SCOPE, compileRoutingMatrix as compileRoutingMatrixImpl, defaultPrompts, defaultRoutingRules, defaultStageFenceConfig, normalizeInjections, PROMPT_BOX_MAX } from './orchestration.mjs'
import type { CompactAgent, CompactRule, CompactRulesByAgent } from './compact-rules'
export { DEFAULT_COMPACT_RULES_BY_AGENT, compactAgents, compactAgent, getRuleForAgent, waterlineTone } from './compact-rules'
export type { CompactAgent, CompactRule, CompactRulesByAgent } from './compact-rules'
export {
  compileOrchestrationPrompt,
  compilePrompts,
  defaultPrompts,
  defaultRelayPromptText,
  defaultRoutingRules,
  defaultStageFenceConfig,
  defaultWorkerFencePromptText,
  migrateRoutingRule,
  normalizeInjectionScope,
  normalizeInjections,
  normalizePrompts,
  normalizeStageFence,
  PROMPT_BOX_MAX,
  RULE_MARKER,
  scopeAllowsCaller
} from './orchestration.mjs'

export const compileRoutingMatrix: (
  rules: RoutingRule[],
  options?: { enforceLiveCatalog?: boolean; catalog?: KernelCatalog }
) => string = compileRoutingMatrixImpl

export const depthTiers = [
  'short_light',
  'medium_normal',
  'deep_long',
  'over_threshold',
  'mega_snowball',
  'burst_heavy'
] as const

export type DepthTier = typeof depthTiers[number]

export const depthTierMeta: Record<DepthTier, { label: string; short: string; tone: 'neutral' | 'info' | 'accent' | 'warning' | 'danger' | 'purple' }> = {
  short_light: { label: '短平快 · ≤10轮/<40k', short: '短平快', tone: 'neutral' },
  medium_normal: { label: '常规会话 · 11-25轮/40k-100k', short: '常规会话', tone: 'info' },
  deep_long: { label: '深度长程 · 26-40轮/100k-150k', short: '深度长程', tone: 'accent' },
  over_threshold: { label: '超限待压缩 · 达压缩红线', short: '超限待压缩', tone: 'warning' },
  mega_snowball: { label: '巨型重刷雪球 · >80轮或峰值≥250k', short: '巨型雪球', tone: 'danger' },
  burst_heavy: { label: '短轮巨载 · ≤15轮但峰值≥150k', short: '短轮巨载', tone: 'purple' }
}

export const occupancyCategories = [
  'file_read',
  'search_grep',
  'shell_logs',
  'large_payload',
  'code_edit',
  'reasoning_reply',
  'prompt_system'
] as const

export type OccupancyCategory = typeof occupancyCategories[number]

export const occupancyMeta: Record<OccupancyCategory, { icon: string; label: string; short: string; color: string }> = {
  file_read: { icon: 'file-text', label: '代码与文件读取', short: '文件读取', color: '#888888' },
  search_grep: { icon: 'search', label: '搜索与目录扫描', short: '搜索扫描', color: '#a8a8a8' },
  shell_logs: { icon: 'terminal', label: '终端命令与运行日志', short: '终端日志', color: '#999999' },
  large_payload: { icon: 'alert-octagon', label: '抓包/JSON/网页大载荷', short: '大载荷', color: '#888888' },
  code_edit: { icon: 'code', label: '代码修改与补丁', short: '代码修改', color: '#b8b8b8' },
  reasoning_reply: { icon: 'sparkles', label: '模型思考与回复正文', short: '思考回复', color: '#9a9a9a' },
  prompt_system: { icon: 'sliders', label: '系统基座与用户输入', short: '系统输入', color: '#737373' }
}

export const taskCategories = [
  'code_research',
  'bug_log_diag',
  'frontend_ui',
  'backend_api',
  'database_sql',
  'protocol_crawl',
  'devops_deploy',
  'testing_bench',
  'plugin_infra',
  'planning_coord'
] as const

export type TaskCategory = typeof taskCategories[number]

export const taskCategoryMeta: Record<TaskCategory, { icon: string; label: string }> = {
  code_research: { icon: 'search', label: '代码检索与架构调研' },
  bug_log_diag: { icon: 'bug', label: '线上排障与日志诊断' },
  frontend_ui: { icon: 'palette', label: '前端界面与交互开发' },
  backend_api: { icon: 'cpu', label: '后端接口与核心业务' },
  database_sql: { icon: 'database', label: '数据库与迁移脚本' },
  protocol_crawl: { icon: 'network', label: '协议对接与逆向采集' },
  devops_deploy: { icon: 'rocket', label: '部署运维与容器发版' },
  testing_bench: { icon: 'flask', label: '测试验证与压测基准' },
  plugin_infra: { icon: 'plug', label: '插件工具与工程基建' },
  planning_coord: { icon: 'compass', label: '需求拆解与编排调度' }
}

export type OccupancyItem = {
  category: OccupancyCategory
  tokens: number
  bytes: number
  share: number
}

export type TopConsumer = {
  category: OccupancyCategory
  label: string
  kb: number
  tokens: number
  turn: number
}

export type KernelEffort = {
  value: string
  label: string
  description?: string
}

export type KernelModel = {
  id: string
  label: string
  description?: string
  isDefault: boolean
  efforts: KernelEffort[]
  defaultEffort?: string
  resolvedModel?: string
}

export type KernelAgent = {
  id: string
  name: string
  default: boolean
  models: KernelModel[]
}

export type KernelCatalog = {
  agents: KernelAgent[]
  syncedAt: number
  source: 'live' | 'cache' | 'fallback' | 'local'
  catalogVersion?: number
  error?: string
}

export const LIVE_KERNEL_CATALOG_VERSION = 2

export type RouteTargetValidation = {
  agentMatched: boolean
  modelMatched: boolean
  effortMatched: boolean
  allowedEfforts: string[]
  defaultEffort: string
  reason?: string
}

function routeEffortValues(efforts: (KernelEffort | string)[]): string[] {
  return efforts.map(effort => typeof effort === 'string' ? effort : effort.value)
}

function preferredRouteEffort(model: KernelModel, allowedEfforts: string[]): string {
  return model.defaultEffort || (allowedEfforts.includes('high') ? 'high' : allowedEfforts[0] || '')
}

export function validateRouteTargetAgainstCatalog(
  target: { agent?: string; model?: string; effort?: string },
  catalog: KernelCatalog | null | undefined
): RouteTargetValidation {
  const agent = target.agent ?? ''
  const model = target.model ?? ''
  const effort = target.effort ?? ''
  if (!catalog?.agents?.length) {
    return { agentMatched: Boolean(agent), modelMatched: Boolean(model), effortMatched: true, allowedEfforts: [], defaultEffort: '' }
  }
  const liveAgent = catalog.agents.find(item => item.id === agent)
  const liveModel = liveAgent?.models.find(item => item.id === model)
  const allowedEfforts = liveModel ? routeEffortValues(liveModel.efforts) : []
  const effortMatched = !liveModel || !effort || allowedEfforts.includes(effort)
  return {
    agentMatched: Boolean(liveAgent && agent),
    modelMatched: Boolean(liveModel && model),
    effortMatched,
    allowedEfforts,
    defaultEffort: liveModel?.defaultEffort ?? '',
    ...(!liveAgent && agent ? { reason: 'agent_not_installed' } : {}),
    ...(liveAgent && !liveModel && model ? { reason: 'model_not_available' } : {}),
    ...(liveModel && effort && !effortMatched ? { reason: 'effort_not_supported' } : {})
  }
}

export function suggestLiveRouteTarget(
  target: { agent?: string; model?: string; effort?: string },
  catalog: KernelCatalog | null | undefined
): { agent: string; model: string; effort: string; changed: boolean; matchedStrategy: 'unchanged' | 'effort_fix' | 'auto_prefix' | 'normalized_id' | 'agent_default' | 'first_model' | 'unresolved' } {
  const original = { agent: target.agent ?? '', model: target.model ?? '', effort: target.effort ?? '' }
  const liveAgent = catalog?.agents?.find(item => item.id === original.agent)
  const unresolved = () => ({ ...original, changed: false, matchedStrategy: 'unresolved' as const })
  if (!liveAgent) return unresolved()

  const alignEffort = (model: KernelModel, effort: string): string => {
    if (!model.efforts.length) return ''
    const allowed = routeEffortValues(model.efforts)
    return !effort || allowed.includes(effort) ? effort : preferredRouteEffort(model, allowed)
  }
  const exact = liveAgent.models.find(item => item.id === original.model)
  if (exact) {
    const effort = alignEffort(exact, original.effort)
    const matchedStrategy = effort === original.effort ? 'unchanged' as const : 'effort_fix' as const
    return { agent: liveAgent.id, model: exact.id, effort, changed: effort !== original.effort, matchedStrategy }
  }

  let strippedId = original.model.trim()
  const prefixes = ['kk-gpt/', 'group/auto-', 'group/', 'croli/', 'codex/', 'claude/', 'auto/']
  let prefix = prefixes.find(value => strippedId.startsWith(value))
  while (prefix) {
    strippedId = strippedId.slice(prefix.length)
    prefix = prefixes.find(value => strippedId.startsWith(value))
  }
  const normalizedId = strippedId.replace(/\bv4-1\b/gi, 'v4.1')
  const autoPrefixed = 'auto/' + normalizedId
  let mapped = liveAgent.models.find(item => item.id === autoPrefixed)
  let matchedStrategy: 'auto_prefix' | 'normalized_id' | 'agent_default' | 'first_model' = 'auto_prefix'
  if (!mapped) {
    const baseId = (id: string) => id.replace(/(?:\[1m\]|:max)$/i, '').toLowerCase()
    const normalizedBase = baseId(normalizedId)
    mapped = liveAgent.models.find(item => baseId(item.id) === normalizedBase)
    matchedStrategy = 'normalized_id'
  }
  if (!mapped) {
    mapped = liveAgent.models.find(item => item.isDefault)
    matchedStrategy = 'agent_default'
  }
  if (!mapped) {
    mapped = liveAgent.models[0]
    matchedStrategy = 'first_model'
  }
  if (!mapped) return unresolved()
  const effort = alignEffort(mapped, original.effort)
  return { agent: liveAgent.id, model: mapped.id, effort, changed: true, matchedStrategy }
}

export interface RouteTarget {
  agent: string
  model: string
  effort: string
  unmatchedAgent?: string
  unmatchedModel?: string
}

export interface RoutingRule {
  id: string
  icon?: string
  taskName: string
  taskDesc: string
  primary: RouteTarget
  fallbacks: RouteTarget[]
  enabled: boolean
}

export type DeepLinkHistoryMode = 'resume' | 'workspace_only'
export type AgentRoutesIngestMode = 'auto' | 'confirm'

export interface StageFenceConfig {
  playbookEnabled: boolean
  workerFenceEnabled: boolean
  selfCheckBoundary: 'static_only' | 'unit_15s' | 'code_only'
  banHeavyTests: boolean
  banDeploy: boolean
  banUnaskedPush: boolean
  customRule: string
}

export interface PromptBox {
  enabled: boolean
  text: string
}

export type BotInjection = PromptBox & { includeRouting: boolean }
export type BotSyncStatus = { syncedBots: number; totalBots: number; watching: boolean; lastError: string | null; syncing?: boolean }

export interface PromptsConfig {
  relayPrompt: PromptBox
  workerFencePrompt: PromptBox
}

export const injectionScopes = ['bot_only', 'all'] as const
export type InjectionScope = typeof injectionScopes[number]
export type CallerIdentityKind = 'bot' | 'bot_worker' | 'harness_worker' | 'harness' | 'harness_tui' | 'unknown'
export type AgentKind = CompactAgent

export type GlobalSettings = {
  tpsYellowMin: number
  tpsGreenMin: number
  tpsBlueMin: number
  tpsRainbowMin: number
  tpsGaugeMax: number
  contextRedlinePct: number
  refetchHotMultiplier: number
  activePollSec: number
  idlePollSec: number
  historyWindowDays: number
  overviewPageSize: number
  freezeWhenHidden: boolean
  lowPowerRender: boolean
  boardOceanEnabled: boolean
  boardOceanLayout: 'horizon' | 'free'
  boardOceanTempo: 'linked' | 'cruise'
  boardOceanTone: 'subtle' | 'crisp' | 'wireframe'
  boardOceanFps: 24 | 30 | 60
  compactCooldownMinutes: number
  compactCooldownTurns: number
  minTurnsContextFloorK: number
  bootDormantSkipHours: number
  guardShowWaiting: boolean
  boardEdgeAutoOpen: boolean
  boardShortcut: string
  agyAutoRetryOnZeroSecFail: boolean
  memoryAutoT0Enabled: boolean
  memoryAutoT1Enabled: boolean
  memoryAutoT1ThresholdPct: number
  memoryScanIntervalSec: number
  mcpHubEnabled: boolean
  mcpHubAutoTakeover: boolean
  mcpHubPort: number
  mcpHubIdleMinutes: number
  botShareEnabled: boolean
  botShareBotId: string
  botSharePort: number
  botShareLanEnabled: boolean
  botSharePublicOrigin: string
}

export type BotSharePublicVisitor = { id: string; label: string; botId: string; createdAt: number; revokedAt: number | null; sessionCount: number }
export type BotShareStatus = {
  enabled: boolean; running: boolean; connected: boolean; paired: boolean; botId: string
  address: string | null; bind: string | null; port: number | null; error: string | null
  bots: Array<{ id: string; name: string; agent: string; paused: boolean }>; visitors: BotSharePublicVisitor[]
}

export type GlobalSettingsResult = {
  globalSettings: GlobalSettings
  globalSettingsRevision: number
  memorySummary?: MemorySummary
  mcpHubSummary?: McpHubSummary
}

export type StateBroadcastPayload = {
  revision: number
  guardRevision: number
  scanning: boolean
  memorySummary?: MemorySummary
  mcpHubSummary?: McpHubSummary
  globalSettings: GlobalSettings
  globalSettingsRevision: number
}

export type UiBroadcastEvent =
  | { type: 'ui'; event: 'fit' | 'refresh' }
  | { type: 'ui'; event: 'visibility'; visible: boolean }
  | { type: 'ui'; event: 'settings-toggle'; open: boolean }

export const DEFAULT_GLOBAL_SETTINGS: GlobalSettings = {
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
  boardEdgeAutoOpen: true,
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

function clampGlobalInt(value: unknown, fallback: number, min: number, max: number): number {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : Math.round(fallback)
  return Math.min(max, Math.max(min, num))
}

export function normalizeBoardShortcut(value: unknown, fallback = 'Alt+B'): string {
  if (typeof value !== 'string') return fallback
  const raw = value.trim()
  if (!raw) return value === '' ? '' : fallback
  const parts = raw.split('+').map(part => part.trim())
  if (parts.length < 2 || parts.some(part => !part)) return fallback
  const modifiers = new Set<string>()
  let key = ''
  for (const part of parts) {
    const normalized = part.toLowerCase()
    if (normalized === 'ctrl' || normalized === 'alt' || normalized === 'shift') {
      if (modifiers.has(normalized)) return fallback
      modifiers.add(normalized)
      continue
    }
    if (key || part !== parts.at(-1)) return fallback
    const upper = part.toUpperCase()
    if (/^[A-Z0-9]$/.test(upper) || /^F(?:[1-9]|1[0-2])$/.test(upper)) key = upper
    else if (/^[\x60\-=\[\]\\;',./]$/.test(part)) key = part
    else return fallback
  }
  if (!key || !modifiers.size) return fallback
  return [...['ctrl', 'alt', 'shift'].filter(modifier => modifiers.has(modifier)).map(modifier => modifier.charAt(0).toUpperCase() + modifier.slice(1)), key].join('+')
}

export function normalizeGlobalSettings(
  raw: unknown,
  fallback: Partial<GlobalSettings> = DEFAULT_GLOBAL_SETTINGS
): GlobalSettings {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const fb = fallback && typeof fallback === 'object' ? fallback : {}
  const baseInt = (key: keyof GlobalSettings): number => {
    const value = fb[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : (DEFAULT_GLOBAL_SETTINGS[key] as number)
  }
  const baseBool = (key: keyof GlobalSettings): boolean =>
    typeof fb[key] === 'boolean' ? (fb[key] as boolean) : (DEFAULT_GLOBAL_SETTINGS[key] as boolean)
  const pickBool = (key: keyof GlobalSettings): boolean =>
    typeof source[key] === 'boolean' ? (source[key] as boolean) : baseBool(key)
  const pick = <K extends keyof GlobalSettings>(key: K, options: GlobalSettings[K][]) =>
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
    boardEdgeAutoOpen: pickBool('boardEdgeAutoOpen'),
    boardShortcut: normalizeBoardShortcut(source.boardShortcut, typeof fb.boardShortcut === 'string' ? fb.boardShortcut : 'Alt+B'),
    agyAutoRetryOnZeroSecFail: pickBool('agyAutoRetryOnZeroSecFail'),
    memoryAutoT0Enabled: pickBool('memoryAutoT0Enabled'),
    memoryAutoT1Enabled: pickBool('memoryAutoT1Enabled'),
    memoryAutoT1ThresholdPct: clampGlobalInt(source.memoryAutoT1ThresholdPct, baseInt('memoryAutoT1ThresholdPct'), 70, 96),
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

export type MemoryShieldKind = 'active_work' | 'scheduled_wakeup' | 'active_port_or_cpu' | 'unsaved_assets' | 'core_focus_or_pinned'
export type MemoryShieldBadge = { kind: MemoryShieldKind; label: string; detail: string }
export type MemoryTier = 'T0' | 'T1' | 'T2' | 'PROTECTED'
export type MemoryEntityKind = 'chat' | 'terminal' | 'browser_tab' | 'worker' | 'worktree_holdout' | 'look_around'
export type MemoryCandidateItem = {
  id: string
  kind: MemoryEntityKind
  tier: MemoryTier
  title: string
  subtitle: string
  worktreeId: string | null
  worktreePath: string | null
  agent: AgentKind | null
  memoryBytes: number
  cpuPct: number
  pinned: boolean
  shields: MemoryShieldBadge[]
  canReclaim: boolean
  canHibernatePid: boolean
  attributionAmbiguous: boolean
  canOpenWindow: boolean
  openLabel: string
  actionLabel: string
  reason: string
  updatedAt: number | null
}
export type MemoryReclaimHistoryEntry = {
  id: string
  at: number
  trigger: 'manual_one' | 'manual_smart' | 'auto_t0' | 'auto_t1_pressure'
  targetId: string
  title: string
  tier: 'T0' | 'T1'
  freedBytes: number
  ok: boolean
  detail: string
}
export type MemorySummary = {
  hostTotalBytes: number
  hostUsedBytes: number
  hostUsagePct: number
  orcaTotalBytes: number
  orcaAppBytes: number
  orcaAppMainBytes: number
  orcaAppRendererBytes: number
  orcaAppOtherBytes: number
  orcaTerminalBytes: number
  orcaAgentBytes: number
  reclaimableBytes: number
  t0Count: number
  t0Bytes: number
  t1Count: number
  t1Bytes: number
  t2Count: number
  shieldedCount: number
  totalFreedBytes: number
  lastScanAt: number | null
  scanning: boolean
  autoT1ThresholdPct: number
  pressureActive: boolean
}
export type MemoryGovernanceState = {
  summary: MemorySummary
  items: MemoryCandidateItem[]
  history: MemoryReclaimHistoryEntry[]
  pinnedIds: string[]
  revision: number
}
export type MemoryReclaimResult = {
  ok: boolean
  reclaimedCount: number
  freedBytes: number
  skippedCount: number
  entries: MemoryReclaimHistoryEntry[]
  state: MemoryGovernanceState
}
export type MemoryOpenHoldoutResult = {
  ok: boolean
  opened: boolean
  detail: string
}
export type MemoryGovernanceStorage = {
  pinnedIds: string[]
  totalFreedBytes: number
  history: MemoryReclaimHistoryEntry[]
  t1CooldownBySession: Record<string, number>
}

export function normalizeMemoryGovernanceStorage(raw: unknown): MemoryGovernanceStorage {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const pinnedIds = Array.isArray(source.pinnedIds)
    ? [...new Set(source.pinnedIds.filter((value): value is string => typeof value === 'string' && value.trim().length > 0))]
    : []
  const history = Array.isArray(source.history) ? source.history.flatMap(value => {
    const item = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    if (typeof item.id !== 'string' || typeof item.targetId !== 'string' || typeof item.title !== 'string') return []
    if (item.tier !== 'T0' && item.tier !== 'T1') return []
    if (item.trigger !== 'manual_one' && item.trigger !== 'manual_smart' && item.trigger !== 'auto_t0' && item.trigger !== 'auto_t1_pressure') return []
    return [{
      id: item.id,
      at: typeof item.at === 'number' && Number.isFinite(item.at) ? item.at : 0,
      trigger: item.trigger,
      targetId: item.targetId,
      title: item.title,
      tier: item.tier,
      freedBytes: typeof item.freedBytes === 'number' && Number.isFinite(item.freedBytes) ? Math.max(0, item.freedBytes) : 0,
      ok: item.ok === true,
      detail: typeof item.detail === 'string' ? item.detail : ''
    } as MemoryReclaimHistoryEntry]
  }).slice(-40) : []
  const rawCooldowns = source.t1CooldownBySession && typeof source.t1CooldownBySession === 'object' && !Array.isArray(source.t1CooldownBySession)
    ? source.t1CooldownBySession as Record<string, unknown>
    : {}
  const t1CooldownBySession: Record<string, number> = {}
  for (const [key, value] of Object.entries(rawCooldowns)) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) t1CooldownBySession[key] = value
  }
  return {
    pinnedIds,
    totalFreedBytes: typeof source.totalFreedBytes === 'number' && Number.isFinite(source.totalFreedBytes) ? Math.max(0, source.totalFreedBytes) : 0,
    history,
    t1CooldownBySession
  }
}

export type McpClientKind = 'claude' | 'codex' | 'agy'
export type McpPoolClassification = 'poolable' | 'exempt'
export type McpServerRuntimeState =
  | 'shared_running'
  | 'shared_hibernated'
  | 'native_stdio'
  | 'exempt_isolated'
  | 'crashed_backoff'

export type McpConfigSourceRef = {
  client: McpClientKind
  configPath: string
  scope: 'global' | 'account' | 'plugin' | 'project'
  currentlyPatched: boolean
}

export type McpManagedServerItem = {
  id: string
  displayName: string
  classification: McpPoolClassification
  exemptReason: string | null
  enabled: boolean
  runtimeState: McpServerRuntimeState
  clients: McpClientKind[]
  sources: McpConfigSourceRef[]
  commandPreview: string
  sharedEndpointPreview: string | null
  rawProcessCount: number
  rawMemoryBytes: number
  sharedProcessCount: number
  sharedMemoryBytes: number
  savedMemoryBytes: number
  inFlightRequests: number
  totalRoutedRequests: number
  lastRpcAt: number | null
  sharedPid: number | null
}

export type McpHubSummary = {
  enabled: boolean
  autoTakeover: boolean
  daemonOnline: boolean
  port: number
  managedCount: number
  poolableCount: number
  exemptCount: number
  activeChildCount: number
  hibernatedChildCount: number
  savedMemoryBytes: number
  ledgerBackedUpCount: number
  sentinelHealthy: boolean
}

export type McpHubState = {
  summary: McpHubSummary
  daemonPid: number | null
  orcaPid: number | null
  watchedConfigCount: number
  ledgerState: 'native' | 'applying' | 'applied' | 'rolling_back'
  lastScanAt: number | null
  lastEventNote: string | null
  servers: McpManagedServerItem[]
}

export type McpHubActionResult = {
  ok: boolean
  message: string
  state: McpHubState
}

export type McpHubStorage = {
  serverOverrides: Record<string, boolean>
  updatedAt: number
}

export function normalizeMcpHubStorage(raw: unknown): McpHubStorage {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
  const rawOverrides = source.serverOverrides && typeof source.serverOverrides === 'object' && !Array.isArray(source.serverOverrides)
    ? source.serverOverrides as Record<string, unknown>
    : {}
  const serverOverrides: Record<string, boolean> = {}
  for (const [key, value] of Object.entries(rawOverrides)) {
    const cleanKey = key.trim()
    if (cleanKey && typeof value === 'boolean') serverOverrides[cleanKey] = value
  }
  const updatedAt = typeof source.updatedAt === 'number' && Number.isFinite(source.updatedAt) && source.updatedAt >= 0
    ? source.updatedAt
    : 0
  return { serverOverrides, updatedAt }
}

export type DispatchConfig = {
  guardConfigRevision?: number
  compactRulesByAgent?: CompactRulesByAgent
  enablePromptInjection: boolean
  injectionScope: InjectionScope
  autoCompactEnabled: boolean
  syncCodexAutoCompactLimit: boolean
  guardShowWaiting?: boolean
  maxContextTokens: number
  maxTurnsInterval: number
  compactCommand: string
  extraOrchestrationNotes: string
  agentRoutesIngestMode: AgentRoutesIngestMode
  routingRules: RoutingRule[]
  stageFenceConfig: StageFenceConfig
  prompts: PromptsConfig
  botInjection: BotInjection
  harnessInjection: PromptBox
}

export const configDefaults: DispatchConfig = {
  enablePromptInjection: true,
  injectionScope: DEFAULT_INJECTION_SCOPE,
  autoCompactEnabled: true,
  syncCodexAutoCompactLimit: true,
  guardShowWaiting: false,
  maxContextTokens: 150_000,
  maxTurnsInterval: 40,
  compactCommand: '/compact',
  extraOrchestrationNotes: '大体积日志、抓包与 JSON 输出（≥32KB）优先过滤摘要后再回传主上下文，避免重复全量读取大文件。',
  agentRoutesIngestMode: 'auto',
  routingRules: defaultRoutingRules,
  stageFenceConfig: defaultStageFenceConfig,
  prompts: defaultPrompts,
  ...normalizeInjections(undefined, undefined, defaultPrompts)
}

export const limits = {
  maxTurnsInterval: { min: 5, max: 500 },
  maxContextTokens: { min: 20_000, max: 1_000_000 },
  compactCommandMax: 120,
  extraNotesMax: 4000,
  promptBoxMax: PROMPT_BOX_MAX,
  maxRules: 32,
  minTurnsContextFloor: 50_000,
  cooldownTurns: 8,
  cooldownMs: 180_000
} as const

export function stripModelRouteGroupPrefix(modelId: string): string {
  let id = modelId.trim()
  if (id.startsWith('[')) {
    try {
      const tuple: unknown = JSON.parse(id)
      if (Array.isArray(tuple) && tuple.length === 2 && tuple.every(part => typeof part === 'string')) {
        id = tuple[1].trim()
      }
    } catch { /* ordinary model ids may contain brackets */ }
  }
  return id.slice(id.lastIndexOf('/') + 1)
}

export function canonicalModelStem(modelId: string): string {
  const suffix = /(?:\[(?:1m|200k)\]|:(?:max|fast|high|free|latest)|-(?:fp8|bf16|int8|int4)(?:-fast)?|-(?:fast|preview)|-\d{4}(?:\d{2,4})?)$/i
  let stem = stripModelRouteGroupPrefix(modelId).toLowerCase()
  while (suffix.test(stem)) stem = stem.replace(suffix, '')
  return stem
}

const optionalModelModifiers = /(?::max|\[1m\])/g

function matchModel(rawModel: string, models: KernelModel[]): KernelModel | undefined {
  if (!rawModel) return undefined
  const exact = models.find(model => model.id.toLowerCase() === rawModel.toLowerCase())
  if (exact) return exact

  const bare = stripModelRouteGroupPrefix(rawModel).toLowerCase()
  const sameBare = models.filter(model => stripModelRouteGroupPrefix(model.id).toLowerCase() === bare)
  if (sameBare.length) return sameBare.find(model => model.isDefault) ?? sameBare[0]

  const stem = canonicalModelStem(rawModel)
  if (!stem) return undefined
  const sameStem = models.filter(model => canonicalModelStem(model.id) === stem)
  const variants = sameStem.map(model => ({ model, bare: stripModelRouteGroupPrefix(model.id).toLowerCase() }))
  const base = (id: string) => id.replace(optionalModelModifiers, '')
  if (new Set(variants.map(variant => base(variant.bare))).size !== 1) return undefined
  const modifiers = (id: string) => (id.match(optionalModelModifiers) ?? []).sort().join('')
  const requestedModifiers = modifiers(bare)
  const preferred = variants.filter(variant => modifiers(variant.bare) === requestedModifiers)
  const candidates = preferred.length ? preferred : variants
  return candidates.find(variant => variant.model.isDefault)?.model ?? candidates[0]?.model
}

export function matchImportedRouteTarget(rawTarget: Partial<RouteTarget>, catalog: KernelCatalog): RouteTarget {
  const rawAgent = rawTarget.agent?.trim() || rawTarget.unmatchedAgent?.trim() || ''
  const rawModel = rawTarget.model?.trim() || rawTarget.unmatchedModel?.trim() || ''
  const id = rawAgent.toLowerCase()
  const alias = id === 'claude-code' ? 'claude' : id === 'agy' ? 'antigravity' : id
  const agent = catalog.agents.find(item => item.id.toLowerCase() === id) ??
    catalog.agents.find(item => item.id.toLowerCase() === alias)
  if (!id || !agent) {
    return { agent: '', model: '', effort: '', unmatchedAgent: rawAgent || '(未指定)', unmatchedModel: rawModel }
  }
  const model = matchModel(rawModel, agent.models)
  if (!model) return { agent: agent.id, model: '', effort: '', unmatchedModel: rawModel || '(空)' }

  const effort = rawTarget.effort?.trim() ?? ''
  return {
    agent: agent.id,
    model: model.id,
    effort: model.efforts.some(item => item.value === effort) ? effort : (model.defaultEffort || '')
  }
}

export type SessionRow = {
  ruleAgent?: CompactAgent | null
  effectiveRule?: CompactRule | null
  effectiveGuardEnabled?: boolean
  waterlineTone?: 'danger' | 'warning' | 'success'
  guardConfigRevision?: number
  key: string
  sessionId: string
  orcaSessionId: string | null
  hostId?: string | null
  workspaceId?: string | null
  workspacePath?: string | null
  targetable?: boolean
  targetReason?: string | null
  botName?: string | null
  botChatClosed?: boolean
  chatTabId?: string | null
  terminalId: string | null
  liveKind: 'terminal' | 'chat' | null
  liveState: 'working' | 'blocked' | 'waiting' | 'done' | 'offline' | null
  isActivelyRunning: boolean
  running: boolean
  title: string
  agent: string
  workspace: string
  model: string | null
  turns: number
  toolSteps: number
  estimatedTurns: boolean
  currentContext: number | null
  peakContext: number | null
  totalInputTokens: number
  totalTokens: number
  cachedInputTokens?: number
  freshInputTokens?: number
  totalOutputTokens?: number
  hasTokenBreakdown?: boolean
  effectiveTps?: number | null
  tpsHopCount?: number
  lastHopTps?: number | null
  lastHopAt?: number | null
  hopP50Tps?: number | null
  hopP90Tps?: number | null
  netLlmDurationMs?: number
  tpsOutputTokens?: number
  strippedToolDurationMs?: number
  tpsPrecision?: 'measured' | 'estimated'
  activeHopStartedAt?: number | null
  activeHopIndex?: number | null
  refetchMultiplier: number
  toolOutputBytes: number
  depthTier: DepthTier
  taskCategory: TaskCategory
  dominantOccupancy: OccupancyCategory
  occupancyBreakdown: OccupancyItem[]
  topConsumers: TopConsumer[]
  needsCompact: boolean
  compactReason: string | null
  hardCapReached?: boolean
  effectiveMaxContext?: number
  effectiveHardCap?: number
  windowTokens?: number
  highWatermarkReusePending?: boolean
  compactCapability: 'auto_supported' | 'engine_native_auto' | 'manual_slash_only'
  compactStatus: 'waterline_ok' | 'pending_turn_end' | 'dispatched' | 'manual_required' | 'waiting_idle' |
    'awaiting_progress' | 'suppressed_no_progress' | 'suppressed_terminal'
  compactStatusDetail?: string
  idleMs?: number
  idleRequiredMs?: number
  idleGateEnabled?: boolean
  idleBlockedReason?: 'waiting_idle' | 'pending_tool' | 'working' | null
  lastAgentReplyAt?: number
  waterlineRatio: number
  updatedAt: number
}

export type Summary = {
  sessionCount: number
  onlineCount: number
  overThresholdCount: number
  megaSnowballCount: number
  burstHeavyCount: number
  totalTokens: number
  totalInputTokens?: number
  cachedInputTokens?: number
  freshInputTokens?: number
  totalOutputTokens?: number
  globalOccupancy: OccupancyItem[]
  depthCounts: Record<DepthTier, number>
}

export type SessionSortBy = 'recent' | 'total_tokens' | 'current_context' | 'effective_tps'

export type LedgerQuery = {
  search?: string
  depthTier?: DepthTier | ''
  taskCategory?: TaskCategory | ''
  dominantOccupancy?: OccupancyCategory | ''
  sortBy?: SessionSortBy
  page?: number
  pageSize?: number
}

export type LedgerPage = {
  globalSettings: GlobalSettings
  globalSettingsRevision: number
  summary: Summary
  activeNeedsCompactCount: number
  botSync?: BotSyncStatus
  sessions: SessionRow[]
  totalMatches: number
  page: number
  pageSize: number
  scanning: boolean
  memorySummary?: MemorySummary
  mcpHubSummary?: McpHubSummary
}

type CompactAssist = {
  action?: 'copy_and_paste'
  copyText?: string
}

export type CompactLogEntry = CompactAssist & {
  id: string
  timestamp: number
  sessionKey: string
  sessionTitle: string
  workspace: string
  agent: string
  trigger: 'auto' | 'manual'
  channel: 'terminal' | 'chat'
  reason?: 'normal' | 'hard_cap' | 'reuse_after_high_watermark'
  command: string
  turns: number
  contextTokens: number | null
  ok: boolean
  detail: string
}

export type CompactDailyStat = { day: string; autoOk: number; manualRemind: number }

export type GuardState = {
  guardConfigRevision: number
  compactRulesByAgent: CompactRulesByAgent
  config: Pick<DispatchConfig, 'autoCompactEnabled' | 'maxContextTokens' | 'maxTurnsInterval' | 'compactCommand' | 'guardShowWaiting' | 'syncCodexAutoCompactLimit' | 'compactRulesByAgent'>
  codexEngineSync: {
    requested?: boolean
    yielded?: boolean
    operation?: 'write' | 'clear' | 'none'
    enabled: boolean
    synced: boolean
    configuredLimit: number | null
    configPath: string
    error?: string
  }
  onlineSessions: SessionRow[]
  activeNeedsCompactCount: number
  hiddenIdleCount: number
  waitingCount: number
  compactDailyStat: CompactDailyStat
  compactLogs: CompactLogEntry[]
  externalConfigWarnings?: ExternalConfigWarning[]
  scanning: boolean
  globalSettings: GlobalSettings
  globalSettingsRevision: number
}

export type ExternalConfigWarning = {
  id: string
  scope: 'local' | 'remote'
  source: string
  value: string
  detail: string
}
export type RemoteKnownSession = {
  sessionId: string
  provider?: string
  title?: string
  workspaceId?: string
  updatedAt?: number
  status?: string
  turnState?: string
}

export type GuardRulesResult = {
  agent: CompactAgent
  rule: CompactRule
  compactRulesByAgent: CompactRulesByAgent
  guardConfigRevision: number
  mutationId?: string
  codexEngineSync: GuardState['codexEngineSync']
}

export type CompactActionResult = CompactAssist & {
  ok: boolean
  entry?: CompactLogEntry
  detail: string
  hint?: string
}

export type OpenSessionResult = { ok: boolean; mode?: 'focused_chat' | 'focused_terminal' | 'opened_workspace'; reason?: string; hint: string }

export type BoardScopeMode = 'active' | 'all'
export type BoardQuery = { scope?: BoardScopeMode; idleLimit?: number; expandedLimits?: Record<string, number> }
export type BoardCardMode = 'lod' | 'telemetry' | 'compact'
export type BoardDockMode = 'horizontal' | 'vertical'
export type BoardDirection = 'lr' | 'tb'

export type BoardOceanSettings = Pick<GlobalSettings, 'boardOceanEnabled' | 'boardOceanLayout' | 'boardOceanTempo' | 'boardOceanTone' | 'boardOceanFps' | 'lowPowerRender'>
export type BoardPresentationState = Pick<BoardWindowState, 'visible' | 'dockMode' | 'pinned'>
type BoardPresentation = {
  epoch: string
  windowState: BoardWindowState
  globalSettings: GlobalSettings
  boardPresentation: BoardPresentationState
  oceanSettings: BoardOceanSettings
  revision: number
}
export type BoardViewport = { scale: number; panX: number; panY: number }
export type BoardWindowState = {
  boardViewport?: BoardViewport
  maximized?: boolean
  iconic?: boolean
  focused?: boolean
  visible: boolean
  drawerState: 'expanded' | 'tucked' | 'closed'
  pinned: boolean
  handleArmed: boolean
  width?: number
  height?: number
  dockMode?: BoardDockMode
  directionByMode?: { horizontal: BoardDirection; vertical: BoardDirection }
  bounds?: { x: number; y: number; width: number; height: number } | null
}

export type BoardCounts = {
  runningCount: number
  waitingCount: number
  idleCount: number
  foldedIdleCount: number
  totalActiveTps: number
}

export type BoardHubNode = BoardCounts & {
  id: 'hub:orca'
  title: 'Orca 运行中枢'
  botCount: number
  standaloneWorktreeCount: number
  managedWorktreeCount: number
  loadRatio: number
  hasRedlineAlert?: boolean
}

export type BoardBotNode = BoardCounts & {
  id: string
  hostId?: string | null
  botName: string
  managedWorktreeCount: number
  homeWorktreeId: string | null
  botFolder: string | null
  avatarUrl?: string | null
  mascotId?: string
  avatarColor?: string
  avatarOutfit?: string
  avatarRevision?: string | number
  hasRedlineAlert: boolean
  hiddenIdleCount?: number
}

export type BoardWorktreeNode = BoardCounts & {
  id: string
  rootId: string
  parentBotId: string | null
  isStandalone: boolean
  botName: string | null
  parentWorktreeId: string | null
  worktreeId: string | null
  hostId?: string | null
  workspacePath: string | null
  repoName: string
  branchLabel: string
  isMainWorktree: boolean
  hiddenIdleCount: number
  isActive: boolean
  hasRedlineAlert: boolean
}

export type BoardSessionNode = {
  key: string
  sessionId: string
  orcaSessionId: string | null
  hostId?: string | null
  workspaceId?: string | null
  targetable?: boolean
  targetReason?: string | null
  terminalId: string | null
  chatTabId: string | null
  dispatchId: string | null
  rootId: string
  worktreeNodeId: string
  agent: AgentKind
  model: string | null
  title: string
  workspace: string
  botName: string | null
  liveKind: SessionRow['liveKind']
  boardStatus: 'running' | 'waiting_idle' | 'idle'
  gearLabel: 'D · RUN' | 'B · BLOCK' | 'N · WAIT' | 'P · IDLE'
  liveState: SessionRow['liveState']
  activeHopStartedAt: number | null
  idleMs: number
  idleRequiredMs: number
  updatedAt: number
  primaryTps: number | null
  effectiveTps: number | null
  lastHopTps: number | null
  tpsPrecision: NonNullable<SessionRow['tpsPrecision']>
  activeHopIndex: number | null
  tpsHopCount: number
  tpsZone: 'red' | 'amber' | 'green' | 'blue' | 'rainbow' | 'idle'
  currentContext: number | null
  peakContext: number | null
  maxContextTokens: number
  contextPct: number | null
  peakContextPct: number | null
  redlinePct: number
  waterlineTone: NonNullable<SessionRow['waterlineTone']>
  needsCompact: boolean
  turns: number
  maxTurns: number
  toolSteps: number
  totalTokens: number
  cachedInputTokens: number
  freshInputTokens: number
  totalOutputTokens: number
  hasTokenBreakdown: boolean
  refetchMultiplier: number
}

export type BoardTopologySnapshot = {
  tpsGaugeMax?: number
  refetchHotMultiplier?: number
  generatedAt: number
  windowState: BoardWindowState
  orcaHub: BoardHubNode
  bots: BoardBotNode[]
  standaloneWorktrees: BoardWorktreeNode[]
  managedWorktrees: BoardWorktreeNode[]
  sessions: BoardSessionNode[]
  counts: { running: number; waiting: number; idle: number; foldedIdle: number; totalActiveTps: number }
}

export type BoardOpenNodeRequest =
  | { kind: 'bot'; id: string }
  | { kind: 'session'; key: string }
  | { kind: 'worktree'; id: string }
export type BoardOpenNodeResult = OpenSessionResult & { windowState: BoardWindowState }

export type OmczRoutesExportPayload = {
  format: 'omcz-routes.v1'
  rules: RoutingRule[]
  injectionScope?: InjectionScope
  stageFenceConfig?: StageFenceConfig
  prompts?: PromptsConfig
}

export type RoutesImportResult = {
  rules: RoutingRule[]
  matchedTargets: number
  unmatchedTargets: number
  injectionScope?: InjectionScope
  stageFenceConfig?: StageFenceConfig
  prompts?: PromptsConfig
  saved: boolean
}

export type AnalysisPromptResult = {
  digestPath: string
  routesTargetPath: string
  prompt: string
  sessionCount: number
}

export type AgentRoutesFileResult = Partial<Omit<RoutesImportResult, 'saved'>> & {
  found: boolean
  mtimeMs: number
  saved: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'board.getState': { input: BoardQuery | undefined; output: BoardTopologySnapshot & BoardPresentation }
    'board.saveViewport': { input: BoardViewport; output: void }
    'board.openWindow': { output: BoardWindowState }
    'board.tuckWindow': { output: BoardWindowState }
    'board.closeWindow': { output: BoardWindowState }
    'board.setPinned': { input: { pinned: boolean }; output: BoardWindowState }
    'board.setDockMode': { input: { mode: BoardDockMode }; output: BoardWindowState }
    'board.setDirection': { input: { direction: BoardDirection }; output: BoardWindowState }
    'board.openNode': { input: BoardOpenNodeRequest; output: BoardOpenNodeResult }
    'guard.rules.patch': { input: { agent: CompactAgent; patch: Partial<CompactRule>; expectedRevision?: number; mutationId?: string }; output: GuardRulesResult }
    'guard.rules.reset': { input: { agent: CompactAgent; expectedRevision?: number; mutationId?: string }; output: GuardRulesResult }
    'guard.preferences.patch': { input: { guardShowWaiting?: boolean }; output: { guardShowWaiting: boolean } }
    'guard.setEnabled': { input: { enabled: boolean }; output: { autoCompactEnabled: boolean } }
    'dispatch.get': { input: LedgerQuery | undefined; output: LedgerPage }
    'dispatch.refresh': { output: { scanning: boolean } }
    'dispatch.config.get': { output: DispatchConfig }
    'dispatch.config.save': {
      input: { config: Omit<DispatchConfig, 'prompts' | 'injectionScope' | 'botInjection' | 'harnessInjection'> & Partial<Pick<DispatchConfig, 'prompts' | 'injectionScope' | 'botInjection' | 'harnessInjection'>> }
      output: DispatchConfig
    }
    'dispatch.injections.patch': { input: { botInjection?: Partial<BotInjection>; harnessInjection?: Partial<PromptBox> }; output: DispatchConfig }
    'dispatch.botSync.get': { output: BotSyncStatus }
    'dispatch.openSession': { input: { key: string; mode?: DeepLinkHistoryMode }; output: OpenSessionResult }
    'routes.export': { output: OmczRoutesExportPayload }
    'routes.import': { input: { json: unknown; persist?: boolean }; output: RoutesImportResult }
    'analysis.preparePrompt': { output: AnalysisPromptResult }
    'analysis.loadRoutesFile': { input: { apply?: boolean } | undefined; output: AgentRoutesFileResult }
    'kernel.getModels': { output: KernelCatalog }
    'kernel.refreshModels': { output: KernelCatalog }
    'guard.getState': { output: GuardState }
    'settings.get': { output: GlobalSettingsResult }
    'settings.patch': { input: { patch: Partial<GlobalSettings> }; output: GlobalSettingsResult }
    'settings.reset': { output: GlobalSettingsResult }
    'session.sendCompact': { input: { key: string }; output: CompactActionResult }
    'memory.getState': { input: Record<string, never> | undefined; output: MemoryGovernanceState }
    'memory.refresh': { input: { force?: boolean } | undefined; output: MemoryGovernanceState }
    'memory.reclaimOne': { input: { id: string }; output: MemoryReclaimResult }
    'memory.reclaimSmart': { input: { includeT1?: boolean } | undefined; output: MemoryReclaimResult }
    'memory.setPin': { input: { id: string; pinned: boolean }; output: MemoryGovernanceState }
    'memory.openHoldout': { input: { id: string; mode: 'workspace' | 'diff' }; output: MemoryOpenHoldoutResult }
    'memory.openItem': { input: { id: string; mode?: 'default' | 'diff' }; output: MemoryOpenHoldoutResult }
    'mcpHub.getState': { input: Record<string, never> | undefined; output: McpHubState }
    'mcpHub.rescan': { input: { applyTakeover?: boolean } | undefined; output: McpHubState }
    'mcpHub.setServerEnabled': { input: { id: string; enabled: boolean }; output: McpHubActionResult }
    'mcpHub.hibernateServer': { input: { id: string }; output: McpHubActionResult }
    'mcpHub.restoreNative': { input: Record<string, never> | undefined; output: McpHubActionResult }
    'mcpHub.applyTakeover': { input: Record<string, never> | undefined; output: McpHubActionResult }
    'botShare.status': { output: BotShareStatus }
    'botShare.pairStart': { output: BotShareStatus }
    'botShare.revokeDevice': { output: BotShareStatus }
    'botShare.visitor.create': { input: { label?: string }; output: { visitor: BotSharePublicVisitor; token: string; url: string } }
    'botShare.visitor.revoke': { input: { id: string }; output: boolean }
    'botShare.visitor.list': { output: BotSharePublicVisitor[] }
  }
  interface PluginPanelEvents {
    'board.presentation': BoardPresentation
    'board.changed': { revision: number; windowState: BoardWindowState }
    'board.fit': { windowState: BoardWindowState }
    'dispatch.changed': { revision: number }
    'dispatch.config.changed': DispatchConfig
    'dispatch.botSync.changed': BotSyncStatus
    'dispatch.refresh.requested': { scanning: boolean }
    'dispatch.routes.updated': RoutesImportResult
    'dispatch.agentRoutes.detected': AgentRoutesFileResult
    'kernel.models.changed': KernelCatalog
    'guard.changed': { revision: number }
    'state': StateBroadcastPayload
    'ui': UiBroadcastEvent
    'settings.changed': GlobalSettingsResult
    'memory.changed': MemoryGovernanceState
    'mcpHub.changed': McpHubState
    'botShare.changed': BotShareStatus
  }
}
