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

export type RoutingRule = {
  id: string
  icon: string
  taskName: string
  description: string
  agent: string
  model: string
  effort: string
  enabled: boolean
}

export type DispatchConfig = {
  enablePromptInjection: boolean
  autoCompactEnabled: boolean
  maxContextTokens: number
  maxTurnsInterval: number
  compactCommand: string
  extraOrchestrationNotes: string
  routingRules: RoutingRule[]
}

export const defaultRoutingRules: RoutingRule[] = [
  {
    id: 'code-research',
    icon: '🔍',
    taskName: '检索调研',
    description: '代码检索、架构探路与文件定位',
    agent: 'claude',
    model: 'kk-gpt/deepseek-v4.1-flash-1017',
    effort: '',
    enabled: true
  },
  {
    id: 'log-diag',
    icon: '🐛',
    taskName: '日志排障',
    description: '线上排障、日志分析与根因定位',
    agent: 'claude',
    model: 'kk-gpt/deepseek-v4.1-flash-1017',
    effort: '',
    enabled: true
  },
  {
    id: 'script-chores',
    icon: '🛠️',
    taskName: '脚本杂活',
    description: '轻脚本处理、格式转换与批处理杂活',
    agent: 'codex',
    model: 'kk-gpt/hy4flash-free',
    effort: '',
    enabled: true
  },
  {
    id: 'frontend-ui',
    icon: '🎨',
    taskName: '前端交互',
    description: '前端界面、视觉精修与交互组件开发',
    agent: 'antigravity',
    model: 'gemini-4-neon',
    effort: 'high',
    enabled: true
  },
  {
    id: 'backend-api',
    icon: '⚙️',
    taskName: '后端业务',
    description: '后端接口、核心业务与并发状态机',
    agent: 'codex',
    model: 'gpt-6.2-sol',
    effort: 'high',
    enabled: true
  },
  {
    id: 'protocol-db',
    icon: '🗄️',
    taskName: '协议与数据库',
    description: '协议对接、采集逆向与数据库迁移',
    agent: 'codex',
    model: 'gpt-6.2-sol',
    effort: 'high',
    enabled: true
  },
  {
    id: 'deep-arch',
    icon: '🧠',
    taskName: '疑难架构攻坚',
    description: '高难度缺陷攻坚与核心架构演进',
    agent: 'codex',
    model: 'gpt-6.3-astra',
    effort: 'xhigh',
    enabled: true
  },
  {
    id: 'multimodal-review',
    icon: '👁️',
    taskName: '多模态与全局审校',
    description: '视觉审校、多模态核查与全局把关',
    agent: 'antigravity',
    model: 'gemini-4-carbon',
    effort: 'high',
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

export function compileOrchestrationPrompt(config: DispatchConfig): string {
  const active = config.routingRules.filter(rule => rule.enabled && rule.taskName.trim() && rule.agent.trim() && rule.model.trim())
  const notes = config.extraOrchestrationNotes.trim()
  if (!active.length && !notes) return ''
  const lines = [RULE_MARKER]
  if (active.length) {
    lines.push('请严格按以下任务类型路由分派子 Worker：')
    for (const rule of active) {
      const desc = rule.description.trim() ? `（${rule.description.trim()}）` : ''
      const effort = rule.effort.trim() ? ` --effort ${rule.effort.trim()}` : ''
      const icon = rule.icon.trim() ? `${rule.icon.trim()} ` : ''
      lines.push(`- ${icon}${rule.taskName.trim()}${desc} → --agent ${rule.agent.trim()} --model ${rule.model.trim()}${effort}`)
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

declare module 'orca' {
  interface PluginRequests {
    'dispatch.get': { input: LedgerQuery | undefined; output: LedgerPage }
    'dispatch.refresh': { output: { scanning: boolean } }
    'dispatch.config.get': { output: DispatchConfig }
    'dispatch.config.save': { input: { config: DispatchConfig }; output: DispatchConfig }
    'kernel.getModels': { output: KernelCatalog }
    'kernel.refreshModels': { output: KernelCatalog }
    'guard.getState': { output: GuardState }
    'session.sendCompact': { input: { key: string }; output: CompactActionResult }
  }
  interface PluginPanelEvents {
    'dispatch.changed': { revision: number }
    'dispatch.config.changed': DispatchConfig
    'kernel.models.changed': KernelCatalog
    'guard.changed': { revision: number }
  }
}
