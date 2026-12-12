import type { HostResult, PluginEvents } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import { assembleLedger, localWorkspace, sessionKey, summarize, waterline, type LedgerSession } from './audit'
import { createFileAudit, type AuditSnapshot } from './audit-files'
import { copyToClipboard } from './clipboard'
import { breakerModes, configDefaults, limits, models, type DispatchConfig, type LedgerPage, type LedgerQuery } from './protocol'

export const RULE_MARKER = '【Orca 编排调度规则】'
export const HANDOFF_MARKER = '【强制切分收尾指令】'
const HANDOFF = `${HANDOFF_MARKER}\n立即停止大规模搜索与新改动。汇总已完成改动、关键文件与行号、验证结果和剩余步骤，然后结束本会话，交由干净的新 Worker 接力。不要重复加载历史。\n`
const DENY = '该会话已触发 40轮/15万上下文强制切分红线，请开启新干净 Worker 接力以阻断历史重刷'
const PAGE_SIZE = 20
const configKeys = Object.keys(configDefaults) as (keyof DispatchConfig)[]
const MODEL_FLAG = /(?:^|\s)(?:"|')?(?:--model(?:[="'\s]|$)|-m(?:[="'\s]|$|[a-z\d][^\s]*))/i

type Focus = HostResult<'workspace.readContext'>
type Agent = HostResult<'agents.list'>['agents'][number]
type Binding = { sessionId: string; workspaceId: string | null; agent?: string }
type ObservedBinding = Binding & { since: number }

function normalizeConfig(value: Partial<Record<keyof DispatchConfig, unknown>>): DispatchConfig {
  const bool = (input: unknown, fallback: boolean) => typeof input === 'boolean' ? input : fallback
  const integer = (input: unknown, range: { min: number; max: number }, fallback: number) =>
    typeof input === 'number' && Number.isInteger(input) && input >= range.min && input <= range.max ? input : fallback
  return {
    enablePromptInjection: bool(value.enablePromptInjection, configDefaults.enablePromptInjection),
    injectOnLaunch: bool(value.injectOnLaunch, configDefaults.injectOnLaunch),
    defaultCodexModel: models.find(option => option === value.defaultCodexModel) ?? configDefaults.defaultCodexModel,
    maxTurnsThreshold: integer(value.maxTurnsThreshold, limits.turns, configDefaults.maxTurnsThreshold),
    maxContextTokensThreshold: integer(value.maxContextTokensThreshold, limits.context, configDefaults.maxContextTokensThreshold),
    circuitBreakerMode: breakerModes.find(option => option === value.circuitBreakerMode) ?? configDefaults.circuitBreakerMode,
    orchestrationPromptRule: typeof value.orchestrationPromptRule === 'string' && value.orchestrationPromptRule.length <= limits.prompt
      ? value.orchestrationPromptRule : configDefaults.orchestrationPromptRule
  }
}

function thresholdLabel(config: DispatchConfig): string {
  return `${config.maxTurnsThreshold}轮/${tokenLabel(config.maxContextTokensThreshold)} 上下文`
}

function tokenLabel(value: number | null): string {
  if (value === null) return '未知'
  return value >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : String(value)
}

function statusLine(row: LedgerSession | undefined) {
  if (!row) return { tone: 'neutral' as const, text: '调度守卫: 就绪' }
  const usage = `${row.estimatedTurns ? '约' : ''}${row.turns}轮·${tokenLabel(row.currentContext)}`
  if (row.waterline === 'over') return { tone: 'danger' as const, text: `🔴 超限 ${usage} (需切新)` }
  const model = row.model?.split('/').at(-1)?.replace(/^gpt-/, '') ?? row.agent
  return row.waterline === 'near'
    ? { tone: 'warning' as const, text: `🟡 ${usage} | ${model}` }
    : { tone: 'success' as const, text: `🟢 ${usage} | ${model}` }
}

