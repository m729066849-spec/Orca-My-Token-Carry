export const compactAgents = ['antigravity', 'codex', 'claude'] as const
export type CompactAgent = typeof compactAgents[number]
export type CompactRuleBase = {
  enabled: boolean
  idleGateEnabled: boolean
  idleGateMinutes: number
  maxContextTokens: number
  maxTurnsInterval: number
  cooldownMs: number
  cooldownTurns: number
}
export type ActionCompactRule = CompactRuleBase & { action: 'auto' | 'remind' }
export type CodexCompactRule = CompactRuleBase & { syncNativeConfig: boolean }
export type CompactRule = ActionCompactRule | CodexCompactRule
export type CompactRulesByAgent = { claude: ActionCompactRule; codex: CodexCompactRule; antigravity: ActionCompactRule }
export const DEFAULT_COMPACT_RULES_BY_AGENT: CompactRulesByAgent = {
  antigravity: { enabled: true, idleGateEnabled: true, idleGateMinutes: 3, maxContextTokens: 160000, maxTurnsInterval: 35, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 },
  codex: { enabled: true, idleGateEnabled: true, idleGateMinutes: 5, maxContextTokens: 200000, maxTurnsInterval: 50, syncNativeConfig: true, cooldownMs: 180000, cooldownTurns: 8 },
  claude: { enabled: true, idleGateEnabled: true, idleGateMinutes: 3, maxContextTokens: 240000, maxTurnsInterval: 50, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 }
}
export function compactAgent(raw: string): CompactAgent | null {
  const id = raw.toLowerCase()
  const canonical = id === 'claude-code' ? 'claude' : id === 'agy' ? 'antigravity' : id
  return compactAgents.includes(canonical as CompactAgent) ? canonical as CompactAgent : null
}
export function getRuleForAgent(rules: CompactRulesByAgent, agent: string): CompactRule | null {
  const key = compactAgent(agent)
  return key ? rules[key] : null
}
export const compactRuleRanges = {
  maxContextTokens: [20000, 1000000], maxTurnsInterval: [5, 500],
  cooldownMs: [0, 3600000], cooldownTurns: [0, 500], idleGateMinutes: [1, 60]
} as const
function record(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
}
function validField(agent: CompactAgent, key: string, value: unknown): boolean {
  if (key === 'enabled' || key === 'idleGateEnabled' || (agent === 'codex' && key === 'syncNativeConfig')) return typeof value === 'boolean'
  if (agent !== 'codex' && key === 'action') return value === 'auto' || value === 'remind'
  const range = compactRuleRanges[key as keyof typeof compactRuleRanges]
  return Boolean(range && typeof value === 'number' && Number.isSafeInteger(value) && value >= range[0] && value <= range[1])
}
export function normalizeCompactRules(raw: unknown, legacySync: unknown = true): CompactRulesByAgent {
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  // Only an absent map is a migration; existing partial maps never consult legacy settings.
  if (raw == null) {
    rules.codex.syncNativeConfig = typeof legacySync === 'boolean' ? legacySync : true
    return rules
  }
  const source = record(raw)
  for (const agent of compactAgents) {
    for (const [key, value] of Object.entries(record(source[agent]))) {
      if (validField(agent, key, value)) Object.assign(rules[agent], { [key]: value })
    }
  }
  return rules
}
export function validateCompactPatch(agent: unknown, raw: unknown): { agent: CompactAgent; patch: Partial<CompactRule> } {
  if (!compactAgents.includes(agent as CompactAgent) || raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Object.assign(new Error('无效的客户端或规则补丁'), { code: 'invalid_params' })
  }
  const fields = Object.entries(raw)
  if (!fields.length || fields.some(([key, value]) => !validField(agent as CompactAgent, key, value))) {
    throw Object.assign(new Error('规则字段、类型或范围无效'), { code: 'invalid_params' })
  }
  return { agent: agent as CompactAgent, patch: { ...raw } }
}
export function waterlineTone(ratio: number, needsCompact: boolean): 'danger' | 'warning' | 'success' {
  return needsCompact || ratio >= 1 ? 'danger' : ratio >= 0.75 ? 'warning' : 'success'
}
