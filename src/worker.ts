import type { HostResult, JsonValue, PluginEvents } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  assembleLedger,
  extractOrcaSessionIdFromPaneKey,
  localWorkspace,
  sessionKey,
  summarize,
  type LedgerSession,
  type LiveAgentInfo
} from './audit'
import { createFileAudit, type AuditSnapshot } from './audit-files'
import { createKernelBridge, fallbackKernelCatalog, type KernelBridge } from './kernel'
import {
  compileOrchestrationPrompt,
  configDefaults,
  defaultRoutingRules,
  limits,
  RULE_MARKER,
  type CompactActionResult,
  type CompactLogEntry,
  type DispatchConfig,
  type GuardState,
  type KernelCatalog,
  type LedgerPage,
  type LedgerQuery,
  type RoutingRule,
  type SessionRow
} from './protocol'

export { RULE_MARKER }

const PAGE_SIZE = 24
const MAX_COMPACT_LOGS = 20
const STORAGE_RULES = 'routingRules'
const STORAGE_KERNEL = 'kernelCatalog'
const STORAGE_LOGS = 'compactLogs'
const STORAGE_COOLDOWNS = 'compactCooldowns'

const settingKeys = [
  'enablePromptInjection',
  'autoCompactEnabled',
  'maxContextTokens',
  'maxTurnsInterval',
  'compactCommand',
  'extraOrchestrationNotes'
] as const

type SettingKey = typeof settingKeys[number]
type Focus = HostResult<'workspace.readContext'>
type HostAgent = HostResult<'agents.list'>['agents'][number]
type Binding = { sessionId: string; workspaceId: string | null; agent?: string; paneKey?: string }
type ObservedBinding = Binding & { since: number }
type CooldownRecord = { at: number; turns: number }

export type WorkerDeps = {
  files?: ReturnType<typeof createFileAudit>
  kernel?: KernelBridge
  now?: () => number
}

function normalizeRules(raw: unknown): RoutingRule[] {
  if (!Array.isArray(raw)) return defaultRoutingRules.map(rule => ({ ...rule }))
  const out: RoutingRule[] = []
  const seen = new Set<string>()
  for (let i = 0; i < raw.length && out.length < limits.maxRules; i++) {
    const item = raw[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const obj = item as Record<string, unknown>
    const baseId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim().slice(0, 64) : `rule-${i + 1}`
    const id = seen.has(baseId) ? `${baseId}-${i + 1}` : baseId
    seen.add(id)
    out.push({
      id,
      icon: typeof obj.icon === 'string' ? obj.icon.trim().slice(0, 8) : '🎯',
      taskName: typeof obj.taskName === 'string' ? obj.taskName.trim().slice(0, 48) : '',
      description: typeof obj.description === 'string' ? obj.description.trim().slice(0, 120) : '',
      agent: typeof obj.agent === 'string' ? obj.agent.trim().slice(0, 48) : '',
      model: typeof obj.model === 'string' ? obj.model.trim().slice(0, 128) : '',
      effort: typeof obj.effort === 'string' ? obj.effort.trim().slice(0, 32) : '',
      enabled: typeof obj.enabled === 'boolean' ? obj.enabled : true
    })
  }
  return out
}

function normalizeConfig(
  settings: Partial<Record<SettingKey, unknown>>,
  rules?: unknown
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
    autoCompactEnabled: bool(settings.autoCompactEnabled, configDefaults.autoCompactEnabled),
    maxContextTokens: integer(settings.maxContextTokens, limits.maxContextTokens, configDefaults.maxContextTokens),
    maxTurnsInterval: integer(settings.maxTurnsInterval, limits.maxTurnsInterval, configDefaults.maxTurnsInterval),
    compactCommand: compactCmd,
    extraOrchestrationNotes: notes,
    routingRules: rules === undefined ? defaultRoutingRules.map(rule => ({ ...rule })) : normalizeRules(rules)
  }
}

function tokenLabel(value: number | null): string {
  if (value === null) return '未知'
  return value >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : String(value)
}

