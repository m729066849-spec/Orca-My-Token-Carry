export const compactAgents = ['antigravity', 'codex', 'claude'] as const
export type CompactAgent = typeof compactAgents[number]
export type CompactRuleBase = {
  enabled: boolean
  idleGateEnabled: boolean
  idleGateMinutes: number
  maxContextTokens: number
  hardCapEnabled: boolean
  hardCapTokens: number
  maxTurnsInterval: number
  cooldownMs: number
  cooldownTurns: number
}
export type ActionCompactRule = CompactRuleBase & { action: 'auto' | 'remind' }
export type CodexCompactRule = CompactRuleBase & { syncNativeConfig: boolean }
export type CompactRule = ActionCompactRule | CodexCompactRule
export type CompactRulesByAgent = { claude: ActionCompactRule; codex: CodexCompactRule; antigravity: ActionCompactRule }
export const DEFAULT_HARD_CAP_TOKENS = 240_000
export const COMPACT_RULES_MIGRATION_VERSION = 2
export const DEFAULT_COMPACT_RULES_BY_AGENT: CompactRulesByAgent = {
  antigravity: { enabled: true, idleGateEnabled: true, idleGateMinutes: 3, maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 35, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 },
  codex: { enabled: true, idleGateEnabled: true, idleGateMinutes: 5, maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 50, syncNativeConfig: false, cooldownMs: 180000, cooldownTurns: 8 },
  claude: { enabled: true, idleGateEnabled: true, idleGateMinutes: 3, maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 50, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 }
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
  maxContextTokens: [20000, 1000000], hardCapTokens: [40000, 1000000], maxTurnsInterval: [5, 500],
  cooldownMs: [0, 3600000], cooldownTurns: [0, 500], idleGateMinutes: [1, 60]
} as const
function record(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
}
function validField(agent: CompactAgent, key: string, value: unknown): boolean {
  if (key === 'enabled' || key === 'idleGateEnabled' || key === 'hardCapEnabled' || (agent === 'codex' && key === 'syncNativeConfig')) return typeof value === 'boolean'
  if (agent !== 'codex' && key === 'action') return value === 'auto' || value === 'remind'
  const range = compactRuleRanges[key as keyof typeof compactRuleRanges]
  return Boolean(range && typeof value === 'number' && Number.isSafeInteger(value) && value >= range[0] && value <= range[1])
}
function boundRule(agent: CompactAgent, rule: CompactRule): CompactRule {
  const floor = compactRuleRanges.hardCapTokens[0]
  const ceiling = compactRuleRanges.hardCapTokens[1]
  const minimum = Math.min(ceiling, Math.max(floor, rule.maxContextTokens))
  rule.hardCapTokens = Math.max(minimum, Math.min(ceiling, rule.hardCapTokens))
  return rule
}
export function normalizeCompactRules(raw: unknown, legacySync: unknown = false): CompactRulesByAgent {
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  // Only an absent map is a migration; existing partial maps never consult legacy settings.
  if (raw == null) {
    rules.codex.syncNativeConfig = typeof legacySync === 'boolean' ? legacySync : false
    return rules
  }
  const source = record(raw)
  for (const agent of compactAgents) {
    for (const [key, value] of Object.entries(record(source[agent]))) {
      if (validField(agent, key, value)) Object.assign(rules[agent], { [key]: value })
    }
    boundRule(agent, rules[agent])
  }
  return rules
}
// One-time v2 migration: old persisted 800k/500-turn rules bypassed OMTC thresholds entirely.
export function migrateCompactRules(raw: unknown, storedVersion: unknown, legacySync: unknown = false): CompactRulesByAgent {
  const rules = normalizeCompactRules(raw, legacySync)
  const version = typeof storedVersion === 'number' && Number.isFinite(storedVersion) ? storedVersion : 0
  if (version >= COMPACT_RULES_MIGRATION_VERSION) return rules
  const source = record(raw)
  for (const agent of compactAgents) {
    const defaults = DEFAULT_COMPACT_RULES_BY_AGENT[agent]
    const stored = record(source[agent])
    if (rules[agent].maxContextTokens > defaults.maxContextTokens) rules[agent].maxContextTokens = defaults.maxContextTokens
    if (rules[agent].maxTurnsInterval > defaults.maxTurnsInterval) rules[agent].maxTurnsInterval = defaults.maxTurnsInterval
    if (typeof stored.hardCapEnabled !== 'boolean') rules[agent].hardCapEnabled = true
    const storedHardCap = stored.hardCapTokens
    if (typeof storedHardCap !== 'number' || !Number.isSafeInteger(storedHardCap) || storedHardCap < compactRuleRanges.hardCapTokens[0] || storedHardCap > compactRuleRanges.hardCapTokens[1]) {
      rules[agent].hardCapTokens = DEFAULT_HARD_CAP_TOKENS
    }
    boundRule(agent, rules[agent])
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
  const patch = { ...raw } as Partial<CompactRuleBase>
  if (typeof patch.maxContextTokens === 'number' && typeof patch.hardCapTokens === 'number' && patch.hardCapTokens < patch.maxContextTokens) {
    throw Object.assign(new Error('硬顶阈值不能低于常规上下文阈值'), { code: 'invalid_params' })
  }
  return { agent: agent as CompactAgent, patch: raw as Partial<CompactRule> }
}
export function waterlineTone(ratio: number, needsCompact: boolean): 'danger' | 'warning' | 'success' {
  return needsCompact || ratio >= 1 ? 'danger' : ratio >= 0.75 ? 'warning' : 'success'
}
