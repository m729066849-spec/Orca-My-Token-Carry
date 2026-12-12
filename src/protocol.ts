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
  file_read: { icon: '📄', label: '代码与文件读取', short: '文件读取', color: '#3b82f6' },
  search_grep: { icon: '🔎', label: '搜索与目录扫描', short: '搜索扫描', color: '#06b6d4' },
  shell_logs: { icon: '💻', label: '终端命令与运行日志', short: '终端日志', color: '#f59e0b' },
  large_payload: { icon: '🌐', label: '抓包/JSON/网页大载荷', short: '大载荷', color: '#f43f5e' },
  code_edit: { icon: '✏️', label: '代码修改与补丁', short: '代码修改', color: '#10b981' },
  reasoning_reply: { icon: '🧠', label: '模型思考与回复正文', short: '思考回复', color: '#8b5cf6' },
  prompt_system: { icon: '⚙️', label: '系统基座与用户输入', short: '系统输入', color: '#64748b' }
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
  code_research: { icon: '🔍', label: '代码检索与架构调研' },
  bug_log_diag: { icon: '🐛', label: '线上排障与日志诊断' },
  frontend_ui: { icon: '🎨', label: '前端界面与交互开发' },
  backend_api: { icon: '⚙️', label: '后端接口与核心业务' },
  database_sql: { icon: '🗄️', label: '数据库与迁移脚本' },
  protocol_crawl: { icon: '🕸️', label: '协议对接与逆向采集' },
  devops_deploy: { icon: '🚀', label: '部署运维与容器发版' },
  testing_bench: { icon: '🧪', label: '测试验证与压测基准' },
  plugin_infra: { icon: '🔌', label: '插件工具与工程基建' },
  planning_coord: { icon: '🧭', label: '需求拆解与编排调度' }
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
  source: 'live' | 'cache' | 'fallback'
  error?: string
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

export type DispatchConfig = {
  enablePromptInjection: boolean
  autoCompactEnabled: boolean
  maxContextTokens: number
  maxTurnsInterval: number
  compactCommand: string
  extraOrchestrationNotes: string
  deepLinkHistoryMode: DeepLinkHistoryMode
  agentRoutesIngestMode: AgentRoutesIngestMode
  routingRules: RoutingRule[]
}