function toSessionRow(row: LedgerSession): SessionRow {
  const { workspaceId: _ws, paneKey: _pk, ...clean } = row
  return clean
}

function statusLine(row: LedgerSession | undefined, config: DispatchConfig) {
  if (!config.autoCompactEnabled) {
    return { tone: 'neutral' as const, text: '调度台 · 自动压缩关闭' }
  }
  if (!row) {
    return { tone: 'neutral' as const, text: '⚡ 调度台 · 自动压缩开启' }
  }
  const usage = `${row.estimatedTurns ? '约' : ''}${row.turns}轮·${tokenLabel(row.currentContext)}`
  if (row.needsCompact) {
    return { tone: 'danger' as const, text: `⚡ 待压缩 ${usage}` }
  }
  if (row.waterlineRatio >= 0.75) {
    return { tone: 'warning' as const, text: `⚡ ${usage} · 近压缩线` }
  }
  return { tone: 'success' as const, text: `⚡ ${usage} · 自动压缩` }
}

function normalizeCompactLogs(raw: unknown): CompactLogEntry[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is CompactLogEntry => Boolean(item && typeof item === 'object' && typeof (item as CompactLogEntry).id === 'string'))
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

function normalizeCatalog(raw: unknown): KernelCatalog | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  if (!Array.isArray(obj.agents) || !obj.agents.length) return null
  return {
    agents: obj.agents as KernelCatalog['agents'],
    syncedAt: typeof obj.syncedAt === 'number' ? obj.syncedAt : 0,
    source: 'cache'
  }
}

