import { randomBytes } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { watch, type FSWatcher } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { HostResult, JsonValue, PluginEvents } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import { prepareAnalysisPrompt, routesFilePath } from './analysis'
import {
  assembleLedger,
  extractOrcaSessionIdFromPaneKey,
  hostSessionKey,
  localWorkspace,
  object,
  sessionKey,
  summarize,
  workspaceLookup,
  type LedgerSession,
  type LiveAgentInfo
} from './audit'
import { createFileAudit, type AuditSnapshot, type FileAuditor } from './audit-files'
import { createBotSync } from './bot-injection'
import { clearCodexAutoCompactLimit, defaultCodexConfigPath, inspectCodexAutoCompactLimit, writeCodexAutoCompactLimit, type CodexSyncResult } from './codex-config'
import { compactAgent, compactAgents, COMPACT_RULES_MIGRATION_VERSION, DEFAULT_COMPACT_RULES_BY_AGENT, getRuleForAgent, migrateCompactRules, normalizeCompactRules, validateCompactPatch, waterlineTone, type CompactAgent, type CompactRule, type CompactRulesByAgent } from './compact-rules'
import { planCompact } from './compact-channel'
import { discoverRemoteFleet, resolveEnvironmentForHost, resolveRemoteHostTargets, type RemoteFleetSnapshot } from './remote-fleet'
import { inspectExternalCompactConfigs, externalConfigFingerprint, EXTERNAL_CONFIG_INSPECT_TTL_MS } from './external-compact-config'
import {
  createFloatingHttpServer, createPanelBridge,
  floatingPrefs, initialFloatingState, resetFloatingPrefs, within,
  type BoardWindowController, type FloatingLayoutResetMode, type FloatingWindowController, type FloatingWindowSnapshot
} from './floating-window'
import { createWindowHost, type WindowRuntime } from './window-host'
import type { BoardQuery, BoardViewport, BoardWindowState } from './protocol'
import { boardOnline, buildBoardTopology, type BoardTopologyInput } from './board-topology'
import {
  createKernelBridge, normalizeCatalog, readBoardWorktreePs, readBotAvatarCatalog, runOrcaJson,
  parseWorktreePsAgents,
  type BotAvatarMetadata, type BotChatInfo, type KernelBridge, type KernelDeps, type WorktreeAgentInfo
} from './kernel'
import { readSessionLinks, type SessionLink } from './session-links'
import {
  compileRoutingMatrix,
  configDefaults,
  DEFAULT_GLOBAL_SETTINGS,
  defaultRoutingRules,
  limits,
  matchImportedRouteTarget,
  migrateRoutingRule,
  normalizeGlobalSettings,
  normalizeBotInjection,
  RULE_MARKER,
  stripModelRouteGroupPrefix,
  type AgentRoutesFileResult,
  type BotSyncStatus,
  type BotSoulCleanupResult,
  type CompactActionResult,
  type CompactDailyStat,
  type CompactLogEntry,
  type DeepLinkHistoryMode,
  type DispatchConfig,
  type GlobalSettings,
  type GlobalSettingsResult,
  type ExternalConfigWarning,
  type GuardState,
  type KernelCatalog,
  LIVE_KERNEL_CATALOG_VERSION,
  type LedgerPage,
  type LedgerQuery,
  type McpHubState,
  type OmczRoutesExportPayload,
  type OpenSessionResult,
  type RoutesImportResult,
  type RoutingRule,
  type RouteTarget,
  type SessionRow,
  type StateBroadcastPayload
} from './protocol'
import { createMemoryManager, type MemoryCollectorAdapter, type MemoryExecutionAdapter, type MemoryManager } from './memory-manager'
import { createMcpHubManager, restoreMcpHubLedgerSync, type McpHubManager, type McpHubManagerDeps } from './mcp-hub-manager'
import { resolvePluginDataPaths } from './plugin-data-paths.mjs'

export { RULE_MARKER }
export type { FloatingBounds, FloatingLayoutResetMode, FloatingWindowController, FloatingWindowPrefs, FloatingWindowSnapshot } from './floating-window'

const MAX_COMPACT_LOGS = 20
const DEFAULT_AGY_RETRY_DELAY_MS = 10_000
const STORAGE_RULES = 'routingRules'
const STORAGE_LEGACY_PROMPTS = 'promptBoxes'
const STORAGE_BOT_INJECTION = 'botInjection'
const STORAGE_KERNEL = 'kernelCatalog'
const STORAGE_LOGS = 'compactLogs'
const STORAGE_COOLDOWNS = 'compactCooldowns'
const STORAGE_ASSIST_AT = 'compactAssistAt'
const STORAGE_DAILY_STAT = 'compactDailyStat'
const STORAGE_COMPACT_DISPATCH = 'compactDispatchState'
const MAX_COMPACT_DISPATCH_STATES = 500
const STORAGE_ROUTES_MTIME = 'lastAgentRoutesMtimeMs'
const STORAGE_FLOATING = 'floatingWindow'
const STORAGE_BOARD = 'boardWindow'
const STORAGE_GUARD_ENABLED = 'autoCompactEnabled'
const STORAGE_COMPACT_RULES = 'compactRulesByAgent'
const STORAGE_RULES_MIGRATION = 'compactRulesMigrationVersion'
const STORAGE_CODEX_MANAGED = 'compactCodexNativeManaged'
const STORAGE_GLOBAL_SETTINGS = 'globalSettings'
const STORAGE_MEMORY = 'memoryGovernance'
const STORAGE_MCP_HUB = 'mcpHub'
const COMPACT_ACCEPTED_DETAIL = '已自动下发 /compact 指令（渠道已接收，当前轮收尾执行）'
const HARD_CAP_DEBOUNCE_MIN_MS = 60_000
const HARD_CAP_DEBOUNCE_MAX_MS = 180_000
const HIDDEN_REMOTE_REFRESH_MS = 45_000
const VISIBLE_REMOTE_REFRESH_MS = 10_000
const REMOTE_FLEET_FAILURE_BACKOFF_MS = 60_000
const REMOTE_OPEN_TURN_FRESH_MS = 600_000
const AUTO_COMPACT_FRESH_WINDOW_MS = 30 * 60_000
const REUSE_ALERT_THROTTLE_MS = 600_000
const COMPACT_ASSIST_DETAIL = '请在原生 Chat 输入框粘贴 /compact 并回车执行压缩'

const settingKeys = [
  'enablePromptInjection',
  'autoCompactEnabled',
  'syncCodexAutoCompactLimit',
  'guardShowWaiting',
  'maxContextTokens',
  'maxTurnsInterval',
  'compactCommand',
  'extraOrchestrationNotes',
  'agentRoutesIngestMode'
] as const

type SettingKey = typeof settingKeys[number]
type Focus = HostResult<'workspace.readContext'>
type HostAgent = HostResult<'agents.list'>['agents'][number]
type Binding = { sessionId: string; workspaceId: string | null; hostId?: string | null; agent?: string; paneKey?: string }
type ObservedBinding = Binding & { since: number }
type CooldownRecord = { at: number; turns: number }
type CompactDispatchState = {
  phase: 'idle' | 'awaiting_progress' | 'suppressed_no_progress' | 'suppressed_terminal'
  acceptedAt: number
  acceptedTurns: number
  acceptedContext: number | null
  acceptedActivityAt: number
  attempts: number
  lastProgressKey: string
}
type HostSessionLink = { key: string; mode?: DeepLinkHistoryMode }
export type WorkerDeps = {
  collectRemoteFleet?: typeof discoverRemoteFleet
  externalConfigPaths?: { claudeSettings?: string; magpieSettings?: string; codexConfig?: string }
  files?: FileAuditor
  kernel?: KernelBridge
  kernelDeps?: KernelDeps
  execBoardJson?: typeof runOrcaJson
  readSessionLinks?: typeof readSessionLinks
  now?: () => number
  analysisHome?: string
  codexConfigPath?: string
  orcaBotsDir?: string
  floating?: FloatingWindowController
  boardWindow?: BoardWindowController
  floatingHttpPort?: number
  windowDataDir?: string
  windowRuntime?: WindowRuntime
  panelBridge?: ReturnType<typeof createPanelBridge>
  agyRetryDelayMs?: number
  memoryManager?: MemoryManager
  memoryAdapter?: MemoryCollectorAdapter
  memoryExecution?: MemoryExecutionAdapter
  enableBackgroundMemoryScan?: boolean
  mcpHubManager?: McpHubManager
  mcpHubDeps?: McpHubManagerDeps
  enableBackgroundMcpHub?: boolean
}

function normalizeRules(raw: unknown): RoutingRule[] {
  if (!Array.isArray(raw)) return structuredClone(defaultRoutingRules)
  const out: RoutingRule[] = []
  const seen = new Set<string>()
  for (let i = 0; i < raw.length && out.length < limits.maxRules; i++) {
    const rule = migrateRoutingRule(raw[i])
    if (!rule) continue
    const baseId = rule.id || `rule-${i + 1}`
    let id = baseId
    for (let suffix = 2; seen.has(id); suffix++) id = `${baseId.slice(0, 60)}-${suffix}`
    seen.add(id)
    out.push({ ...rule, id })
  }
  return out
}

function validateRoutingText(value: unknown): void {
  if (typeof value === 'string') {
    if (/<!--\s*omtc:|-->/i.test(value)) {
      throw Object.assign(new Error('模型路由字段不能包含 omtc 托管块标记'), { code: 'invalid_params' })
    }
  } else if (value && typeof value === 'object') {
    for (const field of Object.values(value)) validateRoutingText(field)
  }
}

function mapImportedRoutes(json: unknown, catalog: KernelCatalog): RoutesImportResult {
  const payload = object(json)
  const raw = Array.isArray(json) ? json : payload.rules ?? payload.routes
  if (!Array.isArray(raw) || (payload.format !== undefined && payload.format !== 'omcz-routes.v1')) {
    throw new Error('无效的路由 JSON，支持 omcz-routes.v1、routes 对象或规则数组')
  }
  validateRoutingText(raw)
  const rules = normalizeRules(raw)
  if (raw.length && !rules.length) throw new Error('路由 JSON 中没有可识别的规则')
  let matchedTargets = 0
  let unmatchedTargets = 0
  const match = (rawTarget: RouteTarget) => {
    const target = matchImportedRouteTarget(rawTarget, catalog)
    if (target.agent && target.model) matchedTargets++
    else unmatchedTargets++
    return target
  }
  return {
    rules: rules.map(rule => ({ ...rule, primary: match(rule.primary), fallbacks: rule.fallbacks.map(match) })),
    matchedTargets,
    unmatchedTargets,
    saved: false
  }
}

function normalizeConfig(
  settings: Partial<Record<SettingKey, unknown>>,
  rules?: unknown,
  storedBot?: unknown,
  legacyPrompts?: unknown
): DispatchConfig {
  const bool = (v: unknown, fb: boolean) => typeof v === 'boolean' ? v : fb
  const integer = (v: unknown, range: { min: number; max: number }, fb: number) =>
    typeof v === 'number' && Number.isInteger(v) && v >= range.min && v <= range.max ? v : fb
  const compactCmd = typeof settings.compactCommand === 'string' && settings.compactCommand.trim() &&
    settings.compactCommand.trim().length <= limits.compactCommandMax
    ? settings.compactCommand.trim()
    : configDefaults.compactCommand
  const notes = typeof settings.extraOrchestrationNotes === 'string' && settings.extraOrchestrationNotes.length <= limits.extraNotesMax
    ? settings.extraOrchestrationNotes
    : configDefaults.extraOrchestrationNotes
  const enablePromptInjection = bool(settings.enablePromptInjection, configDefaults.enablePromptInjection)
  const legacyRelay = object(object(legacyPrompts).relayPrompt)
  return {
    enablePromptInjection,
    autoCompactEnabled: bool(settings.autoCompactEnabled, configDefaults.autoCompactEnabled),
    syncCodexAutoCompactLimit: bool(settings.syncCodexAutoCompactLimit, configDefaults.syncCodexAutoCompactLimit),
    guardShowWaiting: settings.guardShowWaiting === true,
    maxContextTokens: integer(settings.maxContextTokens, limits.maxContextTokens, configDefaults.maxContextTokens),
    maxTurnsInterval: integer(settings.maxTurnsInterval, limits.maxTurnsInterval, configDefaults.maxTurnsInterval),
    compactCommand: compactCmd,
    extraOrchestrationNotes: notes,
    agentRoutesIngestMode: settings.agentRoutesIngestMode === 'confirm' ? 'confirm' : 'auto',
    routingRules: normalizeRules(rules),
    botInjection: normalizeBotInjection(storedBot, {
      enabled: enablePromptInjection && legacyRelay.enabled !== false,
      includeRouting: true,
      text: typeof legacyRelay.text === 'string' ? legacyRelay.text : configDefaults.extraOrchestrationNotes
    })
  }
}

function tokenLabel(value: number | null): string {
  if (value === null) return '未知'
  return value >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : String(value)
}

function statusLine(row: LedgerSession | undefined, config: DispatchConfig) {
  const count = compactAgents.filter(agent => config.compactRulesByAgent?.[agent].enabled).length
  const suffix = ` (${count}/3)`
  if (!config.autoCompactEnabled) {
    return { tone: 'neutral' as const, text: 'omtc · 自动压缩关闭 · 已暂停' + suffix }
  }
  if (!count) return { tone: 'neutral' as const, text: 'omtc · 自动压缩已关闭 (0/3)' }
  if (!row) {
    return { tone: 'neutral' as const, text: 'omtc · 自动压缩开启' + suffix }
  }
  const usage = `${row.estimatedTurns ? '约' : ''}${row.turns}轮·${tokenLabel(row.currentContext)}`
  const rule = config.compactRulesByAgent && getRuleForAgent(config.compactRulesByAgent, row.agent)
  if (!rule?.enabled) return { tone: 'neutral' as const, text: `omtc · ${row.agent} 已关闭${suffix}` }
  if ('action' in rule && rule.action === 'remind') return { tone: waterlineTone(row.waterlineRatio, row.needsCompact), text: `omtc · ${row.agent} 仅提醒 · ${usage}${suffix}` }
  if (row.needsCompact) {
    return { tone: 'danger' as const, text: `omtc · 待压缩 ${usage}${suffix}` }
  }
  if (row.waterlineRatio >= 0.75) {
    return { tone: waterlineTone(row.waterlineRatio, row.needsCompact), text: `omtc · ${usage} · 近压缩线${suffix}` }
  }
  return { tone: 'success' as const, text: `omtc · ${usage} · 自动压缩开启${suffix}` }
}

function isCompactAssist(entry: CompactLogEntry): boolean {
  return !entry.ok && entry.action === 'copy_and_paste'
}

function normalizeCompactLogs(raw: unknown): CompactLogEntry[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  return raw
    .filter((item): item is CompactLogEntry => Boolean(item && typeof item === 'object' && typeof (item as CompactLogEntry).id === 'string'))
    .sort((left, right) => right.timestamp - left.timestamp)
    .filter(entry => {
      if (!isCompactAssist(entry)) return true
      if (seen.has(entry.sessionKey)) return false
      seen.add(entry.sessionKey)
      return true
    })
    .slice(0, MAX_COMPACT_LOGS)
}

function normalizeCooldowns(raw: unknown): Map<string, CooldownRecord> {
  const map = new Map<string, CooldownRecord>()
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return map
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) continue
    const obj = val as Record<string, unknown>
    if (typeof obj.at === 'number' && typeof obj.turns === 'number') {
      map.set(key, { at: obj.at, turns: obj.turns })
    }
  }
  return map
}

function serializeCooldowns(map: Map<string, CooldownRecord>): JsonValue {
  const obj: Record<string, JsonValue> = {}
  for (const [key, val] of map) {
    obj[key] = { at: val.at, turns: val.turns }
  }
  return obj
}

function recentCompactDispatchStates(map: Map<string, CompactDispatchState>): Map<string, CompactDispatchState> {
  return new Map([...map].sort((a, b) => b[1].acceptedAt - a[1].acceptedAt).slice(0, MAX_COMPACT_DISPATCH_STATES))
}

function normalizeCompactDispatchStates(raw: unknown): Map<string, CompactDispatchState> {
  const map = new Map<string, CompactDispatchState>()
  const nonnegative = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
  for (const [key, value] of Object.entries(object(raw))) {
    const { phase, acceptedAt, acceptedTurns, acceptedContext, acceptedActivityAt, attempts, lastProgressKey } = object(value)
    if (phase === 'idle') continue
    map.set(key, { phase: 'suppressed_terminal', acceptedAt: nonnegative(acceptedAt) ? acceptedAt : 0, acceptedTurns: 0, acceptedContext: null,
      acceptedActivityAt: 0, attempts: 2, lastProgressKey: '0|null|0' })
    if (phase !== 'awaiting_progress' && phase !== 'suppressed_no_progress' && phase !== 'suppressed_terminal') continue
    if (!nonnegative(acceptedAt) || !nonnegative(acceptedTurns) || !nonnegative(acceptedActivityAt) ||
      (acceptedContext !== null && !nonnegative(acceptedContext)) || (attempts !== 1 && attempts !== 2) ||
      typeof lastProgressKey !== 'string') continue
    const prefix = `${acceptedTurns}|${acceptedContext ?? 'null'}|`
    if (!lastProgressKey.startsWith(prefix) || !/^\d+(?:\.\d+)?$/.test(lastProgressKey.slice(prefix.length)) ||
      !Number.isFinite(Number(lastProgressKey.slice(prefix.length)))) continue
    map.set(key, { phase, acceptedAt, acceptedTurns, acceptedContext, acceptedActivityAt, attempts, lastProgressKey })
  }
  return recentCompactDispatchStates(map)
}

function compactCooldownRemaining(prior: CooldownRecord | undefined, turns: number, at: number, rule: Pick<CompactRule, 'cooldownMs' | 'cooldownTurns'>) {
  if (!prior) return
  const seconds = Math.max(0, Math.ceil((rule.cooldownMs - (at - prior.at)) / 1000))
  const remainingTurns = Math.max(0, rule.cooldownTurns - (turns - prior.turns))
  if (seconds || remainingTurns) return { seconds, turns: remainingTurns }
}

function hardCapDebounceMs(rule: Pick<CompactRule, 'cooldownMs'>): number {
  return Math.max(HARD_CAP_DEBOUNCE_MIN_MS, Math.min(rule.cooldownMs, HARD_CAP_DEBOUNCE_MAX_MS))
}

function normalizeCompactDailyStat(raw: unknown, at: number): CompactDailyStat {
  const date = new Date(at)
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const stat = object(raw)
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
  if (stat.day === day) return { day, autoOk: count(stat.autoOk), manualRemind: count(stat.manualRemind) }
  return { day, autoOk: 0, manualRemind: 0 }
}

export type ScanIntervalOptions = {
  activeMs?: number
  idleMs?: number
}

export function scanIntervalMs(ledger: LedgerSession[], rescanning: boolean, intervals?: ScanIntervalOptions): number {
  if (rescanning) return 500
  const activeMs = typeof intervals?.activeMs === 'number' && Number.isFinite(intervals.activeMs) && intervals.activeMs > 0
    ? intervals.activeMs
    : 2000
  const idleMs = typeof intervals?.idleMs === 'number' && Number.isFinite(intervals.idleMs) && intervals.idleMs > 0
    ? intervals.idleMs
    : 30_000
  return ledger.some(row => row.running && (row.liveState === 'working' || row.liveState === 'blocked' || !row.safePoint))
    ? activeMs
    : idleMs
}

