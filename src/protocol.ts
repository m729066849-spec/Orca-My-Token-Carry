export const models = ['gpt-6.2-sol', 'gpt-6.1-sol', 'gpt-6.3-astra', 'kk-gpt/hy4flash-free', 'keep'] as const
export const breakerModes = ['soft-handoff', 'hard-deny', 'warn-only'] as const
export const wasteCategories = ['C_SNOWBALL', 'A_PAID_SCOUT', 'B_LARGE_IO', 'E_EFFICIENT', 'FREE_POOL'] as const
export const taskCategories = ['调研探路', '后端/协议', '前端/UI', '运维/杂活', '主脑调度'] as const
export type WasteCategory = typeof wasteCategories[number]
export type TaskCategory = typeof taskCategories[number]

export type DispatchConfig = {
  enablePromptInjection: boolean
  injectOnLaunch: boolean
  defaultCodexModel: typeof models[number]
  maxTurnsThreshold: number
  maxContextTokensThreshold: number
  circuitBreakerMode: typeof breakerModes[number]
  orchestrationPromptRule: string
}

export const configDefaults: DispatchConfig = {
  enablePromptInjection: true,
  injectOnLaunch: false,
  defaultCodexModel: 'gpt-6.2-sol',
  maxTurnsThreshold: 40,
  maxContextTokensThreshold: 150_000,
  circuitBreakerMode: 'soft-handoff',
  orchestrationPromptRule: [
    '探路、日志排查和杂活走免费池 Claude kk-gpt/deepseek-v4.1-flash-1017 或 Codex kk-gpt/hy4flash-free，先给出具体修改清单。',
    '后端与协议走 Codex gpt-6.2-sol，前端与 UI 走 Antigravity gemini-4-neon。',
    '只有连续卡壳至少两轮才升级到 gpt-6.3-astra 或 gemini-4-carbon。',
    '超过 100 KB 的工具输出先落到任务指定工作目录，只回传过滤后的摘要。',
    '单会话触达 40 轮或 150k 单轮上下文时收尾交接，强制切到干净的新会话。'
  ].join('\n')
}

export const limits = { turns: { min: 5, max: 500 }, context: { min: 20_000, max: 1_000_000 }, prompt: 8000 }

export type SessionRow = {
  key: string
  agent: string
  workspace: string
  model: string | null
  turns: number
  estimatedTurns: boolean
  currentContext: number | null
  peakContext: number | null
  totalTokens: number
  toolOutputBytes: number
  billing: 'subscription' | 'free' | 'unknown'
  taskCategory: TaskCategory
  wasteCategory: WasteCategory | null
  waterline: 'healthy' | 'near' | 'over'
  updatedAt: number
}

export type Summary = {
  sessionCount: number
  totalTokens: number
  subscriptionTokens: number
  subscriptionShare: number
  conservativeSavingsTokens: number
  nearCount: number
  overCount: number
}

export type LedgerQuery = {
  view?: 'alerts' | 'all'
  wasteCategory?: WasteCategory
  taskCategory?: TaskCategory
  page?: number
}

export type LedgerPage = {
  summary: Summary
  sessions: SessionRow[]
  totalMatches: number
  page: number
  pageSize: number
  scanning: boolean
}

declare module 'orca' {
  interface PluginRequests {
    'dispatch.get': { input: LedgerQuery | undefined; output: LedgerPage }
    'dispatch.refresh': { output: { scanning: boolean } }
    'dispatch.config.get': { output: DispatchConfig }
    'dispatch.config.save': { input: { config: DispatchConfig }; output: DispatchConfig }
    'dispatch.handoff': { input: { key: string; copy?: boolean }; output: { text: string; copied: boolean } }
  }
  interface PluginPanelEvents {
    'dispatch.changed': { revision: number }
    'dispatch.config.changed': DispatchConfig
  }
}