function formatHandoff(row: LedgerSession, config: DispatchConfig): string {
  const start = row.agent === 'codex' ? '通过 Orca 新建 Codex 会话。'
    : row.agent === 'claude' ? '通过 Orca 新建 Claude 会话。'
    : '通过 Orca 新建独立会话。'
  return [
    HANDOFF_MARKER,
    `工作区 ${row.workspace.replace(/[\r\n]+/g, ' ')} · ${row.agent} · ${row.estimatedTurns ? '约' : ''}${row.turns} 轮 / ${tokenLabel(row.currentContext)} 上下文 · 阈值 ${thresholdLabel(config)}`,
    '停止新增改动和全盘搜索，记录任务目标及当前验收条件。',
    '列出已完成改动、提交与关键文件行号。',
    '记录已跑验证、结果和待复测项目。',
    '列出剩余步骤、真实阻塞与安全的首个接力动作。',
    '如需缩短旧会话以完成收尾，可先执行 /compact，再复制摘要。',
    start,
    'Orca 编排可用 --chat new，支持 new-chat 的入口可直接新建对话。',
    '把本摘要交给新 Worker，从首个剩余步骤继续。'
  ].join('\n')
}

function createWorker(orca: OrcaWorkerApi, files: ReturnType<typeof createFileAudit>) {
  let config = configDefaults
  let history: HostResult<'agent.listSessions'>['sessions'] = []
  let workspaces: HostResult<'workspace.list'>['workspaces'] = []
  let localIds = new Set<string>()
  let focus: Focus = null
  let focusRevision = 0
  let bindingRevision = 0
  let agents: Agent[] = []
  let audit: AuditSnapshot = { raw: [], indexes: [] }
  let ledger: LedgerSession[] = []
  let summary = summarize(ledger)
  let byKey = new Map<string, LedgerSession>()
  let byTerminal = new Map<string, LedgerSession>()
  const observed = new Map<string, ObservedBinding>()
  let revision = 0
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
      const ratio = waterline(row.turns, row.currentContext, config)
      if (ratio <= highestRatio) continue
      highest = row
      highestRatio = ratio
    }
    const status = statusLine(highest)
    const tooltip = `查看会话 Token 账单与 ${thresholdLabel(config)}切分水位`
    const key = `${status.text} ${tooltip}`
    if (key !== statusKey && orca.host.has('statusBar.update')) {
      statusKey = key
      void orca.host.call('statusBar.update', { id: 'quota-guard', ...status, tooltip }).catch(() => {
        if (statusKey === key) statusKey = ''
      })
    }
  }

  function bindTerminals(): void {
    const sessionsById = new Map<string, LedgerSession | null>()
    for (const row of ledger) {
      const id = row.sessionId.toLowerCase()
      sessionsById.set(id, sessionsById.has(id) ? null : row)
    }
    const bindings = new Map<string, Binding>(observed)
    const focusedIds = new Set(focus?.terminals.map(terminal => terminal.id))
    for (const agent of agents) {
      if (!agent.terminalId || !focusedIds.has(agent.terminalId) || !agent.sessionId) continue
      if (!bindings.has(agent.terminalId)) bindings.set(agent.terminalId, {
        sessionId: agent.sessionId, agent: agent.agent ?? undefined, workspaceId: focus?.workspaceId ?? null
      })
    }
    byTerminal = new Map()
    for (const [terminal, binding] of bindings) {
      const match = (binding.agent ? byKey.get(sessionKey(binding.agent, binding.sessionId)) : undefined) ??
        sessionsById.get(binding.sessionId.toLowerCase())
      if (match && (!binding.workspaceId || !match.workspaceId || binding.workspaceId === match.workspaceId)) byTerminal.set(terminal, match)
    }
    if (!focus?.workspaceId) return
    for (const agent of agents) {
      if (!agent.terminalId || !focusedIds.has(agent.terminalId) || !agent.agent || bindings.has(agent.terminalId)) continue
      const peers = agents.filter(peer => peer.agent === agent.agent && peer.terminalId && focusedIds.has(peer.terminalId))
      const possible = ledger.filter(row => row.running && row.agent === agent.agent && row.workspaceId === focus?.workspaceId)
      if (peers.length === 1 && possible.length === 1) byTerminal.set(agent.terminalId, possible[0])
    }
  }

  function publish(): void {
    if (signal.aborted) return
    ledger = assembleLedger(history, workspaces, audit.raw, audit.indexes, config)
    byKey = new Map(ledger.map(row => [row.key, row]))
    summary = summarize(ledger)
    bindTerminals()
    updateStatus()
    orca.panels.post('dispatch.changed', { revision: ++revision })
  }

  function applyConfig(next: DispatchConfig): void {
    if (configKeys.every(key => config[key] === next[key])) return
    config = next
    publish()
    orca.panels.post('dispatch.config.changed', config)
  }

  function refreshHost(): Promise<void> {
    if (hostRefresh) return hostRefresh
    const readFocusRevision = focusRevision
    const readBindingRevision = bindingRevision
    hostRefresh = (async () => {
      const [nextHistory, nextWorkspaces, nextFocus, nextAgents] = await Promise.all([
        // Orca 1.4.299 rejects history limits over 200. The file audit adds local history beyond this page.
        orca.host.has('agent.listSessions') ? orca.host.call('agent.listSessions', { limit: 200 }).catch(() => undefined) : undefined,
        orca.host.has('workspace.list') ? orca.host.call('workspace.list').catch(() => undefined) : undefined,
        orca.host.call('workspace.readContext').catch(() => undefined),
        orca.host.call('agents.list').catch(() => undefined)
      ])
      if (signal.aborted) return
      history = nextHistory?.sessions ?? history
      if (nextWorkspaces) {
        workspaces = nextWorkspaces.workspaces
        localIds = new Set(workspaces.filter(localWorkspace).map(workspace => workspace.id))
      }
      if (focusRevision === readFocusRevision) {
        if (nextFocus !== undefined) focus = nextFocus
      }
      if (nextAgents && (focusRevision === readFocusRevision || nextFocus?.workspaceId === focus?.workspaceId)) {
        agents = nextAgents.agents
        // A newer host snapshot may supersede an event for a previous session in that terminal.
        if (bindingRevision === readBindingRevision) {
          const focused = new Set(focus?.terminals.map(terminal => terminal.id))
          for (const agent of agents) {
            if (!agent.terminalId || !agent.sessionId || !focused.has(agent.terminalId)) continue
            const binding = observed.get(agent.terminalId)
            if (binding && (agent.sessionId === binding.sessionId || agent.stateStartedAt >= binding.since)) observed.delete(agent.terminalId)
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
    if (signal.aborted || scanAt <= Date.now() + delay) return
    clearTimeout(scanTimer)
    scanAt = Date.now() + delay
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
    }).catch(() => { /* host history remains available if the scan fails */ }).finally(() => {
      scanning = false
      if (signal.aborted) return
      orca.panels.post('dispatch.changed', { revision: ++revision })
      scheduleHost()
      scheduleScan(rescanning ? 500 : 30_000)
      rescanning = false
    })
  }

  function agentChanged(event: PluginEvents['agent.status.changed']): void {
    bindingRevision++
    if (event.terminalId && event.sessionId) {
      if (observed.size >= 2000 && !observed.has(event.terminalId)) observed.delete(observed.keys().next().value!)
      observed.set(event.terminalId, {
        sessionId: event.sessionId, workspaceId: event.workspaceListId ?? event.workspaceId,
        since: event.mainAgent?.stateStartedAt ?? event.receivedAt
      })
      bindTerminals()
      updateStatus()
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
        if (current && !signal.aborted) applyConfig(normalizeConfig(current))
      })
    }, 25)
  })

  orca.hooks.on('agent.launch.before', (event, next) => {
    const model = config.defaultCodexModel
    if (event.agent !== 'codex' || model === 'keep' || !event.workspaceId || !localIds.has(event.workspaceId) ||
      !event.command.trim() || MODEL_FLAG.test(event.command)) return next()
    return next({ ...event, command: `${event.command.trimEnd()} --model ${model}` })
  })

  orca.hooks.on('agent.prompt.before', (event, next) => {
    const row = byTerminal.get(event.terminalId)
    const over = row && (!event.agent || row.agent === event.agent) &&
      waterline(row.estimatedTurns ? 0 : row.turns, row.currentContext, config) >= 1
    if (over) {
      if (config.circuitBreakerMode === 'hard-deny' && event.inputKind === 'orchestration') {
        return { deny: config.maxTurnsThreshold === 40 && config.maxContextTokensThreshold === 150_000
          ? DENY : `该会话已触发 ${thresholdLabel(config)}强制切分红线，请开启新干净 Worker 接力以阻断历史重刷` }
      }
      if (config.circuitBreakerMode === 'soft-handoff' &&
        (event.inputKind === 'orchestration' || event.inputKind === 'driving') && !event.prompt.includes(HANDOFF_MARKER)) {
        return next({ ...event, prompt: `${HANDOFF}\n${event.prompt}` })
      }
      return next()
    }
    const injection = event.inputKind === 'orchestration' || (event.inputKind === 'launch' && config.injectOnLaunch)
    if (!injection || !config.enablePromptInjection || !config.orchestrationPromptRule.trim() ||
      event.prompt.includes(RULE_MARKER) || event.prompt.includes(HANDOFF_MARKER)) return next()
    return next({ ...event, prompt: `${RULE_MARKER}\n${config.orchestrationPromptRule}\n\n${event.prompt}` })
  })

  settingsQueue = orca.settings.get().then(current => applyConfig(normalizeConfig(current))).catch(() => {})
  const ready = Promise.all([settingsQueue, refreshHost()])
  scheduleScan(5000)

  orca.panels.handle('dispatch.get', async (input: LedgerQuery = {}): Promise<LedgerPage> => {
    await ready
    const filtered = ledger.filter(row => (input.view !== 'alerts' || row.waterline !== 'healthy') &&
      (!input.wasteCategory || row.wasteCategory === input.wasteCategory) && (!input.taskCategory || row.taskCategory === input.taskCategory))
    if (input.view === 'alerts') {
      filtered.sort((a, b) => waterline(b.turns, b.currentContext, config) - waterline(a.turns, a.currentContext, config))
    }
    const page = Math.min(Math.max(0, Number.isSafeInteger(input.page) ? input.page! : 0), Math.max(0, Math.ceil(filtered.length / PAGE_SIZE) - 1))
    const sessions = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
      .map(({ sessionId, subscriptionTokens, workspaceId, running, ...row }) => row)
    return { summary, sessions, totalMatches: filtered.length, page, pageSize: PAGE_SIZE, scanning }
  })
  orca.panels.handle('dispatch.config.get', async () => {
    await settingsQueue
    return config
  })
  orca.panels.handle('dispatch.config.save', async input => {
    const next = normalizeConfig(input.config)
    if (configKeys.some(key => next[key] !== input.config[key])) throw new Error('配置值不在允许范围内')
    const write = settingsQueue.then(async () => {
      try {
        for (const key of configKeys) {
          if (next[key] !== config[key]) await orca.settings.set(key, next[key])
        }
        applyConfig(next)
      } catch (error) {
        const current = await orca.settings.get().catch(() => undefined)
        if (current) applyConfig(normalizeConfig(current))
        throw error
      }
    })
    settingsQueue = write.catch(() => {})
    await write
    return config
  })
  orca.panels.handle('dispatch.handoff', async ({ key, copy }) => {
    await ready
    const row = byKey.get(key)
    if (!row || row.waterline === 'healthy') throw new Error('会话已离开预警范围，请刷新后重试')
    const text = formatHandoff(row, config)
    return { text, copied: copy === true && await copyToClipboard(text) }
  })
  function refresh(): { scanning: boolean } {
    scheduleHost(0)
    startScan()
    return { scanning }
  }
  orca.panels.handle('dispatch.refresh', refresh)
  orca.commands.register('dispatch.refresh', () => {
    refresh()
    return '正在增量刷新会话账单'
  })
  return () => {
    controller.abort()
    clearTimeout(refreshTimer)
    clearTimeout(scanTimer)
    clearTimeout(settingsChangedTimer)
  }
}

let stop: (() => void) | undefined

export default function activate(orca: OrcaWorkerApi, audit = createFileAudit()): void {
  stop = createWorker(orca, audit)
}

export function deactivate(): void {
  stop?.()
  stop = undefined
}
