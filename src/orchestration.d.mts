import type { RoutingRule, StageFenceConfig } from './protocol'

export const RULE_MARKER: string
export const defaultRoutingRules: RoutingRule[]
export const defaultStageFenceConfig: StageFenceConfig
export function migrateRoutingRule(raw: unknown): RoutingRule | null
export function normalizeStageFence(raw: unknown): StageFenceConfig
export function compileRoutingMatrix(rules: RoutingRule[]): string
export function compileStagePlaybook(config: StageFenceConfig): string
export function compileWorkerFence(config: StageFenceConfig): string
export function compileOrchestrationPrompt(rules: RoutingRule[], config: StageFenceConfig, notes?: string): string
