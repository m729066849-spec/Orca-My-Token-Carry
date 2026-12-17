import type { BotInjection, PromptBox, PromptsConfig, RoutingRule, StageFenceConfig } from './protocol'

export const RULE_MARKER: string
export const defaultRoutingRules: RoutingRule[]
export const defaultStageFenceConfig: StageFenceConfig
export function migrateRoutingRule(raw: unknown): RoutingRule | null
export function normalizeStageFence(raw: unknown): StageFenceConfig
export function compileRoutingMatrix(rules: RoutingRule[]): string
export const DEFAULT_INJECTION_SCOPE: 'bot_only'
export const PROMPT_BOX_MAX: number
export const defaultPrompts: PromptsConfig
export const defaultRelayPromptText: string
export const defaultWorkerFencePromptText: string
export function normalizeInjectionScope(raw: unknown): 'bot_only' | 'all'
export function scopeAllowsCaller(scope: unknown, callerKind: unknown): boolean
export function normalizePrompts(raw?: unknown, legacyFence?: unknown, legacyNotes?: unknown, defaultLegacyNotes?: string): PromptsConfig
export function normalizeInjections(bot: unknown, harness: unknown, legacy: unknown, legacyEnabled?: boolean): { botInjection: BotInjection; harnessInjection: PromptBox }
export function compilePrompts(prompts: PromptsConfig, rules: RoutingRule[]): string
export function compileStagePlaybook(config: StageFenceConfig): string
export function compileWorkerFence(config: StageFenceConfig): string
export function compileOrchestrationPrompt(rules: RoutingRule[], config: StageFenceConfig, notes?: string): string