function createWorker(orca: OrcaWorkerApi, deps: WorkerDeps = {}) {
  const files = deps.files ?? createFileAudit()
  const kernel = deps.kernel ?? createKernelBridge()
  const now = deps.now ?? (() => Date.now())

  let config: DispatchConfig = { ...configDefaults, routingRules: defaultRoutingRules.map(r => ({ ...r })) }
  let compiledPrompt = compileOrchestrationPrompt(config)
  let catalog: KernelCatalog = fallbackKernelCatalog()

  let history: HostResult<'agent.listSessions'>['sessions'] = []
  let workspaces: HostResult<'workspace.list'>['workspaces'] = []
  let localIds = new Set<string>()
  let focus: Focus = null
  let focusRevision = 0
  let bindingRevision = 0
  let hostAgents: HostAgent[] = []
  let cliLiveAgents: LiveAgentInfo[] = []
  let lastLiveFetchAt = 0

  let audit: AuditSnapshot = { raw: [], indexes: [] }
  let ledger: LedgerSession[] = []
  let summary = summarize(ledger)
  let byKey = new Map<string, LedgerSession>()
  let byTerminal = new Map<string, LedgerSession>()
  let byOrcaSessionId = new Map<string, LedgerSession>()
  const observed = new Map<string, ObservedBinding>()

  // Auto-compact runtime tracking (never triggers on initial static sessions!)
  const lastAgentState = new Map<string, string>()
  let compactLogs: CompactLogEntry[] = []
  let cooldowns = new Map<string, CooldownRecord>()
  const inFlightCompact = new Set<string>()

  let revision = 0
  let guardRevision = 0
  let statusKey = ''
  let scanning = false
  let rescanning = false
  let hostRefresh: Promise<void> | undefined
  let hostDirty = false
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let scanTimer: ReturnType<typeof setTimeout> | undefined
  let scanAt = Infinity
  let settingsQueue = Promise.resolve()
  let settingsChangedTimer: ReturnType<typeof setTimeout> | undefined
  const controller = new AbortController()
  const signal = controller.signal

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
    const status = statusLine(highest, config)
    const tooltip = `单轮红线 ${tokenLabel(config.maxContextTokens)} · 轮次红线 ${config.maxTurnsInterval}轮 · ${config.autoCompactEnabled ? '自动 /compact 开启' : '自动 /compact 关闭'}`
    const key = `${status.text}|${status.tone}|${tooltip}`
    if (key !== statusKey && orca.host.has('statusBar.update')) {
      statusKey = key
      void orca.host.call('statusBar.update', { id: 'dispatch-guard', ...status, tooltip }).catch(() => {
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
    for (const [terminal, binding] of bindings) {
      const match = (binding.agent ? byKey.get(sessionKey(binding.agent, binding.sessionId)) : undefined) ??
        sessionsById.get(binding.sessionId.toLowerCase()) ??
        byOrcaSessionId.get(binding.sessionId.toLowerCase())
      if (match && (!binding.workspaceId || !match.workspaceId || binding.workspaceId === match.workspaceId)) {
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
      const possible = ledger.filter(row => row.running && row.agent === agent.agent && row.workspaceId === focus?.workspaceId)
      if (peers.length === 1 && possible.length === 1) {
        byTerminal.set(agent.terminalId, possible[0])
        if (!possible[0].terminalId) possible[0].terminalId = agent.terminalId
        if (!possible[0].liveKind) possible[0].liveKind = 'terminal'
      }
    }
  }

  function mergeLiveAgents(): LiveAgentInfo[] {
    const merged = new Map<string, LiveAgentInfo>()
    for (const item of cliLiveAgents) {
      merged.set(item.orcaSessionId.toLowerCase(), item)
    }
    for (const ha of hostAgents) {
      if (!ha.sessionId && !ha.terminalId) continue
      const sid = ha.sessionId || ha.terminalId!
      const key = sid.toLowerCase()
      const existing = merged.get(key)
      if (existing) {
        if (!existing.terminalId && ha.terminalId) existing.terminalId = ha.terminalId
        continue
      }
      merged.set(key, {
        orcaSessionId: sid,
        kind: ha.terminalId ? 'terminal' : 'chat',
        agent: ha.agent ?? 'unknown',
        state: ha.state,
        worktreeId: focus?.workspaceId ?? null,
        workspace: focus?.displayName ?? null,
        paneKey: null,
        terminalId: ha.terminalId,
        title: ha.title,
        updatedAt: ha.stateStartedAt || now()
      })
    }
    return [...merged.values()]
  }

  function publish(): void {
    if (signal.aborted) return
    ledger = assembleLedger(history, workspaces, audit.raw, audit.indexes, mergeLiveAgents(), config)
    byKey = new Map(ledger.map(row => [row.key, row]))
    summary = summarize(ledger)
    bindTerminals()
    updateStatus()
    orca.panels.post('dispatch.changed', { revision: ++revision })
    orca.panels.post('guard.changed', { revision: ++guardRevision })
  }

  function applyConfig(next: DispatchConfig): void {
    const prevSerialized = JSON.stringify(config)
    const nextSerialized = JSON.stringify(next)
    if (prevSerialized === nextSerialized) return
    config = next
    compiledPrompt = compileOrchestrationPrompt(config)
    publish()
    orca.panels.post('dispatch.config.changed', config)
  }

  async function persistLogsAndCooldowns(): Promise<void> {
    try {
      await Promise.all([
        orca.storage.set(STORAGE_LOGS, compactLogs as unknown as JsonValue),
        orca.storage.set(STORAGE_COOLDOWNS, serializeCooldowns(cooldowns))
      ])
    } catch { /* storage persistence failure should not disrupt worker */ }
  }

  function appendCompactLog(entry: CompactLogEntry): void {
    compactLogs = [entry, ...compactLogs].slice(0, MAX_COMPACT_LOGS)
    void persistLogsAndCooldowns()
    orca.panels.post('guard.changed', { revision: ++guardRevision })
  }

  async function dispatchCompact(
    row: LedgerSession,
    trigger: 'auto' | 'manual',
    overrideTarget?: { terminalId?: string; orcaSessionId?: string | null; paneKey?: string | null }
  ): Promise<CompactActionResult> {
    const command = config.compactCommand.trim() || '/compact'
    const paneKey = overrideTarget?.paneKey ?? row.paneKey
    const chatIdFromPane = extractOrcaSessionIdFromPaneKey(paneKey)
    const isStructuredChat = Boolean(chatIdFromPane) || (row.liveKind === 'chat' && Boolean(row.orcaSessionId))
    const terminalId = !isStructuredChat ? (overrideTarget?.terminalId ?? row.terminalId) : null
    const chatSessionId = chatIdFromPane ?? overrideTarget?.orcaSessionId ?? (isStructuredChat ? row.orcaSessionId : null)

    let channel: 'terminal' | 'chat'
    let ok = false
    let detail = ''

    if (terminalId) {
      channel = 'terminal'
      try {
        const res = await orca.host.call('terminal.sendText', { terminalId, text: command, enter: true })
        ok = res.accepted
        detail = ok ? `已向终端 ${terminalId} 发送 ${command}` : '终端未接受输入'
      } catch (err) {
        ok = false
        detail = err instanceof Error ? err.message : String(err)
      }
    } else if (chatSessionId) {
      channel = 'chat'
      const res = await kernel.sendChatMessage(chatSessionId, command, signal)
      ok = res.ok
      detail = res.detail
    } else {
      throw new Error('该会话当前未在线（无活跃终端或结构化会话句柄），无法发送 /compact')
    }

    const ts = now()
    if (ok) {
      cooldowns.set(row.key, { at: ts, turns: row.turns })
    }

    const entry: CompactLogEntry = {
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
      detail
    }
    appendCompactLog(entry)

    if (ok && trigger === 'auto' && orca.host.has('notifications.show')) {
      void orca.host.call('notifications.show', {
        title: `已自动发送 ${command}`,
        body: `${row.title}（${row.turns}轮 · ${tokenLabel(row.currentContext)}）`
      }).catch(() => {})
    }

    return { ok, entry }
  }

  function resolveSessionForEvent(event: PluginEvents['agent.status.changed']): LedgerSession | undefined {
    if (event.terminalId) {
      const hit = byTerminal.get(event.terminalId)
      if (hit) return hit
    }
    const chatId = extractOrcaSessionIdFromPaneKey(event.paneKey)
    if (chatId) {
      const hit = byOrcaSessionId.get(chatId.toLowerCase())
      if (hit) return hit
    }
    if (event.sessionId) {
      const sidLower = event.sessionId.toLowerCase()
      const hit = byOrcaSessionId.get(sidLower) ?? ledger.find(row => row.sessionId.toLowerCase() === sidLower)
      if (hit) return hit
    }
    return undefined
  }

  async function evaluateAutoCompact(event: PluginEvents['agent.status.changed']): Promise<void> {
    if (!config.autoCompactEnabled || signal.aborted) return

    const wsId = event.workspaceListId ?? event.workspaceId
    if (wsId && localIds.size > 0 && !localIds.has(wsId)) return

    // Incrementally refresh latest transcript measurement before deciding
    try {
      await files.scan(signal, next => {
        audit = next
        publish()
      })
    } catch { /* fall back to latest cached audit */ }
    if (signal.aborted) return

    const row = resolveSessionForEvent(event)
    if (!row || !row.needsCompact) return
    if (inFlightCompact.has(row.key)) return

    const ts = now()
    const prior = cooldowns.get(row.key)
    if (prior) {
      const elapsed = ts - prior.at
      const deltaTurns = row.turns - prior.turns
      if (elapsed < limits.cooldownMs || deltaTurns < limits.cooldownTurns) {
        return
      }
    }

    inFlightCompact.add(row.key)
    try {
      // Set cooldown preemptively if dispatch succeeds inside dispatchCompact
      await dispatchCompact(row, 'auto', {
        terminalId: event.terminalId,
        orcaSessionId: extractOrcaSessionIdFromPaneKey(event.paneKey) ?? event.sessionId ?? row.orcaSessionId,
        paneKey: event.paneKey
      })
    } catch (err) {
      orca.log(`auto-compact skipped: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      inFlightCompact.delete(row.key)
    }
  }

  function refreshHost(forceLive = false): Promise<void> {
    if (hostRefresh) return hostRefresh
    const readFocusRevision = focusRevision
    const readBindingRevision = bindingRevision
    hostRefresh = (async () => {
      const shouldFetchLive = forceLive || (now() - lastLiveFetchAt >= 3000)
      const [nextHistory, nextWorkspaces, nextFocus, nextAgents, nextLive] = await Promise.all([
        orca.host.has('agent.listSessions') ? orca.host.call('agent.listSessions', { limit: 200 }).catch(() => undefined) : undefined,
        orca.host.has('workspace.list') ? orca.host.call('workspace.list').catch(() => undefined) : undefined,
        orca.host.call('workspace.readContext').catch(() => undefined),
        orca.host.call('agents.list').catch(() => undefined),
        shouldFetchLive ? kernel.listLiveAgents(signal).catch(() => undefined) : Promise.resolve(undefined)
      ])
      if (signal.aborted) return
      history = nextHistory?.sessions ?? history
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

  function startScan(): void {
    if (signal.aborted) return
    if (scanning) {
      rescanning = true
      return
    }
    clearTimeout(scanTimer)
    scanAt = Infinity
    scanning = true
    orca.panels.post('dispatch.changed', { revision: ++revision })
    void files.scan(signal, next => {
      audit = next
      publish()
    }).catch(() => {}).finally(() => {
      scanning = false
      if (signal.aborted) return
      orca.panels.post('dispatch.changed', { revision: ++revision })
      scheduleHost()
      scheduleScan(rescanning ? 500 : 30_000)
      rescanning = false
    })
  }

  async function syncKernelModels(): Promise<KernelCatalog> {
    const next = await kernel.fetchCatalog(signal)
    if (signal.aborted) return catalog
    catalog = next
    if (next.source === 'live') {
      void orca.storage.set(STORAGE_KERNEL, next as unknown as JsonValue).catch(() => {})
    }
    orca.panels.post('kernel.models.changed', catalog)
    return catalog
  }

  async function agentChanged(event: PluginEvents['agent.status.changed']): Promise<void> {
    bindingRevision++
    const stateKey = event.paneKey || event.terminalId || event.sessionId || ''
    const prevState = stateKey ? lastAgentState.get(stateKey) : undefined
    if (stateKey) lastAgentState.set(stateKey, event.state)

    if (event.terminalId && event.sessionId) {
      if (observed.size >= 2000 && !observed.has(event.terminalId)) observed.delete(observed.keys().next().value!)
      observed.set(event.terminalId, {
        sessionId: event.sessionId,
        workspaceId: event.workspaceListId ?? event.workspaceId,
        paneKey: event.paneKey,
        since: event.mainAgent?.stateStartedAt ?? event.receivedAt
      })
      bindTerminals()
      updateStatus()
    }

    // Trigger auto-/compact ONLY on working -> done/waiting transition (safe idle point)
    if (prevState === 'working' && (event.state === 'done' || event.state === 'waiting')) {
      await evaluateAutoCompact(event)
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
    clearTimeout(settingsChangedTimer)
    settingsChangedTimer = setTimeout(() => {
      settingsQueue = settingsQueue.then(async () => {
        const current = await orca.settings.get().catch(() => undefined)
        if (current && !signal.aborted) {
          applyConfig(normalizeConfig(current, config.routingRules))
        }
      })
    }, 25)
  })

  // 100% synchronous <1ms pure in-memory hook for orchestration prompt routing injection
  orca.hooks.on('agent.prompt.before', (event, next) => {
    if (event.inputKind !== 'orchestration' || !config.enablePromptInjection || !compiledPrompt) {
      return next()
    }
    if (event.prompt.includes(RULE_MARKER)) {
      return next()
    }
    return next({ ...event, prompt: `${compiledPrompt}\n\n${event.prompt}` })
  })

  // Initial state hydration from settings + storage
  const hydrate = (async () => {
    const [storedSettings, storedRules, storedCatalog, storedLogs, storedCooldowns] = await Promise.all([
      orca.settings.get().catch(() => ({})),
      orca.storage.get(STORAGE_RULES).catch(() => null),
      orca.storage.get(STORAGE_KERNEL).catch(() => null),
      orca.storage.get(STORAGE_LOGS).catch(() => null),
      orca.storage.get(STORAGE_COOLDOWNS).catch(() => null)
    ])
    if (signal.aborted) return
    compactLogs = normalizeCompactLogs(storedLogs)
    cooldowns = normalizeCooldowns(storedCooldowns)
    const cachedCatalog = normalizeCatalog(storedCatalog)
    if (cachedCatalog) catalog = cachedCatalog
    const nextConfig = normalizeConfig(storedSettings, storedRules ?? undefined)
    config = nextConfig
    compiledPrompt = compileOrchestrationPrompt(config)
  })()

  settingsQueue = hydrate.catch(() => {})
  const ready = Promise.all([settingsQueue, refreshHost(true)])
  scheduleScan(2000)
  // Async non-blocking kernel model sync on startup
  void hydrate.then(() => syncKernelModels()).catch(() => {})

  orca.panels.handle('dispatch.get', async (input: LedgerQuery = {}): Promise<LedgerPage> => {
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

  orca.panels.handle('dispatch.config.get', async () => {
    await settingsQueue
    return config
  })

  orca.panels.handle('dispatch.config.save', async input => {
    const raw = input?.config
    if (!raw || typeof raw !== 'object') throw new Error('配置载荷无效')
    const next = normalizeConfig(raw, raw.routingRules)
    if (
      next.maxContextTokens !== raw.maxContextTokens ||
      next.maxTurnsInterval !== raw.maxTurnsInterval ||
      next.compactCommand !== (raw.compactCommand ?? '').trim()
    ) {
      throw new Error('阈值或压缩指令不在允许范围内')
    }
    const write = settingsQueue.then(async () => {
      try {
        for (const key of settingKeys) {
          if (next[key] !== config[key]) {
            await orca.settings.set(key, next[key])
          }
        }
        await orca.storage.set(STORAGE_RULES, next.routingRules as unknown as JsonValue)
        applyConfig(next)
      } catch (error) {
        const current = await orca.settings.get().catch(() => undefined)
        if (current) applyConfig(normalizeConfig(current, config.routingRules))
        throw error
      }
    })
    settingsQueue = write.catch(() => {})
    await write
    return config
  })

  orca.panels.handle('kernel.getModels', async () => {
    await hydrate
    return catalog
  })

  orca.panels.handle('kernel.refreshModels', async () => {
    await hydrate
    return syncKernelModels()
  })

  orca.panels.handle('guard.getState', async (): Promise<GuardState> => {
    await ready
    const onlineSessions = ledger
      .filter(row => row.running || Boolean(row.terminalId) || Boolean(row.orcaSessionId))
      .sort((a, b) => b.waterlineRatio - a.waterlineRatio || b.updatedAt - a.updatedAt)
      .map(toSessionRow)
    return {
      config: {
        autoCompactEnabled: config.autoCompactEnabled,
        maxContextTokens: config.maxContextTokens,
        maxTurnsInterval: config.maxTurnsInterval,
        compactCommand: config.compactCommand
      },
      onlineSessions,
      compactLogs,
      scanning
    }
  })

  orca.panels.handle('session.sendCompact', async ({ key }): Promise<CompactActionResult> => {
    await ready
    const row = byKey.get(key)
    if (!row) throw new Error('未找到目标会话，请刷新后重试')
    return dispatchCompact(row, 'manual')
  })

  function refresh(): { scanning: boolean } {
    void refreshHost(true)
    startScan()
    return { scanning }
  }

  orca.panels.handle('dispatch.refresh', refresh)
  orca.commands.register('dispatch.refresh', () => {
    refresh()
    return '正在增量刷新会话内容占用剖析与自动压缩水位'
  })

  return () => {
    controller.abort()
    clearTimeout(refreshTimer)
    clearTimeout(scanTimer)
    clearTimeout(settingsChangedTimer)
  }
}

let stop: (() => void) | undefined

export default function activate(orca: OrcaWorkerApi, deps?: WorkerDeps): void {
  stop = createWorker(orca, deps)
}

export function deactivate(): void {
  stop?.()
  stop = undefined
}
