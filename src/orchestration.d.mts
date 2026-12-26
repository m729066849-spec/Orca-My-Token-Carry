import type { BotInjection, RoutingRule } from './protocol'

export const RULE_MARKER: string
export const defaultRoutingRules: RoutingRule[]
export function migrateRoutingRule(raw: unknown): RoutingRule | null
export function compileRoutingMatrix(rules: RoutingRule[], options?: { enforceLiveCatalog?: boolean; catalog?: unknown }): string
export const PROMPT_BOX_MAX: number
export const defaultBotPromptText: string
export const defaultBotInjection: BotInjection
export function normalizeBotInjection(raw: unknown, fallback?: BotInjection): BotInjection