export const defaultRoutingRules: RoutingRule[] = [
  {
    id: 'code-research',
    icon: '🔍',
    taskName: '检索调研',
    taskDesc: '代码检索、架构探路与文件定位',
    primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' },
    fallbacks: [{ agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' }],
    enabled: true
  },
  {
    id: 'log-diag',
    icon: '🐛',
    taskName: '日志排障',
    taskDesc: '线上排障、日志分析与根因定位',
    primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' },
    fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }],
    enabled: true
  },
  {
    id: 'script-chores',
    icon: '🛠️',
    taskName: '脚本杂活',
    taskDesc: '轻脚本处理、格式转换与批处理杂活',
    primary: { agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' },
    fallbacks: [{ agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }],
    enabled: true
  },
  {
    id: 'frontend-ui',
    icon: '🎨',
    taskName: '前端交互',
    taskDesc: '前端界面、视觉精修与交互组件开发',
    primary: { agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' },
    fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'backend-api',
    icon: '⚙️',
    taskName: '后端业务',
    taskDesc: '后端接口、核心业务与并发状态机',
    primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'protocol-db',
    icon: '🗄️',
    taskName: '协议与数据库',
    taskDesc: '协议对接、采集逆向与数据库迁移',
    primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'deep-arch',
    icon: '🧠',
    taskName: '疑难架构攻坚',
    taskDesc: '高难度缺陷攻坚与核心架构演进',
    primary: { agent: 'codex', model: 'gpt-6.3-astra', effort: 'xhigh' },
    fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'multimodal-review',
    icon: '👁️',
    taskName: '多模态与全局审校',
    taskDesc: '视觉审校、多模态核查与全局把关',
    primary: { agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high' },
    fallbacks: [{ agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }],
    enabled: true
  }
]

export const configDefaults: DispatchConfig = {
  enablePromptInjection: true,
  autoCompactEnabled: true,
  maxContextTokens: 150_000,
  maxTurnsInterval: 40,
  compactCommand: '/compact',
  extraOrchestrationNotes: '大体积日志、抓包与 JSON 输出（≥32KB）优先过滤摘要后再回传主上下文，避免重复全量读取大文件。',
  deepLinkHistoryMode: 'resume',
  agentRoutesIngestMode: 'auto',
  routingRules: defaultRoutingRules
}

export const limits = {
  maxTurnsInterval: { min: 5, max: 500 },
  maxContextTokens: { min: 20_000, max: 1_000_000 },
  compactCommandMax: 120,
  extraNotesMax: 4000,
  maxRules: 32,
  minTurnsContextFloor: 50_000,
  cooldownTurns: 8,
  cooldownMs: 180_000
} as const

export const RULE_MARKER = '【Orca 编排模型路由矩阵】'

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function textField(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().replace(/[\r\n\t]+/g, ' ').slice(0, maxLength) : ''
}

function readRouteTarget(raw: Record<string, unknown>): RouteTarget {
  const target: RouteTarget = {
    agent: textField(raw.agent, 48),
    model: textField(raw.model, 512),
    effort: textField(raw.effort, 32)
  }
  if (typeof raw.unmatchedAgent === 'string') target.unmatchedAgent = textField(raw.unmatchedAgent, 48)
  if (typeof raw.unmatchedModel === 'string') target.unmatchedModel = textField(raw.unmatchedModel, 512)
  return target
}

export function migrateRoutingRule(raw: unknown): RoutingRule | null {
  const rule = record(raw)
  if (!rule || typeof rule.taskName !== 'string') return null
  const primary = record(rule.primary) ?? rule
  const fallbacks = Array.isArray(rule.fallbacks) ? rule.fallbacks.flatMap(rawTarget => {
    const target = record(rawTarget)
    return target ? [readRouteTarget(target)] : []
  }) : []
  return {
    id: textField(rule.id, 64),
    ...(typeof rule.icon === 'string' ? { icon: textField(rule.icon, 8) } : {}),
    taskName: textField(rule.taskName, 48),
    taskDesc: textField(rule.taskDesc ?? rule.description, 120),
    primary: readRouteTarget(primary),
    fallbacks,
    enabled: typeof rule.enabled === 'boolean' ? rule.enabled : true
  }
}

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

export function compileOrchestrationPrompt(config: DispatchConfig): string {
  const valid = (target: RouteTarget) => target.agent.trim() && target.model.trim()
  const active = config.routingRules.filter(rule => rule.enabled === true && rule.taskName.trim() && valid(rule.primary))
  const notes = config.extraOrchestrationNotes.trim()
  if (!active.length && !notes) return ''
  const lines = [RULE_MARKER]
  if (active.length) {
    lines.push('请严格按以下任务类型路由分派子 Worker，主路由不可用时按次级路由顺序尝试：')
    const args = ({ agent, model, effort }: RouteTarget) =>
      '--agent ' + agent.trim() + ' --model ' + model.trim() + (effort.trim() ? ' --effort ' + effort.trim() : '')
    for (const rule of active) {
      const desc = rule.taskDesc.trim() ? '（' + rule.taskDesc.trim() + '）' : ''
      const icon = rule.icon?.trim() ? rule.icon.trim() + ' ' : ''
      lines.push('- ' + icon + rule.taskName.trim() + desc)
      lines.push('  主路由: ' + args(rule.primary))
      rule.fallbacks.filter(valid).forEach((target, index) => {
        lines.push('  次级路由（备选' + (index + 1) + '）: ' + args(target))
      })
    }
  }
  if (notes) {
    lines.push('补充约定：')
    lines.push(notes)
  }
  return lines.join('\n')
}

export type SessionRow = {
  key: string
  sessionId: string
  orcaSessionId: string | null
  terminalId: string | null
  liveKind: 'terminal' | 'chat' | null
  liveState: 'working' | 'blocked' | 'waiting' | 'done' | null
  running: boolean
  title: string
  agent: string
  workspace: string
  model: string | null
  turns: number
  estimatedTurns: boolean
  currentContext: number | null
  peakContext: number | null
  totalInputTokens: number
  totalTokens: number
  refetchMultiplier: number
  toolOutputBytes: number
  depthTier: DepthTier
  taskCategory: TaskCategory
  dominantOccupancy: OccupancyCategory
  occupancyBreakdown: OccupancyItem[]
  topConsumers: TopConsumer[]
  needsCompact: boolean
  compactReason: string | null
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
  globalOccupancy: OccupancyItem[]
  depthCounts: Record<DepthTier, number>
}

export type LedgerQuery = {
  search?: string
  depthTier?: DepthTier | ''
  taskCategory?: TaskCategory | ''
  dominantOccupancy?: OccupancyCategory | ''
  page?: number
  pageSize?: number
}

export type LedgerPage = {
  summary: Summary
  sessions: SessionRow[]
  totalMatches: number
  page: number
  pageSize: number
  scanning: boolean
}

export type CompactLogEntry = {
  id: string
  timestamp: number
  sessionKey: string
  sessionTitle: string
  workspace: string
  agent: string
  trigger: 'auto' | 'manual'
  channel: 'terminal' | 'chat'
  command: string
  turns: number
  contextTokens: number | null
  ok: boolean
  detail: string
}

export type GuardState = {
  config: Pick<DispatchConfig, 'autoCompactEnabled' | 'maxContextTokens' | 'maxTurnsInterval' | 'compactCommand'>
  onlineSessions: SessionRow[]
  compactLogs: CompactLogEntry[]
  scanning: boolean
}

export type CompactActionResult = {
  ok: boolean
  entry: CompactLogEntry
}

export type OpenSessionResult = { ok: boolean; mode?: string; reason?: string; hint: string }

export type OmczRoutesExportPayload = { format: 'omcz-routes.v1'; rules: RoutingRule[] }

export type RoutesImportResult = {
  rules: RoutingRule[]
  matchedTargets: number
  unmatchedTargets: number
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
    'dispatch.get': { input: LedgerQuery | undefined; output: LedgerPage }
    'dispatch.refresh': { output: { scanning: boolean } }
    'dispatch.config.get': { output: DispatchConfig }
    'dispatch.config.save': { input: { config: DispatchConfig }; output: DispatchConfig }
    'dispatch.openSession': { input: { key: string; mode?: DeepLinkHistoryMode }; output: OpenSessionResult }
    'routes.export': { output: OmczRoutesExportPayload }
    'routes.import': { input: { json: unknown; persist?: boolean }; output: RoutesImportResult }
    'analysis.preparePrompt': { output: AnalysisPromptResult }
    'analysis.loadRoutesFile': { input: { apply?: boolean } | undefined; output: AgentRoutesFileResult }
    'kernel.getModels': { output: KernelCatalog }
    'kernel.refreshModels': { output: KernelCatalog }
    'guard.getState': { output: GuardState }
    'session.sendCompact': { input: { key: string }; output: CompactActionResult }
  }
  interface PluginPanelEvents {
    'dispatch.changed': { revision: number }
    'dispatch.config.changed': DispatchConfig
    'dispatch.routes.updated': RoutesImportResult
    'dispatch.agentRoutes.detected': AgentRoutesFileResult
    'kernel.models.changed': KernelCatalog
    'guard.changed': { revision: number }
  }
}