export function createWorker(orca: OrcaWorkerApi, deps: WorkerDeps = {}) {
  const files = deps.files ?? createFileAudit()
  const now = deps.now ?? (() => Date.now())
  const workerBootAt = now()
  const kernel = deps.kernel ?? createKernelBridge({ now, ...deps.kernelDeps })
  const loadSessionLinks = deps.readSessionLinks ?? readSessionLinks
  const analysisHome = deps.analysisHome ?? homedir()
  const codexConfigPath = deps.codexConfigPath ?? defaultCodexConfigPath()

  let config: DispatchConfig = { ...configDefaults, compactRulesByAgent: structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT), routingRules: structuredClone(defaultRoutingRules) }
  let globalSettings: GlobalSettings = { ...DEFAULT_GLOBAL_SETTINGS }
  let globalSettingsRevision = 0
  let codexSync: CodexSyncResult = { synced: false, configuredLimit: null }
  let codexOperation: 'write' | 'clear' | 'none' = 'none'
  let codexManaged: { path: string; lastWrittenLimit: number } | null = null
  let lastCodexInspectionAt = workerBootAt
  let guardInitializationError: unknown
  let guardConfigRevision = 0
  let catalog: KernelCatalog = { agents: [], syncedAt: now(), source: 'cache', catalogVersion: LIVE_KERNEL_CATALOG_VERSION }
  let catalogSync: Promise<KernelCatalog> | undefined
  let kernelConfigSyncPending = false
  const backgroundKernelSyncEnabled = !deps.files && !deps.kernel && !deps.kernelDeps
  const kernelConfigWatchers: FSWatcher[] = []
  let kernelConfigSyncTimer: ReturnType<typeof setTimeout> | undefined
  const runMemoryCli = (args: string[], reqSignal?: AbortSignal) =>
    runOrcaJson(kernel.resolveCli(), args, 15_000, reqSignal ? AbortSignal.any([signal, reqSignal]) : signal)
  const useRealMemoryCli = !deps.memoryAdapter && !deps.memoryExecution
  const backgroundMemoryScanEnabled = deps.enableBackgroundMemoryScan === true ||
    (!deps.files && !deps.kernel && !deps.kernelDeps && !deps.memoryAdapter && !deps.memoryManager)
  const memoryManager = deps.memoryManager ?? createMemoryManager({
    settings: () => globalSettings,
    collector: deps.memoryAdapter,
    execution: deps.memoryExecution ?? (deps.memoryAdapter ? {
      execute: deps.memoryAdapter.execute,
      openHoldout: deps.memoryAdapter.openHoldout,
      openItem: deps.memoryAdapter.openItem,
      switchTab: deps.memoryAdapter.switchTab,
      switchTerminal: deps.memoryAdapter.switchTerminal,
      activateWorktree: deps.memoryAdapter.activateWorktree,
      terminateProcessTree: deps.memoryAdapter.terminateProcessTree,
      killPid: deps.memoryAdapter.killPid
    } : undefined),
    hostMemory: deps.memoryAdapter?.hostMemory,
    resolveCli: () => kernel.resolveCli(),
    now,
    auditActivity: () => ledger.flatMap(row => {
      if (!row.orcaSessionId || (row.hostId && row.hostId !== 'local')) return []
      return [{
        sessionId: row.orcaSessionId,
        lastActivityAt: activityByKey.get(row.key)?.lastActivityAt,
        awaitingAgentReply: row.awaitingAgentReply || activeEventSessions.has(row.key),
        pendingToolCalls: row.pendingToolCalls
      }]
    }),
    hostContext: () => ({ activeWorktreeId: focus?.workspaceId ?? null, activeWorkspaceId: focus?.workspaceId ?? null }),
    openWorkspace: async workspaceId => {
      if (!orca.host.has('workspace.open')) return { opened: false }
      return orca.host.call('workspace.open', { workspaceId }).then(res => ({ opened: Boolean(res?.opened) })).catch(() => ({ opened: false }))
    },
    openChangedDiff: async worktreePath => {
      if (!useRealMemoryCli) return { ok: false, detail: '测试环境未注入差异打开适配器' }
      try {
        const payload = await runMemoryCli(['file', 'open-changed', '--mode', 'diff', '--worktree', `path:${worktreePath}`, '--focus', '--json'])
        return { ok: payload.ok !== false, detail: '已打开工作树差异' }
      } catch (error) {
        return { ok: false, detail: error instanceof Error ? error.message : String(error) }
      }
    },
    ...(useRealMemoryCli ? {
      switchTab: async (browserPageId, reqSignal) => {
        try {
          const payload = await runMemoryCli(['tab', 'switch', '--page', browserPageId, '--focus', '--json'], reqSignal)
          return { ok: payload.ok !== false, detail: payload.ok !== false ? '已跳转至目标网页页签' : '切换网页页签失败' }
        } catch (error) {
          return { ok: false, detail: error instanceof Error ? error.message : String(error) }
        }
      },
      switchTerminal: async (handle, reqSignal) => {
        try {
          const payload = await runMemoryCli(['terminal', 'switch', '--terminal', handle, '--json'], reqSignal)
          return { ok: payload.ok !== false, detail: payload.ok !== false ? '已跳转至目标终端' : '切换终端失败' }
        } catch (error) {
          return { ok: false, detail: error instanceof Error ? error.message : String(error) }
        }
      },
      activateWorktree: async (selector, reqSignal) => {
        try {
          const payload = await runMemoryCli(['worktree', 'activate', '--worktree', selector, '--json'], reqSignal)
          return { ok: payload.ok !== false, detail: payload.ok !== false ? '已激活目标工作树' : '激活工作树失败' }
        } catch (error) {
          return { ok: false, detail: error instanceof Error ? error.message : String(error) }
        }
      }
    } : {})
  })
  const backgroundMcpHubEnabled = deps.enableBackgroundMcpHub === true || (
    deps.enableBackgroundMcpHub !== false &&
    !deps.files && !deps.kernel && !deps.kernelDeps &&
    !deps.analysisHome && !deps.codexConfigPath && !deps.orcaBotsDir &&
    !deps.floating && !deps.memoryAdapter && !deps.memoryManager &&
    !deps.mcpHubManager && !deps.mcpHubDeps
  )
  let mcpHubBootTimer: ReturnType<typeof setTimeout> | undefined
  let mcpHubPersistence = Promise.resolve()
  let lastPublishedMcpHubRef: McpHubState | undefined
  const mcpHubManager = deps.mcpHubManager ?? createMcpHubManager({
    settings: () => globalSettings,
    now,
    enableBackground: backgroundMcpHubEnabled,
    workspaceRoots: () => workspaces.filter(localWorkspace).map(w => w.path).filter(Boolean),
    onStateChange: () => publishMcpHub(),
    log: message => orca.log(message),
    ...deps.mcpHubDeps
  })

  let history: HostResult<'agent.listSessions'>['sessions'] = []
  let workspaces: HostResult<'workspace.list'>['workspaces'] = []
  let localIds = new Set<string>()
  let focus: Focus = null
  let focusRevision = 0
  let bindingRevision = 0
  type DiscoveredHostAgent = HostAgent & { workspaceId?: string | null; hostId?: string | null; orcaSessionId?: string | null }
  let hostAgents: DiscoveredHostAgent[] = []
  let cliLiveAgents: LiveAgentInfo[] = []
  const eventLiveAgents = new Map<string, LiveAgentInfo>()
  let observedLinks = new Map<string, SessionLink>()
  let botChats = new Map<string, BotChatInfo>()
  let botRefresh: Promise<void> | undefined
  let lastLiveFetchAt = 0

  let measurementsRevision = 0
  let hostRevision = 0
  let remoteFleet: RemoteFleetSnapshot = { workspaces: [], agents: [], environments: new Map(), failedHosts: new Set(), fetchedAt: 0 }
  let remoteFleetFlight: Promise<void> | undefined
  let remoteFleetTimer: ReturnType<typeof setInterval> | undefined
  let remoteFleetNextAt = -Infinity
  let lastHiddenRemoteRefreshAt = -Infinity
  let lastRemoteFleetFailureLogAt = -Infinity
  let externalConfigWarnings: ExternalConfigWarning[] = []
  let externalConfigFingerprintValue = ''
  let lastExternalConfigInspectAt = -Infinity
  let rulesRevision = 0
  let lastAuditFileRevision = -1
  let lastPublishedTuple = ''
  let lastHistoryFp = ''
  let lastWorkspacesFp = ''
  let lastFocusFp = ''
  let lastHostAgentsFp = ''
  let lastCliLiveFp = ''
  let lastLinksFp = ''

  let audit: AuditSnapshot = { raw: [], indexes: [] }
  let ledger: LedgerSession[] = []
  let summary = summarize(ledger)
  let byKey = new Map<string, LedgerSession>()
  let byTerminal = new Map<string, LedgerSession>()
  let byOrcaSessionId = new Map<string, LedgerSession>()
  const observed = new Map<string, ObservedBinding>()

  const lastAgentState = new Map<string, string>()
  const activeEventSessions = new Set<string>()
  const lastLiveEvidenceAt = new Map<string, number>()
  const activityByKey = new Map<string, { progressKey: string; lastActivityAt: number }>()
  const idleEvaluations = new Set<string>()
  const idleAttempts = new Map<string, string>()
  const dormantAtBoot = new Map<string, number>()
  const bootObservedPersisted = new Map<string, number>()
  const highWatermarkReusePending = new Map<string, { at: number; notifiedAt: number }>()
  const highWatermarkPrev = new Map<string, { active: boolean; turns: number; context: number | null; lastAgentReplyAt: number; high: boolean; seenActive: boolean }>()
  const highWatermarkAlertTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const agyRetryDelayMs = typeof deps.agyRetryDelayMs === 'number' && Number.isFinite(deps.agyRetryDelayMs) && deps.agyRetryDelayMs >= 0
    ? deps.agyRetryDelayMs
    : DEFAULT_AGY_RETRY_DELAY_MS
  const agyRetryTimers = new Map<string, ReturnType<typeof setTimeout>>()
  const agyRetriedWaves = new Map<string, { masterEpoch: number; agentEpoch: number; baseTurns: number; baseContext: number }>()
  let compactLogs: CompactLogEntry[] = []
  let cooldowns = new Map<string, CooldownRecord>()
  let compactAssistAt = new Map<string, CooldownRecord>()
  let compactDailyStat = normalizeCompactDailyStat(null, now())
  let compactDispatchStates = new Map<string, CompactDispatchState>()
  let compactPersistence = Promise.resolve()
  const inFlightCompact = new Set<string>()

  let revision = 0
  let guardRevision = 0
  let statusKey = '', boardStatusKey = ''
  let scanning = false
  let hasScanned = false
  let rescanning = false
  let hostRefresh: Promise<void> | undefined
  let hostDirty = false
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let scanTimer: ReturnType<typeof setTimeout> | undefined
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  let nextIdleDispatchAt = 0
  let scanAt = Infinity
  let scanDone: Promise<boolean> | undefined
  let settingsQueue = Promise.resolve()
  let savedGuardEnabled: boolean | undefined
  let lastSettingsGuard: unknown
  let masterEpoch = 0
  const ruleEpoch: Record<CompactAgent, number> = { claude: 0, codex: 0, antigravity: 0 }
  const idleArmedAtByAgent: Record<CompactAgent, number> = { claude: workerBootAt, codex: workerBootAt, antigravity: workerBootAt }
  let settingsChangedTimer: ReturnType<typeof setTimeout> | undefined
  let routesFileTimer: ReturnType<typeof setInterval> | undefined
  let memoryTimer: ReturnType<typeof setInterval> | undefined
  let memoryBootTimer: ReturnType<typeof setTimeout> | undefined
  let memoryPersistence = Promise.resolve()
  let lastAgentRoutesMtimeMs = 0
  let unreadableRoutesMtimeMs: number | undefined
  let pendingAgentRoutes: AgentRoutesFileResult | undefined
  let pollingRoutesFile = false
  const controller = new AbortController()
  const signal = controller.signal
  const bridge = deps.panelBridge ?? createPanelBridge(orca)
  let windowState = initialFloatingState()
  let floatingTogglesPending = 0
  let pendingPublication: boolean | undefined
  let floatingProgressTimer: ReturnType<typeof setTimeout> | undefined
  let floatingProgressVisible = false
  let boardWindowState: BoardWindowState = awaitBoardState()
  const boardEpoch = randomBytes(6).toString('hex')
  let boardRevision = 0
  let boardChangedRevision = 0
  let boardCache: { at: number; worktreePs?: unknown; workerList?: unknown; remoteAgents: WorktreeAgentInfo[] } = { at: 0, remoteAgents: [] }
  const orcaBotsDir = deps.orcaBotsDir ?? join(homedir(), '.orca', 'bots')
  let botAvatarCatalog: Awaited<ReturnType<typeof readBotAvatarCatalog>> = { knownFolders: new Set(), byFolder: new Map<string, BotAvatarMetadata>() }
  let boardCacheFlight: Promise<void> | undefined
  function awaitBoardState(): BoardWindowState {
    return { visible: false, drawerState: 'tucked' as const, pinned: false, handleArmed: false, width: 0, height: 0, dockMode: 'horizontal', directionByMode: { horizontal: 'lr', vertical: 'lr' }, bounds: null }
  }
  function boardCacheFresh(maxAge: number) {
    return boardCache.worktreePs !== undefined && boardCache.workerList !== undefined && now() - boardCache.at <= maxAge
  }
  async function refreshBoardCache(maxAge = 9999): Promise<void> {
    if (boardCacheFlight || boardCacheFresh(maxAge)) return boardCacheFlight ?? Promise.resolve()
    boardCacheFlight = (async () => {
      try {
        const cli = kernel.resolveCli()
        const execute = deps.execBoardJson ?? runOrcaJson
        const [worktreePs, workerList, avatars] = await Promise.all([
          readBoardWorktreePs(cli, signal, execute).catch(() => undefined),
          execute(cli, ['orchestration', 'worker-list', '--limit', '100', '--json'], 8_000, signal).catch(() => undefined),
          readBotAvatarCatalog(orcaBotsDir).catch(() => ({ knownFolders: new Set<string>(), byFolder: new Map() }))
        ])
        if (signal.aborted) return
        const remoteAgents = parseWorktreePsAgents(worktreePs).filter(agent => agent.hostId && agent.hostId !== 'local')
        const remoteChanged = JSON.stringify(remoteAgents) !== JSON.stringify(boardCache.remoteAgents)
        if (JSON.stringify([worktreePs, workerList]) !== JSON.stringify([boardCache.worktreePs, boardCache.workerList])) boardSnapshots.clear()
        boardCache = { at: now(), worktreePs, workerList, remoteAgents }
        const avatarsChanged = JSON.stringify([...botAvatarCatalog.byFolder]) !== JSON.stringify([...avatars.byFolder])
        botAvatarCatalog = avatars
        if (avatarsChanged) boardSnapshots.clear()
        if (remoteChanged) {
          hostRevision++
          if (!hostRefresh) publish()
        }
      } finally { boardCacheFlight = undefined }
    })()
    return boardCacheFlight
  }
  let boardQuery: BoardQuery = { scope: 'active' }
  let lastBoardSignature = ''
  let boardRows: BoardTopologyInput['ledger'] | undefined
  let boardRowsAt = 0
  type BoardSnapshot = ReturnType<typeof buildBoardTopology>
  const boardSnapshots = new Map<string, { snapshot: BoardSnapshot; signature: string }>()
  let boardTrees = new Map<string, BoardSnapshot['managedWorktrees'][number]>()
  let boardBots = new Map<string, BoardSnapshot['bots'][number]>()
  function boardSnapshot() {
    const key = JSON.stringify(boardQuery)
    const cached = boardSnapshots.get(key)
    if (cached) return cached
    if (!boardRows) {
      boardRowsAt = now()
      boardRows = ledger.filter(row => row.liveState !== 'offline' && !row.botChatClosed)
        .map(row => ({ ...toSessionRow(row), workspaceId: row.workspaceId, workspacePath: row.workspacePath }))
    }
    const snapshot = buildBoardTopology({ ...boardQuery, ledger: boardRows,
      workspaces: mergedWorkspaces(), settings: { ...globalSettings, maxContextTokens: config.maxContextTokens, maxTurnsInterval: config.maxTurnsInterval },
      worktreePs: boardCache.worktreePs, workerList: boardCache.workerList, generatedAt: boardRowsAt
    })
    for (const bot of snapshot.bots) {
      const folder = bot.botFolder?.replace(/\\/g, '/').split('/').filter(Boolean).at(-1)
      const avatar = (folder && botAvatarCatalog.byFolder.get(folder)) || [...botAvatarCatalog.byFolder.values()].find(item => item.name === bot.botName)
      if (!avatar) continue
      bot.avatarUrl = avatar.avatarUrl ?? null
      bot.mascotId = avatar.mascotId
      bot.avatarColor = avatar.color
      bot.avatarOutfit = avatar.outfit
      if (avatar.revision !== undefined) bot.avatarRevision = avatar.revision
    }
    snapshot.tpsGaugeMax = globalSettings.tpsGaugeMax
    snapshot.refetchHotMultiplier = globalSettings.refetchHotMultiplier
    // Elapsed times advance locally. Only a changed deadline needs a refresh.
    const signature = JSON.stringify({ ...snapshot, generatedAt: undefined, windowState: undefined,
      sessions: snapshot.sessions.map(({ idleMs, updatedAt, ...row }) => ({ ...row,
        deadline: row.boardStatus === 'waiting_idle' ? Math.round((snapshot.generatedAt + row.idleRequiredMs - idleMs) / 1000) : undefined })) })
    if (boardSnapshots.size >= 4) boardSnapshots.clear()
    const result = { snapshot, signature }
    boardSnapshots.set(key, result)
    return result
  }
  function publishBoard(): void {
    if (signal.aborted || boardWindowState.drawerState !== 'expanded') return
    const { signature } = boardSnapshot()
    if (lastBoardSignature === signature) return
    lastBoardSignature = signature
    bridge.events.emit('board.changed', { revision: ++boardChangedRevision, windowState: boardWindowState })
  }
  function validViewport(value?: BoardViewport): value is BoardViewport {
    return Boolean(value && [value.scale, value.panX, value.panY].every(Number.isFinite) && value.scale >= 0.42 && value.scale <= 1.65 &&
      Math.abs(value.panX) < 1e7 && Math.abs(value.panY) < 1e7)
  }
  let boardPersistence = Promise.resolve()
  function persistBoardState() {
    const state = boardWindowState
    boardPersistence = boardPersistence.then(() => orca.storage.set(STORAGE_BOARD, state as unknown as JsonValue))
      .catch(error => logError('看板窗口设置保存', error))
    return boardPersistence
  }
  const floatingHttp = createFloatingHttpServer({
    ...bridge,
    botAvatarDir: orcaBotsDir,
    getKnownBotFolders: () => botAvatarCatalog.knownFolders,
    port: deps.floatingHttpPort,
    signal,
    getWindowState: () => windowState,
    onClientReady: broadcastPresentation,
    shouldFreezeSse: () => globalSettings.freezeWhenHidden && Boolean(windowState.hwnd) && !windowState.visible && !boardWindowState.visible,
    log: message => orca.log(message)
  })
  const windowHost = createWindowHost({
    getLaunchUrl: () => floatingHttp.launchUrl,
    getBoardState: () => boardWindowState,
    runtime: deps.windowRuntime,
    dataDir: deps.windowDataDir,
    log: message => orca.log(message)
  })
  const floating = deps.floating ?? windowHost.floating
  const boardWindow = deps.boardWindow ?? windowHost.board
  const presentation = () => ({
    epoch: boardEpoch,
    windowState: boardWindowState,
    globalSettings,
    boardPresentation: {
      visible: boardWindowState.visible,
      dockMode: boardWindowState.dockMode ?? 'horizontal',
      pinned: boardWindowState.pinned
    },
    oceanSettings: {
      boardOceanEnabled: globalSettings.boardOceanEnabled,
      boardOceanLayout: globalSettings.boardOceanLayout,
      boardOceanTempo: globalSettings.boardOceanTempo,
      boardOceanTone: globalSettings.boardOceanTone,
      boardOceanFps: globalSettings.boardOceanFps,
      lowPowerRender: globalSettings.lowPowerRender
    },
    revision: boardRevision
  })
  function broadcastPresentation() {
    bridge.events.emit('board.presentation', presentation())
  }
  function pushPresentation() {
    boardRevision++
    broadcastPresentation()
  }
  boardWindow.onEvent(next => {
    const prefsChanged = boardWindowState.pinned !== next.pinned || boardWindowState.width !== next.width ||
      boardWindowState.height !== next.height || boardWindowState.dockMode !== next.dockMode ||
      JSON.stringify(boardWindowState.bounds) !== JSON.stringify(next.bounds)
    const presentationChanged = boardWindowState.pinned !== next.pinned || boardWindowState.dockMode !== next.dockMode || boardWindowState.visible !== next.visible
    const changed = boardWindowState.drawerState !== next.drawerState || boardWindowState.visible !== next.visible
    boardWindowState = next
    if (changed || presentationChanged) pushPresentation()
    if (prefsChanged || changed) void persistBoardState()
    publishBoard()
  })
  async function configureBoardHotkey() {
    if (signal.aborted || !boardWindow.setHotkey || (!deps.boardWindow && (deps.panelBridge || deps.floating) && !deps.windowDataDir)) return
    await boardWindow.setHotkey(globalSettings.boardShortcut, boardWindowState.pinned, boardWindowState.dockMode ?? 'horizontal', boardWindowState.width ?? 0, boardWindowState.height ?? 0)
  }
  let botSyncStatus: BotSyncStatus = { syncedBots: 0, totalBots: 0, watching: false, lastError: null, cleanedBots: 0, lastCleanedAt: null }
  let committedBotText: string | null | undefined
  let soulCleanupChain: Promise<unknown> = Promise.resolve()
  function enqueueSoulCleanup<T>(work: () => Promise<T>): Promise<T> {
    const next = soulCleanupChain.then(work, work)
    soulCleanupChain = next.catch(() => {})
    return next
  }
  function publishBotSync(next: BotSyncStatus) {
    if (signal.aborted || JSON.stringify(botSyncStatus) === JSON.stringify(next)) return
    botSyncStatus = next
    updateStatus()
    bridge.events.emit('dispatch.botSync.changed', next)
  }
  const botSync = createBotSync(orcaBotsDir, () => committedBotText ?? null, publishBotSync)
  function liveRoutingOptions() {
    return catalog.source === 'live' && catalog.catalogVersion === LIVE_KERNEL_CATALOG_VERSION && catalog.agents.length
      ? { catalog, enforceLiveCatalog: true }
      : undefined
  }
  function syncBots(next: DispatchConfig) {
    return enqueueSoulCleanup(async () => {
      const { enabled, includeRouting, text } = next.botInjection
      committedBotText = enabled ? [text, includeRouting ? compileRoutingMatrix(next.routingRules, liveRoutingOptions()) : ''].filter(Boolean).join('\n\n') : null
      publishBotSync({ ...botSyncStatus, syncing: true })
      if (!enabled) {
        await botSync.clean()
        publishBotSync({ ...botSyncStatus, syncing: false, syncedBots: 0, cleanedBots: (botSyncStatus.cleanedBots ?? 0), lastCleanedAt: now() })
        return
      }
      await botSync.sync()
    })
  }
  async function cleanSoulBlocks(): Promise<BotSoulCleanupResult> {
    return enqueueSoulCleanup(async () => {
      committedBotText = null
      const wasEnabled = config.botInjection.enabled
      const result = await botSync.clean()
      if (wasEnabled) {
        const next = { ...config, botInjection: { ...config.botInjection, enabled: false } }
        config = next
        await orca.storage.set(STORAGE_BOT_INJECTION, next.botInjection as unknown as JsonValue).catch(error => {
          logError('SOUL.md 关闭注入持久化', error)
        })
        await orca.settings.set('enablePromptInjection', false).catch(() => {})
        bridge.events.emit('dispatch.config.changed', config)
      }
      publishBotSync({ syncedBots: 0, totalBots: result.scannedBots, watching: false, lastError: result.lastError, cleanedBots: result.cleanedBots, lastCleanedAt: now() })
      return { ok: result.lastError === null, ...result }
    })
  }

  let windowActions = Promise.resolve()
  let windowPersistence = Promise.resolve()

  function logError(action: string, error: unknown): void {
    orca.log(`omtc ${action}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }

  function buildStateSnapshot(): StateBroadcastPayload {
    return {
      revision,
      guardRevision,
      scanning,
      globalSettings,
      globalSettingsRevision,
      memorySummary: memoryManager.getSummary(),
      mcpHubSummary: mcpHubManager.getSummary()
    }
  }

  function persistMcpHub(): void {
    const payload = mcpHubManager.snapshotStorage()
    mcpHubPersistence = mcpHubPersistence.then(() => orca.storage.set(STORAGE_MCP_HUB, payload as unknown as JsonValue)).catch(error => {
      if (!signal.aborted) logError('MCP 共享中枢状态保存', error)
    })
  }

  function publishMcpHub(): void {
    if (signal.aborted) return
    const next = mcpHubManager.getState()
    if (lastPublishedMcpHubRef === next) return
    lastPublishedMcpHubRef = next
    bridge.events.emit('mcpHub.changed', next)
    emitStateBroadcast()
  }

  function persistMemory(): void {
    const payload = memoryManager.snapshotStorage()
    payload.history = payload.history.slice(-40)
    memoryPersistence = memoryPersistence.then(() => orca.storage.set(STORAGE_MEMORY, payload as unknown as JsonValue)).catch(error => {
      if (!signal.aborted) logError('内存治理状态保存', error)
    })
  }

  function publishMemory(): void {
    if (signal.aborted) return
    const next = memoryManager.getState()
    bridge.events.emit('memory.changed', next)
    emitStateBroadcast()
  }

  function emitStateBroadcast(): void {
    if (!signal.aborted) bridge.events.emit('state', buildStateSnapshot())
  }

  function updateWindowState(next: FloatingWindowSnapshot) {
    const normalized: FloatingWindowSnapshot = {
      ...floatingPrefs(next),
      connected: next.connected,
      hwnd: next.hwnd,
      visible: next.visible,
      iconic: next.iconic,
      maximized: next.maximized, focused: next.focused,
      settingsOpen: next.settingsOpen === true
    }
    if (signal.aborted || JSON.stringify(windowState) === JSON.stringify(normalized)) return
    const prevVisible = windowState.visible
    windowState = normalized
    floatingHttp.broadcastWindowState()
    if (prevVisible && !normalized.visible && normalized.hwnd) {
      bridge.events.emit('ui', { type: 'ui', event: 'visibility', visible: false })
    } else if (!prevVisible && normalized.visible) {
      bridge.events.emit('ui', { type: 'ui', event: 'visibility', visible: true })
      if (backgroundMemoryScanEnabled) scheduleMemoryScan()
      emitStateBroadcast()
      if (floatingHttp.consumeFrozenDirty()) {
        broadcastPresentation()
        bridge.events.emit('dispatch.changed', { revision: ++revision })
        bridge.events.emit('guard.changed', { revision: ++guardRevision })
        bridge.events.emit('memory.changed', memoryManager.getState())
        bridge.events.emit('mcpHub.changed', mcpHubManager.getState())
      }
    }
  }

  const unsubscribeWindow = floating.onEvent(event => {
    if (signal.aborted) return
    if (event.type === 'state') updateWindowState(event.snapshot)
    if (event.type === 'command' && event.cmd === 'refresh') {
      refresh()
      bridge.events.emit('dispatch.refresh.requested', { scanning })
    }
    if (event.type === 'command' && event.cmd === 'settings-toggle') {
      updateWindowState(event.snapshot)
      bridge.events.emit('ui', { type: 'ui', event: 'settings-toggle', open: event.open })
    }
    if (event.type === 'placement' || (event.type === 'command' && event.cmd === 'topmost')) {
      void persistWindow(event.type === 'placement' ? event.snapshot : { ...event.snapshot, topmost: event.topmost })
    }
  })

  function persistWindow(snapshot: FloatingWindowSnapshot) {
    if (signal.aborted) return
    windowPersistence = windowPersistence.then(async () => {
      await orca.storage.set(STORAGE_FLOATING, floatingPrefs(snapshot))
    }).catch(error => {
      if (!signal.aborted) logError('悬浮窗设置保存', error)
    })
  }

  async function ensureFloatingStarted() {
    await fastReady
    signal.throwIfAborted()
  }

  function windowAction(action: () => Promise<FloatingWindowSnapshot>, persist = true): Promise<FloatingWindowSnapshot> {
    const result = windowActions.then(async () => {
      await ensureFloatingStarted()
      const next = await action()
      signal.throwIfAborted()
      updateWindowState(next)
      if (persist) void persistWindow(next)
      signal.throwIfAborted()
      return floatingHttp.windowState()
    })
    windowActions = result.then(() => {}, () => {})
    return result
  }

  function updateStatus(): void {
    let running = 0
    for (const row of ledger) {
      if (row.botChatClosed || row.liveState === 'offline') continue
      if (row.isActivelyRunning || row.liveState === 'working' || row.liveState === 'blocked') running++
    }
    const boardText = String(running)
    if (boardStatusKey !== boardText && orca.host.has('statusBar.update')) {
      boardStatusKey = boardText
      void orca.host.call('statusBar.update', { id: 'dispatch-board', icon: 'activity', text: boardText, tone: 'neutral', tooltip: `${running} 运行会话` }).catch(error => {
        if (boardStatusKey === boardText) boardStatusKey = ''
        if (!signal.aborted) logError('statusBar.update', error)
      })
    }
    let highest: LedgerSession | undefined
    let highestRatio = -1
    const candidates = focus?.terminals.flatMap(terminal => {
      const row = byTerminal.get(terminal.id)
      return row ? [row] : []
    }) ?? []
    if (!candidates.length && focus?.workspaceId) {
      candidates.push(...ledger.filter(row => row.running && row.workspaceId === focus?.workspaceId))
    }
    for (const row of candidates) {
      if (row.waterlineRatio <= highestRatio) continue
      highest = row
      highestRatio = row.waterlineRatio
    }
    const status = floatingProgressVisible
      ? { text: 'omtc · 正在唤起悬浮窗…', tone: 'neutral' as const }
      : statusLine(highest, config)
    const activeCount = activeNeedsCompactCount()
    const tooltip = `${status.text} · 活跃待压缩 ${activeCount} · ${globalSettings.historyWindowDays}天历史高水位 ${summary.overThresholdCount} · ` + compactAgents.map(agent => { const rule = rules()[agent]; return `${agent} ${rule.enabled ? tokenLabel(rule.maxContextTokens) + ' / ' + rule.maxTurnsInterval + '轮' : '已关闭'}` }).join(' · ') + ` · ${config.autoCompactEnabled ? '自动 /compact 开启' : '自动 /compact 关闭'}` + (config.botInjection.enabled ? ' · Bot 已同步 ' + botSyncStatus.syncedBots + '/' + botSyncStatus.totalBots : ' · Bot 注入已关闭') + (botSyncStatus.lastError ? ' · ' + botSyncStatus.lastError : '')
    const key = `${activeCount}|${tooltip}`
    if (key !== statusKey && orca.host.has('statusBar.update')) {
      statusKey = key
      void orca.host.call('statusBar.update', { id: 'dispatch-guard', icon: 'gauge', text: String(activeCount), tone: status.tone, tooltip }).catch(error => {
        if (!signal.aborted) logError('statusBar.update', error)
        if (statusKey === key) statusKey = ''
      })
    }
  }

  function bindTerminals(): void {
    const sessionsById = new Map<string, LedgerSession | null>()
    byOrcaSessionId = new Map()
    for (const row of ledger) {
      const id = row.sessionId.toLowerCase()
      sessionsById.set(id, sessionsById.has(id) ? null : row)
      if (row.orcaSessionId) {
        const orcaId = row.orcaSessionId.toLowerCase()
        if (!row.hostId || row.hostId === 'local' || !byOrcaSessionId.has(orcaId)) byOrcaSessionId.set(orcaId, row)
      }
    }

    const bindings = new Map<string, Binding>(observed)
    const focusedIds = new Set(focus?.terminals.map(terminal => terminal.id))
    for (const agent of hostAgents) {
      const focused = focusedIds.has(agent.terminalId)
      if (!agent.terminalId || (!focused && !agent.workspaceId) || !agent.sessionId) continue
      if (!bindings.has(agent.terminalId)) {
        bindings.set(agent.terminalId, {
          sessionId: agent.sessionId,
          agent: agent.agent ?? undefined,
          workspaceId: agent.workspaceId ?? focus?.workspaceId ?? null,
          hostId: agent.hostId ?? null
        })
      }
    }

    byTerminal = new Map()
    for (const [terminal, binding] of bindings) {
      const linkedId = observedLinks.get(binding.sessionId.toLowerCase())?.orcaSessionId
      const match = (binding.agent ? byKey.get(sessionKey(binding.agent, binding.sessionId)) : undefined) ??
        sessionsById.get(binding.sessionId.toLowerCase()) ??
        (linkedId ? byOrcaSessionId.get(linkedId.toLowerCase()) : undefined)
      if (match && !match.botName && match.liveKind !== 'chat' &&
          (!binding.workspaceId || !match.workspaceId || binding.workspaceId === match.workspaceId) &&
          (!binding.hostId || !match.hostId || binding.hostId === match.hostId)) {
        byTerminal.set(terminal, match)
        if (!match.terminalId) match.terminalId = terminal
        if (!match.liveKind) match.liveKind = 'terminal'
        match.running = true
      }
    }

    if (!focus?.workspaceId && !hostAgents.some(agent => agent.workspaceId)) return
    for (const agent of hostAgents) {
      const focused = focusedIds.has(agent.terminalId)
      if (!agent.terminalId || (!focused && !agent.workspaceId) || !agent.agent || bindings.has(agent.terminalId)) continue
      const peers = hostAgents.filter(peer => peer.agent === agent.agent && peer.terminalId &&
        (focusedIds.has(peer.terminalId) || Boolean(peer.workspaceId)) &&
        peer.workspaceId === agent.workspaceId && peer.hostId === agent.hostId)
      const possible = ledger.filter(row => row.running && row.liveKind === 'terminal' &&
        row.agent === agent.agent && row.workspaceId === agent.workspaceId && row.hostId === agent.hostId)
      if (peers.length === 1 && possible.length === 1) {
        byTerminal.set(agent.terminalId, possible[0])
      }
    }
  }

  function mergeLiveAgents(): LiveAgentInfo[] {
    const merged = new Map<string, LiveAgentInfo>()
    const remoteAliases = new Map<string, string>()
    for (const item of [...cliLiveAgents, ...boardCache.remoteAgents]) {
      const id = item.orcaSessionId ?? extractOrcaSessionIdFromPaneKey(item.paneKey)
      if (!id) continue
      const key = hostSessionKey(id, item.hostId)
      merged.set(key, item)
      if (item.nativeId && item.hostId && item.hostId !== 'local') {
        remoteAliases.set(hostSessionKey(item.nativeId, item.hostId), key)
      }
    }
    for (const ha of hostAgents) {
      const remote = Boolean(ha.hostId && ha.hostId !== 'local')
      const nativeId = ha.sessionId || undefined
      const observedLink = nativeId ? observedLinks.get(nativeId.toLowerCase()) : undefined
      const link = !remote || observedLink?.hostId === ha.hostId ? observedLink : undefined
      const orcaSessionId = link?.orcaSessionId ?? (remote ? ha.orcaSessionId ?? null : null)
      const id = orcaSessionId ?? (remote ? nativeId : undefined)
      if (!id && !ha.terminalId) continue
      const session = id ? hostSessionKey(id, ha.hostId ?? link?.hostId) : `${ha.hostId ?? ''}:terminal:${ha.terminalId}`
      const key = remoteAliases.get(session) ?? (remote ? session
        : link ? hostSessionKey(link.orcaSessionId, link.hostId) : `${ha.hostId ?? ''}:terminal:${ha.terminalId}`)
      const kind = link?.kind ?? (ha.terminalId ? 'terminal' : 'chat')
      const terminalId = kind === 'terminal' ? ha.terminalId : null
      const existing = merged.get(key)
      if (existing) {
        if (existing.kind === 'terminal' && (!existing.terminalId && terminalId || !existing.workspaceId && ha.workspaceId || !existing.hostId && ha.hostId)) {
          merged.set(key, { ...existing, terminalId: existing.terminalId ?? terminalId,
            workspaceId: existing.workspaceId ?? ha.workspaceId ?? null, hostId: existing.hostId ?? ha.hostId ?? null })
        }
        continue
      }
      const hostWorkspace = workspaces.find(workspace => workspace.id === ha.workspaceId && workspace.hostId === ha.hostId)
      merged.set(key, {
        orcaSessionId,
        nativeId,
        hostId: link?.hostId ?? ha.hostId ?? null,
        workspaceId: link?.workspaceId ?? ha.workspaceId ?? null,
        kind,
        agent: ha.agent ?? 'unknown',
        state: ha.state,
        worktreeId: link?.workspaceId ?? ha.workspaceId ?? (remote ? null : focus?.workspaceId ?? null),
        workspace: hostWorkspace?.name ?? hostWorkspace?.path ?? (remote ? null : focus?.displayName ?? null),
        ...(remote && hostWorkspace?.path ? { workspacePath: hostWorkspace.path } : {}),
        paneKey: null,
        terminalId,
        title: ha.title,
        updatedAt: ha.stateStartedAt || 0
      })
    }
    for (const [key, agent] of eventLiveAgents) {
      if (!isFreshActivity(agent.updatedAt)) continue
      const existing = merged.get(key)
      if (!existing || existing.updatedAt <= agent.updatedAt) merged.set(key, { ...existing, ...agent })
    }
    // Remote sessions discovered via `orca agent list --environment <env>` / `worktree ps --environment`.
    for (const agent of remoteFleet.agents) {
      const id = agent.orcaSessionId ?? agent.terminalId ?? agent.nativeId
      if (!id) continue
      const key = hostSessionKey(id, agent.hostId)
      if (!merged.has(key)) merged.set(key, agent)
    }
    return [...merged.values()]
  }

  function publish(force = false): void {
    if (signal.aborted) return
    if (floatingTogglesPending > 0) {
      pendingPublication = force || !!pendingPublication
      return
    }
    const tuple = `${measurementsRevision}:${hostRevision}:${rulesRevision}:${globalSettingsRevision}`
    if (!force && lastPublishedTuple === tuple) {
      reconcileIdleGates()
      void refreshRemoteFleet()
      return
    }
    lastPublishedTuple = tuple
    ledger = assembleLedger(
      history,
      mergedWorkspaces(),
      audit.raw,
      audit.indexes,
      mergeLiveAgents(),
      { ...config, minTurnsContextFloor: globalSettings.minTurnsContextFloorK * 1000 },
      observedLinks,
      botChats,
      remoteFleet.environments
    )
    byKey = new Map(ledger.map(row => [row.key, row]))
    boardRows = undefined
    boardSnapshots.clear()
    bindTerminals()
    trackActivity()
    summary = summarize(ledger)
    updateStatus()
    bridge.events.emit('dispatch.changed', { revision: ++revision })
    bridge.events.emit('guard.changed', { revision: ++guardRevision })
    if (boardWindowState.drawerState === 'expanded') {
      publishBoard()
      void refreshBoardCache().then(publishBoard).catch(() => {})
    }
    emitStateBroadcast()
    if (!scanning) reconcileIdleGates()
    void refreshRemoteFleet()
    void inspectExternalConfigsIfDue()
  }

  function mergedWorkspaces(): HostResult<'workspace.list'>['workspaces'] {
    const merged = new Map<string, HostResult<'workspace.list'>['workspaces'][number]>()
    for (const agent of remoteFleet.agents) {
      if (!agent.workspaceId) continue
      const key = `${agent.hostId ?? 'local'}|${agent.workspaceId}`
      if (!workspaces.some(ws => ws.hostId === agent.hostId && ws.id === agent.workspaceId) && !merged.has(key)) {
        merged.set(key, { id: agent.workspaceId, name: agent.workspace ?? agent.workspaceId, path: agent.workspacePath ?? '', branch: null, kind: 'worktree', hostId: agent.hostId ?? null } as HostResult<'workspace.list'>['workspaces'][number])
      }
    }
    for (const ws of remoteFleet.workspaces) merged.set(`${ws.hostId ?? 'local'}|${ws.id}`, ws)
    // Host API workspace.list remains the primary source for local window metadata and jumps.
    for (const ws of workspaces) merged.set(`${ws.hostId ?? 'local'}|${ws.id}`, ws)
    return [...merged.values()]
  }

  function monitorRemoteRefreshInterval(): number {
    return boardWindowState.drawerState === 'expanded' || windowState.visible ? VISIBLE_REMOTE_REFRESH_MS : HIDDEN_REMOTE_REFRESH_MS
  }

  function remoteDiscoveryTargets(): Map<string, string[]> {
    const targets = new Map<string, string[]>()
    for (const hostId of remoteFleet.environments.keys()) targets.set(hostId, [])
    for (const workspace of workspaces) {
      if (!workspace.hostId || workspace.hostId === 'local') continue
      if (!targets.has(workspace.hostId)) targets.set(workspace.hostId, [])
    }
    for (const agent of boardCache.remoteAgents) {
      if (agent.hostId && agent.hostId !== 'local' && !targets.has(agent.hostId)) targets.set(agent.hostId, [])
    }
    return targets
  }

  function knownRemoteHostIds(): string[] {
    const ids = new Set<string>()
    for (const workspace of workspaces) if (workspace.hostId && workspace.hostId !== 'local') ids.add(workspace.hostId)
    for (const agent of boardCache.remoteAgents) if (agent.hostId && agent.hostId !== 'local') ids.add(agent.hostId)
    return [...ids]
  }

  function refreshRemoteFleet(force = false): Promise<void> {
    if (signal.aborted) return Promise.resolve()
    if (remoteFleetFlight) return remoteFleetFlight
    const at = now()
    if (!force && at < remoteFleetNextAt) return Promise.resolve()
    remoteFleetNextAt = at + monitorRemoteRefreshInterval()
    const collect = deps.collectRemoteFleet ?? discoverRemoteFleet
    remoteFleetFlight = (async () => {
      try {
        const next = await Promise.resolve().then(() => collect({
          signal,
          timeoutMs: 8_000,
          hostIds: knownRemoteHostIds(),
          now,
          onFailure: (hostId, reason) => {
            if (signal.aborted || now() - lastRemoteFleetFailureLogAt < 60_000) return
            lastRemoteFleetFailureLogAt = now()
            logError('远程环境 CLI 发现', new Error(`${hostId}: ${reason}`))
          }
        })).catch((error): RemoteFleetSnapshot => ({
          workspaces: [], agents: [], environments: new Map(),
          failedHosts: new Set(['*']), fetchedAt: now()
        }))
        if (signal.aborted) return
        const failed = next.failedHosts.has('*') && next.environments.size === 0 && next.workspaces.length === 0
        if (!failed) {
          // Preserve previous environment mappings for hosts temporarily missing from a partial response.
          const mergedEnvs = new Map(remoteFleet.environments)
          for (const [key, value] of next.environments) mergedEnvs.set(key, value)
          remoteFleet = { ...next, environments: mergedEnvs }
          remoteFleetNextAt = now() + (next.failedHosts.size
            ? Math.min(REMOTE_FLEET_FAILURE_BACKOFF_MS, monitorRemoteRefreshInterval() * 2)
            : monitorRemoteRefreshInterval())
        } else {
          // On total discovery failure, retain the last good snapshot and back off for 60s.
          remoteFleetNextAt = now() + REMOTE_FLEET_FAILURE_BACKOFF_MS
        }
        hostRevision++
        publish()
      } catch (error) {
        remoteFleetNextAt = now() + REMOTE_FLEET_FAILURE_BACKOFF_MS
        if (!signal.aborted && now() - lastRemoteFleetFailureLogAt >= 60_000) {
          lastRemoteFleetFailureLogAt = now()
          logError('远程环境刷新', error)
        }
      } finally {
        remoteFleetFlight = undefined
      }
    })()
    return remoteFleetFlight
  }

  async function inspectExternalConfigsIfDue(force = false): Promise<void> {
    const at = now()
    if (!force && at - lastExternalConfigInspectAt < EXTERNAL_CONFIG_INSPECT_TTL_MS) return
    lastExternalConfigInspectAt = at
    try {
      const paths = deps.externalConfigPaths ?? {}
      const home = deps.analysisHome
      const warnings = await inspectExternalCompactConfigs({
        ...(home ? { homeDir: home } : {}),
        ...(paths.claudeSettings ? { claudeSettingsPath: paths.claudeSettings } : {}),
        ...(paths.magpieSettings ? { magpieSettingsPath: paths.magpieSettings } : {}),
        codexConfigPath: paths.codexConfig ?? codexConfigPath,
        codexRuleLimit: rules().codex.maxContextTokens
      })
      if (signal.aborted) return
      const fingerprint = externalConfigFingerprint(warnings)
      const changed = JSON.stringify(warnings) !== JSON.stringify(externalConfigWarnings)
      externalConfigWarnings = warnings
      if (changed) bridge.events.emit('guard.changed', { revision: ++guardRevision })
      if (fingerprint && fingerprint !== externalConfigFingerprintValue) {
        externalConfigFingerprintValue = fingerprint
        if (orca.host.has('notifications.show')) {
          void orca.host.call('notifications.show', {
            title: 'omtc · 外部 1M 压缩配置只读巡检',
            body: `检出 ${warnings.length} 项高窗口外部配置，OMTC 已按 150k 绝对阈值独立兜底，未修改外部配置`
          }).catch(() => {})
        }
      }
      if (!fingerprint) externalConfigFingerprintValue = ''
    } catch (error) {
      if (!signal.aborted) logError('外部压缩配置只读巡检', error)
    }
  }

  function applyConfig(next: DispatchConfig, syncRefreshed = false): void {
    const changed = JSON.stringify(config) !== JSON.stringify(next)
    if (changed) {
      config = next
      rulesRevision++
    }
    if (changed || syncRefreshed) publish(syncRefreshed)
    if (changed) bridge.events.emit('dispatch.config.changed', config)
  }

  function rules(): CompactRulesByAgent { return config.compactRulesByAgent! }
  function desiredNative(next = config): boolean {
    const rule = next.compactRulesByAgent!.codex
    return next.autoCompactEnabled && rule.enabled && rule.syncNativeConfig && !rule.idleGateEnabled
  }
  function nativeSignature(next: DispatchConfig): string {
    return JSON.stringify([desiredNative(next), next.compactRulesByAgent!.codex.maxContextTokens])
  }
  function nativeState(): GuardState['codexEngineSync'] {
    const rule = rules().codex
    const yielded = rule.idleGateEnabled && config.autoCompactEnabled && rule.enabled && rule.syncNativeConfig
    return { enabled: desiredNative(), requested: rule.syncNativeConfig, operation: codexOperation, ...codexSync, configPath: codexConfigPath, ...(yielded ? { yielded: true } : {}) }
  }
  function advanceEpochs(previous: DispatchConfig, next: DispatchConfig): void {
    if (previous.autoCompactEnabled !== next.autoCompactEnabled) masterEpoch++
    const masterArmed = !previous.autoCompactEnabled && next.autoCompactEnabled
    for (const agent of compactAgents) {
      const before = previous.compactRulesByAgent![agent]
      const after = next.compactRulesByAgent![agent]
      if (JSON.stringify(before) !== JSON.stringify(after)) ruleEpoch[agent]++
      if (masterArmed || (!before.enabled && after.enabled) || (after.idleGateEnabled &&
        (!before.idleGateEnabled || before.idleGateMinutes !== after.idleGateMinutes ||
          before.maxContextTokens !== after.maxContextTokens || before.maxTurnsInterval !== after.maxTurnsInterval))) {
        idleArmedAtByAgent[agent] = now()
      }
    }
  }

  async function inspectManagedCodex(): Promise<CodexSyncResult | undefined> {
    if (codexManaged?.path !== codexConfigPath) return
    const current = await inspectCodexAutoCompactLimit(codexConfigPath)
    if (signal.aborted || current === codexManaged.lastWrittenLimit) return
    codexManaged = null
    codexOperation = 'none'
    const change = current === null ? '已被外部删除' : '已被外部修改'
    codexSync = { synced: false, configuredLimit: null, error: 'Codex 阈值' + change + '，已释放 omtc 管理权；重新开启同步可应用规则' }
    await orca.storage.delete(STORAGE_CODEX_MANAGED)
    return codexSync
  }

  function pollManagedCodex(): void {
    if (!codexManaged || now() - lastCodexInspectionAt < 30_000) return
    lastCodexInspectionAt = now()
    void queueSettings(async () => {
      if (signal.aborted) return
      const previous = codexSync
      try { await inspectManagedCodex() }
      catch (error) { if (!signal.aborted) logError('检查 Codex 托管阈值', error) }
      if (previous !== codexSync) publish(true)
    })
  }

  async function syncGlobalGuardShowWaiting(value: boolean, persistStorage = true): Promise<void> {
    if (globalSettings.guardShowWaiting === value) return
    globalSettings = normalizeGlobalSettings({ ...globalSettings, guardShowWaiting: value }, globalSettings)
    globalSettingsRevision++
    if (persistStorage) {
      await orca.storage.set(STORAGE_GLOBAL_SETTINGS, globalSettings as unknown as JsonValue).catch(error => {
        if (!signal.aborted) logError('全局设置同步保存', error)
      })
    }
    bridge.events.emit('settings.changed', {
      globalSettings,
      globalSettingsRevision,
      memorySummary: memoryManager.getSummary(),
      mcpHubSummary: mcpHubManager.getSummary()
    })
  }

  async function applyGlobalSettings(
    nextInput: unknown,
    options?: { syncHostSetting?: boolean }
  ): Promise<GlobalSettingsResult> {
    const previous = globalSettings
    const next = normalizeGlobalSettings(nextInput, previous)
    if (JSON.stringify(previous) === JSON.stringify(next)) {
      return {
        globalSettings,
        globalSettingsRevision,
        memorySummary: memoryManager.getSummary(),
        mcpHubSummary: mcpHubManager.getSummary()
      }
    }
    await orca.storage.set(STORAGE_GLOBAL_SETTINGS, next as unknown as JsonValue)
    globalSettings = next
    globalSettingsRevision++
    pushPresentation()
    if (previous.boardShortcut !== next.boardShortcut) await configureBoardHotkey().catch(error => logError('看板快捷键', error))

    if (previous.guardShowWaiting !== next.guardShowWaiting) {
      config = { ...config, guardShowWaiting: next.guardShowWaiting }
      rulesRevision++
      bridge.events.emit('dispatch.config.changed', config)
      if (options?.syncHostSetting !== false) {
        await orca.settings.set('guardShowWaiting', next.guardShowWaiting).catch(error => {
          if (!signal.aborted) logError('guardShowWaiting 同步', error)
        })
      }
    }

    if (previous.bootDormantSkipHours !== next.bootDormantSkipHours) {
      const skipWindowMs = next.bootDormantSkipHours * 3_600_000
      for (const [key, persisted] of bootObservedPersisted) {
        const row = byKey.get(key)
        if (!row) continue
        if (persisted < workerBootAt - skipWindowMs && !lastLiveEvidenceAt.has(key)) {
          dormantAtBoot.set(key, persisted)
        } else if (lastLiveEvidenceAt.has(key)) {
          dormantAtBoot.delete(key)
        }
      }
    }

    if (previous.minTurnsContextFloorK !== next.minTurnsContextFloorK ||
        previous.compactCooldownMinutes !== next.compactCooldownMinutes ||
        previous.compactCooldownTurns !== next.compactCooldownTurns) {
      rulesRevision++
    }

    if (previous.freezeWhenHidden && !next.freezeWhenHidden && floatingHttp.consumeFrozenDirty()) {
      broadcastPresentation()
      bridge.events.emit('dispatch.changed', { revision: ++revision })
      bridge.events.emit('guard.changed', { revision: ++guardRevision })
      bridge.events.emit('memory.changed', memoryManager.getState())
      bridge.events.emit('mcpHub.changed', mcpHubManager.getState())
    }

    if (previous.historyWindowDays !== next.historyWindowDays) {
      files.invalidateDiscovery?.()
      void startScan(true)
    } else if (previous.activePollSec !== next.activePollSec || previous.idlePollSec !== next.idlePollSec) {
      if (!scanning) {
        clearTimeout(scanTimer)
        scanAt = Infinity
        scheduleScan(scanIntervalMs(ledger, false, {
          activeMs: next.activePollSec * 1000,
          idleMs: next.idlePollSec * 1000
        }))
      }
    }
    if (previous.memoryScanIntervalSec !== next.memoryScanIntervalSec ||
        previous.memoryAutoT0Enabled !== next.memoryAutoT0Enabled ||
        previous.memoryAutoT1Enabled !== next.memoryAutoT1Enabled ||
        previous.memoryAutoT1ThresholdPct !== next.memoryAutoT1ThresholdPct ||
        previous.freezeWhenHidden !== next.freezeWhenHidden) {
      rescheduleMemoryTimer()
    }

    if (previous.memoryAutoT1ThresholdPct !== next.memoryAutoT1ThresholdPct) {
      bridge.events.emit('memory.changed', memoryManager.getState())
    }
    if (
      previous.mcpHubEnabled !== next.mcpHubEnabled ||
      previous.mcpHubAutoTakeover !== next.mcpHubAutoTakeover ||
      previous.mcpHubPort !== next.mcpHubPort ||
      previous.mcpHubIdleMinutes !== next.mcpHubIdleMinutes
    ) {
      await mcpHubManager.handleSettingsChanged(previous, next, signal).catch(error => {
        if (!signal.aborted) logError('MCP 共享中枢配置联动', error)
      })
      persistMcpHub()
      publishMcpHub()
    }
    const settingsResult: GlobalSettingsResult = {
      globalSettings,
      globalSettingsRevision,
      memorySummary: memoryManager.getSummary(),
      mcpHubSummary: mcpHubManager.getSummary()
    }
    bridge.events.emit('settings.changed', settingsResult)
    return settingsResult
  }

  async function syncCodexEngine(next: DispatchConfig): Promise<CodexSyncResult> {
    codexOperation = 'none'
    try {
      const released = await inspectManagedCodex()
      if (released) return released
      if (codexManaged && codexManaged.path !== codexConfigPath) {
        const old = codexManaged
        const result = await clearCodexAutoCompactLimit(old.path, old.lastWrittenLimit)
        if (!result.synced && await inspectCodexAutoCompactLimit(old.path) === old.lastWrittenLimit) return result
        await orca.storage.delete(STORAGE_CODEX_MANAGED)
        codexManaged = null
      }
      if (desiredNative(next)) {
        if (signal.aborted) return { synced: false, configuredLimit: null }
        codexOperation = 'write'
        const result = await writeCodexAutoCompactLimit(codexConfigPath, next.compactRulesByAgent!.codex.maxContextTokens, codexManaged?.lastWrittenLimit)
        if (result.synced && result.configuredLimit !== null) {
          const managed = { path: codexConfigPath, lastWrittenLimit: result.configuredLimit }
          // Retain in-memory ownership if persisting it fails, so shutdown/retry can reconcile.
          codexManaged = managed
          lastCodexInspectionAt = now()
          await orca.storage.set(STORAGE_CODEX_MANAGED, managed)
        }
        if (!result.synced) codexOperation = 'none'
        return result
      }
      if (codexManaged?.path !== codexConfigPath) return { synced: false, configuredLimit: null }
      codexOperation = 'clear'
      const result = await clearCodexAutoCompactLimit(codexConfigPath, codexManaged.lastWrittenLimit)
      if (result.synced) {
        await orca.storage.delete(STORAGE_CODEX_MANAGED)
        codexManaged = null
      }
      if (!result.synced) codexOperation = 'none'
      return result
    } catch (error) {
      codexOperation = 'none'
      return { synced: false, configuredLimit: null, error: error instanceof Error ? error.message : String(error) }
    }
  }

  async function applySettingsConfig(next: DispatchConfig, forceSync = false, persist?: () => Promise<void>): Promise<void> {
    if (guardInitializationError) throw guardInitializationError
    const nextRules = next.compactRulesByAgent ?? rules()
    next = { ...next, compactRulesByAgent: nextRules, syncCodexAutoCompactLimit: nextRules.codex.syncNativeConfig }
    const previous = config
    const sync = forceSync || nativeSignature(next) !== nativeSignature(previous)
    const changed = JSON.stringify(previous) !== JSON.stringify(next)
    advanceEpochs(previous, next)
    // Revoke effects before any disk/settings/native I/O; queued evaluations wait for commit.
    if (changed) guardConfigRevision++
    next.guardConfigRevision = guardConfigRevision
    applyConfig(next)
    try { await persist?.() } catch (error) {
      advanceEpochs(next, previous)
      guardConfigRevision++
      applyConfig(previous)
      throw error
    }
    if (committedBotText === undefined || JSON.stringify([previous.botInjection, previous.routingRules]) !== JSON.stringify([next.botInjection, next.routingRules])) {
      await syncBots(next)
    }
    if (sync) {
      codexSync = await syncCodexEngine(next)
      publish(true)
    }
    reconcileIdleGates()
  }

  function queueSettings<T>(work: () => Promise<T>): Promise<T> {
    const result = settingsQueue.then(work)
    settingsQueue = result.then(() => {}, () => {})
    return result
  }

  async function reloadConfig(): Promise<void> {
    const [settings, routing, storedCompactRules, storedBot, legacyPrompts] = await Promise.all([
      orca.settings.get().catch(() => config),
      orca.storage.get(STORAGE_RULES).catch(() => config.routingRules),
      orca.storage.get(STORAGE_COMPACT_RULES),
      orca.storage.get(STORAGE_BOT_INJECTION).catch(() => config.botInjection),
      orca.storage.get(STORAGE_LEGACY_PROMPTS).catch(() => null)
    ])
    const next = normalizeConfig({ ...settings, autoCompactEnabled: savedGuardEnabled ?? settings.autoCompactEnabled },
      routing, storedBot, legacyPrompts)
    await applySettingsConfig({ ...next, compactRulesByAgent: normalizeCompactRules(storedCompactRules, settings.syncCodexAutoCompactLimit) })
  }

  async function storeRoutingConfig(rules: RoutingRule[]) {
    await orca.storage.set(STORAGE_RULES, rules as unknown as JsonValue)
  }

  async function storeInjections(next: DispatchConfig, previous?: DispatchConfig) {
    if (!previous || JSON.stringify(next.botInjection) !== JSON.stringify(previous.botInjection)) {
      await orca.storage.set(STORAGE_BOT_INJECTION, next.botInjection as unknown as JsonValue)
    }
  }

  async function saveImportedRoutes(result: RoutesImportResult): Promise<RoutesImportResult> {
    try {
      await storeRoutingConfig(result.rules)
    } catch (error) {
      await reloadConfig()
      throw error
    }
    applyConfig({ ...config, routingRules: result.rules })
    await syncBots(config)
    const saved = { ...result, saved: true }
    bridge.events.emit('dispatch.routes.updated', saved)
    return saved
  }

  async function loadAgentRoutesFile(apply: boolean, poll = false): Promise<AgentRoutesFileResult> {
    const path = routesFilePath(analysisHome)
    const file = await stat(path).catch(error => {
      if (object(error).code === 'ENOENT') return undefined
      throw new Error('无法读取 Agent 路由文件状态')
    })
    if (!file?.isFile()) {
      pendingAgentRoutes = undefined
      unreadableRoutesMtimeMs = undefined
      return { found: false, mtimeMs: 0, saved: false }
    }
    const { mtimeMs } = file
    const confirm = poll && config.agentRoutesIngestMode === 'confirm'
    if (poll && (mtimeMs === lastAgentRoutesMtimeMs || mtimeMs === unreadableRoutesMtimeMs ||
        (confirm && mtimeMs === pendingAgentRoutes?.mtimeMs))) {
      return { found: true, mtimeMs, saved: false }
    }

    const contents = await readFile(path, 'utf8').catch(() => { throw new Error('无法读取 Agent 路由文件') })
    if (signal.aborted) return { found: true, mtimeMs, saved: false }
    if ((await stat(path)).mtimeMs !== mtimeMs) return { found: true, mtimeMs, saved: false }
    let mapped: RoutesImportResult
    try {
      mapped = mapImportedRoutes(JSON.parse(contents.replace(/^\uFEFF/, '')), currentCatalog())
    } catch (error) {
      unreadableRoutesMtimeMs = mtimeMs
      if (error instanceof SyntaxError) throw new Error('Agent 路由文件中的 JSON 无效')
      throw error
    }

    if (apply || (poll && !confirm)) {
      const saved = await saveImportedRoutes(mapped)
      await orca.storage.set(STORAGE_ROUTES_MTIME, mtimeMs)
      lastAgentRoutesMtimeMs = mtimeMs
      pendingAgentRoutes = undefined
      if (poll && !signal.aborted && orca.host.has('notifications.show')) {
        void orca.host.call('notifications.show', {
          title: 'omtc 已应用 Agent 分析路由',
          body: `已匹配 ${saved.matchedTargets} 个路由目标，待补全 ${saved.unmatchedTargets} 个`
        }).catch(() => {})
      }
      return { found: true, mtimeMs, ...saved }
    }

    const result = { found: true, mtimeMs, ...mapped }
    if (confirm) {
      pendingAgentRoutes = result
      bridge.events.emit('dispatch.agentRoutes.detected', result)
    }
    return result
  }

  function pollAgentRoutesFile(): void {
    if (signal.aborted || pollingRoutesFile) return
    pollingRoutesFile = true
    void queueSettings(async () => {
      if (!signal.aborted) await loadAgentRoutesFile(false, true)
    }).catch(() => {
      if (!signal.aborted) orca.log('omtc Agent 路由文件未应用')
    }).finally(() => {
      pollingRoutesFile = false
    })
  }

  async function persistLogsAndCooldowns(): Promise<void> {
    if (signal.aborted) return
    const logs = compactLogs as unknown as JsonValue
    const success = serializeCooldowns(cooldowns)
    const assists = serializeCooldowns(compactAssistAt)
    const daily = compactDailyStat
    const dispatch = Object.fromEntries(compactDispatchStates)
    compactPersistence = compactPersistence.then(async () => {
      if (signal.aborted) return
      await Promise.allSettled([
        orca.storage.set(STORAGE_LOGS, logs),
        orca.storage.set(STORAGE_COOLDOWNS, success),
        orca.storage.set(STORAGE_ASSIST_AT, assists),
        orca.storage.set(STORAGE_DAILY_STAT, daily),
        orca.storage.set(STORAGE_COMPACT_DISPATCH, dispatch)
      ])
    })
    return compactPersistence
  }

  function upsertCompactLog(entry: CompactLogEntry): CompactLogEntry {
    const index = isCompactAssist(entry)
      ? compactLogs.findIndex(item => isCompactAssist(item) && item.sessionKey === entry.sessionKey)
      : -1
    const remaining = [...compactLogs]
    if (index >= 0) {
      const [previous] = remaining.splice(index, 1)
      const { timestamp, turns, contextTokens, detail, reason } = entry
      entry = { ...previous, timestamp, turns, contextTokens, detail, ...(reason ? { reason } : {}) }
    }
    compactLogs = [entry, ...remaining].slice(0, MAX_COMPACT_LOGS)
    bridge.events.emit('guard.changed', { revision: ++guardRevision })
    return entry
  }

  function isEngineNativeAuto(row: LedgerSession): boolean {
    return compactAgent(row.agent) === 'codex' && desiredNative() &&
      row.liveKind !== 'terminal' &&
      codexSync.synced &&
      !codexSync.error &&
      codexSync.configuredLimit === rules().codex.maxContextTokens
  }

  function effectiveCooldown(rule: Pick<CompactRule, 'cooldownMs' | 'cooldownTurns'>): Pick<CompactRule, 'cooldownMs' | 'cooldownTurns'> {
    return {
      cooldownMs: globalSettings.compactCooldownMinutes !== DEFAULT_GLOBAL_SETTINGS.compactCooldownMinutes
        ? globalSettings.compactCooldownMinutes * 60_000
        : rule.cooldownMs,
      cooldownTurns: globalSettings.compactCooldownTurns !== DEFAULT_GLOBAL_SETTINGS.compactCooldownTurns
        ? globalSettings.compactCooldownTurns
        : rule.cooldownTurns
    }
  }

  function environmentForRow(row: Pick<LedgerSession, 'hostId' | 'environment'>): string | undefined {
    if (row.environment) return row.environment
    if (row.hostId && row.hostId !== 'local') {
      const mapped = remoteFleet.environments.get(row.hostId)
      if (mapped) return mapped
    }
    return undefined
  }

  function compactPlanForRow(row: LedgerSession) {
    const environment = environmentForRow(row)
    return planCompact(row, environment ? { environment } : undefined)
  }

  function toSessionRow(row: LedgerSession): SessionRow {
    const { paneKey: _pk, durationMs: _duration, toolCalls: _calls,
      safePoint: _safe, pendingToolCalls: _pending, awaitingAgentReply: _awaiting, fileMtimeMs: _mtime,
      claudeMessageUsage: _usage, liveSource: _source, liveActivityAt: _liveAt, transcriptActivityAt: _transcriptAt, ...rest } = row
    const rule = getRuleForAgent(rules(), row.agent)
    const idleMs = computeIdleMs(row)
    const idleGateEnabled = rule?.idleGateEnabled ?? false
    const idleRequiredMs = (rule?.idleGateMinutes ?? 0) * 60_000
    const reusePending = highWatermarkReusePending.has(row.key)
    const clean = { ...rest, ...(reusePending ? { highWatermarkReusePending: true } : {}), effectiveRule: rule, effectiveGuardEnabled: Boolean(config.autoCompactEnabled && rule?.enabled), guardConfigRevision,
      idleMs, idleGateEnabled, idleRequiredMs, idleBlockedReason: null }
    const remote = isRemoteSession(row)
    const plan = compactPlanForRow(row)
    const compactCapability = plan.transport === 'assist_copy_and_open' ? 'manual_slash_only' as const : 'auto_supported' as const
    if (remote) {
      return {
        ...clean,
        contextUnknown: true,
        waterlineRatio: 0,
        needsCompact: false,
        hardCapReached: false,
        compactCapability,
        compactStatus: 'context_unknown',
        compactStatusDetail: '远程上下文水位未知（纯 CLI 模式不采集远程 tokens），跳过水位自动压缩；可手动下发 /compact'
      }
    }
    if (!clean.effectiveGuardEnabled) return { ...clean, compactCapability, compactStatus: 'waterline_ok', compactStatusDetail: !config.autoCompactEnabled ? '总闸已暂停，仅监测水位' : '该客户端已关闭，仅监测水位' }
    if (isEngineNativeAuto(row)) {
      return {
        ...clean,
        compactCapability: 'engine_native_auto',
        compactStatus: 'waterline_ok',
        compactStatusDetail: 'Codex 引擎原生自动压缩已按 config.toml 托管'
      }
    }
    const remaining = compactCooldownRemaining(cooldowns.get(row.key), row.turns, now(), effectiveCooldown(rule!))
    const base = { ...clean, compactCapability } as const
    const phase = compactDispatchStates.get(row.key)?.phase
    if (phase === 'suppressed_no_progress' || phase === 'suppressed_terminal') {
      return { ...base, compactStatus: phase,
        compactStatusDetail: phase === 'suppressed_no_progress' ? '水位未降，已熔断暂停重试' : '会话已离线或结束，已暂停自动重试' }
    }
    if (!row.needsCompact) return { ...base, compactStatus: remaining ? 'dispatched' : 'waterline_ok' }
    const hardCapActive = Boolean(rule?.hardCapEnabled !== false && row.hardCapReached)
    if (!hardCapActive && phase === 'awaiting_progress' && !compactDispatchAllowsRetry(row)) {
      return { ...base, compactStatus: 'awaiting_progress', compactStatusDetail: '已下发，等待水位下降或新的对话轮次' }
    }
    const reuseBypass = reusePending && isSafeIdle(row)
    if (hardCapActive || reuseBypass) {
      if (!isSafeIdle(row)) {
        const idleBlockedReason = row.pendingToolCalls || row.awaitingAgentReply ? 'pending_tool' : 'working'
        return { ...base, compactStatus: 'pending_turn_end', idleBlockedReason,
          compactStatusDetail: hardCapActive ? '已触发硬顶 · 等待安全点后立即 /compact' : '高水位复用 · 等待安全点补压' }
      }
      if (compactCapability === 'manual_slash_only' || (rule && 'action' in rule && rule.action === 'remind')) {
        return { ...base, compactStatus: 'manual_required', compactStatusDetail: hardCapActive ? '已触发硬顶 · 需手动复制 /compact 并跳转执行' : COMPACT_ASSIST_DETAIL }
      }
      const hardRemaining = hardCapActive && hardCapDebounceRemaining(row.key, now(), rule!)
      if (!hardRemaining && phase === 'awaiting_progress' && !compactDispatchAllowsRetry(row)) {
        return { ...base, compactStatus: 'awaiting_progress', compactStatusDetail: '已下发，等待水位下降或新的对话轮次' }
      }
      return { ...base, compactStatus: 'pending_turn_end',
        compactStatusDetail: hardRemaining ? `硬顶冷却中，剩余 ${hardRemaining.seconds} 秒` : hardCapActive ? '已触发硬顶 · 安全点立即下发 /compact' : '高水位复用 · 安全点自动补压 /compact' }
    }
    if (idleGateEnabled && !remaining) {
      if (!isSafeIdle(row)) {
        const idleBlockedReason = row.pendingToolCalls || row.awaitingAgentReply ? 'pending_tool' : 'working'
        return { ...base, compactStatus: 'pending_turn_end', idleBlockedReason,
          compactStatusDetail: idleBlockedReason === 'pending_tool' ? '等待工具与助手回复收口' : '等待本轮结束后在安全点下发 /compact' }
      }
      if (idleMs < idleRequiredMs) {
        const seconds = Math.ceil((idleRequiredMs - idleMs) / 1000)
        return { ...base, compactStatus: 'waiting_idle', idleBlockedReason: 'waiting_idle',
          compactStatusDetail: `超限 · 等静默 ${Math.floor(seconds / 60)}m ${seconds % 60}s` }
      }
    }
    if (compactCapability === 'manual_slash_only' || (rule && 'action' in rule && rule.action === 'remind')) {
      return { ...base, compactStatus: 'manual_required', compactStatusDetail: COMPACT_ASSIST_DETAIL }
    }
    if (!row.isActivelyRunning && remaining) return { ...base, compactStatus: 'dispatched' }
    const compactStatusDetail = remaining
      ? `冷却中，剩余 ${remaining.seconds} 秒 / ${remaining.turns} 轮`
      : '等待本轮结束后在安全点下发 /compact'
    return { ...base, compactStatus: 'pending_turn_end', compactStatusDetail }
  }

  function scheduleAgyZeroSecRetry(row: LedgerSession, epoch: number, agentEpoch: number): void {
    const key = row.key
    const preTurns = row.turns
    const preContext = row.currentContext ?? 0
    if (preContext <= 0) return

    const priorWave = agyRetriedWaves.get(key)
    if (priorWave && priorWave.masterEpoch === epoch && priorWave.agentEpoch === agentEpoch &&
        preTurns <= priorWave.baseTurns + 1 && preContext >= priorWave.baseContext - 4000 &&
        preContext >= priorWave.baseContext * 0.9) {
      return
    }

    const existingTimer = agyRetryTimers.get(key)
    if (existingTimer) clearTimeout(existingTimer)

    const timer = setTimeout(() => {
      agyRetryTimers.delete(key)
      void (async () => {
        if (signal.aborted || !globalSettings.agyAutoRetryOnZeroSecFail || !config.autoCompactEnabled) return
        if (epoch !== masterEpoch || agentEpoch !== ruleEpoch.antigravity) return
        await settingsQueue
        if (signal.aborted || !globalSettings.agyAutoRetryOnZeroSecFail || !config.autoCompactEnabled) return
        if (epoch !== masterEpoch || agentEpoch !== ruleEpoch.antigravity) return
        if (!await (scanDone ?? startScan())) return
        await settingsQueue
        if (signal.aborted || !globalSettings.agyAutoRetryOnZeroSecFail || !config.autoCompactEnabled) return
        if (epoch !== masterEpoch || agentEpoch !== ruleEpoch.antigravity) return

        const latestRow = byKey.get(key)
        if (!latestRow || compactAgent(latestRow.agent) !== 'antigravity') return
        const isActivelyBusy = latestRow.running && (latestRow.liveState === 'working' || latestRow.liveState === 'blocked' || !latestRow.safePoint)
        if (isActivelyBusy || !latestRow.safePoint || activeEventSessions.has(key) || inFlightCompact.has(key)) return
        if (latestRow.turns > preTurns + 1) return
        if (latestRow.currentContext === null || latestRow.currentContext < preContext - 4000 || latestRow.currentContext < preContext * 0.9) return

        const rule = rules().antigravity
        if (!rule.enabled || ('action' in rule && rule.action === 'remind')) return
        if (!autoCompactRow(key, 'antigravity', true)) return

        const existingWave = agyRetriedWaves.get(key)
        if (existingWave && existingWave.masterEpoch === epoch && existingWave.agentEpoch === agentEpoch &&
            latestRow.turns <= existingWave.baseTurns + 1 &&
            latestRow.currentContext >= existingWave.baseContext - 4000 &&
            latestRow.currentContext >= existingWave.baseContext * 0.9) {
          return
        }

        agyRetriedWaves.set(key, { masterEpoch: epoch, agentEpoch, baseTurns: preTurns, baseContext: preContext })
        orca.log(`omtc agy 0s compact auto-retry: ${key} (turns=${latestRow.turns}/${preTurns}, context=${latestRow.currentContext}/${preContext})`)
        await dispatchCompact(latestRow, 'auto', signal, { bypassCooldown: true, isAgyZeroSecRetry: true })
      })().catch(error => {
        if (!signal.aborted) logError('agy 0s 自愈重试', error)
      })
    }, agyRetryDelayMs)
    ;(timer as unknown as { unref?: () => void }).unref?.()
    agyRetryTimers.set(key, timer)
  }

  async function dispatchCompact(
    row: LedgerSession,
    trigger: 'auto' | 'manual',
    requestSignal = signal,
    retryOptions?: { bypassCooldown?: boolean; isAgyZeroSecRetry?: boolean }
  ): Promise<CompactActionResult> {
    const { key } = row
    const agent = compactAgent(row.agent)
    const epoch = masterEpoch
    const agentEpoch = agent ? ruleEpoch[agent] : -1
    const rule = getRuleForAgent(rules(), row.agent)
    const bypassCooldown = Boolean(retryOptions?.bypassCooldown)
    let reason: NonNullable<CompactLogEntry['reason']> = 'normal'
    const settingsCurrent = () => Boolean(agent && epoch === masterEpoch && agentEpoch === ruleEpoch[agent] &&
      config.autoCompactEnabled && rules()[agent].enabled && !signal.aborted)
    const allowed = () => {
      if (!agent || !settingsCurrent()) return false
      const latestRow = autoCompactRow(key, agent, bypassCooldown)
      if (!latestRow) return false
      const triggerReason = compactTriggerReason(latestRow, rules()[agent])
      if (!triggerReason) return false
      reason = triggerReason
      return true
    }
    // Hard anti-misfire guard: never auto-compact remote sessions (context tokens unknown via pure CLI).
    if (trigger === 'auto' && (isRemoteSession(row) || row.currentContext === null)) {
      return { ok: false, detail: '远程或上下文未知的会话缺少水位数据，跳过自动压缩（防误压）' }
    }
    if (trigger === 'auto' && !allowed()) return { ok: false, detail: '自动压缩暂未满足派发条件' }
    if (inFlightCompact.has(key)) {
      return { ok: false, detail: '此会话正在提交压缩，请稍后重试' }
    }
    let environment = environmentForRow(row)
    if (isRemoteSession(row) && !environment && row.hostId) {
      // Resolve managed ssh:<id> or name-form runtime:<id> via pure CLI environment/host metadata (timeout-bounded).
      environment = await resolveEnvironmentForHost(row.hostId, { timeoutMs: 8_000, signal }) ?? undefined
    }
    const plan = isRemoteSession(row)
      ? planCompact(row, environment ? { environment } : undefined)
      : planCompact(row)
    const chat = Boolean(row.botName || row.liveKind === 'chat' || (!row.terminalId && (row.orcaSessionId || (plan.transport === 'remote_terminal' ? false : plan.transport === 'chat'))))
    if (plan.transport !== 'assist_copy_and_open') {
      if (plan.transport === 'terminal' && !plan.terminalId) return { ok: false, detail: '该会话没有可用的终端句柄' }
      if (plan.transport === 'remote_terminal' && !plan.terminalId) return { ok: false, detail: '该远程会话没有可用的终端句柄' }
      if (plan.transport === 'chat' && !plan.target) return { ok: false, detail: '该会话没有可用的 Orca 对话句柄' }
    } else if (!chat && !row.terminalId && !isRemoteSession(row)) {
      return { ok: false, detail: '该会话没有可用的终端或 Orca 对话句柄' }
    } else if (chat && !row.orcaSessionId && !row.botName && !isRemoteSession(row)) {
      return { ok: false, detail: '该会话没有可用的 Orca 对话句柄' }
    }
    inFlightCompact.add(key)
    try {
      if (trigger === 'manual' && compactDispatchStates.delete(key)) {
        idleAttempts.delete(key)
        updateStatus()
        bridge.events.emit('guard.changed', { revision: ++guardRevision })
        await persistLogsAndCooldowns()
      }
      if (plan.transport === 'assist_copy_and_open' || (trigger === 'auto' && rule && 'action' in rule && rule.action === 'remind')) {
        if (trigger === 'manual') {
          const opened = await openSession({ key }, requestSignal)
          const hint = opened.ok ? ('reason' in plan ? plan.reason : COMPACT_ASSIST_DETAIL)
            : 'Orca 未向插件开放该客户端后台压缩 RPC。' + opened.hint + '，请在对话输入框粘贴 /compact 并回车。'
          return { ok: false, action: 'copy_and_paste', copyText: '/compact', detail: hint || COMPACT_ASSIST_DETAIL, hint }
        }
        const detail = rule && 'action' in rule && rule.action === 'remind' ? '当前客户端设为仅提醒，请手动执行 /compact' : COMPACT_ASSIST_DETAIL
        const ts = now()
        if (trigger === 'auto' && !allowed()) return { ok: false, detail }
        if (compactCooldownRemaining(compactAssistAt.get(key), row.turns, ts, effectiveCooldown(rule!))) {
          if (reason === 'reuse_after_high_watermark') {
            highWatermarkReusePending.delete(key)
            bridge.events.emit('guard.changed', { revision: ++guardRevision })
          }
          return { ok: false, detail }
        }
        compactAssistAt.set(key, { at: ts, turns: row.turns })
        const notifyReason = reason
        const shouldNotify = trigger === 'auto' ? allowed() : true
        if (notifyReason === 'reuse_after_high_watermark') highWatermarkReusePending.delete(key)
        const recorded = recordCompact(row, trigger, chat ? 'chat' : 'terminal', '/compact', false, detail, 'copy_and_paste', ts, notifyReason)
        if (shouldNotify && orca.host.has('notifications.show')) {
          void orca.host.call('notifications.show', { title: 'omtc · 压缩提醒', body: detail }).catch(() => {})
        }
        await recorded
        return { ok: false, detail }
      }

      const options = { signal: AbortSignal.any([signal, requestSignal]) }
      const command = plan.transport === 'terminal' ? config.compactCommand : '/compact'
      let ok = false
      let detail = '压缩通道不可用'
      try {
        if (trigger === 'auto' && !allowed()) return { ok: false, detail: '压缩规则已改变' }
        if (plan.transport === 'terminal') {
          const result = await orca.host.call('terminal.sendText',
            { terminalId: plan.terminalId, text: command, enter: plan.enter }, options)
          ok = result.accepted
          detail = '终端未接受输入'
        } else if (row.botChatClosed) {
          detail = '该 Bot 对话已归档'
        } else if (plan.transport === 'chat') {
          const result = await kernel.sendChatMessage(plan.target, plan.text, options.signal, plan.environment ?? 'local')
          ok = result.ok
          detail = result.detail
        } else if (plan.transport === 'remote_terminal') {
          const result = await kernel.sendTerminalMessage(plan.terminalId, plan.text, options.signal, plan.environment ?? environment ?? 'local')
          ok = result.ok
          detail = result.detail
        }
      } catch (error) {
        if (signal.aborted) return { ok: false, detail: '压缩请求已中断' }
        detail = error instanceof Error ? error.message : '提交压缩失败'
      }
      if (signal.aborted) return { ok: false, detail: '压缩请求已中断' }
      if (ok) {
        detail = retryOptions?.isAgyZeroSecRetry
          ? 'Antigravity 0s 未生效自动补发 /compact（同波峰限 1 次）'
          : COMPACT_ACCEPTED_DETAIL
      }
      const entry = await recordCompact(row, trigger, plan.transport === 'terminal' ? 'terminal' : plan.transport, command, ok, detail, undefined, undefined, reason)
      if (ok && trigger === 'auto') highWatermarkReusePending.delete(key)
      if (ok && trigger === 'auto' && !retryOptions?.isAgyZeroSecRetry && agent === 'antigravity' && globalSettings.agyAutoRetryOnZeroSecFail && settingsCurrent()) {
        scheduleAgyZeroSecRetry(row, epoch, agentEpoch)
      }
      if (ok && trigger === 'auto' && settingsCurrent() && orca.host.has('notifications.show')) {
        void orca.host.call('notifications.show', {
          title: retryOptions?.isAgyZeroSecRetry ? 'omtc · Antigravity 0s 未生效自动补发 /compact' : 'omtc · 已自动下发 /compact',
          body: `${row.title}（${row.turns}轮 · ${tokenLabel(row.currentContext)}）`
        }).catch(() => {})
      }
      return { ok, detail, entry }
    } finally {
      inFlightCompact.delete(key)
    }
  }

  async function recordCompact(
    row: LedgerSession,
    trigger: CompactLogEntry['trigger'],
    channel: CompactLogEntry['channel'],
    command: string,
    ok: boolean,
    detail: string,
    action?: CompactLogEntry['action'],
    ts = now(),
    reason?: CompactLogEntry['reason']
  ): Promise<CompactLogEntry | undefined> {
    if (signal.aborted) return
    if (ok) cooldowns.set(row.key, { at: ts, turns: row.turns })
    compactDailyStat = normalizeCompactDailyStat(compactDailyStat, ts)
    if (ok && trigger === 'auto') {
      compactDailyStat.autoOk++
      compactDispatchStates.set(row.key, {
        phase: 'awaiting_progress', acceptedAt: ts, acceptedTurns: row.turns, acceptedContext: row.currentContext,
        acceptedActivityAt: currentActivityAt(row), attempts: (compactDispatchStates.get(row.key)?.attempts ?? 0) + 1,
        lastProgressKey: compactProgressKey(row)
      })
      compactDispatchStates = recentCompactDispatchStates(compactDispatchStates)
    }
    if (!ok && trigger === 'auto' && action === 'copy_and_paste') compactDailyStat.manualRemind++
    const entry = upsertCompactLog({
      id: `${ts}-${Math.random().toString(36).slice(2, 8)}`,
      timestamp: ts,
      sessionKey: row.key,
      sessionTitle: row.title,
      workspace: row.workspace,
      agent: row.agent,
      trigger,
      channel,
      command,
      turns: row.turns,
      contextTokens: row.currentContext,
      ok,
      detail,
      ...(trigger === 'auto' && reason ? { reason } : {}),
      ...(action ? { action, copyText: command } : {})
    })
    await persistLogsAndCooldowns()
    updateStatus()
    return entry
  }

  function resolveSessionForEvent(event: PluginEvents['agent.status.changed']): LedgerSession | undefined {
    const chatId = extractOrcaSessionIdFromPaneKey(event.paneKey)
    const nativeId = event.sessionId?.toLowerCase()
    const linkedId = nativeId ? observedLinks.get(nativeId)?.orcaSessionId : undefined
    const orcaId = chatId ?? linkedId
    if (orcaId) {
      const hit = byOrcaSessionId.get(orcaId.toLowerCase())
      if (hit) return hit
    }
    if (event.terminalId && !chatId) {
      const hit = byTerminal.get(event.terminalId)
      if (hit) return hit
    }
    const matches = nativeId ? ledger.filter(row => row.sessionId.toLowerCase() === nativeId) : []
    return matches.length === 1 ? matches[0] : undefined
  }

  function isSafeIdle(row: LedgerSession): boolean {
    return row.safePoint && !activeEventSessions.has(row.key)
  }

  function isFreshActivity(at: number, current = now(), window = AUTO_COMPACT_FRESH_WINDOW_MS): boolean {
    return Number.isFinite(at) && at > 0 && current - at <= window
  }

  function currentActivityAt(row: LedgerSession): number {
    if (row.liveSource === 'remote_known') return row.liveActivityAt
    return Math.max(row.transcriptActivityAt, lastLiveEvidenceAt.get(row.key) ?? 0)
  }

  function hasFreshAutoEvidence(row: LedgerSession): boolean {
    if (row.liveState === 'offline' || row.botChatClosed || !row.running) return false
    const window = row.liveSource === 'remote_known' && row.liveState === 'working' ? REMOTE_OPEN_TURN_FRESH_MS : AUTO_COMPACT_FRESH_WINDOW_MS
    return isFreshActivity(currentActivityAt(row), now(), window)
  }

  function observeWorking(row: LedgerSession, at: number): void {
    if (!isFreshActivity(at) || at <= (lastLiveEvidenceAt.get(row.key) ?? 0)) return
    lastLiveEvidenceAt.set(row.key, at)
    dormantAtBoot.delete(row.key)
    bootObservedPersisted.delete(row.key)
  }

  function compactProgressKey(row: LedgerSession): string {
    return `${row.turns}|${row.currentContext ?? 'null'}|${row.lastAgentReplyAt ?? 0}`
  }

  function compactDispatchAllowsRetry(row: LedgerSession): boolean {
    const state = compactDispatchStates.get(row.key)
    if (!state || state.phase === 'idle') return true
    if (state.phase !== 'awaiting_progress' || compactProgressKey(row) === state.lastProgressKey) return false
    return state.attempts < 2 && row.turns > state.acceptedTurns
  }

  function trackCompactDispatchState(row: LedgerSession, at: number): boolean {
    const state = compactDispatchStates.get(row.key)
    if (!state) return false
    const context = row.currentContext
    if (context !== null && context < (row.effectiveMaxContext ?? config.maxContextTokens) &&
      (state.acceptedContext === null || context < state.acceptedContext)) {
      compactDispatchStates.delete(row.key)
      idleAttempts.delete(row.key)
      return true
    }
    if (state.phase === 'suppressed_no_progress') return false
    const terminal = row.botChatClosed || row.liveState === 'offline' ||
      (row.liveSource === 'remote_known' && !hasFreshAutoEvidence(row))
    let phase = state.phase
    if (terminal) phase = 'suppressed_terminal'
    else if (phase === 'suppressed_terminal' && (lastLiveEvidenceAt.get(row.key) ?? 0) > state.acceptedAt) phase = 'awaiting_progress'
    if (phase === 'awaiting_progress' && state.attempts >= 2 &&
      (row.turns > state.acceptedTurns || at - state.acceptedAt >= HARD_CAP_DEBOUNCE_MAX_MS)) phase = 'suppressed_no_progress'
    if (phase === state.phase) return false
    compactDispatchStates.set(row.key, { ...state, phase })
    return true
  }

  function trackActivity(): void {
    const at = now()
    let dispatchStateChanged = false
    for (const row of ledger) {
      const previous = activityByKey.get(row.key)
      if (row.liveState === 'working' && (row.liveSource === 'host' ||
        (row.liveSource === 'remote_known' && isFreshActivity(row.liveActivityAt, at, REMOTE_OPEN_TURN_FRESH_MS)))) {
        observeWorking(row, row.liveActivityAt)
      }
      const persisted = currentActivityAt(row)
      if (!bootObservedPersisted.has(row.key) && row.currentContext !== null && row.liveSource !== 'remote_known' &&
        !isFreshActivity(persisted) && !lastLiveEvidenceAt.has(row.key)) {
        dormantAtBoot.set(row.key, persisted)
        bootObservedPersisted.set(row.key, persisted)
      }
      const progressKey = compactProgressKey(row)
      const changed = previous && previous.progressKey !== progressKey
      if (changed) idleAttempts.delete(row.key)
      if (trackCompactDispatchState(row, at)) dispatchStateChanged = true
      const wave = agyRetriedWaves.get(row.key)
      if (wave && (!row.needsCompact || row.turns > wave.baseTurns + 1 ||
          (row.currentContext !== null && row.currentContext < wave.baseContext * 0.9))) {
        agyRetriedWaves.delete(row.key)
      }
      trackHighWatermarkReuse(row, at)
      activityByKey.set(row.key, {
        progressKey, lastActivityAt: changed ? at : Math.min(at, Math.max(previous?.lastActivityAt ?? 0, persisted))
      })
    }
    for (const key of activityByKey.keys()) {
      if (byKey.has(key)) continue
      activityByKey.delete(key)
      activeEventSessions.delete(key)
      idleAttempts.delete(key)
      highWatermarkPrev.delete(key)
      highWatermarkReusePending.delete(key)
      const alertTimer = highWatermarkAlertTimers.get(key)
      if (alertTimer) clearTimeout(alertTimer)
      highWatermarkAlertTimers.delete(key)
      const timer = agyRetryTimers.get(key)
      if (timer) clearTimeout(timer)
      agyRetryTimers.delete(key)
      agyRetriedWaves.delete(key)
    }
    if (dispatchStateChanged) void persistLogsAndCooldowns()
  }

  function trackHighWatermarkReuse(row: LedgerSession, at: number): void {
    const maxTokens = row.effectiveMaxContext ?? config.maxContextTokens
    const high = row.currentContext !== null && maxTokens > 0 && row.currentContext >= maxTokens
    const active = row.liveState === 'working' || row.liveState === 'blocked' || activeEventSessions.has(row.key)
    const prior = highWatermarkPrev.get(row.key)
    if (prior && config.autoCompactEnabled) {
      const reactivated = active && !prior.active && prior.high && high && prior.seenActive
      const progressed = active && prior.high && high && prior.seenActive && (row.turns > prior.turns || row.lastAgentReplyAt > prior.lastAgentReplyAt)
      if (reactivated || progressed) recordHighWatermarkReuse(row, at)
    }
    if (!high) highWatermarkReusePending.delete(row.key)
    highWatermarkPrev.set(row.key, { active, turns: row.turns, context: row.currentContext, lastAgentReplyAt: row.lastAgentReplyAt, high, seenActive: Boolean(prior?.seenActive || active) })
  }

  function recordHighWatermarkReuse(row: LedgerSession, at: number): void {
    const existing = highWatermarkReusePending.get(row.key)
    if (existing && at - existing.notifiedAt < REUSE_ALERT_THROTTLE_MS) {
      existing.at = at
      return
    }
    highWatermarkReusePending.set(row.key, { at, notifiedAt: at })
    if (signal.aborted || highWatermarkAlertTimers.has(row.key)) return
    const key = row.key
    const timer = setTimeout(() => {
      highWatermarkAlertTimers.delete(key)
      if (signal.aborted || !config.autoCompactEnabled || !orca.host.has('notifications.show')) return
      if (cooldowns.has(key) || compactAssistAt.has(key) || inFlightCompact.has(key)) return
      const latest = byKey.get(key) ?? row
      void orca.host.call('notifications.show', {
        title: 'omtc · 高水位会话继续活跃',
        body: `${latest.title}（${tokenLabel(latest.currentContext)}）建议切换新会话或执行 /compact 压缩`
      }).catch(() => {})
    }, 0)
    timer.unref?.()
    highWatermarkAlertTimers.set(key, timer)
  }

  function computeIdleMs(row: LedgerSession): number {
    const at = now()
    const memory = activityByKey.get(row.key)?.lastActivityAt ?? 0
    const activeAt = Math.max(currentActivityAt(row), memory)
    const armedAt = row.ruleAgent && rules()[row.ruleAgent].idleGateEnabled ? idleArmedAtByAgent[row.ruleAgent] : 0
    return Math.max(0, at - Math.max(activeAt, armedAt))
  }

  function idleReady(row: LedgerSession, rule: CompactRule): boolean {
    return row.running && isSafeIdle(row) && computeIdleMs(row) >= rule.idleGateMinutes * 60_000
  }

  function hardCapDebounceRemaining(key: string, at: number, rule: Pick<CompactRule, 'cooldownMs'>) {
    const prior = cooldowns.get(key)
    if (!prior) return
    const remaining = hardCapDebounceMs(rule) - (at - prior.at)
    if (remaining > 0) return { seconds: Math.ceil(remaining / 1000), turns: 0 }
  }

  function compactTriggerReason(row: LedgerSession, rule: CompactRule): 'normal' | 'hard_cap' | 'reuse_after_high_watermark' {
    if (rule.hardCapEnabled !== false && row.hardCapReached) return 'hard_cap'
    if (highWatermarkReusePending.has(row.key) && isSafeIdle(row)) return 'reuse_after_high_watermark'
    return 'normal'
  }

  function isRemoteSession(row: Pick<LedgerSession, 'hostId'> | undefined): boolean {
    return Boolean(row?.hostId && row.hostId !== 'local')
  }

  function hasAutoCompactJurisdiction(row: LedgerSession, agent: CompactAgent): boolean {
    // Unknown remote context must never enter waterline-based auto-compact jurisdiction.
    if (isRemoteSession(row) || row.currentContext === null) return false
    return !signal.aborted && config.autoCompactEnabled && row.ruleAgent === agent && rules()[agent].enabled &&
      row.needsCompact && !isEngineNativeAuto(row) && hasFreshAutoEvidence(row) && !dormantAtBoot.has(row.key) &&
      !((!row.hostId || row.hostId === 'local') && row.workspaceId && localIds.size && !localIds.has(row.workspaceId) && !row.botName) &&
      Boolean(row.terminalId || row.orcaSessionId || row.botName)
  }

  function activeNeedsCompactCount(): number {
    return ledger.filter(row => {
      const phase = compactDispatchStates.get(row.key)?.phase
      return phase !== 'suppressed_no_progress' && phase !== 'suppressed_terminal' &&
        row.ruleAgent && hasAutoCompactJurisdiction(row, row.ruleAgent)
    }).length
  }

  function autoCompactRow(key: string, agent: CompactAgent, bypassCooldown = false): LedgerSession | undefined {
    const row = byKey.get(key)
    const rule = rules()[agent]
    // CRITICAL: never auto-compact a session whose context tokens are unknown (all pure-CLI remote sessions).
    if (isRemoteSession(row) || !row || row.currentContext === null) return
    if (!config.autoCompactEnabled || !rule.enabled || !row.needsCompact ||
      !compactDispatchAllowsRetry(row) || !hasAutoCompactJurisdiction(row, agent)) return
    const trigger = compactTriggerReason(row, rule)
    const hardCap = trigger === 'hard_cap'
    if (!hardCap && !bypassCooldown && compactCooldownRemaining(cooldowns.get(key), row.turns, now(), effectiveCooldown(rule))) return
    if ((hardCap || compactDispatchStates.has(key)) && hardCapDebounceRemaining(key, now(), rule)) return
    if (!isSafeIdle(row)) return
    return row
  }

  function idleAttemptKey(key: string, agent: CompactAgent): string {
    return `${activityByKey.get(key)?.lastActivityAt}:${masterEpoch}:${ruleEpoch[agent]}`
  }

  function reconcileIdleGates(): void {
    clearTimeout(idleTimer)
    idleTimer = undefined
    if (signal.aborted || !hasScanned || scanning || idleEvaluations.size) return
    updateStatus()
    let nextWake = Infinity
    const at = now()
    const staggerRemaining = Math.max(0, nextIdleDispatchAt - performance.now())
    for (const row of ledger) {
      if (hasFreshAutoEvidence(row)) {
        const window = row.liveSource === 'remote_known' && row.liveState === 'working' ? REMOTE_OPEN_TURN_FRESH_MS : AUTO_COMPACT_FRESH_WINDOW_MS
        nextWake = Math.min(nextWake, currentActivityAt(row) + window + 1 - at)
      }
      const state = compactDispatchStates.get(row.key)
      if (state?.phase === 'awaiting_progress' && state.attempts >= 2 && at - state.acceptedAt < HARD_CAP_DEBOUNCE_MAX_MS) {
        nextWake = Math.min(nextWake, state.acceptedAt + HARD_CAP_DEBOUNCE_MAX_MS - at)
      }
      const agent = row.ruleAgent
      if (!agent || !hasAutoCompactJurisdiction(row, agent) || inFlightCompact.has(row.key) || idleEvaluations.has(row.key)) continue
      const rule = rules()[agent]
      const candidate = autoCompactRow(row.key, agent)
      if (!candidate) {
        if (compactDispatchAllowsRetry(row) && isSafeIdle(row)) {
          const hardCap = compactTriggerReason(row, rule) === 'hard_cap'
          const timeRemaining = (hardCap || state) && hardCapDebounceRemaining(row.key, at, rule)
          const normalRemaining = !hardCap && compactCooldownRemaining(cooldowns.get(row.key), row.turns, at, effectiveCooldown(rule))
          if (timeRemaining || (normalRemaining && !normalRemaining.turns)) {
            nextWake = Math.min(nextWake, 1000 * Math.max(timeRemaining ? timeRemaining.seconds : 0, normalRemaining ? normalRemaining.seconds : 0))
          }
        }
        continue
      }
      const trigger = compactTriggerReason(candidate, rule)
      if (trigger === 'hard_cap' || trigger === 'reuse_after_high_watermark') {
        if (!isSafeIdle(row) || idleAttempts.get(row.key) === idleAttemptKey(row.key, agent)) continue
        if (compactCooldownRemaining(compactAssistAt.get(row.key), row.turns, now(), effectiveCooldown(rule))) {
          if (trigger === 'reuse_after_high_watermark' && highWatermarkReusePending.has(row.key)) {
            highWatermarkReusePending.delete(row.key)
            bridge.events.emit('guard.changed', { revision: ++guardRevision })
          }
          continue
        }
        if (staggerRemaining <= 0) {
          void evaluateAutoCompactForRow(row.key, agent)
          return
        }
        nextWake = Math.min(nextWake, staggerRemaining)
        continue
      }
      if ((!rule.idleGateEnabled && row.liveSource !== 'remote_known') || !isSafeIdle(row) ||
        compactCooldownRemaining(compactAssistAt.get(row.key), row.turns, now(), effectiveCooldown(rule)) ||
        idleAttempts.get(row.key) === idleAttemptKey(row.key, agent)) continue
      const remaining = rule.idleGateEnabled ? rule.idleGateMinutes * 60_000 - computeIdleMs(row) : 0
      const delay = Math.max(remaining, staggerRemaining)
      if (delay <= 0) {
        void evaluateAutoCompactForRow(row.key, agent)
        return
      }
      nextWake = Math.min(nextWake, delay)
    }
    if (Number.isFinite(nextWake)) {
      idleTimer = setTimeout(() => {
        idleTimer = undefined
        publish(true)
      }, Math.max(250, nextWake))
      idleTimer.unref?.()
    }
  }

  async function evaluateAutoCompactForRow(key: string, agent: CompactAgent): Promise<void> {
    const epoch = masterEpoch
    const agentEpoch = ruleEpoch[agent]
    const candidate = () => {
      if (epoch !== masterEpoch || agentEpoch !== ruleEpoch[agent] || inFlightCompact.has(key)) return
      const row = autoCompactRow(key, agent)
      if (!row) return
      const rule = rules()[agent]
      const trigger = compactTriggerReason(row, rule)
      if (trigger === 'hard_cap' || trigger === 'reuse_after_high_watermark') return isSafeIdle(row) && row.running ? row : undefined
      if (rule.idleGateEnabled ? idleReady(row, rule) : row.liveSource === 'remote_known') return row
    }
    if (!candidate() || idleEvaluations.has(key)) return
    idleEvaluations.add(key)
    let verifying = true
    let reschedule = true
    try {
      await settingsQueue
      if (!candidate()) return
      if (!await (scanDone ?? startScan())) {
        reschedule = false
        return
      }
      if (!candidate()) return
      await settingsQueue
      const latestRow = candidate()
      if (!latestRow) return
      idleAttempts.set(key, idleAttemptKey(key, agent))
      nextIdleDispatchAt = performance.now() + 1500
      const sending = dispatchCompact(latestRow, 'auto')
      idleEvaluations.delete(key)
      verifying = false
      reconcileIdleGates()
      await sending
    } finally {
      if (verifying) idleEvaluations.delete(key)
      if (reschedule) reconcileIdleGates()
    }
  }

  async function evaluateAutoCompact(event: PluginEvents['agent.status.changed'], stateKey: string): Promise<void> {
    await settingsQueue
    if (!config.autoCompactEnabled || signal.aborted) return
    const epoch = masterEpoch
    const epochs = { ...ruleEpoch }
    const wsId = event.workspaceListId ?? event.workspaceId
    const initialRow = resolveSessionForEvent(event)
    if ((!initialRow?.hostId || initialRow.hostId === 'local') && wsId && localIds.size > 0 && !localIds.has(wsId) && !initialRow?.botName) return
    if (!await (scanDone ?? startScan())) return
    await settingsQueue
    if (signal.aborted || !config.autoCompactEnabled || epoch !== masterEpoch) return

    const key = initialRow?.key ?? resolveSessionForEvent(event)?.key
    const agent = key ? byKey.get(key)?.ruleAgent : null
    if (!key || !agent || epochs[agent] !== ruleEpoch[agent]) return
    const row = autoCompactRow(key, agent)
    if (!row || inFlightCompact.has(key) || lastAgentState.get(stateKey) === 'working') return
    const rule = rules()[agent]
    if (rule.idleGateEnabled && compactTriggerReason(row, rule) === 'normal' && !idleReady(row, rule)) return
    await dispatchCompact(row, 'auto')
  }

  function refreshBotChats(): void {
    if (botRefresh || signal.aborted) return
    botRefresh = kernel.listBotChats(signal).then(next => {
      if (signal.aborted || next === botChats) return
      botChats = next
      hostRevision++
      publish()
    }).catch(() => {}).finally(() => { botRefresh = undefined })
  }

  function fingerprintArray<T>(items: readonly T[], pick: (item: T) => unknown): string {
    if (!items.length) return '0'
    return `${items.length}:${JSON.stringify(items.map(pick))}`
  }

  async function listAgentsAcrossWorkspaces(
    listed: HostResult<'workspace.list'> | undefined,
    focused: HostResult<'agents.list'> | undefined,
    workspaceId: string | null
  ): Promise<DiscoveredHostAgent[]> {
    const focusedHost = listed?.workspaces.find(workspace => workspace.id === workspaceId)?.hostId ?? 'local'
    const collected: DiscoveredHostAgent[] = focused?.agents.map(agent => ({
      ...agent,
      workspaceId,
      hostId: focusedHost
    })) ?? []
    const remoteWorkspaces = listed?.workspaces.filter(workspace => workspace.hostId && workspace.hostId !== 'local') ?? []
    if (!orca.host.has('agents.list')) return collected
    const settled = await Promise.allSettled(remoteWorkspaces.map(async workspace => {
      const result = await orca.host.call('agents.list', { workspaceId: workspace.id })
      return result.agents.map(agent => ({ ...agent, workspaceId: workspace.id, hostId: workspace.hostId }))
    }))
    for (const result of settled) if (result.status === 'fulfilled') collected.push(...result.value)
    return collected
  }

  function refreshHost(forceLive = false): Promise<void> {
    refreshBotChats()
    if (hostRefresh) return hostRefresh
    const readFocusRevision = focusRevision
    const readBindingRevision = bindingRevision
    hostRefresh = (async () => {
      const shouldFetchLive = forceLive || (now() - lastLiveFetchAt >= 3000)
      const [nextHistory, nextWorkspaces, nextFocus, nextAgents, nextLive, links] = await Promise.all([
        orca.host.has('agent.listSessions') ? orca.host.call('agent.listSessions', { limit: 200 }).catch(() => undefined) : undefined,
        orca.host.has('workspace.list') ? orca.host.call('workspace.list').catch(() => undefined) : undefined,
        orca.host.has('workspace.readContext') ? orca.host.call('workspace.readContext').catch(() => undefined) : undefined,
        orca.host.has('agents.list') ? orca.host.call('agents.list').catch(() => undefined) : undefined,
        shouldFetchLive ? kernel.listLiveAgents(signal).catch(() => undefined) : undefined,
        loadSessionLinks(undefined, { force: forceLive }).catch(() => undefined)
      ])
      if (signal.aborted) return
      await refreshBoardCache().catch(() => {})
      const focusedWorkspaceId = (nextFocus === undefined ? focus : nextFocus)?.workspaceId ?? null
      const discoveredAgents = await listAgentsAcrossWorkspaces(nextWorkspaces, nextAgents, focusedWorkspaceId)
      if (signal.aborted) return
      for (const agent of parseWorktreePsAgents(boardCache.worktreePs)) {
        if (!agent.terminalId || (agent.hostId && agent.hostId !== 'local')) continue
        discoveredAgents.push({
          orcaSessionId: agent.orcaSessionId, terminalId: agent.terminalId, title: agent.title, agent: agent.agent,
          state: agent.state, stateStartedAt: agent.updatedAt, workspaceId: agent.workspaceId, hostId: agent.hostId
        })
      }
      const discoveredUnique = new Map<string, DiscoveredHostAgent>()
      for (const agent of discoveredAgents) {
        const sessionId = agent.sessionId || agent.nativeId || agent.orcaSessionId || ''
        const remote = agent.hostId && agent.hostId !== 'local'
        const key = remote && sessionId ? hostSessionKey(sessionId, agent.hostId)
          : agent.terminalId
            ? `${agent.terminalId}|${sessionId}|${agent.agent ?? ''}`
            : `${sessionId}|${agent.agent ?? ''}|${agent.title ?? ''}`
        if (!discoveredUnique.has(key)) discoveredUnique.set(key, agent)
      }
      let hostChanged = false
      if (nextHistory?.sessions) {
        const nextHistoryFp = fingerprintArray(nextHistory.sessions, s => [s.sessionId, s.updatedAt, s.running, s.totalTokens, s.messageCount, s.title])
        if (nextHistoryFp !== lastHistoryFp) {
          lastHistoryFp = nextHistoryFp
          history = nextHistory.sessions
          hostChanged = true
        }
      }
      if (links !== undefined) {
        const nextLinksFp = `${links.size}:` + Array.from(
          links.entries(),
          ([k, v]) => `${k}=${v.orcaSessionId}:${v.tabId ?? ''}:${v.title ?? ''}`
        ).join(';')
        if (nextLinksFp !== lastLinksFp) {
          lastLinksFp = nextLinksFp
          observedLinks = links
          hostChanged = true
        }
      }
      if (nextWorkspaces) {
        const nextWorkspacesFp = fingerprintArray(nextWorkspaces.workspaces, w => [w.id, w.path, w.name, w.hostId])
        if (nextWorkspacesFp !== lastWorkspacesFp) {
          lastWorkspacesFp = nextWorkspacesFp
          workspaces = nextWorkspaces.workspaces
          localIds = new Set(workspaces.filter(localWorkspace).map(workspace => workspace.id))
          hostChanged = true
        }
      }
      if (nextLive !== undefined) {
        const previous = new Map(cliLiveAgents.map(agent => [agent.orcaSessionId ?? agent.paneKey, agent]))
        const mergedLive = nextLive.map(agent => {
          const prior = previous.get(agent.orcaSessionId ?? agent.paneKey)
          return prior && prior.updatedAt > agent.updatedAt
            ? { ...agent, state: prior.state, updatedAt: prior.updatedAt } : agent
        })
        const nextCliLiveFp = fingerprintArray(mergedLive, a => [a.orcaSessionId, a.terminalId, a.state, a.updatedAt])
        if (nextCliLiveFp !== lastCliLiveFp) {
          lastCliLiveFp = nextCliLiveFp
          cliLiveAgents = mergedLive
          hostChanged = true
        }
        lastLiveFetchAt = now()
      }
      if (focusRevision === readFocusRevision && nextFocus !== undefined) {
        const nextFocusFp = nextFocus
          ? `${nextFocus.workspaceId}|${nextFocus.displayName}|${nextFocus.terminals.map(t => t.id).join(',')}`
          : 'null'
        if (nextFocusFp !== lastFocusFp) {
          lastFocusFp = nextFocusFp
          focus = nextFocus
          hostChanged = true
        }
      }
      if ((nextAgents || discoveredUnique.size) && (focusRevision === readFocusRevision || nextFocus?.workspaceId === focus?.workspaceId)) {
        const stateKey = (agent: DiscoveredHostAgent) => `${agent.hostId ?? ''}|${agent.workspaceId ?? ''}|${agent.terminalId || agent.orcaSessionId || agent.sessionId || ''}`
        const previous = new Map(hostAgents.map(agent => [stateKey(agent), agent]))
        const mergedAgents = [...discoveredUnique.values()].map(agent => {
          const prior = previous.get(stateKey(agent))
          return prior && prior.sessionId === agent.sessionId && prior.stateStartedAt > agent.stateStartedAt
            ? { ...agent, state: prior.state, stateStartedAt: prior.stateStartedAt } : agent
        })
        const nextHostAgentsFp = fingerprintArray(mergedAgents, a => [a.hostId, a.workspaceId, a.terminalId, a.orcaSessionId, a.sessionId, a.state, a.stateStartedAt, a.agent])
        if (nextHostAgentsFp !== lastHostAgentsFp) {
          lastHostAgentsFp = nextHostAgentsFp
          hostAgents = mergedAgents
          hostChanged = true
        }
        if (bindingRevision === readBindingRevision) {
          const focused = new Set(focus?.terminals.map(terminal => terminal.id))
          for (const agent of hostAgents) {
            if (!agent.terminalId || !agent.sessionId || !focused.has(agent.terminalId)) continue
            const binding = observed.get(agent.terminalId)
            if (binding && (agent.sessionId === binding.sessionId || agent.stateStartedAt >= binding.since)) {
              observed.delete(agent.terminalId)
              hostChanged = true
            }
          }
        }
      }
      if (hostChanged) hostRevision++
      publish()
    })().finally(() => {
      hostRefresh = undefined
      if (hostDirty) scheduleHost(0)
    })
    return hostRefresh
  }

  function scheduleHost(delay = 250): void {
    hostDirty = true
    if (refreshTimer || hostRefresh || signal.aborted) return
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      hostDirty = false
      void refreshHost()
    }, delay)
  }

  function scheduleScan(delay: number): void {
    if (signal.aborted || scanAt <= now() + delay) return
    clearTimeout(scanTimer)
    scanAt = now() + delay
    scanTimer = setTimeout(() => {
      scanAt = Infinity
      startScan()
    }, delay)
    scanTimer.unref?.()
  }

  function memoryScanEnabled() {
    return windowState.visible || globalSettings.memoryAutoT0Enabled || globalSettings.memoryAutoT1Enabled
  }

  function scheduleMemoryScan(delay = 150): void {
    if (signal.aborted) return
    clearTimeout(memoryBootTimer)
    memoryBootTimer = setTimeout(() => {
      memoryBootTimer = undefined
      if (signal.aborted || !memoryScanEnabled()) return
      if (floatingTogglesPending) return scheduleMemoryScan()
      const { lastScanAt, scanning } = memoryManager.getSummary()
      if (scanning || (lastScanAt !== null && now() - lastScanAt < globalSettings.memoryScanIntervalSec * 1000)) return
      void memoryManager.refresh({ signal }).then(() => {
        persistMemory()
        publishMemory()
      }).catch(error => { if (!signal.aborted) logError('memory.scan', error) })
    }, delay)
    memoryBootTimer.unref?.()
  }

  function rescheduleMemoryTimer(): void {
    clearInterval(memoryTimer)
    memoryTimer = undefined
    if (!backgroundMemoryScanEnabled || signal.aborted) return
    memoryTimer = setInterval(async () => {
      if (floatingTogglesPending) await windowActions
      if (signal.aborted || !memoryScanEnabled()) return
      const quick = memoryManager.quickCheck()
      const hidden = globalSettings.freezeWhenHidden && Boolean(windowState.hwnd) && !windowState.visible
      if (hidden && !(quick.pressureActive && globalSettings.memoryAutoT1Enabled)) return
      void memoryManager.refresh({ force: !hidden, signal }).then(async () => {
        publishMemory()
        if (globalSettings.memoryAutoT0Enabled) {
          await memoryManager.reclaimSmart({ includeT1: false, trigger: 'auto_t0', signal })
        }
        if (globalSettings.memoryAutoT1Enabled && memoryManager.quickCheck().pressureActive) {
          await memoryManager.reclaimSmart({ includeT1: true, trigger: 'auto_t1_pressure', signal })
        }
        persistMemory()
        publishMemory()
      }).catch(error => { if (!signal.aborted) logError('memory.scan', error) })
    }, globalSettings.memoryScanIntervalSec * 1000)
    ;(memoryTimer as unknown as { unref?: () => void }).unref?.()
  }

  function collectPinnedSessionIds(): Set<string> {
    const pinned = new Set<string>()
    const add = (id?: string | null, agent?: string | null) => {
      const clean = id?.trim().toLowerCase()
      if (!clean) return
      pinned.add(clean)
      if (agent) pinned.add(`${agent.trim().toLowerCase()}:${clean}`)
    }
    for (const agent of hostAgents) add(agent.sessionId, agent.agent)
    for (const agent of cliLiveAgents) {
      add(agent.orcaSessionId, agent.agent)
      add(agent.nativeId, agent.agent)
      add(extractOrcaSessionIdFromPaneKey(agent.paneKey), agent.agent)
    }
    for (const row of history) {
      if (row.running) add(row.sessionId, row.agent)
    }
    for (const [id, chat] of botChats) {
      if (!chat.closed) add(id, chat.agent)
    }
    for (const binding of observed.values()) add(binding.sessionId, binding.agent)
    for (const row of ledger) {
      if (row.running) {
        add(row.sessionId, row.agent)
        add(row.orcaSessionId, row.agent)
      }
    }
    for (const link of observedLinks.values()) {
      const orcaId = link.orcaSessionId.toLowerCase()
      if (pinned.has(orcaId) || link.nativeIds.some(id => pinned.has(id.toLowerCase()))) {
        add(orcaId)
        for (const id of link.nativeIds) add(id)
      }
    }
    return pinned
  }

  function startScan(forceDiscovery = false): Promise<boolean> | undefined {
    if (signal.aborted) return
    if (scanning) {
      if (forceDiscovery) files.invalidateDiscovery?.()
      rescanning = true
      return scanDone
    }
    clearTimeout(scanTimer)
    scanAt = Infinity
    scanning = true
    scanDone = Promise.resolve().then(async () => {
      let success = false
      let changedDuringScan = false
      const cutoffMs = globalSettings.historyWindowDays > 0
        ? Math.max(1, now() - globalSettings.historyWindowDays * 86_400_000)
        : 0
      const pinnedSessionIds = collectPinnedSessionIds()
      try {
        await files.scan(signal, next => {
          audit = next
          if (next.revision === undefined || next.revision !== lastAuditFileRevision) {
            if (next.revision !== undefined) lastAuditFileRevision = next.revision
            measurementsRevision++
            changedDuringScan = true
            publish()
          }
        }, { cutoffMs, pinnedSessionIds, forceDiscovery })
        success = !signal.aborted
      } catch (error) {
        if (!signal.aborted) logError('dispatch.refresh scan', error)
      } finally {
        scanning = false
        scanDone = undefined
        scheduleScan(scanIntervalMs(ledger, rescanning, {
          activeMs: globalSettings.activePollSec * 1000,
          idleMs: globalSettings.idlePollSec * 1000
        }))
        rescanning = false
      }
      if (signal.aborted) return false
      if (!hasScanned || changedDuringScan || forceDiscovery) {
        bridge.events.emit('dispatch.changed', { revision: ++revision })
        emitStateBroadcast()
        scheduleHost()
      }
      pollManagedCodex()
      if (success) {
        if (!hasScanned) {
          const skipWindowMs = globalSettings.bootDormantSkipHours * 3_600_000
          for (const row of ledger) {
            if (row.liveSource === 'remote_known' || lastLiveEvidenceAt.has(row.key)) continue
            const persisted = currentActivityAt(row)
            bootObservedPersisted.set(row.key, persisted)
            if (persisted < workerBootAt - skipWindowMs) {
              dormantAtBoot.set(row.key, persisted)
            }
          }
        }
        hasScanned = true
        reconcileIdleGates()
      }
      return success
    })
    bridge.events.emit('dispatch.changed', { revision: ++revision })
    return scanDone
  }

  function currentCatalog(): KernelCatalog {
    return catalog
  }

  function pushCatalog(next: KernelCatalog): void {
    if (signal.aborted) return
    catalog = { ...next, catalogVersion: LIVE_KERNEL_CATALOG_VERSION }
    bridge.events.emit('kernel.models.changed', catalog)
  }

  function refreshLocalCatalog(cached: KernelCatalog | null): Promise<void> {
    return kernel.readLocalCatalogFast(cached, ledger).then(pushCatalog).catch(() => {
      if (!signal.aborted) orca.log('omtc 本机模型缓存读取失败')
    })
  }

  function syncKernelModels(): Promise<KernelCatalog> {
    if (catalogSync) return catalogSync
    const base = currentCatalog()
    catalogSync = (async () => {
      const next = await kernel.fetchCatalog(base, signal, pushCatalog).catch((): KernelCatalog => ({
        agents: [], syncedAt: now(), source: 'cache', catalogVersion: LIVE_KERNEL_CATALOG_VERSION, error: '本机模型同步失败'
      }))
      if (signal.aborted) return catalog
      if (next.error) orca.log('omtc 模型同步：' + next.error)
      pushCatalog(next)
      await orca.storage.set(STORAGE_KERNEL, catalog as unknown as JsonValue).catch(() => {
        if (!signal.aborted) orca.log('omtc 模型缓存保存失败')
      })
      if (catalog.source === 'live' && config.botInjection.enabled && config.botInjection.includeRouting) {
        await syncBots(config)
      }
      return catalog
    })().finally(() => { catalogSync = undefined })
    return catalogSync
  }

  function watchKernelConfigFiles(): void {
    if (!backgroundKernelSyncEnabled || signal.aborted) return
    const targets = new Map([
      [join(homedir(), '.codex'), new Set(['magpie-models.json', 'config.toml'])],
      [join(homedir(), '.claude'), new Set(['settings.json'])]
    ])
    for (const [directory, names] of targets) {
      try {
        const watcher = watch(directory, { persistent: false }, (_event, filename) => {
          if (!filename || !names.has(filename.toString())) return
          clearTimeout(kernelConfigSyncTimer)
          kernelConfigSyncTimer = setTimeout(() => {
            kernelConfigSyncTimer = undefined
            if (!signal.aborted) scheduleKernelConfigSync()
          }, 1500)
          kernelConfigSyncTimer.unref?.()
        })
        watcher.on('error', error => {
          watcher.close()
          const index = kernelConfigWatchers.indexOf(watcher)
          if (index >= 0) kernelConfigWatchers.splice(index, 1)
          if (!signal.aborted) logError('模型配置变更监听', error)
        })
        kernelConfigWatchers.push(watcher)
      } catch (error) {
        logError('模型配置变更监听', error)
      }
    }
  }

  function closeKernelConfigWatchers(): void {
    clearTimeout(kernelConfigSyncTimer)
    kernelConfigSyncTimer = undefined
    for (const watcher of kernelConfigWatchers) watcher.close()
    kernelConfigWatchers.length = 0
  }

  function scheduleKernelConfigSync(): void {
    if (catalogSync) {
      kernelConfigSyncPending = true
      const syncAfterCurrent = () => {
        if (!kernelConfigSyncPending || signal.aborted) return
        kernelConfigSyncPending = false
        void syncKernelModels()
      }
      void catalogSync.then(syncAfterCurrent, syncAfterCurrent)
      return
    }
    void syncKernelModels()
  }

  async function revealRemoteViaCli(hostId: string | null, environment: string | undefined, worktreeId: string | null | undefined, terminalId: string | null | undefined, signalOverride?: AbortSignal): Promise<boolean> {
    if (!environment) return false
    const execute = deps.execBoardJson ?? runOrcaJson
    const cli = kernel.resolveCli()
    const combined = AbortSignal.any([signal, ...(signalOverride ? [signalOverride] : [])])
    if (terminalId) {
      try {
        const result = await execute(cli, ['terminal', 'switch', '--terminal', terminalId, '--environment', environment, '--json'], 8_000, combined)
        if (result.ok !== false) return true
      } catch {}
    }
    if (worktreeId) {
      try {
        const result = await execute(cli, ['worktree', 'activate', '--worktree', worktreeId.startsWith('id:') || worktreeId.startsWith('folder:') || worktreeId.startsWith('identity:') ? worktreeId : `id:${worktreeId}`, '--environment', environment, '--json'], 8_000, combined)
        if (result.ok !== false) return true
      } catch {}
    }
    return false
  }

  async function openSession(
    { key }: HostSessionLink,
    requestSignal: AbortSignal
  ): Promise<OpenSessionResult> {
    const row = byKey.get(key)
    if (!row) return { ok: false, reason: 'not_found', hint: '会话索引已更新，请刷新列表后重试' }

    const options = { signal: AbortSignal.any([signal, requestSignal]) }
    // Preserve existing Host-API terminal focus path (local and Orca-managed terminal panes).
    if (!row.botName && row.liveKind === 'terminal' && row.running && row.terminalId && row.targetable !== false && orca.host.has('terminal.focus')) {
      const result = await orca.host.call('terminal.focus', { terminalId: row.terminalId }, options).catch(() => undefined)
      if (result?.focused) return { ok: true, mode: 'focused_terminal', hint: '已切到运行中的终端窗格' }
    }

    const listed = orca.host.has('workspace.list')
      ? await orca.host.call('workspace.list', undefined, options).catch(() => undefined)
      : undefined
    const isRemote = isRemoteSession(row)
    const allWs = mergedWorkspaces()
    const workspace = workspaceLookup(allWs)([row.workspaceId], row.workspacePath, row.hostId)
    if (isRemote && !row.targetable && row.liveKind === 'chat') {
      return {
        ok: false,
        reason: 'unavailable',
        hint: `远程主机未提供可在本机定位的 Chat 标签，无法聚焦该会话，可在远程 Orca 中按会话 ID ${row.orcaSessionId ?? row.sessionId} 查看。`
      }
    }
    if (isRemote) {
      if (row.liveKind === 'terminal' && row.running && row.terminalId) {
        const environment = environmentForRow(row)
        const switched = await revealRemoteViaCli(row.hostId, environment, null, row.terminalId, options.signal)
        if (switched) return { ok: true, mode: 'focused_terminal', hint: '已通过 Orca CLI 聚焦远程终端' }
        return { ok: false, reason: 'target_unavailable', hint: '目标终端已关闭或当前主机无法聚焦' }
      }
      // Pure-CLI remote jump: worktree activate via --environment, then workspace.open when known.
      const environment = environmentForRow(row)
      const revealed = await revealRemoteViaCli(row.hostId, environment, workspace?.id ?? row.workspaceId, row.liveKind === 'terminal' ? row.terminalId : null, options.signal)
      if (workspace && orca.host.has('workspace.open')) {
        await orca.host.call('workspace.open', { workspaceId: workspace.id }, options).catch(() => undefined)
      }
      if (revealed) {
        return { ok: true, mode: row.terminalId ? 'focused_terminal' : 'opened_workspace', hint: '已通过 Orca CLI 定位到远程会话' }
      }
      if (workspace) {
        return { ok: true, mode: 'opened_workspace', hint: '已打开远程工作区；请在远程 Orca 窗口中切换对应会话标签' }
      }
      return {
        ok: false,
        reason: 'unavailable',
        hint: `远程主机未提供可在本机定位的 Chat 标签，无法聚焦该会话，可在远程 Orca 中按会话 ID ${row.orcaSessionId ?? row.sessionId} 查看。`
      }
    }
    if (row.liveKind === 'chat' && row.hostId && row.hostId !== 'local' && !row.targetable) {
      return {
        ok: false,
        reason: 'unavailable',
        hint: `远程主机未提供可在本机定位的 Chat 标签，无法聚焦该会话，可在远程 Orca 中按会话 ID ${row.orcaSessionId ?? row.sessionId} 查看。`
      }
    }
    if (row.liveKind === 'terminal' && row.running && row.terminalId) {
      return { ok: false, reason: 'target_unavailable', hint: '目标终端已关闭或当前主机无法聚焦' }
    }
    const canOpenWorkspace = workspace && orca.host.has('workspace.open')
    const opened = canOpenWorkspace
      ? await orca.host.call('workspace.open', { workspaceId: workspace.id }, options).catch(() => undefined)
      : undefined

    if (row.botName && !row.botChatClosed && row.orcaSessionId) {
      const result = await kernel.botChatsOpen(row.orcaSessionId, row.botName, options.signal).catch(() => undefined)
      if (result?.ok) return { ok: true, mode: 'focused_chat', hint: '已切到 Bot 聊天标签并聚焦' }
    }
    if (!workspace) return { ok: false, reason: 'no_workspace', hint: '该会话未关联可打开的 Orca 工作区' }
    if (!canOpenWorkspace) return { ok: false, reason: 'unsupported', hint: '当前 Orca 不支持从插件打开工作区' }
    if (!opened?.opened) return { ok: false, reason: 'open_failed', hint: 'Orca 未能打开所属工作区' }

    const hint = row.botName
      ? row.botChatClosed
        ? '该 Bot 历史对话已归档，已为你打开所属 Bot 窗口（未弹 CLI 终端）'
        : '已打开所属 Bot 窗口，请在 Orca 中切换聊天标签'
      : row.liveKind === 'chat'
        ? '已打开所属 Agent 工作区（原生 Chat 标签请在主窗口切换）'
        : '已打开历史会话所属工作区（已拦截启动 CLI 终端）'
    return { ok: true, mode: 'opened_workspace', hint }
  }

  async function agentChanged(event: PluginEvents['agent.status.changed']): Promise<void> {
    const stateKey = event.paneKey || event.terminalId || event.sessionId || ''
    const prevState = stateKey ? lastAgentState.get(stateKey) : undefined
    if (stateKey) lastAgentState.set(stateKey, event.state)

    const nativeId = event.sessionId?.toLowerCase()
    const chatId = extractOrcaSessionIdFromPaneKey(event.paneKey) ??
      (nativeId ? observedLinks.get(nativeId)?.orcaSessionId : undefined)
    const changedAt = event.mainAgent?.stateStartedAt ?? event.receivedAt
    let liveChanged = false
    cliLiveAgents = cliLiveAgents.map(agent => {
      const matches = chatId && agent.orcaSessionId?.toLowerCase() === chatId.toLowerCase() ||
        event.terminalId && agent.terminalId === event.terminalId ||
        event.paneKey && agent.paneKey === event.paneKey
      if (!matches || agent.updatedAt > changedAt || agent.state === event.state) return agent
      liveChanged = true
      return { ...agent, state: event.state, updatedAt: changedAt }
    })
    hostAgents = hostAgents.map(agent => {
      if (!event.terminalId || agent.terminalId !== event.terminalId ||
          agent.stateStartedAt > changedAt || agent.state === event.state) return agent
      liveChanged = true
      return { ...agent, state: event.state, stateStartedAt: changedAt }
    })

    let observedChanged = false
    if (event.terminalId && event.sessionId) {
      const priorObserved = observed.get(event.terminalId)
      const nextWorkspaceId = event.workspaceListId ?? event.workspaceId
      const priorRow = byTerminal.get(event.terminalId)
      const agent = hostAgents.find(item => item.terminalId === event.terminalId)?.agent ??
        (priorRow?.sessionId.toLowerCase() === event.sessionId.toLowerCase() ? priorRow.agent : undefined)
      if (!priorObserved || priorObserved.sessionId !== event.sessionId || priorObserved.agent !== agent ||
          priorObserved.workspaceId !== nextWorkspaceId || priorObserved.paneKey !== event.paneKey) {
        observedChanged = true
        if (observed.size >= 2000 && !observed.has(event.terminalId)) observed.delete(observed.keys().next().value!)
        observed.set(event.terminalId, {
          sessionId: event.sessionId,
          ...(agent ? { agent } : {}),
          workspaceId: nextWorkspaceId,
          paneKey: event.paneKey,
          since: event.mainAgent?.stateStartedAt ?? event.receivedAt
        })
      }
    }

    if (!liveChanged && !observedChanged && prevState === event.state) {
      return
    }

    const priorRow = resolveSessionForEvent(event)
    if (priorRow) {
      const hostId = priorRow.hostId
      const id = priorRow.orcaSessionId
      const key = id ? hostSessionKey(id, hostId) : hostId && hostId !== 'local'
        ? hostSessionKey(priorRow.sessionId, hostId) : `${hostId ?? ''}:terminal:${priorRow.terminalId ?? event.terminalId}`
      eventLiveAgents.set(key, {
        liveSource: 'host', orcaSessionId: id, nativeId: priorRow.sessionId, hostId,
        workspaceId: priorRow.workspaceId, kind: priorRow.liveKind ?? (event.terminalId ? 'terminal' : 'chat'),
        agent: priorRow.agent, state: event.state, worktreeId: priorRow.workspaceId, workspace: priorRow.workspace,
        paneKey: event.paneKey ?? null, terminalId: priorRow.terminalId ?? event.terminalId ?? null,
        title: priorRow.title, updatedAt: now()
      })
      liveChanged = true
    }
    if (priorRow && event.state === 'working' && prevState !== 'working') {
      observeWorking(priorRow, now())
    }
    if (priorRow && (event.state === 'working' || event.state === 'blocked')) {
      activeEventSessions.add(priorRow.key)
    } else if (priorRow) {
      activeEventSessions.delete(priorRow.key)
    }
    if (priorRow && prevState === 'working' && (event.state === 'done' || event.state === 'waiting')) {
      const activity = activityByKey.get(priorRow.key)
      if (activity) activity.lastActivityAt = Math.max(activity.lastActivityAt, now())
      if (lastLiveEvidenceAt.has(priorRow.key)) lastLiveEvidenceAt.set(priorRow.key, now())
    }

    bindingRevision++
    if (observedChanged && !liveChanged) {
      bindTerminals()
      updateStatus()
    }
    if (liveChanged) {
      hostRevision++
      publish()
    }

    const row = resolveSessionForEvent(event)
    if (row && (event.state === 'working' || event.state === 'blocked')) {
      if (event.state === 'working' && prevState !== 'working') observeWorking(row, now())
      activeEventSessions.add(row.key)
      trackActivity()
      if (!liveChanged) bridge.events.emit('guard.changed', { revision: ++guardRevision })
    }
    if (prevState === 'working' && (event.state === 'done' || event.state === 'waiting')) {
      await evaluateAutoCompact(event, stateKey)
    }

    reconcileIdleGates()
    scheduleHost()
    scheduleScan(250)
  }

  orca.events.on('agent.status.changed', agentChanged)

  orca.events.on('workspace.changed', ({ context }) => {
    focusRevision++
    if (focus?.workspaceId === context?.workspaceId) {
      const current = new Set(context?.terminals.map(terminal => terminal.id))
      for (const terminal of focus?.terminals ?? []) {
        if (!current.has(terminal.id)) observed.delete(terminal.id)
      }
    }
    focus = context
    bindTerminals()
    updateStatus()
    scheduleHost()
  })

  let lastHostEnablePromptInjection = config.enablePromptInjection
  let lastHostSyncCodexAutoCompactLimit = config.syncCodexAutoCompactLimit
  orca.settings.onDidChange(() => {
    if (signal.aborted) return
    clearTimeout(settingsChangedTimer)
    settingsChangedTimer = setTimeout(() => {
      void queueSettings(async () => {
        const current = await orca.settings.get().catch(() => undefined)
        if (current && !signal.aborted) {
          if (current.autoCompactEnabled !== lastSettingsGuard && typeof current.autoCompactEnabled === 'boolean') {
            const enabled = current.autoCompactEnabled
            await applySettingsConfig({ ...config, autoCompactEnabled: enabled }, false, async () => {
              await orca.storage.set(STORAGE_GUARD_ENABLED, enabled)
              savedGuardEnabled = enabled
            })
          }
          lastSettingsGuard = current.autoCompactEnabled
          if (typeof current.guardShowWaiting === 'boolean' && current.guardShowWaiting !== globalSettings.guardShowWaiting) {
            await syncGlobalGuardShowWaiting(current.guardShowWaiting)
          }
          const hostSyncCodex = typeof current.syncCodexAutoCompactLimit === 'boolean' &&
            current.syncCodexAutoCompactLimit !== lastHostSyncCodexAutoCompactLimit
            ? current.syncCodexAutoCompactLimit
            : undefined
          if (typeof current.syncCodexAutoCompactLimit === 'boolean') lastHostSyncCodexAutoCompactLimit = current.syncCodexAutoCompactLimit
          const hostDisableBotPrompt = current.enablePromptInjection === false && config.botInjection.enabled && lastHostEnablePromptInjection === true
          lastHostEnablePromptInjection = typeof current.enablePromptInjection === 'boolean' ? current.enablePromptInjection : lastHostEnablePromptInjection
          const nextRules = hostSyncCodex === undefined ? rules() : { ...rules(), codex: { ...rules().codex, syncNativeConfig: hostSyncCodex } }
          const botInjection = hostDisableBotPrompt ? { ...config.botInjection, enabled: false } : config.botInjection
          const normalizedNext = normalizeConfig(
            { ...current, autoCompactEnabled: savedGuardEnabled ?? current.autoCompactEnabled, syncCodexAutoCompactLimit: nextRules.codex.syncNativeConfig },
            config.routingRules,
            botInjection
          )
          await applySettingsConfig({ ...normalizedNext, botInjection, compactRulesByAgent: nextRules }, false,
            hostSyncCodex !== undefined || hostDisableBotPrompt
              ? async () => {
                  if (hostSyncCodex !== undefined) await orca.storage.set(STORAGE_COMPACT_RULES, nextRules as unknown as JsonValue)
                  if (hostDisableBotPrompt) await orca.storage.set(STORAGE_BOT_INJECTION, botInjection as unknown as JsonValue)
                }
              : undefined)
          if (hostDisableBotPrompt) {
            lastHostEnablePromptInjection = false
            bridge.events.emit('dispatch.config.changed', config)
          }
        }
      }).catch(() => {})
    }, 25)
  })

  // Initial state hydration from settings + storage
  const localCatalogReady = orca.storage.get(STORAGE_KERNEL).catch(() => null)
    .then(async raw => {
      const savedCatalog = normalizeCatalog(raw)
      await refreshLocalCatalog(savedCatalog)
      if (raw != null && !savedCatalog) {
        await orca.storage.set(STORAGE_KERNEL, catalog as unknown as JsonValue).catch(() => {})
      }
    })
  const fastReady = (async () => {
    const [
      storedSettings, storedRules, storedLogs, storedCooldowns, storedAssistAt, storedDailyStat, storedDispatchStates, storedMtime,
      storedWindow, storedBoard, storedGuardEnabled, storedCompactRules, storedRulesMigration, storedManaged, storedBot, storedLegacyPrompts, storedGlobalSettings, storedMemory, storedMcpHub
    ] = await Promise.all([
      orca.settings.get().catch((): Record<string, JsonValue> => ({})),
      orca.storage.get(STORAGE_RULES).catch(() => null),
      orca.storage.get(STORAGE_LOGS).catch(() => null),
      orca.storage.get(STORAGE_COOLDOWNS).catch(() => null),
      orca.storage.get(STORAGE_ASSIST_AT).catch(() => null),
      orca.storage.get(STORAGE_DAILY_STAT).catch(() => null),
      orca.storage.get(STORAGE_COMPACT_DISPATCH).catch(() => null),
      orca.storage.get(STORAGE_ROUTES_MTIME).catch(() => null),
      orca.storage.get(STORAGE_FLOATING).catch(() => null),
      orca.storage.get(STORAGE_BOARD).catch(() => null),
      orca.storage.get(STORAGE_GUARD_ENABLED).catch(() => null),
      orca.storage.get(STORAGE_COMPACT_RULES),
      orca.storage.get(STORAGE_RULES_MIGRATION).catch(() => null),
      orca.storage.get(STORAGE_CODEX_MANAGED),
      orca.storage.get(STORAGE_BOT_INJECTION).catch(() => null),
      orca.storage.get(STORAGE_LEGACY_PROMPTS).catch(() => null),
      orca.storage.get(STORAGE_GLOBAL_SETTINGS).catch(() => null),
      orca.storage.get(STORAGE_MEMORY).catch(() => null),
      orca.storage.get(STORAGE_MCP_HUB).catch(() => null)
    ])
    if (signal.aborted) return
    if (typeof storedSettings.enablePromptInjection === 'boolean') lastHostEnablePromptInjection = storedSettings.enablePromptInjection
    if (typeof storedSettings.syncCodexAutoCompactLimit === 'boolean') lastHostSyncCodexAutoCompactLimit = storedSettings.syncCodexAutoCompactLimit
    const restoredWindow = await floating.restore(floatingPrefs(storedWindow))
    updateWindowState(restoredWindow)
    if (storedBoard && typeof storedBoard === 'object' && !Array.isArray(storedBoard)) {
      const saved = storedBoard as Partial<typeof boardWindowState>
      boardWindowState.pinned = saved.pinned === true
      if (validViewport(saved.boardViewport)) boardWindowState.boardViewport = saved.boardViewport
      const b = saved.bounds
      if (b && [b.x, b.y, b.width, b.height].every(Number.isSafeInteger) && b.width >= 340 && b.height >= 240) boardWindowState.bounds = b
      if (typeof saved.width === 'number' && Number.isSafeInteger(saved.width) && saved.width >= 0 && saved.width <= 100000) boardWindowState.width = saved.width
      if (typeof saved.height === 'number' && Number.isSafeInteger(saved.height) && saved.height >= 240 && saved.height <= 100000) boardWindowState.height = saved.height === 420 ? 0 : saved.height
      boardWindowState.dockMode = saved.dockMode === 'vertical' ? 'vertical' : 'horizontal'
      boardWindowState.directionByMode = { horizontal: saved.directionByMode?.horizontal === 'tb' ? 'tb' : 'lr', vertical: saved.directionByMode?.vertical === 'tb' ? 'tb' : 'lr' }
      if (saved.height === 420) void persistBoardState()
    }
    if (storedWindow != null && !(Number(object(storedWindow).heightVersion) >= 3)) void persistWindow(restoredWindow)
    compactLogs = normalizeCompactLogs(storedLogs)
    cooldowns = normalizeCooldowns(storedCooldowns)
    compactAssistAt = normalizeCooldowns(storedAssistAt)
    compactDailyStat = normalizeCompactDailyStat(storedDailyStat, now())
    compactDispatchStates = normalizeCompactDispatchStates(storedDispatchStates)
    memoryManager.hydrate(storedMemory)
    if (typeof storedMtime === 'number' && Number.isFinite(storedMtime)) lastAgentRoutesMtimeMs = storedMtime
    lastSettingsGuard = storedSettings.autoCompactEnabled
    lastHostEnablePromptInjection = storedSettings.enablePromptInjection === true
    lastHostSyncCodexAutoCompactLimit = config.syncCodexAutoCompactLimit
    savedGuardEnabled = typeof storedGuardEnabled === 'boolean' ? storedGuardEnabled : undefined
    const compactRulesByAgent = migrateCompactRules(storedCompactRules, storedRulesMigration, storedSettings.syncCodexAutoCompactLimit)
    const managed = object(storedManaged)
    if (typeof managed.path === 'string' && typeof managed.lastWrittenLimit === 'number' && Number.isSafeInteger(managed.lastWrittenLimit)) {
      codexManaged = { path: managed.path, lastWrittenLimit: managed.lastWrittenLimit }
    }
    globalSettings = storedGlobalSettings != null
      ? normalizeGlobalSettings(storedGlobalSettings)
      : normalizeGlobalSettings(undefined, { guardShowWaiting: storedSettings.guardShowWaiting === true })
    mcpHubManager.hydrate(storedMcpHub)
    const hydrated = normalizeConfig({
      ...storedSettings,
      guardShowWaiting: globalSettings.guardShowWaiting,
      autoCompactEnabled: savedGuardEnabled ?? storedSettings.autoCompactEnabled
    }, storedRules, storedBot, storedLegacyPrompts)
    const initial = { ...hydrated, compactRulesByAgent }
    advanceEpochs(config, initial)
    config = { ...initial, guardConfigRevision: ++guardConfigRevision }
    await floatingHttp.start()
    return { storedSettings, storedGlobalSettings, storedCompactRules, storedRulesMigration, storedBot, storedLogs, storedRules }
  })()

  const hydrate = queueSettings(async () => {
    const stored = await fastReady
    if (!stored || signal.aborted) return
    const { storedSettings, storedGlobalSettings, storedCompactRules, storedRulesMigration, storedBot, storedLogs, storedRules } = stored
    const hydrated = config
    if (savedGuardEnabled !== undefined && savedGuardEnabled !== lastSettingsGuard) {
      await orca.settings.set('autoCompactEnabled', savedGuardEnabled).catch(error => logError('自动压缩设置同步', error))
      lastSettingsGuard = savedGuardEnabled
    }
    // Commit the complete map before any native configuration side effect.
    if (JSON.stringify(storedCompactRules) !== JSON.stringify(hydrated.compactRulesByAgent)) {
      await orca.storage.set(STORAGE_COMPACT_RULES, hydrated.compactRulesByAgent as unknown as JsonValue)
    }
    if (storedRulesMigration !== COMPACT_RULES_MIGRATION_VERSION) {
      await orca.storage.set(STORAGE_RULES_MIGRATION, COMPACT_RULES_MIGRATION_VERSION)
    }
    await orca.storage.set(STORAGE_GLOBAL_SETTINGS, globalSettings as unknown as JsonValue)
    if (signal.aborted) return
    if (storedGlobalSettings != null && globalSettings.guardShowWaiting !== (storedSettings.guardShowWaiting === true)) {
      await orca.settings.set('guardShowWaiting', globalSettings.guardShowWaiting).catch(error => logError('guardShowWaiting 初始化同步', error))
    }
    if (storedBot == null) await orca.storage.set(STORAGE_BOT_INJECTION, hydrated.botInjection as unknown as JsonValue).catch(error => logError('迁移 Bot 注入', error))
    await applySettingsConfig(hydrated, true)
    if (Array.isArray(storedLogs) && storedLogs.length !== compactLogs.length) await persistLogsAndCooldowns()
    if (Array.isArray(storedRules) && storedRules.some(rule => typeof object(rule).agent === 'string')) {
      await orca.storage.set(STORAGE_RULES, config.routingRules as unknown as JsonValue).catch(() => {})
    }
    rescheduleMemoryTimer()
    if (backgroundMemoryScanEnabled && memoryScanEnabled() && !memoryBootTimer) scheduleMemoryScan(1500)
    if (backgroundMcpHubEnabled && globalSettings.mcpHubEnabled && !signal.aborted) {
      clearTimeout(mcpHubBootTimer)
      mcpHubBootTimer = setTimeout(() => {
        mcpHubBootTimer = undefined
        if (signal.aborted || !globalSettings.mcpHubEnabled) return
        void mcpHubManager.rescan({ applyTakeover: globalSettings.mcpHubAutoTakeover, signal }).then(() => {
          persistMcpHub()
          publishMcpHub()
        }).catch(error => {
          if (!signal.aborted) logError('mcpHub.bootScan', error)
        })
      }, 1200)
      ;(mcpHubBootTimer as unknown as { unref?: () => void }).unref?.()
    }
  })

  // Restore tucked locally. Alt+B is registered on first window attach and released when the shell exits.
  // A surviving shell can reattach during worker rotation without blocking session RPCs.
  void fastReady.then(configureBoardHotkey).catch(error => {
    if (!signal.aborted) logError('看板快捷键启动', error)
  })
  const ready = hydrate.catch(error => {
    guardInitializationError = error
    masterEpoch++
    applyConfig({ ...config, autoCompactEnabled: false })
    logError('自动压缩配置初始化', error)
  }).then(() => refreshHost(true)).then(async () => {
    if (!signal.aborted) {
      remoteFleetTimer = setInterval(() => {
        const visible = boardWindowState.drawerState === 'expanded' || windowState.visible
        if (!visible) {
          // Keep remote fleet discovery running in the background (throttled) even when windows are hidden,
          // because remote session metadata powers both the board and compact planning.
          if (now() - lastHiddenRemoteRefreshAt < HIDDEN_REMOTE_REFRESH_MS) return
          lastHiddenRemoteRefreshAt = now()
          void refreshRemoteFleet().catch(() => {})
          return
        }
        void refreshBoardCache().then(() => refreshRemoteFleet()).catch(() => {})
      }, 10_000)
      remoteFleetTimer.unref?.()
    }
  })
  scheduleScan(2000)
  void localCatalogReady.then(() => {
    if (!signal.aborted) void syncKernelModels()
  })
  void Promise.all([hydrate, localCatalogReady]).then(() => {
    watchKernelConfigFiles()
    if (!signal.aborted) routesFileTimer = setInterval(pollAgentRoutesFile, 2500)
  }).catch(() => {})

  bridge.rpc.register('dispatch.get', async (input: LedgerQuery = {}): Promise<LedgerPage> => {
    await fastReady
    const q = (input.search ?? '').trim().toLowerCase()
    const filtered = ledger.filter(row => {
      if (input.depthTier) {
        if (input.depthTier === 'over_threshold') {
          if (!row.needsCompact && row.depthTier !== 'over_threshold') return false
        } else if (row.depthTier !== input.depthTier) {
          return false
        }
      }
      if (input.taskCategory && row.taskCategory !== input.taskCategory) return false
      if (input.dominantOccupancy && row.dominantOccupancy !== input.dominantOccupancy) return false
      if (q) {
        const hay = [
          row.title,
          row.workspace,
          row.agent,
          row.model ?? '',
          row.sessionId,
          ...row.topConsumers.map(c => c.label)
        ].join(' ').toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })

    filtered.sort((left, right) => {
      const byRecent = right.updatedAt - left.updatedAt
      const byTotal = right.totalTokens - left.totalTokens
      if (input.sortBy === 'effective_tps') return (right.effectiveTps ?? -1) - (left.effectiveTps ?? -1) || byTotal || byRecent
      if (input.sortBy === 'current_context') {
        return (right.currentContext ?? 0) - (left.currentContext ?? 0) || byTotal || byRecent
      }
      return input.sortBy === 'total_tokens' ? byTotal || byRecent : byRecent
    })

    const pageSize = Math.min(
      100,
      Math.max(5, Number.isSafeInteger(input.pageSize) && (input.pageSize as number) > 0 ? input.pageSize! : globalSettings.overviewPageSize)
    )
    const maxPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1)
    const page = Math.min(Math.max(0, Number.isSafeInteger(input.page) ? input.page! : 0), maxPage)
    const sessions = filtered.slice(page * pageSize, (page + 1) * pageSize).map(toSessionRow)
    return {
      globalSettings,
      globalSettingsRevision,
      summary,
      activeNeedsCompactCount: activeNeedsCompactCount(),
      botSync: botSyncStatus,
      sessions,
      totalMatches: filtered.length,
      page,
      pageSize,
      scanning,
      memorySummary: memoryManager.getSummary(),
      mcpHubSummary: mcpHubManager.getSummary()
    }
  })

  bridge.rpc.register('dispatch.config.get', async () => {
    await fastReady
    return config
  })

  bridge.rpc.register('dispatch.config.save', async input => {
    const raw = input?.config
    if (!raw || typeof raw !== 'object') throw new Error('配置载荷无效')
    return queueSettings(async () => {
      if (guardInitializationError) throw guardInitializationError
      const syncCodexChanged = typeof raw.syncCodexAutoCompactLimit === 'boolean' && raw.syncCodexAutoCompactLimit !== config.syncCodexAutoCompactLimit
      const promptInjectionChanged = typeof raw.enablePromptInjection === 'boolean' && raw.enablePromptInjection !== config.enablePromptInjection
      const baseRules = rules()
      const nextRules = syncCodexChanged
        ? { ...baseRules, codex: { ...baseRules.codex, syncNativeConfig: raw.syncCodexAutoCompactLimit! } }
        : baseRules
      let storedBot: unknown = raw.botInjection ?? config.botInjection
      if (raw.botInjection === undefined && promptInjectionChanged) {
        storedBot = { ...config.botInjection, enabled: raw.enablePromptInjection }
      }
      const normalized = normalizeConfig({
        ...raw,
        guardShowWaiting: raw.guardShowWaiting ?? config.guardShowWaiting,
        syncCodexAutoCompactLimit: nextRules.codex.syncNativeConfig
      }, raw.routingRules, storedBot)
      if (raw.botInjection === undefined && promptInjectionChanged) {
        normalized.botInjection = { ...normalized.botInjection, enabled: raw.enablePromptInjection! }
      }
      const next = { ...normalized, compactRulesByAgent: nextRules }
      if (
        next.maxContextTokens !== raw.maxContextTokens ||
        next.maxTurnsInterval !== raw.maxTurnsInterval ||
        next.compactCommand !== (raw.compactCommand ?? '').trim()
      ) {
        throw new Error('阈值或压缩指令不在允许范围内')
      }
      validateInjectionPatch(raw)
      try {
        const previous = config
        await applySettingsConfig(next, false, async () => {
          await orca.storage.set(STORAGE_GUARD_ENABLED, next.autoCompactEnabled)
          savedGuardEnabled = next.autoCompactEnabled
          for (const key of settingKeys) {
            if (next[key] !== previous[key]) {
              await orca.settings.set(key, next[key] ?? false)
              if (key === 'autoCompactEnabled') lastSettingsGuard = next.autoCompactEnabled
            }
          }
          await storeRoutingConfig(next.routingRules)
          await storeInjections(next, previous)
          if (syncCodexChanged) {
            await orca.storage.set(STORAGE_COMPACT_RULES, nextRules as unknown as JsonValue)
            await orca.storage.set(STORAGE_RULES_MIGRATION, COMPACT_RULES_MIGRATION_VERSION)
          }
          if (next.guardShowWaiting !== previous.guardShowWaiting) {
            await syncGlobalGuardShowWaiting(Boolean(next.guardShowWaiting))
          }
        })
      } catch (error) {
        await reloadConfig()
        throw error
      }
      return config
    })
  })

  function validateInjectionPatch(raw: { botInjection?: unknown; routingRules?: unknown }) {
    validateRoutingText(raw.routingRules)
    if (raw.botInjection !== undefined) {
      const box = object(raw.botInjection)
      if (box !== raw.botInjection || (box.enabled !== undefined && typeof box.enabled !== 'boolean') ||
          (box.text !== undefined && (typeof box.text !== 'string' || box.text.length > limits.promptBoxMax ||
            /<!-- omtc:bot-orchestration:(begin|end) -->/.test(box.text)))) {
        throw new Error('注入配置无效')
      }
      if (box.includeRouting !== undefined && typeof box.includeRouting !== 'boolean') {
        throw new Error('模型路由开关必须是布尔值')
      }
    }
  }

  bridge.rpc.register('dispatch.botSync.get', async () => {
    await Promise.allSettled([settingsQueue, soulCleanupChain])
    return botSyncStatus
  })

  bridge.rpc.register('dispatch.botSoul.cleanup', async () => {
    return queueSettings(async () => cleanSoulBlocks())
  })

  bridge.rpc.register('dispatch.injections.patch', input => {
    validateInjectionPatch(input ?? {})
    return queueSettings(async () => {
      const previous = config
      const next = { ...previous,
        botInjection: { ...previous.botInjection, ...input?.botInjection }
      }
      next.enablePromptInjection = next.botInjection.enabled
      try {
        await applySettingsConfig(next, false, async () => {
          await storeInjections(next, previous)
          if (next.botInjection.enabled !== previous.botInjection.enabled) {
            await orca.settings.set('enablePromptInjection', next.botInjection.enabled)
          }
        })
      } catch (error) {
        await reloadConfig()
        throw error
      }
      return config
    })
  })

  bridge.rpc.register('guard.setEnabled', input => {
    if (typeof input?.enabled !== 'boolean') throw new Error('自动压缩开关必须是布尔值')
    return queueSettings(async () => {
      if (guardInitializationError) throw guardInitializationError
      const next = { ...config, autoCompactEnabled: input.enabled }
      await applySettingsConfig(next, false, async () => {
        await orca.storage.set(STORAGE_GUARD_ENABLED, input.enabled)
        savedGuardEnabled = input.enabled
        await orca.settings.set('autoCompactEnabled', input.enabled)
        lastSettingsGuard = input.enabled
      })
      return { autoCompactEnabled: config.autoCompactEnabled }
    })
  })

  function validateRuleRequest(input: unknown, reset = false) {
    const value = object(input)
    const allowed = reset ? ['agent', 'expectedRevision', 'mutationId'] : ['agent', 'patch', 'expectedRevision', 'mutationId']
    if (Object.keys(value).some(key => !allowed.includes(key)) ||
      (value.expectedRevision !== undefined && (!Number.isSafeInteger(value.expectedRevision) || Number(value.expectedRevision) < 0)) ||
      (value.mutationId !== undefined && (typeof value.mutationId !== 'string' || value.mutationId.length > 120))) {
      throw Object.assign(new Error('规则请求无效'), { code: 'invalid_params' })
    }
    const agent = value.agent as CompactAgent
    const validated = validateCompactPatch(agent, reset ? DEFAULT_COMPACT_RULES_BY_AGENT[agent] : value.patch)
    return { ...validated, expectedRevision: value.expectedRevision, mutationId: value.mutationId as string | undefined }
  }
  async function saveRule(input: ReturnType<typeof validateRuleRequest>) {
    if (guardInitializationError) throw guardInitializationError
    if (input.expectedRevision !== undefined && input.expectedRevision !== guardConfigRevision) {
      throw Object.assign(new Error('规则已更新，请重新合并当前字段'), { code: 'revision_conflict', guardConfigRevision })
    }
    const map = structuredClone(rules())
    Object.assign(map[input.agent], input.patch)
    const normalized = normalizeCompactRules(map)
    await applySettingsConfig({ ...config, compactRulesByAgent: normalized }, false, async () => {
      await orca.storage.set(STORAGE_COMPACT_RULES, normalized as unknown as JsonValue)
    })
    return { agent: input.agent, rule: rules()[input.agent], compactRulesByAgent: rules(), guardConfigRevision, ...(input.mutationId !== undefined ? { mutationId: input.mutationId } : {}), codexEngineSync: nativeState() }
  }
  bridge.rpc.register('guard.rules.patch', input => { const validated = validateRuleRequest(input); return queueSettings(() => saveRule(validated)) })
  bridge.rpc.register('guard.rules.reset', input => { const validated = validateRuleRequest(input, true); return queueSettings(() => saveRule(validated)) })
  bridge.rpc.register('guard.preferences.patch', input => {
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => key !== 'guardShowWaiting') ||
      (input.guardShowWaiting !== undefined && typeof input.guardShowWaiting !== 'boolean')) throw Object.assign(new Error('展示偏好无效'), { code: 'invalid_params' })
    return queueSettings(async () => {
      const guardShowWaiting = input.guardShowWaiting ?? Boolean(config.guardShowWaiting)
      await applySettingsConfig({ ...config, guardShowWaiting }, false, async () => {
        await orca.settings.set('guardShowWaiting', guardShowWaiting)
        await syncGlobalGuardShowWaiting(guardShowWaiting)
      })
      return { guardShowWaiting }
    })
  })

  bridge.rpc.register('settings.get', async () => {
    await fastReady
    return {
      globalSettings,
      globalSettingsRevision,
      memorySummary: memoryManager.getSummary(),
      mcpHubSummary: mcpHubManager.getSummary()
    }
  })

  bridge.rpc.register('settings.patch', async input => {
    const patch = input?.patch
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        !patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw Object.assign(new Error('全局设置载荷无效'), { code: 'invalid_params' })
    }
    await hydrate.catch(() => {})
    return queueSettings(() => applyGlobalSettings({ ...globalSettings, ...patch }))
  })

  bridge.rpc.register('settings.reset', async () => {
    await hydrate.catch(() => {})
    return queueSettings(() => applyGlobalSettings(DEFAULT_GLOBAL_SETTINGS))
  })

  bridge.rpc.register('dispatch.openSession', async (input, { signal: requestSignal }) => {
    await ready
    return openSession(input, requestSignal)
  })

  bridge.rpc.register('board.getState', async input => {
    await fastReady
    boardQuery = input?.scope === 'all' ? { scope: 'all', idleLimit: input.idleLimit, expandedLimits: input.expandedLimits } : { scope: 'active' }
    const { snapshot, signature } = boardSnapshot()
    lastBoardSignature = signature
    boardTrees = new Map([...snapshot.standaloneWorktrees, ...snapshot.managedWorktrees].map(tree => [tree.id, tree]))
    boardBots = new Map(snapshot.bots.map(bot => [bot.id, bot]))
    if (!boardCacheFresh(5000)) void refreshBoardCache(5000).then(publishBoard).catch(() => {})
    return { ...snapshot, ...presentation() }
  })
  async function openBoard() {
    await ensureFloatingStarted()
    if (boardWindowState.pinned) await boardWindow.setPinned(true)
    boardWindowState = await boardWindow.open()
    await persistBoardState()
    return boardWindowState
  }
  bridge.rpc.register('board.saveViewport', async value => {
    if (!validViewport(value)) throw Object.assign(new Error('看板视口参数无效'), { code: 'invalid_params' })
    const { panX, panY, scale } = value
    boardWindowState = { ...boardWindowState, boardViewport: { panX, panY, scale } }
    await persistBoardState()
  })
  bridge.rpc.register('board.openWindow', openBoard)
  bridge.rpc.register('board.tuckWindow', async () => {
    boardWindowState = await boardWindow.tuck()
    await persistBoardState()
    return boardWindowState
  })
  bridge.rpc.register('board.closeWindow', async () => {
    boardWindowState = await boardWindow.close()
    await persistBoardState()
    return boardWindowState
  })
  bridge.rpc.register('board.setPinned', async input => {
    if (!input || typeof input.pinned !== 'boolean') throw Object.assign(new Error('看板置顶参数无效'), { code: 'invalid_params' })
    boardWindowState = await boardWindow.setPinned(input.pinned)
    await persistBoardState()
    return boardWindowState
  })
  bridge.rpc.register('board.setDockMode', async input => {
    if (!input || input.mode !== 'horizontal' && input.mode !== 'vertical') throw Object.assign(new Error('看板停靠模式无效'), { code: 'invalid_params' })
    boardWindowState = boardWindow.setDockMode ? await boardWindow.setDockMode(input.mode) : { ...boardWindowState, dockMode: input.mode }
    await persistBoardState()
    return boardWindowState
  })
  bridge.rpc.register('board.setDirection', async input => {
    if (!input || input.direction !== 'lr' && input.direction !== 'tb') throw Object.assign(new Error('看板拓扑方向无效'), { code: 'invalid_params' })
    const mode = boardWindowState.dockMode === 'vertical' ? 'vertical' : 'horizontal'
    boardWindowState = { ...boardWindowState, directionByMode: { ...(boardWindowState.directionByMode ?? { horizontal: 'lr', vertical: 'lr' }), [mode]: input.direction } }
    await persistBoardState()
    pushPresentation()
    return boardWindowState
  })
  bridge.rpc.register('board.openNode', async (input, { signal: requestSignal }) => {
    if (!input || input.kind !== 'session' && input.kind !== 'worktree' && input.kind !== 'bot') throw Object.assign(new Error('看板目标无效'), { code: 'invalid_params' })
    await ready
    const row = input.kind === 'session' ? byKey.get(input.key) : undefined
    let opened: OpenSessionResult = { ok: false, reason: 'not_found', hint: '看板目标已更新，请刷新后重试' }
    if (input.kind === 'session' && row && boardOnline(toSessionRow(row), now())) {
      await boardWindow.prepareJump?.()
      opened = await openSession({ key: input.key }, requestSignal)
    } else if (input.kind === 'worktree' || input.kind === 'bot') {
      const node = input.kind === 'bot' ? boardBots.get(input.id) : boardTrees.get(input.id)
      const workspace = node && ('homeWorktreeId' in node
        ? workspaceLookup(mergedWorkspaces())([node.homeWorktreeId], node.botFolder, node.hostId)
        : workspaceLookup(mergedWorkspaces())([node.worktreeId], node.workspacePath, node.hostId))
      const nodeHostId = workspace?.hostId ?? (node && 'hostId' in node ? node.hostId : null) ?? null
      if (nodeHostId && nodeHostId !== 'local') {
        await boardWindow.prepareJump?.()
        const environment = remoteFleet.environments.get(nodeHostId)
        const revealed = await revealRemoteViaCli(nodeHostId, environment, workspace?.id ?? ('worktreeId' in node! ? node.worktreeId : null), null, requestSignal)
        if (workspace && orca.host.has('workspace.open')) {
          await orca.host.call('workspace.open', { workspaceId: workspace.id }, { signal: requestSignal }).catch(() => undefined)
        }
        if (revealed || workspace) opened = { ok: true, mode: 'opened_workspace', hint: '已打开远程工作树' }
      } else if (workspace && orca.host.has('workspace.open')) {
        await boardWindow.prepareJump?.()
        const result = await orca.host.call('workspace.open', { workspaceId: workspace.id }, { signal: requestSignal })
        if (result.opened) opened = { ok: true, mode: 'opened_workspace', hint: '已打开工作树' }
      }
    }
    if (!opened.ok) return { ...opened, windowState: boardWindowState }
    boardWindowState = await boardWindow.afterJump()
    await persistBoardState()
    return { ...opened, windowState: boardWindowState }
  })

  bridge.rpc.register('routes.export', async (): Promise<OmczRoutesExportPayload> => {
    await settingsQueue
    const exportTarget = (target: RouteTarget): RouteTarget => ({
      ...target,
      model: stripModelRouteGroupPrefix(target.model),
      ...(target.unmatchedModel ? { unmatchedModel: stripModelRouteGroupPrefix(target.unmatchedModel) } : {})
    })
    return {
      format: 'omcz-routes.v1',

      rules: config.routingRules.map(rule => ({
        ...rule,
        primary: exportTarget(rule.primary),
        fallbacks: rule.fallbacks.map(exportTarget)
      }))
    }
  })

  bridge.rpc.register('routes.import', async ({ json, persist }) => {
    await localCatalogReady
    return queueSettings(async () => {
      const result = mapImportedRoutes(json, currentCatalog())
      return persist === false ? result : saveImportedRoutes(result)
    })
  })

  bridge.rpc.register('analysis.preparePrompt', async () => {
    await Promise.all([ready, localCatalogReady])
    await (scanDone ?? (hasScanned ? undefined : startScan()))
    return prepareAnalysisPrompt(analysisHome, ledger, summary, currentCatalog())
  })

  bridge.rpc.register('analysis.loadRoutesFile', async input => {
    await localCatalogReady
    return queueSettings(() => loadAgentRoutesFile(input?.apply === true))
  })

  bridge.rpc.register('kernel.getModels', async () => {
    await localCatalogReady
    return currentCatalog()
  })

  bridge.rpc.register('kernel.refreshModels', async () => {
    await localCatalogReady
    await refreshLocalCatalog(catalog)
    return syncKernelModels()
  })

  bridge.rpc.register('guard.getState', async (): Promise<GuardState> => {
    await fastReady
    if (guardInitializationError) throw guardInitializationError
    const waiting = (row: LedgerSession) => hasFreshAutoEvidence(row) && (row.liveState === 'waiting' || row.liveState === 'blocked') &&
      Boolean(row.terminalId || row.orcaSessionId)
    const awaitingIdleGate = (row: LedgerSession) => Boolean(row.running && row.ruleAgent && rules()[row.ruleAgent].idleGateEnabled &&
      autoCompactRow(row.key, row.ruleAgent) && (row.liveState === 'done' || row.liveState === 'waiting'))
    const hardCapCooling = (row: LedgerSession) => {
      if (!hasFreshAutoEvidence(row) || !row.running || !row.hardCapReached || !row.needsCompact || !isSafeIdle(row)) return false
      const sessionRow = toSessionRow(row)
      return sessionRow.compactStatus === 'pending_turn_end' &&
        /硬顶.*冷却中/.test(String(sessionRow.compactStatusDetail || ''))
    }
    const showOnline = (row: LedgerSession) => hasFreshAutoEvidence(row) && (
      row.isActivelyRunning || awaitingIdleGate(row) || hardCapCooling(row) || (config.guardShowWaiting === true && waiting(row)) ||
      (row.needsCompact && compactDispatchStates.has(row.key)))
    const onlineSessions = ledger
      .filter(showOnline)
      .sort((a, b) => b.waterlineRatio - a.waterlineRatio || b.updatedAt - a.updatedAt)
      .map(toSessionRow)
    return {
      guardConfigRevision,
      compactRulesByAgent: rules(),
      config: {
        compactRulesByAgent: rules(),
        autoCompactEnabled: config.autoCompactEnabled,
        syncCodexAutoCompactLimit: config.syncCodexAutoCompactLimit,
        guardShowWaiting: config.guardShowWaiting,
        maxContextTokens: config.maxContextTokens,
        maxTurnsInterval: config.maxTurnsInterval,
        compactCommand: config.compactCommand
      },
      codexEngineSync: nativeState(),
      onlineSessions,
      activeNeedsCompactCount: activeNeedsCompactCount(),
      hiddenIdleCount: ledger.filter(row => !hasFreshAutoEvidence(row) || (!showOnline(row) &&
        (row.liveState === 'done' || row.liveState === 'offline' || row.liveState === null))).length,
      waitingCount: ledger.filter(waiting).length,
      compactDailyStat: normalizeCompactDailyStat(compactDailyStat, now()),
      compactLogs,
      ...(externalConfigWarnings.length ? { externalConfigWarnings } : {}),
      scanning,
      globalSettings,
      globalSettingsRevision
    }
  })

  bridge.rpc.register('session.sendCompact', async ({ key }, { signal: requestSignal }): Promise<CompactActionResult> => {
    await ready
    const row = byKey.get(key)
    if (!row) throw new Error('未找到目标会话，请刷新后重试')
    return dispatchCompact(row, 'manual', requestSignal)
  })

  bridge.rpc.register('memory.getState', () => {
    const current = memoryManager.getState()
    if ((backgroundMemoryScanEnabled || deps.memoryAdapter) && !current.summary.scanning) {
      void fastReady.then(() => scheduleMemoryScan()).catch(() => {})
    }
    return current
  })

  bridge.rpc.register('memory.refresh', async (input, { signal: requestSignal }) => {
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    if (floatingTogglesPending) await windowActions
    await memoryManager.refresh({ force: input?.force !== false, signal: reqSignal })
    persistMemory()
    publishMemory()
    return memoryManager.getState()
  })

  bridge.rpc.register('memory.reclaimOne', async (input, { signal: requestSignal }) => {
    if (!input || typeof input.id !== 'string' || !input.id.trim()) {
      throw Object.assign(new Error('目标资源 ID 无效'), { code: 'invalid_params' })
    }
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    const res = await memoryManager.reclaimOne(input.id.trim(), { signal: reqSignal })
    persistMemory()
    publishMemory()
    return res
  })

  bridge.rpc.register('memory.reclaimSmart', async (input, { signal: requestSignal }) => {
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    const res = await memoryManager.reclaimSmart({
      includeT1: input?.includeT1 !== false,
      trigger: 'manual_smart',
      signal: reqSignal
    })
    persistMemory()
    publishMemory()
    return res
  })

  bridge.rpc.register('memory.setPin', async input => {
    if (!input || typeof input.id !== 'string' || !input.id.trim()) {
      throw Object.assign(new Error('目标资源 ID 无效'), { code: 'invalid_params' })
    }
    await hydrate.catch(() => {})
    const next = memoryManager.setPin(input.id.trim(), Boolean(input.pinned))
    persistMemory()
    publishMemory()
    return next
  })

  bridge.rpc.register('memory.openHoldout', async (input, { signal: requestSignal }) => {
    if (!input || typeof input.id !== 'string' || !input.id.trim()) {
      throw Object.assign(new Error('目标工作树 ID 无效'), { code: 'invalid_params' })
    }
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    return memoryManager.openHoldout(input.id.trim(), input.mode === 'diff' ? 'diff' : 'workspace', { signal: reqSignal })
  })

  bridge.rpc.register('memory.openItem', async (input, { signal: requestSignal }) => {
    if (!input || typeof input.id !== 'string' || !input.id.trim()) {
      throw Object.assign(new Error('目标资源 ID 无效'), { code: 'invalid_params' })
    }
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    return memoryManager.openItem(input.id.trim(), input.mode === 'diff' ? 'diff' : 'default', { signal: reqSignal })
  })

  bridge.rpc.register('mcpHub.getState', () => {
    return mcpHubManager.getState()
  })

  bridge.rpc.register('mcpHub.rescan', async (input, { signal: requestSignal }) => {
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    const applyTakeover = typeof input?.applyTakeover === 'boolean'
      ? input.applyTakeover
      : globalSettings.mcpHubEnabled && globalSettings.mcpHubAutoTakeover
    const next = await mcpHubManager.rescan({ applyTakeover, signal: reqSignal })
    persistMcpHub()
    publishMcpHub()
    return next
  })

  bridge.rpc.register('mcpHub.setServerEnabled', async (input, { signal: requestSignal }) => {
    if (!input || typeof input.id !== 'string' || !input.id.trim() || typeof input.enabled !== 'boolean') {
      throw Object.assign(new Error('目标 MCP 服务参数无效'), { code: 'invalid_params' })
    }
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    const res = await mcpHubManager.setServerEnabled(input.id.trim(), input.enabled, reqSignal)
    persistMcpHub()
    publishMcpHub()
    return res
  })

  bridge.rpc.register('mcpHub.hibernateServer', async (input, { signal: requestSignal }) => {
    if (!input || typeof input.id !== 'string' || !input.id.trim()) {
      throw Object.assign(new Error('目标 MCP 服务 ID 无效'), { code: 'invalid_params' })
    }
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    const res = await mcpHubManager.hibernateServer(input.id.trim(), reqSignal)
    persistMcpHub()
    publishMcpHub()
    return res
  })

  bridge.rpc.register('mcpHub.restoreNative', async (_input, { signal: requestSignal }) => {
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    // Disable auto-takeover as part of an explicit restore so config file watchers do not immediately re-takeover.
    if (globalSettings.mcpHubAutoTakeover) {
      await applyGlobalSettings({ ...globalSettings, mcpHubAutoTakeover: false })
    }
    const res = await mcpHubManager.restoreNative(reqSignal)
    persistMcpHub()
    publishMcpHub()
    return res
  })

  bridge.rpc.register('mcpHub.applyTakeover', async (_input, { signal: requestSignal }) => {
    await hydrate.catch(() => {})
    const reqSignal = AbortSignal.any([signal, requestSignal])
    const res = await mcpHubManager.applyTakeover(reqSignal)
    persistMcpHub()
    publishMcpHub()
    return res
  })

  function refresh(): { scanning: boolean } {
    void refreshHost(true).catch(error => {
      if (!signal.aborted) logError('dispatch.refresh host', error)
    })
    startScan(true)
    return { scanning }
  }

  async function toggleFloating(): Promise<void> {
    try {
      if (++floatingTogglesPending === 1) {
        floatingProgressTimer = setTimeout(() => {
          if (signal.aborted) return
          floatingProgressVisible = true
          updateStatus()
        }, windowState.connected && windowState.hwnd ? 800 : 0)
      }
      await windowAction(() => floating.toggle())
    } catch (error) {
      if (signal.aborted) return
      logError('dispatch.toggleFloating', error)
      if (orca.host.has('notifications.show')) {
        void orca.host.call('notifications.show', {
          title: 'omtc · 悬浮窗启动失败',
          body: error instanceof Error ? error.message : String(error)
        }).catch(error => { if (!signal.aborted) logError('notifications.show', error) })
      }
    } finally {
      if (--floatingTogglesPending === 0) {
        clearTimeout(floatingProgressTimer)
        if (pendingPublication !== undefined) {
          const force = pendingPublication
          pendingPublication = undefined
          setImmediate(() => publish(force))
        }
        if (floatingProgressVisible) {
          floatingProgressVisible = false
          if (!signal.aborted) updateStatus()
        }
      }
    }
  }

  bridge.rpc.register('window.getState', () => windowAction(() => floating.getState(), false))
  bridge.rpc.register('window.setTopmost', input => {
    if (typeof input?.value !== 'boolean') throw Object.assign(new Error('invalid_params'), { code: 'invalid_params' })
    return windowAction(() => floating.setTopmost(input.value))
  })
  bridge.rpc.register('window.chrome', async input => {
    if (!input || !['panel', 'board'].includes(input.window) || !['refresh', 'minimize', 'maximize', 'sync'].includes(input.action)) {
      throw Object.assign(new Error('窗口动作无效'), { code: 'invalid_params' })
    }
    if (input.action === 'sync') return broadcastPresentation()
    if (input.action === 'refresh') {
      refresh()
      bridge.events.emit('dispatch.refresh.requested', { scanning })
      bridge.events.emit('ui', { type: 'ui', event: 'refresh' })
      return
    }
    const target = input.window === 'board' ? boardWindow : floating
    if (input.action === 'maximize') await target.maximize?.()
    else await target.minimize?.()
  })
  bridge.rpc.register('window.minimize', () => windowAction(() => floating.minimize?.() ?? floating.hide()))
  bridge.rpc.register('window.close', () => windowAction(() => floating.close()))
  bridge.rpc.register('window.move', input => {
    if (![input?.x, input?.y].every(value => Number.isInteger(value) && Math.abs(value) <= 100000)) {
      throw Object.assign(new Error('invalid_params'), { code: 'invalid_params' })
    }
    return windowAction(() => floating.move(input.x, input.y))
  })
  bridge.rpc.register('window.resetLayout', input => {
    const mode = input?.mode ?? 'all'
    if (mode !== 'size' && mode !== 'position' && mode !== 'all') {
      throw Object.assign(new Error('invalid_params'), { code: 'invalid_params' })
    }
    return windowAction(() => {
      if (floating.resetLayout) return floating.resetLayout(mode as FloatingLayoutResetMode)
      const nextPrefs = resetFloatingPrefs(floatingPrefs(windowState), mode as FloatingLayoutResetMode)
      return floating.restore(nextPrefs)
    })
  })
  bridge.rpc.register('window.setSettingsOpen', input => {
    if (typeof input?.open !== 'boolean') {
      throw Object.assign(new Error('invalid_params'), { code: 'invalid_params' })
    }
    return windowAction(() => {
      if (floating.setSettingsOpen) return floating.setSettingsOpen(input.open)
      return Promise.resolve({ ...windowState, settingsOpen: input.open })
    }, false)
  })
  bridge.rpc.register('dispatch.refresh', refresh)
  orca.commands.register('dispatch.refresh', () => {
    setImmediate(() => {
      if (signal.aborted) return
      try { refresh() } catch (error) { logError('dispatch.refresh', error) }
    })
    return '正在增量刷新会话内容占用剖析与自动压缩水位'
  })
  let boardActions = Promise.resolve()
  orca.commands.register('dispatch.toggleBoard', () => {
    boardActions = boardActions.then(async () => {
      await fastReady
      if (boardWindowState.visible) {
        boardWindowState = await boardWindow.tuck()
        await persistBoardState()
      } else await openBoard()
    }).catch(error => { if (!signal.aborted) logError('dispatch.toggleBoard', error) })
    return '已提交 omtc 全局看板切换'
  })
  orca.commands.register('dispatch.toggleFloating', () => {
    void toggleFloating()
    return '已提交 omtc 悬浮窗切换'
  })

  let stopping: Promise<void> | undefined
  return {
    floatingHttp,
    ready,
    dispose() {
      return stopping ??= (async () => {
        controller.abort()
        closeKernelConfigWatchers()
        floatingHttp.closeAllSse()
        clearTimeout(mcpHubBootTimer)
        mcpHubBootTimer = undefined
        committedBotText = null
        // Stop config watchers before restoring external files so teardown never re-applies changes.
        mcpHubManager.dispose()
        const cleanupCodexOnDispose = async () => {
          let managed = codexManaged
          if (!managed || managed.path !== codexConfigPath) {
            const stored = object(await orca.storage.get(STORAGE_CODEX_MANAGED).catch(() => null))
            if (typeof stored.path === 'string' && typeof stored.lastWrittenLimit === 'number') {
              managed = { path: stored.path, lastWrittenLimit: stored.lastWrittenLimit }
            }
          }
          if (!managed) return
          const result = await clearCodexAutoCompactLimit(managed.path, managed.lastWrittenLimit).catch(() => null)
          if (result?.synced) {
            await orca.storage.delete(STORAGE_CODEX_MANAGED).catch(() => {})
            if (codexManaged?.path === managed.path) codexManaged = null
          }
        }
        try {
          await Promise.all([
            within(windowPersistence, 1200, () => {}),
            within(boardPersistence, 1200, () => {}),
            floatingHttp.close(),
            within(boardWindow.dispose(), 1500, () => {}),
            within(botSync.close({ cleanSoul: true }), 2500, () => {}),
            within(cleanupCodexOnDispose(), 2000, () => {}),
            within(mcpHubManager.handleWorkerDispose({ restoreImmediately: true }), 4000, () => {
              try {
                const fallbackLedger = deps.mcpHubDeps?.ledgerPath ?? join(resolvePluginDataPaths().dataDir, 'mcp-hub-backup-ledger.json')
                restoreMcpHubLedgerSync(fallbackLedger)
              } catch {}
            })
          ])
        } finally {
          floatingHttp.clearSessions()
          try {
            await within(floating.dispose(), 1200, () => {})
          } finally {
            unsubscribeWindow()
            clearTimeout(refreshTimer)
            clearTimeout(scanTimer)
            clearTimeout(idleTimer)
            clearTimeout(settingsChangedTimer)
            clearTimeout(memoryBootTimer)
            memoryBootTimer = undefined
            clearInterval(routesFileTimer)
            clearInterval(memoryTimer)
            clearInterval(remoteFleetTimer)
            memoryTimer = undefined
            memoryManager.dispose?.()
            for (const timer of agyRetryTimers.values()) clearTimeout(timer)
            agyRetryTimers.clear()
          }
        }
      })()
    }
  }
}

let activeWorker: ReturnType<typeof createWorker> | undefined

export default function activate(orca: OrcaWorkerApi, deps?: WorkerDeps): void {
  activeWorker = createWorker(orca, deps)
}

export async function deactivate(): Promise<void> {
  const worker = activeWorker
  try {
    await worker?.dispose()
  } finally {
    if (activeWorker === worker) activeWorker = undefined
  }
}
