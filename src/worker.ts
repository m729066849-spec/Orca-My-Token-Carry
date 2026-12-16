import { readFile, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import type { HostResult, JsonValue, PluginEvents } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import { prepareAnalysisPrompt, routesFilePath } from './analysis'
import {
  assembleLedger,
  extractOrcaSessionIdFromPaneKey,
  localWorkspace,
  object,
  sessionKey,
  summarize,
  workspaceLookup,
  type LedgerSession,
  type LiveAgentInfo
} from './audit'
import { createFileAudit, type AuditSnapshot } from './audit-files'
import { clearCodexAutoCompactLimit, defaultCodexConfigPath, writeCodexAutoCompactLimit, type CodexSyncResult } from './codex-config'
import { planCompact } from './compact-channel'
import {
  createFloatingHttpServer, createFloatingWindowController, createPanelBridge,
  floatingPrefs, initialFloatingState, within, type FloatingWindowController, type FloatingWindowSnapshot
} from './floating-window'
import {
  catalogFromSessions, createKernelBridge, mergeKernelAgents, normalizeCatalog,
  type BotChatInfo, type InjectionScopeIndex, type KernelBridge, type KernelDeps, type TerminalIdentity
} from './kernel'
import { readSessionLinks, type SessionLink } from './session-links'
import {
  compilePrompts,
  configDefaults,
  defaultRoutingRules,
  limits,
  matchImportedRouteTarget,
  migrateRoutingRule,
  normalizeInjectionScope,
  normalizePrompts,
  normalizeStageFence,
  RULE_MARKER,
  scopeAllowsCaller,
  stripModelRouteGroupPrefix,
  type AgentRoutesFileResult,
  type CompactActionResult,
  type CompactDailyStat,
  type CompactLogEntry,
  type DeepLinkHistoryMode,
  type DispatchConfig,
  type GuardState,
  type InjectionScope,
  type KernelCatalog,
  type LedgerPage,
  type LedgerQuery,
  type OmczRoutesExportPayload,
  type OpenSessionResult,
  type PromptsConfig,
  type RoutesImportResult,
  type RoutingRule,
  type RouteTarget,
  type SessionRow
} from './protocol'

export { RULE_MARKER }
export type { FloatingBounds, FloatingWindowController, FloatingWindowPrefs, FloatingWindowSnapshot } from './floating-window'

const PAGE_SIZE = 24
const MAX_COMPACT_LOGS = 20
const STORAGE_RULES = 'routingRules'
const STORAGE_STAGE_FENCE = 'stageFenceConfig'
const STORAGE_PROMPTS = 'promptBoxes'
const STORAGE_INJECTION_SCOPE = 'injectionScope'
const STORAGE_KERNEL = 'kernelCatalog'
const STORAGE_LOGS = 'compactLogs'
const STORAGE_COOLDOWNS = 'compactCooldowns'
const STORAGE_ASSIST_AT = 'compactAssistAt'
const STORAGE_DAILY_STAT = 'compactDailyStat'
const STORAGE_ROUTES_MTIME = 'lastAgentRoutesMtimeMs'
const STORAGE_FLOATING = 'floatingWindow'
const STORAGE_GUARD_ENABLED = 'autoCompactEnabled'
const COMPACT_ACCEPTED_DETAIL = '已自动下发 /compact 指令（渠道已接收，当前轮收尾执行）'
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
type Binding = { sessionId: string; workspaceId: string | null; agent?: string; paneKey?: string }
type ObservedBinding = Binding & { since: number }
type CooldownRecord = { at: number; turns: number }
type HostSessionLink = { key: string; mode?: DeepLinkHistoryMode }
export type WorkerDeps = {
  files?: ReturnType<typeof createFileAudit>
  kernel?: KernelBridge
  kernelDeps?: KernelDeps
  readSessionLinks?: typeof readSessionLinks
  now?: () => number
  analysisHome?: string
  codexConfigPath?: string
  floating?: FloatingWindowController
  floatingHttpPort?: number
  panelBridge?: ReturnType<typeof createPanelBridge>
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

function mapImportedRoutes(json: unknown, catalog: KernelCatalog): RoutesImportResult {
  const payload = object(json)
  const raw = Array.isArray(json) ? json : payload.rules ?? payload.routes
  if (!Array.isArray(raw) || (payload.format !== undefined && payload.format !== 'omcz-routes.v1')) {
    throw new Error('无效的路由 JSON，支持 omcz-routes.v1、routes 对象或规则数组')
  }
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
  const hasPrompts = Object.hasOwn(payload, 'prompts')
  const hasTopLevelPrompts = Object.hasOwn(payload, 'relayPrompt') || Object.hasOwn(payload, 'workerFencePrompt')
  const stageFence = payload.stageFenceConfig === undefined ? undefined : normalizeStageFence(payload.stageFenceConfig)
  const prompts = hasPrompts || hasTopLevelPrompts
    ? normalizePrompts(hasPrompts ? payload.prompts : payload)
    : stageFence && normalizePrompts(undefined, payload.stageFenceConfig)
  return {
    rules: rules.map(rule => ({ ...rule, primary: match(rule.primary), fallbacks: rule.fallbacks.map(match) })),
    ...(Object.hasOwn(payload, 'injectionScope') ? { injectionScope: normalizeInjectionScope(payload.injectionScope) } : {}),
    ...(stageFence ? { stageFenceConfig: stageFence } : {}),
    ...(prompts ? { prompts } : {}),
    matchedTargets,
    unmatchedTargets,
    saved: false
  }
}

function normalizeConfig(
  settings: Partial<Record<SettingKey, unknown>>,
  rules?: unknown,
  stageFence?: unknown,
  storedPrompts?: unknown,
  storedInjectionScope?: unknown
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
  return {
    enablePromptInjection: bool(settings.enablePromptInjection, configDefaults.enablePromptInjection),
    injectionScope: normalizeInjectionScope(storedInjectionScope),
    autoCompactEnabled: bool(settings.autoCompactEnabled, configDefaults.autoCompactEnabled),
    syncCodexAutoCompactLimit: bool(settings.syncCodexAutoCompactLimit, configDefaults.syncCodexAutoCompactLimit),
    guardShowWaiting: settings.guardShowWaiting === true,
    maxContextTokens: integer(settings.maxContextTokens, limits.maxContextTokens, configDefaults.maxContextTokens),
    maxTurnsInterval: integer(settings.maxTurnsInterval, limits.maxTurnsInterval, configDefaults.maxTurnsInterval),
    compactCommand: compactCmd,
    extraOrchestrationNotes: notes,
    agentRoutesIngestMode: settings.agentRoutesIngestMode === 'confirm' ? 'confirm' : 'auto',
    routingRules: normalizeRules(rules),
    stageFenceConfig: normalizeStageFence(stageFence),
    prompts: normalizePrompts(storedPrompts, stageFence, notes, configDefaults.extraOrchestrationNotes)
  }
}

function tokenLabel(value: number | null): string {
  if (value === null) return '未知'
  return value >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : String(value)
}

function statusLine(row: LedgerSession | undefined, config: DispatchConfig) {
  if (!config.autoCompactEnabled) {
    return { tone: 'neutral' as const, text: '⚡ omtc · 自动压缩关闭' }
  }
  if (!row) {
    return { tone: 'neutral' as const, text: '⚡ omtc · 自动压缩开启' }
  }
  const usage = `${row.estimatedTurns ? '约' : ''}${row.turns}轮·${tokenLabel(row.currentContext)}`
  if (row.needsCompact) {
    return { tone: 'danger' as const, text: `⚡ omtc · 待压缩 ${usage}` }
  }
  if (row.waterlineRatio >= 0.75) {
    return { tone: 'warning' as const, text: `⚡ omtc · ${usage} · 近压缩线` }
  }
  return { tone: 'success' as const, text: `⚡ omtc · ${usage} · 自动压缩` }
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

function compactCooldownRemaining(prior: CooldownRecord | undefined, turns: number, at: number) {
  if (!prior) return
  const seconds = Math.max(0, Math.ceil((limits.cooldownMs - (at - prior.at)) / 1000))
  const remainingTurns = Math.max(0, limits.cooldownTurns - (turns - prior.turns))
  if (seconds || remainingTurns) return { seconds, turns: remainingTurns }
}

function normalizeCompactDailyStat(raw: unknown, at: number): CompactDailyStat {
  const date = new Date(at)
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  const stat = object(raw)
  const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0
  if (stat.day === day) return { day, autoOk: count(stat.autoOk), manualRemind: count(stat.manualRemind) }
  return { day, autoOk: 0, manualRemind: 0 }
}

export function createWorker(orca: OrcaWorkerApi, deps: WorkerDeps = {}) {
  const files = deps.files ?? createFileAudit()
  const now = deps.now ?? (() => Date.now())
  const kernel = deps.kernel ?? createKernelBridge({ now, ...deps.kernelDeps })
  const loadSessionLinks = deps.readSessionLinks ?? readSessionLinks
  const analysisHome = deps.analysisHome ?? homedir()
  const codexConfigPath = deps.codexConfigPath ?? defaultCodexConfigPath()

  let config: DispatchConfig = { ...configDefaults, routingRules: structuredClone(defaultRoutingRules) }
  let codexSync: CodexSyncResult = { synced: false, configuredLimit: null }
  const compile = () => compilePrompts(config.prompts, config.routingRules)
  let compiledPrompt = compile()
  let catalog: KernelCatalog = { agents: [], syncedAt: now(), source: 'cache' }
  let catalogSync: Promise<KernelCatalog> | undefined

  let history: HostResult<'agent.listSessions'>['sessions'] = []
  let workspaces: HostResult<'workspace.list'>['workspaces'] = []
  let localIds = new Set<string>()
  let focus: Focus = null
  let focusRevision = 0
  let bindingRevision = 0
  let hostAgents: HostAgent[] = []
  let cliLiveAgents: LiveAgentInfo[] = []
  let observedLinks = new Map<string, SessionLink>()
  let botChats = new Map<string, BotChatInfo>()
  let injectionScopeIndex: InjectionScopeIndex = { byTerminal: new Map(), botSessionIds: new Set() }
  let botRefresh: Promise<void> | undefined
  let lastLiveFetchAt = 0

  let audit: AuditSnapshot = { raw: [], indexes: [] }
  let ledger: LedgerSession[] = []
  let summary = summarize(ledger)
  let byKey = new Map<string, LedgerSession>()
  let byTerminal = new Map<string, LedgerSession>()
  let boundSessionIds = new Map<string, string>()
  let byOrcaSessionId = new Map<string, LedgerSession>()
  const observed = new Map<string, ObservedBinding>()

  // Auto-compact runtime tracking (never triggers on initial static sessions!)
  const lastAgentState = new Map<string, string>()
  let compactLogs: CompactLogEntry[] = []
  let cooldowns = new Map<string, CooldownRecord>()
  let compactAssistAt = new Map<string, CooldownRecord>()
  let compactDailyStat = normalizeCompactDailyStat(null, now())
  let compactPersistence = Promise.resolve()
  const inFlightCompact = new Set<string>()

  let revision = 0
  let guardRevision = 0
  let statusKey = ''
  let scanning = false
  let hasScanned = false
  let rescanning = false
  let hostRefresh: Promise<void> | undefined
  let hostDirty = false
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let scanTimer: ReturnType<typeof setTimeout> | undefined
  let scanAt = Infinity
  let scanDone: Promise<void> | undefined
  let settingsQueue = Promise.resolve()
  let savedGuardEnabled: boolean | undefined
  let lastSettingsGuard: unknown
  let guardEpoch = 0
  let settingsChangedTimer: ReturnType<typeof setTimeout> | undefined
  let routesFileTimer: ReturnType<typeof setInterval> | undefined
  let lastAgentRoutesMtimeMs = 0
  let unreadableRoutesMtimeMs: number | undefined
  let pendingAgentRoutes: AgentRoutesFileResult | undefined
  let pollingRoutesFile = false
  const controller = new AbortController()
  const signal = controller.signal
  const bridge = deps.panelBridge ?? createPanelBridge(orca)
  let windowState = initialFloatingState()
  let floatingTogglesPending = 0
  let floatingProgressTimer: ReturnType<typeof setTimeout> | undefined
  let floatingProgressVisible = false
  const floatingHttp = createFloatingHttpServer({
    ...bridge, port: deps.floatingHttpPort, signal, getWindowState: () => windowState, log: message => orca.log(message)
  })
  const floating = deps.floating ?? createFloatingWindowController({
    getLaunchUrl: () => floatingHttp.launchUrl, title: floatingHttp.title, log: message => orca.log(message)
  })
  let windowActions = Promise.resolve()

  function logError(action: string, error: unknown): void {
    orca.log(`omtc ${action}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }

  function updateWindowState(next: FloatingWindowSnapshot) {
    if (signal.aborted || JSON.stringify(windowState) === JSON.stringify(next)) return
    windowState = next
    floatingHttp.broadcastWindowState()
  }

  const unsubscribeWindow = floating.onEvent(event => {
    if (event.type === 'state') updateWindowState(event.snapshot)
  })

  async function ensureFloatingStarted() {
    await hydrate
    signal.throwIfAborted()
    await floatingHttp.start()
    signal.throwIfAborted()
  }

  function windowAction(action: () => Promise<FloatingWindowSnapshot>, persist = true): Promise<FloatingWindowSnapshot> {
    const result = windowActions.then(async () => {
      await ensureFloatingStarted()
      const next = await action()
      signal.throwIfAborted()
      updateWindowState(next)
      if (persist) await orca.storage.set(STORAGE_FLOATING, floatingPrefs(next)).catch(error => {
        if (!signal.aborted) logError('悬浮窗设置保存', error)
      })
      signal.throwIfAborted()
      return floatingHttp.windowState()
    })
    windowActions = result.then(() => {}, () => {})
    return result
  }

  function updateStatus(): void {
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
      ? { text: '⚡ omtc · 正在唤起悬浮窗…', tone: 'neutral' as const }
      : statusLine(highest, config)
    const tooltip = `单轮红线 ${tokenLabel(config.maxContextTokens)} · 轮次红线 ${config.maxTurnsInterval}轮 · ${config.autoCompactEnabled ? '自动 /compact 开启' : '自动 /compact 关闭'}`
    const key = `${status.text}|${status.tone}|${tooltip}`
    if (key !== statusKey && orca.host.has('statusBar.update')) {
      statusKey = key
      void orca.host.call('statusBar.update', { id: 'dispatch-guard', ...status, tooltip }).catch(error => {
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
      if (row.orcaSessionId) byOrcaSessionId.set(row.orcaSessionId.toLowerCase(), row)
    }

    const bindings = new Map<string, Binding>(observed)
    const focusedIds = new Set(focus?.terminals.map(terminal => terminal.id))
    for (const agent of hostAgents) {
      if (!agent.terminalId || !focusedIds.has(agent.terminalId) || !agent.sessionId) continue
      if (!bindings.has(agent.terminalId)) {
        bindings.set(agent.terminalId, {
          sessionId: agent.sessionId,
          agent: agent.agent ?? undefined,
          workspaceId: focus?.workspaceId ?? null
        })
      }
    }

    byTerminal = new Map()
    boundSessionIds = new Map()
    for (const [terminal, binding] of bindings) {
      const linkedId = observedLinks.get(binding.sessionId.toLowerCase())?.orcaSessionId
      const match = (binding.agent ? byKey.get(sessionKey(binding.agent, binding.sessionId)) : undefined) ??
        sessionsById.get(binding.sessionId.toLowerCase()) ??
        (linkedId ? byOrcaSessionId.get(linkedId.toLowerCase()) : undefined)
      boundSessionIds.set(terminal, linkedId ?? extractOrcaSessionIdFromPaneKey(binding.paneKey) ??
        match?.orcaSessionId ?? binding.sessionId)
      if (match && !match.botName && match.liveKind !== 'chat' &&
          (!binding.workspaceId || !match.workspaceId || binding.workspaceId === match.workspaceId)) {
        byTerminal.set(terminal, match)
        if (!match.terminalId) match.terminalId = terminal
        if (!match.liveKind) match.liveKind = 'terminal'
        match.running = true
      }
    }

    if (!focus?.workspaceId) return
    for (const agent of hostAgents) {
      if (!agent.terminalId || !focusedIds.has(agent.terminalId) || !agent.agent || bindings.has(agent.terminalId)) continue
      const peers = hostAgents.filter(peer => peer.agent === agent.agent && peer.terminalId && focusedIds.has(peer.terminalId))
      const possible = ledger.filter(row => row.running && row.liveKind === 'terminal' &&
        row.agent === agent.agent && row.workspaceId === focus?.workspaceId)
      if (peers.length === 1 && possible.length === 1) {
        byTerminal.set(agent.terminalId, possible[0])
      }
    }
  }

  function mergeLiveAgents(): LiveAgentInfo[] {
    const merged = new Map<string, LiveAgentInfo>()
    for (const item of cliLiveAgents) {
      const id = item.orcaSessionId ?? extractOrcaSessionIdFromPaneKey(item.paneKey)
      if (id) merged.set(id.toLowerCase(), item)
    }
    for (const ha of hostAgents) {
      const nativeId = ha.sessionId || undefined
      const link = nativeId ? observedLinks.get(nativeId.toLowerCase()) : undefined
      if (!link && !ha.terminalId) continue
      const key = link?.orcaSessionId.toLowerCase() ?? 'terminal:' + ha.terminalId
      const kind = link?.kind ?? 'terminal'
      const terminalId = kind === 'terminal' ? ha.terminalId : null
      const existing = merged.get(key)
      if (existing) {
        if (existing.kind === 'terminal' && !existing.terminalId && terminalId) merged.set(key, { ...existing, terminalId })
        continue
      }
      merged.set(key, {
        orcaSessionId: link?.orcaSessionId ?? null,
        nativeId,
        kind,
        agent: ha.agent ?? 'unknown',
        state: ha.state,
        worktreeId: link?.workspaceId ?? focus?.workspaceId ?? null,
        workspace: focus?.displayName ?? null,
        paneKey: null,
        terminalId,
        title: ha.title,
        updatedAt: ha.stateStartedAt || now()
      })
    }
    return [...merged.values()]
  }

  function publish(): void {
    if (signal.aborted) return
    ledger = assembleLedger(history, workspaces, audit.raw, audit.indexes, mergeLiveAgents(), config, observedLinks, botChats)
    byKey = new Map(ledger.map(row => [row.key, row]))
    bindTerminals()
    summary = summarize(ledger)
    updateStatus()
    bridge.events.emit('dispatch.changed', { revision: ++revision })
    bridge.events.emit('guard.changed', { revision: ++guardRevision })
  }

  function applyConfig(next: DispatchConfig, syncRefreshed = false): void {
    const changed = JSON.stringify(config) !== JSON.stringify(next)
    if (changed) {
      config = next
      compiledPrompt = compile()
    }
    if (changed || syncRefreshed) publish()
    if (changed) bridge.events.emit('dispatch.config.changed', config)
  }

  async function syncCodexEngine(next: DispatchConfig): Promise<CodexSyncResult> {
    if (!next.syncCodexAutoCompactLimit) return { synced: false, configuredLimit: null }
    // Remove omtc's threshold when disabled. Codex retains its own native
    // context-window protection, which the plugin API cannot disable.
    return next.autoCompactEnabled
      ? writeCodexAutoCompactLimit(codexConfigPath, next.maxContextTokens)
      : clearCodexAutoCompactLimit(codexConfigPath)
  }

  async function applySettingsConfig(next: DispatchConfig, forceSync = false): Promise<void> {
    if (next.autoCompactEnabled !== config.autoCompactEnabled) guardEpoch++
    const sync = forceSync || next.autoCompactEnabled !== config.autoCompactEnabled || next.syncCodexAutoCompactLimit !== config.syncCodexAutoCompactLimit ||
      (next.syncCodexAutoCompactLimit && next.maxContextTokens !== config.maxContextTokens)
    if (sync) codexSync = await syncCodexEngine(next)
    applyConfig(next, sync)
  }

  function queueSettings<T>(work: () => Promise<T>): Promise<T> {
    const result = settingsQueue.then(work)
    settingsQueue = result.then(() => {}, () => {})
    return result
  }

  async function reloadConfig(): Promise<void> {
    const [settings, rules, stageFence, storedPrompts, storedInjectionScope] = await Promise.all([
      orca.settings.get().catch(() => config),
      orca.storage.get(STORAGE_RULES).catch(() => config.routingRules),
      orca.storage.get(STORAGE_STAGE_FENCE).catch(() => config.stageFenceConfig),
      orca.storage.get(STORAGE_PROMPTS).catch(() => config.prompts),
      orca.storage.get(STORAGE_INJECTION_SCOPE).catch(() => config.injectionScope)
    ])
    await applySettingsConfig(normalizeConfig({ ...settings, autoCompactEnabled: savedGuardEnabled ?? settings.autoCompactEnabled }, rules, stageFence, storedPrompts, storedInjectionScope))
  }

  async function storeRoutingConfig(
    rules: RoutingRule[],
    stageFence?: DispatchConfig['stageFenceConfig'],
    prompts?: PromptsConfig,
    injectionScope?: InjectionScope
  ): Promise<void> {
    await orca.storage.set(STORAGE_RULES, rules as unknown as JsonValue)
    if (stageFence && JSON.stringify(stageFence) !== JSON.stringify(config.stageFenceConfig)) {
      await orca.storage.set(STORAGE_STAGE_FENCE, stageFence as unknown as JsonValue)
    }
    if (prompts) await orca.storage.set(STORAGE_PROMPTS, prompts as unknown as JsonValue)
    if (injectionScope !== undefined) await orca.storage.set(STORAGE_INJECTION_SCOPE, injectionScope)
  }

  async function saveImportedRoutes(result: RoutesImportResult): Promise<RoutesImportResult> {
    try {
      await storeRoutingConfig(result.rules, result.stageFenceConfig, result.prompts, result.injectionScope)
    } catch (error) {
      await reloadConfig()
      throw error
    }
    applyConfig({
      ...config,
      routingRules: result.rules,
      stageFenceConfig: result.stageFenceConfig ?? config.stageFenceConfig,
      prompts: result.prompts ?? config.prompts,
      injectionScope: result.injectionScope ?? config.injectionScope
    })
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

  function persistLogsAndCooldowns(): Promise<void> {
    const logs = compactLogs as unknown as JsonValue
    const success = serializeCooldowns(cooldowns)
    const assists = serializeCooldowns(compactAssistAt)
    const daily = compactDailyStat
    compactPersistence = compactPersistence.then(async () => {
      await Promise.allSettled([
        orca.storage.set(STORAGE_LOGS, logs),
        orca.storage.set(STORAGE_COOLDOWNS, success),
        orca.storage.set(STORAGE_ASSIST_AT, assists),
        orca.storage.set(STORAGE_DAILY_STAT, daily)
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
      const { timestamp, turns, contextTokens, detail } = entry
      entry = { ...previous, timestamp, turns, contextTokens, detail }
    }
    compactLogs = [entry, ...remaining].slice(0, MAX_COMPACT_LOGS)
    bridge.events.emit('guard.changed', { revision: ++guardRevision })
    return entry
  }

  function isEngineNativeAuto(row: LedgerSession): boolean {
    return row.agent === 'codex' &&
      row.liveKind !== 'terminal' &&
      config.syncCodexAutoCompactLimit &&
      codexSync.synced &&
      codexSync.configuredLimit !== null &&
      codexSync.configuredLimit <= config.maxContextTokens
  }

  function toSessionRow(row: LedgerSession): SessionRow {
    const { workspaceId: _ws, workspacePath: _path, paneKey: _pk, durationMs: _duration, toolCalls: _calls, ...clean } = row
    if (isEngineNativeAuto(row)) {
      return {
        ...clean,
        compactCapability: 'engine_native_auto',
        compactStatus: 'waterline_ok',
        compactStatusDetail: 'Codex 引擎原生自动压缩已按 config.toml 托管'
      }
    }
    const compactCapability = planCompact(row).transport === 'assist_copy_and_open' ? 'manual_slash_only' : 'auto_supported'
    const remaining = compactCooldownRemaining(cooldowns.get(row.key), row.turns, now())
    const base = { ...clean, compactCapability } as const
    if (!row.needsCompact) return { ...base, compactStatus: remaining ? 'dispatched' : 'waterline_ok' }
    if (compactCapability === 'manual_slash_only') {
      return { ...base, compactStatus: 'manual_required', compactStatusDetail: COMPACT_ASSIST_DETAIL }
    }
    if (!row.isActivelyRunning && remaining) return { ...base, compactStatus: 'dispatched' }
    const compactStatusDetail = remaining
      ? `冷却中，剩余 ${remaining.seconds} 秒 / ${remaining.turns} 轮`
      : '等待本轮结束后在安全点下发 /compact'
    return { ...base, compactStatus: 'pending_turn_end', compactStatusDetail }
  }

  async function dispatchCompact(
    row: LedgerSession,
    trigger: 'auto' | 'manual',
    requestSignal = signal
  ): Promise<CompactActionResult> {
    const { key } = row
    const epoch = guardEpoch
    if (trigger === 'auto' && (!config.autoCompactEnabled || signal.aborted)) return { ok: false, detail: '自动压缩守卫已关闭' }
    if (inFlightCompact.has(key)) {
      return { ok: false, detail: '此会话正在提交压缩，请稍后重试' }
    }
    const chat = Boolean(row.botName || row.liveKind === 'chat' || (!row.terminalId && row.orcaSessionId))
    if ((!chat && !row.terminalId) || (chat && !row.orcaSessionId && !row.botName)) {
      return { ok: false, detail: '该会话没有可用的终端或 Orca 对话句柄' }
    }
    const plan = planCompact(row)
    inFlightCompact.add(key)
    try {
      if (plan.transport === 'assist_copy_and_open') {
        if (trigger === 'manual') {
          const opened = await openSession({ key }, requestSignal)
          const hint = opened.ok ? plan.reason
            : 'Orca 未向插件开放该客户端后台压缩 RPC。' + opened.hint + '，请在对话输入框粘贴 /compact 并回车。'
          return { ok: false, action: 'copy_and_paste', copyText: plan.copyText, detail: hint, hint }
        }
        const detail = COMPACT_ASSIST_DETAIL
        const ts = now()
        if (compactCooldownRemaining(compactAssistAt.get(key), row.turns, ts)) return { ok: false, detail }
        compactAssistAt.set(key, { at: ts, turns: row.turns })
        const recorded = recordCompact(row, trigger, 'chat', plan.copyText, false, detail, 'copy_and_paste', ts)
        if (orca.host.has('notifications.show')) {
          void orca.host.call('notifications.show', { title: 'omtc · 压缩提醒', body: detail }).catch(() => {})
        }
        await recorded
        return { ok: false, detail }
      }

      const options = { signal: AbortSignal.any([signal, requestSignal]) }
      const command = plan.transport === 'terminal' ? config.compactCommand : '/compact'
      let ok = false
      let detail: string
      try {
        if (plan.transport === 'terminal') {
          const result = await orca.host.call('terminal.sendText',
            { terminalId: plan.terminalId, text: command, enter: plan.enter }, options)
          ok = result.accepted
          detail = '终端未接受输入'
        } else if (row.botChatClosed) {
          detail = '该 Bot 对话已归档'
        } else {
          const result = await kernel.sendChatMessage(plan.target, plan.text, options.signal)
          ok = result.ok
          detail = result.detail
        }
      } catch (error) {
        detail = error instanceof Error ? error.message : '提交压缩失败'
      }
      if (ok) detail = COMPACT_ACCEPTED_DETAIL
      const entry = await recordCompact(row, trigger, plan.transport, command, ok, detail)
      if (ok && trigger === 'auto' && config.autoCompactEnabled && epoch === guardEpoch && orca.host.has('notifications.show')) {
        void orca.host.call('notifications.show', {
          title: 'omtc · 已自动下发 /compact',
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
    ts = now()
  ): Promise<CompactLogEntry> {
    if (ok) cooldowns.set(row.key, { at: ts, turns: row.turns })
    compactDailyStat = normalizeCompactDailyStat(compactDailyStat, ts)
    if (ok && trigger === 'auto') compactDailyStat.autoOk++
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
      ...(action ? { action, copyText: command } : {})
    })
    await persistLogsAndCooldowns()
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
    return nativeId ? ledger.find(row => row.sessionId.toLowerCase() === nativeId) : undefined
  }

  async function evaluateAutoCompact(event: PluginEvents['agent.status.changed'], stateKey: string): Promise<void> {
    await settingsQueue
    if (!config.autoCompactEnabled || signal.aborted) return
    const epoch = guardEpoch
    const wsId = event.workspaceListId ?? event.workspaceId
    if (wsId && localIds.size > 0 && !localIds.has(wsId)) return

    try {
      await files.scan(signal, next => {
        audit = next
        publish()
      })
    } catch { /* fall back to latest cached audit */ }
    await settingsQueue
    if (signal.aborted || !config.autoCompactEnabled || epoch !== guardEpoch) return

    const row = resolveSessionForEvent(event)
    if (!row?.needsCompact || isEngineNativeAuto(row) || row.botChatClosed || inFlightCompact.has(row.key)) return
    if (row.liveState === 'working' || lastAgentState.get(stateKey) === 'working') return
    if (compactCooldownRemaining(cooldowns.get(row.key), row.turns, now())) return
    await dispatchCompact(row, 'auto')
  }

  function refreshBotChats(): void {
    if (botRefresh || signal.aborted) return
    botRefresh = kernel.listBotChats(signal).then(next => {
      if (signal.aborted || next === botChats) return
      botChats = next
      publish()
    }).catch(() => {}).finally(() => { botRefresh = undefined })
  }

  function refreshHost(forceLive = false): Promise<void> {
    refreshBotChats()
    if (hostRefresh) return hostRefresh
    if (!signal.aborted) injectionScopeIndex = kernel.readInjectionScopeIndex()
    const readFocusRevision = focusRevision
    const readBindingRevision = bindingRevision
    hostRefresh = (async () => {
      const shouldFetchLive = forceLive || (now() - lastLiveFetchAt >= 3000)
      const [nextHistory, nextWorkspaces, nextFocus, nextAgents, nextLive, nextLinks] = await Promise.all([
        orca.host.has('agent.listSessions') ? orca.host.call('agent.listSessions', { limit: 200 }).catch(() => undefined) : undefined,
        orca.host.has('workspace.list') ? orca.host.call('workspace.list').catch(() => undefined) : undefined,
        orca.host.has('workspace.readContext') ? orca.host.call('workspace.readContext').catch(() => undefined) : undefined,
        orca.host.has('agents.list') ? orca.host.call('agents.list').catch(() => undefined) : undefined,
        shouldFetchLive ? kernel.listLiveAgents(signal).catch(() => undefined) : undefined,
        loadSessionLinks().catch(() => undefined)
      ])
      if (signal.aborted) return
      history = nextHistory?.sessions ?? history
      observedLinks = nextLinks ?? observedLinks
      if (nextWorkspaces) {
        workspaces = nextWorkspaces.workspaces
        localIds = new Set(workspaces.filter(localWorkspace).map(workspace => workspace.id))
      }
      if (nextLive !== undefined) {
        cliLiveAgents = nextLive
        lastLiveFetchAt = now()
      }
      if (focusRevision === readFocusRevision && nextFocus !== undefined) {
        focus = nextFocus
      }
      if (nextAgents && (focusRevision === readFocusRevision || nextFocus?.workspaceId === focus?.workspaceId)) {
        hostAgents = nextAgents.agents
        if (bindingRevision === readBindingRevision) {
          const focused = new Set(focus?.terminals.map(terminal => terminal.id))
          for (const agent of hostAgents) {
            if (!agent.terminalId || !agent.sessionId || !focused.has(agent.terminalId)) continue
            const binding = observed.get(agent.terminalId)
            if (binding && (agent.sessionId === binding.sessionId || agent.stateStartedAt >= binding.since)) {
              observed.delete(agent.terminalId)
            }
          }
        }
      }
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
  }

  function startScan(): Promise<void> | undefined {
    if (signal.aborted) return
    if (scanning) {
      rescanning = true
      return scanDone
    }
    clearTimeout(scanTimer)
    scanAt = Infinity
    scanning = true
    bridge.events.emit('dispatch.changed', { revision: ++revision })
    scanDone = files.scan(signal, next => {
      audit = next
      publish()
      const nextCatalog = currentCatalog()
      const modelCount = (value: KernelCatalog) => value.agents.reduce((sum, agent) => sum + agent.models.length, 0)
      if (modelCount(nextCatalog) > modelCount(catalog)) pushCatalog(nextCatalog)
    }).catch(error => {
      if (!signal.aborted) logError('dispatch.refresh scan', error)
    }).finally(() => {
      scanning = false
      hasScanned = true
      scanDone = undefined
      if (signal.aborted) return
      bridge.events.emit('dispatch.changed', { revision: ++revision })
      scheduleHost()
      scheduleScan(rescanning ? 500 : 30_000)
      rescanning = false
    })
    return scanDone
  }

  function currentCatalog(): KernelCatalog {
    return { ...catalog, agents: mergeKernelAgents(catalogFromSessions(ledger), catalog.agents) }
  }

  function pushCatalog(next: KernelCatalog): void {
    if (signal.aborted) return
    catalog = { ...next, agents: mergeKernelAgents(catalog.agents, next.agents) }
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
        ...base, source: 'cache', error: '本机模型同步失败'
      }))
      if (signal.aborted) return catalog
      if (next.error) orca.log('omtc 模型同步：' + next.error)
      pushCatalog({ ...next, agents: mergeKernelAgents(catalogFromSessions(ledger), next.agents) })
      await orca.storage.set(STORAGE_KERNEL, catalog as unknown as JsonValue).catch(() => {
        if (!signal.aborted) orca.log('omtc 模型缓存保存失败')
      })
      return catalog
    })().finally(() => { catalogSync = undefined })
    return catalogSync
  }

  async function openSession(
    { key }: HostSessionLink,
    requestSignal: AbortSignal
  ): Promise<OpenSessionResult> {
    const row = byKey.get(key)
    if (!row) return { ok: false, reason: 'not_found', hint: '会话索引已更新，请刷新列表后重试' }

    const options = { signal: AbortSignal.any([signal, requestSignal]) }
    if (!row.botName && row.liveKind === 'terminal' && row.running && row.terminalId && orca.host.has('terminal.focus')) {
      const result = await orca.host.call('terminal.focus', { terminalId: row.terminalId }, options).catch(() => undefined)
      if (result?.focused) return { ok: true, mode: 'focused_terminal', hint: '已切到运行中的终端窗格' }
    }

    const listed = orca.host.has('workspace.list')
      ? await orca.host.call('workspace.list', undefined, options).catch(() => undefined)
      : undefined
    const workspace = workspaceLookup(listed?.workspaces ?? [])([row.workspaceId], row.workspacePath)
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
    bindingRevision++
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

    if (event.terminalId && event.sessionId) {
      if (observed.size >= 2000 && !observed.has(event.terminalId)) observed.delete(observed.keys().next().value!)
      observed.set(event.terminalId, {
        sessionId: event.sessionId,
        workspaceId: event.workspaceListId ?? event.workspaceId,
        paneKey: event.paneKey,
        since: event.mainAgent?.stateStartedAt ?? event.receivedAt
      })
      if (!liveChanged) {
        bindTerminals()
        updateStatus()
      }
    }
    if (liveChanged) publish()

    // Trigger auto-/compact ONLY on working -> done/waiting transition (safe idle point)
    if (prevState === 'working' && (event.state === 'done' || event.state === 'waiting')) {
      await evaluateAutoCompact(event, stateKey)
    }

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

  orca.settings.onDidChange(() => {
    if (signal.aborted) return
    clearTimeout(settingsChangedTimer)
    settingsChangedTimer = setTimeout(() => {
      void queueSettings(async () => {
        const current = await orca.settings.get().catch(() => undefined)
        if (current && !signal.aborted) {
          if (current.autoCompactEnabled !== lastSettingsGuard && typeof current.autoCompactEnabled === 'boolean') {
            await orca.storage.set(STORAGE_GUARD_ENABLED, current.autoCompactEnabled)
            savedGuardEnabled = current.autoCompactEnabled
          }
          lastSettingsGuard = current.autoCompactEnabled
          await applySettingsConfig(normalizeConfig(
            { ...current, autoCompactEnabled: savedGuardEnabled ?? current.autoCompactEnabled }, config.routingRules, config.stageFenceConfig, config.prompts, config.injectionScope
          ))
        }
      }).catch(() => {})
    }, 25)
  })

  function resolveTerminalIdentity(terminalId: string): TerminalIdentity {
    let identity = injectionScopeIndex.byTerminal.get(terminalId)
    if (!identity) {
      identity = kernel.lookupTerminalIdentitySync(terminalId)
      injectionScopeIndex.byTerminal.set(terminalId, identity)
      scheduleHost(0)
    }
    if (identity.kind === 'harness_worker' && identity.creatorSessionId && botChats.has(identity.creatorSessionId)) {
      return { kind: 'bot_worker' }
    }
    if (identity.kind === 'unknown' || identity.kind === 'harness_tui') {
      const sessionId = boundSessionIds.get(terminalId) ?? byTerminal.get(terminalId)?.orcaSessionId
      if (sessionId && (injectionScopeIndex.botSessionIds.has(sessionId) || botChats.has(sessionId))) {
        return { kind: 'bot' }
      }
    }
    return identity
  }

  orca.hooks.on('agent.prompt.before', (event, next) => {
    if ((event.inputKind !== 'orchestration' && event.inputKind !== 'launch') ||
        !config.enablePromptInjection || !compiledPrompt) {
      return next()
    }
    if (event.prompt.includes(RULE_MARKER)) {
      return next()
    }
    if (config.injectionScope === 'bot_only' &&
        !scopeAllowsCaller(config.injectionScope, resolveTerminalIdentity(event.terminalId).kind)) {
      return next()
    }
    return next({ ...event, prompt: `${compiledPrompt}\n\n${event.prompt}` })
  })

  // Initial state hydration from settings + storage
  const localCatalogReady = orca.storage.get(STORAGE_KERNEL).catch(() => null)
    .then(raw => refreshLocalCatalog(normalizeCatalog(raw)))
  const hydrate = queueSettings(async () => {
    const [
      storedSettings, storedRules, storedLogs, storedCooldowns, storedAssistAt, storedDailyStat, storedMtime,
      storedStageFence, storedPrompts, storedInjectionScope, storedWindow, storedGuardEnabled
    ] = await Promise.all([
      orca.settings.get().catch(() => ({})),
      orca.storage.get(STORAGE_RULES).catch(() => null),
      orca.storage.get(STORAGE_LOGS).catch(() => null),
      orca.storage.get(STORAGE_COOLDOWNS).catch(() => null),
      orca.storage.get(STORAGE_ASSIST_AT).catch(() => null),
      orca.storage.get(STORAGE_DAILY_STAT).catch(() => null),
      orca.storage.get(STORAGE_ROUTES_MTIME).catch(() => null),
      orca.storage.get(STORAGE_STAGE_FENCE).catch(() => null),
      orca.storage.get(STORAGE_PROMPTS).catch(() => config.prompts),
      orca.storage.get(STORAGE_INJECTION_SCOPE).catch(() => null),
      orca.storage.get(STORAGE_FLOATING).catch(() => null),
      orca.storage.get(STORAGE_GUARD_ENABLED).catch(() => null)
    ])
    if (signal.aborted) return
    updateWindowState(await floating.restore(floatingPrefs(storedWindow)))
    injectionScopeIndex = kernel.readInjectionScopeIndex()
    compactLogs = normalizeCompactLogs(storedLogs)
    cooldowns = normalizeCooldowns(storedCooldowns)
    compactAssistAt = normalizeCooldowns(storedAssistAt)
    compactDailyStat = normalizeCompactDailyStat(storedDailyStat, now())
    if (typeof storedMtime === 'number' && Number.isFinite(storedMtime)) lastAgentRoutesMtimeMs = storedMtime
    lastSettingsGuard = storedSettings.autoCompactEnabled
    savedGuardEnabled = typeof storedGuardEnabled === 'boolean' ? storedGuardEnabled : undefined
    if (savedGuardEnabled !== undefined && savedGuardEnabled !== lastSettingsGuard) {
      await orca.settings.set('autoCompactEnabled', savedGuardEnabled).catch(error => logError('守卫设置同步', error))
      lastSettingsGuard = savedGuardEnabled
    }
    await applySettingsConfig(normalizeConfig({ ...storedSettings, autoCompactEnabled: savedGuardEnabled ?? storedSettings.autoCompactEnabled }, storedRules, storedStageFence, storedPrompts, storedInjectionScope), true)
    if (storedPrompts == null) {
      await orca.storage.set(STORAGE_PROMPTS, config.prompts as unknown as JsonValue).catch(() => {})
    }
    if (Array.isArray(storedLogs) && storedLogs.length !== compactLogs.length) await persistLogsAndCooldowns()
    if (Array.isArray(storedRules) && storedRules.some(rule => typeof object(rule).agent === 'string')) {
      await orca.storage.set(STORAGE_RULES, config.routingRules as unknown as JsonValue).catch(() => {})
    }
  })

  const ready = hydrate.catch(() => {}).then(() => refreshHost(true))
  scheduleScan(2000)
  void localCatalogReady.then(() => {
    if (!signal.aborted) void syncKernelModels()
  })
  void Promise.all([hydrate, localCatalogReady]).then(() => {
    if (!signal.aborted) routesFileTimer = setInterval(pollAgentRoutesFile, 2500)
  }).catch(() => {})

  bridge.rpc.register('dispatch.get', async (input: LedgerQuery = {}): Promise<LedgerPage> => {
    await ready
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

    const pageSize = Math.min(100, Math.max(5, Number.isSafeInteger(input.pageSize) ? input.pageSize! : PAGE_SIZE))
    const maxPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1)
    const page = Math.min(Math.max(0, Number.isSafeInteger(input.page) ? input.page! : 0), maxPage)
    const sessions = filtered.slice(page * pageSize, (page + 1) * pageSize).map(toSessionRow)
    return { summary, sessions, totalMatches: filtered.length, page, pageSize, scanning }
  })

  bridge.rpc.register('dispatch.config.get', async () => {
    await settingsQueue
    return config
  })

  bridge.rpc.register('dispatch.config.save', async input => {
    const raw = input?.config
    if (!raw || typeof raw !== 'object') throw new Error('配置载荷无效')
    return queueSettings(async () => {
      const stageFence = raw.stageFenceConfig ?? config.stageFenceConfig
      const next = normalizeConfig({
        ...raw,
        guardShowWaiting: raw.guardShowWaiting ?? config.guardShowWaiting,
        syncCodexAutoCompactLimit: raw.syncCodexAutoCompactLimit ?? config.syncCodexAutoCompactLimit
      }, raw.routingRules, stageFence, config.prompts,
      raw.injectionScope === undefined ? config.injectionScope : raw.injectionScope)
      if (
        next.maxContextTokens !== raw.maxContextTokens ||
        next.maxTurnsInterval !== raw.maxTurnsInterval ||
        next.compactCommand !== (raw.compactCommand ?? '').trim()
      ) {
        throw new Error('阈值或压缩指令不在允许范围内')
      }
      if (raw.prompts !== undefined) {
        next.prompts = normalizePrompts(raw.prompts)
      } else if (raw.stageFenceConfig !== undefined || raw.extraOrchestrationNotes !== undefined) {
        next.prompts = normalizePrompts(undefined, stageFence,
          typeof raw.extraOrchestrationNotes === 'string' ? raw.extraOrchestrationNotes : '')
      } else {
        next.prompts = config.prompts
      }
      try {
        await orca.storage.set(STORAGE_GUARD_ENABLED, next.autoCompactEnabled)
        savedGuardEnabled = next.autoCompactEnabled
        for (const key of settingKeys) {
          if (next[key] !== config[key]) {
            await orca.settings.set(key, next[key] ?? false)
            if (key === 'autoCompactEnabled') lastSettingsGuard = next.autoCompactEnabled
          }
        }
        await storeRoutingConfig(next.routingRules, next.stageFenceConfig, next.prompts, next.injectionScope)
        await applySettingsConfig(next, true)
      } catch (error) {
        await reloadConfig()
        throw error
      }
      return config
    })
  })

  bridge.rpc.register('guard.setEnabled', input => {
    if (typeof input?.enabled !== 'boolean') throw new Error('守卫开关必须是布尔值')
    return queueSettings(async () => {
      await orca.storage.set(STORAGE_GUARD_ENABLED, input.enabled)
      savedGuardEnabled = input.enabled
      // Disable runtime effects before waiting for settings or engine I/O.
      const next = { ...config, autoCompactEnabled: input.enabled }
      guardEpoch++
      applyConfig(next)
      await orca.settings.set('autoCompactEnabled', input.enabled)
      lastSettingsGuard = input.enabled
      await applySettingsConfig(next, true)
      return { autoCompactEnabled: config.autoCompactEnabled }
    })
  })

  bridge.rpc.register('dispatch.openSession', async (input, { signal: requestSignal }) => {
    await ready
    return openSession(input, requestSignal)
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
      injectionScope: config.injectionScope,
      stageFenceConfig: config.stageFenceConfig,
      prompts: config.prompts,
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
    await ready
    const waiting = (row: LedgerSession) => (row.liveState === 'waiting' || row.liveState === 'blocked') &&
      Boolean(row.terminalId || row.orcaSessionId)
    const onlineSessions = ledger
      .filter(row => row.isActivelyRunning || (config.guardShowWaiting === true && waiting(row)))
      .sort((a, b) => b.waterlineRatio - a.waterlineRatio || b.updatedAt - a.updatedAt)
      .map(toSessionRow)
    return {
      config: {
        autoCompactEnabled: config.autoCompactEnabled,
        syncCodexAutoCompactLimit: config.syncCodexAutoCompactLimit,
        guardShowWaiting: config.guardShowWaiting,
        maxContextTokens: config.maxContextTokens,
        maxTurnsInterval: config.maxTurnsInterval,
        compactCommand: config.compactCommand
      },
      codexEngineSync: {
        enabled: config.syncCodexAutoCompactLimit,
        synced: codexSync.synced,
        configuredLimit: codexSync.configuredLimit,
        configPath: codexConfigPath,
        ...(codexSync.error ? { error: codexSync.error } : {})
      },
      onlineSessions,
      hiddenIdleCount: ledger.filter(row => !row.isActivelyRunning &&
        (row.liveState === 'done' || row.liveState === 'offline' || row.liveState === null)).length,
      waitingCount: ledger.filter(waiting).length,
      compactDailyStat: normalizeCompactDailyStat(compactDailyStat, now()),
      compactLogs,
      scanning
    }
  })

  bridge.rpc.register('session.sendCompact', async ({ key }, { signal: requestSignal }): Promise<CompactActionResult> => {
    await ready
    const row = byKey.get(key)
    if (!row) throw new Error('未找到目标会话，请刷新后重试')
    return dispatchCompact(row, 'manual', requestSignal)
  })

  function refresh(): { scanning: boolean } {
    void refreshHost(true).catch(error => {
      if (!signal.aborted) logError('dispatch.refresh host', error)
    })
    startScan()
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
  bridge.rpc.register('window.minimize', () => windowAction(() => floating.hide()))
  bridge.rpc.register('window.close', () => windowAction(() => floating.close()))
  bridge.rpc.register('window.move', input => {
    if (![input?.x, input?.y].every(value => Number.isInteger(value) && Math.abs(value) <= 100000)) {
      throw Object.assign(new Error('invalid_params'), { code: 'invalid_params' })
    }
    return windowAction(() => floating.move(input.x, input.y))
  })
  bridge.rpc.register('dispatch.refresh', refresh)
  orca.commands.register('dispatch.refresh', () => {
    setImmediate(() => {
      if (signal.aborted) return
      try { refresh() } catch (error) { logError('dispatch.refresh', error) }
    })
    return '正在增量刷新会话内容占用剖析与自动压缩水位'
  })
  orca.commands.register('dispatch.toggleFloating', () => {
    void toggleFloating()
    return '已提交 omtc 悬浮窗切换'
  })

  let stopping: Promise<void> | undefined
  return {
    floatingHttp,
    dispose() {
      return stopping ??= (async () => {
        controller.abort()
        floatingHttp.closeAllSse()
        try {
          await floatingHttp.close()
        } finally {
          floatingHttp.clearSessions()
          try {
            await within(floating.dispose(), 1200, () => {})
          } finally {
            unsubscribeWindow()
            clearTimeout(refreshTimer)
            clearTimeout(scanTimer)
            clearTimeout(settingsChangedTimer)
            clearInterval(routesFileTimer)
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
