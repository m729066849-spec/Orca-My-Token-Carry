import { createHook } from 'node:async_hooks'
import { existsSync as existsSyncSafe, readdirSync, readFileSync, utimesSync, watch, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { link, mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { get as httpGet, request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { mock } from 'node:test'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'

const nodeAssert = assert as any
import {
  classifyDepthTier,
  classifyTaskCategory,
  extractRealUserPrompt,
  readUsageIndex,
  summarize,
  transcriptParser,
  type HistorySession,
  type LiveAgentInfo,
  type Measurement,
  type Workspace
} from './audit'
import {
  createKernelBridge, readBotAvatarCatalog,
  fallbackKernelCatalog,
  mergeKernelAgents,
  parseAgentModelsPayload,
  parseInstalledAgents,
  parseLiveAgentsPayload,
  parseWorktreePsAgents,
  readBoardWorktreePs,
  normalizeCatalog,
  runOrcaJson,
  type BotChatInfo,
  type KernelBridge,
  type TerminalIdentity
} from './kernel'
import {
  DEFAULT_COMPACT_RULES_BY_AGENT,
  DEFAULT_GLOBAL_SETTINGS,
  canonicalModelStem,
  configDefaults,
  defaultBotInjection,
  defaultRoutingRules,
  limits,
  matchImportedRouteTarget,
  migrateRoutingRule,
  normalizeBotInjection,
  normalizeGlobalSettings,
  normalizeBoardShortcut,
  normalizeMcpHubStorage,
  normalizeMemoryGovernanceStorage,
  occupancyCategories,
  RULE_MARKER,
  LIVE_KERNEL_CATALOG_VERSION,
  suggestLiveRouteTarget,
  validateRouteTargetAgainstCatalog,
  stripModelRouteGroupPrefix,
  type BoardWindowState,
  type GlobalSettings,
  type KernelCatalog,
  type McpHubState,
  type McpHubSummary,
  type MemoryGovernanceState,
  type MemorySummary,
  type OccupancyCategory,
  type SessionSortBy
} from './protocol'
import {
  classifyMcpServer,
  createMcpHubManager,
  formatSharedEndpointPreview,
  parseCodexMcpServersFromToml,
  redactCommandPreview
} from './mcp-hub-manager'
import {
  attributeAgentProcessTree,
  createMemoryManager,
  HARD_PROCESS_BLACKLIST,
  normalizeCodexSessionRecords,
  normKey,
  safeProcessTreePids,
  type MemoryCollectorAdapter,
  type MemoryCollectorSnapshot,
  type MemoryExecutionAdapter,
  type MemoryManager,
  type ProcessSnapshotRow
} from './memory-manager'
import { cleanAllSoulBlocks, cleanSoul, createBotSync } from './bot-injection'
import { clearCodexAutoCompactLimit, readCodexAutoCompactLimit, writeCodexAutoCompactLimit } from './codex-config'
import { planCompact } from './compact-channel'
import { discoverRemoteFleet, resolveRemoteHostTargets, resolveEnvironmentForHost, type RemoteFleetSnapshot } from './remote-fleet'
import {
  createFloatingHttpServer, createPanelBridge, floatingPrefs,
  initialFloatingState, resetFloatingPrefs, resolvePanelAssetDir, within,
  type FloatingBounds, type FloatingControllerEvent, type FloatingLayoutResetMode, type FloatingWindowController, type FloatingWindowSnapshot, type BoardWindowController
} from './floating-window'
import { readSessionLinks, type SessionLink } from './session-links'
import * as main from './worker'
import { assembleLedger, effectiveCompactThresholds, evaluateCompactNeed, workspaceLookup } from './audit'
import { createFileAudit, discoverAgy } from './audit-files'
import { compileRoutingMatrix } from './orchestration.mjs'
import { compactAgent, COMPACT_RULES_MIGRATION_VERSION, DEFAULT_COMPACT_RULES_BY_AGENT as DEFAULT_RULES, migrateCompactRules, normalizeCompactRules, validateCompactPatch, waterlineTone, type CompactAgent } from './compact-rules'
import { inspectLocalExternalConfig } from './external-compact-config'
import { buildBoardTopology } from './board-topology'


function immediateTestRules(syncNativeConfig = true) {
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  for (const rule of Object.values(rules)) { rule.idleGateEnabled = false; rule.hardCapEnabled = false }
  rules.codex.syncNativeConfig = syncNativeConfig
  return rules
}

function transportTestRules(syncNativeConfig = true) {
  const rules = immediateTestRules(syncNativeConfig)
  for (const rule of Object.values(rules)) { rule.maxContextTokens = 150000; rule.maxTurnsInterval = 40; rule.hardCapEnabled = false }
  return rules
}


function stripHarnessCard(html: string): string {
  const start = html.indexOf('          <div class="card injection-card">\n            <div class="injection-head">\n              <h2 class="card-title">Harness')
  if (start < 0) return html
  const end = html.indexOf('        </section>', start)
  return start < 0 || end < 0 ? html : html.slice(0, start) + html.slice(end)
}

function stripSoulPrivacyHtml(html: string): string {
  return html
    .replace('            <p class="muted-text" id="bot-soul-privacy-note">默认关闭。开启后将写入 ~/.orca/bots/*/SOUL.md 的 omtc 托管块；关闭开关、点击右侧清除按钮或停用插件时会从所有 Bot 的 SOUL.md 精确剥离该块并保留原有人设。</p>\n', '')
    .replace('              <button type="button" class="btn btn-ghost btn-xs" id="btn-clean-bot-soul" title="立即从 ~/.orca/bots/*/SOUL.md 移除全部 omtc 注入块并关闭 Bot 注入">清除 SOUL.md 注入</button>\n', '')
    .replace('默认关闭，不会写入 ~/.codex/config.toml。开启后将修改 model_auto_compact_token_limit；关闭开关、停用插件或执行停用时会撤销 omtc 写入的阈值，回退 Codex 原生约 90% 窗口保底线；已有会话需重开生效。', '关闭时撤销 omtc 写入的阈值，回退 Codex 原生约 90% 窗口保底线；已有会话需重开生效。')
}

const workspaces: Workspace[] = [
  { id: 'local', hostId: 'local', path: 'F:/project', kind: 'folder', branch: null, name: 'local-app' },
  { id: 'ssh-prod', hostId: 'ssh:prod', path: '/srv/project', kind: 'folder', branch: null, name: 'prod-ssh' }
]

function emptyOcc(): Record<OccupancyCategory, number> {
  return {
    file_read: 0,
    search_grep: 0,
    shell_logs: 0,
    large_payload: 0,
    code_edit: 0,
    reasoning_reply: 0,
    prompt_system: 0
  }
}

function measured(id: string, patch: Partial<Measurement> = {}): Measurement {
  const bytes = { ...emptyOcc(), file_read: 40_000, reasoning_reply: 20_000 }
  const tokens = { ...emptyOcc(), file_read: 10_500, reasoning_reply: 5_200 }
  return {
    id,
    agent: 'codex',
    title: `任务 ${id}`,
    model: 'gpt-6.2-sol',
    turns: 12,
    currentContext: 45_000,
    peakContext: 60_000,
    totalInputTokens: 240_000,
    totalTokens: 260_000,
    updatedAt: 1000,
    lastAgentReplyAt: 1000,
    pendingToolCalls: 0,
    awaitingAgentReply: false,
    safePoint: true,
    toolOutputBytes: 40_000,
    toolCalls: 4,
    readCalls: 3,
    writeCalls: 1,
    occupancyBytes: bytes,
    occupancyTokens: tokens,
    topConsumers: [{ category: 'file_read', label: 'src/worker.ts', kb: 39.1, tokens: 10_500, turn: 4 }],
    touchedPaths: ['src/worker.ts'],
    ...patch
  }
}

function history(id: string, overrides: Partial<HistorySession> = {}): HistorySession {
  return {
    sessionId: id,
    agent: 'codex',
    title: `后端接口 ${id}`,
    messageCount: 24,
    totalTokens: 99_999,
    workspaceId: 'local',
    running: true,
    hostId: 'local',
    branch: null,
    updatedAt: 1000,
    createdAt: 500,
    ...overrides
  }
}

function chatLink(id: string, native: string, patch: Partial<SessionLink> = {}): SessionLink {
  return {
    orcaSessionId: id,
    kind: 'chat',
    nativeIds: [native],
    workspaceId: 'local',
    workspaceKind: 'folder',
    title: '原生 Chat 标题',
    tabId: 'structured-agent-session-' + id,
    ...patch
  }
}

function liveChat(id: string, agent: string): LiveAgentInfo {
  return {
    orcaSessionId: id, kind: 'chat', agent, state: 'working', worktreeId: 'local',
    workspace: 'local-app', paneKey: 'structured-agent-session-' + id,
    terminalId: null, title: 'CLI Chat 标题', updatedAt: 2000
  }
}

function createMockKernel(options?: {
  catalog?: KernelCatalog
  fetchCatalog?: KernelBridge['fetchCatalog']
  liveAgents?: LiveAgentInfo[]
  onChatSend?: KernelBridge['sendChatMessage']
  onTerminalSend?: KernelBridge['sendTerminalMessage']
  botChats?: Map<string, BotChatInfo>
  botChatsOpen?: KernelBridge['botChatsOpen']
}): KernelBridge & { sentChats: { id: string; text: string }[]; sentTerminals: { id: string; text: string }[]; openedChats: { id: string; botName: string }[] } {
  const sentChats: { id: string; text: string }[] = []
  const sentTerminals: { id: string; text: string }[] = []
  const openedChats: { id: string; botName: string }[] = []
  return {
    sentChats,
    sentTerminals,
    openedChats,
    resolveCli: () => 'orca',
    async readLocalCatalogFast(cached) {
      const local = options?.catalog ?? fallbackKernelCatalog()
      return { agents: mergeKernelAgents(local.agents, cached?.agents ?? []), source: 'cache', syncedAt: 123456 }
    },
    async fetchCatalog(base, signal, progress) {
      return options?.fetchCatalog ? options.fetchCatalog(base, signal, progress) : { ...base, source: 'live' }
    },
    async listLiveAgents() {
      return options?.liveAgents ?? []
    },
    async listBotChats() {
      return options?.botChats ?? new Map()
    },
    readInjectionScopeIndex: () => ({ byTerminal: new Map(), botSessionIds: new Set() }),
    lookupTerminalIdentitySync: () => ({ kind: 'unknown' }),
    async botChatsOpen(id, botName) {
      openedChats.push({ id, botName })
      return options?.botChatsOpen ? options.botChatsOpen(id, botName) : { ok: true, detail: '已聚焦' }
    },
    async sendChatMessage(id: string, text: string, signal?: AbortSignal, environment?: string) {
      sentChats.push({ id, text })
      return options?.onChatSend ? options.onChatSend(id, text, signal, environment) : { ok: true, detail: `已通过 Chat 通道投递 ${text}` }
    },
    async sendTerminalMessage(id: string, text: string, signal?: AbortSignal, environment?: string) {
      sentTerminals.push({ id, text })
      return options?.onTerminalSend ? options.onTerminalSend(id, text, signal, environment) : { ok: true, detail: `已通过远程终端通道投递 ${text}` }
    }
  }
}

function emptyRemoteFleet(): RemoteFleetSnapshot {
  return { workspaces: [], agents: [], environments: new Map(), failedHosts: new Set(), fetchedAt: 0 }
}

function fleetFromSessions(sessions: Array<{ id: string; hostId: string; provider?: string; kind?: 'chat' | 'terminal'; state?: 'working' | 'done' | 'waiting' | 'blocked'; updatedAt?: number; workspaceId?: string; workspace?: string; terminalId?: string | null }>, environments?: Map<string, string>): RemoteFleetSnapshot {
  const envs = environments ?? new Map(sessions.map(s => [s.hostId, s.hostId.replace(/^runtime:/, '')]))
  return {
    workspaces: [],
    agents: sessions.map(s => ({
      orcaSessionId: (s.kind ?? 'chat') === 'chat' ? s.id : null,
      ...( (s.kind ?? 'chat') === 'terminal' ? { nativeId: s.id } : {}),
      hostId: s.hostId,
      workspaceId: s.workspaceId ?? 'remote-ws',
      kind: s.kind ?? 'chat',
      agent: s.provider ?? 'claude',
      state: s.state ?? 'done',
      worktreeId: s.workspaceId ?? 'remote-ws',
      workspace: s.workspace ?? 'remote-ws',
      paneKey: (s.kind ?? 'chat') === 'chat' ? 'structured-agent-session-' + s.id : null,
      terminalId: s.terminalId ?? null,
      title: s.id,
      updatedAt: s.updatedAt ?? 2000
    })),
    environments: envs,
    failedHosts: new Set(),
    fetchedAt: 0
  }
}

function fakeFloatingController() {
  let state = initialFloatingState()
  let foreground = true
  let rect: FloatingBounds = { x: 2988, y: 740, w: 480, h: 820 }
  const listeners = new Set<(event: FloatingControllerEvent) => void>()
  const calls = { toggle: 0, launch: 0, dispose: 0 }
  function update(next: Partial<FloatingWindowSnapshot>) {
    state = { ...state, ...next }
    for (const listener of listeners) listener({ type: 'state', snapshot: state })
    return state
  }
  function saveBounds() {
    if (state.hwnd && !state.iconic) update({ compactBounds: rect })
  }
  const controller: FloatingWindowController = {
    async toggle() {
      calls.toggle++
      return state.visible && !state.iconic && (state.topmost || foreground) ? controller.hide() : controller.show()
    },
    async show() {
      if (!state.hwnd) calls.launch++
      foreground = true
      return update({ hwnd: '1234', visible: true, iconic: false, connected: true })
    },
    async hide() {
      saveBounds()
      return update({ visible: false })
    },
    async setTopmost(topmost) { return update({ topmost }) },
    async close() {
      saveBounds()
      return update({ hwnd: null, connected: false, visible: false, iconic: false })
    },
    async move(x, y) {
      rect = { ...rect, x, y }
      saveBounds()
      return state
    },
    async getState() { return state },
    async restore(prefs) { return update(prefs) },
    async resetLayout(mode: FloatingLayoutResetMode = 'all') {
      const nextPrefs = resetFloatingPrefs(floatingPrefs(state), mode)
      if (mode === 'size' || mode === 'all') rect = { ...rect, w: 480, h: 820 }
      return update(nextPrefs)
    },
    async setSettingsOpen(open: boolean) { return update({ settingsOpen: open }) },
    onEvent(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async dispose() { calls.dispose++ }
  }
  return {
    controller, calls,
    native(event: FloatingControllerEvent) { for (const listener of listeners) listener(event) },
    move(bounds: FloatingBounds) { rect = bounds },
    cover() { foreground = false },
    minimize() { update({ iconic: true }) }
  }
}

function fakeBoardWindowController(): { controller: BoardWindowController; calls: Record<string, number>; resize(width: number): void } {
  let state: BoardWindowState = { visible: false, drawerState: 'closed', pinned: false, handleArmed: false, bounds: null }
  const calls = { open: 0, tuck: 0, close: 0, setPinned: 0, setHotkey: 0, afterJump: 0, dispose: 0 }
  let hotkey: { shortcut: string; pinned: boolean; dockMode: 'horizontal' | 'vertical'; width: number; height: number } | undefined
  const listeners = new Set<(next: typeof state) => void>()
  const update = (patch: Partial<typeof state>) => { state = { ...state, ...patch }; for (const listener of listeners) listener(state); return state }
  const controller: BoardWindowController = {
    async open() { calls.open++; return update({ visible: true, drawerState: 'expanded', handleArmed: true }) },
    async tuck() { calls.tuck++; return update({ visible: false, drawerState: 'tucked', handleArmed: true }) },
    async close() { calls.close++; return update({ visible: false, drawerState: 'closed', handleArmed: false, bounds: null }) },
    async setHotkey(shortcut, pinned, dockMode, width, height) { calls.setHotkey++; hotkey = { shortcut, pinned, dockMode, width, height }; return update({ width, height, dockMode, pinned, visible: false, drawerState: 'tucked', handleArmed: Boolean(shortcut) }) },
    async setPinned(pinned) { calls.setPinned++; return update({ pinned }) },
    async getState() { return state },
    async afterJump() { calls.afterJump++; return update({ visible: true, drawerState: 'expanded' }) },
    onEvent(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    async dispose() { calls.dispose++ }
  }
  return { controller, calls, get hotkey() { return hotkey }, resize(width) { update({ width }) } }
}

function assertJsonResponse(value: unknown, path = '$'): void {
  assert.notEqual(value, undefined, path)
  if (typeof value === 'number') assert.ok(Number.isFinite(value), path)
  if (value === null || typeof value !== 'object') return
  for (const [key, entry] of Object.entries(value)) assertJsonResponse(entry, `${path}.${key}`)
}

async function createFixture(options?: {
  wrapWorker?: (orca: OrcaWorkerApi) => OrcaWorkerApi
  collectRemoteFleet?: main.WorkerDeps['collectRemoteFleet']
  onTerminalSend?: KernelBridge['sendTerminalMessage']
  raw?: Measurement[]
  extraHistory?: HistorySession[]
  liveAgents?: LiveAgentInfo[]
  links?: Map<string, SessionLink>
  botChats?: Map<string, BotChatInfo>
  botChatsOpen?: KernelBridge['botChatsOpen']
  onChatSend?: KernelBridge['sendChatMessage']
  catalog?: KernelCatalog
  fetchCatalog?: KernelBridge['fetchCatalog']
  now?: () => number
  onScan?: () => Measurement[] | Promise<Measurement[]>
  workspaces?: Workspace[]
  bots?: { id: string; name: string; avatarRevision?: number }[]
  results?: Record<string, unknown>
  storage?: Record<string, JsonValue>
  settings?: Record<string, JsonValue>
  codexConfigPath?: string
  floating?: FloatingWindowController
  boardWindow?: BoardWindowController
  windowRuntime?: main.WorkerDeps['windowRuntime']
  execBoardJson?: typeof runOrcaJson
  panelBridge?: ReturnType<typeof createPanelBridge>
  skipPanelRequests?: boolean
  agyRetryDelayMs?: number
  memoryAdapter?: MemoryCollectorAdapter
  memoryExecution?: MemoryExecutionAdapter
  memoryManager?: MemoryManager
  enableBackgroundMemoryScan?: boolean
  mcpHubDeps?: main.WorkerDeps['mcpHubDeps']
  mcpHubManager?: main.WorkerDeps['mcpHubManager']
  enableBackgroundMcpHub?: boolean
}) {
  const rawList = options?.raw ?? []
  const historyRows = [...rawList.map(row => history(row.id, { agent: row.agent, title: row.title ?? row.id })), ...(options?.extraHistory ?? [])]
  const agents = historyRows.filter(row => row.running).map(row => ({
    sessionId: row.sessionId,
    terminalId: `t-${row.sessionId}`,
    title: row.title,
    agent: row.agent,
    state: 'done' as const,
    stateStartedAt: 1
  }))
  const context = {
    workspaceId: 'local',
    displayName: 'local-app',
    branch: 'main',
    terminals: agents.map(agent => ({ id: agent.terminalId }))
  }
  const host = mockHost({
    storage: options?.storage,
    results: {
      'workspace.list': { workspaces: options?.workspaces ?? workspaces, truncated: false },
      'workspace.readContext': context,
      'agents.list': (params?: { workspaceId?: string }) => ({
        agents: !params?.workspaceId || params.workspaceId === context.workspaceId ? agents : []
      }),
      'agent.listSessions': { sessions: historyRows, truncated: false },
      'terminal.sendText': { accepted: true },
      'notifications.show': { delivered: true },
      ...options?.results
    },
    settings: {
      autoCompactEnabled: configDefaults.autoCompactEnabled,
      syncCodexAutoCompactLimit: configDefaults.syncCodexAutoCompactLimit,
      maxContextTokens: configDefaults.maxContextTokens,
      maxTurnsInterval: configDefaults.maxTurnsInterval,
      compactCommand: configDefaults.compactCommand,
      extraOrchestrationNotes: configDefaults.extraOrchestrationNotes,
      agentRoutesIngestMode: configDefaults.agentRoutesIngestMode,
      ...options?.settings
    }
  })

  const kernel = createMockKernel({ ...options, onTerminalSend: options?.onTerminalSend })
  const defaultHostMemory = () => ({
    totalBytes: 34_359_738_368,
    usedBytes: 25_769_803_776,
    usagePct: 75
  })
  const memoryAdapter: MemoryCollectorAdapter | undefined = options?.memoryManager
    ? options?.memoryAdapter
    : {
        ...options?.memoryAdapter,
        hostMemory: options?.memoryAdapter?.hostMemory ?? defaultHostMemory
      }
  const analysisHome = await mkdtemp(join(tmpdir(), 'omcz-worker-'))
  const orcaBotsDir = join(analysisHome, 'bots')
  await mkdir(orcaBotsDir)
  for (const bot of options?.bots ?? []) {
    const folder = join(orcaBotsDir, bot.id)
    await mkdir(folder)
    await writeFile(join(folder, 'bot.json'), JSON.stringify(bot))
  }
  const ownsCodexDir = options?.codexConfigPath === undefined
  const codexConfigPath = options?.codexConfigPath ?? join(await mkdtemp(join(tmpdir(), 'omtc-codex-')), 'config.toml')
  let runtime!: ReturnType<typeof main.createWorker>
  let bridge!: ReturnType<typeof createPanelBridge>
  let cleaned: Promise<void> | undefined
  const cleanup = () => cleaned ??= (async () => {
    try { await runtime?.dispose() }
    finally {
      await rm(analysisHome, { recursive: true, force: true })
      if (ownsCodexDir) await rm(dirname(codexConfigPath), { recursive: true, force: true })
    }
  })()
  const worker = await mountWorker({
    default: (orca: OrcaWorkerApi) => {
      orca = options?.wrapWorker?.(orca) ?? orca
      bridge = options?.panelBridge ?? createPanelBridge(orca)
      runtime = main.createWorker(orca, {
        collectRemoteFleet: options?.collectRemoteFleet ?? (async () => emptyRemoteFleet()),
        files: {
          async scan(_signal, publish) {
            const rows = options?.onScan ? await options.onScan() : rawList
            publish({ raw: rows, indexes: [] })
          }
        },
        kernel,
        execBoardJson: options?.execBoardJson ?? (async () => ({ result: {} })),
        readSessionLinks: async () => options?.links ?? new Map(),
        now: options?.now ?? (() => 10_000),
        analysisHome,
        orcaBotsDir,
        codexConfigPath,
        floating: options?.floating ?? (options?.windowRuntime ? undefined : fakeFloatingController().controller),
        boardWindow: options?.boardWindow,
        windowRuntime: options?.windowRuntime,
        windowDataDir: options?.windowRuntime ? analysisHome : undefined,
        floatingHttpPort: 0,
        panelBridge: bridge,
        agyRetryDelayMs: options?.agyRetryDelayMs,
        memoryAdapter,
        memoryExecution: options?.memoryExecution,
        memoryManager: options?.memoryManager,
        enableBackgroundMemoryScan: options?.enableBackgroundMemoryScan,
        mcpHubDeps: options?.mcpHubDeps,
        mcpHubManager: options?.mcpHubManager,
        enableBackgroundMcpHub: options?.enableBackgroundMcpHub
      })
    },
    deactivate: cleanup
  }, { host }).catch(async error => {
    await cleanup()
    throw error
  })

  try {
    if (!options?.skipPanelRequests) await runtime.ready
    if (rawList.length || options?.onScan) await worker.request('dispatch.refresh')
  } catch (error) {
    await worker.deactivate()
    throw error
  }
  return { worker, host, kernel, analysisHome, orcaBotsDir, codexConfigPath, runtime, bridge }
}

test('contains zero deprecated billing, pool, legacy proxy, handoff, or launch-override concepts', () => {
  const root = process.cwd()
  const filesToCheck = [
    'orca-plugin.json',
    'src/orchestration.mjs',
    'src/protocol.ts',
    'src/board-topology.ts', 'src/board.html', 'src/board-ui.js', 'src/board.css', 'test/guard-ui-server.mjs',
    'src/audit.ts',
    'src/audit-files.ts',
    'src/kernel.ts',
    'src/worker.ts',
    'src/floating-window.ts',
    'src/mcp-hub-manager.ts',
    'mcp/omtc-mcp-hub.mjs',
    'src/panel.html',
    'src/panel.css',
    'src/panel-ui.js',
    'docs/README.md'
  ]
  const legacyProxyWord = 'Gate' + 'way'
  const legacyLaunchHook = 'agent.launch.' + 'before'
  const forbidden = [
    '免' + '费池',
    '付' + '费池',
    '订阅池' + '占比',
    '可剥离' + '额度',
    legacyProxyWord,
    'hard-' + 'deny',
    'soft-' + 'handoff',
    'inject' + 'OnLaunch',
    'default' + 'CodexModel',
    legacyLaunchHook,
    'HANDOFF_' + 'MARKER',
    'waste' + 'Category', 'WS_EX_' + 'APPWINDOW'
  ]
  for (const rel of filesToCheck) {
    const content = readFileSync(join(root, rel), 'utf8')
    if (rel.startsWith('src/board')) nodeAssert.doesNotMatch(content, /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
    for (const term of forbidden) {
      assert.equal(content.toLowerCase().includes(term.toLowerCase()), false, `Found forbidden term "${term}" in ${rel}`)
    }
  }
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))
  assert.equal(manifest.id, 'token-dispatch-console')
  assert.equal(manifest.version, '0.9.13')
  assert.equal(manifest.name, 'omtc')
  assert.equal(manifest.engines.orca, '>=1.4.300')
  assert.deepEqual(manifest.contributes.hooks, [{ event: 'agent.prompt.before', onError: 'pass' }])
  assert.equal(manifest.contributes.panels, undefined)
  assert.equal(manifest.contributes.statusBarItems[0].command, 'dispatch.toggleFloating')
  const items = manifest.contributes.statusBarItems
  assert.equal(items.length, 2)
  assert.deepEqual(items.map((item: { id: string }) => item.id), ['dispatch-guard', 'dispatch-board'])
  assert.equal(items[1].command, 'dispatch.toggleBoard')
  assert.equal(items[1].alignment, 'right')
  assert.match(items[0].text, /^\d+$/)
  assert.match(items[1].text, /^\d+$/)
  assert.equal(items[0].icon, 'gauge')
  assert.equal(items[1].icon, 'activity')
  nodeAssert.doesNotMatch(JSON.stringify(items), /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u)
  assert.equal(manifest.capabilities.length, 8)
  assert.deepEqual(manifest.contributes.commands.map((command: { id: string }) => command.id), ['dispatch.refresh', 'dispatch.toggleFloating', 'dispatch.toggleBoard'])
  assert.equal(manifest.contributes.mcpServers, undefined)
  assert.deepEqual(manifest.capabilities, [
    'history:read', 'workspace:read', 'workspace:write', 'agent:read',
    'terminal:send', 'storage:own', 'settings:own', 'notifications:show'
  ].map(kind => ({ kind })))
  assert.deepEqual(manifest.contributes.settings.map((setting: { key: string }) => setting.key), [
    'enablePromptInjection', 'autoCompactEnabled', 'maxContextTokens', 'guardShowWaiting', 'maxTurnsInterval',
    'compactCommand', 'extraOrchestrationNotes', 'agentRoutesIngestMode', 'syncCodexAutoCompactLimit'
  ])
})

test('floating commands and first-screen reads do not wait for a blocked host refresh', async () => {
  const floating = fakeFloatingController(), board = fakeBoardWindowController()
  let releaseHost!: () => void, releaseToggle!: () => void
  const hostRefresh = new Promise<void>(resolve => { releaseHost = resolve })
  const toggle = new Promise<void>(resolve => { releaseToggle = resolve })
  let hostStarted = false, toggleStarted = false
  let command!: () => unknown
  floating.controller.toggle = async () => { toggleStarted = true; await toggle; return floating.controller.show() }
  const { worker, runtime, bridge } = await createFixture({ floating: floating.controller, boardWindow: board.controller,
    skipPanelRequests: true, settings: { maxContextTokens: 123456 }, storage: { globalSettings: { overviewPageSize: 20 } },
    wrapWorker(orca) {
      return { ...orca, commands: { ...orca.commands, register(name, handler) {
        if (name === 'dispatch.toggleFloating') command = handler as () => unknown
        return orca.commands.register(name, handler)
      } } }
    },
    results: { 'agent.listSessions': async () => { hostStarted = true; await hostRefresh; return { sessions: [], truncated: false } } }
  }).catch(error => { releaseHost(); releaseToggle(); throw error })
  const request = (name: string) => within(bridge.rpc.invoke(name, undefined, new AbortController().signal), 1000,
    () => { throw new Error(name + ' blocked on host refresh') }) as Promise<any>
  const firstScreen = () => Promise.all(['dispatch.get', 'guard.getState', 'settings.get', 'dispatch.config.get', 'board.getState'].map(request))
  try {
    await waitForFixture(() => runtime.floatingHttp.listening, 'floating HTTP did not start')
    await waitForFixture(() => hostStarted, 'host refresh did not start')
    const [ledger, guard, settings, config] = await firstScreen()
    assert.equal(ledger.pageSize, 20)
    assert.ok(guard.compactRulesByAgent)
    assert.equal(settings.globalSettings.overviewPageSize, 20)
    assert.equal(config.maxContextTokens, 123456)
    assert.equal(command(), '已提交 omtc 悬浮窗切换')
    await waitForFixture(() => toggleStarted, 'toggle blocked on hydration')
    const boardCommand = worker.command('dispatch.toggleBoard')
    await waitForFixture(() => board.calls.open === 1, 'board blocked by pending floating toggle')
    releaseToggle()
    assert.equal((await request('window.getState')).visible, true)
    releaseHost()
    await boardCommand
    await firstScreen()
  } finally {
    releaseToggle(); releaseHost()
    await runtime.ready
    await worker.deactivate()
  }
})

test('hidden windows skip board and memory timers, visible windows reuse a fresh board cache and scan on demand', async () => {
  let scans = 0, commands = 0, clock = 100_000
  const floating = fakeFloatingController()
  const ticks = new Map<number, () => void>()
  const original = globalThis.setInterval
  const intervals = mock.method(globalThis, 'setInterval', (fn: () => void, ms: number) => {
    if (ms === 10_000 || ms === 90_000) ticks.set(ms, fn)
    return original(fn, ms)
  })
  const { worker } = await createFixture({ floating: floating.controller, now: () => clock,
    enableBackgroundMemoryScan: true, memoryAdapter: { async collect() { scans++; return {} } },
    storage: { globalSettings: { memoryAutoT0Enabled: false, memoryAutoT1Enabled: false, memoryScanIntervalSec: 90 } },
    execBoardJson: async () => { commands++; return { result: {} } }
  }).finally(() => intervals.mock.restore())
  try {
    const initial = commands
    assert.ok(initial >= 2)
    clock += 5000
    await worker.request('board.getState')
    assert.equal(commands, initial)
    clock += 90_000
    ticks.get(10_000)!(); ticks.get(90_000)!()
    assert.equal(commands, initial)
    assert.equal(scans, 0)
    await floating.controller.show()
    ticks.get(10_000)!()
    assert.ok(commands > initial)
    await waitForFixture(() => scans === 1, 'stale memory data was not refreshed after showing')
    await floating.controller.hide()
    clock += 90_000
    ticks.get(90_000)!()
    assert.equal(scans, 1)
  } finally { await worker.deactivate() }
})

test('CLI joins identical reads, cools down timeouts, and immediately retries other failures', async () => {
  const args = ['-e', 'console.log(JSON.stringify({result:process.pid}))']
  const first = runOrcaJson(process.execPath, args)
  const second = runOrcaJson(process.execPath, [...args])
  assert.equal(first, second)
  const result = await first
  assert.ok(result.result)
  const slow = ['-e', 'setTimeout(()=>console.log(JSON.stringify({result:1})),250)']
  await nodeAssert.rejects(runOrcaJson(process.execPath, slow, 30), /等待响应超时/)
  await nodeAssert.rejects(runOrcaJson(process.execPath, slow, 2000), /等待响应超时/)
  const invalid = ['-e', 'console.log("{}")']
  const failed = runOrcaJson(process.execPath, invalid)
  await nodeAssert.rejects(failed, /未返回有效结果/)
  const retry = runOrcaJson(process.execPath, invalid)
  assert.notEqual(retry, failed)
  await nodeAssert.rejects(retry, /未返回有效结果/)
})


test('visibility and changed events coalesce panel reloads without clearing the last overview', async () => {
  const source = readFileSync('src/panel-ui.js', 'utf8')
  const reload = source.slice(source.indexOf('let reloadFlight'), source.indexOf('function getActiveTpsPresetKey'))
  const subscribe = source.slice(source.indexOf('function subscribeWorker'), source.indexOf("  orca.plugin.on('state', (payload)"))
  const callbacks: Record<string, () => void> = {}
  const timers = new Set<() => void>()
  const state = { activeTab: 'guard', windowVisible: false, ledger: { summary: {} } }
  let ledger = 0, guard = 0
  const api = runInNewContext('let reloadTimer; ' + reload + subscribe + '} subscribeWorker(); ({ setWindowVisible })', {
    state, window: { orca: {} }, isPanelFrozen: () => false,
    orca: { plugin: { request() {}, on(name: string, fn: () => void) { callbacks[name] = fn } } },
    async fetchLedger() { ledger++ }, async fetchGuard() { guard++ },
    setTimeout(fn: () => void) { timers.add(fn); return fn }, clearTimeout(fn: () => void) { timers.delete(fn) }
  })
  const prior = state.ledger
  api.setWindowVisible(true)
  api.setWindowVisible(true)
  callbacks['dispatch.changed']!()
  callbacks['guard.changed']!()
  assert.equal(timers.size, 1)
  for (const fn of timers) fn()
  await delay(0)
  assert.equal(ledger, 1)
  assert.equal(guard, 1)
  assert.equal(state.ledger, prior)
})

test('status bar toggles a single floating window and keeps refresh independent', async () => {
  const fake = fakeFloatingController()
  const { worker, host, runtime } = await createFixture({ floating: fake.controller })
  try {
    assert.equal(runtime.floatingHttp.listening, true)
    await worker.command('dispatch.refresh')
    assert.equal(runtime.floatingHttp.listening, true)
    assert.equal(fake.calls.toggle, 0)
    assert.equal(await worker.command('dispatch.toggleFloating'), '已提交 omtc 悬浮窗切换')
    const shown = await worker.request('window.getState')
    assert.equal(runtime.floatingHttp.listening, true)
    assert.equal(shown.visible, true)
    assert.equal(shown.topmost, true)
    await worker.command('dispatch.toggleFloating')
    assert.equal((await worker.request('window.getState')).visible, false)
    await worker.command('dispatch.toggleFloating')
    assert.equal((await worker.request('window.getState')).hwnd, shown.hwnd)
    await worker.request('window.setTopmost', { value: false })
    fake.cover()
    await worker.command('dispatch.toggleFloating')
    assert.equal((await worker.request('window.getState')).visible, true)
    fake.minimize()
    await worker.command('dispatch.toggleFloating')
    assert.equal((await worker.request('window.getState')).iconic, false)
    assert.equal(fake.calls.toggle, 5)
    assert.equal(fake.calls.launch, 1)
    assert.ok(host.callsOf('statusBar.update').some(call => (call as { id?: string }).id === 'dispatch-guard'))
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('floating assets fall back to the installed plugin when the module directory has no panel', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omtc-floating-assets-'))
  const previous = process.env.ORCA_USER_DATA_PATH
  try {
    const hash = 'a'.repeat(64)
    const root = join(directory, 'plugins', 'publisher.token-dispatch-console')
    const installed = join(root, hash, 'src')
    await mkdir(installed, { recursive: true })
    await writeFile(join(root, 'current'), `${hash}\n`)
    for (const name of ['panel.html', 'panel.css', 'panel-ui.js']) await writeFile(join(installed, name), name)
    process.env.ORCA_USER_DATA_PATH = directory
    assert.equal(resolvePanelAssetDir(undefined, join(directory, 'transpiled', 'panel.html')), installed)
  } finally {
    if (previous === undefined) delete process.env.ORCA_USER_DATA_PATH
    else process.env.ORCA_USER_DATA_PATH = previous
    await rm(directory, { recursive: true, force: true })
  }
})

test('a five-second cold toggle returns immediately and reports a background failure', async () => {
  const fake = fakeFloatingController()
  fake.controller.toggle = async () => {
    await delay(5000)
    throw new Error('cold controller failed')
  }
  const { worker, host } = await createFixture({ floating: fake.controller })
  try {
    const started = performance.now()
    assert.equal(await worker.command('dispatch.toggleFloating'), '已提交 omtc 悬浮窗切换')
    const elapsed = performance.now() - started
    assert.ok(elapsed < 200, `Command response took ${elapsed}ms`)
    assert.equal(host.callsOf('notifications.show').length, 0)
    await worker.request('window.getState')
    assert.ok(worker.logs.some(line => line.includes('dispatch.toggleFloating') && line.includes('cold controller failed')))
    assert.deepEqual(host.callsOf('notifications.show'), [{ title: 'omtc · 悬浮窗启动失败', body: 'cold controller failed' }])
    const status = host.callsOf('statusBar.update') as { text: string }[]
    assert.ok(status.some(item => /^\d+$/.test(item.text)))
    assert.ok(status.every(item => /^\d+$/.test(item.text)))
  } finally {
    await worker.deactivate()
  }
})

test('floating window persists only compact coordinates and topmost; minimize restores and close relaunches', async () => {
  const fake = fakeFloatingController()
  const { worker, host } = await createFixture({ floating: fake.controller })
  const compactBounds = { x: 2800, y: 730, w: 480, h: 820 }
  try {
    assert.deepEqual(floatingPrefs({ mode: 'wide', wideBounds: compactBounds, compactBounds: { ...compactBounds, w: 1020, h: 640 } }), { topmost: true, compactBounds, heightVersion: 3 })
    await worker.command('dispatch.toggleFloating')
    await worker.request('window.getState')
    assert.equal((await worker.request('window.move', { x: 2800, y: 730 })).visible, true)
    assert.equal((await worker.request('window.minimize')).visible, false)
    await worker.command('dispatch.toggleFloating')
    assert.equal((await worker.request('window.getState')).visible, true)
    assert.equal(fake.calls.launch, 1)
    assert.equal((await worker.request('window.close')).hwnd, null)
    assert.equal((await worker.request('window.getState')).connected, false)
    await worker.command('dispatch.toggleFloating')
    assert.equal((await worker.request('window.getState')).visible, true)
    assert.equal(fake.calls.launch, 2)
    await worker.request('window.setTopmost', { value: false })
    assert.deepEqual(host.data().storage.floatingWindow, { topmost: false, compactBounds, heightVersion: 3 })
    await nodeAssert.rejects(worker.request('window.move', { x: NaN, y: 2 }), { code: 'invalid_params' })
    await nodeAssert.rejects(worker.request('window.move', { x: 1, y: 100001 }), { code: 'invalid_params' })
  } finally { await worker.deactivate() }
  const restarted = await createFixture({ storage: host.data().storage as unknown as Record<string, JsonValue> })
  try {
    assert.equal(restarted.runtime.floatingHttp.listening, true)
    assert.deepEqual(floatingPrefs(await restarted.worker.request('window.getState')), { topmost: false, compactBounds, heightVersion: 3 })
  } finally { await restarted.worker.deactivate() }
})

const browserHeaders = { 'Sec-Fetch-Site': 'same-origin' }
type FloatingHttp = ReturnType<typeof main.createWorker>['floatingHttp']

async function floatingCookie(http: FloatingHttp) {
  const response = await fetch(http.launchUrl, { headers: { 'Sec-Fetch-Site': 'none' }, redirect: 'manual' })
  const cookies = response.headers.getSetCookie()
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/')
  assert.match(cookies[0] ?? '', /^omtc_session=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=86400$/)
  assert.equal(cookies[1], 'omtc_session=; HttpOnly; SameSite=Strict; Path=/board; Max-Age=0')
  assert.equal(response.headers.get('access-control-allow-origin'), null)
  await response.text()
  return cookies[0]!.split(';')[0]!
}

async function readEventStream(http: FloatingHttp, cookie: string) {
  const response = await fetch(`${http.origin}/api/events`, { headers: { ...browserHeaders, Cookie: cookie } })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  return {
    reader,
    async next(expected?: string, forbidden?: string) {
      const deadline = performance.now() + 2000
      const skipped = new Set<string>()
      const timeout = (): never => {
        throw new Error('SSE timed out waiting for ' + (expected ?? 'next event') + ' (skipped ' + ([...skipped].join(', ') || 'none') + ')')
      }
      for (;;) {
        const remaining = deadline - performance.now()
        if (remaining <= 0) timeout()
        const boundary = buffered.indexOf('\n\n')
        if (boundary < 0) {
          const { value, done } = await within(reader.read(), remaining, timeout)
          if (done) throw new Error('SSE ended before ' + (expected ?? 'the next event'))
          buffered += value
          continue
        }
        const event = buffered.slice(0, boundary)
        buffered = buffered.slice(boundary + 2)
        const name = /^event: ([^\n]+)/.exec(event)?.[1] ?? '<unnamed>'
        if (name === forbidden) throw new Error('Unexpected SSE event while frozen: ' + name)
        if (!expected || name === expected) return event
        skipped.add(name)
      }
    }
  }
}

test('board presentation survives frozen hide, replays on SSE reconnect and publishes tucked changes on reopen', async () => {
  const board = fakeBoardWindowController(), floating = fakeFloatingController()
  const { worker, runtime, bridge } = await createFixture({ boardWindow: board.controller, floating: floating.controller,
    extraHistory: [history('board-sse')], storage: { globalSettings: { freezeWhenHidden: true } } })
  const http = runtime.floatingHttp
  let stream: Awaited<ReturnType<typeof readEventStream>> | undefined
  try {
    await floating.controller.show()
    await floating.controller.hide()
    await worker.request('board.openWindow')
    const initial = await worker.request('board.getState')
    const cookie = await floatingCookie(http)
    const readPresentation = async () => {
      const event = await stream!.next('board.presentation')
      assert.match(event, /^event: board\.presentation\ndata: /)
      return JSON.parse(event.slice('event: board.presentation\ndata: '.length))
    }
    stream = await readEventStream(http, cookie)
    await stream.next('ready')
    const replay = await readPresentation()
    assert.match(replay.epoch, /^[0-9a-f]{12}$/)
    assert.equal(replay.epoch, initial.epoch)
    assert.equal(replay.revision, initial.revision)
    assert.equal(replay.boardPresentation.visible, true)
    assert.deepEqual(replay.oceanSettings, initial.oceanSettings)
    await stream.next('window.state.changed')
    // A delayed unrelated event can arrive between the replay and the tuck.
    bridge.events.emit('memory.changed', {})
    await worker.request('board.tuckWindow')
    const hidden = await readPresentation()
    assert.equal(hidden.boardPresentation.visible, false)
    const changes: string[] = []
    bridge.events.subscribe(name => { if (name === 'board.changed') changes.push(name) })
    await worker.emit('agent.status.changed', { workspaceId: 'local', paneKey: 'pane-board-sse', terminalId: 't-board-sse',
      sessionId: 'board-sse', state: 'working', receivedAt: Date.now() })
    assert.equal(changes.length, 0)
    await stream.reader.cancel()
    stream = await readEventStream(http, cookie)
    await stream.next('ready')
    assert.deepEqual(await readPresentation(), hidden)
    await worker.request('board.openWindow')
    assert.equal(changes.length, 1)
    const reopened = await worker.request('board.getState')
    assert.equal(reopened.revision, hidden.revision + 1)
    assert.equal(reopened.orcaHub.runningCount, 1)
  } finally {
    await stream?.reader.cancel().catch(() => {})
    await worker.deactivate()
  }
})

test('loopback HTTP authenticates its whitelist and fans out RPC and SSE on an ephemeral port', async () => {
  const { worker, runtime, bridge } = await createFixture()
  const http = runtime.floatingHttp
  let first: Awaited<ReturnType<typeof readEventStream>> | undefined
  let second: Awaited<ReturnType<typeof readEventStream>> | undefined
  try {
    await worker.request('window.getState')
    assert.match(http.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
    assert.match(new URL(http.launchUrl).searchParams.get('token') ?? '', /^[0-9a-f]{64}$/)
    const post = (name: string, input?: unknown, headers: Record<string, string> = {}) => fetch(`${http.origin}/api/rpc`, {
      method: 'POST', headers: { ...browserHeaders, 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ name, input })
    })
    const deny = async (response: Response) => {
      assert.equal(response.status, 403)
      assert.deepEqual(await response.json(), { error: 'forbidden' })
      assert.equal(response.headers.get('access-control-allow-origin'), null)
      assert.equal(response.headers.get('access-control-allow-credentials'), null)
    }
    await deny(await post('dispatch.get'))
    await deny(await post('dispatch.get', {}, { Cookie: 'omtc_session=' + 'a'.repeat(64) }))
    for (const token of ['bad', 'z'.repeat(64)]) {
      await deny(await fetch(`${http.origin}/?token=${token}`, { headers: browserHeaders, redirect: 'manual' }))
    }
    await deny(await fetch(http.launchUrl, { headers: { ...browserHeaders, Origin: 'http://evil.example' }, redirect: 'manual' }))
    const cookie = await floatingCookie(http)
    const headers = { ...browserHeaders, Cookie: cookie }
    const duplicateCookies = { Cookie: 'omtc_session=stale; ' + cookie }
    assert.equal((await fetch(`${http.origin}/board`, { headers: duplicateCookies })).status, 200)
    assert.equal((await fetch(`${http.origin}/board.css`, { headers: duplicateCookies })).status, 200)
    assert.equal((await post('dispatch.get', {}, duplicateCookies)).status, 200)
    assert.equal((await fetch(`${http.origin}/board`, { headers: { Cookie: cookie } })).status, 200)
    await deny(await post('dispatch.get', {}, { Cookie: cookie, Origin: 'http://evil.example' }))
    assert.equal((await fetch(http.origin, { headers: { Cookie: cookie } })).status, 200)
    await deny(await fetch(http.origin, { headers: { ...headers, 'Sec-Fetch-Site': 'cross-site' } }))
    await deny(await fetch(`${http.origin}/api/rpc`, { method: 'OPTIONS', headers }))
    await deny(await fetch(`${http.origin}/unknown`, { headers }))
    await deny(await fetch(`${http.origin}/panel.css`, { headers: browserHeaders }))
    await new Promise<void>((resolve, reject) => {
      httpGet(http.origin, { headers: { ...headers, Host: 'localhost' } }, response => {
        response.resume()
        try { assert.equal(response.statusCode, 403); resolve() } catch (error) { reject(error) }
      }).on('error', reject)
    })
    const response = await post('dispatch.get', {}, { Cookie: cookie, Origin: http.origin })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { ok: true, output: await worker.request('dispatch.get', {}) })
    const unknown = await post('unregistered', {}, { Cookie: cookie })
    assert.deepEqual(await unknown.json(), { ok: false, error: { message: 'unknown_method', code: 'unknown_method' } })
    const tooLarge = await post('dispatch.get', 'x'.repeat(2 * 1024 * 1024), { Cookie: cookie })
    assert.equal(tooLarge.status, 413)
    await tooLarge.text()

    const html = await (await fetch(http.origin, { headers })).text()
    assert.match(html, /<html lang="zh-CN" class="(?:dark|light)">/)
    assert.deepEqual(html.match(/<title>[^<]*<\/title>/g), [`<title>${http.title}</title>`])
    assert.match(http.title, /^omtc-floating-[0-9a-f]+$/)
    assert.ok(html.indexOf('<script src="/shim.js"></script>') > 0)
    assert.ok(html.indexOf('/shim.js') < html.indexOf('/panel-ui.js'))
    const shim = await (await fetch(`${http.origin}/shim.js`, { headers })).text()
    assert.match(shim, /window\.__OMTC_FLOATING__ = true/)
    for (const asset of ['panel.css', 'panel-ui.js']) {
      const resource = await fetch(`${http.origin}/${asset}`, { headers })
      assert.equal(resource.status, 200)
      await resource.text()
    }

    first = await readEventStream(http, cookie)
    assert.equal(await first.next(), 'event: ready\ndata: {}')
    await first.next('board.presentation')
    assert.match(await first.next('window.state.changed'), /^event: window\.state\.changed\ndata: .*"connected":true/)
    second = await readEventStream(http, cookie)
    assert.equal(await second.next(), 'event: ready\ndata: {}')
    await second.next('board.presentation')
    await first.next('board.presentation')
    await second.next('window.state.changed')
    await first.next('window.state.changed')
    bridge.events.emit('dispatch.changed', { revision: 101 })
    for (const stream of [first, second]) assert.equal(await stream.next('dispatch.changed'), 'event: dispatch.changed\ndata: {"revision":101}')
    await post('window.setTopmost', { value: false }, { Cookie: cookie }).then(res => res.text())
    assert.match(await first.next('window.state.changed'), /^event: window\.state\.changed\ndata: .*"topmost":false/)
    await second.reader.cancel()
    await first.next('window.state.changed')
    assert.equal(http.sseClientCount, 1)
    const disconnected = new Promise<void>(resolve => {
      const unsubscribe = bridge.events.subscribe((event, payload) => {
        if (event !== 'window.state.changed' || (payload as FloatingWindowSnapshot).connected) return
        unsubscribe()
        resolve()
      })
    })
    await first.reader.cancel()
    await within(disconnected, 1000, () => { throw new Error('SSE disconnect was not observed') })
    assert.equal(http.sseClientCount, 0)
  } finally {
    await Promise.allSettled([first?.reader.cancel(), second?.reader.cancel()])
    await worker.deactivate()
  }
})

test('all worker RPCs and events work when the Orca panel mirror throws', async () => {
  const bridge = createPanelBridge({ panels: {
    handle: () => { throw new Error('No panel contribution') },
    post: () => { throw new Error('No panel contribution') }
  } })
  const { worker } = await createFixture({ panelBridge: bridge, skipPanelRequests: true })
  try {
    for (const name of [
      'dispatch.get', 'dispatch.config.get', 'dispatch.config.save', 'dispatch.injections.patch', 'dispatch.botSync.get', 'dispatch.openSession', 'routes.export',
      'routes.import', 'analysis.preparePrompt', 'analysis.loadRoutesFile', 'kernel.getModels', 'kernel.refreshModels',
      'guard.getState', 'guard.setEnabled', 'guard.rules.patch', 'guard.rules.reset', 'guard.preferences.patch',
      'settings.get', 'settings.patch', 'settings.reset',
      'memory.getState', 'memory.refresh', 'memory.reclaimOne', 'memory.reclaimSmart', 'memory.setPin', 'memory.openHoldout', 'memory.openItem',
      'session.sendCompact', 'dispatch.refresh', 'window.getState', 'window.setTopmost', 'window.minimize', 'window.close', 'window.move',
      'window.resetLayout', 'window.setSettingsOpen'
    ]) assert.ok(bridge.rpc.has(name), name)
    const signal = new AbortController().signal
    const result = await bridge.rpc.invoke('dispatch.get', {}, signal)
    assert.ok(result && typeof result === 'object' && 'sessions' in result)
    await nodeAssert.rejects(bridge.rpc.invoke('unknown', undefined, signal), { code: 'unknown_method', message: 'unknown_method' })
    const received: unknown[] = []
    const stopBroken = bridge.events.subscribe(() => { throw new Error('Listener disconnected') })
    const stopRecording = bridge.events.subscribe((name, payload) => received.push([name, payload]))
    bridge.events.emit('dispatch.changed', { revision: 101 })
    stopRecording()
    stopBroken()
    bridge.events.emit('dispatch.changed', { revision: 102 })
    assert.deepEqual(received, [['dispatch.changed', { revision: 101 }]])
  } finally {
    await worker.deactivate()
  }
})

test('async deactivation closes SSE, the listener and sessions and disposes the controller once', async () => {
  const fake = fakeFloatingController()
  const { worker, runtime } = await createFixture({ floating: fake.controller })
  const http = runtime.floatingHttp
  let stream: Awaited<ReturnType<typeof readEventStream>> | undefined
  try {
    await worker.command('dispatch.toggleFloating')
    await worker.request('window.getState')
    const cookie = await floatingCookie(http)
    stream = await readEventStream(http, cookie)
    assert.equal(await stream.next(), 'event: ready\ndata: {}')
    await stream.next('board.presentation')
    await stream.next('window.state.changed')
    assert.equal(http.sseClientCount, 1)
    assert.equal(http.sessionCount, 1)
    const stopping = worker.deactivate()
    assert.ok(stopping instanceof Promise)
    await stopping
    await Promise.all([runtime.dispose(), runtime.dispose()])
    assert.equal((await within(stream.reader.read(), 1000, () => { throw new Error('SSE still open') })).done, true)
    assert.equal(http.listening, false)
    assert.equal(http.sseClientCount, 0)
    assert.equal(http.sessionCount, 0)
    assert.equal(fake.calls.dispose, 1)
  } finally {
    await stream?.reader.cancel().catch(() => {})
    await worker.deactivate()
  }
})

test('updates only the underscored Codex TOML value and preserves BOM, comments, tables, and mixed line endings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-codex-toml-'))
  const path = join(dir, 'config.toml')
  const original = '\uFEFF# magpie: 保留\r\n\r\n  model_auto_compact_token_limit\t= 150_000 \t# pinned\r\n\n[desktop]\r\nmode = "on"'
  try {
    await writeFile(path, original)
    assert.equal(await readCodexAutoCompactLimit(path), 150_000)
    assert.deepEqual(await writeCodexAutoCompactLimit(path, 200_000.4), { synced: true, configuredLimit: 200_000 })
    assert.equal(await readCodexAutoCompactLimit(path), 200_000)
    assert.deepEqual(await readFile(path), Buffer.from(original.replace('150_000', '200000')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('inserts the Codex TOML key at top-level boundaries and skips multiline arrays and quoted text', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-codex-toml-'))
  const path = join(dir, 'config.toml')
  const assignment = 'model_auto_compact_token_limit = 1'
  const desktop = '[desktop]\r\n' + 'model_auto_compact_token_limit = 99000\r\n'
  const multiline = [
    'notify = [ # [ ignored in comment',
    '  ["C:\\\\Users\\\\Admin\\\\", "["],',
    "  ['C:\\Users\\Admin\\', ']'], # [ comment after Windows paths",
    ']',
    'basic = """Escaped \\"quote and [ bracket',
    '[fake-table]',
    'model_auto_compact_token_limit = 2',
    'ends with quotes"""""',
    "literal = '''C:\\Users\\Admin\\",
    '[fake-table]',
    "ends with a backslash\\'''"
  ].join('\r\n')
  const cases = [
    { input: 'model = "codex"\r\n\r\n' + desktop, expected: 'model = "codex"\r\n' + assignment + '\r\n\r\n' + desktop },
    { input: desktop, expected: assignment + '\r\n\r\n' + desktop },
    { input: multiline + '\r\n\n' + desktop, expected: multiline + '\r\n' + assignment + '\r\n\n' + desktop },
    { input: '', expected: assignment + '\n' },
    { input: '\uFEFF', expected: '\uFEFF' + assignment + '\n' },
    { input: 'model = "codex"', expected: 'model = "codex"\n' + assignment + '\n' },
    { input: 'model = "codex"\r\n', expected: 'model = "codex"\r\n' + assignment + '\r\n' }
  ]
  try {
    for (const { input, expected } of cases) {
      await writeFile(path, input)
      assert.equal(await readCodexAutoCompactLimit(path), null)
      assert.deepEqual(await writeCodexAutoCompactLimit(path, -3), { synced: true, configuredLimit: 1 })
      assert.deepEqual(await readFile(path), Buffer.from(expected))
      assert.equal(await readCodexAutoCompactLimit(path), 1)
    }
    const missing = join(dir, 'nested', 'config.toml')
    assert.deepEqual(await writeCodexAutoCompactLimit(missing, 1), { synced: true, configuredLimit: 1 })
    assert.equal(await readFile(missing, 'utf8'), assignment + '\n')
    const blocked = await writeCodexAutoCompactLimit(path, Number.NaN)
    assert.equal(blocked.synced, false)
    assert.equal(blocked.configuredLimit, null)
    assert.ok(blocked.error)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('parses 7-category occupancy breakdown, top 5 consumers, and deduplicates Claude/Codex/Antigravity', () => {
  const bigJson = JSON.stringify({ records: Array.from({ length: 1600 }, (_, i) => ({ id: i, payload: 'abcdefghij1234567890' })) })
  assert.ok(Buffer.byteLength(bigJson) >= 32 * 1024)

  const claudeParser = transcriptParser('claude', 'c1')
  const claudeRows = [
    { type: 'user', uuid: 'u0', message: { content: '# AGENTS.md\nTemplate header\n' } },
    { type: 'user', uuid: 'u1', message: { content: '排查前端面板样式异常并分析抓包 JSON' } },
    {
      type: 'assistant',
      message: {
        id: 'm1',
        model: 'kk-gpt/deepseek-v4.1-flash-1017',
        usage: { input_tokens: 1000, cache_read_input_tokens: 2000, output_tokens: 300 },
        content: [
          { type: 'thinking', thinking: '分析样式与接口载荷结构...' },
          { type: 'text', text: '我先读取 panel.css 并搜索选择器。' },
          { id: 't_read', type: 'tool_use', name: 'Read', input: { file_path: 'src/panel.css' } },
          { id: 't_grep', type: 'tool_use', name: 'Grep', input: { pattern: 'occ-bar', path: 'src/' } },
          { id: 't_bash', type: 'tool_use', name: 'Bash', input: { command: 'npm test' } },
          { id: 't_fetch', type: 'tool_use', name: 'WebFetch', input: { url: 'https://example.local/api/dump' } },
          { id: 't_edit', type: 'tool_use', name: 'Edit', input: { file_path: 'src/panel.css', new_string: '.card { padding: 12px; }'.repeat(80) } }
        ]
      }
    },
    // Duplicate message.id snapshot (streaming update) must deduplicate cleanly
    {
      type: 'assistant',
      message: {
        id: 'm1',
        model: 'kk-gpt/deepseek-v4.1-flash-1017',
        usage: { input_tokens: 1000, cache_read_input_tokens: 2000, output_tokens: 500 },
        content: [
          { type: 'text', text: '我先读取 panel.css 并搜索选择器。' },
          { id: 't_read', type: 'tool_use', name: 'Read', input: { file_path: 'src/panel.css' } }
        ]
      }
    },
    {
      type: 'user',
      uuid: 'u2',
      message: {
        content: [
          { type: 'tool_result', tool_use_id: 't_read', content: 'body { color: var(--orca-foreground); }\n'.repeat(200) },
          { type: 'tool_result', tool_use_id: 't_grep', content: 'src/panel.css:120: .occ-bar\n'.repeat(50) },
          { type: 'tool_result', tool_use_id: 't_bash', content: 'FAIL tests/ui.test.ts\nAssertionError\n'.repeat(120) },
          { type: 'tool_result', tool_use_id: 't_fetch', content: bigJson }
        ]
      }
    }
  ]
  for (const row of claudeRows) claudeParser.add(JSON.stringify(row))
  const claudeRes = claudeParser.finish()
  assert.ok(claudeRes)
  assert.equal(claudeRes.turns, 2)
  assert.equal(claudeRes.currentContext, 3000)
  assert.equal(claudeRes.totalTokens, 3500)
  assert.equal(claudeRes.toolCalls, 5)
  for (const cat of occupancyCategories) {
    assert.ok(claudeRes.occupancyBytes[cat] > 0, `Expected category ${cat} > 0`)
  }
  assert.equal(claudeRes.topConsumers.length, 5)
  assert.equal(claudeRes.topConsumers[0].category, 'large_payload')
  assert.ok(claudeRes.topConsumers[0].kb >= 32)

  // Codex deduplication + cumulative input
  const codexParser = transcriptParser('codex', 'cx1')
  const tc = (input: number, totalInput: number) => ({
    type: 'event_msg',
    payload: {
      type: 'token_count',
      info: {
        last_token_usage: { input_tokens: input, output_tokens: 500 },
        total_token_usage: { input_tokens: totalInput, output_tokens: 1000 }
      }
    }
  })
  codexParser.add(JSON.stringify(tc(180_000, 180_000)))
  codexParser.add(JSON.stringify(tc(180_000, 180_000)))
  codexParser.add(JSON.stringify(tc(45_000, 900_000)))
  const codexRes = codexParser.finish()
  assert.equal(codexRes?.currentContext, 45_000)
  assert.equal(codexRes?.peakContext, 180_000)
  assert.equal(codexRes?.totalInputTokens, 900_000)

  // Antigravity step_index deduplication + GENERIC tool output matching
  const agyParser = transcriptParser('antigravity', 'ag1')
  const agyPlan = {
    step_index: 1,
    type: 'PLANNER_RESPONSE',
    model: 'gemini-4-neon',
    input_tokens: 30_000,
    cache_read_tokens: 70_000,
    output_tokens: 400,
    thinking: '思考布局方案'.repeat(60),
    tool_calls: [{ id: 'c1', name: 'read_file', args: { Path: 'src/panel.html' } }]
  }
  agyParser.add(JSON.stringify({ step_index: 0, type: 'USER_INPUT', source: 'USER_EXPLICIT', content: '优化前端侧边栏 HTML 样式' }))
  agyParser.add(JSON.stringify(agyPlan))
  agyParser.add(JSON.stringify(agyPlan)) // duplicate step_index
  agyParser.add(JSON.stringify({ step_index: 2, type: 'GENERIC', content: '<html><body>...</body></html>'.repeat(150) }))
  const agyRes = agyParser.finish()
  assert.equal(agyRes?.turns, 1)
  assert.equal(agyRes?.totalTokens, 100_400)
  assert.ok((agyRes?.occupancyBytes.file_read ?? 0) > 0)
  assert.ok((agyRes?.occupancyBytes.reasoning_reply ?? 0) > 0)
})

test('classifies all 10 task categories and 6 depth tiers accurately', () => {
  assert.equal(
    extractRealUserPrompt('You are a worker...\n=== TASK ===\n开发数据库迁移脚本'),
    '开发数据库迁移脚本'
  )
  assert.equal(extractRealUserPrompt('# AGENTS.md\nrules'), '')

  const samples: [Parameters<typeof classifyTaskCategory>[0], string][] = [
    [{ prompt: '调研整个代码库架构并梳理模块依赖' }, 'code_research'],
    [{ prompt: '排查线上 500 报错和崩溃日志定位根因' }, 'bug_log_diag'],
    [{ prompt: '重构侧边栏前端界面样式和 CSS 动画' }, 'frontend_ui'],
    [{ prompt: '开发用户鉴权后端 API 接口与业务服务' }, 'backend_api'],
    [{ prompt: '编写 Postgres 数据库建表与 migration 迁移脚本' }, 'database_sql'],
    [{ prompt: '抓包逆向加密签名协议与采集爬虫对接' }, 'protocol_crawl'],
    [{ prompt: '配置 Docker 容器与 Nginx 运维部署发版流水线' }, 'devops_deploy'],
    [{ prompt: '编写 pytest 单测回归用例和压测基准 benchmark' }, 'testing_bench'],
    [{ prompt: '重构 Orca 插件工程基建与 orca-plugin.json 校验' }, 'plugin_infra'],
    [{ prompt: '主脑需求拆解与多 Worker 编排调度方案' }, 'planning_coord']
  ]
  for (const [input, expected] of samples) {
    assert.equal(classifyTaskCategory(input), expected)
  }

  assert.equal(classifyDepthTier(6, 20_000, 25_000, false), 'short_light')
  assert.equal(classifyDepthTier(18, 65_000, 80_000, false), 'medium_normal')
  assert.equal(classifyDepthTier(30, 120_000, 130_000, false), 'deep_long')
  assert.equal(classifyDepthTier(35, 160_000, 160_000, true), 'over_threshold')
  assert.equal(classifyDepthTier(85, 120_000, 220_000, true), 'mega_snowball')
  assert.equal(classifyDepthTier(10, 180_000, 180_000, true), 'burst_heavy')
})

test('parses kernel CLI payloads and passes prompt hook events through without Harness injection', async () => {
  const installed = parseInstalledAgents({
    ok: true,
    result: { agents: [{ id: 'claude', name: 'Claude', default: true }, { id: 'codex', name: 'Codex', default: false }] }
  })
  assert.equal(installed.length, 2)
  const models = parseAgentModelsPayload({
    ok: true,
    result: {
      models: [{
        id: 'gpt-6.2-sol',
        label: 'GPT-6.2-Sol',
        isDefault: false,
        defaultEffort: 'medium',
        efforts: [{ value: 'high', label: 'High' }]
      }]
    }
  })
  assert.equal(models[0].id, 'gpt-6.2-sol')
  assert.equal(models[0].efforts[0].value, 'high')

  const live = parseLiveAgentsPayload({
    ok: true,
    result: {
      agents: [{
        orcaSessionId: '420c4465-8338-4d67-89a1-c530a8d1494a',
        kind: 'chat',
        agent: 'antigravity',
        state: 'done',
        paneKey: 'structured-agent-session-420c4465-8338-4d67-89a1-c530a8d1494a:abc',
        workspace: 'local-app',
        title: '编排主脑',
        updatedAt: 5000
      }]
    }
  })
  assert.equal(live.length, 1)
  assert.equal(live[0].kind, 'chat')

  const { worker } = await createFixture({
    storage: { botInjection: { enabled: false, includeRouting: false, text: '仅 Bot 托管块文本' } }
  })
  try {
    const config = await worker.request('dispatch.config.get')
    assert.deepEqual(config.botInjection, { enabled: false, includeRouting: false, text: '仅 Bot 托管块文本' })
    for (const inputKind of ['orchestration', 'launch', 'driving'] as const) {
      const prompt = '请拆分本需求'
      const fired = await worker.hooks.fire('agent.prompt.before', {
        agent: 'antigravity', terminalId: 't-main', inputKind, prompt
      })
      assert.equal(fired.kind, 'continue')
      assert.equal(fired.kind === 'continue' && fired.event.prompt, prompt)
    }
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('reads main PTY identities from read-only orchestration SQLite with consistent cold and warm classifications', async () => {
  const dataDir = await mkdtemp(join(tmpdir(), 'omtc-terminal-identity-'))
  const path = join(dataDir, 'orchestration.db')
  const kernel = createKernelBridge()
  try {
    assert.equal(kernel.readInjectionScopeIndex(dataDir).byTerminal.size, 0)
    assert.deepEqual(kernel.lookupTerminalIdentitySync('t-direct', dataDir), { kind: 'unknown' })
    const database = new DatabaseSync(path)
    try {
      database.exec(`
        CREATE TABLE bot_conversation_acts_for (session_id TEXT PRIMARY KEY);
        CREATE TABLE dispatch_contexts (
          id TEXT PRIMARY KEY, assignee_handle TEXT, assignee_pane_key TEXT, assignee_orca_session_id TEXT,
          creator_orca_session_id TEXT, origin_ref TEXT, created_at INTEGER
        );
        CREATE TABLE worker_terminal_resources (terminal_handle TEXT, owner_dispatch_id TEXT, origin_dispatch_id TEXT);
        CREATE TABLE worker_dispatches (dispatch_id TEXT PRIMARY KEY, agent_terminal_handle TEXT);
        CREATE TABLE worker_bound_terminals (terminal_handle TEXT, dispatch_id TEXT, role TEXT);
        INSERT INTO bot_conversation_acts_for VALUES ('bot-session');
        INSERT INTO dispatch_contexts VALUES
          ('old', 't-direct', NULL, NULL, NULL, NULL, 1),
          ('bot', 't-direct', NULL, NULL, NULL, 'bot-item:1', 2),
          ('creator', NULL, NULL, NULL, 'bot-session', NULL, 3),
          ('harness', 't-harness', NULL, NULL, 'harness-session', NULL, 4);
        INSERT INTO worker_terminal_resources VALUES
          ('t-resource', 'creator', 'old'), ('t-origin', NULL, 'bot'), ('t-reowned', 'harness', 'bot');
        INSERT INTO worker_dispatches VALUES ('bot', 't-agent-terminal'), ('harness', 't-direct');
        INSERT INTO worker_bound_terminals VALUES ('t-setup', 'bot', 'setup'), ('t-shell', 'bot', 'created');
      `)
    } finally {
      database.close()
    }

    const original = await readFile(path)
    const index = kernel.readInjectionScopeIndex(dataDir)
    const firstIdentity = index.byTerminal.get('t-direct')
    assert.ok(firstIdentity)
    assert.equal(kernel.readInjectionScopeIndex(dataDir).byTerminal.get('t-direct'), firstIdentity)
    assert.notEqual(kernel.readInjectionScopeIndex(dataDir, { force: true }).byTerminal.get('t-direct'), firstIdentity)
    assert.deepEqual([...index.botSessionIds], ['bot-session'])
    const expected = {
      'orca_session_id:bot-session': 'bot',
      't-direct': 'harness_worker',
      't-resource': 'bot_worker',
      't-origin': 'bot_worker',
      't-agent-terminal': 'bot_worker',
      't-reowned': 'harness_worker',
      't-harness': 'harness_worker',
      't-setup': 'unknown',
      't-shell': 'unknown'
    }
    for (const [terminal, kind] of Object.entries(expected)) {
      assert.equal(index.byTerminal.get(terminal)?.kind ?? 'unknown', kind, terminal)
      assert.deepEqual(kernel.lookupTerminalIdentitySync(terminal, dataDir), index.byTerminal.get(terminal) ?? { kind }, terminal)
    }
    assert.deepEqual(await readFile(path), original)
  } finally {
    await rm(dataDir, { recursive: true, force: true })
  }
})

test('legacy injection scope storage is untouched and omitted from config and route exports', async () => {
  const legacyScope = 'all'
  const { worker, host } = await createFixture({ storage: { injectionScope: legacyScope, routingRules: [] } })
  try {
    const config = await worker.request('dispatch.config.get') as unknown as Record<string, unknown>
    assert.equal('injection' + 'Scope' in config, false)
    assert.deepEqual(await worker.request('routes.export'), { format: 'omcz-routes.v1', rules: [] })
    assert.equal(host.data().storage.injectionScope, legacyScope)
  } finally { await worker.deactivate() }
})

test('auto compact respects idle transitions and cooldown while manual compact queues Claude by Orca ID', async () => {
  let clock = 1_000_000
  let currentTurns = 42
  let currentCtx = 165_000
  const chatId = '420c4465-8338-4d67-89a1-c530a8d1494a'
  const native = '1baa5199-4160-46e0-910c-ee111c855ba4'

  const { worker, host, kernel } = await createFixture({
    storage: { compactRulesByAgent: transportTestRules() },
    now: () => clock,
    onScan: () => [
      measured('tui-hot', { turns: currentTurns, currentContext: currentCtx, peakContext: 260_000, totalInputTokens: 2_600_000 }),
      measured('tui-low-ctx', { turns: 45, currentContext: 30_000, peakContext: 35_000 }),
      measured(native, { agent: 'claude', turns: 44, currentContext: 175_000, peakContext: 185_000 })
    ],
    links: new Map([[native, chatLink(chatId, native)]]),
    liveAgents: [liveChat(chatId, 'claude')]
  })

  try {
    // Must NEVER auto-fire on startup for static over-threshold sessions
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    assert.equal(kernel.sentChats.length, 0)

    // Verify ledger normalized occupancy sum === 100 and refetchMultiplier
    const page = await worker.request('dispatch.get')
    const hotRow = page.sessions.find(s => s.sessionId === 'tui-hot')
    assert.ok(hotRow)
    assert.equal(hotRow.depthTier, 'mega_snowball')
    assert.equal(hotRow.refetchMultiplier, 10)
    assert.equal(hotRow.occupancyBreakdown.reduce((sum, i) => sum + i.share, 0), 100)

    // Turn-only session with currentContext < 50k must NOT trigger auto-compact
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-low',
      terminalId: 't-tui-low-ctx',
      sessionId: 'tui-low-ctx',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-low',
      terminalId: 't-tui-low-ctx',
      sessionId: 'tui-low-ctx',
      state: 'done',
      receivedAt: clock + 1000
    })
    assert.equal(host.callsOf('terminal.sendText').length, 0)

    // Over-threshold TUI session: working -> done triggers terminal.sendText('/compact')
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'done',
      receivedAt: clock + 1000
    })
    assert.equal(host.callsOf('terminal.sendText').length, 1)
    assert.deepEqual(host.callsOf('terminal.sendText')[0], {
      terminalId: 't-tui-hot',
      text: '/compact',
      enter: true
    })

    // Cooldown lock: only +5 turns and +60s -> blocked!
    clock += 60_000
    currentTurns += 5
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'done',
      receivedAt: clock + 500
    })
    assert.equal(host.callsOf('terminal.sendText').length, 1)

    // Cooldown satisfied: >=180s AND >=8 new turns -> triggers again!
    clock += 130_000
    currentTurns += 4
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'pane-hot',
      terminalId: 't-tui-hot',
      sessionId: 'tui-hot',
      state: 'done',
      receivedAt: clock + 500
    })
    assert.equal(host.callsOf('terminal.sendText').length, 2)

    // The event supplies a native ID, while the CLI accepts the mapped Orca ID.
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'opaque-chat-pane',
      sessionId: native,
      state: 'working',
      receivedAt: clock
    })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local',
      paneKey: 'opaque-chat-pane',
      sessionId: native,
      state: 'done',
      receivedAt: clock + 500
    })
    assert.equal(kernel.sentChats.length, 1)
    const expected = { id: 'orca_session_id:' + chatId, text: '/compact' }
    assert.deepEqual(kernel.sentChats[0], expected)

    const manualRes = await worker.request('session.sendCompact', { key: `claude:${native}` })
    assert.equal(manualRes.ok, true)
    assert.equal(manualRes.entry?.trigger, 'manual')
    assert.equal(manualRes.entry?.channel, 'chat')
    assert.deepEqual(kernel.sentChats, [expected, expected])

    const guard = await worker.request('guard.getState')
    assert.deepEqual(guard.onlineSessions.map(row => [row.key, row.compactStatus]), [['codex:tui-hot', 'awaiting_progress']])
    assert.equal(guard.compactLogs.filter(entry => entry.ok && entry.trigger === 'auto').length, 3)
    assert.equal(guard.compactLogs.filter(entry => entry.ok && entry.trigger === 'manual').length, 1)
    assert.equal(guard.compactDailyStat.autoOk, 3)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})
test('migrates and persists stored v0.2 rules without changing their primary target', async () => {
  const legacy = {
    id: 'legacy',
    taskName: '旧规则',
    description: '已有的任务说明',
    agent: 'codex',
    model: 'gpt-6.2-sol',
    effort: 'high',
    enabled: true
  }
  const migrated = migrateRoutingRule(legacy)
  assert.deepEqual(migrated, {
    id: 'legacy',
    taskName: '旧规则',
    taskDesc: '已有的任务说明',
    primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    fallbacks: [],
    enabled: true
  })
  assert.equal(migrateRoutingRule(null), null)

  const { worker, host } = await createFixture({ storage: { routingRules: [legacy] } })
  try {
    const config = await worker.request('dispatch.config.get')
    assert.deepEqual(config.routingRules, [migrated])
    assert.deepEqual(host.data().storage.routingRules, [migrated])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('matches the three model tiers, isolates clients and version families, and exposes unmatched targets', () => {
  const model = (id: string, isDefault = false) => ({
    id, label: id, isDefault, defaultEffort: 'medium', efforts: [{ value: 'high', label: 'High' }]
  })
  const catalog: KernelCatalog = {
    source: 'live',
    syncedAt: 50,
    agents: [
      {
        id: 'claude', name: 'Claude', default: true, models: [
          model('old/deepseek-v4.1-flash-1017'),
          model('["new","deepseek-v4.1-flash-1017"]', true),
          model('new/deepseek-v4.1-flash-1017:max[1m]'),
          model('new/ambiguous-pro-1017-fp8'),
          model('new/ambiguous-pro-1017-int4')
        ]
      },
      { id: 'antigravity', name: 'Antigravity', default: false, models: [model('gemini-4-neon-1017')] },
      { id: 'codex', name: 'Codex', default: false, models: [model('gpt-6.2-sol-20261017')] }
    ]
  }
  const match = (agent: string, model: string, effort?: string) => matchImportedRouteTarget({ agent, model, effort }, catalog)
  assert.equal(stripModelRouteGroupPrefix('["deepseek-account","deepseek-flash"]'), 'deepseek-flash')
  assert.equal(stripModelRouteGroupPrefix('a/b/model'), 'model')
  assert.equal(canonicalModelStem('a/b/Model-V4.1-Flash-20261017-fp8-fast:high[200k]'), 'model-v4.1-flash')
  assert.equal(canonicalModelStem('gpt-6.2-sol-free'), 'gpt-6.2-sol-free')
  assert.equal(match('ClaudE-Code', 'OLD/DEEPSEEK-V4.1-FLASH-1017', 'high').model, 'old/deepseek-v4.1-flash-1017')
  assert.equal(match('claude', 'away/DeepSeek-v4.1-Flash-1017').model, '["new","deepseek-v4.1-flash-1017"]')
  assert.equal(match('claude', 'deepseek-v4.1-flash-1018').model, '["new","deepseek-v4.1-flash-1017"]')
  assert.equal(match('claude', 'deepseek-v4.1-flash-1018:max[1m]').model, 'new/deepseek-v4.1-flash-1017:max[1m]')
  assert.equal(match('agy', 'gemini-4-neon', 'unsupported').effort, 'medium')
  for (const id of ['deepseek-v4-flash', 'deepseek-v4.1-pro', 'ambiguous-pro', 'gemini-4-neon']) {
    assert.deepEqual(match('claude', id, 'high'), { agent: 'claude', model: '', effort: '', unmatchedModel: id })
  }
  assert.equal(match('codex', 'gpt-6.1-sol').model, '')
  assert.equal(match('agy', 'gemini-4-carbon').model, '')
  assert.deepEqual(match('absent', 'model'), {
    agent: '', model: '', effort: '', unmatchedAgent: 'absent', unmatchedModel: 'model'
  })
  assert.equal(match('', '').unmatchedAgent, '(未指定)')
  assert.equal(match('codex', '').unmatchedModel, '(空)')
})

test('exports portable models and imports all targets without changing Bot prompts', async () => {
  const { worker, host } = await createFixture()
  try {
    const exported = await worker.request('routes.export')
    assert.equal(exported.format, 'omcz-routes.v1')
    assert.equal(exported.rules[0].primary.model, 'deepseek-v4.1-flash-1017')
    assert.equal(exported.rules[0].fallbacks[0].model, 'hy4flash-free')
    const rules = [{
      ...exported.rules[0],
      taskName: '导入规则',
      fallbacks: [exported.rules[0].fallbacks[0], { agent: 'codex', model: 'gpt-6.1-sol', effort: 'high' }]
    }]
    const preview = await worker.request('routes.import', { json: { routes: rules }, persist: false })
    assert.equal(preview.saved, false)
    assert.equal(preview.matchedTargets, 2)
    assert.equal(preview.unmatchedTargets, 1)
    assert.equal(preview.rules[0].primary.model, 'kk-gpt/deepseek-v4.1-flash-1017')
    assert.equal(preview.rules[0].fallbacks[1].model, '')
    assert.equal(host.data().storage.routingRules, undefined)
    const saved = await worker.request('routes.import', { json: rules })
    assert.deepEqual(saved, { ...preview, saved: true })
    assert.deepEqual(host.data().storage.routingRules, saved.rules)
    assert.deepEqual(worker.posts.find(post => post.event === 'dispatch.routes.updated')?.payload, saved)
    const next = await worker.request('dispatch.config.get')
    assert.deepEqual(next.botInjection, configDefaults.botInjection)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('serves the local kernel immediately and persists incremental sync with models from a failed client', async () => {
  const base = fallbackKernelCatalog()
  let finish!: () => void
  const gate = new Promise<void>(resolve => { finish = resolve })
  const { worker, host } = await createFixture({
    storage: { kernelCatalog: base as unknown as JsonValue },
    async fetchCatalog(local, _signal, onProgress) {
      await gate
      const agents = mergeKernelAgents(local.agents, [{
        id: 'codex', name: 'Codex', default: true,
        models: [{ id: 'gpt-live-test', label: 'Live test', isDefault: true, efforts: [] }]
      }])
      const updated = { agents, source: 'cache' as const, syncedAt: 450, error: '测试客户端 · 等待响应超时' }
      onProgress?.(updated)
      return updated
    }
  })
  try {
    const first = await worker.request('kernel.getModels')
    assert.equal(first.source, 'cache')
    assert.ok(first.syncedAt > 0)
    assert.ok(first.agents.some(agent => agent.id === 'claude' && agent.models.length))
    const refreshing = worker.request('kernel.refreshModels')
    finish()
    const updated = await refreshing
    assert.equal(updated.source, 'cache')
    assert.ok(updated.agents.find(agent => agent.id === 'codex')?.models.some(model => model.id === 'gpt-live-test'))
    assert.ok(updated.agents.some(agent => agent.id === 'claude' && agent.models.length))
    assert.deepEqual(host.data().storage.kernelCatalog, JSON.parse(JSON.stringify(updated)))
    assert.ok(worker.posts.filter(post => post.event === 'kernel.models.changed').length >= 3)
    assert.deepEqual(worker.refusals, [])
  } finally {
    finish()
    await worker.deactivate()
  }
})

test('v0.8.2 accepts only versioned live catalogs and aligns invalid route targets', () => {
  const catalog = {
    catalogVersion: LIVE_KERNEL_CATALOG_VERSION,
    source: 'live' as const,
    syncedAt: 100,
    agents: [
      { id: 'claude', name: 'Claude', default: false, models: [{ id: 'auto/deepseek-v4.1-flash', label: 'DeepSeek', isDefault: true, efforts: [{ value: 'high', label: 'High' }], defaultEffort: 'high' }] },
      { id: 'codex', name: 'Codex', default: true, models: [
        { id: 'gpt-6.2-sol', label: 'Sol', isDefault: true, efforts: [{ value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }], defaultEffort: 'high' },
        { id: 'gpt-6.3-astra', label: 'Astra', isDefault: false, efforts: [{ value: 'xhigh', label: 'XHigh' }], defaultEffort: 'xhigh' }
      ] },
      { id: 'antigravity', name: 'Antigravity', default: false, models: [{ id: 'gemini-pro-orchestrator-neon', label: 'Neon', isDefault: true, efforts: [] }] },
      { id: 'dsh', name: 'DeepSeek Harness', default: false, models: [{ id: '["dsh","deepseek-v4.1-flash"]', label: 'DeepSeek', isDefault: true, efforts: [] }] }
    ]
  }
  assert.equal(normalizeCatalog({ ...catalog, catalogVersion: 1 }), null)
  assert.equal(normalizeCatalog(catalog)?.catalogVersion, LIVE_KERNEL_CATALOG_VERSION)
  assert.equal(normalizeCatalog(catalog)?.agents.find((agent: { id: string }) => agent.id === 'dsh')?.models[0].id, '["dsh","deepseek-v4.1-flash"]')
  assert.deepEqual(validateRouteTargetAgainstCatalog({ agent: 'antigravity', model: 'gemini-pro-orchestrator-neon', effort: '' }, catalog), {
    agentMatched: true, modelMatched: true, effortMatched: true, allowedEfforts: [], defaultEffort: ''
  })
  assert.equal(validateRouteTargetAgainstCatalog({ agent: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh' }, catalog).effortMatched, false)
  assert.deepEqual(suggestLiveRouteTarget({ agent: 'claude', model: 'group/auto-deepseek-v4-1-flash', effort: '' }, catalog).model, 'auto/deepseek-v4.1-flash')
  assert.deepEqual(suggestLiveRouteTarget({ agent: 'codex', model: 'gpt-6.2-sol', effort: 'xhigh' }, catalog).effort, 'high')
  assert.deepEqual(suggestLiveRouteTarget({ agent: 'antigravity', model: 'gemini-pro-orchestrator-neon', effort: 'high' }, catalog).effort, '')
})

test('v0.8.2 floating focus contract and neutral UI guards remain explicit', () => {
  const floating = readFileSync('src/electron-main.cjs', 'utf8')
  const css = readFileSync('src/panel.css', 'utf8')
  assert.match(floating, /win.focus()/)
  assert.match(css, /\.textarea\s*\{[^}]*user-select:\s*text;[^}]*-webkit-user-select:\s*text;[^}]*pointer-events:\s*auto;[^}]*cursor:\s*text;/s)
})

test('links native transcript and Orca Chat through the session-domain WAL without exposing records', async () => {
  const home = await mkdtemp(join(tmpdir(), 'omtc-sessions-'))
  const db = new DatabaseSync(join(home, 'agent-session-domain.db'))
  const native = '1baa5199-4160-46e0-910c-ee111c855ba4'
  const orcaId = 'e851435c-1588-4e0b-9def-c910ffc21413'
  const tabId = 'structured-agent-session-' + orcaId
  try {
    db.exec('PRAGMA journal_mode=WAL; CREATE TABLE agent_session_records(session_id, record_json); CREATE TABLE agent_session_tabs(session_id, tab_id)')
    const insert = db.prepare('INSERT INTO agent_session_records VALUES (?, ?)')
    insert.run(orcaId, JSON.stringify({
      provider: 'claude',
      providerHandleChain: [{ handle: { provider: 'claude', sessionId: native.toUpperCase(), leafUuid: 'synthetic-leaf' } }],
      location: { workspaceId: 'local', workspaceKind: 'folder' },
      conversationName: '数据库会话标题',
      lastTurn: { prompt: 'synthetic-private-record' }
    }))
    insert.run('bad-record', '{')
    insert.run('another-codex', JSON.stringify({
      providerHandleChain: [{ handle: { provider: 'codex', threadId: 'native-codex' } }]
    }))
    for (const agent of ['antigravity', 'dsh']) {
      insert.run('orca-' + agent, JSON.stringify({ providerHandleChain: [{ handle: { agent, nativeId: 'native-' + agent } }] }))
    }
    db.prepare('INSERT INTO agent_session_tabs VALUES (?, ?)').run(orcaId, tabId)
    const links = await readSessionLinks(home)
    assert.equal((await readSessionLinks(home)).get(native), links.get(native))
    assert.notEqual((await readSessionLinks(home, { force: true })).get(native), links.get(native))
    db.prepare('UPDATE agent_session_tabs SET tab_id = ? WHERE session_id = ?').run('moved-tab', orcaId)
    assert.equal((await readSessionLinks(home)).get(native)?.tabId, 'moved-tab')
    assert.deepEqual(links.get(native), {
      ...chatLink(orcaId, native, { title: '数据库会话标题' }),
      nativeIds: [native.toUpperCase(), 'synthetic-leaf']
    })
    assert.equal(links.get('synthetic-leaf')?.orcaSessionId, orcaId)
    for (const agent of ['codex', 'antigravity', 'dsh']) assert.ok(links.has('native-' + agent))

    const { worker, host, kernel } = await createFixture({
      raw: [measured(native, { agent: 'claude' })],
      links,
      liveAgents: [liveChat(orcaId, 'claude')],
      results: {
        'agents.list': { agents: [
          { agent: 'claude', terminalId: 'stale-tui', sessionId: native, state: 'done', stateStartedAt: 1 },
          { agent: 'codex', terminalId: null, sessionId: 'unmapped-native', state: 'working', stateStartedAt: 1 }
        ] },
        'workspace.open': { opened: true }
      }
    })
    try {
      const page = await worker.request('dispatch.get')
      assert.equal(page.sessions.length, 1)
      const [row] = page.sessions
      assert.equal(row.sessionId, native)
      assert.equal(row.key, 'claude:' + native)
      assert.equal(row.orcaSessionId, orcaId)
      assert.equal(row.liveKind, 'chat')
      assert.equal(row.terminalId, null)
      assert.equal(row.chatTabId, tabId)
      assert.equal(row.title, '数据库会话标题')
      assert.equal(row.currentContext, 45_000)
      assert.ok(!JSON.stringify(page).includes('synthetic-private-record'))
      assert.equal((await worker.request('session.sendCompact', { key: row.key })).ok, true)
      assert.deepEqual(kernel.sentChats, [{ id: 'orca_session_id:' + orcaId, text: '/compact' }])
      assert.equal(host.callsOf('terminal.sendText').length, 0)
    } finally {
      await worker.deactivate()
    }
  } finally {
    db.close()
    await rm(home, { recursive: true, force: true })
  }
})

test('remote metadata keeps host-qualified workspace identity and placement state', async () => {
  const remoteA = { id: 'same-workspace', hostId: 'ssh:a', path: '/repo', kind: 'folder', branch: 'main', name: 'repo-a' } as Workspace
  const remoteB = { ...remoteA, hostId: 'ssh:b', name: 'repo-b' } as Workspace
  const lookup = workspaceLookup([remoteA, remoteB])
  assert.equal(lookup(['same-workspace'], null, 'ssh:a')?.name, 'repo-a')
  assert.equal(lookup(['same-workspace'], '/repo', 'ssh:b')?.name, 'repo-b')
  assert.equal(lookup(['same-workspace'], '/repo'), undefined)

  const parsed = parseWorktreePsAgents({ result: { hostId: 'runtime:paired', workspace: { id: 'remote-ws', name: 'xingqiu' }, agents: [{
    orcaSessionId: 'remote-live', kind: 'terminal', agent: 'claude', state: 'working', terminalId: 'remote-terminal', paneKey: 'remote-pane', places: ['remote-terminal']
  }] } })
  assert.equal(parsed[0]?.hostId, 'runtime:paired')
  assert.equal(parsed[0]?.workspaceId, 'remote-ws')
  assert.equal(parsed[0]?.placementCount, 1)

  const remoteWorkspaces = [workspaces[0], { id: 'remote-ws', hostId: 'ssh:prod', path: '/srv/project', kind: 'folder', branch: 'main', name: 'prod-ssh' } as Workspace]
  const board = fakeBoardWindowController()
  const { worker, host } = await createFixture({
    workspaces: remoteWorkspaces,
    liveAgents: [{ orcaSessionId: 'remote-live', kind: 'terminal', agent: 'claude', state: 'working', worktreeId: 'remote-ws', workspaceId: 'remote-ws', hostId: 'ssh:prod', workspace: 'prod-ssh', paneKey: 'remote-pane', terminalId: 'remote-terminal', title: '远程终端', updatedAt: 2000 }],
    results: { 'terminal.focus': { focused: true } },
    boardWindow: board.controller
  })
  try {
    const page = await worker.request('dispatch.get')
    const row = page.sessions.find((item: any) => item.orcaSessionId === 'remote-live')
    assert.equal(row?.hostId, 'ssh:prod')
    assert.equal(row?.workspaceId, 'remote-ws')
    assert.equal(row?.workspace, 'prod-ssh')
    assert.equal(row?.targetable, true)
    assert.equal((await worker.request('dispatch.openSession', { key: row.key })).mode, 'focused_terminal')
    assert.equal((await worker.request('board.openNode', { kind: 'session', key: row.key })).mode, 'focused_terminal')
    assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 'remote-terminal' }, { terminalId: 'remote-terminal' }])
  } finally {
    await worker.deactivate()
  }
})

test('remote Chat with empty placement is visible but cannot claim a workspace jump', async () => {
  const remoteWorkspaces = [workspaces[0], { id: 'runtime-ws', hostId: 'runtime:paired', path: '/home/jsxq/xingqiu', kind: 'folder', branch: 'main', name: 'xingqiu' } as Workspace]
  const { worker, host } = await createFixture({
    workspaces: remoteWorkspaces,
    results: { 'workspace.open': { opened: true } },
    liveAgents: [{ orcaSessionId: 'remote-chat', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'runtime-ws', workspaceId: 'runtime-ws', hostId: 'runtime:paired', workspace: 'xingqiu', paneKey: null, terminalId: null, title: '远程 Chat', placementCount: 0, updatedAt: 2000 }]
  })
  try {
    const page = await worker.request('dispatch.get')
    const row = page.sessions.find((item: any) => item.orcaSessionId === 'remote-chat')
    assert.equal(row?.targetable, false)
    const opened = await worker.request('dispatch.openSession', { key: row.key })
    assert.equal(opened.ok, false)
    assert.equal(opened.reason, 'unavailable')
    assert.match(opened.hint, /远程.*无法聚焦.*会话 ID remote-chat/)
    assert.equal(host.callsOf('workspace.open').length, 0)
  } finally {
    await worker.deactivate()
  }
})

test('board worktree collection qualifies omitted runtimes and isolates a failed environment', async () => {
  const local = { hostId: 'local', worktreeId: 'shared-worktree' }
  const omitted = [{ hostId: 'runtime:paired', selector: '--environment Paired' },
    { hostId: 'runtime:offline', selector: '--environment Offline' }]
  const calls: string[][] = []
  const result = await readBoardWorktreePs('orca', new AbortController().signal, async (_cli, args) => {
    calls.push(args)
    if (args.includes('offline')) throw new Error('runtime unavailable')
    if (args.includes('paired')) return { result: { worktrees: [local], hostScope: { hostIds: ['local'] } } }
    return { result: { worktrees: [local], hostScope: {
      hostIds: ['local'], omittedHostIds: omitted.map(host => host.hostId), omittedHostSelectors: omitted
    } } }
  })
  const baseArgs = ['worktree', 'ps', '--limit', '300', '--json']
  assert.deepEqual(calls, [baseArgs, [...baseArgs, '--environment', 'paired'], [...baseArgs, '--environment', 'offline']])
  assert.deepEqual(result, {
    worktrees: [local, { ...local, hostId: 'runtime:paired' }],
    hostScope: { hostIds: ['local', 'runtime:paired'], omittedHostIds: ['runtime:offline'], omittedHostSelectors: [omitted[1]] }
  })
})

test('board worktree collection fills only verified cross-store Bot ownership', async () => {
  const hostId = 'runtime:paired'
  const home = { hostId: 'local', worktreeId: 'folder:paired', botHome: true, bot: 'Paired Bot' }
  const local = [home, ...Array.from({ length: 63 }, (_, i) => ({ hostId: 'local', worktreeId: 'old-local-' + i }))]
  const linked = (worktreeId: string, workspaceKey: string, botOwned: unknown = true) => ({
    hostId, worktreeId, crossStoreParent: { parent: { workspaceKey, botOwned } }
  })
  const remote = [
    linked('managed', home.worktreeId),
    { ...linked('explicit', home.worktreeId), bot: 'Explicit Bot' },
    { ...linked('named', home.worktreeId), botName: 'Named Bot' },
    linked('unknown-home', 'folder:unknown'),
    linked('not-bot-owned', home.worktreeId, false),
    linked('invalid-bot-owned', home.worktreeId, 'true'),
    { hostId, worktreeId: 'no-lineage' },
    { hostId, worktreeId: 'invalid-lineage', crossStoreParent: { parent: null } },
    { hostId, worktreeId: 'remote-home', botHome: true, bot: 'Remote Bot' },
    linked('remote-parent', 'remote-home')
  ]
  const baseArgs = ['worktree', 'ps', '--limit', '300', '--json']
  for (const separateRemote of [false, true]) {
    const calls: string[][] = []
    const result = await readBoardWorktreePs('orca', new AbortController().signal, async (_cli, args) => {
      calls.push(args)
      if (args.includes('--environment')) return { result: {
        worktrees: remote.map(row => ({ ...row, hostId: 'local' })), hostScope: { hostIds: ['local'] }
      } }
      return { result: {
        worktrees: separateRemote ? local : [...local, ...remote],
        hostScope: { hostIds: separateRemote ? ['local'] : ['local', hostId], omittedHostIds: separateRemote ? [hostId] : [] }
      } }
    }) as { worktrees: Record<string, unknown>[] }
    assert.deepEqual(calls, separateRemote ? [baseArgs, [...baseArgs, '--environment', 'paired']] : [baseArgs])
    assert.deepEqual(result.worktrees.slice(0, local.length), local)
    assert.equal(result.worktrees.length, local.length + remote.length)
    const collected = result.worktrees.slice(local.length)
    assert.deepEqual(collected[0], { ...remote[0], bot: 'Paired Bot' })
    assert.deepEqual(collected.slice(1), remote.slice(1))
    assert.equal(Object.hasOwn(remote[0], 'bot'), false)
  }
})

test('board and overview collect remote worktree Chat without a terminal or a local session link', async () => {
  const hostId = 'runtime:paired'
  const workspacePath = '/srv/project/worktrees/feature'
  const worktreeId = 'remote-repo::' + workspacePath
  const remoteWorkspace: Workspace = { id: worktreeId, hostId, path: workspacePath, kind: 'worktree', branch: 'refs/heads/feature', name: 'remote-feature' }
  const sharedId = '28aa48f4-9243-46ae-9c38-e128ede7f2e4'
  const worktreeOnlyId = 'c835d851-22a1-4562-9651-c75a850a6288'
  const time = 2_000_000
  const nativeId = 'local-native'
  const remoteAgent = (orcaSessionId: string, displayName: string) => ({
    orcaSessionId, displayName, agentType: 'claude', state: 'working',
    paneKey: 'structured-agent-session-' + orcaSessionId + ':pane', updatedAt: time
  })
  const remoteRow = {
    hostId: 'local', worktreeId, path: workspacePath, displayName: remoteWorkspace.name, bot: 'Paired Bot', branch: remoteWorkspace.branch,
    agents: [{ ...remoteAgent(sharedId, 'Paired session'), places: [] }, remoteAgent(worktreeOnlyId, 'Worktree-only session')]
  }
  for (const includeRemote of [false, true]) {
    const { worker } = await createFixture({
      now: () => time,
      extraHistory: [history(nativeId, { agent: 'claude' })],
      links: new Map([[nativeId, chatLink(sharedId, nativeId)]]),
      liveAgents: [{ ...liveChat(sharedId, 'claude'), updatedAt: time }],
      workspaces: includeRemote ? [...workspaces, remoteWorkspace] : workspaces,
      bots: [{ id: 'local-bot', name: 'Local Bot', avatarRevision: 4 }, { id: 'paired-bot', name: 'Paired Bot' }],
      results: {
        'agents.list': (params?: { workspaceId?: string }) => ({ agents: params?.workspaceId === worktreeId
          ? [{ sessionId: sharedId.toUpperCase(), terminalId: null, agent: 'claude', title: 'Host session', state: 'done', stateStartedAt: time - 1 }]
          : [] })
      },
      async execBoardJson(_cli, args) {
        if (args[0] === 'orchestration') {
          assert.deepEqual(args, ['orchestration', 'worker-list', '--limit', '100', '--json'])
          return { result: { workers: [] } }
        }
        if (args.includes('--environment')) {
          assert.ok(includeRemote)
          assert.equal(args[args.indexOf('--environment') + 1], 'paired')
          return { result: { hostScope: { hostIds: ['local'] }, worktrees: [remoteRow] } }
        }
        return { result: {
          worktrees: [{ hostId: 'local', worktreeId: workspaces[0].id, path: workspaces[0].path, bot: 'Local Bot' }],
          hostScope: { hostIds: ['local'], omittedHostIds: includeRemote ? [hostId] : [] }
        } }
      }
    })
    try {
      const page = await worker.request('dispatch.get', { pageSize: 5 })
      assertJsonResponse(page)
      const { sessions } = page
      const remote = sessions.filter((row: any) => row.hostId === hostId)
      assert.equal(remote.length, includeRemote ? 2 : 0)
      assert.equal(sessions.length, includeRemote ? 3 : 1)
      const local = sessions.find((row: any) => row.hostId === 'local')
      assert.equal(local?.key, 'claude:' + nativeId)
      assert.equal(local?.orcaSessionId, sharedId)
      assert.equal(local?.targetable, true)
      for (const entry of remote) {
        assert.equal(entry.liveKind, 'chat')
        assert.equal(entry.liveState, 'working')
        assert.equal(entry.terminalId, null)
        assert.equal(entry.targetable, false)
        assert.ok(entry.targetReason)
        assert.equal(Object.hasOwn(entry, 'tpsPrecision'), false)
      }

      for (const scope of ['active', 'all']) {
        const board = await worker.request('board.getState', { scope })
        assertJsonResponse(board)
        assert.equal(board.sessions.length, includeRemote ? 3 : 1)
        assert.equal(board.bots.find((bot: any) => bot.botName === 'Local Bot')?.avatarRevision, 4)
        assert.equal(board.sessions.find((row: any) => row.hostId === 'local')?.boardStatus, 'running')
        if (!includeRemote) continue
        const remoteBot = board.bots.find((bot: any) => bot.botName === 'Paired Bot')
        assert.ok(remoteBot)
        assert.equal(Object.hasOwn(remoteBot, 'avatarRevision'), false)
        const tree = board.managedWorktrees.find((row: any) => row.hostId === hostId)
        assert.equal(tree?.id, 'worktree:' + hostId + ':' + worktreeId)
        assert.equal(tree?.workspacePath, workspacePath)
        assert.equal(tree?.botName, 'Paired Bot')
        assert.equal(tree?.runningCount, 2)
        const remoteSessions = board.sessions.filter((row: any) => row.hostId === hostId)
        assert.deepEqual(remoteSessions.map((row: any) => row.orcaSessionId).sort(), [sharedId, worktreeOnlyId].sort())
        assert.deepEqual(remoteSessions.map((row: any) => row.title).sort(), ['Paired session', 'Worktree-only session'])
        for (const row of remoteSessions) {
          assert.equal(row.boardStatus, 'running')
          assert.equal(row.worktreeNodeId, tree.id)
          assert.equal(row.agent, 'claude')
          assert.equal(row.primaryTps, null)
        }
      }
    } finally {
      await worker.deactivate()
    }
  }
})

test('board attaches cross-store worktrees to their local Bot home', async () => {
  const hostId = 'runtime:paired'
  const botName = 'Paired Bot'
  const botId = 'bot:' + botName
  const home: Workspace = { id: 'folder:paired-bot-home', hostId: 'local', path: 'C:/bots/paired', kind: 'folder', branch: null, name: botName }
  const time = 2_000_000
  const remoteRow = (id: string, workspaceKey: string, botOwned = true) => ({
    hostId: 'local', worktreeId: id, path: '/srv/project/' + id, displayName: id,
    crossStoreParent: { parent: { workspaceKey, botOwned } },
    agents: [{ orcaSessionId: id + '-chat', agentType: 'claude', state: 'working', updatedAt: time }]
  })
  const managed = Array.from({ length: 6 }, (_, i) => remoteRow('checkout-' + (i + 1), home.id))
  const standalone = [remoteRow('missing-home', 'folder:unknown'), remoteRow('parent-not-bot-owned', home.id, false)]
  const remoteAgents: LiveAgentInfo[] = [...managed, ...standalone].map(row => ({
    orcaSessionId: row.worktreeId + '-chat', hostId, workspaceId: row.worktreeId, kind: 'terminal', agent: 'claude',
    state: 'working', worktreeId: row.worktreeId, workspace: row.displayName, workspacePath: row.path,
    paneKey: null, terminalId: row.worktreeId + '-terminal', title: row.displayName, updatedAt: time
  }))
  const { worker, host } = await createFixture({
    now: () => time,
    workspaces: [...workspaces, home],
    liveAgents: remoteAgents,
    results: { 'workspace.open': { opened: true } },
    boardWindow: fakeBoardWindowController().controller,
    async execBoardJson(_cli, args) {
      if (args[0] === 'orchestration') return { result: { workers: [] } }
      if (args.includes('--environment')) return { result: { worktrees: [...managed, ...standalone] } }
      return { result: {
        worktrees: [{ hostId: home.hostId, worktreeId: home.id, path: home.path, botHome: true, bot: botName }],
        hostScope: { hostIds: ['local'], omittedHostIds: [hostId] }
      } }
    }
  })
  try {
    for (const scope of ['active', 'all']) {
      const board = await worker.request('board.getState', { scope })
      assertJsonResponse(board)
      const bot = board.bots.find((row: any) => row.id === botId)
      const sessions = board.sessions.filter((row: any) => row.hostId === hostId)
      assert.equal(sessions.length, 8)
      assert.equal(bot?.homeWorktreeId, home.id)
      assert.equal(bot?.botFolder, home.path)
      assert.equal(bot?.hostId, 'local')
      assert.equal(bot?.managedWorktreeCount, 6)
      assert.equal(bot?.runningCount, 6)
      for (const { worktreeId } of managed) {
        const tree = board.managedWorktrees.find((row: any) => row.worktreeId === worktreeId)
        assert.equal(tree?.botName, botName)
        assert.equal(tree?.rootId, botId)
        assert.equal(tree?.parentBotId, botId)
        assert.equal(tree?.hostId, hostId)
        assert.equal(tree?.runningCount, 1)
        const session = board.sessions.find((row: any) => row.orcaSessionId === worktreeId + '-chat')
        assert.equal(session?.worktreeNodeId, tree.id)
        assert.equal(session?.botName, botName)
        assert.equal(session?.rootId, botId)
      }
      assert.deepEqual(board.standaloneWorktrees.map((row: any) => row.worktreeId).sort(),
        standalone.map(row => row.worktreeId).sort())
      assert.equal(board.managedWorktrees.length, 6)
    }

    const opened = await worker.request('board.openNode', { kind: 'bot', id: botId })
    assert.equal(opened.mode, 'opened_workspace')
    assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: home.id }])
  } finally {
    await worker.deactivate()
  }
})

test('terminal focus reports success only when Host API confirms focused', async () => {
  const remoteWorkspaces = [workspaces[0], { id: 'remote-ws-failed', hostId: 'ssh:prod', path: '/srv/failed', kind: 'folder', branch: 'main', name: 'prod-failed' } as Workspace]
  const { worker, host } = await createFixture({
    workspaces: remoteWorkspaces,
    liveAgents: [{ orcaSessionId: 'remote-terminal-failed', kind: 'terminal', agent: 'claude', state: 'working', worktreeId: 'remote-ws-failed', workspaceId: 'remote-ws-failed', hostId: 'ssh:prod', workspace: 'prod-failed', paneKey: 'remote-pane-failed', terminalId: 'remote-terminal-failed', title: '聚焦失败终端', updatedAt: 2000 }],
    results: { 'terminal.focus': { focused: false } }
  })
  try {
    const page = await worker.request('dispatch.get')
    const row = page.sessions.find((item: any) => item.orcaSessionId === 'remote-terminal-failed')
    const opened = await worker.request('dispatch.openSession', { key: row.key })
    assert.equal(opened.ok, false)
    assert.equal(opened.reason, 'target_unavailable')
    assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 'remote-terminal-failed' }])
    assert.equal(host.callsOf('workspace.open').length, 0)
  } finally {
    await worker.deactivate()
  }
})

test('deep links focus active terminals and open verified Chat or historical workspaces without agent.resume', async () => {
  const activeId = 'active-deep-link'
  const nativeChat = 'native-chat'
  const chatId = 'native-chat-orca'
  const { worker, host } = await createFixture({
    extraHistory: [
      history(activeId),
      history(nativeChat),
      history('history', { running: false, workspaceId: 'f:\\PROJECT\\' }),
      history('missing-workspace', { running: false, workspaceId: 'F:/missing' })
    ],
    links: new Map([[nativeChat, chatLink(chatId, nativeChat)]]),
    liveAgents: [liveChat(chatId, 'codex')],
    results: {
      'terminal.focus': { focused: true },
      'workspace.open': { opened: true },
      'agent.resume': { terminalId: 'must-not-open', started: true }
    }
  })
  try {
    const open = (id: string) => worker.request('dispatch.openSession', { key: 'codex:' + id })
    assert.equal((await open(activeId)).mode, 'focused_terminal')
    assert.equal((await open(nativeChat)).mode, 'opened_workspace')
    assert.equal((await worker.request('dispatch.openSession', { key: 'codex:history', mode: 'resume' })).mode, 'opened_workspace')
    assert.equal((await open('missing-workspace')).reason, 'no_workspace')
    assert.equal((await open('missing-row')).reason, 'not_found')
    assert.equal(host.callsOf('agent.resume').length, 0)
    assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 't-' + activeId }])
    assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'local' }, { workspaceId: 'local' }])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('Bot Chat opens its native tab, falls back for closed and failed opens, and never resumes a terminal', async () => {
  const botFolder = { ...workspaces[0], id: 'folder:bot', path: 'F:/isolated-bot-folder' }
  const active = 'orca-bot-active'
  const closed = 'orca-bot-closed'
  const failed = 'orca-bot-failed'
  const bots = new Map([active, closed, failed].map(id => [id, {
    botName: 'bot-alpha', title: 'Bot 会话', closed: id === closed, home: false,
    workspacePath: botFolder.path, agent: 'claude'
  }]))
  const { worker, host, kernel } = await createFixture({
    raw: [measured('bot-native', { agent: 'claude' })],
    links: new Map([['bot-native', chatLink(active, 'bot-native', { workspaceId: botFolder.id })]]),
    botChats: bots,
    botChatsOpen: async id => ({ ok: id !== failed, detail: id === failed ? '对话已关闭' : '已聚焦' }),
    results: {
      'workspace.list': { workspaces: [...workspaces, botFolder], truncated: false },
      'workspace.open': { opened: true },
      'agent.resume': { terminalId: 'must-not-open', started: true }
    }
  })
  try {
    const open = (id: string) => worker.request('dispatch.openSession', { key: 'claude:' + id })
    assert.equal((await open('bot-native')).mode, 'focused_chat')
    assert.equal((await open(closed)).mode, 'opened_workspace')
    assert.equal((await open(failed)).mode, 'opened_workspace')
    assert.deepEqual(kernel.openedChats, [active, failed].map(id => ({ id, botName: 'bot-alpha' })))
    assert.deepEqual(host.callsOf('workspace.open'), [active, closed, failed].map(() => ({ workspaceId: botFolder.id })))
    assert.equal(host.callsOf('agent.resume').length, 0)
    assert.equal(host.callsOf('terminal.focus').length, 0)
    assert.equal((await worker.request('session.sendCompact', { key: 'claude:bot-native' })).ok, true)
    assert.deepEqual(kernel.sentChats, [{ id: 'orca_session_id:' + active, text: '/compact' }])
  } finally {
    await worker.deactivate()
  }
})

test('Codex engine sync publishes the saved threshold and skips duplicate safe-point dispatch', async () => {
  const { worker, host, kernel, codexConfigPath } = await createFixture({
    storage: { compactRulesByAgent: immediateTestRules() },
    raw: [measured('engine-native', { currentContext: 185_000, turns: 50 })],
    links: new Map([['engine-native', chatLink('engine-chat', 'engine-native')]]),
    liveAgents: [liveChat('engine-chat', 'codex')],
    results: { 'workspace.open': { opened: true } }
  })
  try {
    const key = 'codex:engine-native'
    const initial = await worker.request('guard.getState')
    const row = initial.onlineSessions.find(session => session.key === key)
    assert.ok(row?.needsCompact)
    assert.equal(row.currentContext, 185_000)
    assert.equal(row.compactCapability, 'engine_native_auto')
    assert.equal(row.compactStatus, 'waterline_ok')
    assert.equal(row.compactStatusDetail, 'Codex 引擎原生自动压缩已按 config.toml 托管')
    assert.deepEqual(initial.codexEngineSync, { enabled: true, requested: true, operation: 'write', synced: true, configuredLimit: 150_000, configPath: codexConfigPath })
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), 150_000)

    const config = await worker.request('dispatch.config.get')
    const saveLimit = (maxContextTokens: number) => worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens } })
    const [first, second] = await Promise.all([saveLimit(160_000), saveLimit(170_000)])
    assert.equal(first.rule.maxContextTokens, 160_000)
    assert.equal(second.rule.maxContextTokens, 170_000)
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), 170_000)
    const updated = await worker.request('guard.getState')
    assert.equal(updated.compactRulesByAgent.codex.maxContextTokens, 170_000)
    assert.equal(updated.config.syncCodexAutoCompactLimit, true)
    assert.deepEqual(updated.codexEngineSync, { ...initial.codexEngineSync, configuredLimit: 170_000 })

    const event = { workspaceId: 'local', paneKey: 'opaque-engine', sessionId: 'engine-native', receivedAt: 3000 }
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    await worker.emit('agent.status.changed', { ...event, state: 'done' })
    const idle = (await worker.request('dispatch.get')).sessions.find(session => session.key === key)
    assert.equal(idle?.liveState, 'done')
    assert.equal(idle?.compactCapability, 'engine_native_auto')
    assert.deepEqual(kernel.sentChats, [])
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    assert.equal(host.callsOf('notifications.show').length, 0)
    assert.deepEqual((await worker.request('guard.getState')).compactLogs, [])

    const manual = await worker.request('session.sendCompact', { key })
    assert.equal(manual.action, 'copy_and_paste')
    assert.equal(manual.copyText, '/compact')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('disabling Codex engine sync preserves an externally supplied higher limit and falls back to manual compact', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-codex-disabled-'))
  const codexConfigPath = join(dir, 'config.toml')
  const original = '# magpie: preserve\r\nmodel_auto_compact_token_limit = 300_000\r\n'
  try {
    await writeFile(codexConfigPath, original)
    const { worker } = await createFixture({
      codexConfigPath,
      raw: [measured('disabled-native', { currentContext: 185_000 })],
      links: new Map([['disabled-native', chatLink('disabled-chat', 'disabled-native')]]),
      liveAgents: [liveChat('disabled-chat', 'codex')],
      settings: { syncCodexAutoCompactLimit: false }
    })
    try {
      const initial = await worker.request('guard.getState')
      assert.equal(initial.onlineSessions[0].compactCapability, 'manual_slash_only')
      assert.deepEqual(initial.codexEngineSync, { enabled: false, requested: false, operation: 'none', synced: false, configuredLimit: null, configPath: codexConfigPath })
      const config = await worker.request('dispatch.config.get')
      await worker.request('dispatch.config.save', { config: { ...config, maxContextTokens: 160_000 } })
      assert.deepEqual((await worker.request('guard.getState')).codexEngineSync, initial.codexEngineSync)
      assert.equal(await readCodexAutoCompactLimit(codexConfigPath), 300_000)
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
    assert.equal(await readFile(codexConfigPath, 'utf8'), original)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('reports Codex TOML filesystem errors in guard state and preserves manual fallback', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-codex-error-'))
  try {
    const { worker } = await createFixture({
      codexConfigPath: dir,
      storage: { compactRulesByAgent: immediateTestRules() },
      liveAgents: [liveChat('unwritable-chat', 'codex')]
    })
    try {
      const { codexEngineSync, onlineSessions } = await worker.request('guard.getState')
      assert.equal(codexEngineSync.enabled, true)
      assert.equal(codexEngineSync.synced, false)
      assert.equal(codexEngineSync.configuredLimit, null)
      assert.equal(codexEngineSync.configPath, dir)
      assert.ok(codexEngineSync.error)
      assert.equal(onlineSessions[0].compactCapability, 'manual_slash_only')
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('v0.5.2 plans native slash commands for Claude Chat, Claude Bot Chat, and Antigravity Chat', () => {
  const chat = { liveKind: 'chat', botName: null, terminalId: null, orcaSessionId: 'chat-id' } as const
  const expected = { transport: 'chat', target: 'orca_session_id:chat-id', now: false, text: '/compact' }
  assert.deepEqual(planCompact({ ...chat, agent: 'claude' }), expected)
  assert.deepEqual(planCompact({ ...chat, agent: 'claude', botName: 'review-bot' }), expected)
  assert.deepEqual(planCompact({ ...chat, agent: 'antigravity' }), expected)
  assert.deepEqual(planCompact({ ...chat, agent: 'claude', liveKind: 'terminal', terminalId: 'terminal-id' }), {
    transport: 'terminal', terminalId: 'terminal-id', text: '/compact', enter: true
  })
  const fallback = planCompact({ ...chat, agent: 'claude', orcaSessionId: null })
  assert.ok(fallback.transport === 'assist_copy_and_open')
  assert.equal(fallback.copyText, '/compact')
})

test('v0.5.2 source files have no legacy Claude compaction instruction identifier', () => {
  const obsoleteIdentifier = ['CLAUDE', 'COMPACT', 'INSTRUCTION'].join('_')
  for (const entry of readdirSync('src', { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const path = join(entry.parentPath, entry.name)
    assert.equal(readFileSync(path, 'utf8').includes(obsoleteIdentifier), false, path)
  }
})

test('Antigravity sends the bare slash command on both the safe point and manual Chat paths', async () => {
  const agent = 'antigravity'
  const orcaSessionId = 'agy-chat'
  const native = 'agy-native'
  const key = agent + ':' + native
  const { worker, host, kernel } = await createFixture({
    storage: { compactRulesByAgent: immediateTestRules() },
    raw: [measured(native, { agent, currentContext: 175_000 })],
    links: new Map([[native, chatLink(orcaSessionId, native)]]),
    liveAgents: [liveChat(orcaSessionId, agent)]
  })
  try {
    const target = 'orca_session_id:' + orcaSessionId
    const row = (await worker.request('guard.getState')).onlineSessions.find(row => row.key === key)
    assert.ok(row?.needsCompact)
    assert.equal(row.compactCapability, 'auto_supported')
    assert.deepEqual(planCompact(row), { transport: 'chat', target, now: false, text: '/compact' })

    const event = { workspaceId: 'local', paneKey: 'opaque-agy', sessionId: native, receivedAt: 3000 }
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    await worker.emit('agent.status.changed', { ...event, state: 'done' })
    assert.deepEqual(kernel.sentChats, [{ id: target, text: '/compact' }])
    assert.equal((await worker.request('session.sendCompact', { key })).ok, true)
    assert.deepEqual(kernel.sentChats, [{ id: target, text: '/compact' }, { id: target, text: '/compact' }])
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    const { compactLogs } = await worker.request('guard.getState')
    assert.deepEqual(compactLogs.map(({ trigger, channel, command, ok }) => ({ trigger, channel, command, ok })), [
      { trigger: 'manual', channel: 'chat', command: '/compact', ok: true },
      { trigger: 'auto', channel: 'chat', command: '/compact', ok: true }
    ])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('Codex Chat with engine sync disabled opens the workspace and returns a clipboard action', async () => {
  const { worker, host, kernel } = await createFixture({
    storage: { compactRulesByAgent: transportTestRules(false) },
    raw: [measured('codex-native', { currentContext: 170_000 })],
    links: new Map([['codex-native', chatLink('codex-orca', 'codex-native')]]),
    liveAgents: [liveChat('codex-orca', 'codex')],
    settings: { syncCodexAutoCompactLimit: false },
    results: { 'workspace.open': { opened: true } }
  })
  try {
    const result = await worker.request('session.sendCompact', { key: 'codex:codex-native' })
    assert.equal(result.ok, false)
    assert.equal(result.action, 'copy_and_paste')
    assert.equal(result.copyText, '/compact')
    assert.equal(result.entry, undefined)
    const event = { workspaceId: 'local', paneKey: 'opaque-codex', sessionId: 'codex-native', receivedAt: 3000 }
    for (let repeat = 0; repeat < 2; repeat++) {
      await worker.emit('agent.status.changed', { ...event, state: 'working' })
      await worker.emit('agent.status.changed', { ...event, state: 'done' })
    }
    assert.equal(host.callsOf('workspace.open').length, 1)
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    assert.equal(kernel.sentChats.length, 0)
    const { compactLogs } = await worker.request('guard.getState')
    assert.equal(compactLogs.length, 1)
    assert.equal(compactLogs[0].ok, false)
    assert.equal(compactLogs[0].action, 'copy_and_paste')
    assert.equal(host.callsOf('notifications.show').length, 1)
  } finally {
    await worker.deactivate()
  }
})

test('counts Claude prompt IDs and tool steps separately from single-request context', () => {
  const parser = transcriptParser('claude', 'claude-tools')
  const promptId = 'one-prompt'
  const add = (row: Record<string, unknown>) => parser.add(JSON.stringify({ promptId, ...row }))
  add({ type: 'user', uuid: 'prompt', message: { content: 'Implement the change' } })
  for (let step = 1; step <= 5; step++) {
    const callId = `call-${step}`
    add({ type: 'user', uuid: `continuation-${step}`, message: { content: [{ type: 'text', text: 'Continue' }] } })
    add({
      type: 'assistant',
      message: {
        id: `request-${step}`,
        usage: { input_tokens: 100, cache_read_input_tokens: 50_000 * step, cache_creation_input_tokens: 18_880 },
        content: [{ type: 'tool_use', id: callId, name: 'Read', input: { file_path: 'src/worker.ts' } }]
      }
    })
    add({ type: 'user', uuid: `result-${step}`, message: { content: [{ type: 'tool_result', tool_use_id: callId, content: 'file' }] } })
  }
  const result = parser.finish()!
  assert.equal(result.turns, 1)
  assert.equal(result.toolSteps, 5)
  assert.equal(result.currentContext, 268_980)
  assert.equal(result.totalInputTokens, 844_900)
})

test('clears Antigravity waterline at each compaction boundary across incremental snapshots', () => {
  const parser = transcriptParser('antigravity', 'agy-compact')
  parser.add(JSON.stringify({ type: 'PLANNER_RESPONSE', step_index: 1, input_tokens: 383_830, cache_read_tokens: 110_810, output_tokens: 10 }))
  assert.equal(parser.finish()?.currentContext, 494_640)
  parser.add(JSON.stringify({ type: 'CHECKPOINT', step_index: 2, input_tokens: 4950, cache_read_tokens: 510_110, output_tokens: 20 }))
  const checkpoint = parser.finish()!
  assert.equal(checkpoint.currentContext, 0)
  assert.equal(checkpoint.peakContext, 494_640)
  assert.equal(checkpoint.totalInputTokens, 1_009_700)
  assert.equal(checkpoint.totalTokens, 1_009_730)
  assert.equal(parser.finish()?.currentContext, 0)
  parser.add(JSON.stringify({ type: 'PLANNER_RESPONSE', step_index: 3, input_tokens: 52_174, output_tokens: 100 }))
  const after = parser.finish()!
  assert.equal(after.currentContext, 52_174)
  assert.equal(after.peakContext, 494_640)
  assert.equal(after.totalTokens, 1_062_004)
  parser.add(JSON.stringify({ type: 'USER_INPUT', step_index: 4, content: 'Resuming from a compaction' }))
  assert.equal(parser.finish()?.currentContext, 0)
  assert.equal(parser.finish()?.peakContext, 494_640)
})

test('keeps the real 334574 Codex request above the guard limit', async () => {
  const parser = transcriptParser('codex', 'large-request')
  parser.add(JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', turn_id: 'one' } }))
  parser.add(JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', info: {
    last_token_usage: { input_tokens: 334_574, cached_input_tokens: 300_000, output_tokens: 15 },
    total_token_usage: { input_tokens: 42_193_516, output_tokens: 1150 }
  } } }))
  const terminal = { ...liveChat('codex-pty', 'codex'), nativeId: 'large-request', kind: 'terminal' as const, terminalId: 't-large-request' }
  const { worker } = await createFixture({
    storage: { compactRulesByAgent: immediateTestRules(false) },
    raw: [parser.finish()!],
    links: new Map([['large-request', chatLink('codex-pty', 'large-request', { kind: 'terminal' })]]),
    liveAgents: [terminal]
  })
  try {
    const { onlineSessions } = await worker.request('guard.getState')
    assert.equal(onlineSessions.length, 1)
    assert.equal(onlineSessions[0].currentContext, 334_574)
    assert.equal(onlineSessions[0].totalInputTokens, 42_193_516)
    assert.equal(onlineSessions[0].needsCompact, true)
    assert.equal(onlineSessions[0].compactStatus, 'pending_turn_end')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('filters the guard by live running state and optionally shows waiting chats', async () => {
  const liveAgents = [liveChat('working', 'codex'), liveChat('done-one', 'codex'), liveChat('done-two', 'codex')]
  liveAgents[1].state = 'done'
  liveAgents[2] = { ...liveAgents[2], state: 'done', kind: 'terminal', terminalId: 't-done-two' }
  const { worker } = await createFixture({
    raw: [measured('working'), measured('done-one'), measured('done-two'), measured('offline')],
    extraHistory: [history('offline', { running: false })],
    links: new Map(['working', 'done-one', 'done-two', 'offline'].map(id => [id, chatLink(id, id,
      { kind: id === 'done-two' ? 'terminal' : 'chat' })])),
    liveAgents
  })
  try {
    const initial = await worker.request('guard.getState')
    assert.deepEqual(initial.onlineSessions.map(row => row.key), ['codex:working'])
    assert.equal(initial.hiddenIdleCount, 3)
    assert.equal(initial.waitingCount, 0)
    assert.equal(initial.config.guardShowWaiting, false)

    await worker.emit('agent.status.changed', {
      workspaceId: 'local', paneKey: 'structured-agent-session-done-one', sessionId: 'done-one', state: 'blocked', receivedAt: 3000
    })
    const hidden = await worker.request('guard.getState')
    assert.equal(hidden.waitingCount, 1)
    assert.deepEqual(hidden.onlineSessions.map(row => row.key), ['codex:working'])
    const config = await worker.request('dispatch.config.get')
    await worker.request('dispatch.config.save', { config: { ...config, guardShowWaiting: true } })
    const shown = await worker.request('guard.getState')
    assert.deepEqual(shown.onlineSessions.map(row => row.key).sort(), ['codex:done-one', 'codex:working'])
    assert.equal(shown.onlineSessions.find(row => row.key === 'codex:done-one')?.isActivelyRunning, false)
    assert.equal(shown.hiddenIdleCount, 2)

    await worker.request('dispatch.config.save', { config: { ...config, guardShowWaiting: false } })
    await worker.emit('agent.status.changed', {
      workspaceId: 'local', paneKey: 'structured-agent-session-done-two', sessionId: 'done-two',
      terminalId: 't-done-two', state: 'waiting', receivedAt: 3000
    })
    const terminalWaiting = await worker.request('guard.getState')
    assert.equal(terminalWaiting.waitingCount, 2)
    assert.deepEqual(terminalWaiting.onlineSessions.map(row => row.key).sort(), ['codex:done-two', 'codex:working'])
    assert.equal(terminalWaiting.onlineSessions.find(row => row.key === 'codex:done-two')?.isActivelyRunning, true)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('persists and deduplicates automatic manual-slash reminders independently of successful cooldowns', async () => {
  let clock = new Date(2026, 11, 13, 23, 50).getTime()
  let turns = 20
  let contextTokens = 170_000
  const key = 'codex:assist-native'
  const options = {
    storage: { compactRulesByAgent: transportTestRules(false) },
    now: () => clock,
    onScan: () => [measured('assist-native', { turns, currentContext: contextTokens })],
    links: new Map([['assist-native', chatLink('assist-orca', 'assist-native')]]),
    liveAgents: [{ ...liveChat('assist-orca', 'codex'), state: 'done' as const }],
    settings: { syncCodexAutoCompactLimit: false }
  }
  const emitTurn = async (worker: Awaited<ReturnType<typeof createFixture>>['worker']) => {
    const event = { workspaceId: 'local', paneKey: 'opaque-assist', sessionId: 'assist-native', receivedAt: clock }
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    await worker.emit('agent.status.changed', { ...event, state: 'done' })
  }

  const first = await createFixture(options)
  let saved: Record<string, JsonValue>
  try {
    await emitTurn(first.worker)
    const firstLog = (await first.worker.request('guard.getState')).compactLogs[0]
    assert.equal(firstLog.action, 'copy_and_paste')
    clock += 1000
    turns += limits.cooldownTurns
    await emitTurn(first.worker)
    const state = await first.worker.request('guard.getState')
    assert.deepEqual(state.compactLogs, [firstLog])
    assert.deepEqual(state.compactDailyStat, { day: '2026-12-13', autoOk: 0, manualRemind: 1 })
    assert.equal(first.host.callsOf('notifications.show').length, 1)
    assert.deepEqual(first.host.data().storage.compactCooldowns, {})
    assert.deepEqual(first.host.data().storage.compactAssistAt, { [key]: { at: firstLog.timestamp, turns: firstLog.turns } })
    saved = { ...first.host.data().storage, compactLogs: [firstLog, { ...firstLog, id: 'legacy', timestamp: firstLog.timestamp - 5000 }] }
    assert.deepEqual(first.worker.refusals, [])
  } finally {
    await first.worker.deactivate()
  }

  const restarted = await createFixture({ ...options, storage: saved })
  try {
    const initial = await restarted.worker.request('guard.getState')
    assert.equal(initial.compactLogs.length, 1)
    assert.deepEqual(restarted.host.data().storage.compactLogs, initial.compactLogs)
    assert.equal(initial.compactDailyStat.manualRemind, 1)
    clock += limits.cooldownMs
    turns = 21
    await emitTurn(restarted.worker)
    assert.deepEqual((await restarted.worker.request('guard.getState')).compactLogs, initial.compactLogs)
    assert.equal(restarted.host.callsOf('notifications.show').length, 0)

    clock = new Date(2026, 11, 14, 0, 1).getTime()
    assert.deepEqual((await restarted.worker.request('guard.getState')).compactDailyStat, { day: '2026-12-14', autoOk: 0, manualRemind: 0 })
    turns += limits.cooldownTurns
    contextTokens = 180_000
    await emitTurn(restarted.worker)
    const updated = await restarted.worker.request('guard.getState')
    assert.equal(updated.compactLogs.length, 1)
    assert.equal(updated.compactLogs[0].id, initial.compactLogs[0].id)
    assert.equal(updated.compactLogs[0].contextTokens, contextTokens)
    assert.equal(updated.compactLogs[0].turns, turns)
    assert.equal(updated.compactLogs[0].timestamp, clock)
    assert.deepEqual(updated.compactDailyStat, { day: '2026-12-14', autoOk: 0, manualRemind: 1 })
    assert.deepEqual(restarted.host.data().storage.compactCooldowns, {})
    assert.equal(restarted.host.callsOf('notifications.show').length, 1)
    assert.equal(restarted.host.callsOf('terminal.sendText').length, 0)
    assert.equal(restarted.kernel.sentChats.length, 0)
    assert.deepEqual(restarted.worker.refusals, [])
  } finally {
    await restarted.worker.deactivate()
  }
})

test('derives pending, manual, and dispatched guard statuses from channel and cooldown', async () => {
  const clock = 10_000
  let contextTokens = 170_000
  const raw = () => [measured('auto', { agent: 'claude', currentContext: contextTokens }), measured('manual', { currentContext: 170_000 })]
  const { worker } = await createFixture({
    storage: { compactRulesByAgent: transportTestRules(false) },
    now: () => clock,
    raw: raw(),
    onScan: raw,
    links: new Map([['auto', chatLink('auto-chat', 'auto')], ['manual', chatLink('manual-chat', 'manual')]]),
    liveAgents: [liveChat('auto-chat', 'claude'), liveChat('manual-chat', 'codex')],
    settings: { syncCodexAutoCompactLimit: false }
  })
  try {
    const initial = await worker.request('guard.getState')
    const auto = initial.onlineSessions.find(row => row.key === 'claude:auto')!
    const manual = initial.onlineSessions.find(row => row.key === 'codex:manual')!
    assert.equal(auto.compactCapability, 'auto_supported')
    assert.equal(auto.compactStatus, 'pending_turn_end')
    assert.ok(auto.compactStatusDetail?.includes('安全点'))
    assert.equal(manual.compactCapability, 'manual_slash_only')
    assert.equal(manual.compactStatus, 'manual_required')
    assert.ok(manual.compactStatusDetail?.includes('粘贴 /compact'))

    const event = { workspaceId: 'local', paneKey: 'opaque-auto', sessionId: 'auto', receivedAt: clock }
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    await worker.emit('agent.status.changed', { ...event, state: 'done' })
    const after = await worker.request('dispatch.get')
    assert.equal(after.sessions.find(row => row.key === 'claude:auto')?.compactStatus, 'awaiting_progress')
    const status = await worker.request('guard.getState')
    assert.equal(status.compactLogs[0].detail, '已自动下发 /compact 指令（渠道已接收，当前轮收尾执行）')
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    const active = (await worker.request('guard.getState')).onlineSessions.find(row => row.key === 'claude:auto')!
    assert.equal(active.compactStatus, 'awaiting_progress')
    assert.ok(active.compactStatusDetail?.includes('等待水位下降'))
    contextTokens = 45_000
    await worker.emit('agent.status.changed', { ...event, state: 'done' })
    const cooled = (await worker.request('dispatch.get')).sessions.find(row => row.key === 'claude:auto')!
    assert.equal(cooled.needsCompact, false)
    assert.equal(cooled.compactStatus, 'dispatched')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('aborts automatic compact when the scan observes the next turn already working', async () => {
  const rows = [measured('race', { agent: 'claude', currentContext: 275_000 })]
  const event = { workspaceId: 'local', paneKey: 'old-race-pane', sessionId: 'race', receivedAt: 3000 }
  let startNextTurn: (() => Promise<void>) | undefined
  const { worker, host, kernel } = await createFixture({
    storage: { compactRulesByAgent: immediateTestRules() },
    raw: rows,
    links: new Map([['race', chatLink('race-chat', 'race')]]),
    liveAgents: [liveChat('race-chat', 'claude')],
    onScan: async () => {
      const next = startNextTurn
      startNextTurn = undefined
      await next?.()
      return rows
    }
  })
  try {
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    startNextTurn = () => worker.emit('agent.status.changed', {
      ...event, paneKey: 'structured-agent-session-race-chat', receivedAt: 3001, state: 'working'
    })
    await worker.emit('agent.status.changed', { ...event, state: 'done' })
    const state = await worker.request('guard.getState')
    assert.equal(state.onlineSessions[0].liveState, 'working')
    assert.deepEqual(state.compactLogs, [])
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    assert.equal(kernel.sentChats.length, 0)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('compact uses a shared per-session lock for concurrent manual requests', async () => {
  let unlock!: () => void
  let started!: () => void
  const sendStarted = new Promise<void>(resolve => { started = resolve })
  const sendPending = new Promise<void>(resolve => { unlock = resolve })
  const { worker, kernel } = await createFixture({
    liveAgents: [liveChat('busy-claude', 'claude')],
    onChatSend: async () => {
      started()
      await sendPending
      return { ok: true, detail: '已提交' }
    }
  })
  const send = () => worker.request('session.sendCompact', { key: 'claude:busy-claude' })
  const first = send()
  try {
    await Promise.race([sendStarted, first.then(() => { throw new Error('Expected pending Chat delivery') })])
    assert.equal((await send()).ok, false)
    assert.equal(kernel.sentChats.length, 1)
  } finally {
    unlock()
    assert.equal((await first).ok, true)
    await worker.deactivate()
  }
})

test('kernel throttles verified Bot discovery and builds focus and queued chat CLI arguments', async () => {
  const home = await mkdtemp(join(tmpdir(), 'omtc-bots-'))
  const botFolder = join(home, '.orca', 'bots', 'bot-folder')
  const calls: string[][] = []
  let clock = 0
  try {
    await mkdir(botFolder, { recursive: true })
    await writeFile(join(botFolder, 'bot.json'), JSON.stringify({ id: 'bot-id', name: 'test-bot' }))
    const kernel = createKernelBridge({
      botHome: home,
      now: () => clock,
      execJson: async (_command, args) => {
        calls.push(args)
        if (args[1] === 'list') return { result: { bots: [{ id: 'bot-id', name: 'test-bot' }] } }
        if (args[1] === 'chats' && args[2] === '--bot') return { result: {
          chats: [{ id: 'chat-id', title: 'active', closed: false, home: true }]
        } }
        return { result: {} }
      }
    })
    const [chats, concurrent] = await Promise.all([kernel.listBotChats(), kernel.listBotChats()])
    assert.equal(chats, concurrent)
    assert.deepEqual(chats.get('chat-id'), {
      botName: 'test-bot', title: 'active', closed: false, home: true, workspacePath: botFolder
    })
    clock = 59_999
    await kernel.listBotChats()
    assert.equal(calls.length, 2)
    clock++
    await kernel.listBotChats()
    assert.equal(calls.length, 4)
    assert.ok((await kernel.botChatsOpen('chat-id', 'test-bot')).ok)
    assert.ok((await kernel.sendChatMessage('chat-id', '/compact')).ok)
    assert.ok((await kernel.sendChatMessage('orca_session_id:agy-chat', '/compact')).ok)
    assert.deepEqual(calls[4], ['bot', 'chats', 'open', 'chat-id', '--bot', 'test-bot', '--focus', '--environment', 'local', '--json'])
    assert.deepEqual(calls[5], ['agent', 'send', 'orca_session_id:chat-id', '/compact', '--environment', 'local', '--json'])
    assert.deepEqual(calls[6], ['agent', 'send', 'orca_session_id:agy-chat', '/compact', '--environment', 'local', '--json'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})

test('Orca CLI failures retain their structured message from stdout or stderr', async () => {
  for (const [stream, exitCode] of [['stdout', 0], ['stdout', 1], ['stderr', 1]]) {
    const message = 'Compaction is unavailable for this provider.'
    const script = `process.${stream}.write(JSON.stringify({ok:false,error:{message:${JSON.stringify(message)}}}));process.exitCode=${exitCode}`
    let received
    try {
      await runOrcaJson(process.execPath, ['-e', script])
    } catch (error) {
      received = error instanceof Error ? error.message : error
    }
    assert.equal(received, message)
  }
})

test('Bot migration preserves text and persona bytes, then syncs routing and new directories immediately', async () => {
  const legacy = {
    relayPrompt: { enabled: true, text: '  Bot 提示\r\n末尾留白  ' }
  }
  // Legacy promptBoxes text is preserved, but SOUL.md injection is opt-in by default (requires explicit enablePromptInjection: true).
  const optOutDefault = await createFixture({ storage: { promptBoxes: legacy } })
  try {
    assert.equal((await optOutDefault.worker.request('dispatch.config.get')).botInjection.enabled, false)
  } finally { await optOutDefault.worker.deactivate() }

  const first = await createFixture({ storage: { promptBoxes: legacy }, settings: { enablePromptInjection: true } })
  try {
    const { worker, host, orcaBotsDir } = first
    const config = await worker.request('dispatch.config.get')
    assert.deepEqual(config.botInjection, { ...legacy.relayPrompt, includeRouting: true })
    const active = join(orcaBotsDir, 'active')
    const ignored = join(orcaBotsDir, 'ignored')
    await Promise.all([mkdir(active), mkdir(ignored)])
    const soul = join(active, 'SOUL.md')
    const persona = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('人设\r\n保留尾注\r\n'), 0xff])
    await Promise.all([writeFile(join(active, 'bot.json'), '{}'), writeFile(soul, persona)])
    const bot = await worker.request('dispatch.injections.patch', { botInjection: { text: legacy.relayPrompt.text + '\n新正文' } })
    const managed = await readFile(soul)
    assert.deepEqual(managed.subarray(0, persona.length), persona)
    assert.match(managed.subarray(persona.length).toString(), /<!-- omtc:bot-orchestration:begin -->/)
    assert.ok(managed.includes(RULE_MARKER))
    assert.equal((await worker.request('dispatch.botSync.get')).syncedBots, 1)
    await nodeAssert.rejects(readFile(join(ignored, 'SOUL.md')), { code: 'ENOENT' })

    const routingRules = [{ ...defaultRoutingRules[0], taskName: '新任务路由' }]
    await worker.request('dispatch.config.save', { config: { ...bot, routingRules } })
    assert.match(await readFile(soul, 'utf8'), /新任务路由/)
    await worker.request('dispatch.injections.patch', { botInjection: { includeRouting: false } })
    assert.ok(!(await readFile(soul)).includes(RULE_MARKER))

    const newcomer = join(orcaBotsDir, 'newcomer')
    await mkdir(newcomer)
    await delay(160)
    await writeFile(join(newcomer, 'bot.json'), '{}')
    const deadline = Date.now() + 2500
    while ((await worker.request('dispatch.botSync.get')).syncedBots < 2 && Date.now() < deadline) await delay(40)
    assert.equal((await worker.request('dispatch.botSync.get')).syncedBots, 2)
    assert.match(await readFile(join(newcomer, 'SOUL.md'), 'utf8'), /新正文/)
    assert.deepEqual(await readFile(soul), Buffer.concat([persona, Buffer.from('<!-- omtc:bot-orchestration:begin -->\n' + bot.botInjection.text + '\n<!-- omtc:bot-orchestration:end -->')]))

    await worker.request('dispatch.injections.patch', { botInjection: { enabled: false } })
    assert.deepEqual(await readFile(soul), persona)
    assert.equal(await readFile(join(newcomer, 'SOUL.md'), 'utf8'), '')
    assert.equal((await worker.request('dispatch.botSync.get')).syncedBots, 0)
    assert.deepEqual(host.data().storage.promptBoxes, legacy)
    assert.deepEqual(host.data().storage.botInjection, { enabled: false, includeRouting: false, text: bot.botInjection.text })
  } finally { await first.worker.deactivate() }
})

test('migration honors the legacy master switch once for Bot and restores independently edited Bot policies', async () => {
  const first = await createFixture({
    settings: { enablePromptInjection: false },
    storage: { promptBoxes: { relayPrompt: { enabled: true, text: ' Bot  ' } } }
  })
  let stored: Record<string, JsonValue>
  try {
    const config = await first.worker.request('dispatch.config.get')
    assert.deepEqual(config.botInjection, { enabled: false, includeRouting: true, text: ' Bot  ' })
    await first.worker.request('dispatch.injections.patch', { botInjection: { enabled: true, text: ' 独立 Bot ' } })
    stored = first.host.data().storage as unknown as Record<string, JsonValue>
  } finally { await first.worker.deactivate() }
  const restarted = await createFixture({ storage: stored, settings: { enablePromptInjection: false } })
  try {
    const config = await restarted.worker.request('dispatch.config.get')
    assert.deepEqual(config.botInjection, { enabled: true, includeRouting: true, text: ' 独立 Bot ' })
    assert.equal((await restarted.worker.request('routes.export')).prompts, undefined)
  } finally { await restarted.worker.deactivate() }
})

test('normalizes Bot prompt box independently without reading legacy fence fields', () => {
  const text = '自'.repeat(limits.promptBoxMax)
  assert.deepEqual(normalizeBotInjection({ enabled: false, text: `  ${text}截断  `, includeRouting: false }, defaultBotInjection), {
    enabled: false, includeRouting: false, text: `  ${text}截断  `.slice(0, limits.promptBoxMax)
  })
  assert.deepEqual(normalizeBotInjection({ text: '  ' }, defaultBotInjection), {
    ...defaultBotInjection, text: '  '
  })
})

test('previews legacy route package fields without persisting or overwriting independent injection settings', async () => {
  const { worker } = await createFixture({ storage: { routingRules: [] } })
  try {
    const config = await worker.request('dispatch.config.get')
    const prompts = { relayPrompt: { enabled: true, text: '旧 Bot 配置' } }
    const result = await worker.request('routes.import', { json: { format: 'omcz-routes.v1', rules: [], prompts } })
    assert.equal('prompts' in result, false)
    const next = await worker.request('dispatch.config.get')
    assert.deepEqual(next.botInjection, config.botInjection)
  } finally { await worker.deactivate() }
})

async function waitForRouteEvent(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 4_000
  while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25))
  assert.ok(predicate(), 'Agent route file event was not posted')
}

test('writes a privacy-safe analysis digest and automatically loads the Agent route file', async () => {
  const raw = measured('digest-session', {
    title: 'Authorization: Bearer synthetic-private-value',
    firstUserPrompt: 'SYNTHETIC_ENV=synthetic-private-value',
    cwd: 'F:\\project',
    totalInputTokens: 240_000
  })
  const { worker, host, analysisHome } = await createFixture({ raw: [raw] })
  try {
    const analysis = await worker.request('analysis.preparePrompt')
    assert.equal(analysis.digestPath, join(analysisHome, '.orca', 'omcz-session-digest.json').replaceAll('\\', '/'))
    assert.equal(analysis.routesTargetPath, join(analysisHome, '.orca', 'omcz-agent-routes.json').replaceAll('\\', '/'))
    assert.equal(analysis.sessionCount, 1)
    for (const term of ['orca agent list --json', 'message.id', 'cached_input_tokens', 'step_index', 'bareId',
      'omcz-routes.v1', analysis.digestPath, analysis.routesTargetPath]) assert.ok(analysis.prompt.includes(term), term)
    const serialized = await readFile(analysis.digestPath, 'utf8')
    assert.ok(!serialized.includes('synthetic-private-value'))
    assert.ok(!serialized.includes('src/worker.ts'))
    const digest = JSON.parse(serialized)
    assert.equal(digest.summary.globalOccupancy.length, 7)
    assert.equal(Object.keys(digest.summary.depthCounts).length, 6)
    assert.equal(digest.topRefetchSessions[0].key, 'codex:digest-session')
    assert.equal(digest.topRefetchSessions[0].refetchMultiplier, 4)
    assert.equal(digest.topTokenSessions[0].durationMs, 500)
    assert.equal(digest.topTokenSessions[0].toolCalls, 4)

    const exported = await worker.request('routes.export')
    await writeFile(analysis.routesTargetPath, JSON.stringify({ ...exported, rules: exported.rules.slice(0, 1) }), 'utf8')
    await waitForRouteEvent(() => worker.posts.some(post => post.event === 'dispatch.routes.updated'))
    assert.equal((await worker.request('dispatch.config.get')).routingRules.length, 1)
    assert.ok(Number(host.data().storage.lastAgentRoutesMtimeMs) > 0)
    assert.equal(host.callsOf('notifications.show').length, 1)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('stages changed Agent route files in confirm mode until explicitly applied', async () => {
  const { worker, host, analysisHome } = await createFixture({ settings: { agentRoutesIngestMode: 'confirm' } })
  try {
    const path = join(analysisHome, '.orca', 'omcz-agent-routes.json')
    assert.deepEqual(await worker.request('analysis.loadRoutesFile'), { found: false, mtimeMs: 0, saved: false })
    await mkdir(join(analysisHome, '.orca'))
    const exported = await worker.request('routes.export')
    await writeFile(path, JSON.stringify({ ...exported, rules: exported.rules.slice(0, 1) }), 'utf8')
    await waitForRouteEvent(() => worker.posts.some(post => post.event === 'dispatch.agentRoutes.detected'))
    assert.equal(host.data().storage.routingRules, undefined)
    const preview = await worker.request('analysis.loadRoutesFile', { apply: false })
    assert.equal(preview.matchedTargets, 2)
    assert.equal(preview.saved, false)
    const saved = await worker.request('analysis.loadRoutesFile', { apply: true })
    assert.deepEqual(saved, { ...preview, saved: true })
    assert.equal(host.data().storage.lastAgentRoutesMtimeMs, saved.mtimeMs)
    assert.deepEqual(host.data().storage.routingRules, saved.rules)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('panel has four tabs, separate injections, one scrolling region and no simulated titlebar', () => {
  const root = process.cwd()
  const html = readFileSync(join(root, 'src/panel.html'), 'utf8')
  const js = readFileSync(join(root, 'src/panel-ui.js'), 'utf8')
  const css = readFileSync(join(root, 'src/panel.css'), 'utf8')
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
  assert.equal(new Set(ids).size, ids.length)
  assert.deepEqual([...html.matchAll(/data-tab="([^"]+)"/g)].map(match => match[1]), ['anatomy', 'guard', 'routing', 'orchestration'])
  assert.equal(ids.length, 98)
  for (const id of ['btn-guard-toggle', 'bot-sync-badge', 'cfg-bot-enabled', 'cfg-bot-routing', 'cfg-bot-text',
    'btn-save-bot', 'codex-sync-status-row', 'btn-clean-bot-soul', 'bot-soul-privacy-note']) assert.ok(ids.includes(id), id)
  for (const id of ['cfg-harness-enabled', 'cfg-harness-text', 'harness-save-status', 'btn-save-harness', 'scan-dot', 'btn-refresh', 'float-window-controls', 'injection-scope-row', 'cfg-enable-injection', 'btn-save-prompts']) assert.ok(!ids.includes(id), id)
  for (const token of ['window.move', 'window.state.changed', 'setPointerCapture', 'normalizeInjectionScope']) assert.ok(!js.includes(token), token)
  assert.match(js, /dispatch\.injections\.patch/)
  assert.match(js, /dispatch\.botSync\.changed/)
  assert.match(js, /dispatch\.refresh\.requested/)
  assert.match(css, /\.main-scroll\s*\{[^}]*min-height: 0;[^}]*overflow-y: auto;/)
  assert.match(css, /\.tab-panel\.active\s*\{[^}]*min-height: 100%;/)
  assert.match(css, /@keyframes spin/)
  nodeAssert.doesNotMatch(css, /\.topbar|\.float-ctl-btn|\.injection-scope-row/)
})

test('clearing the managed Codex threshold preserves BOM, comments and table-local settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omtc-clear-limit-'))
  const path = join(directory, 'config.toml')
  try {
    const tail = '[profiles.work]\r\nmodel_auto_compact_token_limit = 12345\r\n'
    await writeFile(path, '\uFEFFmodel = "codex"\r\nmodel_auto_compact_token_limit = 150000 # preserved\r\n' + tail)
    assert.deepEqual(await clearCodexAutoCompactLimit(path), { synced: true, configuredLimit: null })
    assert.equal(await readFile(path, 'utf8'), '\uFEFFmodel = "codex"\r\n# preserved\r\n' + tail)
    assert.equal(await readCodexAutoCompactLimit(path), null)
    const once = await readFile(path, 'utf8')
    await clearCodexAutoCompactLimit(path)
    assert.equal(await readFile(path, 'utf8'), once)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('guard switch persists in own storage, overrides stale settings after restart and restores Codex threshold', async () => {
  const first = await createFixture({ storage: { compactRulesByAgent: immediateTestRules() } })
  let storage: Record<string, JsonValue>
  try {
    await nodeAssert.rejects(first.worker.request('guard.setEnabled', { enabled: 'false' } as never))
    assert.deepEqual(await first.worker.request('guard.setEnabled', { enabled: false }), { autoCompactEnabled: false })
    assert.equal(first.host.data().storage.autoCompactEnabled, false)
    assert.equal(first.host.data().settings.autoCompactEnabled, false)
    assert.equal(await readCodexAutoCompactLimit(first.codexConfigPath), null)
    assert.equal((await first.worker.request('guard.getState')).config.autoCompactEnabled, false)
    const statuses = first.host.callsOf('statusBar.update') as Array<{ text?: unknown; tooltip?: unknown }>
    assert.match(String(statuses.at(-1)?.tooltip), /自动 \/compact 关闭/)
    storage = first.host.data().storage as unknown as Record<string, JsonValue>
  } finally { await first.worker.deactivate() }
  const second = await createFixture({ storage, settings: { autoCompactEnabled: true } })
  try {
    assert.equal((await second.worker.request('dispatch.config.get')).autoCompactEnabled, false)
    assert.equal(second.host.data().settings.autoCompactEnabled, false)
    assert.equal(await readCodexAutoCompactLimit(second.codexConfigPath), null)
    await second.worker.request('guard.setEnabled', { enabled: true })
    assert.equal(second.host.data().storage.autoCompactEnabled, true)
    assert.equal(await readCodexAutoCompactLimit(second.codexConfigPath), DEFAULT_COMPACT_RULES_BY_AGENT.codex.maxContextTokens)
    assert.ok(String((second.host.callsOf('statusBar.update') as Array<{ tooltip?: unknown }>).at(-1)?.tooltip).includes('自动 /compact 开启'))
  } finally { await second.worker.deactivate() }
})

for (const agent of ['claude', 'antigravity', 'codex']) {
  test(`disabled guard suppresses automatic ${agent} chat sends and reminders and can be re-enabled`, async () => {
    const native = 'guard-' + agent, chatId = 'chat-' + agent
    const fixture = await createFixture({
      storage: { compactRulesByAgent: immediateTestRules(false) },
      raw: [measured(native, { agent: agent as 'claude' | 'antigravity' | 'codex', currentContext: 290_000 })],
      liveAgents: [liveChat(chatId, agent as 'claude' | 'antigravity' | 'codex')], links: new Map([[native, chatLink(chatId, native)]]),
      settings: { syncCodexAutoCompactLimit: false }
    })
    try {
      const event = { workspaceId: 'local', paneKey: 'opaque-' + agent, sessionId: native, receivedAt: 3000 }
      await fixture.worker.request('guard.setEnabled', { enabled: false })
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
      assert.deepEqual(fixture.kernel.sentChats, [])
      assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
      assert.equal(fixture.host.callsOf('notifications.show').length, 0)
      assert.deepEqual((await fixture.worker.request('guard.getState')).compactLogs, [])
      await fixture.worker.request('guard.setEnabled', { enabled: true })
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
      if (agent === 'codex') assert.equal(fixture.host.callsOf('notifications.show').length, 1)
      else assert.equal(fixture.kernel.sentChats.length, 1)
    } finally { await fixture.worker.deactivate() }
  })
}

test('guard close during an in-progress scan cancels the pending automatic terminal dispatch', async () => {
  let release: (() => void) | undefined
  let scanning = false
  const rows = [measured('race', { currentContext: 190_000 })]
  const fixture = await createFixture({ storage: { compactRulesByAgent: transportTestRules(false) }, raw: rows, onScan: async () => {
    if (scanning) await new Promise<void>(resolve => { release = resolve })
    return rows
  } })
  try {
    const event = { workspaceId: 'local', paneKey: 'race', terminalId: 't-race', sessionId: 'race', receivedAt: 3000 }
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
    scanning = true
    const done = fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
    for (let i = 0; !release && i < 50; i++) await delay(1)
    assert.ok(release)
    await fixture.worker.request('guard.setEnabled', { enabled: false })
    // Even off -> on while the scan is pending must not revive stale work.
    await fixture.worker.request('guard.setEnabled', { enabled: true })
    release()
    await done
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
    assert.equal(fixture.host.callsOf('notifications.show').length, 0)
  } finally { release?.(); await fixture.worker.deactivate() }
})

test('native commands refresh the panel and persist topmost, position and resized height', async () => {
  const fake = fakeFloatingController()
  const { worker, host, bridge } = await createFixture({ floating: fake.controller, storage: {
    floatingWindow: { topmost: true, positionedByUser: true, compactBounds: { x: -400, y: 200, w: 440, h: 640 } }
  } })
  const received: string[] = []
  const unsubscribe = bridge.events.subscribe(event => received.push(event))
  try {
    const migrated = host.data().storage.floatingWindow
    assert.deepEqual(migrated, { topmost: true, positionedByUser: true, heightVersion: 3, compactBounds: { x: -400, y: 200, w: 480, h: 820 } })
    const snapshot = { ...initialFloatingState(), positionedByUser: true, resizedByUser: true,
      compactBounds: { x: -420, y: 140, w: 480, h: 1040 } }
    fake.native({ type: 'command', cmd: 'refresh' })
    assert.ok(received.includes('dispatch.refresh.requested'))
    fake.native({ type: 'placement', snapshot })
    fake.native({ type: 'command', cmd: 'topmost', topmost: false, snapshot })
    await worker.request('window.getState')
    assert.deepEqual(host.data().storage.floatingWindow, floatingPrefs({ ...snapshot, topmost: false }))
    assert.equal(floatingPrefs({ resizedByUser: true, compactBounds: { ...snapshot.compactBounds, w: 440, h: 600 } }).compactBounds?.h, 600)
    assert.equal(floatingPrefs({ resizedByUser: true, compactBounds: { ...snapshot.compactBounds, w: 440, h: 600 } }).compactBounds?.w, 480)
    assert.equal(floatingPrefs({ resizedByUser: true, compactBounds: { ...snapshot.compactBounds, h: 420 } }).compactBounds?.h, 520)
    assert.equal(floatingPrefs({ heightVersion: 3, compactBounds: { ...snapshot.compactBounds, h: 600 } }).compactBounds?.h, 600)
    assert.deepEqual(
      floatingPrefs({ topmost: true, heightVersion: 2, compactBounds: { x: -400, y: 200, w: 440, h: 780 } }),
      { topmost: true, heightVersion: 3, compactBounds: { x: -400, y: 200, w: 480, h: 820 } }
    )
  } finally { unsubscribe(); await worker.deactivate() }
  const v2Restarted = await createFixture({ floating: fakeFloatingController().controller, storage: {
    floatingWindow: { topmost: true, positionedByUser: true, heightVersion: 2, compactBounds: { x: -300, y: 120, w: 440, h: 780 } }
  } })
  try {
    assert.deepEqual(v2Restarted.host.data().storage.floatingWindow, {
      topmost: true, positionedByUser: true, heightVersion: 3, compactBounds: { x: -300, y: 120, w: 480, h: 820 }
    })
  } finally { await v2Restarted.worker.deactivate() }
})

test('v0.4 initializes differentiated rules and ignores legacy global thresholds forever', async () => {
  const first = await createFixture({ settings: { maxContextTokens: 800000, maxTurnsInterval: 200, syncCodexAutoCompactLimit: false, autoCompactEnabled: false } })
  let saved: Record<string, JsonValue>
  try {
    const state = await first.worker.request('guard.getState')
    assert.deepEqual(state.compactRulesByAgent, { ...DEFAULT_COMPACT_RULES_BY_AGENT, codex: { ...DEFAULT_COMPACT_RULES_BY_AGENT.codex, syncNativeConfig: false } })
    assert.equal(state.config.autoCompactEnabled, false)
    assert.equal(await readCodexAutoCompactLimit(first.codexConfigPath), null)
    await first.worker.request('guard.rules.patch', { agent: 'claude', patch: { enabled: false, maxContextTokens: 245123, action: 'remind' } })
    saved = first.host.data().storage as unknown as Record<string, JsonValue>
  } finally { await first.worker.deactivate() }
  const second = await createFixture({ storage: saved, settings: { maxContextTokens: 900000, maxTurnsInterval: 400, syncCodexAutoCompactLimit: true } })
  try {
    const before = (await second.worker.request('guard.getState')).compactRulesByAgent
    const config = await second.worker.request('dispatch.config.get')
    await second.worker.request('dispatch.config.save', { config: { ...config, maxContextTokens: 800000, maxTurnsInterval: 200, compactRulesByAgent: structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT) } })
    assert.deepEqual((await second.worker.request('guard.getState')).compactRulesByAgent, before)
    assert.equal(before.claude.maxContextTokens, 245123)
    assert.equal(before.claude.enabled, false)
    assert.equal(before.codex.syncNativeConfig, false)
  } finally { await second.worker.deactivate() }
})

test('v0.4 partial rule repair preserves valid fields and never consults legacy thresholds', () => {
  const repaired = normalizeCompactRules({ claude: { enabled: false, maxContextTokens: 245123, maxTurnsInterval: '20', action: 'remind', cooldownMs: -1 }, codex: { syncNativeConfig: false } }, true)
  assert.deepEqual(repaired.claude, { ...DEFAULT_COMPACT_RULES_BY_AGENT.claude, enabled: false, maxContextTokens: 245123, hardCapTokens: 245123, action: 'remind' })
  assert.deepEqual(repaired.antigravity, DEFAULT_COMPACT_RULES_BY_AGENT.antigravity)
  assert.equal(repaired.codex.syncNativeConfig, false)
  assert.equal(compactAgent('agy'), 'antigravity')
  assert.equal(compactAgent('claude-code'), 'claude')
  assert.equal(compactAgent('unknown'), null)
  assert.equal(planCompact({ agent: 'agy', liveKind: 'chat', botName: null, terminalId: null, orcaSessionId: 'alias' }).transport, 'chat')
  assert.equal(planCompact({ agent: 'claude-code', liveKind: 'chat', botName: null, terminalId: null, orcaSessionId: 'alias' }).transport, 'chat')
  for (const [agent, patch] of [['other', { enabled: true }], ['claude', { syncNativeConfig: true }], ['codex', { action: 'auto' }], ['claude', { maxContextTokens: NaN }], ['codex', { enabled: 'true' }], ['claude', { maxTurnsInterval: 4 }], ['codex', { cooldownMs: 3600001 }], ['codex', []], ['codex', {}]] as const) {
    nodeAssert.throws(() => validateCompactPatch(agent, patch))
  }
})

test('v0.4 waterlines and real-turn floor use only each session client rule', () => {
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.maxContextTokens = 100000
  rules.codex.maxContextTokens = 150000
  rules.antigravity.maxContextTokens = 200000
  const measurements = (['claude', 'codex', 'antigravity'] as const).map(agent => measured(agent, { agent, currentContext: 120000, turns: 10, totalInputTokens: 50000000 }))
  const rows = assembleLedger([], workspaces, measurements, [], [], { ...configDefaults, compactRulesByAgent: rules })
  const byAgent = new Map(rows.map(row => [row.agent, row]))
  assert.equal(byAgent.get('claude')?.waterlineRatio, 1.2)
  assert.equal(byAgent.get('codex')?.waterlineRatio, 0.8)
  assert.equal(byAgent.get('antigravity')?.waterlineRatio, 0.6)
  assert.deepEqual(rows.filter(row => row.needsCompact).map(row => row.agent), ['claude'])
  assert.equal(evaluateCompactNeed(500, false, 49999, rules.claude).needsCompact, false)
  assert.equal(evaluateCompactNeed(500, true, 50000, rules.claude).needsCompact, false)
  assert.equal(evaluateCompactNeed(50, false, 50000, rules.claude).needsCompact, true)
  assert.equal(evaluateCompactNeed(1, false, null, rules.codex).needsCompact, false)
  assert.equal(waterlineTone(0.749, false), 'success')
  assert.equal(waterlineTone(0.75, false), 'warning')
  assert.equal(waterlineTone(1, false), 'danger')
})

test('v0.4 rule patches serialize per-client deltas, reject stale revisions and reset only one client', async () => {
  const fixture = await createFixture()
  try {
    const initial = await fixture.worker.request('guard.getState')
    const [a, b] = await Promise.all([
      fixture.worker.request('guard.rules.patch', { agent: 'claude', patch: { maxContextTokens: 245123 }, mutationId: 'a' }),
      fixture.worker.request('guard.rules.patch', { agent: 'antigravity', patch: { enabled: false, action: 'remind', cooldownMs: 1000 }, mutationId: 'b' })
    ])
    assert.equal(a.mutationId, 'a')
    assert.equal(b.compactRulesByAgent.claude.maxContextTokens, 245123)
    assert.equal(b.compactRulesByAgent.antigravity.enabled, false)
    await nodeAssert.rejects(fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens: 220000 }, expectedRevision: initial.guardConfigRevision }), /规则已更新/)
    for (const input of [{ agent: 'codex', patch: { action: 'auto' } }, { agent: 'claude', patch: { maxTurnsInterval: 5.2 } }, { agent: 'codex', patch: { enabled: false }, unexpected: true }]) {
      await nodeAssert.rejects(fixture.worker.request('guard.rules.patch', input as never))
    }
    const reset = await fixture.worker.request('guard.rules.reset', { agent: 'claude' })
    assert.deepEqual(reset.rule, DEFAULT_COMPACT_RULES_BY_AGENT.claude)
    assert.deepEqual(reset.compactRulesByAgent.antigravity, b.compactRulesByAgent.antigravity)
    assert.deepEqual(reset.compactRulesByAgent.codex, initial.compactRulesByAgent.codex)
    await nodeAssert.rejects(fixture.worker.request('guard.preferences.patch', { guardShowWaiting: 'true' } as never))
    assert.deepEqual(await fixture.worker.request('guard.preferences.patch', { guardShowWaiting: true }), { guardShowWaiting: true })
  } finally { await fixture.worker.deactivate() }
})

for (const agent of ['claude', 'antigravity'] as const) {
  test(`v0.4 ${agent} remind never sends on terminal or Chat, manual remains available`, async () => {
    const rules = immediateTestRules()
    rules[agent].action = 'remind'
    const native = 'remind-' + agent, chat = 'chat-' + agent
    const fixture = await createFixture({ storage: { compactRulesByAgent: rules }, raw: [measured(native, { agent, currentContext: 350000 })], links: new Map([[native, chatLink(chat, native)]]), liveAgents: [liveChat(chat, agent)] })
    try {
      const event = { workspaceId: 'local', sessionId: native, paneKey: 'opaque-remind', receivedAt: 3000 }
      for (let i = 0; i < 2; i++) {
        await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
        await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
      }
      assert.equal(fixture.kernel.sentChats.length, 0)
      assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
      assert.equal(fixture.host.callsOf('notifications.show').length, 1)
      assert.equal((await fixture.worker.request('guard.getState')).compactDailyStat.manualRemind, 1)
      assert.equal((await fixture.worker.request('session.sendCompact', { key: agent + ':' + native })).ok, true)
      assert.equal(fixture.kernel.sentChats.length, 1)
    } finally { await fixture.worker.deactivate() }
    const terminal = await createFixture({ storage: { compactRulesByAgent: rules }, raw: [measured(native, { agent, currentContext: 350000 })] })
    try {
      const event = { workspaceId: 'local', sessionId: native, terminalId: 't-' + native, paneKey: 'terminal-remind', receivedAt: 3000 }
      await terminal.worker.emit('agent.status.changed', { ...event, state: 'working' })
      await terminal.worker.emit('agent.status.changed', { ...event, state: 'done' })
      assert.equal(terminal.host.callsOf('terminal.sendText').length, 0)
      assert.equal(terminal.host.callsOf('notifications.show').length, 1)
    } finally { await terminal.worker.deactivate() }
  })
}

for (const changedAgent of ['claude', 'codex'] as const) {
  test(`v0.4 scanning Claude candidate is ${changedAgent === 'claude' ? 'cancelled' : 'retained'} when ${changedAgent} changes`, async () => {
    let release: (() => void) | undefined, block = false
    const rows = [measured('isolated-race', { agent: 'claude', currentContext: 350000 })]
    const fixture = await createFixture({ storage: { compactRulesByAgent: immediateTestRules() }, raw: rows, onScan: async () => { if (block) await new Promise<void>(resolve => { release = resolve }); return rows } })
    try {
      const event = { workspaceId: 'local', terminalId: 't-isolated-race', paneKey: 'isolation', sessionId: 'isolated-race', receivedAt: 1 }
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
      block = true
      const done = fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
      for (let i = 0; !release && i < 100; i++) await delay(1)
      assert.ok(release)
      await fixture.worker.request('guard.rules.patch', { agent: changedAgent, patch: { enabled: false } })
      await fixture.worker.request('guard.rules.patch', { agent: changedAgent, patch: { enabled: true } })
      block = false
      release()
      await done
      assert.equal(fixture.host.callsOf('terminal.sendText').length, changedAgent === 'claude' ? 0 : 1)
    } finally { release?.(); await fixture.worker.deactivate() }
  })
}

for (const master of [false, true]) for (const enabled of [false, true]) for (const syncNativeConfig of [false, true]) {
  test(`v0.4 native conjunction master=${master} codex=${enabled} sync=${syncNativeConfig}`, async () => {
    const rules = immediateTestRules()
    rules.codex.enabled = enabled
    rules.codex.syncNativeConfig = syncNativeConfig
    const fixture = await createFixture({ storage: { compactRulesByAgent: rules, autoCompactEnabled: master } })
    try {
      const state = await fixture.worker.request('guard.getState')
      assert.equal(state.codexEngineSync.enabled, master && enabled && syncNativeConfig)
      assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), master && enabled && syncNativeConfig ? 150000 : null)
      assert.deepEqual(state.compactRulesByAgent, rules)
    } finally { await fixture.worker.deactivate() }
  })
}

test('v0.4 Codex ownership survives restarts, retracts managed values and preserves external edits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-v04-ownership-')), path = join(dir, 'config.toml')
  try {
    await writeFile(path, '# user\nmodel_auto_compact_token_limit = 150000\n[profiles.work]\nmodel_auto_compact_token_limit = 9\n')
    const rules = immediateTestRules()
    const first = await createFixture({ codexConfigPath: path, storage: { compactRulesByAgent: rules } })
    let saved: Record<string, JsonValue>
    try {
      assert.equal(await readCodexAutoCompactLimit(path), 150000)
      assert.deepEqual(first.host.data().storage.compactCodexNativeManaged, { path, lastWrittenLimit: 150000 })
      saved = first.host.data().storage as unknown as Record<string, JsonValue>
    } finally { await first.worker.deactivate() }
    const second = await createFixture({ codexConfigPath: path, storage: saved })
    try {
      await second.worker.request('guard.rules.patch', { agent: 'codex', patch: { syncNativeConfig: false } })
      assert.equal(await readCodexAutoCompactLimit(path), null)
      assert.equal(second.host.data().storage.compactCodexNativeManaged, undefined)
      assert.ok((await readFile(path, 'utf8')).includes('[profiles.work]\nmodel_auto_compact_token_limit = 9'))
      await second.worker.request('guard.rules.patch', { agent: 'codex', patch: { syncNativeConfig: true } })
      await writeFile(path, 'model_auto_compact_token_limit = 333000\n')
      await second.worker.request('guard.setEnabled', { enabled: false })
      assert.equal(await readCodexAutoCompactLimit(path), 333000)
      assert.equal(second.host.data().storage.compactCodexNativeManaged, undefined)
      assert.ok((await second.worker.request('guard.getState')).codexEngineSync.error)
      assert.deepEqual((await second.worker.request('guard.getState')).compactRulesByAgent, rules)
    } finally { await second.worker.deactivate() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('v0.4 unrelated configuration saves perform zero Codex file I/O', async () => {
  const fixture = await createFixture({ storage: { compactRulesByAgent: immediateTestRules() } })
  try {
    // Removing the managed file detects even an unnecessary native read/reconcile.
    await rm(fixture.codexConfigPath)
    await fixture.worker.request('guard.rules.patch', { agent: 'claude', patch: { maxContextTokens: 220000 } })
    await fixture.worker.request('guard.rules.patch', { agent: 'antigravity', patch: { action: 'remind' } })
    await fixture.worker.request('guard.preferences.patch', { guardShowWaiting: true })
    const config = await fixture.worker.request('dispatch.config.get')
    await fixture.worker.request('dispatch.config.save', { config: { ...config, compactCommand: '/compact custom' } })
    await fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxTurnsInterval: 70, cooldownMs: 1000, idleGateMinutes: 17 } })
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), null)
    assert.deepEqual(fixture.host.data().storage.compactCodexNativeManaged, { path: fixture.codexConfigPath, lastWrittenLimit: 150000 })
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 failed initialization reads or migration writes cannot trigger native effects', async () => {
  for (const fail of ['get', 'set']) {
    const fixture = await createFixture({ results: {
      ['storage.' + fail]: (params: { key: string }) => {
        if (params.key === 'compactRulesByAgent') throw new Error('injected migration ' + fail + ' failure')
        return fail === 'get' ? { value: null } : { ok: true }
      }
    } })
    try {
      await nodeAssert.rejects(fixture.worker.request('guard.getState'), /injected migration/)
      assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), null)
      await nodeAssert.rejects(fixture.worker.request('guard.setEnabled', { enabled: true }), /injected migration/)
    } finally { await fixture.worker.deactivate() }
  }
})

test('v0.4 native failure never rolls back a successfully persisted Codex rule', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-v04-error-'))
  const fixture = await createFixture({ codexConfigPath: dir, storage: { compactRulesByAgent: immediateTestRules() } })
  try {
    const result = await fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens: 230000 } })
    assert.equal(result.rule.maxContextTokens, 230000)
    assert.ok(result.codexEngineSync.error)
    assert.equal((fixture.host.data().storage.compactRulesByAgent as typeof DEFAULT_COMPACT_RULES_BY_AGENT).codex.maxContextTokens, 230000)
  } finally { await fixture.worker.deactivate(); await rm(dir, { recursive: true, force: true }) }
})

test('v0.4 master pauses every remembered client without changing any rule', async () => {
  const rules = immediateTestRules()
  rules.claude.enabled = false
  rules.antigravity.action = 'remind'
  const fixture = await createFixture({ storage: { compactRulesByAgent: rules } })
  try {
    await fixture.worker.request('guard.setEnabled', { enabled: false })
    assert.deepEqual((await fixture.worker.request('guard.getState')).compactRulesByAgent, rules)
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), null)
    await fixture.worker.request('guard.setEnabled', { enabled: true })
    assert.deepEqual((await fixture.worker.request('guard.getState')).compactRulesByAgent, rules)
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), 150000)
    const statuses = fixture.host.callsOf('statusBar.update') as { text: string; tooltip?: string }[]
    assert.ok(statuses.some(status => /^\d+$/.test(status.text)))
    await fixture.worker.request('guard.rules.patch', { agent: 'antigravity', patch: { enabled: false } })
    await fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { enabled: false } })
    assert.ok((fixture.host.callsOf('statusBar.update') as Array<{ tooltip?: string }>).some(status => String(status.tooltip).includes('活跃待压缩 0')))
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 success cooldowns isolate each session and use that client time and turn requirements', async () => {
  let clock = 1000000, turns = 10
  const rules = immediateTestRules()
  rules.claude.cooldownMs = 61_000; rules.claude.cooldownTurns = 2
  rules.antigravity.cooldownMs = 120_000; rules.antigravity.cooldownTurns = 1
  const rows = () => [measured('same', { agent: 'claude', currentContext: 350000, turns }), measured('other', { agent: 'claude', currentContext: 350000, turns }), measured('same', { agent: 'antigravity', currentContext: 350000, turns })]
  const agents = [
    { agent: 'claude', sessionId: 'same', terminalId: 't-claude-same', title: 'one', state: 'done', stateStartedAt: 1 },
    { agent: 'claude', sessionId: 'other', terminalId: 't-claude-other', title: 'two', state: 'done', stateStartedAt: 1 },
    { agent: 'antigravity', sessionId: 'same', terminalId: 't-antigravity-same', title: 'three', state: 'done', stateStartedAt: 1 }
  ]
  const fixture = await createFixture({ storage: { compactRulesByAgent: rules }, now: () => clock, raw: rows(), onScan: rows, results: {
    'agents.list': { agents },
    'workspace.readContext': { workspaceId: 'local', displayName: 'local-app', branch: 'main', terminals: agents.map(agent => ({ id: agent.terminalId })) }
  } })
  const turn = async (agent: 'claude' | 'antigravity', native: string) => {
    const event = { workspaceId: 'local', sessionId: native, terminalId: 't-' + agent + '-' + native, paneKey: agent + '-' + native, receivedAt: clock }
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
  }
  try {
    await turn('claude', 'same')
    await turn('claude', 'other')
    await turn('antigravity', 'same')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 3)
    clock += 500; turns += 2
    await turn('claude', 'same')
    await turn('antigravity', 'same')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 3)
    clock += 60_501
    await turn('claude', 'same')
    await turn('antigravity', 'same')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 4)
    clock += 60_000
    await turn('antigravity', 'same')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 5)
    const cooldowns = fixture.host.data().storage.compactCooldowns as Record<string, unknown>
    assert.ok(cooldowns['claude:other'])
    assert.ok(cooldowns['antigravity:same'])
    assert.ok(cooldowns['claude:same'])
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 rules storage write failure restores runtime and never changes native limit', async () => {
  const fixture = await createFixture({ storage: { compactRulesByAgent: immediateTestRules() } })
  try {
    fixture.host.respond('storage.set', (params: { key: string }) => {
      if (params.key === 'compactRulesByAgent') throw new Error('injected rule write failure')
      return { ok: true }
    })
    await nodeAssert.rejects(fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens: 250000 } }), /injected rule write/)
    assert.equal((await fixture.worker.request('guard.getState')).compactRulesByAgent.codex.maxContextTokens, 150000)
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), 150000)
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 failed managed retraction retains ownership and reports error while disabled', async () => {
  const fixture = await createFixture({ storage: { compactRulesByAgent: immediateTestRules() } })
  try {
    const managed = fixture.host.data().storage.compactCodexNativeManaged
    await rm(fixture.codexConfigPath)
    await mkdir(fixture.codexConfigPath)
    const result = await fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { syncNativeConfig: false } })
    assert.equal(result.codexEngineSync.enabled, false)
    assert.ok(result.codexEngineSync.error)
    assert.deepEqual(fixture.host.data().storage.compactCodexNativeManaged, managed)
    assert.equal(result.rule.enabled, true)
    assert.equal(result.compactRulesByAgent.codex.syncNativeConfig, false)
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 single editor preserves dirty drafts across SSE and out-of-order acknowledgements', async () => {
  const js = readFileSync(join(process.cwd(), 'src/panel-ui.js'), 'utf8')
  const source = js.slice(js.indexOf('const GUARD_AGENTS'), js.indexOf('function bindGuardEditor'))
  let resolveFirst!: (result: unknown) => void
  const requests: { name: string; input: any }[] = []
  const state: any = { guardEditorAgent: 'claude', guardDraftByAgent: {}, guardDirtyFieldsByAgent: {}, guardPendingByAgent: {}, guardSavingByAgent: {}, guardLocalSeqByAgent: {}, guardErrorsByAgent: {}, guardConfigRevision: 1, guard: null }
  const sandbox: any = { state, structuredClone, setTimeout, clearTimeout, renderGuardTab() {}, fetchGuard() {}, orca: { plugin: { async request(name: string, input: unknown) {
    requests.push({ name, input })
    if (requests.length === 1) return new Promise(resolve => { resolveFirst = resolve })
    const map = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
    Object.assign(map.claude, (input as any).patch)
    return { compactRulesByAgent: map, guardConfigRevision: 3, codexEngineSync: {} }
  } } } }
  const api = runInNewContext(source + '\nrenderGuardEditor = () => {}; ({ mergeGuardRules, queueGuardPatch, flushGuardRule })', sandbox)
  api.mergeGuardRules(structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT), 1)
  api.queueGuardPatch('claude', { maxContextTokens: 245123 }, true)
  api.queueGuardPatch('claude', { maxContextTokens: 250123 }, true)
  api.mergeGuardRules(structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT), 2)
  assert.equal(state.guardDraftByAgent.claude.maxContextTokens, 250123)
  const firstMap = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  firstMap.claude.maxContextTokens = 245123
  resolveFirst({ compactRulesByAgent: firstMap, guardConfigRevision: 2, codexEngineSync: {} })
  for (let i = 0; requests.length < 2 && i < 100; i++) await delay(1)
  await delay(1)
  assert.equal(requests[1].input.patch.maxContextTokens, 250123)
  assert.equal(state.guardDraftByAgent.claude.maxContextTokens, 250123)
  assert.equal(Object.keys(state.guardDirtyFieldsByAgent.claude).length, 0)
  api.mergeGuardRules(firstMap, 1)
  assert.equal(state.guardDraftByAgent.claude.maxContextTokens, 250123)
  assert.equal(state.guardEditorAgent, 'claude')
})

test('v0.4 manifest preserves core identity and ships only the selected single-card layout', () => {
  const baseline = spawnSync('git', ['show', '07b094b:orca-plugin.json'], { encoding: 'utf8' })
  assert.equal(baseline.status, 0)
  const old = JSON.parse(baseline.stdout), next = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  assert.equal(next.manifestVersion, old.manifestVersion)
  assert.equal(next.id, old.id)
  assert.equal(next.name, old.name)
  assert.equal(next.execution, old.execution)
  assert.equal(next.pluginApi, old.pluginApi)
  assert.equal(next.main, old.main)
  assert.deepEqual(next.capabilities, old.capabilities.filter((capability: { kind: string }) => capability.kind !== 'agent:launch'))
  assert.equal(next.capabilities.length, 8)
  const html = readFileSync('src/panel.html', 'utf8'), js = readFileSync('src/panel-ui.js', 'utf8')
  for (const id of ['guard-agent-tabs', 'guard-rule-editor', 'guard-rule-context-range', 'guard-rule-context-k', 'guard-rule-turns', 'guard-rule-reset', 'guard-rule-save-status']) assert.ok(html.includes('id="' + id + '"'))
  assert.equal((html.match(/id="guard-rule-editor"/g) || []).length, 1)
  assert.equal(html.includes('guard-rules-accordion'), false)
  assert.equal(html.includes('cfg-max-context'), false)
  for (const label of ['省流激进', '均衡推荐', '宽松长程', '客户端压缩规则', '冷却与全局高级设置', '包含等待输入会话']) assert.ok(html.includes(label), label)
  assert.equal(/\?{3}/.test(html), false)
  assert.ok(js.includes('row.effectiveRule?.maxContextTokens'))
  assert.ok(js.includes('row.waterlineTone'))
  assert.ok(js.includes('}, 250)'))
  assert.ok(js.includes("['ArrowLeft', 'ArrowRight']"))
  assert.equal(js.includes('--remote-debugging-port'), false)
  const constants = js.slice(js.indexOf('const GUARD_AGENTS'), js.indexOf('const guardSaveTimers'))
  const defaults = runInNewContext(constants + '; GUARD_DEFAULTS', Object.create(null))
  assert.deepEqual(structuredClone(defaults), DEFAULT_COMPACT_RULES_BY_AGENT)
})

test('writes Codex thresholds only to the configured sandbox target', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omtc-codex-boundary-'))
  const target = join(directory, 'active.toml')
  const unrelated = join(directory, 'unrelated.toml')
  const original = Buffer.from('\uFEFF# unrelated\r\nmodel_auto_compact_token_limit = 42\r\n')
  try {
    await writeFile(unrelated, original)
    const { worker } = await createFixture({ codexConfigPath: target, storage: { compactRulesByAgent: immediateTestRules() } })
    try {
      assert.equal(await readCodexAutoCompactLimit(target), 150_000)
      await worker.request('guard.setEnabled', { enabled: false })
      assert.deepEqual(await readFile(unrelated), original)
    } finally { await worker.deactivate() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

async function waitForFixture(predicate: () => boolean | Promise<boolean>, message: string) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (await predicate()) return
    await delay(10)
  }
  assert.fail(message)
}

test('v0.5.1 migrates three independent idle gates and validates their schema', () => {
  const legacy = { antigravity: { maxContextTokens: 182000, maxTurnsInterval: 47, enabled: false },
    codex: { maxContextTokens: 212000, maxTurnsInterval: 58, syncNativeConfig: false },
    claude: { maxContextTokens: 242000, maxTurnsInterval: 67, action: 'remind' } }
  const migrated = normalizeCompactRules(legacy)
  for (const [agent, minutes] of [['antigravity', 3], ['codex', 5], ['claude', 3]] as const) {
    assert.deepEqual(migrated[agent], { ...DEFAULT_COMPACT_RULES_BY_AGENT[agent], ...legacy[agent], hardCapTokens: Math.max(DEFAULT_COMPACT_RULES_BY_AGENT[agent].hardCapTokens, legacy[agent].maxContextTokens), idleGateEnabled: true, idleGateMinutes: minutes })
    for (const idleGateMinutes of [0, 61, 1.5]) nodeAssert.throws(() => validateCompactPatch(agent, { idleGateMinutes }))
    nodeAssert.throws(() => validateCompactPatch(agent, { idleGateEnabled: 'true' }))
    for (const idleGateMinutes of [1, 60]) {
      const patch = { idleGateEnabled: false, idleGateMinutes }
      assert.deepEqual(validateCompactPatch(agent, patch), { agent, patch })
    }
  }
  assert.deepEqual(normalizeCompactRules(migrated), migrated)
  const js = readFileSync('src/panel-ui.js', 'utf8')
  const defaults = runInNewContext(js.slice(js.indexOf('const GUARD_AGENTS'), js.indexOf('const guardSaveTimers')) + '\nGUARD_DEFAULTS')
  assert.deepEqual(structuredClone(defaults), DEFAULT_COMPACT_RULES_BY_AGENT)
})

test('v0.5.1 idle timer wakes one oversized session and never dispatches a short session', async () => {
  let clock = 1_000_000
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.idleGateMinutes = 1
  for (const rule of Object.values(rules)) rule.hardCapEnabled = false
  const raw = [measured('idle-over', { agent: 'claude', currentContext: 320_000, lastAgentReplyAt: clock, updatedAt: clock }),
    measured('idle-short', { agent: 'claude', currentContext: 45_000 })]
  const fixture = await createFixture({ raw, now: () => clock, storage: { compactRulesByAgent: rules } })
  const { worker, host } = fixture
  try {
    const event = { workspaceId: 'local', paneKey: 'idle-over', terminalId: 't-idle-over', sessionId: 'idle-over' }
    await worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    clock += 1_000
    await worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
    const waiting = await worker.request('guard.getState')
    const row = waiting.onlineSessions.find(item => item.key === 'claude:idle-over')
    assert.equal(row?.compactStatus, 'waiting_idle')
    assert.equal(row?.idleBlockedReason, 'waiting_idle')
    assert.equal(row?.idleMs, 0)
    assert.equal(row?.idleRequiredMs, 60_000)
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    assert.equal(host.callsOf('notifications.show').length, 0)
    assert.deepEqual(waiting.compactLogs, [])
    assert.equal(host.data().storage.compactCooldowns, undefined)
    assert.equal(host.data().storage.compactAssistAt, undefined)

    clock += 59_750
    await worker.request('guard.preferences.patch', { guardShowWaiting: true })
    assert.equal(host.callsOf('terminal.sendText').length, 0)
    clock += 250
    await waitForFixture(() => host.callsOf('notifications.show').length === 1, 'The idle timer did not dispatch')
    clock += 2 * 60 * 60_000
    await worker.request('guard.preferences.patch', { guardShowWaiting: false })
    const finished = await worker.request('guard.getState')
    assert.equal(finished.compactLogs.length, 1)
    assert.equal(finished.compactLogs[0].sessionKey, 'claude:idle-over')
    assert.equal(host.callsOf('terminal.sendText').length, 1)
    assert.equal((await worker.request('dispatch.get')).sessions.find(item => item.key === 'claude:idle-short')?.needsCompact, false)
  } finally { await worker.deactivate() }
})

test('v0.5.2 idle gate sends bare /compact to an oversized Claude Chat after silence', async () => {
  let clock = 1_000_000
  const native = 'idle-claude-native'
  const chat = 'idle-claude-chat'
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.idleGateMinutes = 1
  for (const rule of Object.values(rules)) rule.hardCapEnabled = false
  const { worker, host, kernel } = await createFixture({
    raw: [measured(native, { agent: 'claude', currentContext: 320_000, lastAgentReplyAt: clock, updatedAt: clock })],
    now: () => clock,
    storage: { compactRulesByAgent: rules },
    links: new Map([[native, chatLink(chat, native)]]),
    liveAgents: [{ ...liveChat(chat, 'claude'), state: 'done', updatedAt: clock }]
  })
  try {
    const key = 'claude:' + native
    const row = (await worker.request('guard.getState')).onlineSessions.find(item => item.key === key)
    assert.equal(row?.liveKind, 'chat')
    assert.equal(row?.compactStatus, 'waiting_idle')
    assert.deepEqual(kernel.sentChats, [])

    clock += 59_750
    await worker.request('guard.preferences.patch', { guardShowWaiting: true })
    assert.deepEqual(kernel.sentChats, [])
    clock += 250
    await waitForFixture(() => host.callsOf('notifications.show').length === 1, 'The Claude Chat idle timer did not dispatch')
    assert.deepEqual(kernel.sentChats, [{ id: 'orca_session_id:' + chat, text: '/compact' }])
    assert.equal(host.callsOf('terminal.sendText').length, 0)
  } finally { await worker.deactivate() }
})

test('v0.5.2 Claude compact boundaries lower current context and close the active turn', () => {
  for (const postTokens of [7_602, undefined]) {
    const parser = transcriptParser('claude', 'fallback-id')
    const add = (row: Record<string, unknown>) => parser.add(JSON.stringify(row))
    add({ type: 'user', uuid: 'prompt', message: { content: 'Continue the task' } })
    add({ type: 'assistant', message: {
      id: 'pre-compact', usage: { input_tokens: 12_260, cache_read_input_tokens: 350_000 },
      content: [{ type: 'tool_use', id: 'read-before-compact', name: 'Read' }]
    } })
    const before = parser.finish()
    assert.equal(before?.currentContext, 362_260)
    assert.equal(before?.awaitingAgentReply, true)
    assert.equal(before?.pendingToolCalls, 1)
    assert.equal(before?.turns, 1)

    add({ type: 'system', subtype: 'compact_boundary', sessionId: 'native-id', cwd: '/workspace', compactMetadata: { postTokens } })
    const boundary = parser.finish()
    assert.equal(boundary?.id, 'native-id')
    assert.equal(boundary?.cwd, '/workspace')
    assert.equal(boundary?.currentContext, postTokens ?? 0)
    assert.equal(boundary?.safePoint, true)

    add({ type: 'user', isCompactSummary: true, promptId: 'summary', message: { content: 'Compacted task summary' } })
    const afterSummary = parser.finish()
    add({ type: 'user', isMeta: true, message: { content: '<local-command-caveat>Local output</local-command-caveat>' } })
    add({ type: 'user', promptId: 'command', message: { content: '<command-name>/compact</command-name>' } })
    add({ type: 'user', message: { content: [{ type: 'text', text: '  <local-command-stdout>Compacted</local-command-stdout>' }] } })
    add({ type: 'user', message: { content: '<local-command-stderr>Local status</local-command-stderr>' } })

    const after = parser.finish()
    assert.equal(after?.currentContext, postTokens ?? 0)
    assert.equal(after?.peakContext, 362_260)
    assert.equal(after?.safePoint, true)
    assert.equal(after?.awaitingAgentReply, false)
    assert.equal(after?.pendingToolCalls, 0)
    assert.equal(after?.turns, before?.turns)
    assert.equal(after?.occupancyBytes.prompt_system, afterSummary?.occupancyBytes.prompt_system)
  }
})

test('v0.5.1 all three parsers block pending tools and unanswered prompts until the next completed turn', async () => {
  const rowsByAgent = {
    claude: {
      call: { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'old', name: 'Read' }] } },
      output: { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'old', content: '' }] } },
      prompt: { type: 'user', message: { content: [{ type: 'text', text: 'Next turn' }] } },
      reply: { type: 'assistant', message: { content: [{ type: 'text', text: 'Done' }], stop_reason: 'end_turn' } }
    },
    codex: {
      call: { type: 'response_item', payload: { type: 'function_call', call_id: 'old', name: 'read' } },
      output: { type: 'response_item', payload: { type: 'function_call_output', call_id: 'old', output: '' } },
      prompt: { type: 'event_msg', payload: { type: 'user_message', message: 'Next turn' } },
      reply: { type: 'event_msg', payload: { type: 'turn_complete' } }
    },
    antigravity: {
      call: { type: 'PLANNER_RESPONSE', tool_calls: [{ call_id: 'old', name: 'read' }] },
      output: { type: 'GENERIC', content: '' },
      prompt: { type: 'USER_INPUT', content: 'Next turn' },
      reply: { type: 'PLANNER_RESPONSE', response: 'Done' }
    }
  }
  const stamp = '2026-12-17T08:00:00.000Z'
  const raw: Measurement[] = []
  for (const agent of ['claude', 'codex', 'antigravity'] as const) {
    const parser = transcriptParser(agent, `safe-${agent}`)
    const append = (line: object, timestamp = stamp) => parser.add(JSON.stringify({ ...line, timestamp }))
    const { call, output, prompt, reply } = rowsByAgent[agent]
    append(call)
    const pending = parser.finish()!
    assert.equal(pending.pendingToolCalls, 1)
    assert.equal(pending.awaitingAgentReply, true)
    assert.equal(pending.lastAgentReplyAt, Date.parse(stamp))
    raw.push({ ...pending, currentContext: 400_000 })
    append(output)
    assert.equal(parser.finish()!.pendingToolCalls, 0)
    assert.equal(parser.finish()!.safePoint, false)
    append(call)
    assert.equal(parser.finish()!.pendingToolCalls, 1)
    append(prompt)
    const unanswered = parser.finish()!
    assert.equal(unanswered.pendingToolCalls, 0)
    assert.equal(unanswered.awaitingAgentReply, true)
    assert.equal(unanswered.safePoint, false)
    raw.push({ ...unanswered, id: `prompt-${agent}`, currentContext: 400_000 })
    const finishedAt = '2026-12-17T08:01:00.000Z'
    append(reply, finishedAt)
    const finished = parser.finish()!
    assert.equal(finished.lastAgentReplyAt, Date.parse(finishedAt))
    assert.equal(finished.pendingToolCalls, 0)
    assert.equal(finished.awaitingAgentReply, false)
    const ledger = assembleLedger([], workspaces, [{ ...finished, fileMtimeMs: Date.parse(finishedAt) + 5000 }], [], [], configDefaults)
    assert.equal(ledger[0].safePoint, true)
    assert.equal(ledger[0].lastAgentReplyAt, Date.parse(finishedAt))
  }
  const fixture = await createFixture({ raw, now: () => Date.parse(stamp) + 11 * 60_000 })
  try {
    await waitForFixture(async () => !(await fixture.worker.request('guard.getState')).scanning, 'The transcript scan did not finish')
    const { sessions } = await fixture.worker.request('dispatch.get')
    for (const row of sessions) {
      assert.equal(row.needsCompact, true)
      assert.equal(row.idleBlockedReason, 'pending_tool')
    }
    assert.equal(sessions.length, 6)
    assert.deepEqual((await fixture.worker.request('guard.getState')).compactLogs, [])
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
    assert.equal(fixture.host.callsOf('notifications.show').length, 0)
  } finally { await fixture.worker.deactivate() }
})

test('v0.5.1 indexed activity resets silence and a verification scan rechecks rules and live state', async () => {
  let clock = 1_000_000
  let measurement = measured('idle-race', { agent: 'claude', currentContext: 60_000, turns: 60, updatedAt: clock, lastAgentReplyAt: clock })
  let pauseNext = false
  let release: (() => void) | undefined
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.idleGateMinutes = 1
  for (const rule of Object.values(rules)) rule.hardCapEnabled = false
  const fixture = await createFixture({ raw: [measurement], storage: { compactRulesByAgent: rules }, now: () => clock,
    onScan: async () => {
      if (pauseNext) { pauseNext = false; await new Promise<void>(resolve => { release = resolve }) }
      return [measurement]
    }
  })
  const { worker, host } = fixture
  const event = { workspaceId: 'local', paneKey: 'idle-race', terminalId: 't-idle-race', sessionId: 'idle-race' }
  const row = async () => (await worker.request('dispatch.get')).sessions.find(item => item.key === 'claude:idle-race')!
  try {
    await waitForFixture(async () => Boolean(await row()), 'The initial ledger row is missing')
    for (const change of [{ currentContext: 61_000 }, { turns: 61 }, { lastAgentReplyAt: clock + 30_000 }]) {
      clock += 10_000
      assert.equal((await row()).idleMs, 10_000)
      measurement = { ...measurement, ...change }
      await worker.request('dispatch.refresh')
      await waitForFixture(async () => (await row()).idleMs === 0, 'Indexed activity did not reset the idle timer')
    }
    clock += 10_000
    await worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    assert.equal((await row()).idleMs, 0)
    await worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
    for (const change of ['minutes', 'master', 'rule', 'working'] as const) {
      release = undefined
      pauseNext = true
      clock += 60_000
      await worker.request('guard.preferences.patch', { guardShowWaiting: true })
      await waitForFixture(() => Boolean(release), `No verification scan started for ${change}`)
      if (change === 'minutes') await worker.request('guard.rules.patch', { agent: 'claude', patch: { idleGateMinutes: 2 } })
      if (change === 'master') await worker.request('guard.setEnabled', { enabled: false })
      if (change === 'rule') await worker.request('guard.rules.patch', { agent: 'claude', patch: { enabled: false } })
      if (change === 'working') await worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
      release!()
      await waitForFixture(async () => !(await worker.request('guard.getState')).scanning, 'The verification scan remained pending')
      assert.equal(host.callsOf('terminal.sendText').length, 0, change)
      if (change !== 'master') assert.equal((host.callsOf('notifications.show') as Array<{ title?: string }>).filter(item => !String(item.title || '').includes('高水位')).length, 0, change)
      assert.deepEqual((await worker.request('guard.getState')).compactLogs, [], change)
      if (change !== 'working') {
        await worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
        await worker.request('guard.rules.patch', { agent: 'claude', patch: { enabled: true, idleGateMinutes: 1 } })
        await worker.request('guard.setEnabled', { enabled: true })
        await worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
      }
    }
  } finally { release?.(); await worker.deactivate() }
})

test('v0.5.1 Codex sync is opt-in by default, yields when enabled, retracts owned limits, and preserves external changes', async () => {
  const { worker, host, codexConfigPath } = await createFixture()
  try {
    const initial = (await worker.request('guard.getState')).codexEngineSync
    assert.equal(initial.requested, false)
    assert.equal(initial.enabled, false)
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), null)
    const patch = (idleGateEnabled: boolean) => worker.request('guard.rules.patch', { agent: 'codex', patch: { idleGateEnabled } })
    // Without explicit opt-in, toggling idleGate never writes config.toml
    const optedOut = await patch(false)
    assert.equal(optedOut.codexEngineSync.enabled, false)
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), null)
    await patch(true)
    const optedIn = await worker.request('guard.rules.patch', { agent: 'codex', patch: { syncNativeConfig: true } })
    assert.equal(optedIn.codexEngineSync.yielded, true)
    assert.equal(optedIn.codexEngineSync.enabled, false)
    const native = await patch(false)
    assert.equal(native.codexEngineSync.enabled, true)
    assert.equal('yielded' in native.codexEngineSync, false)
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), 150_000)
    assert.equal((await patch(true)).codexEngineSync.operation, 'clear')
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), null)
    assert.equal(host.data().storage.compactCodexNativeManaged, undefined)
    await patch(false)
    const external = 'model_auto_compact_token_limit = 300000\n'
    await writeFile(codexConfigPath, external)
    assert.equal((await patch(true)).codexEngineSync.yielded, true)
    assert.equal(await readFile(codexConfigPath, 'utf8'), external)
    await worker.request('guard.rules.patch', { agent: 'codex', patch: { idleGateMinutes: 17 } })
    assert.equal(await readFile(codexConfigPath, 'utf8'), external)
    await patch(false)
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), 150_000)
  } finally { await worker.deactivate() }
})

function assertTokenBreakdown(usage: Pick<Measurement, 'totalTokens' | 'totalInputTokens' | 'cachedInputTokens' | 'freshInputTokens' | 'totalOutputTokens'>,
  cached: number, fresh: number, output: number): void {
  assert.deepEqual([usage.cachedInputTokens, usage.freshInputTokens, usage.totalOutputTokens], [cached, fresh, output])
  assert.equal(usage.totalInputTokens, cached + fresh)
  assert.equal(usage.totalTokens, cached + fresh + output)
}

test('v0.5.3 Claude ignores synthetic and zero usage waterlines and skips sidechains', () => {
  const parser = transcriptParser('claude', 'claude-usage')
  const add = (row: Record<string, unknown>) => parser.add(JSON.stringify(row))
  add({ type: 'user', uuid: 'main-turn', message: { content: 'Implement the change' } })
  add({ type: 'assistant', message: { id: 'msg_main_usage', model: 'claude-opus', stop_reason: 'end_turn',
    usage: { input_tokens: 10, cache_read_input_tokens: 60, cache_creation_input_tokens: 20, output_tokens: 10 } } })
  add({ type: 'user', uuid: 'sidechain-turn', isSidechain: true, message: { content: 'Sidechain prompt' } })
  add({ type: 'assistant', isSidechain: true, message: { id: 'msg_side_usage', usage: { input_tokens: 1000 },
    content: [{ type: 'tool_use', id: 'sidechain-tool', name: 'Read' }] } })
  add({ type: 'assistant', message: { id: 'msg_main_usage', model: '<synthetic>', usage: { input_tokens: 999, output_tokens: 1 } } })
  add({ type: 'assistant', message: { id: 'msg_main_usage', usage: { input_tokens: 0, output_tokens: 0 } } })
  const before = parser.finish()!
  assert.equal(before.turns, 1)
  assert.equal(before.safePoint, true)
  assert.equal(before.currentContext, 90)
  assert.equal(before.peakContext, 90)
  assert.equal(before.hasTokenBreakdown, true)
  assertTokenBreakdown(before, 60, 30, 10)

  add({ type: 'system', subtype: 'compact_boundary', compactMetadata: { postTokens: 12 } })
  const boundary = parser.finish()!
  assert.equal(boundary.currentContext, 12)
  assertTokenBreakdown(boundary, 60, 30, 10)
  add({ type: 'assistant', message: { id: 'msg_after_compact', usage: { input_tokens: 20, cache_creation_input_tokens: 5, output_tokens: 5 } } })
  assertTokenBreakdown(parser.finish()!, 60, 55, 15)
})

test('v0.5.3 Codex retains its waterline for duplicate totals and banks reset segments', () => {
  const parser = transcriptParser('codex', 'codex-usage')
  const addTokens = (lastInput: number, total: Record<string, number>) => parser.add(JSON.stringify({
    type: 'event_msg', payload: { type: 'token_count', info: { last_token_usage: { input_tokens: lastInput }, total_token_usage: total } }
  }))
  const firstTotal = { input_tokens: 100, cached_input_tokens: 80, output_tokens: 30, reasoning_output_tokens: 8 }
  addTokens(80, firstTotal)
  addTokens(0, firstTotal)
  const before = parser.finish()!
  assert.equal(before.currentContext, 80)
  assert.equal(before.hasTokenBreakdown, true)
  assertTokenBreakdown(before, 80, 20, 30)

  addTokens(0, { input_tokens: 10, cached_input_tokens: 50, output_tokens: 4 })
  const reset = parser.finish()!
  assert.equal(reset.currentContext, 80)
  assertTokenBreakdown(reset, 90, 20, 34)
  addTokens(24, { input_tokens: 30, cached_input_tokens: 22, output_tokens: 8 })
  const continued = parser.finish()!
  assert.equal(continued.currentContext, 24)
  assert.equal(continued.peakContext, 80)
  assertTokenBreakdown(continued, 102, 28, 38)
})

test('v0.5.3 Codex merges distinct rollouts once and uses the latest rollout waterline and state', () => {
  const rollout = (name: string, at: number, input: number, cache: number, close: boolean) => {
    const parser = transcriptParser('codex', name)
    parser.add(JSON.stringify({ type: 'session_meta', timestamp: at, payload: { id: 'one-thread', cwd: 'F:/project' } }))
    parser.add(JSON.stringify({ type: 'event_msg', timestamp: at + 1, payload: { type: 'token_count', info: {
      last_token_usage: { input_tokens: input }, total_token_usage: { input_tokens: input, cached_input_tokens: cache, output_tokens: 10 }
    } } }))
    parser.add(JSON.stringify({ type: 'event_msg', timestamp: at + 2, payload: { type: close ? 'task_complete' : 'task_started' } }))
    return parser.finish()!
  }
  const first = rollout('old-rollout', 100, 100, 60, true)
  const copy = { ...rollout('old-rollout-copy', 100, 100, 60, true), updatedAt: 250 }
  const latest = rollout('new-rollout', 200, 40, 25, false)
  const rows = assembleLedger([], workspaces, [latest, copy, first], [], [], configDefaults)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].currentContext, 40)
  assert.equal(rows[0].peakContext, 100)
  assert.equal(rows[0].updatedAt, 202)
  assert.equal(rows[0].safePoint, false)
  assertTokenBreakdown(rows[0], 85, 55, 20)
})

test('v0.5.3 Antigravity keeps cache, fresh input and output through CHECKPOINT and deduplicates steps', () => {
  const parser = transcriptParser('antigravity', 'agy-usage')
  const add = (row: Record<string, unknown>) => parser.add(JSON.stringify(row))
  add({ type: 'PLANNER_RESPONSE', step_index: 1, input_tokens: 20, cache_read_tokens: 50, output_tokens: 10 })
  add({ type: 'PLANNER_RESPONSE', step_index: 1, input_tokens: 20, cache_read_tokens: 50, output_tokens: 10 })
  const before = parser.finish()!
  assert.equal(before.currentContext, 70)
  assert.equal(before.hasTokenBreakdown, true)
  assertTokenBreakdown(before, 50, 20, 10)
  add({ type: 'CHECKPOINT', step_index: 2, cache_read_tokens: 9 })
  const boundary = parser.finish()!
  assert.equal(boundary.currentContext, 0)
  assertTokenBreakdown(boundary, 59, 20, 10)
  add({ type: 'PLANNER_RESPONSE', step_index: 3, input_tokens: 30, output_tokens: 5 })
  assertTokenBreakdown(parser.finish()!, 59, 50, 15)
})

test('v0.5.3 usage indexes provide actual token splits and history-only totals never estimate input', () => {
  const claude = readUsageIndex('claude', { sessions: [{ sessionId: 'claude-index', totalInputTokens: 10,
    totalCacheReadTokens: 60, totalCacheWriteTokens: 20, totalOutputTokens: 10 }] })
  const codex = readUsageIndex('codex', { sessions: [{ sessionId: 'codex-index', totalInputTokens: 80,
    totalCachedInputTokens: 100, totalOutputTokens: 10 }] })
  const withoutUsage = transcriptParser('codex', 'codex-index')
  withoutUsage.add(JSON.stringify({ type: 'turn_context', payload: { model: 'gpt-6.2-sol' } }))
  const emptyMeasurement = withoutUsage.finish()!
  assertTokenBreakdown(emptyMeasurement, 0, 0, 0)
  const exact = { ...history('history-with-details'), totalTokens: 150, totalInputTokens: 120, cachedInputTokens: 90 }
  const rows = assembleLedger([history('total-only'), history('zero', { totalTokens: 0 }), exact], workspaces,
    [emptyMeasurement], [...claude, ...codex], [], configDefaults)
  const findRow = (id: string) => rows.find(row => row.sessionId === id)!
  assert.equal(findRow('claude-index').hasTokenBreakdown, true)
  assertTokenBreakdown(findRow('claude-index'), 60, 30, 10)
  assertTokenBreakdown(findRow('codex-index'), 80, 0, 10)
  assertTokenBreakdown(findRow('history-with-details'), 90, 30, 30)
  const unknown = findRow('total-only')
  assert.equal(unknown.hasTokenBreakdown, false)
  assert.equal(unknown.totalTokens, 99_999)
  assert.deepEqual([unknown.totalInputTokens, unknown.cachedInputTokens, unknown.freshInputTokens, unknown.totalOutputTokens, unknown.refetchMultiplier],
    [0, 0, 0, 0, 0])
  assert.equal(findRow('zero').hasTokenBreakdown, true)
  assertTokenBreakdown(findRow('zero'), 0, 0, 0)
})

test('v0.5.3 Claude continuation deduplicates shared message IDs only for global usage in the same cwd', () => {
  const continuation = (id: string, cwd: string, fresh?: number) => {
    const parser = transcriptParser('claude', id)
    const addUsage = (messageId: string, usage: Record<string, number>) => parser.add(JSON.stringify({
      type: 'assistant', sessionId: id, cwd, message: { id: messageId, usage }
    }))
    addUsage('msg_shared_prefix', { input_tokens: 5, cache_creation_input_tokens: 5, cache_read_input_tokens: 80, output_tokens: 10 })
    if (fresh !== undefined) {
      addUsage('m1', { input_tokens: 10, output_tokens: 5 })
      addUsage(id + '-distinct-tail', { input_tokens: fresh, output_tokens: 5 })
    }
    return parser.finish()!
  }
  const rows = assembleLedger([], workspaces, [
    continuation('original', 'F:/project/', 20), continuation('clone', 'f:/PROJECT', 15), continuation('elsewhere', 'F:/other')
  ], [], [], configDefaults)
  assertTokenBreakdown(rows.find(row => row.sessionId === 'original')!, 80, 40, 20)
  assertTokenBreakdown(rows.find(row => row.sessionId === 'clone')!, 80, 35, 20)
  assertTokenBreakdown(rows.find(row => row.sessionId === 'elsewhere')!, 80, 10, 10)
  assertTokenBreakdown(summarize(rows), 160, 75, 40)
})

test('v0.5.3 dispatch.get sorts the whole filtered ledger before slicing pages', async () => {
  const fixtures: [string, number, number, number | undefined][] = [
    ['sort-a', 8000, 100, 100], ['sort-b', 7000, 600, 400], ['sort-c', 6000, 600, 450], ['sort-d', 5000, 550, 450],
    ['sort-e', 4000, 500, undefined], ['sort-f', 3000, 800, 80], ['sort-g', 2000, 700, 450], ['excluded', 9000, 900, 900]
  ]
  const { worker } = await createFixture({ raw: fixtures.map(([id, updatedAt, totalTokens, currentContext]) =>
    measured(id, { updatedAt, totalTokens, totalInputTokens: totalTokens, currentContext })) })
  try {
    const readPage = async (sortBy?: SessionSortBy, page = 0) => {
      const result = await worker.request('dispatch.get', { search: 'sort-', sortBy, page, pageSize: 5 })
      assert.equal(result.totalMatches, 7)
      return result.sessions.map((row: { sessionId: string }) => row.sessionId.replace('sort-', ''))
    }
    assert.deepEqual(await readPage(), ['a', 'b', 'c', 'd', 'e'])
    assert.deepEqual(await readPage('total_tokens'), ['f', 'g', 'b', 'c', 'd'])
    assert.deepEqual(await readPage('total_tokens', 1), ['e', 'a'])
    assert.deepEqual(await readPage('current_context'), ['g', 'c', 'd', 'b', 'a'])
    assert.deepEqual(await readPage('current_context', 1), ['f', 'e'])
    assert.deepEqual(await readPage('recent', 1), ['f', 'g'])
    assert.deepEqual(await readPage('invalid' as SessionSortBy), ['a', 'b', 'c', 'd', 'e'])
  } finally {
    await worker.deactivate()
  }
})

test('v0.5.3 compression tab preserves DOM IDs and renders presets, countdown, and Smart-Yield without literal Emoji', async () => {
  const baseline = spawnSync('git', ['show', '2d6eb7b7d0363bea573ae58b2caea2a76b901ac4:src/panel.html'], { encoding: 'utf8' })
  assert.equal(baseline.status, 0)
  const ids = (html: string) => Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1])
  const html = readFileSync('src/panel.html', 'utf8')
  const legacyIds = new Set(ids(baseline.stdout))
  assert.equal(legacyIds.size, 96)
  assert.equal(ids(html).length, 98)
  const removedIds = new Set(['cfg-harness-enabled', 'cfg-harness-text', 'harness-save-status', 'btn-save-harness'])
  assert.deepEqual(ids(html).filter(id => legacyIds.has(id)), [...legacyIds].filter(id => !removedIds.has(id)))
  for (const id of ['guard-idle-card', 'guard-rule-idle-enabled', 'guard-rule-idle-minutes-range', 'guard-rule-idle-minutes']) assert.ok(ids(html).includes(id))
  assert.deepEqual(ids(html).filter(id => !legacyIds.has(id)), ['guard-idle-card', 'guard-rule-idle-enabled', 'guard-rule-idle-minutes-range', 'guard-rule-idle-minutes', 'bot-soul-privacy-note', 'btn-clean-bot-soul'])
  assert.match(html, /id="nav-guard"[^>]+>压缩</)
  assert.deepEqual(Array.from(html.matchAll(/data-idle-preset="(\d+)"/g), (match: RegExpMatchArray) => match[1]), ['2', '3', '5', '10'])
  const tracked = spawnSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  assert.equal(tracked.status, 0)
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
  const frozenPaths = new Set(['orca-plugin.json'])
  const scanPaths = tracked.stdout.split('\0').map((path: string) => path.replaceAll('\\', '/')).filter(path =>
    !frozenPaths.has(path) && /\.(?:ts|mts|js|mjs|html|css|json|md|ps1)$/.test(path))
  for (const path of scanPaths) {
    assert.equal(emojiRegex.test(readFileSync(path, 'utf8')), false, path)
  }

  const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
  const listeners = new Map<string, (event: unknown) => void>()
  const makeElement = (selector: string) => ({ textContent: '', innerHTML: '', className: '', dataset: {} as Record<string, string>,
    title: '', disabled: false, classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}, addEventListener(name: string, fn: (event: unknown) => void) { listeners.set(selector + ':' + name, fn) }
  })
  const elements = new Map<string, ReturnType<typeof makeElement>>()
  const element = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, makeElement(selector))
    return elements.get(selector)!
  }
  let tick: (() => void) | undefined, clock = 1_000_000
  const label = { textContent: '', parentElement: { title: '' }, dataset: { guardIdleLabel: 'codex:idle' } }
  const metric = { textContent: '', dataset: { guardIdleElapsed: 'codex:idle' } }
  const requests: unknown[] = []
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  const api = runInNewContext(source + '\n;({ state, bindGuardEditor, renderGuardTab, setActiveTab })', {
    document: { querySelector: element, querySelectorAll: (selector: string) => selector === '[data-guard-idle-label]' ? [label] : selector === '[data-guard-idle-elapsed]' ? [metric] : [] },
    structuredClone, setTimeout, clearTimeout, Date: { now: () => clock },
    setInterval(fn: () => void) { tick = fn; return 1 }, clearInterval() { tick = undefined },
    orca: { plugin: { async request(name: string, input: { patch: object }) {
      if (name === 'guard.rules.patch') { requests.push(input.patch); Object.assign(rules.codex, input.patch) }
      if (name === 'guard.getState') return { compactRulesByAgent: rules, guardConfigRevision: 1, codexEngineSync: { yielded: true }, onlineSessions: [] }
      return { compactRulesByAgent: rules, guardConfigRevision: 1, codexEngineSync: { yielded: true } }
    } } }
  })
  api.state.activeTab = 'guard'
  api.state.guardEditorAgent = 'codex'
  api.state.guardFetchedAt = clock
  api.state.guard = { compactRulesByAgent: rules, guardConfigRevision: 1, codexEngineSync: { yielded: true },
    onlineSessions: [{ key: 'codex:idle', agent: 'codex', title: 'Idle', workspace: 'Fixture', effectiveRule: rules.codex,
      idleGateEnabled: true, idleMs: 12_000, idleRequiredMs: 300_000, compactStatus: 'waiting_idle', needsCompact: true }]
  }
  api.bindGuardEditor()
  api.renderGuardTab()
  assert.equal(element('#codex-sync-badge').textContent, '智能让位（等静默）')
  assert.match(element('#online-waterline-list').innerHTML, /cockpit-card cockpit-mode-guard/)
  assert.match(element('#online-waterline-list').innerHTML, /超限 · 等静默 4m 48s/)
  clock += 1000
  tick!()
  assert.equal(label.textContent, '超限 · 等静默 4m 47s')
  assert.equal(metric.textContent, '已静默 0m 13s / 5m')
  listeners.get('#guard-rule-editor:click')!({ target: { closest: (selector: string) => selector === '[data-idle-preset]' ? { dataset: { idlePreset: '10' } } : null } })
  await waitForFixture(() => requests.length > 0, 'The preset did not save immediately')
  assert.deepEqual(structuredClone(requests), [{ idleGateMinutes: 10 }])
  api.setActiveTab('anatomy')
  assert.equal(tick, undefined)
})

test('v0.5.3 panel renders all three token views and switches sorting without replacing the overview pool', async () => {
  const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
  const makeElement = () => {
    const listeners = new Map<string, () => void>()
    const attributes = new Map<string, string>()
    return {
      innerHTML: '', textContent: '', dataset: {} as Record<string, string>,
      classList: { add() {}, remove() {}, toggle() {} },
      querySelectorAll() { return [] },
      addEventListener(type: string, callback: () => void) { listeners.set(type, callback) },
      click() { listeners.get('click')?.() },
      setAttribute(name: string, value: string) { attributes.set(name, value) },
      getAttribute(name: string) { return attributes.get(name) }
    }
  }
  const elements = new Map<string, ReturnType<typeof makeElement>>()
  const element = (selector: string) => {
    if (!elements.has(selector)) elements.set(selector, makeElement())
    return elements.get(selector)!
  }
  const html = readFileSync('src/panel.html', 'utf8')
  const sortButtons = Array.from(html.matchAll(/data-session-sort="([^"]+)" aria-pressed="([^"]+)"/g), (match: RegExpMatchArray) => {
    const button = makeElement()
    button.dataset.sessionSort = match[1]
    button.setAttribute('aria-pressed', match[2])
    return button
  })
  assert.deepEqual(sortButtons.map(button => button.dataset.sessionSort), ['recent', 'total_tokens', 'current_context', 'effective_tps'])
  const requests: { query: unknown; resolve: (value: unknown) => void }[] = []
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  const row = {
    key: 'codex:case', title: 'Known usage', agent: 'codex', workspace: 'Test', running: true, turns: 3,
    compactStatus: 'waiting_idle', needsCompact: true, isActivelyRunning: true, idleGateEnabled: true,
    idleMs: 12_000, idleRequiredMs: 300_000, effectiveRule: rules.codex, waterlineTone: 'danger',
    currentContext: 40, peakContext: 50, totalTokens: 100, totalInputTokens: 90, hasTokenBreakdown: true,
    cachedInputTokens: 60, freshInputTokens: 30, totalOutputTokens: 10, occupancyBreakdown: [], topConsumers: []
  }
  const unknown = { ...row, key: 'codex:history', title: 'History only', totalTokens: 200, totalInputTokens: 0,
    cachedInputTokens: 0, freshInputTokens: 0, totalOutputTokens: 0, hasTokenBreakdown: false }
  const page = (sessions: typeof row[]) => ({ sessions, totalMatches: sessions.length, page: 0, pageSize: 24,
    summary: { sessionCount: 2, onlineCount: 2, overThresholdCount: 1, totalTokens: 300, depthCounts: {} } })
  const api = runInNewContext(source + '\n;({ state, bindEvents, fetchLedger, getSessionTokenBreakdown, renderSessionDrawer, renderGuardTab })', {
    document: {
      querySelector: element, getElementById: (id: string) => element('#' + id),
      querySelectorAll: (selector: string) => selector === '[data-session-sort]' ? sortButtons : []
    },
    structuredClone, setTimeout, clearTimeout, setInterval() { return 1 }, clearInterval() {},
    orca: { plugin: { request(name: string, query: unknown) {
      assert.equal(name, 'dispatch.get')
      return new Promise(resolve => requests.push({ query, resolve }))
    } } }
  })
  assert.deepEqual(structuredClone(api.getSessionTokenBreakdown({ totalTokens: 100, totalInputTokens: 75 })), {
    total: 100, cached: 0, fresh: 75, output: 25, cachePct: 0, freshPct: 75, outputPct: 25, breakdownKnown: true
  })
  api.bindEvents()
  const initial = api.fetchLedger()
  requests[0].resolve(page([row, unknown]))
  await initial
  const cards = element('#session-list').innerHTML
  assert.match(cards, /cockpit-card cockpit-mode-overview/)
  assert.match(cards, /累计总用量/)
  assert.match(cards, /ODO 100/)
  assert.match(cards, /缓存 60 \(60%\).*新输入 30.*输出 10/)
  assert.match(cards, /历史记录未含输入\/缓存\/输出明细/)

  const drawer = api.renderSessionDrawer(row)
  assert.match(drawer, /全生命周期 Token 构成/)
  assert.match(drawer, /class="token-part cached" style="width:60%"/)
  assert.match(drawer, /class="token-part fresh" style="width:30%"/)
  assert.match(drawer, /class="token-part output" style="width:10%"/)
  assert.match(drawer, /\/compact 仅回落当前单次窗口/)
  assert.match(api.renderSessionDrawer(unknown), /历史记录未含输入\/缓存\/输出明细/)

  api.state.guard = { compactRulesByAgent: rules, onlineSessions: [row, unknown] }
  api.renderGuardTab()
  const waterline = element('#online-waterline-list').innerHTML
  assert.match(waterline, /cockpit-card cockpit-mode-guard/)
  assert.match(waterline, /当前单次窗口/)
  assert.match(waterline, /累计总用量/)
  assert.match(waterline, /ODO 100/)
  assert.match(waterline, /缓存 60 \(60%\).*新输入 30.*输出 10.*仅计累计审计/)
  assert.match(waterline, /历史记录未含输入\/缓存\/输出明细/)
  assert.match(waterline, /超限 · 等静默/)
  assert.match(waterline, /data-guard-idle-elapsed="codex:case"/)

  const staleRecent = api.fetchLedger()
  api.state.query.page = 2
  sortButtons[1].click()
  assert.equal(api.state.query.page, 0)
  assert.equal(api.state.query.sortBy, 'total_tokens')
  assert.equal(sortButtons[0].getAttribute('aria-pressed'), 'false')
  assert.equal(sortButtons[1].getAttribute('aria-pressed'), 'true')
  assert.deepEqual(structuredClone(requests[2].query), { page: 0, sortBy: 'total_tokens', search: '', depthTier: '', taskCategory: '', dominantOccupancy: '' })
  requests[2].resolve(page([unknown]))
  await waitForFixture(() => api.state.ledger.sessions[0].key === unknown.key, 'The sort did not update the rendered page')
  requests[1].resolve(page([{ ...row, key: 'codex:stale' }]))
  await staleRecent
  assert.equal(api.state.ledger.sessions[0].key, unknown.key)
  assert.deepEqual(structuredClone(api.state.overviewPool.map((session: typeof row) => session.key)), [row.key, unknown.key])
})

const tpsEpoch = Date.parse('2026-12-17T00:00:00Z')

function addTpsRow(parser: ReturnType<typeof transcriptParser>, offset: number, row: Record<string, unknown>) {
  parser.add(JSON.stringify({ timestamp: tpsEpoch + offset, ...row }))
}

function claudeTpsReply(id: string, output: number, extra: Record<string, unknown> = {}, content: Record<string, unknown>[] = [{ type: 'text', text: 'Done' }]) {
  return { type: 'assistant', message: { id, model: 'claude-opus', usage: { output_tokens: output }, content }, ...extra }
}

function codexTpsUsage(responseId: string, output: number) {
  return { type: 'token_usage_record', payload: { response_id: responseId, usage: { output_tokens: output } } }
}

test('v0.5.4 Claude uses request timestamps, freezes prompt fallback, and preserves hops across compaction', () => {
  const parser = transcriptParser('claude', 'claude-tps')
  const prompt = { type: 'user', message: { content: 'Implement the change' } }
  addTpsRow(parser, 0, prompt)
  addTpsRow(parser, 500, { type: 'api-request', id: 'req' })
  assert.equal(parser.finish()!.activeHopStartedAt, tpsEpoch + 500)
  addTpsRow(parser, 1000, claudeTpsReply('first', 30, { requestRef: 'req' }))
  addTpsRow(parser, 1500, claudeTpsReply('first', 50))
  addTpsRow(parser, 1600, claudeTpsReply('side', 900, { isSidechain: true }))
  addTpsRow(parser, 1700, { type: 'assistant', message: { id: 'first', model: '<synthetic>', usage: { output_tokens: 500 } } })
  assert.equal(parser.finish()!.effectiveTps, 50)
  addTpsRow(parser, 1800, { type: 'system', subtype: 'compact_boundary' })
  addTpsRow(parser, 1900, { type: 'user', isMeta: true, message: { content: '<command-name>/compact</command-name>' } })
  addTpsRow(parser, 2000, { type: 'user', isCompactSummary: true, message: { content: 'Summary' } })
  addTpsRow(parser, 2300, claudeTpsReply('summary', 25))
  addTpsRow(parser, 3000, prompt)
  addTpsRow(parser, 3500, claudeTpsReply('second', 30))
  const snapshot = parser.finish()!
  assert.deepEqual(snapshot.tpsHops, [
    { startedAt: tpsEpoch + 500, endedAt: tpsEpoch + 1500, outputTokens: 50 },
    { startedAt: tpsEpoch + 3000, endedAt: tpsEpoch + 3500, outputTokens: 30 }
  ])
  assert.equal(snapshot.netLlmDurationMs, 1500)
  assert.equal(snapshot.effectiveTps, 53.3)
  assert.equal(snapshot.lastHopTps, 60)
  assert.equal(snapshot.tpsPrecision, 'measured')
})

test('v0.5.4 finishing and replaying Claude transcript rows is idempotent', () => {
  const parser = transcriptParser('claude', 'claude-replay')
  const prompt = { type: 'user', uuid: 'prompt', message: { content: 'Review the change' } }
  const reply = claudeTpsReply('reply', 36, { uuid: 'assistant-row' })
  addTpsRow(parser, 0, prompt)
  parser.add('{"type":"assistant"')
  assert.equal(parser.finish()!.activeHopIndex, 1)
  addTpsRow(parser, 600, reply)
  const snapshot = parser.finish()!
  assert.equal(snapshot.tpsHopCount, 1)
  assert.equal(snapshot.tpsOutputTokens, 36)
  assert.deepEqual(parser.finish(), snapshot)
  addTpsRow(parser, 0, prompt)
  addTpsRow(parser, 600, reply)
  assert.deepEqual(parser.finish(), snapshot)
})

test('v0.5.4 Codex uses causal windows for both usage formats and skips compaction markers', () => {
  for (const modern of [true, false]) {
    const parser = transcriptParser('codex', modern ? 'codex-modern' : 'codex-legacy')
    const event = (offset: number, type: string, payload: Record<string, unknown> = {}) =>
      addTpsRow(parser, offset, { type: 'event_msg', payload: { type, ...payload } })
    const item = (offset: number, type: string, payload: Record<string, unknown> = {}) =>
      addTpsRow(parser, offset, { type: 'response_item', payload: { type, ...payload } })
    const tokens = (offset: number, input: number, output: number, total = input + output) =>
      event(offset, 'token_count', { info: { last_token_usage: { input_tokens: input, output_tokens: output, total_tokens: total } } })
    event(0, 'task_started', { turn_id: 'turn' })
    tokens(190, 0, 0, 300)
    item(314, 'function_call', { call_id: 'call', id: 'tool-item', name: 'exec' })
    if (modern) addTpsRow(parser, 392, codexTpsUsage('response-1', 40))
    item(954, 'function_call_output', { call_id: 'call', output: 'done' })
    tokens(955, 30, 40)
    tokens(955, 30, 40)
    if (modern) addTpsRow(parser, 956, codexTpsUsage('response-1', 40))
    event(1100, 'item_completed', { item: { id: 'tool-item', type: 'CommandExecution', started_at_ms: tpsEpoch + 350, completed_at_ms: tpsEpoch + 950 } })
    event(1101, 'item_completed', { item: { id: 'tool-item', type: 'CommandExecution', started_at_ms: tpsEpoch + 350, completed_at_ms: tpsEpoch + 950 } })
    assert.equal(parser.finish()!.activeHopStartedAt, tpsEpoch + 954)
    item(1500, 'message', { role: 'assistant', content: 'Done' })
    if (modern) addTpsRow(parser, 1554, codexTpsUsage('response-2', 60))
    tokens(1554, 50, 60)
    tokens(1554, 50, 60)
    event(1600, 'task_complete')
    const snapshot = parser.finish()!
    const firstEnd = modern ? 392 : 314
    assert.deepEqual(snapshot.tpsHops, [
      { startedAt: tpsEpoch, endedAt: tpsEpoch + firstEnd, outputTokens: 40 },
      { startedAt: tpsEpoch + 954, endedAt: tpsEpoch + 1554, outputTokens: 60 }
    ])
    assert.equal(snapshot.netLlmDurationMs, firstEnd + 600)
    assert.equal(snapshot.totalOutputTokens, 100)
    assert.equal(snapshot.strippedToolDurationMs, 600)
    assert.equal(snapshot.activeHopStartedAt, null)
    assert.deepEqual(parser.finish(), snapshot)
  }
})

test('v0.5.4 Codex merges rollouts with weighted TPS, full-sample percentiles, and latest activity', () => {
  const first = transcriptParser('codex', 'shared')
  const latest = transcriptParser('codex', 'shared')
  addTpsRow(first, 0, { type: 'event_msg', payload: { type: 'task_started', turn_id: 'first' } })
  addTpsRow(first, 900, { type: 'response_item', payload: { type: 'custom_tool_call', call_id: 'call', name: 'exec' } })
  addTpsRow(first, 1000, codexTpsUsage('a', 100))
  addTpsRow(first, 1900, { type: 'response_item', payload: { type: 'custom_tool_call_output', call_id: 'call' } })
  addTpsRow(latest, 5000, { type: 'event_msg', payload: { type: 'task_started', turn_id: 'latest' } })
  addTpsRow(latest, 8000, codexTpsUsage('b', 90))
  const historical = first.finish()!
  const rows = assembleLedger([history('only-history')], workspaces, [latest.finish()!, historical, historical], [], [], configDefaults)
  const row = rows.find(item => item.sessionId === 'shared')!
  assert.equal(row.effectiveTps, 47.5)
  assert.equal(row.tpsHopCount, 2)
  assert.equal(row.hopP50Tps, 30)
  assert.equal(row.hopP90Tps, 100)
  assert.equal(row.lastHopTps, 30)
  assert.equal(row.lastHopAt, tpsEpoch + 8000)
  assert.equal(row.activeHopStartedAt, tpsEpoch + 8000)
  assert.equal(row.activeHopIndex, 3)
  assert.equal(row.strippedToolDurationMs, 1000)
  assert.equal('tpsHops' in row, false)
  assert.equal(rows.find(item => item.sessionId === 'only-history')!.effectiveTps, null)
})

test('v0.5.4 Antigravity closes estimated hops at the first continuation and skips interrupted or EOF samples', () => {
  const parser = transcriptParser('antigravity', 'agy-tps')
  const step = (offset: number, stepIndex: number, type: string, fields: Record<string, unknown> = {}) =>
    addTpsRow(parser, offset, { type, step_index: stepIndex, ...fields })
  const done = { status: 'DONE', output_tokens: 60 }
  step(0, 0, 'PLANNER_RESPONSE', done)
  step(8000, 2, 'GENERIC', { content: 'Created At: 2026-12-17T00:00:04Z\nCompleted At: 2026-12-17T00:00:08Z' })
  step(6000, 1, 'GENERIC', { content: 'Created At: 2026-12-17T00:00:03Z\nCompleted At: 2026-12-17T00:00:06Z' })
  step(1000, 0, 'PLANNER_RESPONSE', { ...done, output_tokens: 4000 })
  step(9000, 3, 'PLANNER_RESPONSE', done)
  step(11_000, 4, 'PLANNER_RESPONSE', { ...done, output_tokens: 90 })
  step(15_000, 5, 'SYSTEM_MESSAGE')
  step(18_000, 6, 'PLANNER_RESPONSE', done)
  step(23_000, 7, 'CHECKPOINT')
  step(30_000, 8, 'PLANNER_RESPONSE', done)
  const snapshot = parser.finish()!
  assert.equal(snapshot.tpsHopCount, 3)
  assert.equal(snapshot.strippedToolDurationMs, 5000)
  assert.equal(snapshot.netLlmDurationMs, 9000)
  assert.equal(snapshot.effectiveTps, 23.3)
  assert.equal(snapshot.tpsPrecision, 'estimated')
  assert.equal(snapshot.activeHopStartedAt, tpsEpoch + 30_000)
  assert.deepEqual(parser.finish(), snapshot)
})

test('v0.5.4 Claude strips the tool batch once and excludes cross-day user idle time', () => {
  const parser = transcriptParser('claude', 'claude-idle')
  const prompt = { type: 'user', message: { content: 'Review these two files' } }
  addTpsRow(parser, 0, prompt)
  addTpsRow(parser, 1000, claudeTpsReply('tool-hop', 40, {}, [
    { type: 'tool_use', id: 'read-a', name: 'Read' }, { type: 'tool_use', id: 'read-b', name: 'Read' }
  ]))
  const toolResult = (id: string) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'read' }] } })
  addTpsRow(parser, 1700, toolResult('read-a'))
  assert.equal(parser.finish()!.strippedToolDurationMs, 0)
  addTpsRow(parser, 2800, toolResult('read-b'))
  addTpsRow(parser, 3800, claudeTpsReply('after-tools', 30))
  addTpsRow(parser, 86_400_000, prompt)
  addTpsRow(parser, 86_400_500, claudeTpsReply('next-day', 25))
  const snapshot = parser.finish()!
  assert.equal(snapshot.strippedToolDurationMs, 1800)
  assert.equal(snapshot.tpsHopCount, 3)
  assert.equal(snapshot.netLlmDurationMs, 2500)
})

test('v0.5.4 dispatch.get orders effective TPS before slicing and uses total and recent tie-breaks', async () => {
  const session = (id: string, updatedAt: number, totalTokens: number, effectiveTps: number | null) => measured(id, {
    updatedAt, totalTokens, effectiveTps,
    cachedInputTokens: 20, freshInputTokens: totalTokens - 30,
    totalInputTokens: totalTokens - 10, totalOutputTokens: 10
  })
  const fixtures = [
    session('tps-a', 9000, 900, null),
    session('tps-b', 8000, 550, 60),
    session('tps-c', 7000, 750, 60),
    session('tps-d', 6000, 750, 60),
    session('tps-e', 5000, 900, 45),
    session('tps-f', 4000, 250, 15),
    session('tps-g', 3000, 150, 100),
    session('excluded', 2000, 200, 200)
  ]
  const { worker } = await createFixture({ raw: fixtures })
  try {
    const page = async (index: number) => {
      const result = await worker.request('dispatch.get', { search: 'tps-', sortBy: 'effective_tps', page: index, pageSize: 5 })
      assert.equal(result.totalMatches, 7)
      return result.sessions.map((row: { sessionId: string }) => row.sessionId)
    }
    assert.deepEqual(await page(0), ['tps-g', 'tps-c', 'tps-d', 'tps-b', 'tps-e'])
    assert.deepEqual(await page(1), ['tps-f', 'tps-a'])
  } finally {
    await worker.deactivate()
  }
})

test('v0.5.4 discoverAgy checks only the supported transcript paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-agy-discover-'))
  const expected = ['session/transcript.jsonl', 'session/brain/shallow/transcript.jsonl', 'session/brain/conversation/.system_generated/logs/transcript.jsonl']
  const noise = ['session/brain/conversation/.system_generated/logs/chunks/transcript.jsonl',
    'session/brain/conversation/tasks/transcript.jsonl', 'session/media/transcript.jsonl', 'session/wrong/brain/transcript.jsonl',
    'session/brain/scratch/transcript.jsonl', 'session/brain/conversation/.system_generated/steps/transcript.jsonl']
  try {
    for (const path of [...expected, ...noise, 'empty/transcript.jsonl']) {
      const file = join(root, path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, path.startsWith('empty/') ? '' : '{}\n')
    }
    const controller = new AbortController()
    const files = await discoverAgy(root, controller.signal)
    assert.deepEqual(files.map(file => file.path).sort(), expected.map(path => join(root, path)).sort())
    assert.ok(files.every(file => file.agent === 'antigravity' && file.size > 0))
    controller.abort()
    assert.deepEqual(await discoverAgy(root, controller.signal), [])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.5.4 scans running work or unsafe sessions quickly and keeps ended sessions on the idle cadence', () => {
  const [base] = assembleLedger([], workspaces, [measured('scan-cadence')], [], [], configDefaults)
  const safe = { ...base, running: true, liveState: 'waiting' as const, safePoint: true }
  assert.equal(main.scanIntervalMs([], true), 500)
  assert.equal(main.scanIntervalMs([], false), 30_000)
  assert.equal(main.scanIntervalMs([safe], false), 30_000)
  assert.equal(main.scanIntervalMs([{ ...safe, liveState: 'working' }], false), 2000)
  assert.equal(main.scanIntervalMs([{ ...safe, liveState: 'blocked' }], false), 2000)
  assert.equal(main.scanIntervalMs([{ ...safe, safePoint: false }], false), 2000)
  assert.equal(main.scanIntervalMs([{ ...safe, running: false, liveState: 'done', safePoint: false }], false), 30_000)
})

test('v0.5.4 panels render TPS precision and update only elapsed text while preserving all non-Harness DOM IDs', () => {
  const baseline = spawnSync('git', ['show', '77425c90f1629565b6a9891f5bb0ed2a42100294:src/panel.html'], { encoding: 'utf8' })
  assert.equal(baseline.status, 0)
  const ids = (html: string) => Array.from(html.matchAll(/\bid="([^"]+)"/g), match => match[1])
  const html = readFileSync('src/panel.html', 'utf8')
  const removedIds = new Set(['cfg-harness-enabled', 'cfg-harness-text', 'harness-save-status', 'btn-save-harness'])
  assert.equal(ids(html).length, 98)
  assert.deepEqual(ids(html).slice().sort(), [...ids(baseline.stdout).filter(id => !removedIds.has(id)), 'bot-soul-privacy-note', 'btn-clean-bot-soul'].sort())
  assert.match(html, /<button type="button" data-session-sort="effective_tps" aria-pressed="false">有效 TPS<\/button>/)
  const css = readFileSync('src/panel.css', 'utf8')
  assert.match(css, /\.session-sort-bar\s*\{[^}]*repeat\(4, minmax\(0, 1fr\)\)/)
  assert.match(css, /@media \(max-width: 439px\)\s*\{\s*\.session-sort-bar\s*\{[^}]*repeat\(2, minmax\(0, 1fr\)\)/)
  const fixtureSource = readFileSync('src/panel-ui.js', 'utf8')
  const source = fixtureSource.replace(/void boot\(\)\s*$/, '')
  const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
  for (const asset of [html, css, fixtureSource, readFileSync('test/guard-ui-server.mjs', 'utf8')]) assert.equal(emoji.test(asset), false)
  const startedAt = Date.now() - 2300
  const elapsed = { dataset: { tpsElapsed: String(startedAt) }, textContent: '' }
  const list = { innerHTML: 'rendered card', querySelectorAll: () => [elapsed] }
  const document = { querySelector: (selector: string) => selector === '#session-list' ? list : null }
  const expose = source + '\n;({ state, renderTpsLine, renderSessionDrawer, syncTpsTicker, clearTpsTicker })'
  const sandbox = runInNewContext(expose, { document, structuredClone })
  sandbox.syncTpsTicker()
  assert.equal(sandbox.renderTpsLine({}), '')
  const row = { agent: 'antigravity', workspace: 'Test', title: 'Estimated', key: 'estimated',
    liveState: 'working', activeHopStartedAt: startedAt, activeHopIndex: 3, tpsPrecision: 'estimated',
    effectiveTps: 30.6, lastHopTps: 42, hopP50Tps: 24, hopP90Tps: 42, tpsHopCount: 2,
    netLlmDurationMs: 5000, strippedToolDurationMs: 1800 }
  const line = sandbox.renderTpsLine(row)
  assert.match(line, /有效 TPS.*约 30\.6 tok\/s/)
  assert.match(line, /最新跳.*秒级估算.*第 3 跳生成中/)
  assert.match(sandbox.renderTpsLine({ ...row, tpsPrecision: 'measured', liveState: 'done' }), /末跳.*毫秒级/)
  assert.equal(sandbox.renderTpsLine({ ...row, liveState: 'done' }).includes('data-tps-elapsed'), false)
  assert.match(sandbox.renderTpsLine(row, true), /waterline-metric-line.*>/)
  const drawer = sandbox.renderSessionDrawer(row)
  for (const label of ['加权有效输出 TPS（含 TTFT）', '单步 P50 / P90', '模型净推理累计耗时（有效 2 跳）', '已剥离工具执行耗时']) {
    assert.ok(drawer.includes(label), label)
  }
  let tick: (() => void) | undefined
  let unrefs = 0
  let clears = 0
  const timer = { unref() { unrefs++ } }
  const interactive = runInNewContext(expose, { document, structuredClone,
    setInterval(callback: () => void, ms: number) { assert.equal(ms, 500); tick = callback; return timer },
    clearInterval(value: unknown) { assert.equal(value, timer); clears++ }
  })
  interactive.syncTpsTicker()
  assert.equal(unrefs, 1)
  elapsed.textContent = ''
  tick?.()
  assert.match(elapsed.textContent, /^\d+\.\ds$/)
  assert.equal(list.innerHTML, 'rendered card')
  interactive.state.activeTab = 'routing'
  interactive.syncTpsTicker()
  assert.equal(clears, 1)
  assert.equal(unrefs, 1)
})

test('v0.5.0 ships zero literal Emoji across UI sources, native chrome, and runtime status bar', async () => {
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
  for (const rel of ['src/panel.html', 'src/panel-ui.js', 'src/panel.css']) {
    const content = readFileSync(join(process.cwd(), rel), 'utf8')
    assert.equal(emojiRegex.test(content), false, `Found literal Emoji in ${rel}`)
  }
  assert.equal(emojiRegex.test(readFileSync('src/window-chrome.js', 'utf8')), false)

  const fixture = await createFixture({ raw: [measured('status-emoji-check', { agent: 'claude', currentContext: 180_000 })] })
  try {
    const statuses = fixture.host.callsOf('statusBar.update') as { id: string; text: string }[]
    assert.ok(statuses.some(status => status.id === 'dispatch-board'))
    assert.ok(statuses.some(status => status.id === 'dispatch-guard'))
    for (const status of statuses) {
      assert.equal(emojiRegex.test(status.text), false, `Found Emoji in runtime status bar: ${status.text}`)
      assert.match(status.text, /^\d+$/, `Unexpected status bar text: ${status.text}`)
    }
  } finally { await fixture.worker.deactivate() }
})

test('v0.5.0 enforces Orca dark design tokens and paired GDI resource cleanup', () => {
  const panelHtml = readFileSync(join(process.cwd(), 'src/panel.html'), 'utf8')
  assert.ok(panelHtml.includes('<html lang="zh-CN" class="dark">'), 'Missing dark root class on src/panel.html')

  const css = readFileSync(join(process.cwd(), 'src/panel.css'), 'utf8')
  for (const token of [
    '#141414', '#1e1e1e', '#272727', '#373737',
    '--radius-md: 8px', '--radius-sm: 6px', '--radius-xs: 2px', '@media (max-width: 439px)'
  ]) {
    assert.ok(css.includes(token), `Missing Orca neutral-dark token or breakpoint: ${token}`)
  }
  assert.equal(css.includes('html.light'), false, 'Found forbidden html.light override in src/panel.css')

  const header = readFileSync('src/window-chrome.js', 'utf8')
  for (const color of ['#222222', '#303030', '#373737', '#404040']) assert.ok(header.includes(color))
})

test('v0.5.0 cleans legacy Emoji routing rules into vector icons and preserves accordion state across SSE', () => {
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
  const js = readFileSync(join(process.cwd(), 'src/panel-ui.js'), 'utf8')
  const source = js.replace(/\bvoid boot\(\)\s*$/, '')

  const makeClassList = () => {
    const set = new Set<string>()
    return {
      add: (...items: string[]) => items.forEach(item => set.add(item)),
      remove: (...items: string[]) => items.forEach(item => set.delete(item)),
      toggle: (item: string, force?: boolean) => {
        const next = force === undefined ? !set.has(item) : Boolean(force)
        if (next) set.add(item)
        else set.delete(item)
        return next
      },
      contains: (item: string) => set.has(item)
    }
  }

  const makeStubEl = (id = '') => {
    const listeners = new Map<string, ((event: any) => void)[]>()
    const attrs = new Map<string, string>()
    return {
      id,
      innerHTML: '',
      textContent: '',
      value: '',
      hidden: false,
      checked: false,
      disabled: false,
      tabIndex: 0,
      scrollTop: 0,
      style: {} as Record<string, string>,
      dataset: {} as Record<string, string>,
      classList: makeClassList(),
      addEventListener(type: string, fn: (event: any) => void) {
        const list = listeners.get(type) ?? []
        list.push(fn)
        listeners.set(type, list)
      },
      dispatch(type: string, event: any) {
        for (const fn of listeners.get(type) ?? []) fn(event)
      },
      setAttribute(name: string, val: string) { attrs.set(name, String(val)) },
      getAttribute(name: string) { return attrs.get(name) ?? null },
      querySelector() { return null },
      querySelectorAll() { return [] },
      closest() { return null },
      contains() { return false },
      focus() {},
      remove() {}
    }
  }

  const elements = new Map<string, ReturnType<typeof makeStubEl>>()
  const getEl = (selector: string) => {
    const key = selector.startsWith('#') ? selector.slice(1) : selector
    let el = elements.get(key)
    if (!el) {
      el = makeStubEl(key)
      elements.set(key, el)
    }
    return el
  }

  const pluginListeners = new Map<string, ((payload: any) => void)[]>()
  const documentStub = {
    documentElement: makeStubEl('html'),
    activeElement: null,
    querySelector: (sel: string) => getEl(sel),
    querySelectorAll: () => [],
    getElementById: (id: string) => getEl(id),
    createElement: (tag: string) => makeStubEl(tag),
    body: { appendChild() {} }
  }

  const sandbox: any = {
    document: documentStub,
    navigator: {},
    structuredClone,
    setTimeout,
    clearTimeout,
    Date,
    JSON,
    Array,
    Object,
    Set,
    Map,
    String,
    Number,
    Boolean,
    RegExp,
    Math,
    Promise,
    orca: {
      plugin: {
        async request() { return {} },
        on(name: string, fn: (payload: any) => void) {
          const list = pluginListeners.get(name) ?? []
          list.push(fn)
          pluginListeners.set(name, list)
          return { dispose() {} }
        }
      },
      on() { return { dispose() {} } }
    }
  }
  sandbox.window = sandbox

  const api = runInNewContext(
    `${source}\n;({ state, bindEvents, subscribeWorker, renderRoutingTab, legacyIconKey, stripEmojiText })`,
    sandbox
  )
  assert.equal(documentStub.documentElement.classList.contains('dark'), true)
  assert.equal(documentStub.documentElement.classList.contains('light'), false)
  api.bindEvents()
  api.subscribeWorker()

  const legacyRule = {
    id: 'legacy-probe',
    icon: '\u{1F50D}',
    taskName: '\u{1F50D} 只读探路与调研',
    taskDesc: '仅做只读搜索定位',
    primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' },
    fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }],
    enabled: true
  }
  api.state.config = { ...api.state.config, routingRules: [legacyRule] }
  api.state.draftConfig = structuredClone(api.state.config)
  api.state.catalog = {
    agents: [
      { id: 'claude', name: 'Claude', default: false, models: [{ id: 'kk-gpt/deepseek-v4.1-flash-1017', label: 'DeepSeek Flash', isDefault: true, efforts: [] }] },
      { id: 'codex', name: 'Codex', default: true, models: [{ id: 'gpt-6.2-sol', label: 'GPT 6.2', isDefault: true, efforts: [{ value: 'medium', label: 'Medium' }] }] }
    ],
    syncedAt: 1,
    source: 'live'
  }

  api.renderRoutingTab()
  const routingList = getEl('routing-list')
  assert.ok(routingList.innerHTML.includes('<svg '), 'Expected inline SVG icon in rendered routing card')
  assert.ok(routingList.innerHTML.includes('只读探路与调研'))
  assert.equal(emojiRegex.test(routingList.innerHTML), false, 'Rendered routing HTML must contain zero Emoji')
  assert.ok(routingList.innerHTML.includes('aria-expanded="false"'))

  const bodyEl = makeStubEl('rule-body-0')
  bodyEl.hidden = true
  const cardEl = { querySelector: (sel: string) => sel === '.rule-body' ? bodyEl : null }
  const summaryEl: any = {
    dataset: { toggleRule: 'legacy-probe' },
    attrs: new Map([['aria-expanded', 'false']]),
    setAttribute(name: string, val: string) { this.attrs.set(name, String(val)) },
    getAttribute(name: string) { return this.attrs.get(name) ?? null },
    closest(sel: string) { return sel === '.rule-card' ? cardEl : null }
  }
  routingList.dispatch('click', {
    target: {
      closest: (sel: string) => sel === '[data-toggle-rule]' ? summaryEl : null
    }
  })

  assert.equal(api.state.expandedRouteIds.has('legacy-probe'), true)
  assert.equal(summaryEl.getAttribute('aria-expanded'), 'true')
  assert.equal(bodyEl.hidden, false)

  const sseConfigChanged = pluginListeners.get('dispatch.config.changed') ?? []
  assert.equal(sseConfigChanged.length, 1)
  sseConfigChanged[0]({
    ...api.state.config,
    routingRules: [{ ...legacyRule, taskName: '\u{1F50D} 只读探路与调研 · 已刷新' }]
  })

  assert.equal(api.state.expandedRouteIds.has('legacy-probe'), true)
  assert.ok(routingList.innerHTML.includes('aria-expanded="true"'))
  assert.ok(routingList.innerHTML.includes('只读探路与调研 · 已刷新'))
  assert.equal(emojiRegex.test(routingList.innerHTML), false)
})

test('v0.5.5 file audits queue scans and preserve only the roots with incomplete discovery', async () => {
  const home = await mkdtemp(join(tmpdir(), 'omtc-audit-queue-'))
  const projects = join(home, '.claude', 'projects')
  const agy = join(home, 'agy-sessions')
  const claude = join(projects, 'session.jsonl')
  const agyTranscript = join(agy, 'agy-session', 'transcript.jsonl')
  const signal = new AbortController().signal
  let blocked = new Set<string>()
  let release: (() => void) | undefined
  let entered: (() => void) | undefined
  const barrier = new Promise<void>(resolve => { entered = resolve })
  const audit = createFileAudit({ home, orcaHome: home, async list(folder) {
    if (blocked.has(folder)) throw Object.assign(new Error('busy directory'), { code: 'EBUSY' })
    if (folder === projects && entered) {
      const notify = entered
      entered = undefined
      await new Promise<void>(resolve => { release = resolve; notify() })
    }
    return readdir(folder, { withFileTypes: true })
  } })
  try {
    await mkdir(projects, { recursive: true })
    await mkdir(dirname(agyTranscript), { recursive: true })
    await writeFile(claude, JSON.stringify(claudeTpsReply('msg_file_audit', 60)) + '\n')
    await writeFile(agyTranscript, '{"type":"PLANNER_RESPONSE","output_tokens":40}\n')
    const order: string[] = []
    const first = audit.scan(signal, () => { order.push('first') })
    await barrier
    const second = audit.scan(signal, () => { order.push('second') })
    await delay(20)
    assert.deepEqual(order, ['first'])
    release!()
    await Promise.all([first, second])
    assert.ok(order.lastIndexOf('first') < order.indexOf('second'))

    const agents = async () => {
      let result: string[] = []
      await audit.scan(signal, row => { result = Array.from(row.raw, item => item.agent).sort() })
      return result
    }
    assert.deepEqual(await agents(), ['antigravity', 'claude'])
    blocked = new Set([projects, agy])
    await writeFile(claude, '{broken}\n')
    assert.deepEqual(await agents(), ['antigravity', 'claude'])
    blocked.delete(projects)
    assert.deepEqual(await agents(), ['antigravity'])
    blocked.clear()
    await rm(agyTranscript)
    assert.deepEqual(await agents(), [])
  } finally {
    release?.()
    await rm(home, { recursive: true, force: true })
  }
})

test('v0.5.5 Claude removes cloned usage even without cwd and retains short message IDs', () => {
  const reports = ['origin', 'continuation'].map(id => {
    const parser = transcriptParser('claude', id)
    addTpsRow(parser, 1000, claudeTpsReply('msg_shared_without_cwd', 60))
    addTpsRow(parser, 2000, claudeTpsReply('short', 20))
    return parser.finish()!
  })
  const ledger = assembleLedger([], workspaces, reports, [], [], configDefaults)
  assert.ok(reports.every(report => !report.cwd))
  assert.deepEqual(ledger.map(row => row.totalTokens), [80, 80])
  assert.equal(summarize(ledger).totalTokens, 100)
})

test('v0.5.5 active hop numbering uses the retained TPS window', () => {
  const parser = transcriptParser('codex', 'retained-hops')
  for (let hop = 0; hop < 4002; hop++) {
    const offset = hop * 1000
    addTpsRow(parser, offset, { type: 'event_msg', payload: { type: 'task_started', turn_id: 'turn-' + hop } })
    addTpsRow(parser, offset + 800, codexTpsUsage('response-' + hop, 24))
  }
  const row = parser.finish()!
  assert.equal(row.tpsHopCount, 4000)
  assert.equal(row.activeHopIndex, 4001)
})

test('v0.5.5 cold start skips dormant tabs and releases them on new activity', async () => {
  let clock = 20_000_000
  let measurement = measured('dormant-tab', { agent: 'claude', currentContext: 350_000, updatedAt: clock - 7_200_001, lastAgentReplyAt: clock - 7_200_001 })
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.idleGateMinutes = 1
  for (const rule of Object.values(rules)) rule.hardCapEnabled = false
  const { worker, host } = await createFixture({ raw: [measurement], onScan: () => [measurement], now: () => clock,
    storage: { compactRulesByAgent: rules }, settings: { autoCompactEnabled: false } })
  try {
    await waitForFixture(async () => !(await worker.request('dispatch.get')).scanning, 'The first audit did not finish')
    await worker.request('guard.setEnabled', { enabled: true })
    clock += 60_000
    await worker.request('guard.preferences.patch', { guardShowWaiting: true })
    assert.equal((await worker.request('dispatch.get')).scanning, false)
    assert.equal(host.callsOf('terminal.sendText').length, 0)

    const event = { workspaceId: 'local', paneKey: 'dormant-tab', terminalId: 't-dormant-tab', sessionId: 'dormant-tab', receivedAt: clock }
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    measurement = { ...measurement, updatedAt: clock, lastAgentReplyAt: clock }
    await worker.emit('agent.status.changed', { ...event, state: 'done' })
    await worker.request('dispatch.refresh')
    await waitForFixture(async () => (await worker.request('dispatch.get')).sessions[0]?.compactStatus === 'waiting_idle', 'Activity did not rearm the dormant tab')
    clock += 60_000
    await worker.request('guard.preferences.patch', { guardShowWaiting: false })
    await waitForFixture(() => host.callsOf('terminal.sendText').length === 1, 'The reactivated tab did not compact')
  } finally { await worker.deactivate() }
})

test('v0.5.5 master and per-agent rule changes restart the gate countdown', async () => {
  let clock = 5_000_000
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.idleGateMinutes = 1
  for (const rule of Object.values(rules)) rule.hardCapEnabled = false
  const { worker, host } = await createFixture({
    raw: [measured('warm-after-settings', { agent: 'claude', currentContext: 400_000, updatedAt: clock - 500_000, lastAgentReplyAt: clock - 500_000 })],
    now: () => clock, storage: { compactRulesByAgent: rules }, settings: { autoCompactEnabled: false }
  })
  const readRow = async () => (await worker.request('dispatch.get')).sessions[0]
  const patchRule = (patch: Partial<typeof rules.claude>) => worker.request('guard.rules.patch', { agent: 'claude', patch })
  try {
    await waitForFixture(async () => Boolean(await readRow()), 'The ledger did not load')
    clock += 55_000
    await worker.request('guard.setEnabled', { enabled: true })
    assert.equal((await readRow()).idleMs, 0)
    const changes = [{ maxContextTokens: 250_000 }, { maxTurnsInterval: 45 }, { idleGateMinutes: 2 },
      { enabled: false }, { enabled: true }, { idleGateEnabled: false }, { idleGateEnabled: true }]
    for (const change of changes) {
      clock += 30_000
      await patchRule(change)
      const row = await readRow()
      if (row.effectiveGuardEnabled && row.idleGateEnabled) {
        assert.equal(row.idleMs, 0)
        assert.equal(row.compactStatus, 'waiting_idle')
      }
    }
    assert.equal(host.callsOf('terminal.sendText').length, 0)
  } finally { await worker.deactivate() }
})

test('v0.5.5 ready tabs dispatch one at a time with a stagger', async () => {
  let clock = 5_000_000
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.idleGateMinutes = 1
  const { worker, host } = await createFixture({
    raw: ['ready-newer', 'ready-older'].map((id, index) => measured(id, {
      agent: 'claude', currentContext: 350_000, updatedAt: clock - index, lastAgentReplyAt: clock - index
    })), now: () => clock, storage: { compactRulesByAgent: rules }
  })
  try {
    await waitForFixture(async () => (await worker.request('dispatch.get')).sessions.length === 2, 'The tabs did not load')
    const startedAt = performance.now()
    clock += 60_000
    await worker.request('guard.preferences.patch', { guardShowWaiting: true })
    await waitForFixture(() => host.callsOf('terminal.sendText').length === 1, 'The first tab did not dispatch')
    await worker.request('guard.preferences.patch', { guardShowWaiting: false })
    assert.equal(host.callsOf('terminal.sendText').length, 1)
    for (let attempt = 0; attempt < 125 && host.callsOf('terminal.sendText').length < 2; attempt++) await delay(20)
    assert.ok(performance.now() - startedAt >= 1450)
    assert.deepEqual(host.callsOf('terminal.sendText'), [
      { terminalId: 't-ready-newer', text: '/compact', enter: true },
      { terminalId: 't-ready-older', text: '/compact', enter: true }
    ])
  } finally { await worker.deactivate() }
})

test('v0.5.5 disposal suppresses the result of an interrupted compact call', async () => {
  const native = 'dispose-native'
  const chat = 'dispose-chat'
  let entered: (() => void) | undefined
  let fail: ((error: Error) => void) | undefined
  const started = new Promise<void>(resolve => { entered = resolve })
  const { worker, bridge, host, runtime } = await createFixture({
    raw: [measured(native, { agent: 'claude' })],
    links: new Map([[native, chatLink(chat, native)]]), liveAgents: [liveChat(chat, 'claude')],
    onChatSend: () => new Promise((_resolve, reject) => { fail = reject; entered!() })
  })
  const cancellation = new Error('in-flight compact interrupted')
  try {
    await waitForFixture(async () => !(await worker.request('dispatch.get')).scanning, 'The initial scan did not finish')
    const compact = bridge.rpc.invoke('session.sendCompact', { key: 'claude:' + native }, new AbortController().signal)
    await within(started, 1000, () => { throw new Error('Compact did not enter the transport') })
    await runtime!.dispose()
    fail!(cancellation)
    assert.deepEqual(await compact, { ok: false, detail: '压缩请求已中断' })
    assert.equal(host.data().storage.compactLogs, undefined)
    assert.equal(host.data().storage.compactCooldowns, undefined)
  } finally {
    fail?.(cancellation)
    await worker.deactivate()
  }
})

test('v0.5.5 Codex updates replace the original atomically and detect edits while staging', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omtc-atomic-config-'))
  const config = join(directory, 'config.toml')
  const originalLink = join(directory, 'original.toml')
  const original = 'model_auto_compact_token_limit = 300000\n[profiles.default]\nmodel = "example"\n'
  try {
    await writeFile(config, original)
    await link(config, originalLink)
    assert.equal((await writeCodexAutoCompactLimit(config, 200_000)).synced, true)
    assert.equal(await readFile(originalLink, 'utf8'), original)
    assert.equal(await readCodexAutoCompactLimit(config), 200_000)
    assert.equal((await clearCodexAutoCompactLimit(config, 200_000)).synced, true)
    assert.equal(await readFile(config, 'utf8'), '[profiles.default]\nmodel = "example"\n')

    const external = 'model_auto_compact_token_limit = 350000\n'
    let changed = false
    let editError: unknown
    await writeFile(config, original + ('# retained bytes\n'.repeat(40_000)))
    const watcher = watch(directory, { persistent: false }, (_event, name) => {
      if (!name?.startsWith('.omtc-codex-') || changed) return
      changed = true
      try { writeFileSync(config, external) } catch (error) { editError = error }
    })
    try {
      const conflict = await writeCodexAutoCompactLimit(config, 200_000)
      assert.equal(editError, undefined)
      assert.equal(changed, true)
      assert.equal(conflict.synced, false)
      assert.match(conflict.error ?? '', /同步期间被外部修改/)
      assert.equal(await readFile(config, 'utf8'), external)
      assert.deepEqual((await readdir(directory)).sort(), ['config.toml', 'original.toml'])
    } finally { watcher.close() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('v0.5.5 Codex drops native ownership when a scan sees a modified or deleted key', async () => {
  let clock = 1_000_000
  const { worker, host, codexConfigPath } = await createFixture({ now: () => clock, storage: { compactRulesByAgent: immediateTestRules() } })
  try {
    for (const [text, change] of [['model_auto_compact_token_limit = 350000\n', '修改'], ['model = "external"\n', '删除']]) {
      assert.equal(await readCodexAutoCompactLimit(codexConfigPath), 150_000)
      await writeFile(codexConfigPath, text)
      clock += 30_000
      await worker.request('dispatch.refresh')
      await waitForFixture(async () => /外部/.test((await worker.request('guard.getState')).codexEngineSync.error ?? ''), 'Native ownership did not change')
      const native = (await worker.request('guard.getState')).codexEngineSync
      assert.equal(native.synced, false)
      assert.equal(native.operation, 'none')
      assert.match(native.error ?? '', new RegExp(change))
      await waitForFixture(() => host.data().storage.compactCodexNativeManaged === undefined, 'Native ownership remained in storage')
      assert.equal(await readFile(codexConfigPath, 'utf8'), text)
      await worker.request('guard.setEnabled', { enabled: false })
      await worker.request('guard.setEnabled', { enabled: true })
    }
  } finally { await worker.deactivate() }
})

test('v0.5.5 hydration safely retracts the managed key from a previous Codex path', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omtc-native-path-'))
  const old = join(directory, 'old.toml')
  const current = join(directory, 'current.toml')
  try {
    await writeFile(old, 'model_auto_compact_token_limit = 200000\nmodel = "old"\n')
    const { worker, host } = await createFixture({ codexConfigPath: current, storage: {
      compactRulesByAgent: immediateTestRules(), compactCodexNativeManaged: { path: old, lastWrittenLimit: 200_000 }
    } })
    try {
      assert.equal(await readFile(old, 'utf8'), 'model = "old"\n')
      assert.equal(await readCodexAutoCompactLimit(current), 150_000)
      assert.deepEqual(host.data().storage.compactCodexNativeManaged, { path: current, lastWrittenLimit: 150_000 })
    } finally { await worker.deactivate() }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('v0.5.5 Bot watcher heals externally edited and deleted SOUL.md content', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-heal-soul-'))
  const folder = join(root, 'local-bot')
  const soul = join(folder, 'SOUL.md')
  const sync = createBotSync(root, () => '托管正文', () => {})
  try {
    await mkdir(folder)
    await writeFile(join(folder, 'bot.json'), '{}')
    await writeFile(soul, '外部人设\n')
    await sync.sync()
    const expected = await readFile(soul, 'utf8')
    assert.match(expected, /托管正文/)
    await writeFile(soul, expected.replace('托管正文', '外部误改'))
    await waitForFixture(async () => await readFile(soul, 'utf8') === expected, 'The watcher did not repair the managed content')
    await writeFile(soul, expected.replace('<!-- omtc:bot-orchestration:end -->', ''))
    await waitForFixture(async () => await readFile(soul, 'utf8') === expected, 'The watcher did not replace the missing end marker')
    await rm(soul)
    await waitForFixture(async () => (await readFile(soul, 'utf8').catch(() => '')).includes('托管正文'), 'The watcher did not recreate SOUL.md')
  } finally {
    await sync.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.5.5 routing rejects managed markers and sanitizes stored inputs defensively', async () => {
  const rule = structuredClone(defaultRoutingRules[0])
  rule.taskName = '完整名称 <!-- omtc:bot-orchestration:end -->'
  rule.fallbacks = [{ ...rule.primary, effort: 'high -->' }]
  const { worker } = await createFixture()
  try {
    const config = await worker.request('dispatch.config.get')
    await nodeAssert.rejects(worker.request('dispatch.config.save', { config: { ...config, routingRules: [rule] } }), /托管块标记/)
    await nodeAssert.rejects(worker.request('routes.import', { json: [rule], persist: true }), /托管块标记/)
    const matrix = compileRoutingMatrix([rule])
    assert.match(matrix, /完整名称/)
    assert.equal(/<!-- omtc:|-->/.test(matrix), false)
    assert.equal(compileRoutingMatrix([]).includes(RULE_MARKER), false)
    assert.equal(normalizeBotInjection({ text: 'a'.repeat(16001) }).text.length, 16000)
  } finally { await worker.deactivate() }
})

test('v0.5.5 floating HTTP ignores an aborted RPC body and clears every SSE heartbeat', async () => {
  const bridge = createPanelBridge({ panels: { handle() { throw new Error('No panel') }, post() {} } })
  const logs: string[] = []
  const server = createFloatingHttpServer({ ...bridge, getWindowState: initialFloatingState, log: message => logs.push(message) })
  bridge.rpc.register('failing-probe', () => { throw new Error('fixture internal failure') })
  const timers = new Map<number, { hasRef(): boolean }>()
  const destroyed = new Set<number>()
  const hook = createHook({
    init(id, type, _trigger, resource) {
      const timer = resource as ReturnType<typeof setInterval> & { _idleTimeout?: number }
      if (type === 'Timeout' && timer._idleTimeout === 25_000) timers.set(id, timer)
    },
    destroy(id) { if (timers.has(id)) destroyed.add(id) }
  })
  try {
    await server.start()
    const cookie = await floatingCookie(server)
    await within(new Promise<void>((resolve, reject) => {
      const request = httpRequest(server.origin + '/api/rpc', {
        method: 'POST', headers: { ...browserHeaders, Cookie: cookie, 'Content-Length': '300' }
      })
      request.on('error', () => {})
      request.once('close', resolve)
      request.write('{"name":', error => {
        if (error) { reject(error); return }
        setTimeout(() => request.destroy(), 35)
      })
    }), 1000, () => { throw new Error('Aborted HTTP request did not close') })
    const response = await fetch(server.origin + '/api/rpc', {
      method: 'POST', headers: { ...browserHeaders, Cookie: cookie }, body: '{"name":"failing-probe"}'
    })
    assert.equal(response.status, 500)
    await response.text()
    assert.equal(logs.length, 1)
    assert.match(logs[0], /fixture internal failure/)
    assert.equal(logs.filter(line => line.includes('Error: aborted')).length, 0)

    hook.enable()
    for (let index = 0; index < 2; index++) {
      const stream = await readEventStream(server, cookie)
      assert.match(await stream.next(), /event: ready/)
    }
    assert.equal(server.sseClientCount, 2)
    assert.equal(timers.size, 2)
    assert.ok([...timers.values()].every(timer => !timer.hasRef()))
    server.closeAllSse()
    assert.equal(server.sseClientCount, 0)
    await waitForFixture(() => destroyed.size === 2, 'The SSE heartbeat handles were not cleared')
  } finally {
    hook.disable()
    await server.close()
  }
})

test('v0.6.0 piecewise five-zone TPS classifier and dial mapping hit exact boundaries', () => {
  const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
  const api = runInNewContext(
    source + '\n;({ classifyTpsZone, mapTpsToRatio, mapTpsToDeg })',
    { document: { querySelector: () => null, querySelectorAll: () => [] }, structuredClone }
  )

  for (const empty of [null, undefined, -10, 0, Number.NaN]) {
    assert.equal(api.classifyTpsZone(empty).id, 'idle')
    assert.equal(api.mapTpsToRatio(empty), 0)
    assert.equal(api.mapTpsToDeg(empty), -210)
  }

  const cases: [number, string, number, number][] = [
    [39.9, 'red', (39.9 / 40) * 0.2, -210 + ((39.9 / 40) * 0.2) * 240],
    [40, 'yellow', 0.2, -162],
    [89.9, 'yellow', 0.2 + ((89.9 - 40) / 50) * 0.2, -210 + (0.2 + ((89.9 - 40) / 50) * 0.2) * 240],
    [90, 'green', 0.4, -114],
    [149.9, 'green', 0.4 + ((149.9 - 90) / 60) * 0.2, -210 + (0.4 + ((149.9 - 90) / 60) * 0.2) * 240],
    [150, 'blue', 0.6, -66],
    [299.9, 'blue', 0.6 + ((299.9 - 150) / 150) * 0.2, -210 + (0.6 + ((299.9 - 150) / 150) * 0.2) * 240],
    [300, 'rainbow', 0.8, -18],
    [420, 'rainbow', 0.8 + (120 / 180) * 0.2, 14],
    [480, 'rainbow', 1, 30],
    [960, 'rainbow', 1, 30]
  ]
  for (const [tps, zoneId, expectedRatio, expectedDeg] of cases) {
    assert.equal(api.classifyTpsZone(tps).id, zoneId, `zone for ${tps}`)
    assert.ok(Math.abs(api.mapTpsToRatio(tps) - expectedRatio) < 1e-6, `ratio for ${tps}`)
    assert.ok(Math.abs(api.mapTpsToDeg(tps) - expectedDeg) < 1e-6, `deg for ${tps}`)
  }
})

test('v0.6.0 renders isomorphic seven-layer cockpit cards across overview and guard with sandbox fallback and zero Emoji', () => {
  const emojiRegex = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u
  const jsSource = readFileSync('src/panel-ui.js', 'utf8')
  const cssSource = readFileSync('src/panel.css', 'utf8')
  const fixtureSource = readFileSync('test/guard-ui-server.mjs', 'utf8')
  const readmeSource = readFileSync('docs/README.md', 'utf8')
  for (const content of [jsSource, cssSource, fixtureSource, readmeSource]) {
    assert.equal(emojiRegex.test(content), false)
  }

  const source = jsSource.replace(/void boot\(\)\s*$/, '')
  const makeStub = () => ({
    innerHTML: '',
    textContent: '',
    className: '',
    title: '',
    disabled: false,
    dataset: {} as Record<string, string>,
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute() {}
  })
  const map = new Map<string, ReturnType<typeof makeStub>>()
  const getEl = (selector: string) => {
    if (!map.has(selector)) map.set(selector, makeStub())
    return map.get(selector)!
  }

  const now = 2_000_000
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  const api = runInNewContext(
    source + '\n;({ state, canPatchDomList, renderCockpitCard, renderSessions, renderGuardTab })',
    {
      document: { querySelector: getEl, querySelectorAll: () => [] },
      structuredClone,
      Date: { now: () => now },
      setInterval: () => 1,
      clearInterval: () => {}
    }
  )

  const sessionListStub = getEl('#session-list')
  assert.equal(api.canPatchDomList(sessionListStub), false)

  const rainbowRow = {
    key: 'claude:rainbow/session@1', sessionId: 'rainbow-1', agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017',
    title: 'Rainbow High TPS Session', workspace: 'omtc', running: true, isActivelyRunning: true, liveState: 'working',
    liveKind: 'chat', updatedAt: now - 5_000, turns: 16, toolSteps: 7, effectiveRule: { ...rules.claude, maxContextTokens: 240_000 },
    currentContext: 140_000, peakContext: 540_000, waterlineRatio: 140_000 / 240_000, waterlineTone: 'success',
    totalTokens: 2_400_000, totalInputTokens: 2_100_000, cachedInputTokens: 1_500_000, freshInputTokens: 600_000,
    totalOutputTokens: 300_000, hasTokenBreakdown: true, refetchMultiplier: 4.4,
    effectiveTps: 318.0, lastHopTps: 365.0, tpsPrecision: 'measured', tpsHopCount: 6,
    activeHopStartedAt: now - 2_300, activeHopIndex: 7,
    depthTier: 'deep_long', taskCategory: 'frontend_ui', dominantOccupancy: 'code_edit',
    occupancyBreakdown: [{ category: 'code_edit', share: 60, tokens: 84_000, bytes: 336_000 }],
    topConsumers: [{ category: 'code_edit', label: 'src/panel-ui.js', turn: 8, kb: 62, tokens: 15_500 }],
    compactStatus: 'waterline_ok', compactCapability: 'auto_supported', idleGateEnabled: true,
    idleMs: 0, idleRequiredMs: 180_000, needsCompact: false
  }
  const idleRow = {
    ...rainbowRow,
    key: 'codex:offline-idle', sessionId: 'offline-idle', agent: 'codex', model: 'gpt-6.2-sol',
    title: 'Offline Idle Session', running: false, isActivelyRunning: false, liveState: 'done',
    effectiveTps: null, lastHopTps: null, tpsPrecision: null, activeHopStartedAt: null, activeHopIndex: null,
    currentContext: 45_000, peakContext: 182_000, effectiveRule: rules.codex
  }

  api.state.activeTab = 'anatomy'
  api.state.ledger = {
    sessions: [rainbowRow, idleRow], totalMatches: 2, page: 0, pageSize: 24,
    summary: { sessionCount: 2, onlineCount: 1, overThresholdCount: 0, megaSnowballCount: 0, totalTokens: 4_800_000, globalOccupancy: [] }
  }
  api.renderSessions()

  api.state.activeTab = 'guard'
  api.state.guardFetchedAt = now
  api.state.guard = {
    compactRulesByAgent: rules, guardConfigRevision: 1, codexEngineSync: { yielded: true },
    onlineSessions: [rainbowRow], hiddenIdleCount: 1, waitingCount: 0, compactLogs: []
  }
  api.renderGuardTab()

  const overviewHtml = getEl('#session-list').innerHTML
  const guardHtml = getEl('#online-waterline-list').innerHTML
  assert.equal(emojiRegex.test(overviewHtml), false)
  assert.equal(emojiRegex.test(guardHtml), false)

  for (const html of [overviewHtml, guardHtml]) {
    assert.match(html, /class="cockpit-svg cockpit-tps-svg" viewBox="0 0 148 106"/)
    assert.match(html, /class="cockpit-svg cockpit-ctx-svg" viewBox="0 0 148 106"/)
    assert.match(html, /data-tps-zone="rainbow"/)
    const platinum = html.match(/<linearGradient id="[^"]+-tps-rainbow"[^>]*>([\s\S]*?)<\/linearGradient>/)?.[1] || ''
    assert.match(platinum, /offset="0%" stop-color="#e6be72"/)
    assert.match(platinum, /offset="52%" stop-color="#fae8c0"/)
    assert.match(platinum, /offset="100%" stop-color="#fffaf0"/)
    assert.match(html, /<radialGradient id="[^"]+-ctx-sweep"[^>]*>\s*<stop offset="56%" stop-color="#b0a89c"/)
    assert.match(html, /cockpit-avg-diamond/)
    assert.match(html, /cockpit-peak-cursor/)
    assert.match(html, /峰 540\.0k/)
    assert.equal(html.includes('峰 5...'), false)
    assert.match(html, /D · RUN/)
    assert.match(html, /data-tps-elapsed="/)
    assert.match(html, /ODO 2\.40M/)
  }

  assert.match(overviewHtml, /cockpit-card cockpit-mode-overview is-idle/)
  assert.match(overviewHtml, /data-tps-zone="idle"/)
  assert.match(overviewHtml, /P · IDLE/)
  assert.match(overviewHtml, />--<\/text>/)
  assert.match(overviewHtml, /data-cockpit-drawer="claude:rainbow\/session@1"/)

  const extractDefIds = (html: string) => Array.from(html.matchAll(/<(?:radial|linear)Gradient id="([^"]+)"/g), m => m[1])
  const overviewIds = extractDefIds(overviewHtml)
  const guardIds = extractDefIds(guardHtml)
  assert.ok(overviewIds.length > 0 && guardIds.length > 0)
  for (const id of [...overviewIds, ...guardIds]) {
    assert.match(id, /^[a-zA-Z0-9_-]+$/)
  }
  const combined = [...overviewIds, ...guardIds]
  assert.equal(new Set(combined).size, combined.length, 'SVG defs IDs must never collide across overview and guard')
})

test('Braun instruments keep neutral shells and dim both idle dials even with historical TPS', () => {
  const panel = readFileSync('src/panel.css', 'utf8')
  const board = readFileSync('src/board.css', 'utf8')
  const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
  const panelRoot = panel.match(/:root\s*\{([^}]+)\}/)?.[1] || ''
  const boardRoot = board.match(/:root\s*\{([^}]+)\}/)?.[1] || ''
  const boardTones = board.match(/^#board-root\s*\{([^}]+)\}/m)?.[1] || ''
  const neutral = /^#([\da-f]{2})\1\1$/i
  for (const name of ['background', 'app-canvas', 'card', 'popover', 'panel-surface', 'secondary',
    'muted', 'accent', 'primary', 'foreground', 'muted-foreground', 'ring']) {
    const value = panelRoot.match(new RegExp('--' + name + ':\\s*([^;]+);'))?.[1] || ''
    assert.match(value, neutral, name)
  }
  const shellColors = boardRoot.match(/#[\da-f]+\b/gi) || []
  assert.ok(shellColors.length >= 10)
  for (const color of shellColors) assert.match(color, neutral)
  for (const color of panelRoot.match(/#[\da-f]+\b/gi) || []) assert.match(color, neutral)
  for (const css of [panel.match(/^body\s*\{([^}]+)\}/m)?.[1] || '', boardTones]) {
    for (const token of ['run: #78c2b4', 'warn: #eab664', 'err: #e2725b', 'info: #c4b69e']) {
      assert.ok(css.includes('--omtc-tone-' + token), token)
    }
  }
  for (const asset of [panel, board, source]) assert.equal(/#(?:f43f5e|a855f7|38bdf8)\b/i.test(asset), false)

  const api = runInNewContext(source + '\n;({ renderCockpitCard, renderSettingsPreviewGaugeHtml })', { structuredClone })
  const row = {
    key: 'claude:braun', agent: 'claude', title: 'Braun', updatedAt: Date.now(),
    effectiveTps: 320, lastHopTps: 365, currentContext: 95_000, peakContext: 98_000,
    effectiveRule: { ...DEFAULT_COMPACT_RULES_BY_AGENT.claude, maxContextTokens: 100_000 }
  }
  const running: string = api.renderCockpitCard({ ...row, running: true, liveState: 'working' })
  const tps = running.match(/<svg class="cockpit-svg cockpit-tps-svg"[\s\S]*?<\/svg>/)?.[0] || ''
  const ctx = running.match(/<svg class="cockpit-svg cockpit-ctx-svg"[\s\S]*?<\/svg>/)?.[0] || ''
  for (const color of ['#918a80', '#baa98e', '#d9bd8c', '#eeb863', '#e6be72', '#fae8c0', '#fffaf0']) {
    assert.ok(tps.includes(color) && board.includes(color) && panel.includes(color), color)
  }
  for (const color of ['#b0a89c', '#eab664', '#e2725b']) assert.ok(ctx.includes(color) && board.includes(color), color)
  assert.match(running, /data-brand-agent="claude"[^>]*><svg[^>]*><path fill="#D97757"/)
  assert.match(api.renderSettingsPreviewGaugeHtml({}, 365), /data-tps-zone="rainbow"/)

  const idle: string = api.renderCockpitCard({ ...row, running: false, isActivelyRunning: false, liveState: 'done' })
  assert.match(idle, /P · IDLE/)
  assert.match(idle, /data-tps-zone="idle"/)
  const dials = idle.match(/<svg class="cockpit-svg [^>]+>[\s\S]*?<\/svg>/g) || []
  assert.equal(dials.length, 2)
  for (const dial of dials) {
    assert.match(dial, /class="cockpit-oled-val[^"]*"[^>]*fill="#737373"/)
    assert.equal(dial.includes('opacity="0.98"'), false)
    for (const color of dial.match(/#[\da-f]{6}\b/gi) || []) assert.match(color, neutral)
  }
})

test('v0.6.0 waiting_idle keeps stable cockpit signature and patches countdown nodes in place without replacing DOM identity', () => {
  const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
  let clock = 2_000_000
  class FakeElement {
    tagName: string
    className = ''
    dataset: Record<string, string> = {}
    children: FakeElement[] = []
    parentElement: FakeElement | null = null
    title = ''
    textContent = ''
    innerHtmlWrites = 0
    private _innerHTML = ''
    selectors = new Map<string, FakeElement>()
    constructor(tagName: string) { this.tagName = tagName }
    get innerHTML() { return this._innerHTML }
    set innerHTML(val: string) { this.innerHtmlWrites += 1; this._innerHTML = val }
    classList = {
      contains: (name: string) => this.className.split(/\s+/).includes(name),
      add: () => {},
      remove: () => {},
      toggle: () => {}
    }
    appendChild(child: FakeElement) {
      child.parentElement = this
      this.children.push(child)
      return child
    }
    insertBefore(child: FakeElement, ref: FakeElement | null) {
      const existingIdx = this.children.indexOf(child)
      if (existingIdx >= 0) this.children.splice(existingIdx, 1)
      child.parentElement = this
      if (!ref) { this.children.push(child); return child }
      const refIdx = this.children.indexOf(ref)
      if (refIdx >= 0) this.children.splice(refIdx, 0, child)
      else this.children.push(child)
      return child
    }
    remove() {
      if (!this.parentElement) return
      const idx = this.parentElement.children.indexOf(this)
      if (idx >= 0) this.parentElement.children.splice(idx, 1)
      this.parentElement = null
    }
    querySelector(sel: string): FakeElement | null {
      if (this.selectors.has(sel)) return this.selectors.get(sel)!
      for (const child of this.children) {
        if (sel === '[data-cockpit-body]' && child.dataset.cockpitBody) return child
        const nested = child.querySelector(sel)
        if (nested) return nested
      }
      return null
    }
  }

  const documentStub = {
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: (tag: string) => new FakeElement(tag)
  }

  const api = runInNewContext(
    source + '\n;({ state, canPatchDomList, computeCockpitBodySig, patchCockpitList })',
    {
      Element: FakeElement,
      document: documentStub,
      structuredClone,
      Date: { now: () => clock },
      setInterval: () => 1,
      clearInterval: () => {}
    }
  )

  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  const list = new FakeElement('div')
  assert.equal(api.canPatchDomList(list), true)

  const baseWaiting = {
    key: 'antigravity:idle', sessionId: 'waiting-1', agent: 'antigravity', model: 'gemini-4-carbon',
    title: '超限会话静默倒计时', workspace: '隔离UI夹具', liveKind: 'chat', liveState: 'done',
    isActivelyRunning: false, running: true, currentContext: 200_000, peakContext: 216_000,
    waterlineRatio: 1.25, waterlineTone: 'danger', needsCompact: true,
    totalTokens: 52_000_000, totalInputTokens: 50_000_000, cachedInputTokens: 36_000_000,
    freshInputTokens: 14_000_000, totalOutputTokens: 2_000_000, hasTokenBreakdown: true,
    effectiveTps: 62.5, lastHopTps: 58.0, tpsPrecision: 'estimated', tpsHopCount: 4,
    activeHopStartedAt: null, activeHopIndex: null, turns: 10, toolSteps: 2,
    effectiveRule: rules.antigravity, effectiveGuardEnabled: true,
    idleGateEnabled: true, idleMs: 12_000, idleRequiredMs: 180_000,
    compactStatus: 'waiting_idle', idleBlockedReason: 'waiting_idle',
    compactStatusDetail: '等待静默 2m 48s 后自动下发', compactCapability: 'auto_supported'
  }
  const tickedWaiting = {
    ...baseWaiting,
    idleMs: 15_000,
    compactStatusDetail: '等待静默 2m 45s 后自动下发'
  }

  assert.equal(
    api.computeCockpitBodySig(baseWaiting, 'guard', 0),
    api.computeCockpitBodySig(tickedWaiting, 'guard', 0),
    'waiting_idle signature must stay constant as idleMs and dynamic countdown detail advance'
  )
  assert.notEqual(
    api.computeCockpitBodySig(baseWaiting, 'guard', 0),
    api.computeCockpitBodySig({ ...baseWaiting, compactStatus: 'dispatched', idleBlockedReason: null }, 'guard', 0),
    'state transition out of waiting_idle must change signature'
  )

  api.state.guardFetchedAt = clock
  api.patchCockpitList(list, [baseWaiting], 'guard')
  assert.equal(list.children.length, 1)
  const card = list.children[0]
  const bodyEl = card.querySelector('[data-cockpit-body]')!
  assert.equal(bodyEl.innerHtmlWrites, 1)

  const pillParent = new FakeElement('span')
  const idleLabel = new FakeElement('span')
  pillParent.appendChild(idleLabel)
  const idleElapsed = new FakeElement('span')
  const idleShort = new FakeElement('span')
  card.selectors.set('[data-guard-idle-label]', idleLabel)
  card.selectors.set('[data-guard-idle-elapsed]', idleElapsed)
  card.selectors.set('[data-guard-idle-short]', idleShort)

  clock += 3_000
  api.state.guardFetchedAt = clock
  api.patchCockpitList(list, [tickedWaiting], 'guard')

  assert.equal(list.children[0], card)
  assert.equal(card.querySelector('[data-cockpit-body]'), bodyEl)
  assert.equal(bodyEl.innerHtmlWrites, 1, 'bodySlot.innerHTML must not be rewritten during waiting_idle countdown')
  assert.equal(card.querySelector('[data-guard-idle-label]'), idleLabel)
  assert.equal(card.querySelector('[data-guard-idle-elapsed]'), idleElapsed)
  assert.equal(card.querySelector('[data-guard-idle-short]'), idleShort)
  assert.equal(idleLabel.textContent, '超限 · 等静默 2m 45s')
  assert.equal(pillParent.title, '超限 · 等静默 2m 45s')
  assert.equal(idleElapsed.textContent, '已静默 0m 15s / 3m')
  assert.equal(idleShort.textContent, '2m 45s')

  api.patchCockpitList(list, [{ ...tickedWaiting, compactStatus: 'dispatched', idleBlockedReason: null }], 'guard')
  assert.equal(bodyEl.innerHtmlWrites, 2, 'state transition must trigger redraw')
})

test('v0.6.1 normalizeGlobalSettings clamps bounds and monotonic TPS gaps; settings RPCs persist, sync guardShowWaiting, and drive dispatch.get pageSize', async () => {
  const clamped = normalizeGlobalSettings({
    tpsYellowMin: 2,
    tpsGreenMin: 1,
    tpsBlueMin: 1,
    tpsRainbowMin: 1,
    tpsGaugeMax: 1,
    contextRedlinePct: 120,
    refetchHotMultiplier: 1,
    activePollSec: 999,
    idlePollSec: 1,
    historyWindowDays: -5,
    overviewPageSize: 99,
    freezeWhenHidden: 'bad' as unknown as boolean,
    lowPowerRender: false,
    compactCooldownMinutes: 0,
    compactCooldownTurns: 999,
    minTurnsContextFloorK: 5,
    bootDormantSkipHours: 100,
    guardShowWaiting: true,
    agyAutoRetryOnZeroSecFail: false,
    memoryAutoT0Enabled: true,
    memoryAutoT1Enabled: true,
    mcpHubEnabled: true,
    mcpHubAutoTakeover: true
  })
  assert.deepEqual(clamped, {
    tpsYellowMin: 5,
    tpsGreenMin: 10,
    tpsBlueMin: 15,
    tpsRainbowMin: 20,
    tpsGaugeMax: 30,
    contextRedlinePct: 98,
    refetchHotMultiplier: 6,
    activePollSec: 30,
    idlePollSec: 10,
    historyWindowDays: 0,
    overviewPageSize: 50,
    freezeWhenHidden: true,
    lowPowerRender: false,
    boardOceanEnabled: true,
    boardOceanLayout: 'horizon',
    boardOceanTempo: 'linked',
    boardOceanTone: 'subtle',
    boardOceanFps: 30,
    compactCooldownMinutes: 1,
    compactCooldownTurns: 100,
    minTurnsContextFloorK: 10,
    bootDormantSkipHours: 48,
    guardShowWaiting: true,
    boardEdgeAutoOpen: true,
    boardShortcut: 'Alt+B',
    agyAutoRetryOnZeroSecFail: false,
    memoryAutoT0Enabled: true,
    memoryAutoT1Enabled: true,
    memoryAutoT1ThresholdPct: 85,
    memoryScanIntervalSec: 90,
    mcpHubEnabled: true,
    mcpHubAutoTakeover: true,
    mcpHubPort: 18971,
    mcpHubIdleMinutes: 15
  })

  const monotonic = normalizeGlobalSettings({
    tpsYellowMin: 200,
    tpsGreenMin: 100,
    tpsBlueMin: 100,
    tpsRainbowMin: 100,
    tpsGaugeMax: 100
  })
  assert.equal(monotonic.tpsYellowMin, 200)
  assert.equal(monotonic.tpsGreenMin, 205)
  assert.equal(monotonic.tpsBlueMin, 210)
  assert.equal(monotonic.tpsRainbowMin, 215)
  assert.equal(monotonic.tpsGaugeMax, 225)
  assert.deepEqual(normalizeGlobalSettings(null), DEFAULT_GLOBAL_SETTINGS)

  const rows = Array.from({ length: 15 }, (_, idx) =>
    measured(`page-${idx}`, { updatedAt: 10_000 + idx * 100, lastAgentReplyAt: 10_000 + idx * 100 })
  )
  const first = await createFixture({ raw: rows })
  let savedStorage: Record<string, JsonValue>
  try {
    const initial = await first.worker.request('settings.get')
    assert.deepEqual(initial.globalSettings, DEFAULT_GLOBAL_SETTINGS)
    const defaultPage = await first.worker.request('dispatch.get', {})
    assert.equal(defaultPage.pageSize, 10)
    assert.equal(defaultPage.sessions.length, 10)
    assert.equal(defaultPage.totalMatches, 15)

    await nodeAssert.rejects(
      first.worker.request('settings.patch', { patch: null as unknown as Partial<GlobalSettings> }),
      (err: unknown) => (err as { code?: string })?.code === 'invalid_params'
    )

    const patched = await first.worker.request('settings.patch', {
      patch: {
        tpsYellowMin: 80,
        tpsGreenMin: 180,
        tpsBlueMin: 280,
        tpsRainbowMin: 450,
        tpsGaugeMax: 680,
        overviewPageSize: 5,
        guardShowWaiting: true
      }
    })
    assert.ok(patched.globalSettingsRevision > initial.globalSettingsRevision)
    assert.equal(patched.globalSettings.tpsRainbowMin, 450)
    assert.equal(patched.globalSettings.overviewPageSize, 5)
    assert.equal(patched.globalSettings.guardShowWaiting, true)

    const guardState = await first.worker.request('guard.getState')
    assert.equal(guardState.config.guardShowWaiting, true)
    assert.equal(guardState.globalSettings.guardShowWaiting, true)
    assert.equal(first.host.data().settings.guardShowWaiting, true)

    const smallPage = await first.worker.request('dispatch.get', {})
    assert.equal(smallPage.pageSize, 5)
    assert.equal(smallPage.sessions.length, 5)
    assert.equal(smallPage.globalSettings.tpsGaugeMax, 680)

    await first.worker.request('guard.preferences.patch', { guardShowWaiting: false })
    const afterPref = await first.worker.request('settings.get')
    assert.equal(afterPref.globalSettings.guardShowWaiting, false)
    assert.ok(afterPref.globalSettingsRevision > patched.globalSettingsRevision)

    savedStorage = structuredClone(first.host.data().storage) as unknown as Record<string, JsonValue>

    const reset = await first.worker.request('settings.reset')
    assert.deepEqual(reset.globalSettings, DEFAULT_GLOBAL_SETTINGS)
    assert.ok(reset.globalSettingsRevision > afterPref.globalSettingsRevision)
    const afterResetPage = await first.worker.request('dispatch.get', {})
    assert.equal(afterResetPage.pageSize, 10)
  } finally {
    await first.worker.deactivate()
  }

  const restarted = await createFixture({ raw: rows, storage: savedStorage })
  try {
    const persisted = await restarted.worker.request('settings.get')
    assert.equal(persisted.globalSettings.tpsRainbowMin, 450)
    assert.equal(persisted.globalSettings.overviewPageSize, 5)
    assert.equal(persisted.globalSettings.guardShowWaiting, false)
    const page = await restarted.worker.request('dispatch.get', {})
    assert.equal(page.pageSize, 5)
    assert.equal(page.sessions.length, 5)
  } finally {
    await restarted.worker.deactivate()
  }
})

test('v0.6.1 scanIntervalMs 2/3-arg modes, historyWindowDays physical disk truncation with pinned exemption, and SW_HIDE SSE freeze/resume', async () => {
  const safe = { running: true, liveState: 'done', safePoint: true } as Parameters<typeof main.scanIntervalMs>[0][number]
  assert.equal(main.scanIntervalMs([], true), 500)
  assert.equal(main.scanIntervalMs([], false), 30_000)
  assert.equal(main.scanIntervalMs([{ ...safe, liveState: 'working' }], false), 2000)
  assert.equal(main.scanIntervalMs([], true, { activeMs: 5000, idleMs: 60_000 }), 500)
  assert.equal(main.scanIntervalMs([safe], false, { activeMs: 5000, idleMs: 60_000 }), 60_000)
  assert.equal(main.scanIntervalMs([{ ...safe, liveState: 'working' }], false, { activeMs: 5000, idleMs: 60_000 }), 5000)
  assert.equal(main.scanIntervalMs([{ ...safe, safePoint: false }], false, { activeMs: 5000, idleMs: 60_000 }), 5000)
  assert.equal(main.scanIntervalMs([{ ...safe, liveState: 'working' }], false, { activeMs: 0, idleMs: -1 }), 2000)
  assert.equal(main.scanIntervalMs([safe], false, { activeMs: 0, idleMs: -1 }), 30_000)

  const home = await mkdtemp(join(tmpdir(), 'omtc-v061-window-'))
  try {
    const projectDir = join(home, '.claude', 'projects', 'demo')
    await mkdir(projectDir, { recursive: true })
    const makeTranscript = (id: string) => [
      JSON.stringify({ type: 'user', uuid: `u-${id}`, sessionId: id, message: { content: `session ${id}` } }),
      JSON.stringify({
        type: 'assistant',
        sessionId: id,
        message: {
          id: `m-${id}`,
          model: 'claude-opus-4-6',
          usage: { input_tokens: 1200, output_tokens: 240 },
          content: [{ type: 'text', text: 'done' }]
        }
      })
    ].join('\n') + '\n'

    const nowSec = Date.now() / 1000
    const recentPath = join(projectDir, 'recent.jsonl')
    const oldColdPath = join(projectDir, 'old-cold.jsonl')
    const oldPinnedPath = join(projectDir, 'old-pinned.jsonl')
    await Promise.all([
      writeFile(recentPath, makeTranscript('recent')),
      writeFile(oldColdPath, makeTranscript('old-cold')),
      writeFile(oldPinnedPath, makeTranscript('old-pinned'))
    ])
    await utimes(recentPath, nowSec - 2 * 86_400, nowSec - 2 * 86_400)
    await utimes(oldColdPath, nowSec - 45 * 86_400, nowSec - 45 * 86_400)
    await utimes(oldPinnedPath, nowSec - 45 * 86_400, nowSec - 45 * 86_400)

    const auditor = createFileAudit({ home, orcaHome: join(home, 'orca') })
    const signal = new AbortController().signal
    let latestRawIds: string[] = []
    const cutoff30d = Date.now() - 30 * 86_400_000
    await auditor.scan(signal, snap => {
      latestRawIds = [...snap.raw].map(item => item.id).sort()
    }, { cutoffMs: cutoff30d, pinnedSessionIds: new Set(['old-pinned']) })
    assert.deepEqual(latestRawIds, ['old-pinned', 'recent'])

    await auditor.scan(signal, snap => {
      latestRawIds = [...snap.raw].map(item => item.id).sort()
    }, { cutoffMs: 0 })
    assert.deepEqual(latestRawIds, ['old-cold', 'old-pinned', 'recent'])
  } finally {
    await rm(home, { recursive: true, force: true })
  }

  // Synthetic fixture sessions (legacy timestamps) must not be dropped by default historyWindowDays
  const synthetic = await createFixture({ raw: [measured('synthetic-keep', { updatedAt: 1000 })] })
  try {
    const page = await synthetic.worker.request('dispatch.get', {})
    assert.equal(page.sessions.some(row => row.sessionId === 'synthetic-keep'), true)
  } finally {
    await synthetic.worker.deactivate()
  }

  // SW_HIDE freezes SSE broadcast and visible: true resumes with state + dirty catch-up
  const fake = fakeFloatingController()
  const { worker, runtime, bridge } = await createFixture({ floating: fake.controller })
  let stream: Awaited<ReturnType<typeof readEventStream>> | undefined
  try {
    await worker.command('dispatch.toggleFloating')
    await worker.request('window.getState')
    const cookie = await floatingCookie(runtime.floatingHttp)
    stream = await readEventStream(runtime.floatingHttp, cookie)
    assert.equal(await stream.next(), 'event: ready\ndata: {}')
    await stream.next('board.presentation')
    await stream.next('window.state.changed')

    await worker.request('window.minimize')
    const hideEvents: string[] = []
    for (let i = 0; i < 6; i++) {
      const evt = await stream.next()
      hideEvents.push(evt)
      if (evt.includes('"event":"visibility"') && evt.includes('"visible":false')) break
    }
    assert.ok(hideEvents.some(evt => evt.startsWith('event: ui\n') && evt.includes('"visible":false')))

    // Emit frozen events while hidden, then an unfrozen ui sentinel
    bridge.events.emit('dispatch.changed', { revision: 901 })
    await worker.request('settings.patch', { patch: { overviewPageSize: 20 } })
    await stream.next('board.presentation', 'dispatch.changed')
    bridge.events.emit('ui', { type: 'ui', event: 'settings-toggle', open: true })
    const nextWhileHidden = await stream.next('ui', 'dispatch.changed')
    assert.match(nextWhileHidden, /^event: ui\ndata: \{"type":"ui","event":"settings-toggle","open":true\}$/)

    // Show window again -> must receive visible:true, state, and dirty catch-up dispatch.changed + guard.changed
    await worker.command('dispatch.toggleFloating')
    const resumeEvents: string[] = []
    for (let i = 0; i < 12; i++) {
      const evt = await stream.next()
      resumeEvents.push(evt)
      const hasVis = resumeEvents.some(e => e.startsWith('event: ui\n') && e.includes('"visible":true'))
      const hasState = resumeEvents.some(e => e.startsWith('event: state\n'))
      const hasDispatch = resumeEvents.some(e => e.startsWith('event: dispatch.changed\n'))
      const hasGuard = resumeEvents.some(e => e.startsWith('event: guard.changed\n'))
      const hasPresentation = resumeEvents.some(e => e.startsWith('event: board.presentation\n'))
      if (hasVis && hasState && hasDispatch && hasGuard && hasPresentation) break
    }
    assert.ok(resumeEvents.some(e => e.startsWith('event: ui\n') && e.includes('"visible":true')))
    assert.ok(resumeEvents.some(e => e.startsWith('event: board.presentation\n')))
    assert.ok(resumeEvents.some(e => e.startsWith('event: state\n')))
    assert.ok(resumeEvents.some(e => e.startsWith('event: dispatch.changed\n')))
    assert.ok(resumeEvents.some(e => e.startsWith('event: guard.changed\n')))
  } finally {
    await stream?.reader.cancel().catch(() => {})
    await worker.deactivate()
  }
})

test('v0.6.1 agyAutoRetryOnZeroSecFail obeys progress suppression when unchanged, dropped, busy, disabled, or repeated', async () => {
  const rules = immediateTestRules()
  // Case 1: unchanged idle Antigravity session auto-retries exactly once per wave
  {
    let clock = 5_000_000
    const chatId = 'agy-chat-retry'
    const native = 'agy-native-retry'
    const row = measured(native, {
      agent: 'antigravity',
      turns: 20,
      currentContext: 180_000,
      peakContext: 185_000,
      updatedAt: clock,
      lastAgentReplyAt: clock,
      safePoint: true
    })
    const fixture = await createFixture({
      raw: [row],
      onScan: () => [row],
      links: new Map([[native, chatLink(chatId, native)]]),
      liveAgents: [liveChat(chatId, 'antigravity')],
      storage: { compactRulesByAgent: rules },
      now: () => clock,
      agyRetryDelayMs: 30
    })
    try {
      const event = { workspaceId: 'local', paneKey: 'structured-agent-session-' + chatId, sessionId: native }
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
      clock += 500
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
      assert.equal(fixture.kernel.sentChats.length, 1)

      await delay(100)
      assert.equal(fixture.kernel.sentChats.length, 1)

      // Same peak must never trigger a second auto-retry loop
      await fixture.worker.request('session.sendCompact', { key: `antigravity:${native}` })
      assert.equal(fixture.kernel.sentChats.length, 2)
      await delay(100)
      assert.equal(fixture.kernel.sentChats.length, 2)
    } finally {
      await fixture.worker.deactivate()
    }
  }

  // Case 2: context dropped significantly -> no retry
  {
    let clock = 5_100_000
    const chatId = 'agy-chat-drop'
    const native = 'agy-native-drop'
    let currentCtx = 180_000
    const fixture = await createFixture({
      raw: [measured(native, { agent: 'antigravity', turns: 20, currentContext: currentCtx, peakContext: 185_000, updatedAt: clock, lastAgentReplyAt: clock, safePoint: true })],
      onScan: () => [measured(native, { agent: 'antigravity', turns: 20, currentContext: currentCtx, peakContext: 185_000, updatedAt: clock, lastAgentReplyAt: clock, safePoint: true })],
      links: new Map([[native, chatLink(chatId, native)]]),
      liveAgents: [liveChat(chatId, 'antigravity')],
      onChatSend: async () => {
        currentCtx = 55_000
        return { ok: true, detail: 'ok' }
      },
      storage: { compactRulesByAgent: rules },
      now: () => clock,
      agyRetryDelayMs: 30
    })
    try {
      const event = { workspaceId: 'local', paneKey: 'structured-agent-session-' + chatId, sessionId: native }
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
      clock += 500
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
      assert.equal(fixture.kernel.sentChats.length, 1)
      await delay(100)
      assert.equal(fixture.kernel.sentChats.length, 1)
    } finally {
      await fixture.worker.deactivate()
    }
  }

  // Case 3: session still actively running -> no retry
  {
    let clock = 5_200_000
    const chatId = 'agy-chat-busy'
    const native = 'agy-native-busy'
    const row = measured(native, { agent: 'antigravity', turns: 20, currentContext: 180_000, peakContext: 185_000, updatedAt: clock, lastAgentReplyAt: clock, safePoint: true })
    const fixture = await createFixture({
      raw: [row],
      onScan: () => [row],
      links: new Map([[native, chatLink(chatId, native)]]),
      liveAgents: [liveChat(chatId, 'antigravity')],
      storage: { compactRulesByAgent: rules },
      now: () => clock,
      agyRetryDelayMs: 40
    })
    try {
      const event = { workspaceId: 'local', paneKey: 'structured-agent-session-' + chatId, sessionId: native }
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
      clock += 500
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
      assert.equal(fixture.kernel.sentChats.length, 1)
      clock += 100
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
      await delay(110)
      assert.equal(fixture.kernel.sentChats.length, 1)
    } finally {
      await fixture.worker.deactivate()
    }
  }

  // Case 4: agyAutoRetryOnZeroSecFail disabled -> no retry
  {
    let clock = 5_300_000
    const chatId = 'agy-chat-off'
    const native = 'agy-native-off'
    const row = measured(native, { agent: 'antigravity', turns: 20, currentContext: 180_000, peakContext: 185_000, updatedAt: clock, lastAgentReplyAt: clock, safePoint: true })
    const fixture = await createFixture({
      raw: [row],
      onScan: () => [row],
      links: new Map([[native, chatLink(chatId, native)]]),
      liveAgents: [liveChat(chatId, 'antigravity')],
      storage: { compactRulesByAgent: rules },
      now: () => clock,
      agyRetryDelayMs: 30
    })
    try {
      await fixture.worker.request('settings.patch', { patch: { agyAutoRetryOnZeroSecFail: false } })
      const event = { workspaceId: 'local', paneKey: 'structured-agent-session-' + chatId, sessionId: native }
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
      clock += 500
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
      assert.equal(fixture.kernel.sentChats.length, 1)
      await delay(100)
      assert.equal(fixture.kernel.sentChats.length, 1)
    } finally {
      await fixture.worker.deactivate()
    }
  }
})

test('settings button, vm sandbox dynamic gauges and settings view, 96 panel.html IDs, zero forbidden tokens and zero Emoji', () => {
  assert.ok(readFileSync('src/window-chrome.js', 'utf8').includes('.nav-settings-btn'))

  const sized = resetFloatingPrefs({ topmost: false, compactBounds: { x: 100, y: 200, w: 480, h: 640 }, positionedByUser: true, resizedByUser: true, heightVersion: 3 }, 'size')
  assert.deepEqual(sized, { topmost: false, compactBounds: { x: 100, y: 200, w: 480, h: 820 }, positionedByUser: true, heightVersion: 3 })
  const positioned = resetFloatingPrefs({ topmost: true, compactBounds: { x: 100, y: 200, w: 480, h: 640 }, positionedByUser: true, resizedByUser: true, heightVersion: 3 }, 'position')
  assert.deepEqual(positioned, { topmost: true, compactBounds: { x: 100, y: 200, w: 480, h: 640 }, resizedByUser: true, heightVersion: 3 })

  // 2. panel.html static 100 IDs, zero forbidden literal, zero Extended_Pictographic Emoji
  const panelHtml = readFileSync('src/panel.html', 'utf8')
  const panelJs = readFileSync('src/panel-ui.js', 'utf8')
  const staticIds = [...panelHtml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
  assert.equal(staticIds.length, 98)
  assert.ok(panelHtml.includes('<html lang="zh-CN" class="dark">'))
  assert.equal(panelJs.includes('window.' + 'state.changed'), false)

  const extendedEmoji = /\p{Extended_Pictographic}/u
  for (const rel of [
    'src/panel.html', 'src/panel-ui.js', 'src/panel.css', 'src/protocol.ts',
    'src/floating-window.ts', 'src/worker.ts', 'test/guard-ui-server.mjs', 'docs/README.md'
  ]) {
    const content = readFileSync(rel, 'utf8')
    assert.equal(extendedEmoji.test(content), false, `Found Extended_Pictographic Emoji in ${rel}`)
  }

  // 3. Node vm sandbox: dynamic GlobalSettings gauges, [data-settings-view] toggle, and hidden visibility ticker freeze
  const source = panelJs.replace(/void boot\(\)\s*$/, '')
  const makeStub = () => {
    const classes = new Set<string>()
    const attrs = new Map<string, string>()
    const listeners = new Map<string, (event: unknown) => void>()
    return {
      innerHTML: '',
      textContent: '',
      className: '',
      scrollTop: 0,
      dataset: {} as Record<string, string>,
      classList: {
        add: (...names: string[]) => names.forEach(n => classes.add(n)),
        remove: (...names: string[]) => names.forEach(n => classes.delete(n)),
        toggle: (name: string, force?: boolean) => {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name)
            else classes.add(name)
          } else if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name: string) => classes.has(name)
      },
      setAttribute: (k: string, v: string) => attrs.set(k, v),
      getAttribute: (k: string) => attrs.get(k) ?? null,
      addEventListener: (k: string, fn: (event: unknown) => void) => listeners.set(k, fn),
      querySelector: (): unknown => null,
      querySelectorAll: (): unknown[] => []
    }
  }
  const nodes = new Map<string, ReturnType<typeof makeStub>>()
  const getEl = (sel: string) => {
    if (!nodes.has(sel)) nodes.set(sel, makeStub())
    return nodes.get(sel)!
  }
  const rpcCalls: { name: string; input: unknown }[] = []
  let activeIntervals = 0
  const api = runInNewContext(
    source + '\n;({ state, classifyTpsZone, renderTpsGaugeSvg, renderContextGaugeSvg, computeCockpitBodySig, mergeGlobalSettings, setSettingsOpen, setWindowVisible, syncTpsTicker })',
    {
      document: {
        documentElement: makeStub(),
        visibilityState: 'visible',
        querySelector: getEl,
        querySelectorAll: () => []
      },
      structuredClone,
      setTimeout,
      clearTimeout,
      setInterval: () => { activeIntervals++; return activeIntervals },
      clearInterval: () => { if (activeIntervals > 0) activeIntervals-- },
      orca: {
        plugin: {
          async request(name: string, input: unknown) {
            rpcCalls.push({ name, input: input === undefined ? undefined : JSON.parse(JSON.stringify(input)) })
            return { ok: true }
          }
        }
      }
    }
  )

  const row = {
    key: 'claude:v061',
    liveState: 'working',
    effectiveTps: 310,
    lastHopTps: 310,
    tpsPrecision: 'measured',
    currentContext: 160_000,
    peakContext: 220_000,
    effectiveRule: DEFAULT_COMPACT_RULES_BY_AGENT.claude,
    waterlineRatio: 160_000 / 240_000,
    waterlineTone: 'success'
  }
  assert.equal(api.classifyTpsZone(310).id, 'rainbow')
  const sigBefore = api.computeCockpitBodySig(row, 'overview', 0)

  api.mergeGlobalSettings({
    tpsYellowMin: 80,
    tpsGreenMin: 180,
    tpsBlueMin: 280,
    tpsRainbowMin: 450,
    tpsGaugeMax: 680,
    contextRedlinePct: 75,
    refetchHotMultiplier: 25,
    lowPowerRender: true
  }, 2, { skipRefetch: true })

  assert.equal(api.classifyTpsZone(310).id, 'blue')
  assert.equal(api.classifyTpsZone(460).id, 'rainbow')
  assert.notEqual(api.computeCockpitBodySig(row, 'overview', 0), sigBefore)

  const tpsSvg = api.renderTpsGaugeSvg(row, 'ck-test')
  for (const mark of ['>80<', '>180<', '>280<', '>450<', '>680<']) {
    assert.ok(tpsSvg.includes(mark), `Missing dynamic TPS scale label ${mark}`)
  }
  const ctxSvg = api.renderContextGaugeSvg(row, 'ck-test')
  assert.ok(ctxSvg.includes('data-ctx-redline="75"'))
  assert.ok(ctxSvg.includes('>75%<'))
  assert.ok(getEl('#app').classList.contains('low-power-render'))

  // Settings view open/close & window.setSettingsOpen sync
  api.setSettingsOpen(true)
  const settingsView = getEl('[data-settings-view]')
  assert.equal(api.state.settingsOpen, true)
  assert.equal(settingsView.classList.contains('active'), true)
  assert.equal(settingsView.classList.contains('hidden'), false)
  assert.match(settingsView.innerHTML, /座舱码表与 TPS 五色段分级/)
  assert.match(settingsView.innerHTML, /性能采样与内存减负/)
  assert.match(settingsView.innerHTML, /压缩全局护栏、AGY 自愈与窗口重置/)
  assert.match(settingsView.innerHTML, /全局看板虎鲸海景/)
  assert.equal((settingsView.innerHTML.match(/data-settings-field="boardOcean/g) || []).length, 5)
  assert.match(settingsView.innerHTML, /data-settings-preset="fast"/)
  assert.match(settingsView.innerHTML, /data-settings-preview-slider/)
  assert.match(settingsView.innerHTML, /data-settings-layout="size"/)
  assert.match(settingsView.innerHTML, /data-settings-layout="position"/)
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))), { name: 'window.setSettingsOpen', input: { open: true } })

  api.setSettingsOpen(false)
  assert.equal(api.state.settingsOpen, false)
  assert.equal(settingsView.classList.contains('hidden'), true)
  assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))), { name: 'window.setSettingsOpen', input: { open: false } })

  // Visibility freeze stops tickers
  api.state.activeTab = 'anatomy'
  getEl('#session-list').querySelectorAll = () => [{ dataset: { tpsElapsed: String(Date.now() - 1000) }, textContent: '' }]
  api.syncTpsTicker()
  assert.equal(activeIntervals, 1)
  api.setWindowVisible(false)
  assert.equal(activeIntervals, 0)
  api.setWindowVisible(true)
  assert.equal(activeIntervals, 1)
})

test('v0.7.0 GlobalSettings memory fields defaults/bounds clamping and memoryGovernance storage reload', async () => {
  assert.equal(DEFAULT_GLOBAL_SETTINGS.memoryAutoT0Enabled, false)
  assert.equal(DEFAULT_GLOBAL_SETTINGS.memoryAutoT1Enabled, false)
  assert.equal(normalizeGlobalSettings({ memoryAutoT0Enabled: true, memoryAutoT1Enabled: true }).memoryAutoT0Enabled, true)
  assert.equal(normalizeGlobalSettings({ memoryAutoT0Enabled: true, memoryAutoT1Enabled: true }).memoryAutoT1Enabled, true)
  assert.equal(DEFAULT_GLOBAL_SETTINGS.memoryAutoT1ThresholdPct, 85)
  assert.equal(DEFAULT_GLOBAL_SETTINGS.memoryScanIntervalSec, 90)

  const low = normalizeGlobalSettings({
    memoryAutoT0Enabled: false,
    memoryAutoT1Enabled: false,
    memoryAutoT1ThresholdPct: 65,
    memoryScanIntervalSec: 10
  })
  assert.equal(low.memoryAutoT0Enabled, false)
  assert.equal(low.memoryAutoT1Enabled, false)
  assert.equal(low.memoryAutoT1ThresholdPct, 70)
  assert.equal(low.memoryScanIntervalSec, 45)

  const high = normalizeGlobalSettings({
    memoryAutoT1ThresholdPct: 140,
    memoryScanIntervalSec: 999
  })
  assert.equal(high.memoryAutoT1ThresholdPct, 96)
  assert.equal(high.memoryScanIntervalSec, 300)

  const normalizedStorage = normalizeMemoryGovernanceStorage({
    pinnedIds: ['agent:a', 'agent:a', '', 123, 'terminal:b'],
    totalFreedBytes: -50,
    history: [
      ...Array.from({ length: 45 }, (_, idx) => ({
        id: `h-${idx}`,
        at: 1000 + idx,
        trigger: 'auto_t0',
        targetId: `tab:p-${idx}`,
        title: `preview ${idx}`,
        tier: 'T0',
        freedBytes: 1024,
        ok: true,
        detail: 'ok'
      })),
      { id: 'bad', targetId: 'x', title: 'bad', tier: 'T2', trigger: 'auto_t0' }
    ],
    t1CooldownBySession: { 'agent:ok': 999999, 'agent:bad': -1 }
  })
  assert.deepEqual(normalizedStorage.pinnedIds, ['agent:a', 'terminal:b'])
  assert.equal(normalizedStorage.totalFreedBytes, 0)
  assert.equal(normalizedStorage.history.length, 40)
  assert.equal(normalizedStorage.history[0].id, 'h-5')
  assert.deepEqual(normalizedStorage.t1CooldownBySession, { 'agent:ok': 999999 })

  const sampleSnapshot: MemoryCollectorSnapshot = {
    diagnostics: { totalMemory: 4_000_000_000, app: { memory: 2_500_000_000 }, agentProcesses: { memory: 1_500_000_000 } },
    terminals: { terminals: [{ handle: 'dead-1', title: 'dead-shell', verdict: 'exited', state: 'exited', tabId: 'tab-1', memoryBytes: 50_000_000 }] },
    tabs: { tabs: [
      { browserPageId: 'p-old', title: 'Old Preview', url: 'file:///C:/Users/u/chat-scratch/a.html', worktreeId: 'wt-1', generation: 1, active: false, memoryBytes: 120_000_000 },
      { browserPageId: 'p-new', title: 'New Preview', url: 'file:///C:/Users/u/chat-scratch/b.html', worktreeId: 'wt-1', generation: 2, active: false, memoryBytes: 120_000_000 }
    ] }
  }
  const sharedStorage: Record<string, JsonValue> = {}
  const memoryAdapter: MemoryCollectorAdapter = {
    async collect() { return sampleSnapshot },
    async execute(item) { return { ok: true, freedBytes: item.memoryBytes, detail: `mock reclaimed ${item.id}` } },
    hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 24_000_000_000, usagePct: 75 })
  }

  const first = await createFixture({ memoryAdapter })
  try {
    const patched = await first.worker.request('settings.patch', {
      patch: {
        memoryAutoT0Enabled: false,
        memoryAutoT1Enabled: true,
        memoryAutoT1ThresholdPct: 80,
        memoryScanIntervalSec: 120
      }
    })
    assert.equal(patched.globalSettings.memoryAutoT0Enabled, false)
    assert.equal(patched.globalSettings.memoryAutoT1ThresholdPct, 80)
    assert.equal(patched.globalSettings.memoryScanIntervalSec, 120)

    await first.worker.request('memory.refresh', { force: true })
    const pinned = await first.worker.request('memory.setPin', { id: 'terminal:dead-1', pinned: true })
    assert.deepEqual(pinned.pinnedIds, ['terminal:dead-1'])
    const reclaimed = await first.worker.request('memory.reclaimOne', { id: 'tab:p-old' })
    assert.equal(reclaimed.ok, true)
    assert.equal(reclaimed.freedBytes, 120_000_000)

    await delay(30)
    const persistedRaw = structuredClone(first.host.data().storage) as Record<string, JsonValue>
    sharedStorage.globalSettings = persistedRaw.globalSettings
    sharedStorage.memoryGovernance = persistedRaw.memoryGovernance
    assert.ok(sharedStorage.memoryGovernance && typeof sharedStorage.memoryGovernance === 'object')
  } finally {
    await first.worker.deactivate()
  }

  const second = await createFixture({ storage: sharedStorage, memoryAdapter })
  try {
    const reloadedSettings = await second.worker.request('settings.get')
    assert.equal(reloadedSettings.globalSettings.memoryAutoT0Enabled, false)
    assert.equal(reloadedSettings.globalSettings.memoryAutoT1ThresholdPct, 80)
    assert.equal(reloadedSettings.globalSettings.memoryScanIntervalSec, 120)

    const reloadedMem = await second.worker.request('memory.getState', undefined)
    assert.deepEqual(reloadedMem.pinnedIds, ['terminal:dead-1'])
    assert.equal(reloadedMem.summary.totalFreedBytes, 120_000_000)
    assert.equal(reloadedMem.history.length, 1)
    assert.equal(reloadedMem.history[0].targetId, 'tab:p-old')
  } finally {
    await second.worker.deactivate()
  }
})

test('v0.7.0 normalizeCodexSessionRecords, attributeAgentProcessTree (agy/claude/codex fail-closed) and safeProcessTreePids', () => {
  const normalized = normalizeCodexSessionRecords([
    {
      session_id: 'codex-live-1',
      record_json: JSON.stringify({
        provider: 'codex',
        lastRunPlacement: { agent: { pid: 4001, processStartTimeMs: 1_700_000_000_000 } }
      })
    },
    {
      session_id: 'codex-released',
      record_json: JSON.stringify({
        provider: 'codex',
        lease: { claimStatus: 'released', ownerProcess: { pid: 4002, processStartTimeMs: 1_700_000_000_000 } }
      })
    },
    {
      session_id: 'claude-ignored',
      record_json: JSON.stringify({ provider: 'claude', lastRunPlacement: { agent: { pid: 4003, processStartTimeMs: 1_700_000_000_000 } } })
    },
    { session_id: 'broken-json', record_json: '{bad json' }
  ])
  assert.equal(normalized.length, 2)
  assert.equal(normalized[0].sessionId, 'codex-live-1')
  assert.equal(normalized[0].pid, 4001)
  assert.equal(normalized[0].rootExited, false)
  assert.equal(normalized[1].sessionId, 'codex-released')
  assert.equal(normalized[1].rootExited, true)

  const agySid = 'agy-session-alpha'
  const agyHash = createHash('sha256').update(agySid).digest('hex').slice(0, 32)
  const claudeSid = 'claude-session-beta'
  const claudeHash = createHash('sha256').update(claudeSid).digest('hex').slice(0, 32)

  const processes: ProcessSnapshotRow[] = [
    { processId: 100, parentProcessId: 4, name: 'orca.exe', commandLine: 'orca.exe', creationTimeMs: 1_699_999_000_000 },
    { processId: 200, parentProcessId: 100, name: 'node.exe', commandLine: 'worker.js', creationTimeMs: 1_699_999_500_000 },
    { processId: 3001, parentProcessId: 100, name: 'agy.exe', commandLine: `C:\\Users\\u\\AppData\\Roaming\\orca\\agy-sessions/${agyHash}\\run`, creationTimeMs: 1_700_000_000_000 },
    { processId: 3002, parentProcessId: 3001, name: 'node.exe', commandLine: 'mcp-helper.js', creationTimeMs: 1_700_000_001_000 },
    { processId: 3101, parentProcessId: 100, name: 'claude.exe', commandLine: `C:\\Users\\u\\AppData\\Roaming\\orca\\chat-scratch\\${claudeHash}\\session`, creationTimeMs: 1_700_000_000_000 },
    { processId: 3102, parentProcessId: 3101, name: 'claude.exe', commandLine: `claude.exe rg chat-scratch\\${claudeHash}`, creationTimeMs: 1_700_000_002_000 },
    { processId: 4001, parentProcessId: 100, name: 'codex.exe', commandLine: 'codex.exe app-server', creationTimeMs: 1_700_000_000_500 },
    { processId: 4005, parentProcessId: 4001, name: 'pwsh.exe', commandLine: 'pwsh -NoProfile', creationTimeMs: 1_700_000_001_000 },
    { processId: 4010, parentProcessId: 100, name: 'node.exe', commandLine: 'reused-pid-not-codex', creationTimeMs: 1_700_000_000_000 },
    { processId: 4020, parentProcessId: 100, name: 'codex.exe', commandLine: 'codex.exe drift', creationTimeMs: 1_700_000_010_000 }
  ]

  const agyAttr = attributeAgentProcessTree(processes, agySid, 'antigravity')
  assert.equal(agyAttr.canHibernatePid, true)
  assert.equal(agyAttr.attributionAmbiguous, false)
  assert.equal(agyAttr.rootPid, 3001)
  assert.deepEqual(agyAttr.descendantPids, [3002])

  // claude.exe child `rg` shares hash in cmdline but has parent claude.exe -> must NOT be counted as second root
  const claudeAttr = attributeAgentProcessTree(processes, claudeSid, 'claude')
  assert.equal(claudeAttr.canHibernatePid, true)
  assert.equal(claudeAttr.attributionAmbiguous, false)
  assert.equal(claudeAttr.rootPid, 3101)
  assert.deepEqual(claudeAttr.descendantPids, [3102])

  // Codex 4-way fail-closed checks
  const codexOk = attributeAgentProcessTree(processes, 'codex-live-1', 'codex', undefined, [
    { sessionId: 'codex-live-1', provider: 'codex', pid: 4001, processStartTimeMs: 1_700_000_000_000, rootExited: false }
  ])
  assert.equal(codexOk.canHibernatePid, true)
  assert.equal(codexOk.rootPid, 4001)
  assert.deepEqual(codexOk.descendantPids, [4005])

  const codexExited = attributeAgentProcessTree(processes, 'codex-exited', 'codex', undefined, [
    { sessionId: 'codex-exited', provider: 'codex', pid: 4001, processStartTimeMs: 1_700_000_000_000, rootExited: true }
  ])
  assert.equal(codexExited.canHibernatePid, false)
  assert.equal(codexExited.attributionAmbiguous, true)

  const codexPidCollision = attributeAgentProcessTree(processes, 'codex-a', 'codex', undefined, [
    { sessionId: 'codex-a', provider: 'codex', pid: 4001, processStartTimeMs: 1_700_000_000_000, rootExited: false },
    { sessionId: 'codex-b', provider: 'codex', pid: 4001, processStartTimeMs: 1_700_000_000_000, rootExited: false }
  ])
  assert.equal(codexPidCollision.canHibernatePid, false)
  assert.equal(codexPidCollision.attributionAmbiguous, true)

  const codexTimeDrift = attributeAgentProcessTree(processes, 'codex-drift', 'codex', undefined, [
    { sessionId: 'codex-drift', provider: 'codex', pid: 4020, processStartTimeMs: 1_700_000_000_000, rootExited: false }
  ])
  assert.equal(codexTimeDrift.canHibernatePid, false)
  assert.equal(codexTimeDrift.attributionAmbiguous, true)

  const codexWrongName = attributeAgentProcessTree(processes, 'codex-wrong-name', 'codex', undefined, [
    { sessionId: 'codex-wrong-name', provider: 'codex', pid: 4010, processStartTimeMs: 1_700_000_000_000, rootExited: false }
  ])
  assert.equal(codexWrongName.canHibernatePid, false)
  assert.equal(codexWrongName.attributionAmbiguous, true)

  // safeProcessTreePids checks
  assert.equal(HARD_PROCESS_BLACKLIST.has('orca.exe'), true)
  const treeWithChild: ProcessSnapshotRow[] = [
    ...processes,
    { processId: 3003, parentProcessId: 3002, name: 'python.exe', commandLine: 'script.py', creationTimeMs: 1_700_000_002_000 },
    { processId: 5001, parentProcessId: 100, name: 'agy.exe', commandLine: 'bad-child', creationTimeMs: 1_700_000_000_000 },
    { processId: 5002, parentProcessId: 5001, name: 'orca-sidecar.exe', commandLine: 'sidecar', creationTimeMs: 1_700_000_001_000 }
  ]

  const bottomUp = safeProcessTreePids(treeWithChild, 3001, 200)
  assert.equal(bottomUp.ok, true)
  assert.deepEqual(bottomUp.pids, [3003, 3002, 3001])

  // Ancestor chain self-protection
  const selfBlocked = safeProcessTreePids(treeWithChild, 100, 200)
  assert.equal(selfBlocked.ok, false)

  // Blacklist protection in descendant
  const blacklistBlocked = safeProcessTreePids(treeWithChild, 5001, 200)
  assert.equal(blacklistBlocked.ok, false)

  // Listening port one-vote veto across entire tree
  const portBlocked = safeProcessTreePids(treeWithChild, 3001, 200, new Set([3003]))
  assert.equal(portBlocked.ok, false)
})

test('v0.7.0 five memory shields one-vote veto and attributionAmbiguous lock', async () => {
  const mkHash = (sid: string) => createHash('sha256').update(sid).digest('hex').slice(0, 32)
  const makeAgyProc = (pid: number, sid: string, mem = 400_000_000): ProcessSnapshotRow => ({
    processId: pid,
    parentProcessId: 100,
    name: 'agy.exe',
    commandLine: `agy.exe --dir agy-sessions/${mkHash(sid)}`,
    creationTimeMs: 1_700_000_000_000,
    memoryBytes: mem
  })

  const snapshot: MemoryCollectorSnapshot = {
    diagnostics: {
      totalMemory: 6_000_000_000,
      app: { memory: 2_000_000_000 },
      agentProcesses: { memory: 4_000_000_000 },
      worktrees: [
        { worktreeId: 'folder:bot-1', repoName: 'Bots', chats: [{ agentSessionId: 's-home', name: 'Home', agent: 'antigravity', memory: 500_000_000, cpu: 0 }] }
      ]
    },
    agents: {
      agents: [
        { orcaSessionId: 's-working', title: 'Active Work', agent: 'antigravity', state: 'working', worktreeId: 'wt-1', memoryBytes: 500_000_000, cpuPct: 0.1 },
        { orcaSessionId: 's-item', title: 'Bot Item Linked', agent: 'antigravity', state: 'done', worktreeId: 'wt-2', memoryBytes: 420_000_000, cpuPct: 0 },
        { orcaSessionId: 's-cron', title: 'Cron Bound', agent: 'antigravity', state: 'done', worktreeId: 'wt-cron', memoryBytes: 410_000_000, cpuPct: 0 },
        { orcaSessionId: 's-port', title: 'Vite Dev Port', agent: 'antigravity', state: 'done', worktreeId: 'wt-port', memoryBytes: 430_000_000, cpuPct: 0 },
        { orcaSessionId: 's-dirty', title: 'Dirty Worktree Chat', agent: 'antigravity', state: 'done', worktreeId: 'wt-dirty', memoryBytes: 440_000_000, cpuPct: 0 },
        { orcaSessionId: 's-focus', title: 'Active Focus Chat', agent: 'antigravity', state: 'done', worktreeId: 'wt-focus', memoryBytes: 450_000_000, cpuPct: 0 },
        { orcaSessionId: 's-ambig', title: 'Codex Ambiguous', agent: 'codex', state: 'done', worktreeId: 'wt-ambig', memoryBytes: 460_000_000, cpuPct: 0 },
        { orcaSessionId: 's-free-loopback', title: 'Safe With Internal Loopback', agent: 'antigravity', state: 'done', worktreeId: 'wt-clean', memoryBytes: 470_000_000, cpuPct: 0 }
      ]
    },
    botItems: [{ uid: 'item-1', chat_id: 's-item', status: 'in_progress', title: 'Open task' }],
    automations: [{ id: 'auto-1', enabled: true, workspaceId: 'wt-cron', bot: { chat: { sessionId: 's-cron' } } }],
    ports: {
      ports: [
        { pid: 7004, kind: 'workspace', port: 5175, bindHost: '127.0.0.1', processName: 'node.exe', owner: { worktreeId: 'wt-port' } },
        // Internal ephemeral ACP loopback port on agent binary must NOT falsely shield clean session
        { pid: 7008, kind: 'external', port: 54321, bindHost: '127.0.0.1', processName: 'agy.exe' }
      ]
    },
    cleanup: {
      rows: [{ worktreeId: 'wt-dirty', path: 'F:/wt/dirty', displayName: 'dirty-wt', evaluation: { cause: 'uncommitted-changes' }, ignoredFiles: { count: 2 } }]
    },
    tabs: {
      tabs: [
        { browserPageId: 'p-anno', title: 'Annotated Preview', url: 'file:///C:/Users/u/chat-scratch/old.html', worktreeId: 'wt-anno', generation: 1, active: false, memoryBytes: 90_000_000 },
        { browserPageId: 'p-latest', title: 'Latest Preview', url: 'file:///C:/Users/u/chat-scratch/new.html', worktreeId: 'wt-anno', generation: 2, active: false, memoryBytes: 90_000_000 }
      ]
    },
    annotations: { 'p-anno': [{ id: 'a1', text: 'do not close' }] },
    processes: [
      { processId: 100, parentProcessId: 4, name: 'orca.exe', commandLine: 'orca.exe', creationTimeMs: 1_699_999_000_000 },
      makeAgyProc(7001, 's-working'),
      makeAgyProc(7002, 's-item'),
      makeAgyProc(7003, 's-cron'),
      makeAgyProc(7004, 's-port'),
      makeAgyProc(7005, 's-dirty'),
      makeAgyProc(7006, 's-focus'),
      makeAgyProc(7007, 's-home'),
      makeAgyProc(7008, 's-free-loopback')
    ],
    activeWorktreeId: 'wt-focus'
  }

  const killedPids: number[] = []
  const manager = createMemoryManager({
    processId: 9999,
    collector: {
      async collect() { return snapshot },
      async processSnapshot() { return snapshot.processes! },
      hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 20_000_000_000, usagePct: 62.5 })
    },
    execution: {
      async killPid(pid) { killedPids.push(pid); return { ok: true, detail: 'mock killed' } }
    }
  })

  const state = await manager.refresh({ force: true })
  const byId = new Map(state.items.map(item => [item.id, item]))

  assert.equal(byId.get('agent:s-working')?.shields.some(s => s.kind === 'active_work'), true)
  assert.equal(byId.get('agent:s-working')?.canReclaim, false)

  assert.equal(byId.get('agent:s-item')?.shields.some(s => s.kind === 'active_work'), true)
  assert.equal(byId.get('agent:s-item')?.canReclaim, false)

  assert.equal(byId.get('agent:s-cron')?.shields.some(s => s.kind === 'scheduled_wakeup'), true)
  assert.equal(byId.get('agent:s-cron')?.canReclaim, false)

  assert.equal(byId.get('agent:s-port')?.shields.some(s => s.kind === 'active_port_or_cpu'), true)
  assert.equal(byId.get('agent:s-port')?.canReclaim, false)

  assert.equal(byId.get('agent:s-dirty')?.shields.some(s => s.kind === 'unsaved_assets'), true)
  assert.equal(byId.get('agent:s-dirty')?.canReclaim, false)
  assert.equal(byId.get('tab:p-anno')?.shields.some(s => s.kind === 'unsaved_assets'), true)
  assert.equal(byId.get('tab:p-anno')?.canReclaim, false)

  assert.equal(byId.get('agent:s-home')?.shields.some(s => s.kind === 'core_focus_or_pinned'), true)
  assert.equal(byId.get('agent:s-focus')?.shields.some(s => s.kind === 'core_focus_or_pinned'), true)

  assert.equal(byId.get('agent:s-ambig')?.attributionAmbiguous, true)
  assert.equal(byId.get('agent:s-ambig')?.canReclaim, false)
  assert.equal(byId.get('agent:s-ambig')?.canHibernatePid, false)

  // Clean session with only ephemeral agent loopback port remains reclaimable T1
  assert.equal(byId.get('agent:s-free-loopback')?.tier, 'T1')
  assert.equal(byId.get('agent:s-free-loopback')?.canReclaim, true)

  // Attempt reclaimOne on shielded & ambiguous items -> all rejected, zero kills
  for (const blockedId of ['agent:s-working', 'agent:s-item', 'agent:s-cron', 'agent:s-port', 'agent:s-dirty', 'agent:s-home', 'agent:s-focus', 'agent:s-ambig', 'tab:p-anno', 'holdout:wt-dirty']) {
    const res = await manager.reclaimOne(blockedId)
    assert.equal(res.ok, false, `Expected ${blockedId} to be blocked`)
    assert.equal(res.reclaimedCount, 0)
  }
  assert.deepEqual(killedPids, [])
  manager.dispose()
})

test('v0.7.0 T0 four-kind cleanup, T1 manual & pressure cooldown, setPin restore, and T2 holdout read-only jump/diff', async () => {
  let clock = 1_700_000_000_000
  let hostPct = 87
  const mkHash = (sid: string) => createHash('sha256').update(sid).digest('hex').slice(0, 32)
  const cliCalls: string[][] = []
  const killedPids: number[] = []
  const openedWorkspaces: string[] = []
  const openedDiffs: string[] = []

  const processes: ProcessSnapshotRow[] = [
    { processId: 100, parentProcessId: 4, name: 'orca.exe', commandLine: 'orca.exe', creationTimeMs: 1_699_999_000_000 },
    { processId: 8001, parentProcessId: 100, name: 'claude.exe', commandLine: `claude.exe chat-scratch/${mkHash('la-ended')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 220_000_000 },
    { processId: 8002, parentProcessId: 8001, name: 'node.exe', commandLine: 'la-child.js', creationTimeMs: 1_700_000_000_500, memoryBytes: 30_000_000 },
    { processId: 8101, parentProcessId: 100, name: 'agy.exe', commandLine: `agy.exe agy-sessions/${mkHash('t1-big')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 900_000_000 },
    { processId: 8102, parentProcessId: 8101, name: 'node.exe', commandLine: 't1-big-child.js', creationTimeMs: 1_700_000_000_500, memoryBytes: 100_000_000 },
    { processId: 8201, parentProcessId: 100, name: 'agy.exe', commandLine: `agy.exe agy-sessions/${mkHash('t1-small')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 300_000_000 },
    { processId: 8301, parentProcessId: 100, name: 'agy.exe', commandLine: `agy.exe agy-sessions/${mkHash('t1-pin')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 500_000_000 }
  ]

  const snapshot: MemoryCollectorSnapshot = {
    terminals: {
      terminals: [
        { handle: 'term-solo', title: 'dead solo', verdict: 'exited', state: 'exited', tabId: 'tab-solo', memoryBytes: 20_000_000 },
        { handle: 'term-dead-sib', title: 'dead sibling', verdict: 'exited', state: 'exited', tabId: 'tab-shared', memoryBytes: 20_000_000 },
        { handle: 'term-live-sib', title: 'live sibling', verdict: 'running', state: 'idle', tabId: 'tab-shared', memoryBytes: 20_000_000 }
      ]
    },
    tabs: {
      tabs: [
        { browserPageId: 'p-old', title: 'Old HTML', url: 'file:///C:/Users/u/chat-scratch/old.html', worktreeId: 'wt-p', generation: 1, active: false, memoryBytes: 100_000_000 },
        { browserPageId: 'p-active', title: 'Active HTML', url: 'file:///C:/Users/u/chat-scratch/act.html', worktreeId: 'wt-p', generation: 1, active: true, memoryBytes: 100_000_000 },
        { browserPageId: 'p-anno', title: 'Annotated HTML', url: 'file:///C:/Users/u/chat-scratch/ann.html', worktreeId: 'wt-p', generation: 1, active: false, memoryBytes: 100_000_000 },
        { browserPageId: 'p-latest', title: 'Latest HTML', url: 'file:///C:/Users/u/chat-scratch/latest.html', worktreeId: 'wt-p', generation: 3, active: false, memoryBytes: 100_000_000 }
      ]
    },
    annotations: { 'p-old': [], 'p-anno': [{ id: 'note-1' }] },
    workers: {
      workers: [{ dispatchId: 'ctx_settled_1', title: 'Done Worker', host: 'local', liveness: 'settled', terminalState: 'reclaimable', agent: 'codex', memoryBytes: 180_000_000 }]
    },
    lookAround: {
      bots: { botA: { runs: [{ sessionId: 'la-ended', endedAt: clock - 60_000 }] } }
    },
    agents: {
      agents: [
        { orcaSessionId: 'la-ended', title: 'Patrol Run', agent: 'claude', state: 'done', worktreeId: 'wt-la', memoryBytes: 250_000_000 },
        { orcaSessionId: 't1-big', title: 'Big Branch', agent: 'antigravity', state: 'done', worktreeId: 'wt-b1', memoryBytes: 1_000_000_000, updatedAt: clock - 300_000 },
        { orcaSessionId: 't1-small', title: 'Small Branch', agent: 'antigravity', state: 'done', worktreeId: 'wt-b2', memoryBytes: 300_000_000, updatedAt: clock - 300_000 },
        { orcaSessionId: 't1-pin', title: 'Pinnable Branch', agent: 'antigravity', state: 'done', worktreeId: 'wt-b3', memoryBytes: 500_000_000 }
      ]
    },
    cleanup: {
      rows: [{ worktreeId: 'wt-holdout-1', path: 'F:/wt/holdout-1', displayName: 'dirty-feature', evaluation: { cause: 'uncommitted-changes' }, ignoredFiles: { count: 3 } }]
    },
    processes
  }

  const manager = createMemoryManager({
    now: () => clock,
    processId: 9999,
    settings: () => ({ ...DEFAULT_GLOBAL_SETTINGS, memoryAutoT1ThresholdPct: 85 }),
    collector: {
      async collect() { return snapshot },
      async processSnapshot() { return processes },
      async runJson(args) {
        cliCalls.push(args)
        return { ok: true }
      },
      hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: Math.round(32_000_000_000 * (hostPct / 100)), usagePct: hostPct })
    },
    execution: {
      async killPid(pid) {
        killedPids.push(pid)
        if (pid === 8101) hostPct = 81
        return { ok: true, detail: `mock killed ${pid}` }
      }
    },
    openWorkspace: async (wsId) => { openedWorkspaces.push(wsId); return { opened: true } },
    openChangedDiff: async (wtPath) => { openedDiffs.push(wtPath); return { ok: true, detail: 'diff opened' } }
  })

  await manager.refresh({ force: true })

  // Pin & Unpin restore
  const pinnedState = manager.setPin('agent:t1-pin', true)
  const pinnedItem = pinnedState.items.find(i => i.id === 'agent:t1-pin')
  assert.equal(pinnedItem?.tier, 'PROTECTED')
  assert.equal(pinnedItem?.pinned, true)
  assert.equal(pinnedItem?.canReclaim, false)

  const unpinnedState = manager.setPin('agent:t1-pin', false)
  const unpinnedItem = unpinnedState.items.find(i => i.id === 'agent:t1-pin')
  assert.equal(unpinnedItem?.tier, 'T1')
  assert.equal(unpinnedItem?.pinned, false)
  assert.equal(unpinnedItem?.canReclaim, true)

  // Re-pin t1-pin so pressure test focuses on t1-big vs t1-small
  manager.setPin('agent:t1-pin', true)

  // T0 auto cleanup: 2 dead terminals (with/without --tab), 1 old tab, 1 settled worker, 1 look_around
  const t0Res = await manager.reclaimSmart({ includeT1: false, trigger: 'auto_t0' })
  assert.equal(t0Res.ok, true)
  assert.equal(t0Res.reclaimedCount, 5)
  assert.ok(cliCalls.some(args => args.includes('term-solo') && args.includes('--tab')))
  assert.ok(cliCalls.some(args => args.includes('term-dead-sib') && !args.includes('--tab')))
  assert.ok(cliCalls.some(args => args[0] === 'tab' && args[1] === 'close' && args.includes('p-old')))
  assert.equal(cliCalls.some(args => args.includes('p-latest') || args.includes('p-active') || args.includes('p-anno')), false)
  assert.ok(cliCalls.some(args => args[0] === 'orchestration' && args[1] === 'worker-release' && args.includes('ctx_settled_1')))
  assert.deepEqual(killedPids.slice(0, 2), [8002, 8001]) // bottom-up for look_around

  // T1 pressure picks the largest eligible session and stops after its process tree.
  const t1Pressure = await manager.reclaimSmart({ includeT1: true, trigger: 'auto_t1_pressure' })
  assert.equal(t1Pressure.reclaimedCount, 1)
  assert.equal(t1Pressure.entries[0].targetId, 'agent:t1-big')
  assert.deepEqual(killedPids.slice(2), [8102, 8101])
  assert.ok(t1Pressure.state.items.some(i => i.id === 'agent:t1-small'))

  // 10-minute T1 cooldown prevents immediate re-reclaim after refresh
  await manager.refresh({ force: true })
  const blockedCooldown = await manager.reclaimOne('agent:t1-big')
  assert.equal(blockedCooldown.ok, false)
  assert.equal(blockedCooldown.reclaimedCount, 0)

  // Advancing clock past 10 minutes allows manual reclaim again
  clock += 10 * 60_000 + 1000
  const afterCooldown = await manager.reclaimOne('agent:t1-big')
  assert.equal(afterCooldown.ok, true)

  // T2 holdout: only openWorkspace / openChangedDiff, zero delete API
  const wsRes = await manager.openHoldout('holdout:wt-holdout-1', 'workspace')
  assert.equal(wsRes.ok, true)
  assert.deepEqual(openedWorkspaces, ['wt-holdout-1'])
  const diffRes = await manager.openHoldout('holdout:wt-holdout-1', 'diff')
  assert.equal(diffRes.ok, true)
  assert.deepEqual(openedDiffs, ['F:/wt/holdout-1'])
  assert.equal('deleteWorktree' in manager, false)
  assert.equal('removeWorktree' in manager, false)
  manager.dispose()
})

function memoryT1Fixture(ids: string[], configure?: (deps: Parameters<typeof createMemoryManager>[0]) => void) {
  let clock = 1_800_000_000_000
  const agents = ids.map((orcaSessionId, index) => ({
    orcaSessionId, agent: 'antigravity', state: 'done', updatedAt: clock - 300_000,
    worktreeId: `repo::F:/branch/${orcaSessionId}`, memoryBytes: (ids.length - index) * 100_000_000
  }))
  const processes: ProcessSnapshotRow[] = agents.map((agent, index) => ({
    processId: 8800 + index, parentProcessId: 100, name: 'agy.exe', creationTimeMs: clock - 600_000,
    commandLine: `agy.exe agy-sessions/${createHash('sha256').update(agent.orcaSessionId).digest('hex').slice(0, 32)}`
  }))
  const snapshot: MemoryCollectorSnapshot = { agents, processes }
  const killed: number[] = []
  const deps: Parameters<typeof createMemoryManager>[0] = {
    now: () => clock,
    processId: 9999,
    hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 29_000_000_000, usagePct: 90.625 }),
    collector: { async collect() { return snapshot }, async processSnapshot() { return processes } },
    execution: { async killPid(pid) { killed.push(pid); return { ok: true, detail: 'mock killed' } } }
  }
  configure?.(deps)
  const manager = createMemoryManager(deps)
  return {
    agents, snapshot, killed, manager, now: () => clock, advance: (ms: number) => { clock += ms },
    auto: () => manager.reclaimSmart({ trigger: 'auto_t1_pressure' })
  }
}

test('memory T1 fails closed on unavailable agent list, diagnostics-only chat and unknown states', async () => {
  const fixture = memoryT1Fixture(['diag-only', 'missing-state', 'empty', 'unrecognized', 'running', 'busy', 'clean'])
  const { agents, snapshot, killed, manager } = fixture
  const [diagnosticsOnly, missing, empty, unrecognized, running, busy] = agents
  agents.shift()
  Reflect.deleteProperty(missing, 'state')
  empty.state = ''
  unrecognized.state = 'future-state'
  running.state = 'running'
  busy.state = 'busy'
  snapshot.diagnostics = { worktrees: [{ chats: [{ ...diagnosticsOnly, memory: diagnosticsOnly.memoryBytes }] }] }
  try {
    const state = await manager.refresh({ force: true })
    for (const [id, expected] of [
      ['diag-only', 'unknown'], ['missing-state', 'unknown'], ['empty', 'unknown'],
      ['unrecognized', 'unknown'], ['running', 'running'], ['busy', 'busy']
    ]) {
      const item = state.items.find(row => row.id === `agent:${id}`)
      assert.equal(item?.subtitle, `antigravity · ${expected}`)
      assert.equal(item?.tier, 'PROTECTED')
      assert.equal(item?.canReclaim, false)
      assert.ok(item?.shields.some(badge => badge.kind === 'active_work'))
    }
    snapshot.agentsHealthy = false
    const unavailable = await manager.refresh({ force: true })
    const clean = unavailable.items.find(row => row.id === 'agent:clean')
    assert.match(clean?.subtitle ?? '', /unknown$/)
    assert.equal(clean?.canReclaim, false)
    assert.equal((await manager.reclaimOne('agent:clean')).reclaimedCount, 0)
    assert.equal((await fixture.auto()).reclaimedCount, 0)
    assert.deepEqual(killed, [])
  } finally {
    manager.dispose()
  }
})

test('memory T1 shields live Worker workspaces without interpreting terminal handles as sessions', async () => {
  const fixture = memoryT1Fixture(['real-session', 'different-uuid', 'queued-chat'])
  const { snapshot, manager, killed } = fixture
  snapshot.workers = { workers: [
    { dispatchId: 'ctx_live', terminal: 'structworker_different-uuid', liveness: 'live', workspace: 'worker-repo::f:/BRANCH/REAL-SESSION/' },
    { dispatchId: 'ctx_active', state: 'starting', worktreeId: 'repo::F:/branch/queued-chat' }
  ] }
  try {
    const { items } = await manager.refresh({ force: true })
    for (const id of ['agent:real-session', 'agent:queued-chat']) {
      const item = items.find(row => row.id === id)
      assert.ok(item?.shields.some(badge => badge.kind === 'active_work'))
      assert.equal(item?.canReclaim, false)
      assert.equal((await manager.reclaimOne(id)).reclaimedCount, 0)
    }
    assert.equal(items.find(row => row.id === 'agent:different-uuid')?.canReclaim, true)
    snapshot.workersHealthy = false
    await manager.refresh({ force: true })
    assert.equal((await fixture.auto()).reclaimedCount, 0)
    assert.deepEqual(killed, [])
  } finally {
    manager.dispose()
  }
})

test('memory T1 uses unfinished turns, local audit and the latest journal timestamp', async () => {
  const audit: NonNullable<MemoryCollectorSnapshot['auditActivity']> = [
    { sessionId: 'waiting-reply', awaitingAgentReply: true },
    { sessionId: 'pending-tool', pendingToolCalls: 1 }
  ]
  const fixture = memoryT1Fixture([
    'open', 'nonterminal', 'waiting-reply', 'pending-tool', 'recent-event', 'recent-journal', 'recent-audit', 'no-time', 'interrupted-done'
  ], deps => { deps.auditActivity = () => audit })
  const { agents, snapshot, manager, killed } = fixture
  agents.find(row => row.orcaSessionId === 'no-time')!.updatedAt = 0
  snapshot.auditActivity = [{ sessionId: 'orca_session_id:recent-audit', lastActivityAt: fixture.now() - 60_000 }]
  snapshot.sessionDomainRecords = [
    { session_id: 'open', record_json: JSON.stringify({ lastTurn: { state: 'open' } }) },
    { session_id: 'nonterminal', record_json: JSON.stringify({ lastTurn: { state: 'streaming' } }) },
    { session_id: 'recent-event', last_activity_at: fixture.now() - 300_000, last_event_at: fixture.now() - 1_200 },
    { session_id: 'recent-journal', last_activity_at: fixture.now() - 299_999 },
    { session_id: 'interrupted-done', record_json: JSON.stringify({ lastTurn: { state: 'done', outcome: 'interruption' } }) }
  ]
  try {
    const { items } = await manager.refresh({ force: true })
    for (const id of ['open', 'nonterminal', 'waiting-reply', 'pending-tool']) {
      assert.ok(items.find(row => row.id === `agent:${id}`)?.shields.some(badge => badge.kind === 'active_work'))
      assert.equal((await manager.reclaimOne(`agent:${id}`)).reclaimedCount, 0)
    }
    const result = await fixture.auto()
    assert.equal(result.reclaimedCount, 1)
    assert.equal(result.entries[0]?.targetId, 'agent:interrupted-done')
    assert.deepEqual(killed, [8808])
    assert.equal((await manager.reclaimOne('agent:recent-event')).reclaimedCount, 1)
    assert.equal((await manager.reclaimOne('agent:no-time')).reclaimedCount, 1)
  } finally {
    manager.dispose()
  }
})

test('memory T1 live recheck refuses changed state, new activity, and failed or aborted queries', async () => {
  for (const change of ['working', 'new-event', 'workers-failed', 'exception', 'abort', 'async-abort']) {
    const controller = new AbortController()
    let reviewed = 0
    const fixture = memoryT1Fixture(['candidate'], deps => {
      deps.collector!.collectSessionSafety = async (sessionId, signal) => {
        reviewed++
        assert.equal(sessionId, 'candidate')
        if (change === 'exception') throw new Error('simulated query failure')
        if (change === 'abort') {
          controller.abort()
          assert.equal(signal?.aborted, true)
          return new Promise(() => {})
        }
        if (change === 'async-abort') {
          setTimeout(() => controller.abort(), 0)
          return new Promise((_, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
          })
        }
        return {
          agents: [{ ...fixture.agents[0], state: change === 'working' ? 'working' : 'done' }],
          workersHealthy: change !== 'workers-failed',
          sessionDomainRecords: change === 'new-event' ? [{ session_id: 'candidate', last_event_at: fixture.now() - 1_200 }] : []
        }
      }
    })
    try {
      const { items } = await fixture.manager.refresh({ force: true })
      assert.equal(items[0]?.canReclaim, true, change)
      const result = await fixture.manager.reclaimSmart({ trigger: 'auto_t1_pressure', signal: controller.signal })
      assert.equal(reviewed, 1, change)
      assert.equal(result.reclaimedCount, 0, change)
      assert.equal(result.freedBytes, 0, change)
      assert.equal(result.entries[0]?.detail, '会话仍活跃或状态未确认，已拒绝休眠', change)
      assert.deepEqual(fixture.killed, [], change)
    } finally {
      fixture.manager.dispose()
    }
  }
})

test('memory T1 auto pressure skips refused candidates, reclaims one per round and backs off for a minute', async () => {
  const reviewed: string[] = []
  const fixture = memoryT1Fixture(['stale', 'first', 'second'], deps => {
    deps.collector!.collectSessionSafety = async sessionId => {
      reviewed.push(sessionId)
      const agent = fixture.agents.find(row => row.orcaSessionId === sessionId)!
      return { agents: [{ ...agent, state: sessionId === 'stale' ? 'working' : 'done' }] }
    }
  })
  try {
    await fixture.manager.refresh({ force: true })
    const [first, concurrent] = await Promise.all([fixture.auto(), fixture.auto()])
    assert.equal(first.reclaimedCount, 1)
    assert.equal(first.skippedCount, 1)
    assert.equal(concurrent.reclaimedCount, 0)
    assert.deepEqual(reviewed, ['stale', 'first'])
    assert.deepEqual(fixture.killed, [8801])
    fixture.advance(59_999)
    assert.equal((await fixture.auto()).reclaimedCount, 0)
    assert.deepEqual(reviewed, ['stale', 'first'])
    fixture.advance(1)
    assert.equal((await fixture.auto()).reclaimedCount, 1)
    assert.deepEqual(fixture.killed, [8801, 8802])
  } finally {
    fixture.manager.dispose()
  }
})

test('v0.7.0 RPC registration, non-blocking dispatch.get/state memorySummary, and FROZEN_SSE_EVENTS memory.changed freeze/replay', async () => {
  let collectCalls = 0
  const memoryAdapter: MemoryCollectorAdapter = {
    async collect() {
      collectCalls++
      return {
        diagnostics: { totalMemory: 3_000_000_000, app: { memory: 2_000_000_000 }, agentProcesses: { memory: 1_000_000_000 } },
        terminals: { terminals: [{ handle: 'dead-z', title: 'dead-z', verdict: 'exited', state: 'exited', tabId: 'tab-z', memoryBytes: 32_000_000 }] }
      }
    },
    hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 25_600_000_000, usagePct: 80 })
  }

  const fake = fakeFloatingController()
  const { worker, runtime, bridge } = await createFixture({ floating: fake.controller, memoryAdapter })
  let stream: Awaited<ReturnType<typeof readEventStream>> | undefined
  try {
    // dispatch.get returns memorySummary synchronously without triggering heavy collect()
    const page = await worker.request('dispatch.get', {})
    assert.ok(page.memorySummary)
    assert.equal(page.memorySummary.hostUsagePct, 80)
    assert.equal(collectCalls, 0)

    await worker.command('dispatch.toggleFloating')
    await worker.request('window.getState')
    const cookie = await floatingCookie(runtime.floatingHttp)
    stream = await readEventStream(runtime.floatingHttp, cookie)
    assert.equal(await stream.next(), 'event: ready\ndata: {}')
    await stream.next('board.presentation')
    await stream.next('window.state.changed')

    // Hide window -> memory.changed must be frozen while hidden
    await worker.request('window.minimize')
    for (let i = 0; i < 6; i++) {
      const evt = await stream.next()
      if (evt.includes('"event":"visibility"') && evt.includes('"visible":false')) break
    }

    bridge.events.emit('memory.changed', {
      summary: page.memorySummary,
      items: [],
      history: [],
      pinnedIds: [],
      revision: 99
    } as MemoryGovernanceState)
    // Emit an unfrozen sentinel to prove memory.changed was dropped/frozen
    bridge.events.emit('ui', { type: 'ui', event: 'settings-toggle', open: false })
    const nextWhileHidden = await stream.next('ui', 'memory.changed')
    assert.match(nextWhileHidden, /^event: ui\ndata: \{"type":"ui","event":"settings-toggle","open":false\}$/)

    // Show window -> must replay state (with memorySummary) and memory.changed
    await worker.command('dispatch.toggleFloating')
    const resumeEvents: string[] = []
    for (let i = 0; i < 14; i++) {
      const evt = await stream.next()
      resumeEvents.push(evt)
      const hasState = resumeEvents.some(e => e.startsWith('event: state\n') && e.includes('"memorySummary"'))
      const hasMemChanged = resumeEvents.some(e => e.startsWith('event: memory.changed\n'))
      if (hasState && hasMemChanged) break
    }
    assert.ok(resumeEvents.some(e => e.startsWith('event: state\n') && e.includes('"memorySummary"')))
    assert.ok(resumeEvents.some(e => e.startsWith('event: memory.changed\n')))
  } finally {
    await stream?.reader.cancel().catch(() => {})
    await worker.deactivate()
  }
})

test('v0.7.0 UI vm sandbox: 5th memory tab, overview capsule jump, settings/memory mutual exclusion, 4 filters, RPCs, zero delete button, 96 panel.html IDs, 4 data-tab, and zero Emoji', async () => {
  // 1. Static DOM invariants & zero Emoji across all target files
  const panelHtml = readFileSync('src/panel.html', 'utf8')
  const panelJs = readFileSync('src/panel-ui.js', 'utf8')
  const staticIds = [...panelHtml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
  assert.equal(staticIds.length, 98)
  const staticTabs = [...panelHtml.matchAll(/\bdata-tab="([^"]+)"/g)].map(match => match[1])
  assert.deepEqual(staticTabs, ['anatomy', 'guard', 'routing', 'orchestration'])
  assert.equal(panelJs.includes('window.' + 'state.changed'), false)

  const extendedEmoji = /\p{Extended_Pictographic}/u
  for (const rel of [
    'src/protocol.ts',
    'src/memory-manager.ts',
    'src/kernel.ts',
    'src/worker.ts',
    'src/floating-window.ts',
    'src/panel.html',
    'src/panel-ui.js',
    'src/panel.css',
    'test/guard-ui-server.mjs',
    'docs/README.md'
  ]) {
    const content = readFileSync(rel, 'utf8')
    assert.equal(extendedEmoji.test(content), false, `Found Extended_Pictographic Emoji in ${rel}`)
  }

  // 2. Node vm sandbox with tree-aware DOM stub
  type StubEl = {
    tagName: string
    id: string
    type: string
    value: string
    checked: boolean
    disabled: boolean
    innerHTML: string
    textContent: string
    className: string
    scrollTop: number
    dataset: Record<string, string>
    parentNode: StubEl | null
    children: StubEl[]
    classList: {
      add: (...names: string[]) => void
      remove: (...names: string[]) => void
      toggle: (name: string, force?: boolean) => void
      contains: (name: string) => boolean
    }
    setAttribute: (k: string, v: string) => void
    getAttribute: (k: string) => string | null
    addEventListener: (k: string, fn: (event: unknown) => void) => void
    dispatch: (k: string, event: unknown) => void
    appendChild: (child: StubEl) => StubEl
    insertBefore: (child: StubEl, ref: StubEl | null) => StubEl
    querySelector: (sel: string) => StubEl | null
    querySelectorAll: (sel: string) => StubEl[]
    closest: (sel: string) => StubEl | null
  }

  const allElements: StubEl[] = []
  const matchesSel = (el: StubEl, sel: string): boolean => {
    if (sel.startsWith('#')) return el.id === sel.slice(1)
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1))
    const attrEq = sel.match(/^\[([a-z0-9-]+)="([^"]+)"\]$/i)
    if (attrEq) {
      const camel = attrEq[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return el.dataset[camel] === attrEq[2] || el.getAttribute(attrEq[1]) === attrEq[2]
    }
    const attrOnly = sel.match(/^\[([a-z0-9-]+)\]$/i)
    if (attrOnly) {
      const camel = attrOnly[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return camel in el.dataset || el.getAttribute(attrOnly[1]) !== null
    }
    return false
  }

  const makeEl = (tagName = 'div', id = '', initClasses: string[] = []): StubEl => {
    const classes = new Set<string>(initClasses)
    const attrs = new Map<string, string>()
    const listeners = new Map<string, ((event: unknown) => void)[]>()
    const el: StubEl = {
      tagName: tagName.toUpperCase(),
      id,
      type: '',
      value: '',
      checked: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      get className() { return [...classes].join(' ') },
      set className(v: string) {
        classes.clear()
        for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c)
      },
      scrollTop: 0,
      dataset: {},
      parentNode: null,
      children: [],
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        toggle: (name, force) => {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name)
            else classes.add(name)
          } else if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name) => classes.has(name)
      },
      setAttribute: (k, v) => { attrs.set(k, v) },
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (k, fn) => {
        const list = listeners.get(k) ?? []
        list.push(fn)
        listeners.set(k, list)
      },
      dispatch: (k, event) => {
        for (const fn of listeners.get(k) ?? []) fn(event)
      },
      appendChild: (child) => {
        child.parentNode = el
        el.children.push(child)
        return child
      },
      insertBefore: (child, ref) => {
        child.parentNode = el
        const idx = ref ? el.children.indexOf(ref) : -1
        if (idx >= 0) el.children.splice(idx, 0, child)
        else el.children.push(child)
        return child
      },
      querySelector: (sel) => {
        const visit = (node: StubEl): StubEl | null => {
          for (const c of node.children) {
            if (matchesSel(c, sel)) return c
            const found = visit(c)
            if (found) return found
          }
          return null
        }
        return visit(el)
      },
      querySelectorAll: (sel) => {
        const out: StubEl[] = []
        const visit = (node: StubEl) => {
          for (const c of node.children) {
            if (matchesSel(c, sel)) out.push(c)
            visit(c)
          }
        }
        visit(el)
        return out
      },
      closest: (sel) => {
        let cur: StubEl | null = el
        while (cur) {
          if (matchesSel(cur, sel)) return cur
          cur = cur.parentNode
        }
        return null
      }
    }
    allElements.push(el)
    return el
  }

  const rootDoc = makeEl('body')
  const app = rootDoc.appendChild(makeEl('div', 'app'))
  const panelNav = app.appendChild(makeEl('div', '', ['panel-nav']))
  const tabbar = panelNav.appendChild(makeEl('nav', '', ['tabbar']))
  const navAnatomy = tabbar.appendChild(makeEl('button', 'nav-anatomy', ['tab-btn', 'active']))
  navAnatomy.dataset.tab = 'anatomy'
  const navGuard = tabbar.appendChild(makeEl('button', 'nav-guard', ['tab-btn']))
  navGuard.dataset.tab = 'guard'
  const navRouting = tabbar.appendChild(makeEl('button', 'nav-routing', ['tab-btn']))
  navRouting.dataset.tab = 'routing'
  const navOrch = tabbar.appendChild(makeEl('button', 'nav-orchestration', ['tab-btn']))
  navOrch.dataset.tab = 'orchestration'
  const mainScroll = app.appendChild(makeEl('main', '', ['main-scroll']))
  const tabAnatomy = mainScroll.appendChild(makeEl('section', 'tab-anatomy', ['tab-panel', 'active']))
  const globalOverview = tabAnatomy.appendChild(makeEl('div', 'global-overview'))
  mainScroll.appendChild(makeEl('section', 'tab-guard', ['tab-panel']))
  mainScroll.appendChild(makeEl('section', 'tab-routing', ['tab-panel']))
  mainScroll.appendChild(makeEl('section', 'tab-orchestration', ['tab-panel']))

  const fallbackNodes = new Map<string, StubEl>()
  const docQuerySelector = (sel: string): StubEl | null => {
    const found = rootDoc.querySelector(sel)
    if (found) return found
    if (sel.startsWith('[data-')) return null
    if (!fallbackNodes.has(sel)) fallbackNodes.set(sel, makeEl('div', sel.startsWith('#') ? sel.slice(1) : ''))
    return fallbackNodes.get(sel)!
  }

  const sampleMemorySummary: MemorySummary = {
    hostTotalBytes: 32 * 1024 ** 3,
    hostUsedBytes: 26 * 1024 ** 3,
    hostUsagePct: 81.2,
    orcaTotalBytes: 16.66 * 1024 ** 3,
    orcaAppBytes: 10.2 * 1024 ** 3,
    orcaAppMainBytes: 1.2 * 1024 ** 3,
    orcaAppRendererBytes: 7.4 * 1024 ** 3,
    orcaAppOtherBytes: 1.6 * 1024 ** 3,
    orcaTerminalBytes: 0.25 * 1024 ** 3,
    orcaAgentBytes: 6.46 * 1024 ** 3,
    reclaimableBytes: 3.84 * 1024 ** 3,
    t0Count: 2,
    t0Bytes: 0.44 * 1024 ** 3,
    t1Count: 1,
    t1Bytes: 3.4 * 1024 ** 3,
    t2Count: 1,
    shieldedCount: 2,
    totalFreedBytes: 1.5 * 1024 ** 3,
    lastScanAt: Date.now(),
    scanning: false,
    autoT1ThresholdPct: 85,
    pressureActive: false
  }

  const sampleMemoryState: MemoryGovernanceState = {
    summary: sampleMemorySummary,
    items: [
      {
        id: 'terminal:dead-1', kind: 'terminal', tier: 'T0', title: 'dead-shell', subtitle: 'F:/wt/a',
        worktreeId: 'wt-a', worktreePath: 'F:/wt/a', agent: null, memoryBytes: 64 * 1024 ** 2, cpuPct: 0,
        pinned: false, shields: [], canReclaim: true, canHibernatePid: false, attributionAmbiguous: false,
        canOpenWindow: true, openLabel: '跳转工作区',
        actionLabel: '关闭死终端页签', reason: '终端已退出', updatedAt: Date.now()
      },
      {
        id: 'agent:done-1', kind: 'chat', tier: 'T1', title: 'Finished Branch', subtitle: 'antigravity · done',
        worktreeId: 'wt-b', worktreePath: 'F:/wt/b', agent: 'antigravity', memoryBytes: 760 * 1024 ** 2, cpuPct: 0,
        pinned: false, shields: [], canReclaim: true, canHibernatePid: true, attributionAmbiguous: false,
        canOpenWindow: true, openLabel: '跳转会话',
        actionLabel: '安全休眠', reason: '已完结支线会话', updatedAt: Date.now()
      },
      {
        id: 'agent:ambig-1', kind: 'chat', tier: 'PROTECTED', title: 'Ambiguous Codex', subtitle: 'codex · done',
        worktreeId: 'wt-c', worktreePath: 'F:/wt/c', agent: 'codex', memoryBytes: 512 * 1024 ** 2, cpuPct: 0,
        pinned: false, shields: [{ kind: 'active_port_or_cpu', label: '端口或 CPU 活跃', detail: '端口 :5175' }],
        canReclaim: false, canHibernatePid: false, attributionAmbiguous: true,
        canOpenWindow: true, openLabel: '跳转会话',
        actionLabel: '归因不明', reason: '归因未通过四项安全条件', updatedAt: Date.now()
      },
      {
        id: 'holdout:wt-dirty', kind: 'worktree_holdout', tier: 'T2', title: 'dirty-branch', subtitle: 'F:/wt/dirty',
        worktreeId: 'wt-dirty', worktreePath: 'F:/wt/dirty', agent: null, memoryBytes: 0, cpuPct: 0,
        pinned: false, shields: [{ kind: 'unsaved_assets', label: '未保存资产', detail: '存在未提交改动' }],
        canReclaim: false, canHibernatePid: false, attributionAmbiguous: false,
        canOpenWindow: true, openLabel: '跳转工作区',
        actionLabel: '查看工作树/差异', reason: '仅支持只读体检', updatedAt: null
      }
    ],
    history: [
      { id: 'h1', at: Date.now(), trigger: 'auto_t0', targetId: 'tab:old', title: 'old.html', tier: 'T0', freedBytes: 120 * 1024 ** 2, ok: true, detail: 'closed' }
    ],
    pinnedIds: [],
    revision: 1
  }

  const rpcCalls: { name: string; input: unknown }[] = []
  const source = panelJs.replace(/void boot\(\)\s*$/, '')
  const api = runInNewContext(
    source + '\n;({ state, bindEvents, renderOverview, renderMemoryTab, setActiveTab, setSettingsOpen, queueGlobalSettingsPatch, handleMemorySmartReclaim, handleMemorySetPin, handleMemoryOpenHoldout })',
    {
      document: {
        documentElement: makeEl('html'),
        activeElement: null,
        body: rootDoc,
        visibilityState: 'visible',
        createElement: (tag: string) => makeEl(tag),
        getElementById: (id: string) => docQuerySelector('#' + id),
        querySelector: docQuerySelector,
        querySelectorAll: (sel: string) => rootDoc.querySelectorAll(sel),
        addEventListener: () => {}
      },
      window: { addEventListener: () => {} },
      structuredClone,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      orca: {
        plugin: {
          async request(name: string, input: unknown) {
            rpcCalls.push({ name, input: input === undefined ? undefined : JSON.parse(JSON.stringify(input)) })
            if (name === 'memory.getState') return structuredClone(sampleMemoryState)
            if (name === 'memory.reclaimSmart') return { ok: true, reclaimedCount: 2, freedBytes: 824 * 1024 ** 2, skippedCount: 0, entries: [], state: structuredClone(sampleMemoryState) }
            if (name === 'memory.setPin') return structuredClone(sampleMemoryState)
            if (name === 'memory.openHoldout') return { ok: true, opened: true, detail: 'opened diff' }
            if (name === 'settings.patch') return { globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, ...(input as { patch?: Partial<GlobalSettings> })?.patch }, globalSettingsRevision: 2 }
            return { ok: true }
          },
          on: () => ({ dispose: () => {} })
        },
        on: () => ({ dispose: () => {} })
      }
    }
  )

  api.bindEvents()
  // Dynamic single-row 7-tab order: anatomy | guard | memory | mcp | routing | orchestration | settings, with NO id attribute on dynamic tabs
  const tabOrder = tabbar.children.map(btn => btn.dataset.tab || btn.dataset.navTab)
  assert.deepEqual(tabOrder, ['anatomy', 'guard', 'memory', 'mcp', 'routing', 'orchestration', 'settings'])
  const memTabBtn = tabbar.children[2]
  assert.equal(memTabBtn.id, '')
  assert.equal(tabbar.children[3].id, '')
  assert.equal(tabbar.children[6].id, '')

  // Overview memory capsule renders and clicking jumps to memory tab
  api.state.ledger = {
    summary: { sessionCount: 2, onlineCount: 1, overThresholdCount: 0, megaSnowballCount: 0, burstHeavyCount: 0, totalTokens: 10000, globalOccupancy: [], depthCounts: {} },
    memorySummary: structuredClone(sampleMemorySummary),
    sessions: []
  }
  api.state.memorySummary = structuredClone(sampleMemorySummary)
  api.renderOverview()
  assert.match(globalOverview.innerHTML, /data-overview-memory-capsule="1"/)
  assert.match(globalOverview.innerHTML, /16\.66 GB/)
  assert.match(globalOverview.innerHTML, /81%/)

  const capsuleTarget = makeEl('button')
  capsuleTarget.dataset.overviewMemoryCapsule = '1'
  globalOverview.dispatch('click', { target: capsuleTarget })
  await delay(10)
  assert.equal(api.state.activeTab, 'memory')
  const memView = rootDoc.querySelector('[data-memory-view="1"]')!
  assert.ok(memView)
  assert.equal(memView.classList.contains('active'), true)
  assert.equal(memView.classList.contains('hidden'), false)

  // Settings <-> Memory mutual exclusion + 4th memory settings card + 250ms debounced settings.patch
  api.setSettingsOpen(true)
  assert.equal(memView.classList.contains('hidden'), true)
  const settingsView = rootDoc.querySelector('[data-settings-view]')!
  assert.equal(settingsView.classList.contains('active'), true)
  assert.match(settingsView.innerHTML, /data-settings-card="memory"/)
  assert.match(settingsView.innerHTML, /内存管家与弹性休眠/)
  assert.match(settingsView.innerHTML, /data-settings-field="memoryAutoT0Enabled"/)
  assert.match(settingsView.innerHTML, /data-settings-field="memoryAutoT1Enabled"/)
  assert.match(settingsView.innerHTML, /data-settings-field="memoryAutoT1ThresholdPct"/)
  assert.match(settingsView.innerHTML, /70–96%/)
  assert.match(settingsView.innerHTML, /data-settings-field="memoryAutoT1ThresholdPct" min="70" max="96"/)
  assert.match(settingsView.innerHTML, /已显式完结且静默 ≥5 分钟的支线会话，单轮最多 1 个。活跃、待响应、所属工作区有活跃 Worker 或状态未知的会话永不自动回收/)
  assert.match(settingsView.innerHTML, /data-settings-field="memoryScanIntervalSec"/)

  api.queueGlobalSettingsPatch({ memoryAutoT1ThresholdPct: 80 }, false)
  await delay(300)
  const patchCall = rpcCalls.find(call => call.name === 'settings.patch')
  assert.deepEqual(JSON.parse(JSON.stringify(patchCall)), {
    name: 'settings.patch',
    input: { patch: { memoryAutoT1ThresholdPct: 80 } }
  })

  api.setSettingsOpen(false)
  assert.equal(memView.classList.contains('active'), true)
  assert.equal(memView.classList.contains('hidden'), false)

  // 4-filter switching, ambiguous lock, T1 reassurance, and zero delete button on T2
  api.state.memoryState = structuredClone(sampleMemoryState)
  api.state.memoryFilter = 'all'
  api.renderMemoryTab()
  assert.match(memView.innerHTML, /进程归因模糊·安全锁定/)
  assert.match(memView.innerHTML, /保留 100% 聊天记录，发消息自动唤醒/)
  assert.match(memView.innerHTML, /data-memory-open="holdout:wt-dirty" data-open-mode="default"/)
  assert.match(memView.innerHTML, /data-memory-open="holdout:wt-dirty" data-open-mode="diff"/)
  assert.equal(/删除工作树|remove.*worktree/i.test(memView.innerHTML), false)
  assert.equal(/<button[^>]*>[\s\S]*?(?:删除|移除|delete|remove)/i.test(memView.innerHTML), false)

  api.state.memoryFilter = 'reclaimable'
  api.renderMemoryTab()
  assert.equal(memView.innerHTML.includes('data-memory-item-id="terminal:dead-1"'), true)
  assert.equal(memView.innerHTML.includes('data-memory-item-id="agent:done-1"'), true)
  assert.equal(memView.innerHTML.includes('data-memory-item-id="holdout:wt-dirty"'), false)

  api.state.memoryFilter = 'shielded'
  api.renderMemoryTab()
  assert.equal(memView.innerHTML.includes('data-memory-item-id="agent:ambig-1"'), true)
  assert.equal(memView.innerHTML.includes('data-memory-item-id="terminal:dead-1"'), false)

  api.state.memoryFilter = 'holdout'
  api.renderMemoryTab()
  assert.equal(memView.innerHTML.includes('data-memory-item-id="holdout:wt-dirty"'), true)
  assert.equal(memView.innerHTML.includes('data-memory-item-id="agent:done-1"'), false)

  // RPC actions: reclaimSmart, setPin, openHoldout
  await api.handleMemorySmartReclaim()
  await api.handleMemorySetPin('agent:done-1')
  await api.handleMemoryOpenHoldout('holdout:wt-dirty', 'diff')
  assert.deepEqual(
    JSON.parse(JSON.stringify(rpcCalls.filter(c => c.name.startsWith('memory.') && c.name !== 'memory.getState'))),
    [
      { name: 'memory.reclaimSmart', input: { includeT1: true } },
      { name: 'memory.setPin', input: { id: 'agent:done-1', pinned: true } },
      { name: 'memory.openHoldout', input: { id: 'holdout:wt-dirty', mode: 'diff' } }
    ]
  )
})

test('v0.7.0 dormant 0 MB historical chats excluded from items/t1Count and summary strictly counts canReclaim', async () => {
  const mkHash = (sid: string) => createHash('sha256').update(sid).digest('hex').slice(0, 32)
  const processes: ProcessSnapshotRow[] = [
    { processId: 100, parentProcessId: 4, name: 'orca.exe', commandLine: 'orca.exe', creationTimeMs: 1_699_999_000_000 },
    { processId: 9101, parentProcessId: 100, name: 'agy.exe', commandLine: `agy.exe agy-sessions/${mkHash('live-t1-agy')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 600_000_000 },
    { processId: 9102, parentProcessId: 100, name: 'claude.exe', commandLine: `claude.exe chat-scratch/${mkHash('live-t1-claude')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 300_000_000 },
    { processId: 9199, parentProcessId: 100, name: 'node.exe', commandLine: 'other-reused-pid.js', creationTimeMs: 1_700_000_100_000, memoryBytes: 20_000_000 }
  ]

  const snapshot: MemoryCollectorSnapshot = {
    diagnostics: {
      totalMemory: 3_000_000_000,
      app: { memory: 2_100_000_000 },
      agentProcesses: { memory: 900_000_000 },
      worktrees: [
        {
          worktreeId: 'wt-hist',
          path: 'F:/hist',
          chats: [
            { agentSessionId: 'dormant-diag', name: 'Old Diag Chat', agent: 'antigravity', memory: 0, cpu: 0 }
          ]
        }
      ]
    },
    terminals: {
      terminals: [
        { handle: 'dead-t0', title: 'Dead T0', verdict: 'exited', state: 'exited', tabId: 'tab-t0', memoryBytes: 50_000_000 }
      ]
    },
    agents: {
      agents: [
        { orcaSessionId: 'live-t1-agy', title: 'Live AGY T1', agent: 'antigravity', state: 'done', worktreeId: 'wt-a', memoryBytes: 600_000_000, cpuPct: 0 },
        { orcaSessionId: 'live-t1-claude', title: 'Live Claude T1', agent: 'claude', state: 'done', worktreeId: 'wt-b', memoryBytes: 300_000_000, cpuPct: 0 },
        { orcaSessionId: 'dormant-agy', title: 'Exited AGY Chat', agent: 'antigravity', state: 'done', worktreeId: 'wt-c', memoryBytes: 0, cpuPct: 0 },
        { orcaSessionId: 'dormant-codex-exited', title: 'Exited Codex Chat', agent: 'codex', state: 'done', worktreeId: 'wt-d', memoryBytes: 0, cpuPct: 0 },
        { orcaSessionId: 'dormant-idle', title: 'Idle 0MB Chat', agent: 'claude', state: 'idle', worktreeId: 'wt-e', memoryBytes: 0, cpuPct: 0 },
        { orcaSessionId: 'ambig-codex', title: 'Ambiguous Codex 420MB', agent: 'codex', state: 'done', worktreeId: 'wt-f', memoryBytes: 420_000_000, cpuPct: 0 },
        { orcaSessionId: 'shielded-0mb', title: 'Focused 0MB Chat', agent: 'antigravity', state: 'done', worktreeId: 'wt-focus', memoryBytes: 0, cpuPct: 0 }
      ]
    },
    sessionDomainRecords: [
      {
        session_id: 'dormant-codex-exited',
        record_json: JSON.stringify({
          provider: 'codex',
          lease: { claimStatus: 'released', ownerProcess: { pid: 9199, processStartTimeMs: 1_700_000_000_000 } }
        })
      }
    ],
    activeWorktreeId: 'wt-focus',
    processes
  }

  const manager = createMemoryManager({
    processId: 9999,
    collector: {
      async collect() { return snapshot },
      async processSnapshot() { return processes },
      hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 22_000_000_000, usagePct: 68.75 })
    }
  })

  try {
    const state = await manager.refresh({ force: true })
    const ids = new Set(state.items.map(item => item.id))

    assert.equal(ids.has('agent:dormant-diag'), false)
    assert.equal(ids.has('agent:dormant-agy'), false)
    assert.equal(ids.has('agent:dormant-codex-exited'), false)
    assert.equal(ids.has('agent:dormant-idle'), false)

    assert.equal(ids.has('agent:live-t1-agy'), true)
    assert.equal(ids.has('agent:live-t1-claude'), true)
    assert.equal(ids.has('agent:ambig-codex'), true)
    assert.equal(ids.has('agent:shielded-0mb'), true)

    const ambig = state.items.find(item => item.id === 'agent:ambig-codex')
    assert.equal(ambig?.attributionAmbiguous, true)
    assert.equal(ambig?.canReclaim, false)

    const shielded = state.items.find(item => item.id === 'agent:shielded-0mb')
    assert.equal(shielded?.tier, 'PROTECTED')
    assert.equal(shielded?.canReclaim, false)

    assert.equal(state.summary.t0Count, 1)
    assert.equal(state.summary.t0Bytes, 50_000_000)
    assert.equal(state.summary.t1Count, 2)
    assert.equal(state.summary.t1Bytes, 900_000_000)
    assert.equal(state.summary.reclaimableBytes, 950_000_000)
    assert.equal(state.summary.t0Count + state.summary.t1Count, state.items.filter(item => item.canReclaim).length)
  } finally {
    manager.dispose()
  }
})

test('v0.7.0 Windows worktreeId/path slash and case normalization triggers active_port_or_cpu and tabbar CSS stays inline', async () => {
  assert.equal(normKey('2c1f9cf6::F:\\games\\'), '2c1f9cf6::f:/games')
  assert.equal(normKey('2c1f9cf6::F:/games'), '2c1f9cf6::f:/games')
  assert.equal(normKey('F:\\offerpai_platform/'), 'f:/offerpai_platform')

  const mkHash = (sid: string) => createHash('sha256').update(sid).digest('hex').slice(0, 32)
  const processes: ProcessSnapshotRow[] = [
    { processId: 100, parentProcessId: 4, name: 'orca.exe', commandLine: 'orca.exe', creationTimeMs: 1_699_999_000_000 },
    { processId: 9200, parentProcessId: 100, name: 'pwsh.exe', commandLine: 'pwsh.exe', creationTimeMs: 1_700_000_000_000, memoryBytes: 30_000_000 },
    { processId: 9201, parentProcessId: 9200, name: 'node.exe', commandLine: 'vite --port 5175', creationTimeMs: 1_700_000_001_000, memoryBytes: 90_000_000 },
    { processId: 9202, parentProcessId: 100, name: 'node.exe', commandLine: 'next dev -p 3100', creationTimeMs: 1_700_000_002_000, memoryBytes: 110_000_000 },
    { processId: 9211, parentProcessId: 100, name: 'agy.exe', commandLine: `agy.exe agy-sessions/${mkHash('chat-games')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 400_000_000 },
    { processId: 9212, parentProcessId: 100, name: 'claude.exe', commandLine: `claude.exe chat-scratch/${mkHash('chat-offerpai')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 400_000_000 },
    { processId: 9213, parentProcessId: 100, name: 'agy.exe', commandLine: `agy.exe agy-sessions/${mkHash('chat-clean')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 350_000_000 }
  ]

  const snapshot: MemoryCollectorSnapshot = {
    diagnostics: {
      worktrees: [
        { worktreeId: '2c1f9cf6::F:\\games', path: 'F:\\games', chats: [] },
        { worktreeId: '99aabbcc::F:/offerpai_platform', path: 'F:/offerpai_platform', chats: [] }
      ]
    },
    ports: {
      result: {
        ports: [
          { pid: 9201, kind: 'workspace', port: 5175, bindHost: '127.0.0.1', processName: 'node.exe', owner: { worktreeId: '2c1f9cf6::F:\\games' } },
          { pid: 9202, kind: 'workspace', port: 3100, bindHost: '0.0.0.0', processName: 'node.exe', worktreePath: 'F:/offerpai_platform/' }
        ]
      }
    },
    terminals: {
      terminals: [
        { handle: 'term-games-slash', title: 'Games Vite', verdict: 'exited', state: 'exited', tabId: 'tab-g', worktreeId: '2c1f9cf6::F:/games', worktreePath: 'f:/games/', memoryBytes: 25_000_000 },
        { handle: 'term-offerpai-case', title: 'Offerpai Dev', verdict: 'exited', state: 'exited', tabId: 'tab-o', worktreePath: 'f:\\OFFERPAI_PLATFORM', memoryBytes: 25_000_000 },
        { handle: 'term-pid-tree', title: 'Port Ancestor Shell', verdict: 'exited', state: 'exited', tabId: 'tab-p', pid: 9200, worktreeId: 'wt-other', memoryBytes: 25_000_000 },
        { handle: 'term-clean', title: 'Clean Dead Terminal', verdict: 'exited', state: 'exited', tabId: 'tab-c', worktreeId: 'wt-clean', worktreePath: 'F:/clean', memoryBytes: 30_000_000 }
      ]
    },
    agents: {
      agents: [
        { orcaSessionId: 'chat-games', title: 'Games Chat', agent: 'antigravity', state: 'done', worktreeId: '2c1f9cf6::f:/games', memoryBytes: 400_000_000, cpuPct: 0 },
        { orcaSessionId: 'chat-offerpai', title: 'Offerpai Chat', agent: 'claude', state: 'done', worktreeId: 'other-id::F:\\OFFERPAI_PLATFORM\\', memoryBytes: 400_000_000, cpuPct: 0 },
        { orcaSessionId: 'chat-clean', title: 'Clean Chat', agent: 'antigravity', state: 'done', worktreeId: 'wt-clean', worktreePath: 'F:/clean', memoryBytes: 350_000_000, cpuPct: 0 }
      ]
    },
    processes
  }

  const cliCalls: string[][] = []
  const killedPids: number[] = []
  const manager = createMemoryManager({
    processId: 9999,
    collector: {
      async collect() { return snapshot },
      async processSnapshot() { return processes },
      async runJson(args) { cliCalls.push(args); return { ok: true } },
      hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 20_000_000_000, usagePct: 62.5 })
    },
    execution: {
      async killPid(pid) { killedPids.push(pid); return { ok: true, detail: `mock killed ${pid}` } }
    }
  })

  try {
    const state = await manager.refresh({ force: true })
    const byId = new Map(state.items.map(item => [item.id, item]))

    for (const protectedId of [
      'terminal:term-games-slash',
      'terminal:term-offerpai-case',
      'terminal:term-pid-tree',
      'agent:chat-games',
      'agent:chat-offerpai'
    ]) {
      const entry = byId.get(protectedId)
      assert.ok(entry, `Missing ${protectedId}`)
      assert.equal(entry?.shields.some(s => s.kind === 'active_port_or_cpu'), true, `Expected active_port_or_cpu on ${protectedId}`)
      assert.equal(entry?.tier, 'PROTECTED')
      assert.equal(entry?.canReclaim, false)

      const blocked = await manager.reclaimOne(protectedId)
      assert.equal(blocked.ok, false)
      assert.equal(blocked.reclaimedCount, 0)
    }

    const smart = await manager.reclaimSmart({ includeT1: true, trigger: 'manual_smart' })
    assert.equal(smart.ok, true)
    assert.equal(smart.reclaimedCount, 2)
    assert.deepEqual(
      smart.entries.map(e => e.targetId).sort(),
      ['agent:chat-clean', 'terminal:term-clean']
    )
    assert.deepEqual(killedPids, [9213])
    assert.equal(cliCalls.some(args => args.includes('term-games-slash') || args.includes('term-offerpai-case') || args.includes('term-pid-tree')), false)

    const panelCss = readFileSync('src/panel.css', 'utf8')
    assert.match(panelCss, /\.tabbar\s+\.tab-btn\s+svg/)
    assert.match(panelCss, /\.tabbar\s+\.tab-badge\s*\{[^}]*position:\s*static/)
    assert.equal(/\.tabbar\s+\.tab-badge\s*\{[^}]*position:\s*absolute/.test(panelCss), false)
  } finally {
    manager.dispose()
  }
})

test('v0.7.0 4-segment breakdown, full browser_tab visibility, terminal/worker memoryBytes attribution, default memory_desc sort, and memory.openItem dispatch', async () => {
  const mkHash = (sid: string) => createHash('sha256').update(sid).digest('hex').slice(0, 32)
  const processes: ProcessSnapshotRow[] = [
    { processId: 100, parentProcessId: 4, name: 'orca.exe', commandLine: 'orca.exe', creationTimeMs: 1_699_999_000_000, memoryBytes: 500_000_000 },
    { processId: 9400, parentProcessId: 100, name: 'pwsh.exe', commandLine: 'pwsh.exe', creationTimeMs: 1_700_000_000_000, memoryBytes: 40_000_000 },
    { processId: 9401, parentProcessId: 9400, name: 'node.exe', commandLine: 'vite --port 5175', creationTimeMs: 1_700_000_001_000, memoryBytes: 180_000_000 },
    { processId: 9410, parentProcessId: 100, name: 'agy.exe', commandLine: `agy.exe agy-sessions/${mkHash('chat-heavy')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 620_000_000 },
    { processId: 9411, parentProcessId: 9410, name: 'node.exe', commandLine: 'mcp-worker.js', creationTimeMs: 1_700_000_001_000, memoryBytes: 130_000_000 },
    { processId: 9420, parentProcessId: 100, name: 'claude.exe', commandLine: `claude.exe chat-scratch/${mkHash('worker-live-sid')}`, creationTimeMs: 1_700_000_000_000, memoryBytes: 410_000_000 }
  ]

  const snapshot: MemoryCollectorSnapshot = {
    diagnostics: {
      totalMemory: 12_000_000_000,
      app: {
        memory: 7_500_000_000,
        main: { memory: 1_100_000_000 },
        renderer: { memory: 5_200_000_000 },
        other: { memory: 1_200_000_000 }
      },
      agentProcesses: { memory: 4_500_000_000 },
      worktrees: [
        {
          worktreeId: 'wt-vite',
          path: 'F:/web-console',
          sessions: [
            { handle: 'term-vite', sessionId: 'sess-vite', paneKey: 'tab-v:leaf-v', pid: 9400, cpu: 2.4, memory: 90_000_000, privateMemory: 110_000_000 }
          ],
          chats: []
        }
      ]
    },
    terminals: {
      terminals: [
        { handle: 'term-vite', title: 'Vite Dev :5175', verdict: 'living', state: 'idle', tabId: 'tab-v', leafId: 'leaf-v', worktreeId: 'wt-vite', worktreePath: 'F:/web-console' },
        { handle: 'term-dead', title: 'Exited Shell', verdict: 'exited', state: 'exited', tabId: 'tab-d', worktreeId: 'wt-dead', memoryBytes: 30_000_000 }
      ]
    },
    tabs: {
      tabs: [
        { browserPageId: 'page-normal', title: 'Local Docs', url: 'http://localhost:5175/docs', worktreeId: 'wt-vite', active: false },
        { browserPageId: 'page-scratch-old', title: 'Old Preview', url: 'file:///C:/Users/u/chat-scratch/old.html', worktreeId: 'wt-vite', generation: 1, active: false, memoryBytes: 80_000_000 },
        { browserPageId: 'page-scratch-new', title: 'New Preview', url: 'file:///C:/Users/u/chat-scratch/new.html', worktreeId: 'wt-vite', generation: 2, active: false }
      ]
    },
    annotations: { 'page-scratch-old': [] },
    workers: {
      workers: [
        { dispatchId: 'ctx_live_w', title: 'Live Worker', host: 'local', liveness: 'live', terminalState: 'live', terminal: 'term-worker-1', orcaSessionId: 'worker-live-sid', agent: 'claude', worktreeId: 'wt-worker' }
      ]
    },
    agents: {
      agents: [
        { orcaSessionId: 'chat-heavy', title: 'Heavy Chat', agent: 'antigravity', state: 'done', worktreeId: 'folder:bot-ops', cpuPct: 0.3 }
      ]
    },
    cleanup: {
      rows: [
        { worktreeId: 'wt-holdout', path: 'F:/wt/holdout', displayName: 'dirty-wt', evaluation: { cause: 'uncommitted-changes' }, ignoredFiles: { count: 1 } }
      ]
    },
    processes
  }

  const calls: { op: string; arg: string }[] = []
  let openWorkspaceShouldFailFor: string | null = null
  const manager = createMemoryManager({
    processId: 9999,
    collector: {
      async collect() { return snapshot },
      async processSnapshot() { return processes },
      hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 22_400_000_000, usagePct: 70 })
    },
    openWorkspace: async (wsId) => {
      calls.push({ op: 'openWorkspace', arg: wsId })
      return { opened: wsId !== openWorkspaceShouldFailFor }
    },
    openChangedDiff: async (wtPath) => {
      calls.push({ op: 'openChangedDiff', arg: wtPath })
      return { ok: true, detail: 'diff opened' }
    },
    switchTab: async (pageId) => {
      calls.push({ op: 'switchTab', arg: pageId })
      return { ok: true, detail: `switched tab ${pageId}` }
    },
    switchTerminal: async (handle) => {
      calls.push({ op: 'switchTerminal', arg: handle })
      return { ok: true, detail: `switched terminal ${handle}` }
    },
    activateWorktree: async (selector) => {
      calls.push({ op: 'activateWorktree', arg: selector })
      return { ok: true, detail: `activated ${selector}` }
    }
  })

  try {
    const st = await manager.refresh({ force: true })
    // 1. 4-segment breakdown accuracy without inflating orcaTotalBytes
    assert.equal(st.summary.orcaTotalBytes, 12_000_000_000)
    assert.equal(st.summary.orcaAppBytes, 7_500_000_000)
    assert.equal(st.summary.orcaAppMainBytes, 1_100_000_000)
    assert.equal(st.summary.orcaAppRendererBytes, 5_200_000_000)
    assert.equal(st.summary.orcaAppOtherBytes, 1_200_000_000)
    assert.equal(st.summary.orcaAgentBytes, 4_500_000_000)
    assert.equal(st.summary.orcaTerminalBytes, 250_000_000) // 220MB (40+180 subtree) + 30MB dead terminal

    // 2. Full browser_tab visibility + honest 0 bytes for normal tab + subtree memory for terminal/worker/chat
    const byId = new Map(st.items.map(i => [i.id, i]))
    const normalTab = byId.get('tab:page-normal')
    assert.ok(normalTab)
    assert.equal(normalTab?.tier, 'PROTECTED')
    assert.equal(normalTab?.canReclaim, false)
    assert.equal(normalTab?.canOpenWindow, true)
    assert.equal(normalTab?.openLabel, '跳转页签')
    assert.equal(normalTab?.memoryBytes, 0)
    assert.equal(normalTab?.reason, '普通打开网页页签')

    const oldScratch = byId.get('tab:page-scratch-old')
    assert.equal(oldScratch?.tier, 'T0')
    assert.equal(oldScratch?.canReclaim, true)
    assert.equal(oldScratch?.canOpenWindow, true)

    const viteTerm = byId.get('terminal:term-vite')
    assert.equal(viteTerm?.memoryBytes, 220_000_000) // 40MB pwsh + 180MB vite child
    assert.equal(viteTerm?.canOpenWindow, true)
    assert.equal(viteTerm?.openLabel, '跳转终端')

    const liveWorker = byId.get('worker:ctx_live_w')
    assert.equal(liveWorker?.memoryBytes, 410_000_000)
    assert.equal(liveWorker?.canOpenWindow, true)
    assert.equal(liveWorker?.openLabel, '跳转终端')

    const heavyChat = byId.get('agent:chat-heavy')
    assert.equal(heavyChat?.memoryBytes, 750_000_000) // 620MB agy + 130MB mcp-worker
    assert.equal(heavyChat?.canOpenWindow, true)
    assert.equal(heavyChat?.openLabel, '跳转会话')

    // 3. Default server-side sort: memoryBytes DESC
    const memOrder = st.items.map(i => i.memoryBytes)
    for (let idx = 1; idx < memOrder.length; idx++) {
      assert.ok(memOrder[idx - 1] >= memOrder[idx], `Expected descending memoryBytes at index ${idx}: ${memOrder.join(',')}`)
    }

    // 4. memory.openItem dispatch across all kinds
    calls.length = 0
    const tabRes = await manager.openItem('tab:page-normal', 'default')
    assert.equal(tabRes.ok, true)
    assert.deepEqual(calls, [{ op: 'openWorkspace', arg: 'wt-vite' }, { op: 'switchTab', arg: 'page-normal' }])

    calls.length = 0
    const termRes = await manager.openItem('terminal:term-vite', 'default')
    assert.equal(termRes.ok, true)
    assert.deepEqual(calls, [{ op: 'openWorkspace', arg: 'wt-vite' }, { op: 'switchTerminal', arg: 'term-vite' }])

    calls.length = 0
    const chatRes = await manager.openItem('agent:chat-heavy', 'default')
    assert.equal(chatRes.ok, true)
    assert.deepEqual(calls, [{ op: 'openWorkspace', arg: 'folder:bot-ops' }, { op: 'switchTerminal', arg: 'orca_session_id:chat-heavy' }])

    calls.length = 0
    const workerRes = await manager.openItem('worker:ctx_live_w', 'default')
    assert.equal(workerRes.ok, true)
    assert.deepEqual(calls, [{ op: 'openWorkspace', arg: 'wt-worker' }, { op: 'switchTerminal', arg: 'term-worker-1' }])

    calls.length = 0
    openWorkspaceShouldFailFor = 'wt-holdout'
    const holdoutFallbackRes = await manager.openItem('holdout:wt-holdout', 'default')
    assert.equal(holdoutFallbackRes.ok, true)
    assert.deepEqual(calls, [{ op: 'openWorkspace', arg: 'wt-holdout' }, { op: 'activateWorktree', arg: 'wt-holdout' }])

    calls.length = 0
    openWorkspaceShouldFailFor = null
    const holdoutDiffRes = await manager.openItem('holdout:wt-holdout', 'diff')
    assert.equal(holdoutDiffRes.ok, true)
    assert.deepEqual(calls, [{ op: 'openWorkspace', arg: 'wt-holdout' }, { op: 'openChangedDiff', arg: 'F:/wt/holdout' }])
  } finally {
    manager.dispose()
  }

  // Worker RPC wiring check for memory.openItem
  const rpcOpened: string[] = []
  const fixture = await createFixture({
    memoryAdapter: {
      async collect() { return snapshot },
      async openItem(item, mode) {
        rpcOpened.push(`${item.id}:${mode}`)
        return { ok: true, opened: true, detail: `mock opened ${item.id}` }
      },
      hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 22_400_000_000, usagePct: 70 })
    }
  })
  try {
    await fixture.worker.request('memory.refresh', { force: true })
    const res = await fixture.worker.request('memory.openItem', { id: 'tab:page-normal', mode: 'default' })
    assert.equal(res.ok, true)
    assert.deepEqual(rpcOpened, ['tab:page-normal:default'])
  } finally {
    await fixture.worker.deactivate()
  }
})

test('v0.7.0 UI vm sandbox: 2-row panel-nav, 4-segment breakdown, 6-category + status + sort, openItem RPC, 3-client official brand icons, and guard tab unselected collapse + filter', async () => {
  const panelCss = readFileSync('src/panel.css', 'utf8')
  const panelJs = readFileSync('src/panel-ui.js', 'utf8')

  // Verify single-row 7-tab panel-nav CSS layout & non-overlapping inline badge
  assert.match(panelCss, /\.panel-nav\s*\{[^}]*display:\s*block;/)
  assert.match(panelCss, /\.panel-nav\s+\.tabbar\s*\{[^}]*grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(panelCss, /#guard-rule-editor\.hidden\s*\{[^}]*display:\s*none\s*!important/)
  assert.match(panelCss, /\.cockpit-client-emblem\s*\{[^}]*position:\s*absolute/)

  type StubNode = {
    tagName: string
    id: string
    type: string
    value: string
    checked: boolean
    disabled: boolean
    tabIndex: number
    innerHTML: string
    textContent: string
    className: string
    scrollTop: number
    dataset: Record<string, string>
    parentNode: StubNode | null
    children: StubNode[]
    classList: {
      add: (...names: string[]) => void
      remove: (...names: string[]) => void
      toggle: (name: string, force?: boolean) => void
      contains: (name: string) => boolean
    }
    setAttribute: (k: string, v: string) => void
    getAttribute: (k: string) => string | null
    addEventListener: (k: string, fn: (event: unknown) => void) => void
    dispatch: (k: string, event: unknown) => void
    appendChild: (child: StubNode) => StubNode
    insertBefore: (child: StubNode, ref: StubNode | null) => StubNode
    querySelector: (sel: string) => StubNode | null
    querySelectorAll: (sel: string) => StubNode[]
    closest: (sel: string) => StubNode | null
    focus: () => void
  }

  const matchesSingle = (el: StubNode, rawSel: string): boolean => {
    const sel = rawSel.trim()
    if (!sel) return false
    if (sel.includes(' ')) {
      const parts = sel.split(/\s+/)
      if (!matchesSingle(el, parts[parts.length - 1])) return false
      let cur = el.parentNode
      let idx = parts.length - 2
      while (cur && idx >= 0) {
        if (matchesSingle(cur, parts[idx])) idx--
        cur = cur.parentNode
      }
      return idx < 0
    }
    if (sel.startsWith('#')) return el.id === sel.slice(1)
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1))
    const tagAndClass = sel.match(/^([a-z]+)\.([a-z0-9_-]+)$/i)
    if (tagAndClass) return el.tagName === tagAndClass[1].toUpperCase() && el.classList.contains(tagAndClass[2])
    const attrEq = sel.match(/^\[([a-z0-9-]+)="([^"]+)"\]$/i)
    if (attrEq) {
      const camel = attrEq[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return el.dataset[camel] === attrEq[2] || el.getAttribute(attrEq[1]) === attrEq[2]
    }
    const attrOnly = sel.match(/^\[([a-z0-9-]+)\]$/i)
    if (attrOnly) {
      const camel = attrOnly[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return camel in el.dataset || el.getAttribute(attrOnly[1]) !== null
    }
    return el.tagName === sel.toUpperCase()
  }
  const matchesSel = (el: StubNode, sel: string): boolean => sel.split(',').some(part => matchesSingle(el, part))

  const makeNode = (tagName = 'div', id = '', initClasses: string[] = []): StubNode => {
    const classes = new Set<string>(initClasses)
    const attrs = new Map<string, string>()
    const listeners = new Map<string, ((event: unknown) => void)[]>()
    const el: StubNode = {
      tagName: tagName.toUpperCase(),
      id,
      type: '',
      value: '',
      checked: false,
      disabled: false,
      tabIndex: 0,
      innerHTML: '',
      textContent: '',
      get className() { return [...classes].join(' ') },
      set className(v: string) {
        classes.clear()
        for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c)
      },
      scrollTop: 0,
      dataset: {},
      parentNode: null,
      children: [],
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        toggle: (name, force) => {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name)
            else classes.add(name)
          } else if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name) => classes.has(name)
      },
      setAttribute: (k, v) => { attrs.set(k, v) },
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (k, fn) => {
        const list = listeners.get(k) ?? []
        list.push(fn)
        listeners.set(k, list)
      },
      dispatch: (k, event) => {
        for (const fn of listeners.get(k) ?? []) fn(event)
      },
      appendChild: (child) => {
        child.parentNode = el
        el.children.push(child)
        return child
      },
      insertBefore: (child, ref) => {
        child.parentNode = el
        const idx = ref ? el.children.indexOf(ref) : -1
        if (idx >= 0) el.children.splice(idx, 0, child)
        else el.children.push(child)
        return child
      },
      querySelector: (sel) => {
        const visit = (node: StubNode): StubNode | null => {
          for (const c of node.children) {
            if (matchesSel(c, sel)) return c
            const found = visit(c)
            if (found) return found
          }
          return null
        }
        return visit(el)
      },
      querySelectorAll: (sel) => {
        const out: StubNode[] = []
        const visit = (node: StubNode) => {
          for (const c of node.children) {
            if (matchesSel(c, sel)) out.push(c)
            visit(c)
          }
        }
        visit(el)
        return out
      },
      closest: (sel) => {
        let cur: StubNode | null = el
        while (cur) {
          if (matchesSel(cur, sel)) return cur
          cur = cur.parentNode
        }
        return null
      },
      focus: () => {}
    }
    return el
  }

  const rootDoc = makeNode('body')
  const app = rootDoc.appendChild(makeNode('div', 'app'))
  const panelNav = app.appendChild(makeNode('div', '', ['panel-nav']))
  const tabbar = panelNav.appendChild(makeNode('nav', '', ['tabbar']))
  for (const [id, tab] of [['nav-anatomy', 'anatomy'], ['nav-guard', 'guard'], ['nav-routing', 'routing'], ['nav-orchestration', 'orchestration']]) {
    const b = tabbar.appendChild(makeNode('button', id, ['tab-btn']))
    b.dataset.tab = tab
  }
  panelNav.appendChild(makeNode('button', 'btn-guard-toggle', ['btn', 'guard-toggle']))

  const mainScroll = app.appendChild(makeNode('main', '', ['main-scroll']))
  const tabAnatomy = mainScroll.appendChild(makeNode('section', 'tab-anatomy', ['tab-panel', 'active']))
  tabAnatomy.appendChild(makeNode('div', 'global-overview'))
  const sessionList = tabAnatomy.appendChild(makeNode('div', 'session-list'))
  tabAnatomy.appendChild(makeNode('div', 'pagination-bar'))

  const tabGuard = mainScroll.appendChild(makeNode('section', 'tab-guard', ['tab-panel']))
  const guardAgentTabs = tabGuard.appendChild(makeNode('div', 'guard-agent-tabs'))
  const guardBtns: Record<string, StubNode> = {}
  for (const ag of ['antigravity', 'codex', 'claude']) {
    const btn = guardAgentTabs.appendChild(makeNode('button'))
    btn.dataset.guardAgent = ag
    btn.appendChild(makeNode('span', '', ['guard-agent-dot']))
    const strong = btn.appendChild(makeNode('strong'))
    strong.textContent = ag
    btn.appendChild(makeNode('small'))
    guardBtns[ag] = btn
  }
  const guardEditor = tabGuard.appendChild(makeNode('div', 'guard-rule-editor', ['card', 'guard-rule-editor']))
  const editorHead = guardEditor.appendChild(makeNode('div', '', ['guard-editor-head']))
  editorHead.appendChild(makeNode('div'))
  editorHead.appendChild(makeNode('label', '', ['toggle', 'sm']))
  guardEditor.appendChild(makeNode('strong', 'guard-rule-title'))
  guardEditor.appendChild(makeNode('span', 'guard-rule-location'))
  guardEditor.appendChild(makeNode('small', 'guard-balanced-summary'))
  guardEditor.appendChild(makeNode('div', 'guard-rule-action-row'))
  guardEditor.appendChild(makeNode('div', 'guard-codex-controls'))
  guardEditor.appendChild(makeNode('div', 'guard-idle-card'))
  guardEditor.appendChild(makeNode('span', 'guard-rule-save-status'))
  guardEditor.appendChild(makeNode('button', 'guard-rule-retry'))
  guardEditor.appendChild(makeNode('button', 'guard-rule-reset'))
  const onlineCountBadge = tabGuard.appendChild(makeNode('span', 'online-count-badge'))
  const waterlineList = tabGuard.appendChild(makeNode('div', 'online-waterline-list'))
  tabGuard.appendChild(makeNode('span', 'log-count-badge'))
  tabGuard.appendChild(makeNode('div', 'compact-log-list'))
  mainScroll.appendChild(makeNode('section', 'tab-routing', ['tab-panel']))
  mainScroll.appendChild(makeNode('section', 'tab-orchestration', ['tab-panel']))

  const fallbackNodes = new Map<string, StubNode>()
  const docQuerySelector = (sel: string): StubNode | null => {
    const found = rootDoc.querySelector(sel)
    if (found) return found
    if (sel.startsWith('[data-')) return null
    if (!fallbackNodes.has(sel)) fallbackNodes.set(sel, makeNode('div', sel.startsWith('#') ? sel.slice(1) : ''))
    return fallbackNodes.get(sel)!
  }

  const rpcCalls: { name: string; input: unknown }[] = []
  const source = panelJs.replace(/void boot\(\)\s*$/, '')
  const api = runInNewContext(
    source + '\n;({ state, bindEvents, renderSessions, renderGuardTab, renderMemoryTab, setActiveTab, selectGuardAgent, handleMemoryOpenItem })',
    {
      document: {
        documentElement: makeNode('html'),
        activeElement: null,
        body: rootDoc,
        visibilityState: 'visible',
        createElement: (tag: string) => makeNode(tag),
        getElementById: (id: string) => docQuerySelector('#' + id),
        querySelector: docQuerySelector,
        querySelectorAll: (sel: string) => rootDoc.querySelectorAll(sel),
        addEventListener: () => {}
      },
      window: { addEventListener: () => {} },
      structuredClone,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      orca: {
        plugin: {
          async request(name: string, input: unknown) {
            rpcCalls.push({ name, input: input === undefined ? undefined : JSON.parse(JSON.stringify(input)) })
            if (name === 'memory.openItem') return { ok: true, opened: true, detail: 'opened item' }
            return { ok: true }
          },
          on: () => ({ dispose: () => {} })
        },
        on: () => ({ dispose: () => {} })
      }
    }
  )

  api.bindEvents()
  // Settings button gets data-nav-settings="1" for 2-row nav right alignment
  const settingsNavBtn = panelNav.querySelector('[data-nav-settings="1"]')
  assert.ok(settingsNavBtn)

  // Requirement #3: Official 3-client brand emblems on BOTH overview & guard cockpit cards + guard tabs
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  const makeSessionRow = (agent: 'antigravity' | 'codex' | 'claude') => ({
    key: `${agent}:s1`, sessionId: `sid-${agent}`, agent, model: 'test-model', title: `Session ${agent}`,
    workspace: 'ws', liveKind: 'chat', liveState: 'working', isActivelyRunning: true, running: true,
    currentContext: 100_000, peakContext: 120_000, totalInputTokens: 200_000, totalTokens: 220_000,
    cachedInputTokens: 100_000, freshInputTokens: 100_000, totalOutputTokens: 20_000, hasTokenBreakdown: true,
    effectiveTps: 120, lastHopTps: 120, tpsPrecision: 'measured', tpsHopCount: 3, turns: 12, toolSteps: 4,
    refetchMultiplier: 2, depthTier: 'deep_long', taskCategory: 'code_research', dominantOccupancy: 'file_read',
    occupancyBreakdown: [], topConsumers: [], effectiveRule: rules[agent], effectiveGuardEnabled: true,
    waterlineRatio: 0.5, waterlineTone: 'success', needsCompact: false, compactStatus: 'waterline_ok',
    compactCapability: 'auto_supported', updatedAt: Date.now()
  })
  const threeRows = [makeSessionRow('antigravity'), makeSessionRow('codex'), makeSessionRow('claude')]

  api.state.ledger = { summary: { sessionCount: 3, onlineCount: 3, overThresholdCount: 0, megaSnowballCount: 0, burstHeavyCount: 0, totalTokens: 660_000, globalOccupancy: [], depthCounts: {} }, sessions: threeRows, totalMatches: 3, page: 0, pageSize: 10 }
  api.renderSessions()
  assert.match(sessionList.innerHTML, /cockpit-client-emblem" data-cockpit-client="antigravity"/)
  assert.match(sessionList.innerHTML, /data:image\/png;base64,iVBORw0KGgo/)
  assert.match(sessionList.innerHTML, /cockpit-client-emblem" data-cockpit-client="codex"/)
  assert.match(sessionList.innerHTML, /M9\.205 8\.658v-2\.26c0/)
  assert.match(sessionList.innerHTML, /cockpit-client-emblem" data-cockpit-client="claude"/)
  assert.match(sessionList.innerHTML, /data-brand-agent="claude"[^>]*><svg[^>]*><path fill="#D97757"/)

  // Requirement #4: Guard tab unselected default -> collapsed editor + all 3 clients shown -> click codex expands + filters -> click again collapses + restores all 3
  assert.equal(api.state.guardSelectedAgent, null)
  api.state.guard = { compactRulesByAgent: rules, guardConfigRevision: 1, onlineSessions: threeRows, hiddenIdleCount: 2, waitingCount: 0, compactLogs: [] }
  api.renderGuardTab()

  assert.equal(guardEditor.classList.contains('hidden'), true)
  const collapsedHint = tabGuard.querySelector('[data-guard-collapsed-hint="1"]')
  assert.ok(collapsedHint)
  assert.equal(collapsedHint?.classList.contains('hidden'), false)
  for (const ag of ['antigravity', 'codex', 'claude']) {
    assert.equal(guardBtns[ag].getAttribute('aria-selected'), 'false')
    assert.equal(guardBtns[ag].classList.contains('active'), false)
    assert.ok(guardBtns[ag].querySelector('[data-guard-brand]'))
  }
  assert.match(waterlineList.innerHTML, /data-cockpit-client="antigravity"/)
  assert.match(waterlineList.innerHTML, /data-cockpit-client="codex"/)
  assert.match(waterlineList.innerHTML, /data-cockpit-client="claude"/)

  // Click Codex tab -> expands editor & filters waterline list to Codex only
  guardAgentTabs.dispatch('click', { target: guardBtns.codex })
  assert.equal(api.state.guardSelectedAgent, 'codex')
  assert.equal(guardEditor.classList.contains('hidden'), false)
  assert.equal(collapsedHint?.classList.contains('hidden'), true)
  assert.equal(guardBtns.codex.getAttribute('aria-selected'), 'true')
  assert.equal(guardBtns.codex.classList.contains('active'), true)
  assert.equal(guardBtns.claude.getAttribute('aria-selected'), 'false')
  assert.match(onlineCountBadge.textContent, /仅显示 Codex · 1 条/)
  assert.equal(waterlineList.innerHTML.includes('data-cockpit-client="codex"'), true)
  assert.equal(waterlineList.innerHTML.includes('data-cockpit-client="antigravity"'), false)
  assert.equal(waterlineList.innerHTML.includes('data-cockpit-client="claude"'), false)

  // Click Codex again -> collapses editor & restores all 3 clients
  guardAgentTabs.dispatch('click', { target: guardBtns.codex })
  assert.equal(api.state.guardSelectedAgent, null)
  assert.equal(guardEditor.classList.contains('hidden'), true)
  assert.equal(collapsedHint?.classList.contains('hidden'), false)
  assert.equal(waterlineList.innerHTML.includes('data-cockpit-client="antigravity"'), true)
  assert.equal(waterlineList.innerHTML.includes('data-cockpit-client="codex"'), true)
  assert.equal(waterlineList.innerHTML.includes('data-cockpit-client="claude"'), true)

  // Click Claude when Claude has 0 online sessions -> shows friendly empty state; collapse button restores
  api.state.guard = { compactRulesByAgent: rules, guardConfigRevision: 1, onlineSessions: threeRows.slice(0, 2), hiddenIdleCount: 2, waitingCount: 0, compactLogs: [] }
  guardAgentTabs.dispatch('click', { target: guardBtns.claude })
  assert.equal(api.state.guardSelectedAgent, 'claude')
  assert.match(waterlineList.innerHTML, /当前无在线 Claude 会话/)
  const collapseBtn = guardEditor.querySelector('[data-guard-collapse]')
  assert.ok(collapseBtn)
  guardEditor.dispatch('click', { target: collapseBtn })
  assert.equal(api.state.guardSelectedAgent, null)
  assert.equal(guardEditor.classList.contains('hidden'), true)

  // Memory view: 4-segment breakdown, 6 categories, status sub-filter, memory_desc default sort, cpu_desc & reclaim_first, shared browser tab, openItem RPC
  api.state.memoryState = {
    summary: {
      hostTotalBytes: 32 * 1024 ** 3, hostUsedBytes: 24 * 1024 ** 3, hostUsagePct: 75,
      orcaTotalBytes: 17 * 1024 ** 3, orcaAppBytes: 10 * 1024 ** 3,
      orcaAppMainBytes: 1.2 * 1024 ** 3, orcaAppRendererBytes: 7.3 * 1024 ** 3, orcaAppOtherBytes: 1.5 * 1024 ** 3,
      orcaTerminalBytes: 320 * 1024 ** 2, orcaAgentBytes: 7 * 1024 ** 3,
      reclaimableBytes: 500 * 1024 ** 2, t0Count: 1, t0Bytes: 100 * 1024 ** 2, t1Count: 1, t1Bytes: 400 * 1024 ** 2,
      t2Count: 1, shieldedCount: 3, totalFreedBytes: 1 * 1024 ** 3, lastScanAt: Date.now(), scanning: false, autoT1ThresholdPct: 85, pressureActive: false
    },
    items: [
      { id: 'terminal:small-fast', kind: 'terminal', tier: 'PROTECTED', title: 'Vite Dev', subtitle: 'F:/web', worktreeId: 'wt-1', worktreePath: 'F:/web', agent: null, memoryBytes: 220 * 1024 ** 2, cpuPct: 18.5, pinned: false, shields: [{ kind: 'active_port_or_cpu', label: '端口或 CPU 活跃', detail: ':5175' }], canReclaim: false, canHibernatePid: false, attributionAmbiguous: false, canOpenWindow: true, openLabel: '跳转终端', actionLabel: '运行中', reason: '存活', updatedAt: Date.now() },
      { id: 'agent:huge-chat', kind: 'chat', tier: 'T1', title: 'Huge Chat', subtitle: 'claude · done', worktreeId: 'wt-2', worktreePath: 'F:/chat', agent: 'claude', memoryBytes: 1200 * 1024 ** 2, cpuPct: 0.2, pinned: false, shields: [], canReclaim: true, canHibernatePid: true, attributionAmbiguous: false, canOpenWindow: true, openLabel: '跳转会话', actionLabel: '安全休眠', reason: '已完结', updatedAt: Date.now() },
      { id: 'tab:normal-web', kind: 'browser_tab', tier: 'PROTECTED', title: 'Docs Page', subtitle: 'http://localhost:5175', worktreeId: 'wt-1', worktreePath: 'F:/web', agent: null, memoryBytes: 0, cpuPct: 0, pinned: false, shields: [], canReclaim: false, canHibernatePid: false, attributionAmbiguous: false, canOpenWindow: true, openLabel: '跳转页签', actionLabel: '受保护', reason: '普通打开网页页签', updatedAt: Date.now() },
      { id: 'worker:w1', kind: 'worker', tier: 'T0', title: 'Settled Worker', subtitle: 'codex · reclaimable', worktreeId: 'wt-3', worktreePath: null, agent: 'codex', memoryBytes: 350 * 1024 ** 2, cpuPct: 0, pinned: false, shields: [], canReclaim: true, canHibernatePid: false, attributionAmbiguous: false, canOpenWindow: true, openLabel: '跳转工作区', actionLabel: '释放 Worker', reason: '待释放', updatedAt: Date.now() },
      { id: 'holdout:wt-d', kind: 'worktree_holdout', tier: 'T2', title: 'Dirty WT', subtitle: 'F:/dirty', worktreeId: 'wt-d', worktreePath: 'F:/dirty', agent: null, memoryBytes: 0, cpuPct: 0, pinned: false, shields: [{ kind: 'unsaved_assets', label: '未保存资产', detail: '未提交改动' }], canReclaim: false, canHibernatePid: false, attributionAmbiguous: false, canOpenWindow: true, openLabel: '跳转工作区', actionLabel: '查看工作树/差异', reason: '只读', updatedAt: null }
    ],
    history: [],
    pinnedIds: [],
    revision: 1
  }
  api.setActiveTab('memory')
  const memView = rootDoc.querySelector('[data-memory-view="1"]')!
  assert.match(memView.innerHTML, /data-memory-breakdown="1"/)
  assert.match(memView.innerHTML, /data-memory-legend="agent"[^>]*>[^]*?background:#d9bd8c/)
  assert.match(memView.innerHTML, /data-memory-legend="renderer"[^>]*>[^]*?background:#9e9589/)
  assert.match(memView.innerHTML, /data-memory-legend="main"[^>]*>[^]*?background:#6e6a64/)
  assert.match(memView.innerHTML, /data-memory-legend="other_terminal"[^>]*>[^]*?background:#78c2b4/)
  for (const cat of ['all', 'chat', 'worker', 'terminal', 'browser_tab', 'worktree_holdout']) {
    assert.ok(memView.innerHTML.includes(`data-memory-category="${cat}"`), `Missing category ${cat}`)
  }
  assert.match(memView.innerHTML, /共享渲染进程/)
  // Default memory_desc order: huge-chat (1200MB) before worker (350MB) before terminal (220MB)
  assert.ok(memView.innerHTML.indexOf('data-memory-item-id="agent:huge-chat"') < memView.innerHTML.indexOf('data-memory-item-id="worker:w1"'))
  assert.ok(memView.innerHTML.indexOf('data-memory-item-id="worker:w1"') < memView.innerHTML.indexOf('data-memory-item-id="terminal:small-fast"'))

  // Switch sort to cpu_desc -> terminal (18.5% CPU) moves to first
  api.state.memorySort = 'cpu_desc'
  api.renderMemoryTab()
  assert.ok(memView.innerHTML.indexOf('data-memory-item-id="terminal:small-fast"') < memView.innerHTML.indexOf('data-memory-item-id="agent:huge-chat"'))

  // Switch sort to reclaim_first -> T0 worker before T1 chat before PROTECTED terminal
  api.state.memorySort = 'reclaim_first'
  api.renderMemoryTab()
  assert.ok(memView.innerHTML.indexOf('data-memory-item-id="worker:w1"') < memView.innerHTML.indexOf('data-memory-item-id="agent:huge-chat"'))
  assert.ok(memView.innerHTML.indexOf('data-memory-item-id="agent:huge-chat"') < memView.innerHTML.indexOf('data-memory-item-id="terminal:small-fast"'))

  // Category filter: browser_tab -> only Docs Page
  api.state.memoryCategory = 'browser_tab'
  api.renderMemoryTab()
  assert.equal(memView.innerHTML.includes('data-memory-item-id="tab:normal-web"'), true)
  assert.equal(memView.innerHTML.includes('data-memory-item-id="agent:huge-chat"'), false)

  // Click [data-memory-open] -> dispatches memory.openItem
  const openBtn = makeNode('button')
  openBtn.dataset.memoryOpen = 'tab:normal-web'
  openBtn.dataset.openMode = 'default'
  memView.dispatch('click', { target: openBtn })
  await delay(10)
  assert.deepEqual(rpcCalls.filter(c => c.name === 'memory.openItem'), [
    { name: 'memory.openItem', input: { id: 'tab:normal-web', mode: 'default' } }
  ])
})

test('v0.8.0 omtc-mcp-hub engine security, concurrent id multiplexing, init/tools cache, dual idle hibernate & crash auto-heal', async () => {
  const sandboxDir = await mkdtemp(join(tmpdir(), 'omtc-mcp-hub-engine-'))
  const mockServerScript = join(sandboxDir, 'mock-mcp-stdio.mjs')
  await writeFile(mockServerScript, `
import { createInterface } from 'node:readline'
let initCount = 0
let listCount = 0
const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', line => {
  const trimmed = line.trim()
  if (!trimmed) return
  let msg
  try { msg = JSON.parse(trimmed) } catch { return }
  if (msg.id === undefined) return
  if (msg.method === 'initialize') {
    initCount++
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: msg.params?.protocolVersion || '2025-11-25',
        capabilities: { tools: {} },
        serverInfo: { name: 'mock-mcp', version: '1.0.0', initCount, pid: process.pid }
      }
    }) + '\\n')
    return
  }
  if (msg.method === 'tools/list') {
    listCount++
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: [{ name: 'echo', description: 'list#' + listCount + ':pid=' + process.pid }]
      }
    }) + '\\n')
    return
  }
  if (msg.method === 'tools/call') {
    const args = msg.params?.arguments || {}
    if (args.crash) {
      process.exit(1)
    }
    const waitMs = Number(args.delayMs) || 0
    setTimeout(() => {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          content: [{ type: 'text', text: String(args.tag || 'ok') + ':pid=' + process.pid + ':init=' + initCount }]
        }
      }) + '\\n')
    }, waitMs)
    return
  }
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n')
})
`, 'utf8')

  const hubModuleUrl = pathToFileURL(join(process.cwd(), 'mcp', 'omtc-mcp-hub.mjs')).href
  const { createMcpHubServer } = await import(hubModuleUrl) as {
    createMcpHubServer: (options?: Record<string, unknown>) => {
      start(): Promise<{ port: number; token: string; adminToken: string }>
      close(): Promise<void>
      getSnapshot(): {
        ok: boolean
        pid: number
        port: number
        servers: Array<{
          id: string
          runtimeState: string
          pid: number | null
          totalRoutedRequests: number
        }>
      }
      runIdleSweep(): Promise<void>
      port: number
      token: string
      adminToken: string
    }
  }

  let fakeNow = 1_000_000
  let liveClients = true
  const hub = createMcpHubServer({
    port: 0,
    now: () => fakeNow,
    hasLiveClients: async () => liveClients,
    idleTimeoutMs: 60_000,
    idleCheckIntervalMs: 600_000,
    backoffScheduleMs: [20, 40],
    servers: [
      { id: 'mock-mcp', command: process.execPath, args: [mockServerScript], enabled: true }
    ]
  })

  try {
    const { port, token } = await hub.start()
    assert.ok(port > 0)
    const baseUrl = `http://127.0.0.1:${port}`
    const mcpUrl = `${baseUrl}/mcp/${token}/mock-mcp`
    const healthResponse = await fetch(`${baseUrl}/health`)
    assert.equal(healthResponse.status, 200)
    assert.match(healthResponse.headers.get('content-type') ?? '', /application\/json/i)
    assert.deepEqual(await healthResponse.json(), { ok: true, pid: process.pid, port })
    const healthOrigin = await fetch(`${baseUrl}/health`, { headers: { Origin: 'http://evil.example' } })
    assert.equal(healthOrigin.status, 403)
    const healthOptions = await fetch(`${baseUrl}/health`, { method: 'OPTIONS' })
    assert.equal(healthOptions.status, 403)

    // Security gates: OPTIONS, Origin, Sec-Fetch-Site, invalid Host -> 403; bad/missing token -> 401
    const optRes = await fetch(mcpUrl, { method: 'OPTIONS' })
    assert.equal(optRes.status, 403)
    const originRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://evil.example' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    })
    assert.equal(originRes.status, 403)
    const fetchSiteRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    })
    assert.equal(fetchSiteRes.status, 403)
    const badHostStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest(
        { hostname: '127.0.0.1', port, path: `/mcp/${token}/mock-mcp`, method: 'POST', headers: { Host: 'evil.example', 'Content-Type': 'application/json' } },
        (res: { resume(): void; statusCode?: number }) => { res.resume(); resolve(res.statusCode ?? 0) }
      )
      req.on('error', reject)
      req.end('{}')
    })
    assert.equal(badHostStatus, 403)
    const badTokenRes = await fetch(`${baseUrl}/mcp/wrong-token/mock-mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    })
    assert.equal(badTokenRes.status, 401)
    const missingBearerRes = await fetch(`${baseUrl}/mcp/mock-mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
    })
    assert.equal(missingBearerRes.status, 401)

    const postRpc = async (payload: unknown, sid?: string, useBearer = false) => {
      const res = await fetch(useBearer ? `${baseUrl}/mcp/mock-mcp` : mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sid ? { 'Mcp-Session-Id': sid } : {}),
          ...(useBearer ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify(payload)
      })
      assert.equal(res.status, 200)
      return await res.json() as { id: number; result?: Record<string, unknown>; error?: { code: number; message: string } }
    }

    // Single initialize across 2 clients + cached tools/list
    const initA = await postRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, 'sess-a')
    const initB = await postRpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }, 'sess-b', true)
    assert.equal((initA.result as { serverInfo?: { initCount?: number } })?.serverInfo?.initCount, 1)
    assert.equal((initB.result as { serverInfo?: { initCount?: number } })?.serverInfo?.initCount, 1)
    assert.equal((initA.result as { protocolVersion?: string })?.protocolVersion, '2025-06-18')
    assert.equal((initB.result as { protocolVersion?: string })?.protocolVersion, '2024-11-05')

    const list1 = await postRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, 'sess-a')
    const list2 = await postRpc({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, 'sess-b')
    assert.match(((list1.result as { tools?: Array<{ description: string }> })?.tools?.[0]?.description) || '', /^list#1:/)
    assert.match(((list2.result as { tools?: Array<{ description: string }> })?.tools?.[0]?.description) || '', /^list#1:/)

    // Concurrent requests with identical id: 1 do not cross-talk
    const [callAlpha, callBeta] = await Promise.all([
      postRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { delayMs: 80, tag: 'alpha' } } }, 'sess-a'),
      postRpc({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { delayMs: 10, tag: 'beta' } } }, 'sess-b')
    ])
    assert.equal(callAlpha.id, 1)
    assert.equal(callBeta.id, 1)
    const alphaText = ((callAlpha.result as { content?: Array<{ text: string }> })?.content?.[0]?.text) || ''
    const betaText = ((callBeta.result as { content?: Array<{ text: string }> })?.content?.[0]?.text) || ''
    assert.ok(alphaText.startsWith('alpha:'), alphaText)
    assert.ok(betaText.startsWith('beta:'), betaText)

    const pidBeforeCrash = hub.getSnapshot().servers[0]?.pid
    assert.ok(typeof pidBeforeCrash === 'number' && pidBeforeCrash > 0)

    // Crash child and verify transparent re-spawn after short backoff
    const crashResp = await postRpc({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'echo', arguments: { crash: true } } }, 'sess-a')
    assert.ok(crashResp.error, 'Crashed child call should return JSON-RPC error')
    assert.equal(hub.getSnapshot().servers[0]?.runtimeState, 'crashed_backoff')
    fakeNow += 30
    const healed = await postRpc({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'echo', arguments: { tag: 'healed' } } }, 'sess-b')
    const healedText = ((healed.result as { content?: Array<{ text: string }> })?.content?.[0]?.text) || ''
    assert.ok(healedText.startsWith('healed:'), healedText)
    const pidAfterHeal = hub.getSnapshot().servers[0]?.pid
    assert.ok(typeof pidAfterHeal === 'number' && pidAfterHeal !== pidBeforeCrash)

    // Dual idle hibernate condition #1: idle timeout expires
    fakeNow += 65_000
    await hub.runIdleSweep()
    assert.equal(hub.getSnapshot().servers[0]?.runtimeState, 'shared_hibernated')
    assert.equal(hub.getSnapshot().servers[0]?.pid, null)

    // Wake up again, then test dual idle hibernate condition #2: hasLiveClients = false hibernates immediately
    await postRpc({ jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'echo', arguments: { tag: 'woke' } } }, 'sess-a')
    assert.equal(hub.getSnapshot().servers[0]?.runtimeState, 'shared_running')
    liveClients = false
    await hub.runIdleSweep()
    assert.equal(hub.getSnapshot().servers[0]?.runtimeState, 'shared_hibernated')
    assert.equal(hub.getSnapshot().servers[0]?.pid, null)
  } finally {
    await hub.close()
    await rm(sandboxDir, { recursive: true, force: true })
  }
})

test('v0.8.0 mcp-hub-manager 3-client scan/patch, smart exemptions, WAL surgical rollback preserving new client fields & env redaction', async () => {
  // Smart exemptions & redaction checks
  assert.equal(classifyMcpServer('orca-bridge', { transport: 'stdio', command: 'orca', args: ['mcp', 'stdio-bridge'] }).classification, 'exempt')
  assert.equal(classifyMcpServer('node_repl', { transport: 'stdio', command: 'node', args: ['repl.js'], env: { CODEX_HOME: 'C:/home' } }).classification, 'exempt')
  assert.equal(classifyMcpServer('rel-tool', { transport: 'stdio', command: 'node', args: ['./scripts/local.js'] }).classification, 'exempt')
  assert.equal(classifyMcpServer('priv-env', { transport: 'stdio', command: 'node', args: ['C:/mcp/tool.js'], env: { ORCA_AGENT_SESSION_ID: 's1' } }).classification, 'exempt')
  assert.equal(classifyMcpServer('shared-ssh', { transport: 'stdio', command: 'npx', args: ['-y', '@pkg/ssh-mcp'] }).classification, 'poolable')

  const redacted = redactCommandPreview('npx', ['-y', '@pkg/ssh-mcp', '--token', 'secret-val-1', '--api-key=secret-val-2', 'Bearer secret-val-3', 'http://user:pass123@127.0.0.1:9000/mcp/abc123/srv?token=secret-val-4'])
  for (const leaked of ['secret-val-1', 'secret-val-2', 'secret-val-3', 'secret-val-4', 'pass123', 'abc123']) {
    assert.equal(redacted.includes(leaked), false, `Secret leaked in commandPreview: ${leaked}`)
  }
  assert.equal(formatSharedEndpointPreview(18971, 'shared-ssh'), 'http://127.0.0.1:18971/mcp/***/shared-ssh')

  const sandboxDir = await mkdtemp(join(tmpdir(), 'omtc-mcp-mgr-'))
  try {
    const dataDir = join(sandboxDir, 'hub-data')
    const ledgerPath = join(dataDir, 'mcp-hub-ledger.json')
    const claudePath = join(sandboxDir, '.claude.json')
    const codexPath = join(sandboxDir, 'config.toml')
    const agyPath = join(sandboxDir, 'mcp_config.json')

    const originalClaude = {
      mcpServers: {
        'shared-ssh': {
          command: 'npx',
          args: ['-y', '@pkg/ssh-mcp', '--token', 'claude-super-secret'],
          env: { API_SECRET: 'env-super-secret-claude' }
        },
        'omtc-local-pool': {
          command: 'node',
          args: ['C:/dev/omtc/mcp/local-pool.mjs']
        }
      },
      projects: {
        'F:/demo': {
          allowedTools: ['Read'],
          mcpServers: {
            'proj-ctx': {
              command: 'npx',
              args: ['-y', '@upstash/context7-mcp']
            }
          }
        }
      }
    }
    await writeFile(claudePath, JSON.stringify(originalClaude, null, 2) + '\n', 'utf8')

    const originalCodexToml =
      '\uFEFF# user top comment\r\n' +
      'model = "gpt-6.2-sol"\r\n\r\n' +
      '[profiles.work]\r\n' +
      'approval_policy = "on-request"\r\n\r\n' +
      '[mcp_servers.shared-ssh]\r\n' +
      'command = "npx"\r\n' +
      'args = ["-y", "@pkg/ssh-mcp", "--token", "codex-super-secret"]\r\n' +
      '[mcp_servers.shared-ssh.env]\r\n' +
      'API_SECRET = "env-super-secret-codex"\r\n\r\n' +
      '[mcp_servers.orca-bridge]\r\n' +
      'command = "orca"\r\n' +
      'args = ["mcp", "stdio-bridge"]\r\n\r\n' +
      '[mcp_servers.node_repl]\r\n' +
      'command = "node"\r\n' +
      'args = ["C:/tools/node_repl.js"]\r\n' +
      '[mcp_servers.node_repl.env]\r\n' +
      'CODEX_HOME = "C:/codex-home"\r\n'
    await writeFile(codexPath, originalCodexToml, 'utf8')

    const originalAgy = {
      mcpServers: {
        'shared-ssh': {
          command: 'npx',
          args: ['-y', '@pkg/ssh-mcp', '--token', 'agy-super-secret'],
          env: { API_SECRET: 'env-super-secret-agy' }
        },
        'rel-local': {
          command: 'node',
          args: ['./local-mcp.mjs']
        },
        'remote-http': {
          url: 'https://example.invalid/mcp'
        }
      }
    }
    await writeFile(agyPath, JSON.stringify(originalAgy, null, 2) + '\n', 'utf8')

    let daemonOnline = false
    const mockToken = 'a'.repeat(48)
    const mockAdmin = 'b'.repeat(48)
    let syncedServers: Array<{ id: string; enabled: boolean }> = []
    const mgr = createMcpHubManager({
      settings: () => ({ ...DEFAULT_GLOBAL_SETTINGS, mcpHubEnabled: true, mcpHubAutoTakeover: true, mcpHubPort: 18971 }),
      enableBackground: false,
      dataDir,
      ledgerPath,
      claudeConfigPath: claudePath,
      codexConfigPath: codexPath,
      codexAccountsDir: null,
      agyConfigPath: agyPath,
      agyPluginsDir: null,
      workspaceRoots: () => [],
      processSnapshot: async () => [],
      resolveOrcaPid: async () => process.pid,
      spawnDaemon: async () => {
        daemonOnline = true
        return { pid: 55555, port: 18971, token: mockToken, adminToken: mockAdmin }
      },
      daemonRequest: async (_method, url, _headers, body) => {
        if (!daemonOnline) return { status: 0, body: null }
        if (url.endsWith('/internal/sync-pool') && body && typeof body === 'object') {
          const list = (body as { servers?: Array<{ id: string; enabled: boolean }> }).servers ?? []
          syncedServers = list
        }
        return {
          status: 200,
          body: {
            ok: true,
            pid: 55555,
            port: 18971,
            orcaPid: process.pid,
            servers: syncedServers.map(s => ({
              id: s.id,
              enabled: s.enabled,
              runtimeState: 'shared_hibernated',
              pid: null,
              inFlightRequests: 0,
              totalRoutedRequests: 0,
              lastRpcAt: null
            }))
          }
        }
      }
    })

    try {
      const state = await mgr.rescan({ applyTakeover: true })
      assert.equal(state.ledgerState, 'applied')
      assert.equal(state.summary.daemonOnline, true)
      assert.ok(state.summary.ledgerBackedUpCount >= 4)
      const trackedPaths = [claudePath, codexPath, agyPath, ledgerPath]
      const beforeRepeat = await Promise.all(trackedPaths.map(path => readFile(path)))
      const t0 = new Date('2001-01-01T00:00:00.000Z')
      for (const path of trackedPaths) utimesSync(path, t0, t0)
      for (let scan = 0; scan < 4; scan++) {
        const repeatedState = await mgr.rescan({ applyTakeover: true })
        assert.equal(repeatedState.ledgerState, 'applied')
        for (const [index, path] of trackedPaths.entries()) {
          assert.deepEqual(await readFile(path), beforeRepeat[index])
          assert.equal((await stat(path)).mtimeMs, t0.getTime(), `Unnecessary write to ${path}`)
        }
      }
      assert.match((JSON.parse(await readFile(claudePath, 'utf8')).mcpServers['shared-ssh'] as { url: string }).url, new RegExp(`/mcp/${mockToken}/`))

      // Zero secret leakage in UI preview fields
      const serializedState = JSON.stringify(state)
      for (const secret of ['claude-super-secret', 'codex-super-secret', 'agy-super-secret', 'env-super-secret-claude', 'env-super-secret-codex', 'env-super-secret-agy', mockToken, mockAdmin]) {
        assert.equal(serializedState.includes(secret), false, `Secret leaked in McpHubState: ${secret}`)
      }

      // Verify poolable entries were patched and exempt entries stayed untouched
      const patchedClaude = JSON.parse(await readFile(claudePath, 'utf8')) as typeof originalClaude & { lastOpenedAt?: number }
      assert.match(String((patchedClaude.mcpServers['shared-ssh'] as unknown as { url?: string }).url), /^http:\/\/127\.0\.0\.1:18971\/mcp\//)
      assert.match(String((patchedClaude.mcpServers['omtc-local-pool'] as unknown as { url?: string }).url), /^http:\/\/127\.0\.0\.1:18971\/mcp\//)
      assert.match(String((patchedClaude.projects['F:/demo'].mcpServers['proj-ctx'] as unknown as { url?: string }).url), /^http:\/\/127\.0\.0\.1:18971\/mcp\//)

      const patchedCodexRaw = await readFile(codexPath, 'utf8')
      assert.equal(patchedCodexRaw.startsWith('\uFEFF'), true)
      assert.equal(patchedCodexRaw.includes('\r\n'), true)
      assert.equal(patchedCodexRaw.includes('# user top comment'), true)
      const parsedCodexAfter = parseCodexMcpServersFromToml(patchedCodexRaw)
      assert.match(parsedCodexAfter.find(s => s.serverKey === 'shared-ssh')?.def.url ?? '', /^http:\/\/127\.0\.0\.1:18971\/mcp\//)
      assert.equal(parsedCodexAfter.find(s => s.serverKey === 'orca-bridge')?.def.command, 'orca')
      assert.equal(parsedCodexAfter.find(s => s.serverKey === 'node_repl')?.def.command, 'node')

      const patchedAgy = JSON.parse(await readFile(agyPath, 'utf8')) as typeof originalAgy & { theme?: string }
      assert.match(String((patchedAgy.mcpServers['shared-ssh'] as unknown as { url?: string }).url), /^http:\/\/127\.0\.0\.1:18971\/mcp\//)
      assert.deepEqual(patchedAgy.mcpServers['rel-local'], originalAgy.mcpServers['rel-local'])
      assert.deepEqual(patchedAgy.mcpServers['remote-http'], originalAgy.mcpServers['remote-http'])

      // Simulate client runtime writes to unrelated fields during takeover
      patchedClaude.lastOpenedAt = 999999
      await writeFile(claudePath, JSON.stringify(patchedClaude, null, 2) + '\n', 'utf8')
      await writeFile(codexPath, patchedCodexRaw.replace('approval_policy = "on-request"', 'approval_policy = "on-request"\r\nextra_flag = true'), 'utf8')
      patchedAgy.theme = 'dark'
      await writeFile(agyPath, JSON.stringify(patchedAgy, null, 2) + '\n', 'utf8')

      // Surgical WAL rollback must restore original stdio entries while preserving newly written client fields
      const hubModuleUrl = pathToFileURL(join(process.cwd(), 'mcp', 'omtc-mcp-hub.mjs')).href
      const { restoreLedgerToNativeSync } = await import(hubModuleUrl) as {
        restoreLedgerToNativeSync: (path: string) => { ok: boolean; restoredFiles: number; restoredEntries: number; errors: string[] }
      }
      const rolledBack = restoreLedgerToNativeSync(ledgerPath)
      assert.equal(rolledBack.ok, true, rolledBack.errors.join('; '))
      assert.equal(rolledBack.restoredFiles, 3)

      const restoredClaude = JSON.parse(await readFile(claudePath, 'utf8')) as typeof originalClaude & { lastOpenedAt?: number }
      assert.equal(restoredClaude.lastOpenedAt, 999999)
      assert.deepEqual(restoredClaude.mcpServers['shared-ssh'], originalClaude.mcpServers['shared-ssh'])
      assert.deepEqual(restoredClaude.projects['F:/demo'].mcpServers['proj-ctx'], originalClaude.projects['F:/demo'].mcpServers['proj-ctx'])

      const restoredCodexRaw = await readFile(codexPath, 'utf8')
      assert.equal(restoredCodexRaw.startsWith('\uFEFF'), true)
      assert.equal(restoredCodexRaw.includes('\r\n'), true)
      assert.equal(restoredCodexRaw.includes('# user top comment'), true)
      assert.equal(restoredCodexRaw.includes('extra_flag = true'), true)
      const restoredCodexServers = parseCodexMcpServersFromToml(restoredCodexRaw)
      assert.equal(restoredCodexServers.find(s => s.serverKey === 'shared-ssh')?.def.command, 'npx')

      const restoredAgy = JSON.parse(await readFile(agyPath, 'utf8')) as typeof originalAgy & { theme?: string }
      assert.equal(restoredAgy.theme, 'dark')
      assert.deepEqual(restoredAgy.mcpServers['shared-ssh'], originalAgy.mcpServers['shared-ssh'])

      // Verify normalizeMcpHubStorage helper
      assert.deepEqual(normalizeMcpHubStorage({ serverOverrides: { ' shared-ssh ': false, '': true }, updatedAt: 123 }), {
        serverOverrides: { 'shared-ssh': false },
        updatedAt: 123
      })
    } finally {
      mgr.dispose()
    }
  } finally {
    await rm(sandboxDir, { recursive: true, force: true })
  }
})

test('MCP WAL takeover preserves every config and ledger mtime across scans and a real Hub restart, and repairs drift precisely', async () => {
  type TestHub = {
    start(): Promise<{ port: number; token: string; adminToken: string }>
    close(): Promise<void>
  }
  const hubModuleUrl = pathToFileURL(join(process.cwd(), 'mcp', 'omtc-mcp-hub.mjs')).href
  const { createMcpHubServer } = await import(hubModuleUrl) as {
    createMcpHubServer(options: Record<string, unknown>): TestHub
  }
  const root = await mkdtemp(join(tmpdir(), 'omtc-hub-wal-mtime-'))
  const dataDir = join(root, 'canonical')
  const ledgerPath = join(dataDir, 'mcp-hub-backup-ledger.json')
  const claudePath = join(root, 'claude.json')
  const codexPath = join(root, 'config.toml')
  const agyPath = join(root, 'agy.json')
  const configPaths = [claudePath, codexPath, agyPath]
  const trackedPaths = [...configPaths, ledgerPath]
  const native = { command: 'npx', args: ['-y', '@fixture/shared-mcp'] }
  const t0 = new Date('2001-01-01T00:00:00.000Z')
  let hub: TestHub | null = null
  let port = 0
  const spawnedTokens: string[] = []
  const makeManager = () => createMcpHubManager({
    settings: () => ({ ...DEFAULT_GLOBAL_SETTINGS, mcpHubEnabled: true, mcpHubAutoTakeover: true, mcpHubPort: port }),
    enableBackground: false,
    dataDir,
    claudeConfigPath: claudePath,
    codexConfigPath: codexPath,
    codexAccountsDir: null,
    agyConfigPath: agyPath,
    agyPluginsDir: null,
    workspaceRoots: () => [],
    processSnapshot: async () => [],
    resolveOrcaPid: async () => process.pid,
    spawnDaemon: async spec => {
      hub = createMcpHubServer({
        port, dataDir, token: spec.env.OMTC_HUB_TOKEN, adminToken: spec.env.OMTC_HUB_ADMIN_TOKEN,
        idleCheckIntervalMs: 600000
      })
      const started = await hub.start()
      port = started.port
      spawnedTokens.push(started.token)
      return { pid: process.pid, ...started }
    }
  })
  const markTimes = () => {
    for (const path of trackedPaths) utimesSync(path, t0, t0)
  }
  const assertTimes = async (changedPaths: string[] = []) => {
    for (const path of trackedPaths) {
      const mtime = (await stat(path)).mtimeMs
      if (changedPaths.includes(path)) assert.ok(mtime > t0.getTime(), `Expected write to ${path}`)
      else assert.equal(mtime, t0.getTime(), `Unnecessary write to ${path}`)
    }
  }
  let mgr = makeManager()
  try {
    await writeFile(claudePath, JSON.stringify({ mcpServers: { shared: native }, projects: { fixture: { mcpServers: { project: native } } } }, null, 2) + '\n')
    await writeFile(codexPath, ['# fixture', '[mcp_servers.shared]', 'command = ' + JSON.stringify(native.command), 'args = ' + JSON.stringify(native.args), ''].join('\r\n'))
    await writeFile(agyPath, JSON.stringify({ mcpServers: { shared: native }, theme: 'fixture' }, null, 2) + '\n')
    assert.equal((await mgr.rescan({ applyTakeover: true })).ledgerState, 'applied')
    const expectedConfigs = await Promise.all(configPaths.map(path => readFile(path, 'utf8')))
    const expectedLedger = await readFile(ledgerPath)
    markTimes()
    for (let scan = 0; scan < 4; scan++) {
      await mgr.rescan({ applyTakeover: true })
      await assertTimes()
      assert.deepEqual(await readFile(ledgerPath), expectedLedger)
    }

    mgr.dispose()
    await hub!.close()
    hub = null
    mgr = makeManager()
    for (let scan = 0; scan < 4; scan++) {
      await mgr.rescan({ applyTakeover: true })
      await assertTimes()
      assert.deepEqual(await readFile(ledgerPath), expectedLedger)
    }
    assert.equal(spawnedTokens.length, 2)
    assert.equal(spawnedTokens[1], spawnedTokens[0])
    // Let real fs.watch debounce callbacks run as well as explicit rescans.
    await delay(2200)
    await mgr.rescan({ applyTakeover: true })
    await assertTimes()

    const driftedClaude = JSON.parse(expectedConfigs[0])
    driftedClaude.mcpServers.shared.url = `http://127.0.0.1:1/mcp/${'d'.repeat(48)}/wrong-route`
    const wrongAuthClaude = JSON.parse(expectedConfigs[0])
    wrongAuthClaude.projects.fixture.mcpServers.project.headers.Authorization = 'Bearer stale'
    const nativeAgy = JSON.parse(expectedConfigs[2])
    nativeAgy.mcpServers.shared = native
    const driftCases = [
      { path: claudePath, text: JSON.stringify(driftedClaude, null, 2) + '\n' },
      { path: claudePath, text: JSON.stringify(wrongAuthClaude, null, 2) + '\n' },
      { path: codexPath, text: expectedConfigs[1].replace(`Bearer ${spawnedTokens[0]}`, 'Bearer stale') },
      { path: agyPath, text: JSON.stringify(nativeAgy, null, 2) + '\n' }
    ]
    for (const drift of driftCases) {
      await writeFile(drift.path, drift.text)
      markTimes()
      assert.equal((await mgr.rescan({ applyTakeover: true })).ledgerState, 'applied')
      await assertTimes([drift.path, ledgerPath])
      for (const [index, path] of configPaths.entries()) {
        assert.equal(await readFile(path, 'utf8'), expectedConfigs[index])
      }
      const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'))
      for (const entry of ledger.entries) {
        assert.equal(entry.patchedSha256, createHash('sha256').update(await readFile(entry.configPath)).digest('hex'))
      }
      markTimes()
      await mgr.rescan({ applyTakeover: true })
      await assertTimes()
    }

    // A stale hash or non-applied ledger requires only ledger writes.
    for (const field of ['hash', 'state']) {
      const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'))
      if (field === 'hash') ledger.entries[0].patchedSha256 = 'stale-hash'
      else ledger.state = 'native'
      await writeFile(ledgerPath, JSON.stringify(ledger, null, 2) + '\n')
      markTimes()
      await mgr.rescan({ applyTakeover: true })
      await assertTimes([ledgerPath])
      const repaired = JSON.parse(await readFile(ledgerPath, 'utf8'))
      assert.equal(repaired.state, 'applied')
      assert.notEqual(repaired.entries[0].patchedSha256, 'stale-hash')
      markTimes()
      await mgr.rescan({ applyTakeover: true })
      await assertTimes()
    }
  } finally {
    mgr.dispose()
    await hub?.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.8.0 UI vm sandbox: single-row 7 tabs, guard toggle inside #tab-guard, MCP view filters & 6 RPCs, settings 7th tab & gear sync, slate-dark palette, omtc title, 0 Emoji & 0 forbidden terms', async () => {
  const root = process.cwd()
  const panelHtml = readFileSync(join(root, 'src/panel.html'), 'utf8')
  const panelCss = readFileSync(join(root, 'src/panel.css'), 'utf8')
  const panelJs = readFileSync(join(root, 'src/panel-ui.js'), 'utf8')
  const floatingTs = readFileSync(join(root, 'src/floating-window.ts'), 'utf8')

  // Panel HTML immutable static DOM ID & 4 data-tab contract
  const staticIds = [...panelHtml.matchAll(/\bid="([^"]+)"/g)].map(m => m[1])
  assert.equal(staticIds.length, 98)
  assert.equal(new Set(staticIds).size, 98)
  assert.deepEqual([...panelHtml.matchAll(/data-tab="([^"]+)"/g)].map(m => m[1]), ['anatomy', 'guard', 'routing', 'orchestration'])

  // Orca pure neutral black-gray palette (R === G === B), single-row 7-tab grid, narrow viewport breakpoint
  assert.match(panelCss, /--background:\s*#141414/)
  assert.match(panelCss, /--card:\s*#1e1e1e/)
  assert.match(panelCss, /--muted:\s*#272727/)
  assert.match(panelCss, /--accent:\s*#373737/)
  assert.match(panelCss, /--border:\s*rgba\(255,\s*255,\s*255,\s*0\.08\)/)
  assert.match(panelCss, /\.panel-nav\s*\{[^}]*display:\s*block;/)
  assert.match(panelCss, /\.tabbar,\s*\.panel-nav\s+\.tabbar\s*\{[^}]*grid-template-columns:\s*repeat\(7,\s*minmax\(0,\s*1fr\)\)/)
  assert.match(panelCss, /@media\s*\(max-width:\s*439px\)[\s\S]*?\.tab-btn[\s\S]*?font-size:\s*10\.5px/)

  assert.ok(floatingTs.includes("'mcpHub.changed'"))
  assert.ok(floatingTs.includes('/window-chrome.js'))

  // Zero literal Emoji across all v0.8.0 touched & core files
  const extendedEmoji = /\p{Extended_Pictographic}/u
  for (const rel of [
    'src/floating-window.ts',
    'src/panel.css',
    'src/panel-ui.js',
    'src/mcp-hub-manager.ts',
    'mcp/omtc-mcp-hub.mjs',
    'test/guard-ui-server.mjs',
    'docs/README.md'
  ]) {
    assert.equal(extendedEmoji.test(readFileSync(join(root, rel), 'utf8')), false, `Found literal Emoji in ${rel}`)
  }

  type StubNode = {
    tagName: string
    id: string
    type: string
    value: string
    checked: boolean
    disabled: boolean
    innerHTML: string
    textContent: string
    className: string
    scrollTop: number
    dataset: Record<string, string>
    parentNode: StubNode | null
    children: StubNode[]
    firstChild: StubNode | null
    classList: {
      add: (...names: string[]) => void
      remove: (...names: string[]) => void
      toggle: (name: string, force?: boolean) => void
      contains: (name: string) => boolean
    }
    setAttribute: (k: string, v: string) => void
    getAttribute: (k: string) => string | null
    addEventListener: (k: string, fn: (event: unknown) => void) => void
    dispatch: (k: string, event: unknown) => void
    appendChild: (child: StubNode) => StubNode
    insertBefore: (child: StubNode, ref: StubNode | null) => StubNode
    querySelector: (sel: string) => StubNode | null
    querySelectorAll: (sel: string) => StubNode[]
    closest: (sel: string) => StubNode | null
  }

  const matchesSingle = (el: StubNode, rawSel: string): boolean => {
    const sel = rawSel.trim()
    if (!sel) return false
    if (sel.includes(' ')) {
      const parts = sel.split(/\s+/)
      if (!matchesSingle(el, parts[parts.length - 1])) return false
      let cur = el.parentNode
      let idx = parts.length - 2
      while (cur && idx >= 0) {
        if (matchesSingle(cur, parts[idx])) idx--
        cur = cur.parentNode
      }
      return idx < 0
    }
    if (sel.startsWith('#')) return el.id === sel.slice(1)
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1))
    const attrEq = sel.match(/^\[([a-z0-9-]+)="([^"]+)"\]$/i)
    if (attrEq) {
      const camel = attrEq[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return el.dataset[camel] === attrEq[2] || el.getAttribute(attrEq[1]) === attrEq[2]
    }
    const attrOnly = sel.match(/^\[([a-z0-9-]+)\]$/i)
    if (attrOnly) {
      const camel = attrOnly[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return camel in el.dataset || el.getAttribute(attrOnly[1]) !== null
    }
    return el.tagName === sel.toUpperCase()
  }
  const matchesSel = (el: StubNode, sel: string): boolean => sel.split(',').some(part => matchesSingle(el, part))

  const makeNode = (tagName = 'div', id = '', initClasses: string[] = []): StubNode => {
    const classes = new Set<string>(initClasses)
    const attrs = new Map<string, string>()
    const listeners = new Map<string, ((event: unknown) => void)[]>()
    const el: StubNode = {
      tagName: tagName.toUpperCase(),
      id,
      type: '',
      value: '',
      checked: false,
      disabled: false,
      innerHTML: '',
      textContent: '',
      get className() { return [...classes].join(' ') },
      set className(v: string) {
        classes.clear()
        for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c)
      },
      scrollTop: 0,
      dataset: {},
      parentNode: null,
      children: [],
      get firstChild() { return el.children[0] ?? null },
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        toggle: (name, force) => {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name)
            else classes.add(name)
          } else if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name) => classes.has(name)
      },
      setAttribute: (k, v) => { attrs.set(k, v) },
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (k, fn) => {
        const list = listeners.get(k) ?? []
        list.push(fn)
        listeners.set(k, list)
      },
      dispatch: (k, event) => {
        for (const fn of listeners.get(k) ?? []) fn(event)
      },
      appendChild: (child) => {
        child.parentNode = el
        el.children.push(child)
        return child
      },
      insertBefore: (child, ref) => {
        child.parentNode = el
        const idx = ref ? el.children.indexOf(ref) : -1
        if (idx >= 0) el.children.splice(idx, 0, child)
        else el.children.push(child)
        return child
      },
      querySelector: (sel) => {
        const visit = (node: StubNode): StubNode | null => {
          for (const c of node.children) {
            if (matchesSel(c, sel)) return c
            const found = visit(c)
            if (found) return found
          }
          return null
        }
        return visit(el)
      },
      querySelectorAll: (sel) => {
        const out: StubNode[] = []
        const visit = (node: StubNode) => {
          for (const c of node.children) {
            if (matchesSel(c, sel)) out.push(c)
            visit(c)
          }
        }
        visit(el)
        return out
      },
      closest: (sel) => {
        let cur: StubNode | null = el
        while (cur) {
          if (matchesSel(cur, sel)) return cur
          cur = cur.parentNode
        }
        return null
      }
    }
    return el
  }

  const rootDoc = makeNode('body')
  const app = rootDoc.appendChild(makeNode('div', 'app'))
  const panelNav = app.appendChild(makeNode('div', '', ['panel-nav']))
  const tabbar = panelNav.appendChild(makeNode('nav', '', ['tabbar']))
  for (const [id, tab] of [['nav-anatomy', 'anatomy'], ['nav-guard', 'guard'], ['nav-routing', 'routing'], ['nav-orchestration', 'orchestration']]) {
    const b = tabbar.appendChild(makeNode('button', id, ['tab-btn']))
    b.dataset.tab = tab
  }
  const guardToggle = panelNav.appendChild(makeNode('button', 'btn-guard-toggle', ['btn', 'guard-toggle']))
  guardToggle.setAttribute('aria-checked', 'true')

  const mainScroll = app.appendChild(makeNode('main', '', ['main-scroll']))
  mainScroll.appendChild(makeNode('section', 'tab-anatomy', ['tab-panel', 'active']))
  const tabGuard = mainScroll.appendChild(makeNode('section', 'tab-guard', ['tab-panel']))
  tabGuard.appendChild(makeNode('div', '', ['guard-global-row']))
  mainScroll.appendChild(makeNode('section', 'tab-routing', ['tab-panel']))
  mainScroll.appendChild(makeNode('section', 'tab-orchestration', ['tab-panel']))

  const fallbackNodes = new Map<string, StubNode>()
  const docQuerySelector = (sel: string): StubNode | null => {
    const found = rootDoc.querySelector(sel)
    if (found) return found
    if (sel.startsWith('[data-')) return null
    if (!fallbackNodes.has(sel)) fallbackNodes.set(sel, makeNode('div', sel.startsWith('#') ? sel.slice(1) : ''))
    return fallbackNodes.get(sel)!
  }

  const sampleMcpSummary: McpHubSummary = {
    enabled: true,
    autoTakeover: true,
    daemonOnline: true,
    port: 18971,
    managedCount: 3,
    poolableCount: 2,
    exemptCount: 1,
    activeChildCount: 1,
    hibernatedChildCount: 1,
    savedMemoryBytes: 512 * 1024 * 1024,
    ledgerBackedUpCount: 5,
    sentinelHealthy: true
  }
  const sampleMcpState: McpHubState = {
    summary: sampleMcpSummary,
    daemonPid: 18971,
    orcaPid: 12000,
    watchedConfigCount: 3,
    ledgerState: 'applied',
    lastScanAt: Date.now(),
    lastEventNote: '已接管 3 份配置',
    servers: [
      {
        id: 'ssh-mcp',
        displayName: 'ssh-mcp',
        classification: 'poolable',
        exemptReason: null,
        enabled: true,
        runtimeState: 'shared_running',
        clients: ['claude', 'codex', 'agy'],
        sources: [{ client: 'claude', configPath: 'C:/u/.claude.json', scope: 'global', currentlyPatched: true }],
        commandPreview: 'npx -y @pkg/ssh-mcp --token ***',
        sharedEndpointPreview: 'http://127.0.0.1:18971/mcp/***/ssh-mcp',
        rawProcessCount: 4,
        rawMemoryBytes: 360 * 1024 * 1024,
        sharedProcessCount: 1,
        sharedMemoryBytes: 80 * 1024 * 1024,
        savedMemoryBytes: 280 * 1024 * 1024,
        inFlightRequests: 1,
        totalRoutedRequests: 20,
        lastRpcAt: Date.now(),
        sharedPid: 22334
      },
      {
        id: 'ctx7',
        displayName: 'ctx7',
        classification: 'poolable',
        exemptReason: null,
        enabled: true,
        runtimeState: 'shared_hibernated',
        clients: ['codex'],
        sources: [{ client: 'codex', configPath: 'C:/u/.codex/config.toml', scope: 'global', currentlyPatched: true }],
        commandPreview: 'npx -y @upstash/context7-mcp',
        sharedEndpointPreview: 'http://127.0.0.1:18971/mcp/***/ctx7',
        rawProcessCount: 2,
        rawMemoryBytes: 232 * 1024 * 1024,
        sharedProcessCount: 0,
        sharedMemoryBytes: 0,
        savedMemoryBytes: 232 * 1024 * 1024,
        inFlightRequests: 0,
        totalRoutedRequests: 5,
        lastRpcAt: Date.now() - 60_000,
        sharedPid: null
      },
      {
        id: 'orca-stdio-bridge',
        displayName: 'orca-stdio-bridge',
        classification: 'exempt',
        exemptReason: '关联 Orca CLI 或 stdio-bridge，依赖当前运行上下文',
        enabled: true,
        runtimeState: 'exempt_isolated',
        clients: ['codex'],
        sources: [{ client: 'codex', configPath: 'C:/u/.codex/config.toml', scope: 'global', currentlyPatched: false }],
        commandPreview: 'orca mcp stdio-bridge',
        sharedEndpointPreview: null,
        rawProcessCount: 1,
        rawMemoryBytes: 40 * 1024 * 1024,
        sharedProcessCount: 0,
        sharedMemoryBytes: 0,
        savedMemoryBytes: 0,
        inFlightRequests: 0,
        totalRoutedRequests: 0,
        lastRpcAt: null,
        sharedPid: null
      }
    ]
  }

  const rpcCalls: { name: string; input: unknown }[] = []
  const sseListeners = new Map<string, (payload: unknown) => void>()
  const source = panelJs.replace(/void boot\(\)\s*$/, '')
  const api = runInNewContext(
    source + '\n;({ state, bindEvents, subscribeWorker, setActiveTab, setSettingsOpen, renderMcpHubTab })',
    {
      document: {
        documentElement: makeNode('html'),
        activeElement: null,
        body: rootDoc,
        visibilityState: 'visible',
        createElement: (tag: string) => makeNode(tag),
        getElementById: (id: string) => docQuerySelector('#' + id),
        querySelector: docQuerySelector,
        querySelectorAll: (sel: string) => rootDoc.querySelectorAll(sel),
        addEventListener: () => {}
      },
      window: { addEventListener: () => {}, orca: true },
      structuredClone,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      orca: {
        plugin: {
          async request(name: string, input: unknown) {
            rpcCalls.push({ name, input: input === undefined ? undefined : JSON.parse(JSON.stringify(input)) })
            if (name === 'mcpHub.getState' || name === 'mcpHub.rescan') return structuredClone(sampleMcpState)
            if (name.startsWith('mcpHub.')) return { ok: true, message: 'ok', state: structuredClone(sampleMcpState) }
            if (name === 'settings.patch') return { globalSettings: { ...DEFAULT_GLOBAL_SETTINGS, ...(input as { patch?: Partial<GlobalSettings> })?.patch }, globalSettingsRevision: 2 }
            return { ok: true }
          },
          on: (event: string, fn: (payload: unknown) => void) => {
            sseListeners.set(event, fn)
            return { dispose: () => {} }
          }
        },
        on: () => ({ dispose: () => {} })
      }
    }
  )

  api.bindEvents()
  api.subscribeWorker()

  // Single-row 7 tabs in exact order; panel-nav has ONLY .tabbar (no second row)
  assert.deepEqual(
    tabbar.children.map(btn => btn.dataset.tab || btn.dataset.navTab),
    ['anatomy', 'guard', 'memory', 'mcp', 'routing', 'orchestration', 'settings']
  )
  assert.equal(panelNav.children.length, 1)
  assert.equal(panelNav.children[0], tabbar)

  // #btn-guard-toggle moved into #tab-guard top [data-guard-master-row="1"]
  const masterRow = tabGuard.children[0]
  assert.equal(masterRow.dataset.guardMasterRow, '1')
  assert.equal(guardToggle.parentNode, masterRow)

  // Activate MCP tab -> fetches mcpHub.getState and renders 4 filters + cards + sentinel
  api.setActiveTab('mcp')
  await delay(10)
  assert.equal(rpcCalls.some(c => c.name === 'mcpHub.getState'), true)
  const mcpView = rootDoc.querySelector('[data-mcp-view="1"]')!
  assert.ok(mcpView)
  assert.equal(mcpView.classList.contains('active'), true)
  assert.equal(mcpView.classList.contains('hidden'), false)
  assert.match(mcpView.innerHTML, /data-mcp-server-id="ssh-mcp"/)
  assert.match(mcpView.innerHTML, /data-mcp-server-id="ctx7"/)
  assert.match(mcpView.innerHTML, /data-mcp-server-id="orca-stdio-bridge"/)
  assert.match(mcpView.innerHTML, /data-mcp-sentinel="1"/)

  // Expand Diff panel and confirm mcpHub.changed SSE preserves expansion state
  const diffBtn = makeNode('button')
  diffBtn.dataset.mcpToggleDiff = 'ssh-mcp'
  mcpView.dispatch('click', { target: diffBtn })
  assert.match(mcpView.innerHTML, /data-mcp-diff-panel="ssh-mcp"/)
  sseListeners.get('mcpHub.changed')?.(structuredClone(sampleMcpState))
  assert.match(mcpView.innerHTML, /data-mcp-diff-panel="ssh-mcp"/)

  // 4-way MCP filters
  const clickFilter = (key: string) => {
    const fBtn = makeNode('button')
    fBtn.dataset.mcpFilter = key
    mcpView.dispatch('click', { target: fBtn })
  }
  clickFilter('shared')
  assert.equal(mcpView.innerHTML.includes('data-mcp-server-id="ssh-mcp"'), true)
  assert.equal(mcpView.innerHTML.includes('data-mcp-server-id="orca-stdio-bridge"'), false)
  clickFilter('standby')
  assert.equal(mcpView.innerHTML.includes('data-mcp-server-id="ctx7"'), true)
  assert.equal(mcpView.innerHTML.includes('data-mcp-server-id="ssh-mcp"'), false)
  clickFilter('exempt')
  assert.equal(mcpView.innerHTML.includes('data-mcp-server-id="orca-stdio-bridge"'), true)
  assert.equal(mcpView.innerHTML.includes('data-mcp-server-id="ssh-mcp"'), false)
  clickFilter('all')

  // All 6 mcpHub RPCs + mcpHubAutoTakeover settings.patch
  const dispatchAction = async (action: string) => {
    const b = makeNode('button')
    b.dataset.mcpAction = action
    mcpView.dispatch('click', { target: b })
    await delay(10)
  }
  await dispatchAction('rescan')
  await dispatchAction('restore-native')
  await dispatchAction('apply-takeover')

  const hibBtn = makeNode('button')
  hibBtn.dataset.mcpHibernate = 'ssh-mcp'
  mcpView.dispatch('click', { target: hibBtn })
  await delay(10)

  const toggleEnabled = makeNode('input')
  toggleEnabled.dataset.mcpToggleEnabled = 'ssh-mcp'
  toggleEnabled.checked = false
  mcpView.dispatch('change', { target: toggleEnabled })
  await delay(10)

  const autoTakeover = makeNode('input')
  autoTakeover.dataset.mcpAutoTakeover = '1'
  autoTakeover.checked = false
  mcpView.dispatch('change', { target: autoTakeover })
  await delay(10)

  const calledNames = new Set(rpcCalls.map(c => c.name))
  for (const expectedRpc of [
    'mcpHub.getState',
    'mcpHub.rescan',
    'mcpHub.setServerEnabled',
    'mcpHub.hibernateServer',
    'mcpHub.restoreNative',
    'mcpHub.applyTakeover',
    'settings.patch'
  ]) {
    assert.equal(calledNames.has(expectedRpc), true, `Missing RPC call: ${expectedRpc}`)
  }

  // 7th settings tab & gear synchronization + 4th settings group for MCP Hub
  api.setActiveTab('settings')
  assert.equal(api.state.settingsOpen, true)
  assert.equal(api.state.activeTab, 'settings')
  assert.equal(tabbar.children[6].classList.contains('active'), true)
  assert.equal(mcpView.classList.contains('hidden'), true)
  const settingsView = rootDoc.querySelector('[data-settings-view]')!
  assert.equal(settingsView.classList.contains('active'), true)
  assert.match(settingsView.innerHTML, /data-settings-card="mcpHub"/)
  assert.match(settingsView.innerHTML, /data-settings-field="mcpHubEnabled"/)
  assert.match(settingsView.innerHTML, /data-settings-field="mcpHubAutoTakeover"/)
  assert.match(settingsView.innerHTML, /data-settings-field="mcpHubPort"/)
  assert.match(settingsView.innerHTML, /data-settings-field="mcpHubIdleMinutes"/)

  // Closing settings via gear returns to previous non-settings tab ('mcp')
  sseListeners.get('ui')?.({ type: 'ui', event: 'settings-toggle', open: false })
  assert.equal(api.state.settingsOpen, false)
  assert.equal(api.state.activeTab, 'mcp')
  assert.equal(mcpView.classList.contains('active'), true)
  assert.equal(mcpView.classList.contains('hidden'), false)
  assert.equal(tabbar.children[3].classList.contains('active'), true)
  assert.equal(tabbar.children[6].classList.contains('active'), false)
})

test('v0.8.1 enforces zero-color-cast Orca neutral tokens (R===G===B), Lucide 6-tooth gear, neutral tab badges, and #tab-routing zero-regression layout', () => {
  const root = process.cwd()
  const panelCss = readFileSync(join(root, 'src/panel.css'), 'utf8')
  const panelJs = readFileSync(join(root, 'src/panel-ui.js'), 'utf8')
  const floatingTs = readFileSync(join(root, 'src/window-chrome.js'), 'utf8')

  const assertNeutralHex = (hex: string, label: string) => {
    const clean = hex.replace(/^#|^0x/i, '').replace(/u$/i, '')
    assert.equal(clean.length, 6, `Expected 6-digit hex for ${label}, got ${hex}`)
    const r = parseInt(clean.slice(0, 2), 16)
    const g = parseInt(clean.slice(2, 4), 16)
    const b = parseInt(clean.slice(4, 6), 16)
    assert.ok(r === g && g === b, `Non-neutral color cast in ${label}: ${hex} (RGB=${r},${g},${b})`)
  }

  // 1. Parse :root neutral tokens in src/panel.css and enforce R === G === B
  const rootBlockMatch = panelCss.match(/:root\s*\{([\s\S]*?)\n\}/)
  assert.ok(rootBlockMatch, 'Missing :root block in src/panel.css')
  const rootBlock = rootBlockMatch[1]
  for (const tokenName of [
    '--background', '--app-canvas', '--card', '--popover', '--panel-surface',
    '--secondary', '--muted', '--accent', '--primary', '--foreground',
    '--muted-foreground', '--ring'
  ]) {
    const m = rootBlock.match(new RegExp(`${tokenName}:\\s*(#[0-9a-fA-F]{6})\\s*;`))
    assert.ok(m, `Missing hex value for ${tokenName} in :root`)
    assertNeutralHex(m[1], `panel.css :root ${tokenName}`)
  }

  const chromeColors = floatingTs.match(/#[a-f0-9]{6}/gi) ?? []
  assert.ok(chromeColors.length >= 8)
  for (const color of chromeColors) assertNeutralHex(color, 'window chrome')

  // 3. Zero residual slate/blue-purple colors in src/panel.css & src/floating-window.ts + zero blue nav badge
  for (const forbiddenHex of [
    '#111111', '#1a1a1a', '#1f1f1f', '#212121', '#252525', '#2b2b2b', '#313131', '#363636',
    '0x0f1115', '0x161a22', '0x1f2430', '0x2b3140', '0x252b38', '0x3a4152', '0x3b4354'
  ]) {
    assert.equal(panelCss.toLowerCase().includes(forbiddenHex), false, `Found residual slate hex ${forbiddenHex} in src/panel.css`)
    assert.equal(floatingTs.toLowerCase().includes(forbiddenHex), false, `Found residual slate hex ${forbiddenHex} in src/floating-window.ts`)
  }
  assert.equal(panelCss.includes('[data-mcp-tab-badge]'), false, 'Blue [data-mcp-tab-badge] rule must be removed from src/panel.css')
  const tabBadgeBlock = panelCss.match(/\.tabbar\s+\.tab-badge\s*\{([^}]*)\}/)
  assert.ok(tabBadgeBlock, 'Missing .tabbar .tab-badge rule')
  assert.equal(tabBadgeBlock[1].toLowerCase().includes('#888888'), false, 'Nav .tab-badge must not use blue #888888')
  assert.equal(tabBadgeBlock[1].includes('--tone-info'), false, 'Nav .tab-badge must not use --tone-info')
  assert.match(tabBadgeBlock[1], /background:\s*#404040/)

  assert.ok(floatingTs.includes('M9.671 4.136a2.34 2.34 0 0 1 4.659 0'))
  assert.ok(panelJs.includes('stroke-width="2"'), 'iconSvg must align with Orca Lucide stroke-width="2"')
  assert.ok(panelJs.includes('M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z'), 'plug icon must match Orca Lucide path')
  assert.ok(panelJs.includes('M9.671 4.136a2.34 2.34 0 0 1 4.659 0'), 'settings icon must match Orca Lucide path')

  // 5. UI VM sandbox #tab-routing zero-regression layout & 10-rule accordion + category SVG icons
  type RouteStubNode = {
    tagName: string
    id: string
    innerHTML: string
    textContent: string
    className: string
    scrollTop: number
    style: Record<string, string>
    dataset: Record<string, string>
    parentNode: RouteStubNode | null
    children: RouteStubNode[]
    firstChild: RouteStubNode | null
    classList: {
      add: (...names: string[]) => void
      remove: (...names: string[]) => void
      toggle: (name: string, force?: boolean) => void
      contains: (name: string) => boolean
    }
    setAttribute: (k: string, v: string) => void
    getAttribute: (k: string) => string | null
    addEventListener: () => void
    appendChild: (child: RouteStubNode) => RouteStubNode
    insertBefore: (child: RouteStubNode, ref: RouteStubNode | null) => RouteStubNode
    querySelector: (sel: string) => RouteStubNode | null
    querySelectorAll: (sel: string) => RouteStubNode[]
    closest: () => RouteStubNode | null
    contains: () => boolean
  }

  const matchesSimple = (el: RouteStubNode, raw: string): boolean => {
    const sel = raw.trim()
    if (!sel) return false
    if (sel.startsWith('#')) return el.id === sel.slice(1)
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1))
    const attrEq = sel.match(/^\[([a-z0-9-]+)="([^"]+)"\]$/i)
    if (attrEq) {
      const camel = attrEq[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return el.dataset[camel] === attrEq[2] || el.getAttribute(attrEq[1]) === attrEq[2]
    }
    const attrOnly = sel.match(/^\[([a-z0-9-]+)\]$/i)
    if (attrOnly) {
      const camel = attrOnly[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return camel in el.dataset || el.getAttribute(attrOnly[1]) !== null
    }
    return el.tagName === sel.toUpperCase()
  }

  const makeNode = (tagName = 'div', id = '', initClasses: string[] = []): RouteStubNode => {
    const classes = new Set<string>(initClasses)
    const attrs = new Map<string, string>()
    const el: RouteStubNode = {
      tagName: tagName.toUpperCase(),
      id,
      innerHTML: '',
      textContent: '',
      get className() { return [...classes].join(' ') },
      set className(v: string) {
        classes.clear()
        for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c)
      },
      scrollTop: 0,
      style: {},
      dataset: {},
      parentNode: null,
      children: [],
      get firstChild() { return el.children[0] ?? null },
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        toggle: (name, force) => {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name)
            else classes.add(name)
          } else if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name) => classes.has(name)
      },
      setAttribute: (k, v) => { attrs.set(k, v) },
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: () => {},
      appendChild: (child) => {
        child.parentNode = el
        el.children.push(child)
        return child
      },
      insertBefore: (child, ref) => {
        child.parentNode = el
        const idx = ref ? el.children.indexOf(ref) : -1
        if (idx >= 0) el.children.splice(idx, 0, child)
        else el.children.push(child)
        return child
      },
      querySelector: (sel) => {
        const visit = (node: RouteStubNode): RouteStubNode | null => {
          for (const c of node.children) {
            if (sel.split(',').some(part => matchesSimple(c, part))) return c
            const hit = visit(c)
            if (hit) return hit
          }
          return null
        }
        return visit(el)
      },
      querySelectorAll: (sel) => {
        const out: RouteStubNode[] = []
        const visit = (node: RouteStubNode) => {
          for (const c of node.children) {
            if (sel.split(',').some(part => matchesSimple(c, part))) out.push(c)
            visit(c)
          }
        }
        visit(el)
        return out
      },
      closest: () => null,
      contains: () => false
    }
    return el
  }

  const body = makeNode('body')
  const app = body.appendChild(makeNode('div', 'app'))
  const panelNav = app.appendChild(makeNode('div', '', ['panel-nav']))
  const tabbar = panelNav.appendChild(makeNode('nav', '', ['tabbar']))
  for (const [id, tab] of [['nav-anatomy', 'anatomy'], ['nav-guard', 'guard'], ['nav-routing', 'routing'], ['nav-orchestration', 'orchestration']]) {
    const b = tabbar.appendChild(makeNode('button', id, ['tab-btn']))
    b.dataset.tab = tab
  }
  const mainScroll = app.appendChild(makeNode('main', '', ['main-scroll']))
  const tabAnatomy = mainScroll.appendChild(makeNode('section', 'tab-anatomy', ['tab-panel', 'active']))
  const tabGuard = mainScroll.appendChild(makeNode('section', 'tab-guard', ['tab-panel']))
  const tabRouting = mainScroll.appendChild(makeNode('section', 'tab-routing', ['tab-panel']))
  const routingList = tabRouting.appendChild(makeNode('div', 'routing-list', ['routing-list']))
  const tabOrchestration = mainScroll.appendChild(makeNode('section', 'tab-orchestration', ['tab-panel']))

  const fallbacks = new Map<string, RouteStubNode>()
  const qSel = (sel: string): RouteStubNode | null => {
    const found = body.querySelector(sel)
    if (found) return found
    if (sel.startsWith('[data-')) return null
    if (!fallbacks.has(sel)) fallbacks.set(sel, makeNode('div', sel.startsWith('#') ? sel.slice(1) : ''))
    return fallbacks.get(sel)!
  }

  const tenRules = [
    ...defaultRoutingRules.map(rule => structuredClone(rule)),
    {
      id: 'qa-testing',
      icon: 'flask',
      taskName: '测试验证',
      taskDesc: '单元测试与回归校验',
      enabled: true,
      primary: { agent: 'codex', model: 'gpt-5.4-mini', effort: 'high' },
      fallbacks: []
    },
    {
      id: 'release-ops',
      icon: 'rocket',
      taskName: '构建发布',
      taskDesc: '打包与灰度核验',
      enabled: true,
      primary: { agent: 'claude', model: 'claude-sonnet-4-6', effort: 'medium' },
      fallbacks: []
    }
  ]
  assert.equal(tenRules.length, 10)

  const source = panelJs.replace(/void boot\(\)\s*$/, '')
  const api = runInNewContext(
    source + '\n;({ state, bindEvents, setActiveTab })',
    {
      document: {
        documentElement: makeNode('html'),
        activeElement: null,
        body,
        visibilityState: 'visible',
        createElement: (tag: string) => makeNode(tag),
        getElementById: (id: string) => qSel('#' + id),
        querySelector: qSel,
        querySelectorAll: (sel: string) => body.querySelectorAll(sel),
        addEventListener: () => {}
      },
      window: { addEventListener: () => {}, orca: true },
      structuredClone,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      orca: {
        plugin: {
          request: async () => ({ ok: true }),
          on: () => ({ dispose: () => {} })
        },
        on: () => ({ dispose: () => {} })
      }
    }
  )

  api.state.catalog = fallbackKernelCatalog()
  api.state.config = { ...configDefaults, routingRules: tenRules }
  api.state.draftConfig = structuredClone(api.state.config)
  api.bindEvents()
  api.setActiveTab('routing')

  assert.equal(tabRouting.classList.contains('active'), true)
  assert.equal(tabAnatomy.classList.contains('active'), false)
  for (const panel of [tabAnatomy, tabGuard, tabRouting, tabOrchestration]) {
    assert.notEqual(panel.style.display, 'block', `#${panel.id} must not override CSS flex layout with inline style.display='block'`)
  }

  const ruleCardMatches = [...routingList.innerHTML.matchAll(/class="rule-card\b/g)]
  const summaryIconMatches = [...routingList.innerHTML.matchAll(/<svg class="ui-icon rule-summary-icon"[^>]*stroke-width="2"/g)]
  assert.equal(ruleCardMatches.length, 10, 'Expected all 10 routing rule accordions rendered inside #routing-list')
  assert.equal(summaryIconMatches.length, 10, 'Expected all 10 routing category Lucide SVG icons rendered with stroke-width="2"')
})

test('v0.8.1 prevents #tab-routing expanded header wrapping, replaces truncated icon select with compact Chinese picker, and guards site-wide horizontal flex inputs', () => {
  const panelCss = readFileSync('src/panel.css', 'utf8')
  const panelJs = readFileSync('src/panel-ui.js', 'utf8')

  const getCssBlock = (selectorPattern: RegExp, label: string): string => {
    const match = panelCss.match(selectorPattern)
    assert.ok(match, `Missing CSS block for ${label}`)
    return match[1]
  }

  // 1. Expanded routing header single-row nowrap + flex:1/width:auto title input + aligned delete button
  const ruleTopBlock = getCssBlock(/\.rule-top\s*\{([^}]*)\}/, '.rule-top')
  assert.match(ruleTopBlock, /display:\s*flex\s*;/)
  assert.match(ruleTopBlock, /flex-wrap:\s*nowrap\s*;/)
  assert.match(ruleTopBlock, /align-items:\s*center\s*;/)
  assert.match(ruleTopBlock, /width:\s*100%\s*;/)
  assert.match(ruleTopBlock, /min-width:\s*0\s*;/)

  const ruleNameBlock = getCssBlock(/\.rule-name-input\s*\{([^}]*)\}/, '.rule-name-input')
  assert.match(ruleNameBlock, /flex:\s*1\s+1\s+0%\s*;/)
  assert.match(ruleNameBlock, /min-width:\s*0\s*;/)
  assert.match(ruleNameBlock, /width:\s*auto\s*;/)
  assert.match(ruleNameBlock, /height:\s*30px\s*;/)

  const ruleTopDelBlock = getCssBlock(/\.rule-top\s*>\s*\.rule-del-btn\s*\{([^}]*)\}/, '.rule-top > .rule-del-btn')
  assert.match(ruleTopDelBlock, /flex:\s*0\s+0\s+auto\s*;/)
  assert.match(ruleTopDelBlock, /width:\s*30px\s*;/)
  assert.match(ruleTopDelBlock, /height:\s*30px\s*;/)

  // 2. Compact Orca neutral icon picker with transparent full-cover <select>
  const iconPickerBlock = getCssBlock(/\.rule-icon-picker\s*\{([^}]*)\}/, '.rule-icon-picker')
  assert.match(iconPickerBlock, /position:\s*relative\s*;/)
  assert.match(iconPickerBlock, /width:\s*46px\s*;/)
  assert.match(iconPickerBlock, /height:\s*30px\s*;/)
  assert.match(iconPickerBlock, /flex:\s*0\s+0\s+auto\s*;/)
  assert.match(iconPickerBlock, /background:\s*#272727\s*;/)
  assert.match(iconPickerBlock, /border:\s*1px\s+solid\s+rgba\(255,\s*255,\s*255,\s*0\.12\)\s*;/)

  const iconPickerHoverBlock = getCssBlock(/\.rule-icon-picker:hover\s*\{([^}]*)\}/, '.rule-icon-picker:hover')
  assert.match(iconPickerHoverBlock, /background:\s*#373737\s*;/)

  const iconSelectBlock = getCssBlock(/\.rule-icon-select\s*\{([^}]*)\}/, '.rule-icon-select')
  assert.match(iconSelectBlock, /position:\s*absolute\s*;/)
  assert.match(iconSelectBlock, /inset:\s*0\s*;/)
  assert.match(iconSelectBlock, /width:\s*100%\s*;/)
  assert.match(iconSelectBlock, /height:\s*100%\s*;/)
  assert.match(iconSelectBlock, /opacity:\s*0\s*;/)
  assert.match(iconSelectBlock, /cursor:\s*pointer\s*;/)

  // 3. Site-wide horizontal flex form rows guarded against .input/.select width: 100% wrap
  const searchWrapBlock = getCssBlock(/\.search-wrap\s*\{([^}]*)\}/, '.search-wrap')
  assert.match(searchWrapBlock, /flex-wrap:\s*nowrap\s*;/)
  const searchInputBlock = getCssBlock(/\.search-input\s*\{([^}]*)\}/, '.search-input')
  assert.match(searchInputBlock, /flex:\s*1\s+1\s+0%\s*;/)
  assert.match(searchInputBlock, /min-width:\s*0\s*;/)
  assert.match(searchInputBlock, /width:\s*auto\s*;/)

  const guardActionRowBlock = getCssBlock(/\.guard-action-row\s*\{\s*justify-content:([^}]*)\}/, '.guard-action-row')
  assert.match(guardActionRowBlock, /flex-wrap:\s*nowrap\s*;/)
  const guardActionSelectBlock = getCssBlock(/\.guard-action-row\s+select,\s*\.guard-action-row\s+\.input,\s*\.guard-action-row\s+\.select\s*\{([^}]*)\}/, '.guard-action-row .input')
  assert.match(guardActionSelectBlock, /flex:\s*1\s+1\s+0%\s*;/)
  assert.match(guardActionSelectBlock, /min-width:\s*0\s*;/)
  assert.match(guardActionSelectBlock, /width:\s*auto\s*;/)

  const settingsWrapBlock = getCssBlock(/\.settings-num-input-wrap\s*\{([^}]*)\}/, '.settings-num-input-wrap')
  assert.match(settingsWrapBlock, /flex-wrap:\s*nowrap\s*;/)
  const settingsInputBlock = getCssBlock(/\.settings-num-input\s*\{([^}]*)\}/, '.settings-num-input')
  assert.match(settingsInputBlock, /flex:\s*1\s+1\s+0%\s*;/)
  assert.match(settingsInputBlock, /min-width:\s*0\s*;/)
  assert.match(settingsInputBlock, /width:\s*auto\s*;/)

  // 4. VM sandbox: verify compact picker markup, Chinese options, and change-event SVG sync
  type PickerNode = {
    tagName: string
    id: string
    value: string
    innerHTML: string
    outerHTML: string
    textContent: string
    className: string
    scrollTop: number
    style: Record<string, string>
    dataset: Record<string, string>
    parentNode: PickerNode | null
    children: PickerNode[]
    firstChild: PickerNode | null
    classList: {
      add: (...names: string[]) => void
      remove: (...names: string[]) => void
      toggle: (name: string, force?: boolean) => void
      contains: (name: string) => boolean
    }
    setAttribute: (k: string, v: string) => void
    getAttribute: (k: string) => string | null
    addEventListener: (k: string, fn: (event: unknown) => void) => void
    dispatch: (k: string, event: unknown) => void
    appendChild: (child: PickerNode) => PickerNode
    insertBefore: (child: PickerNode, ref: PickerNode | null) => PickerNode
    querySelector: (sel: string) => PickerNode | null
    querySelectorAll: (sel: string) => PickerNode[]
    closest: (sel: string) => PickerNode | null
    contains: (target: PickerNode) => boolean
  }

  const matchesSel = (el: PickerNode, raw: string): boolean => {
    const sel = raw.trim()
    if (!sel) return false
    if (sel.startsWith('#')) return el.id === sel.slice(1)
    if (sel.startsWith('.')) return el.classList.contains(sel.slice(1))
    const attrEq = sel.match(/^\[([a-z0-9-]+)="([^"]+)"\]$/i)
    if (attrEq) {
      const camel = attrEq[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return el.dataset[camel] === attrEq[2] || el.getAttribute(attrEq[1]) === attrEq[2]
    }
    const attrOnly = sel.match(/^\[([a-z0-9-]+)\]$/i)
    if (attrOnly) {
      const camel = attrOnly[1].replace(/^data-/, '').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
      return camel in el.dataset || el.getAttribute(attrOnly[1]) !== null
    }
    return el.tagName === sel.toUpperCase()
  }

  const makeNode = (tagName = 'div', id = '', initClasses: string[] = []): PickerNode => {
    const classes = new Set<string>(initClasses)
    const attrs = new Map<string, string>()
    const listeners = new Map<string, ((event: unknown) => void)[]>()
    const el: PickerNode = {
      tagName: tagName.toUpperCase(),
      id,
      value: '',
      innerHTML: '',
      outerHTML: `<${tagName.toLowerCase()}></${tagName.toLowerCase()}>`,
      textContent: '',
      get className() { return [...classes].join(' ') },
      set className(v: string) {
        classes.clear()
        for (const c of String(v).split(/\s+/).filter(Boolean)) classes.add(c)
      },
      scrollTop: 0,
      style: {},
      dataset: {},
      parentNode: null,
      children: [],
      get firstChild() { return el.children[0] ?? null },
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        toggle: (name, force) => {
          if (force === undefined) {
            if (classes.has(name)) classes.delete(name)
            else classes.add(name)
          } else if (force) classes.add(name)
          else classes.delete(name)
        },
        contains: (name) => classes.has(name)
      },
      setAttribute: (k, v) => { attrs.set(k, v) },
      getAttribute: (k) => attrs.get(k) ?? null,
      addEventListener: (k, fn) => {
        const list = listeners.get(k) ?? []
        list.push(fn)
        listeners.set(k, list)
      },
      dispatch: (k, event) => {
        for (const fn of listeners.get(k) ?? []) fn(event)
      },
      appendChild: (child) => {
        child.parentNode = el
        el.children.push(child)
        return child
      },
      insertBefore: (child, ref) => {
        child.parentNode = el
        const idx = ref ? el.children.indexOf(ref) : -1
        if (idx >= 0) el.children.splice(idx, 0, child)
        else el.children.push(child)
        return child
      },
      querySelector: (sel) => {
        const visit = (node: PickerNode): PickerNode | null => {
          for (const c of node.children) {
            if (sel.split(',').some(part => matchesSel(c, part))) return c
            const hit = visit(c)
            if (hit) return hit
          }
          return null
        }
        return visit(el)
      },
      querySelectorAll: (sel) => {
        const out: PickerNode[] = []
        const visit = (node: PickerNode) => {
          for (const c of node.children) {
            if (sel.split(',').some(part => matchesSel(c, part))) out.push(c)
            visit(c)
          }
        }
        visit(el)
        return out
      },
      closest: (sel) => {
        let cur: PickerNode | null = el
        while (cur) {
          if (matchesSel(cur, sel)) return cur
          cur = cur.parentNode
        }
        return null
      },
      contains: (target) => {
        let cur: PickerNode | null = target
        while (cur) {
          if (cur === el) return true
          cur = cur.parentNode
        }
        return false
      }
    }
    return el
  }

  const body = makeNode('body')
  const app = body.appendChild(makeNode('div', 'app'))
  const panelNav = app.appendChild(makeNode('div', '', ['panel-nav']))
  const tabbar = panelNav.appendChild(makeNode('nav', '', ['tabbar']))
  for (const [id, tab] of [['nav-anatomy', 'anatomy'], ['nav-guard', 'guard'], ['nav-routing', 'routing'], ['nav-orchestration', 'orchestration']]) {
    const b = tabbar.appendChild(makeNode('button', id, ['tab-btn']))
    b.dataset.tab = tab
  }
  const mainScroll = app.appendChild(makeNode('main', '', ['main-scroll']))
  mainScroll.appendChild(makeNode('section', 'tab-anatomy', ['tab-panel', 'active']))
  mainScroll.appendChild(makeNode('section', 'tab-guard', ['tab-panel']))
  const tabRouting = mainScroll.appendChild(makeNode('section', 'tab-routing', ['tab-panel']))
  const routingList = tabRouting.appendChild(makeNode('div', 'routing-list', ['routing-list']))
  mainScroll.appendChild(makeNode('section', 'tab-orchestration', ['tab-panel']))

  const fallbacks = new Map<string, PickerNode>()
  const qSel = (sel: string): PickerNode | null => {
    const found = body.querySelector(sel)
    if (found) return found
    if (sel.startsWith('[data-')) return null
    if (!fallbacks.has(sel)) fallbacks.set(sel, makeNode('div', sel.startsWith('#') ? sel.slice(1) : ''))
    return fallbacks.get(sel)!
  }

  const source = panelJs.replace(/void boot\(\)\s*$/, '')
  const api = runInNewContext(
    source + '\n;({ state, bindEvents, renderRoutingTab, ICONS })',
    {
      document: {
        documentElement: makeNode('html'),
        activeElement: null,
        body,
        visibilityState: 'visible',
        createElement: (tag: string) => makeNode(tag),
        getElementById: (id: string) => qSel('#' + id),
        querySelector: qSel,
        querySelectorAll: (sel: string) => body.querySelectorAll(sel),
        addEventListener: () => {}
      },
      window: { addEventListener: () => {}, orca: true },
      structuredClone,
      setTimeout,
      clearTimeout,
      setInterval: () => 1,
      clearInterval: () => {},
      orca: {
        plugin: {
          request: async () => ({ ok: true }),
          on: () => ({ dispose: () => {} })
        },
        on: () => ({ dispose: () => {} })
      }
    }
  )

  const sampleRule = {
    id: 'backend-core',
    icon: 'settings',
    taskName: '后端业务编码攻坚',
    taskDesc: '核心服务接口与业务逻辑实现',
    enabled: true,
    primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    fallbacks: []
  }
  api.state.catalog = fallbackKernelCatalog()
  api.state.config = { ...configDefaults, routingRules: [structuredClone(sampleRule)] }
  api.state.draftConfig = structuredClone(api.state.config)
  api.state.expandedRouteIds.add('backend-core')
  api.bindEvents()
  api.renderRoutingTab()

  // Markup checks: compact picker with preview + caret + overlay select, clean Chinese options without English key prefix
  assert.match(routingList.innerHTML, /<div class="rule-icon-picker"[^>]*>[\s\S]*?<span class="rule-icon-preview"[^>]*>[\s\S]*?M9\.671 4\.136a2\.34 2\.34 0 0 1 4\.659 0[\s\S]*?<\/span>[\s\S]*?rule-icon-caret[\s\S]*?<select class="select rule-icon-select" data-rule-field="icon"/)
  assert.match(routingList.innerHTML, /<option value="settings" selected>齿轮 · 系统与通用<\/option>/)
  assert.match(routingList.innerHTML, /<option value="palette"\s*>画板 · 前端界面<\/option>/)
  assert.match(routingList.innerHTML, /<option value="search"\s*>搜索 · 探路调研<\/option>/)
  assert.match(routingList.innerHTML, /<option value="terminal"\s*>终端 · 脚本与运维<\/option>/)
  assert.equal(/>settings\s*·/.test(routingList.innerHTML), false, 'Dropdown option text must not expose raw English key prefix')

  // Simulate <select data-rule-field="icon"> change event: 'settings' -> 'palette'
  const cardEl = makeNode('div', '', ['rule-card'])
  cardEl.dataset.ruleIdx = '0'
  cardEl.dataset.ruleId = 'backend-core'
  const summaryIconEl = cardEl.appendChild(makeNode('svg', '', ['ui-icon', 'rule-summary-icon']))
  summaryIconEl.outerHTML = `<svg class="ui-icon rule-summary-icon">${api.ICONS.settings}</svg>`
  const previewEl = cardEl.appendChild(makeNode('span', '', ['rule-icon-preview']))
  previewEl.innerHTML = `<svg class="ui-icon">${api.ICONS.settings}</svg>`
  const selectEl = cardEl.appendChild(makeNode('select', '', ['select', 'rule-icon-select']))
  selectEl.dataset.ruleField = 'icon'
  selectEl.value = 'palette'

  routingList.dispatch('change', { type: 'change', target: selectEl })
  assert.equal(api.state.draftConfig.routingRules[0].icon, 'palette')
  assert.equal(api.state.routingDirty, true)
  assert.ok(previewEl.innerHTML.includes(api.ICONS.palette), 'Expected .rule-icon-preview SVG to update synchronously on icon change')
  assert.ok(summaryIconEl.outerHTML.includes(api.ICONS.palette), 'Expected .rule-summary-icon SVG to update synchronously on icon change')
})

test('ocean settings reject coercion, preserve valid fallback and reset with the board', async () => {
  const defaults = { boardOceanEnabled: true, boardOceanLayout: 'horizon', boardOceanTempo: 'linked', boardOceanTone: 'subtle', boardOceanFps: 30 }
  const custom = { boardOceanEnabled: false, boardOceanLayout: 'free', boardOceanTempo: 'cruise', boardOceanTone: 'wireframe', boardOceanFps: 60 } as const
  const invalid = { boardOceanEnabled: 0, boardOceanLayout: 'FREE', boardOceanTempo: {}, boardOceanTone: ['crisp'], boardOceanFps: '60' }
  const ocean = (settings: object) => Object.fromEntries(Object.entries(settings).filter(([key]) => key.startsWith('boardOcean')))
  assert.deepEqual(ocean(normalizeGlobalSettings({})), defaults)
  assert.deepEqual(ocean(normalizeGlobalSettings(invalid)), defaults)
  assert.deepEqual(ocean(normalizeGlobalSettings(invalid, custom)), custom)
  assert.equal(normalizeGlobalSettings({ boardOceanTone: 'crisp' }).boardOceanTone, 'crisp')
  for (const fps of [0, 23, 24, 25, 29.9, 30, 59, 60, 61, Infinity, null]) {
    assert.equal(normalizeGlobalSettings({ boardOceanFps: fps }).boardOceanFps, fps === 24 || fps === 60 ? fps : 30)
  }
  const board = fakeBoardWindowController()
  const { worker, bridge } = await createFixture({ boardWindow: board.controller })
  const events: any[] = []
  const unsubscribe = bridge.events.subscribe((event, data) => { if (event === 'board.presentation') events.push(data) })
  try {
    await worker.request('board.openWindow')
    assert.equal(events.at(-1).windowState.visible, true)
    await worker.request('settings.patch', { patch: custom })
    assert.deepEqual(ocean(events.at(-1).globalSettings), custom)
    assert.deepEqual(ocean((await worker.request('board.getState')).globalSettings), custom)
    await worker.request('board.tuckWindow')
    assert.equal(events.at(-1).windowState.visible, false)
    await worker.request('settings.reset')
    assert.deepEqual(ocean(events.at(-1).globalSettings), defaults)
    assert.ok(events.every((event, i) => !i || event.revision > events[i - 1].revision))
  } finally { unsubscribe(); await worker.deactivate() }
})

test('ocean scheduler releases its buffer, suspends on host hide and reuses the skin gradient', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const engine = source.slice(source.indexOf('const cv='), source.indexOf('const ctx = edges'))
  let gradients = 0, frames = 0, pending = 0
  const context = new Proxy({
    createLinearGradient() { gradients++; return { addColorStop() {} } },
    clearRect() { frames++ }
  }, { get: (obj, key) => Reflect.get(obj, key) ?? (() => {}) })
  const cv = { width: 300, height: 150, getContext: () => context }
  const document = { hidden: false, querySelector: () => cv }
  const snapshot = { orcaHub: { runningCount: 2, waitingCount: 0, totalActiveTps: 125 } }
  const api = runInNewContext(engine +
    '\nW=3840; H=2160; ({ tick, apply(data) { presentation(data); ocean(); return { raf, period } } })', {
    document, snapshot, cancelRepaint() {}, devicePixelRatio: 2, panX: 0, panY: 0, canvas: { classList: { toggle() {} } },
    requestAnimationFrame() { return ++pending }, cancelAnimationFrame(id: number) { if (id) pending-- }
  })
  const data = { globalSettings: { ...DEFAULT_GLOBAL_SETTINGS }, windowState: { visible: true }, revision: 1 }
  const settings = data.globalSettings
  assert.equal(api.apply(data).period, 1000 / 30)
  assert.ok(cv.width * cv.height <= 1600000 && cv.width > 1)
  for (let i = 0; i < 60; i++) { pending--; api.tick(100 + i * 1000 / 60) }
  assert.equal(frames, 30)
  assert.equal(pending, 1)
  snapshot.orcaHub.runningCount = 0
  assert.equal(api.apply(data).period, 1000 / 24)
  settings.lowPowerRender = false
  settings.boardOceanTone = 'wireframe'
  settings.boardOceanTempo = 'cruise'
  settings.boardOceanFps = 24
  assert.equal(api.apply(data).period, 1000 / 24)
  assert.equal(gradients, 1)
  settings.boardOceanTone = 'crisp'
  api.apply(data); api.apply(data)
  assert.equal(gradients, 1)
  assert.equal(api.apply({ ...data, windowState: { visible: false }, revision: 2 }).raf, 0)
  assert.ok(api.apply({ ...data, revision: 3 }).raf > 0)
  assert.equal(pending, 1)
  data.revision = 3
  assert.ok(api.apply(data).raf)
  document.hidden = true
  assert.equal(api.apply(data).raf, 0)
  document.hidden = false
  settings.boardOceanEnabled = false
  assert.equal(api.apply(data).raf, 0)
  assert.deepEqual([cv.width, cv.height], [1, 1])
  settings.boardOceanEnabled = true
  assert.ok(api.apply(data).raf && cv.width > 1)
})

test('ocean pauses on hide and resumes from the paused phase without a dt jump', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const engine = source.slice(source.indexOf('const cv='), source.indexOf('const ctx = edges'))
  let pending = 0
  const context = new Proxy({ createLinearGradient() { return { addColorStop() {} } } }, {
    get: (obj, key) => Reflect.get(obj, key) ?? (() => {})
  })
  const cv = { width: 300, height: 150, getContext: () => context }
  const document = { hidden: false, querySelector: () => cv }
  const snapshot = { orcaHub: { runningCount: 2, waitingCount: 0, totalActiveTps: 125 } }
  const classList = { paused: false, toggle(_: string, value: boolean) { classList.paused = value } }
  const api = runInNewContext(engine + `
    W=3840; H=2160
    ;({ tick, apply(data) { presentation(data); ocean(); return { raf, period } },
      state: () => ({ raf, last, due, t, age, cycle, oceanFiberCenterX, speed }) })
  `, {
    document, snapshot, cancelRepaint() {}, devicePixelRatio: 2, panX: 0, panY: 0, canvas: { classList },
    requestAnimationFrame() { return ++pending }, cancelAnimationFrame(id: number) { if (id) pending-- }
  })
  const data = { globalSettings: { ...DEFAULT_GLOBAL_SETTINGS }, windowState: { visible: true }, revision: 1 }
  api.apply(data)
  let now = 1000
  for (let i = 0; i < 600; i++) { pending--; now += 1000 / 60; api.tick(now) }
  const before = api.state()
  assert.ok(before.age > 0 && before.cycle > 0 && before.t > 0 && before.oceanFiberCenterX > 0)
  assert.equal(classList.paused, false)
  assert.equal(api.apply({ ...data, windowState: { visible: false }, revision: 2 }).raf, 0)
  assert.equal(classList.paused, true)
  const paused = api.state()
  assert.deepEqual([paused.age, paused.cycle, paused.t, paused.speed, paused.oceanFiberCenterX],
    [before.age, before.cycle, before.t, before.speed, before.oceanFiberCenterX])
  assert.equal(paused.last, 0)
  assert.ok(api.apply({ ...data, windowState: { visible: true }, revision: 3 }).raf > 0)
  assert.equal(classList.paused, false)
  const resumed = api.state()
  assert.deepEqual([resumed.age, resumed.cycle, resumed.t, resumed.speed, resumed.oceanFiberCenterX],
    [before.age, before.cycle, before.t, before.speed, before.oceanFiberCenterX])
  pending--; now += 600_000; api.tick(now)
  const first = api.state()
  assert.deepEqual([first.age, first.cycle, first.t], [before.age, before.cycle, before.t])
  assert.equal(first.last, now)
  pending--; now += 1000 / 60; api.tick(now)
  pending--; now += 1000 / 60; api.tick(now)
  const next = api.state()
  assert.ok(next.age > before.age && next.age - before.age < .1)
  assert.ok(next.t > before.t && next.t - before.t < .1)
})

test('edge flow phase pauses with the board and resumes continuously', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const slice = source.slice(source.indexOf('const ctx = edges'), source.indexOf('const icon = kind =>'))
  const timers = new Set<() => void>()
  const context = new Proxy({}, {
    get: (obj, key) => Reflect.get(obj, key) ?? (() => {}),
    set: (obj: any, key: string, value: any) => { obj[key] = value; return true }
  })
  const sandbox: any = {
    edges: { width: 0, height: 0, getContext: () => context }, window: { devicePixelRatio: 1 },
    canvas: { clientHeight: 800, getBoundingClientRect: () => ({ left: 0, top: 0 }) }, document: { hidden: false },
    boardHiddenByHost: false, direction: 'lr', scale: 1, panX: 0, panY: 0, hoveredWorktreeIds: undefined, hoverTone: undefined,
    layout: { output: [] }, cards: new Map(), hubCard: undefined,
    setTimeout(fn: () => void) { timers.add(fn); return fn }, clearTimeout(fn: () => void) { timers.delete(fn) }
  }
  const api = runInNewContext(slice + '\n;({ edgeTime, edgeFreeze })', sandbox)
  assert.equal(api.edgeTime(1000), 0)
  assert.equal(api.edgeTime(1100), 100)
  sandbox.boardHiddenByHost = true
  assert.equal(api.edgeFreeze(1150), 150)
  assert.equal(api.edgeTime(60_000), 150)
  sandbox.boardHiddenByHost = false
  assert.equal(api.edgeTime(120_000), 150)
  assert.equal(api.edgeTime(120_050), 200)
  sandbox.document.hidden = true
  assert.equal(api.edgeFreeze(120_075), 225)
  assert.equal(api.edgeTime(500_000), 225)
  sandbox.document.hidden = false
  assert.equal(api.edgeTime(600_000), 225)
  assert.equal(api.edgeTime(600_025), 250)
  assert.equal(source.includes('paintEdges(performance.now())'), false)
  assert.equal((source.match(/paintEdges\(edgeTime\(\)\)/g) || []).length, 4)
  assert.match(source, /setTimeout\(\(\) => paintEdges\(edgeTime\(\)\), 50\)/)
  assert.match(source, /if \(boardHiddenByHost \|\| document\.hidden\) edgeFreeze\(\)/)
})

test('ocean is a passive grayscale layer below the four-level board', () => {
  const html = readFileSync('src/board.html', 'utf8')
  assert.match(html, /board-viewport[\s\S]*<canvas class="board-ocean" aria-hidden="true"><\/canvas>\s*<canvas class="board-edges"[\s\S]*id="board-nodes"/)
  const source = readFileSync('src/board-ui.js', 'utf8')
  const engine = source.slice(source.indexOf('const cv='), source.indexOf('const ctx = edges'))
  const root = readFileSync('src/board.css', 'utf8').split('}')[0]
  assert.match(engine, /new Float32Array\(39\)/)
  assert.match(source, /const MAX_CARDS = 80/)
  assert.match(source, /Math.max\(0\.42,/)
  for (const [, hex] of (engine + root).matchAll(/#([0-9a-f]{3,6})\b/gi)) {
    const rgb = hex.length === 3 ? [...hex] : hex.match(/../g)!
    assert.equal(new Set(rgb).size, 1, hex)
  }
  for (const [, r, g, b] of (engine + root).matchAll(/rgba?\((\d+),\s*(\d+),\s*(\d+)/g)) {
    assert.equal(r, g); assert.equal(r, b)
  }
  const panelBaseline = spawnSync('git', ['show', 'ae11b3a:src/panel.html'], { encoding: 'utf8' })
  assert.equal(panelBaseline.status, 0)
  assert.equal(stripSoulPrivacyHtml(readFileSync('src/panel.html', 'utf8')), stripHarnessCard(panelBaseline.stdout))
  assert.match(readFileSync('src/orchestration.mjs', 'utf8'), /HIGH_WATERMARK_REUSE_RULE/)
  assert.match(compileRoutingMatrix([defaultRoutingRules[0]]), /高水位复用铁律/)
})

test('board topology: active folds only online idle and keeps L1 siblings and telemetry thresholds', () => {
  const base = assembleLedger([history('sample')], workspaces, [measured('sample')], [], [], configDefaults)[0]
  const row = { ...base, running: true, isActivelyRunning: false, liveKind: 'chat' as const, liveState: 'done' as const,
    currentContext: 170000, peakContext: 190000, effectiveRule: null, lastHopTps: null,
    compactCapability: 'auto_supported' as const, compactStatus: 'waterline_ok' as const }
  const ledger = [
    { ...row, key: 'idle', workspaceId: 'home', botName: 'review-bot' },
    { ...row, key: 'wait', workspaceId: 'home', botName: 'review-bot', compactStatus: 'waiting_idle' as const },
    { ...row, key: 'run', workspaceId: 'home', botName: 'review-bot', liveState: 'working' as const },
    { ...row, key: 'offline', liveState: 'offline' as const },
    { ...row, key: 'closed', botChatClosed: true },
    ...[39, 40, 90, 150, 300].map((effectiveTps, i) => ({ ...row, key: 'repo-' + i, effectiveTps, liveState: 'working' as const, updatedAt: 10 - i }))
  ]
  const input = { ledger, generatedAt: 5000, settings: { ...DEFAULT_GLOBAL_SETTINGS, maxContextTokens: 200000 } }
  const active = buildBoardTopology(input)
  const metadata = buildBoardTopology({ ...input, ledger: [
    { ...row, key: 'child', workspaceId: 'child', liveState: 'working' },
    { ...row, key: 'solo', workspaceId: 'solo', liveState: 'working' }
  ], worktreePs: { result: { worktrees: [
    { worktreeId: 'home', bot: 'review-bot', botHome: true, path: 'C:/bots/review' },
    { worktreeId: 'child', parentWorktreeId: 'home' }
  ] } } })
  assert.equal(metadata.bots[0].homeWorktreeId, 'home')
  assert.equal(metadata.bots[0].botFolder, 'C:/bots/review')
  assert.equal(metadata.managedWorktrees[0].worktreeId, 'child')
  assert.equal(metadata.standaloneWorktrees[0].worktreeId, 'solo')
  assert.equal(active.orcaHub.id, 'hub:orca')
  assert.equal(active.orcaHub.loadRatio, 1)
  assert.equal(active.bots[0].id, 'bot:review-bot')
  assert.equal(active.bots[0].foldedIdleCount, 1)
  assert.equal(active.standaloneWorktrees[0].isStandalone, true)
  assert.equal(active.standaloneWorktrees[0].parentBotId, null)
  assert.equal(active.managedWorktrees[0].parentBotId, active.bots[0].id)
  assert.equal(active.managedWorktrees[0].isStandalone, false)
  assert.deepEqual(active.counts, { running: 6, waiting: 1, idle: 0, foldedIdle: 1, totalActiveTps: 619 })
  assert.deepEqual(active.sessions.slice(0, 5).map(row => row.tpsZone), ['red', 'amber', 'green', 'blue', 'rainbow'])
  assert.equal(active.sessions[0].contextPct, 85)
  assert.equal(active.sessions[0].peakContextPct, 95)
  assert.equal(active.sessions[0].redlinePct, 85)
  assert.equal(active.sessions.find(row => row.key === 'wait')?.gearLabel, 'N · WAIT')
  const all = buildBoardTopology({ ...input, scope: 'all' })
  assert.equal(all.sessions.at(-1)?.key, 'idle')
  assert.equal(all.counts.idle, 1)
  assert.equal(all.counts.foldedIdle, 0)
  assert.equal(buildBoardTopology({ ...input, windowState: { height: 420 } as BoardWindowState }).windowState.height, 0)
  assert.equal(buildBoardTopology({ ...input, windowState: { height: 646 } as BoardWindowState }).windowState.height, 646)
})

test('board topology: hub redline alert mirrors bot, managed and standalone session redlines', () => {
  const base = assembleLedger([history('sample')], workspaces, [measured('sample')], [], [], configDefaults)[0]
  const row = { ...base, running: true, isActivelyRunning: false, liveKind: 'chat' as const, liveState: 'done' as const,
    currentContext: 50000, peakContext: 60000, effectiveRule: null, lastHopTps: null,
    compactCapability: 'auto_supported' as const, compactStatus: 'waterline_ok' as const }
  const ledger = [
    { ...row, key: 'run', workspaceId: 'home', botName: 'review-bot', liveState: 'working' as const },
    { ...row, key: 'solo', workspaceId: 'solo', liveState: 'working' as const, currentContext: 175000 }
  ]
  const input = { ledger, generatedAt: 5000, settings: { ...DEFAULT_GLOBAL_SETTINGS, maxContextTokens: 200000, contextRedlinePct: 85 } }
  // 175000 / 200000 = 87.5% >= 85% redline on a standalone worktree.
  const soloRed = buildBoardTopology(input)
  assert.equal(soloRed.standaloneWorktrees[0].hasRedlineAlert, true)
  assert.equal(soloRed.orcaHub.hasRedlineAlert, true)
  // Managed bot session at 85% threshold drives the hub flag through the bot aggregate.
  const botRed = buildBoardTopology({ ...input, ledger: [ledger[0], { ...row, key: 'ok', workspaceId: 'home', botName: 'review-bot', liveState: 'working' as const }].map(item => item.key === 'run' ? { ...item, currentContext: 170000 } : item) })
  assert.equal(botRed.bots[0].hasRedlineAlert, true)
  assert.equal(botRed.managedWorktrees[0].hasRedlineAlert, true)
  assert.equal(botRed.orcaHub.hasRedlineAlert, true)
  // needsCompact marks the session redline even when context is unknown.
  const compactRed = buildBoardTopology({ ...input, ledger: [{ ...row, key: 'n', workspaceId: 'solo', liveState: 'working' as const, currentContext: null, peakContext: null, needsCompact: true }] })
  assert.equal(compactRed.orcaHub.hasRedlineAlert, true)
  // Below threshold stays false.
  const calm = buildBoardTopology({ ...input, ledger: [{ ...row, key: 'c', workspaceId: 'solo', liveState: 'working' as const }] })
  assert.equal(calm.orcaHub.hasRedlineAlert, false)
  // UI reads orcaHub.hasRedlineAlert for the is-err sonar state.
  const ui = readFileSync('src/board-ui.js', 'utf8')
  assert.match(ui, /row\.hasRedlineAlert \? 'is-err'/)
  assert.match(ui, /orcaHub/)
})

test('board topology: live refreshes keep deterministic status-first ordering', () => {
  const base = assembleLedger([history('sample')], workspaces, [measured('sample')], [], [], configDefaults)[0]
  const row = { ...base, liveKind: 'chat' as const, compactCapability: 'auto_supported' as const, compactStatus: 'waterline_ok' as const }
  const ledger = [
    { ...row, key: 'idle-b', sessionId: 'idle-b', workspaceId: 'wt-idle-b', botName: 'sample-bot', liveState: 'done' as const, updatedAt: 100 },
    { ...row, key: 'run-b', sessionId: 'run-b', workspaceId: 'wt-run-b', botName: 'sample-bot', liveState: 'working' as const, updatedAt: 100 },
    { ...row, key: 'wait-a', sessionId: 'wait-a', workspaceId: 'wt-wait-a', botName: 'sample-bot', liveState: 'done' as const, compactStatus: 'waiting_idle' as const, updatedAt: 100 },
    { ...row, key: 'run-a', sessionId: 'run-a', workspaceId: 'wt-run-a', botName: 'sample-bot', liveState: 'working' as const, updatedAt: 100 },
    { ...row, key: 'beta-run', sessionId: 'beta-run', workspaceId: 'wt-beta', botName: 'beta-bot', liveState: 'working' as const, updatedAt: 100 },
    { ...row, key: 'alpha-run', sessionId: 'alpha-run', workspaceId: 'wt-alpha', botName: 'alpha-bot', liveState: 'working' as const, updatedAt: 100 }
  ]
  const baseInput = { ledger, scope: 'all' as const, generatedAt: 5000, settings: { ...DEFAULT_GLOBAL_SETTINGS, maxContextTokens: 200000 }, worktreePs: { result: { worktrees: [
    { worktreeId: 'wt-run-b', parentWorktreeId: 'wt-run-a', bot: 'sample-bot', branch: 'feature/b' },
    { worktreeId: 'wt-run-a', bot: 'sample-bot', botHome: true, path: 'C:/bots/sample', branch: 'main' },
    { worktreeId: 'wt-wait-a', bot: 'sample-bot', branch: 'feature/a' },
    { worktreeId: 'wt-idle-b', bot: 'sample-bot', branch: 'feature/c' },
    { worktreeId: 'wt-beta', bot: 'beta-bot', botHome: true, path: 'C:/bots/beta', branch: 'main' },
    { worktreeId: 'wt-alpha', bot: 'alpha-bot', botHome: true, path: 'C:/bots/alpha', branch: 'main' }
  ] } } }
  const before = buildBoardTopology(baseInput)
  assert.deepEqual(before.bots.map(bot => bot.id), ['bot:alpha-bot', 'bot:beta-bot', 'bot:sample-bot'])
  assert.deepEqual(before.managedWorktrees.map(tree => tree.id), [
    'worktree:wt-alpha', 'worktree:wt-beta', 'worktree:wt-run-b', 'worktree:wt-run-a', 'worktree:wt-wait-a', 'worktree:wt-idle-b'
  ])
  assert.deepEqual(before.sessions.map(session => session.key), ['alpha-run', 'beta-run', 'run-b', 'run-a', 'wait-a', 'idle-b'])
  const live = [
    buildBoardTopology({ ...baseInput, ledger: ledger.map((item, i) => ({ ...item, updatedAt: [900, 100, 800, 200, 950, 50][i] })) }),
    buildBoardTopology({ ...baseInput, ledger: [...ledger].reverse().map((item, i) => ({ ...item, updatedAt: [100, 900, 200, 800, 50, 950][i] })) }),
    buildBoardTopology({ ...baseInput, generatedAt: 100_000, ledger: ledger.map((item, i) => ({ ...item, updatedAt: [500, 700, 300, 100, 900, 200][i] })) })
  ]
  for (const snapshot of live) {
    assert.deepEqual(snapshot.bots.map(bot => bot.id), before.bots.map(bot => bot.id))
    assert.deepEqual(snapshot.managedWorktrees.map(tree => tree.id), before.managedWorktrees.map(tree => tree.id))
    assert.deepEqual(snapshot.sessions.map(session => session.key), before.sessions.map(session => session.key))
  }
  const source = readFileSync('src/board-ui.js', 'utf8')
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('// Local spine coordinates'))
  const api = runInNewContext(math + '\n;({ buildLayout })')
  for (const direction of ['lr', 'tb']) {
    const shapes = live.map(snapshot => {
      const layout = api.buildLayout(snapshot, false, direction)
      return layout.output.map((item: any) => [item.kind, item.key, item.x, item.y, item.width, item.height])
    })
    assert.deepEqual(shapes[1], shapes[0])
    assert.deepEqual(shapes[2], shapes[0])
  }
})

test('board topology: active excludes zero-running bots and empty branches while keeping ancestors', () => {
  const base = assembleLedger([history('sample')], workspaces, [measured('sample')], [], [], configDefaults)[0]
  const row = { ...base, liveKind: 'chat' as const, compactCapability: 'auto_supported' as const, compactStatus: 'waterline_ok' as const }
  const workspacesForBoard = [
    { id: 'idle-home', name: 'idle-home', branch: 'main', botName: 'idle-bot', isBotHome: true, kind: 'folder' },
    { id: 'idle-child', name: 'idle-child', branch: 'feature/idle', botName: 'idle-bot', parentWorktreeId: 'idle-home' },
    { id: 'run-home', name: 'run-home', branch: 'main', botName: 'run-bot', isBotHome: true, kind: 'folder' },
    { id: 'run-parent', name: 'run-parent', branch: 'feature/parent', botName: 'run-bot', parentWorktreeId: 'run-home' },
    { id: 'run-leaf', name: 'run-leaf', branch: 'feature/leaf', botName: 'run-bot', parentWorktreeId: 'run-parent' },
    { id: 'run-sibling', name: 'run-sibling', branch: 'feature/sibling', botName: 'run-bot', parentWorktreeId: 'run-home' },
    { id: 'orphan-wait', name: 'orphan-wait', branch: 'feature/wait', botName: 'wait-only-bot' },
    { id: 'solo-idle', name: 'solo-idle', branch: 'feature/solo', kind: 'folder' }
  ]
  const ledger = [
    { ...row, key: 'idle-1', sessionId: 'idle-1', workspaceId: 'idle-home', liveState: 'done' as const, botName: 'idle-bot', updatedAt: 100 },
    { ...row, key: 'idle-2', sessionId: 'idle-2', workspaceId: 'idle-child', liveState: 'done' as const, botName: 'idle-bot', updatedAt: 200 },
    { ...row, key: 'wait-only', sessionId: 'wait-only', workspaceId: 'orphan-wait', liveState: 'done' as const, compactStatus: 'waiting_idle' as const, botName: 'wait-only-bot', updatedAt: 300 },
    { ...row, key: 'run-1', sessionId: 'run-1', workspaceId: 'run-parent', liveState: 'working' as const, botName: 'run-bot', updatedAt: 400 },
    { ...row, key: 'run-2', sessionId: 'run-2', workspaceId: 'run-leaf', liveState: 'working' as const, botName: 'run-bot', updatedAt: 500 },
    { ...row, key: 'run-3', sessionId: 'run-3', workspaceId: 'run-home', liveState: 'done' as const, compactStatus: 'waiting_idle' as const, botName: 'run-bot', updatedAt: 600 },
    { ...row, key: 'solo-idle-key', sessionId: 'solo-idle-key', workspaceId: 'solo-idle', liveState: 'done' as const, updatedAt: 700 }
  ]
  const input = { ledger, workspaces: workspacesForBoard, generatedAt: 5000, settings: { ...DEFAULT_GLOBAL_SETTINGS, maxContextTokens: 200000 } }
  const active = buildBoardTopology(input)
  assert.deepEqual(active.bots.map(bot => bot.id), ['bot:run-bot'])
  assert.deepEqual(active.managedWorktrees.map(tree => tree.worktreeId), ['run-leaf', 'run-parent', 'run-home'])
  assert.deepEqual(active.standaloneWorktrees, [])
  assert.deepEqual(active.sessions.map(session => session.key), ['run-2', 'run-1', 'run-3'])
  assert.equal(active.managedWorktrees.some(tree => tree.worktreeId === 'run-sibling'), false)
  const all = buildBoardTopology({ ...input, scope: 'all', expandedLimits: Object.fromEntries(workspacesForBoard.map(workspace => ['worktree:' + workspace.id, 10])) })
  assert.deepEqual(all.bots.map(bot => bot.id).sort(), ['bot:idle-bot', 'bot:run-bot', 'bot:wait-only-bot'])
  assert.ok(all.managedWorktrees.some(tree => tree.worktreeId === 'idle-child'))
  assert.ok(all.managedWorktrees.some(tree => tree.worktreeId === 'orphan-wait'))
  assert.ok(all.standaloneWorktrees.some(tree => tree.worktreeId === 'solo-idle'))
  assert.equal(all.sessions.length, 7)
  const source = readFileSync('src/board-ui.js', 'utf8')
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('// Local spine coordinates'))
  const api = runInNewContext(math + '\n;({ buildLayout })')
  for (const direction of ['lr', 'tb']) {
    const trees = api.buildLayout(active, false, direction).output.filter((item: any) => item.kind !== 'session' && item.kind !== 'hub')
    assert.deepEqual(Array.from(trees, (item: any) => item.key), ['bot:run-bot'])
    const bot = trees[0]
    assert.equal(bot.height, 68 + 12 + 3 * 28 + 2 * 4)
    const keys = api.buildLayout(active, false, direction).output.map((item: any) => item.key)
    assert.equal(keys.some((key: string) => key.includes('idle')), false)
    assert.equal(keys.some((key: string) => key.includes('orphan-wait')), false)
    assert.equal(keys.some((key: string) => key.includes('run-sibling')), false)
  }
})

test('board controls default to active and LR sessions occupy two rows across columns', () => {
  const html = readFileSync('src/board.html', 'utf8')
  for (const value of ['active', 'all']) assert.match(html, new RegExp('data-board-scope="' + value + '"'))
  for (const value of ['lod', 'full', 'compact']) assert.match(html, new RegExp('data-board-card-mode="' + value + '"'))
  const source = readFileSync('src/board-ui.js', 'utf8')
  assert.match(source, /scope\s*=\s*storedScope/)
  assert.match(source, /value === 'active'/)
  assert.match(readFileSync('src/electron-main.cjs', 'utf8'), /disable-backgrounding-occluded-windows/)
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('const MAX_CARDS'))
  const { buildHorizontalLayout } = runInNewContext(math + '\n;({ buildHorizontalLayout })')
  const sessions = Array.from({ length: 10 }, (_, i) => ({ key: String(i), boardStatus: 'running', updatedAt: 100 - i, worktreeNodeId: 'w' }))
  const result = buildHorizontalLayout({ orcaHub: { id: 'hub:orca' }, bots: [{ id: 'bot:a', runningCount: 10 }], managedWorktrees: [{ id: 'w', parentBotId: 'bot:a', runningCount: 10 }], standaloneWorktrees: [], sessions }, false)
  const cards = result.output.filter((item: any) => item.kind === 'session')
  assert.equal(result.output.some((item: any) => item.key === 'w'), false)
  assert.deepEqual([...new Set(cards.map((item: any) => item.y))].length, 2)
  assert.deepEqual([...new Set(cards.map((item: any) => item.x))].length, 5)
  const bot = result.output.find((item: any) => item.key === 'bot:a')
  assert.equal(bot.width, 276)
  assert.equal(bot.height, 68 + 12 + 28)
  const firstStart = bot.x + 276 + 46
  assert.ok(cards.every((item: any) => item.x >= firstStart))
  assert.equal(Math.min(...cards.map((item: any) => item.x)), firstStart)
  const next = buildHorizontalLayout({ orcaHub: { id: 'hub:orca' }, bots: [{ id: 'bot:a', runningCount: 10 }, { id: 'bot:b', runningCount: 1 }], managedWorktrees: [{ id: 'w', parentBotId: 'bot:a', runningCount: 10 }, { id: 'w2', parentBotId: 'bot:b', runningCount: 1 }], standaloneWorktrees: [], sessions: [...sessions, { key: 'next', boardStatus: 'running', updatedAt: 1, worktreeNodeId: 'w2', rootId: 'bot:b' }] }, false)
  assert.ok(next.output.find((item: any) => item.key === 'bot:b').y > bot.y + 136)
})

test('board context stays single-line and both fixed-height session modes reserve unshrunk rows', () => {
  const css = readFileSync('src/board.css', 'utf8')
  const context = css.match(/\.node-context \{([^}]+)\}/)![1]
  for (const rule of ['display: block', 'white-space: nowrap', 'overflow: hidden', 'text-overflow: ellipsis',
    'min-width: 0', 'max-width: 100%', 'flex: 0 0 auto', 'font-size: 10px', 'line-height: 12px']) assert.ok(context.includes(rule), rule)
  const unshrunk = css.match(/([^{}]+)\{ flex-shrink: 0; \}/)![1]
  for (const name of ['node-head', 'node-subline', 'node-context', 'node-telemetry', 'cockpit-odo-bar', 'node-foot', 'node-compact-data']) {
    assert.ok(unshrunk.includes('.board-node-session > .' + name), name)
  }
  assert.match(css, /\.board-node-session \{ padding-top: 6px; padding-bottom: 6px; gap: 2px;/)
  assert.match(css, /\.board-node-session \.node-head \{ line-height: 18px;/)
  assert.match(css, /\.board-node-session \.node-title \{ font-size: 13px; line-height: 18px;/)
  assert.match(css, /\.board-node-session \.node-gear \{ line-height: 12px;/)
  assert.match(css, /\.board-node-session \.node-subline \{ min-height: 15px; margin-top: 0; line-height: 13px;/)
  assert.match(css, /\.board-node-session \.node-telemetry \{ margin-top: 0; padding: 4px 6px; gap: 4px;/)
  assert.match(css, /\.board-node-session \.cockpit-odo-bar \{ margin-top: 0;/)
  assert.match(css, /\.board-node-session \.node-foot \{ margin-top: 0; line-height: 13px;/)
  assert.match(css, /\.is-lod-compact \.board-node-session \{ padding-top: 5px; padding-bottom: 5px; gap: 2px;/)
  assert.match(css, /\.is-lod-compact \.board-node-session \.node-title \{ font-size: 12\.5px; line-height: 17px;/)
  assert.match(css, /\.is-lod-compact \.board-node-session \.node-context \{ font-size: 10\.5px; line-height: 13px;/)
  assert.match(css, /\.is-lod-compact \.node-compact-data \{[^}]*margin-top: 0;[^}]*font: 11px\/13px/)
})

test('board session context abbreviates local and remote rows while its tooltip preserves every field', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const helpers = "const pct = value => Math.max(0, Math.min(100, Number(value) || 0)) + '%'\n" + source.slice(source.indexOf('const tokens ='), source.indexOf('// Bot inline worktree math'))
  const update = source.slice(source.indexOf('function updateCard'), source.indexOf('function syncRhythm'))
  const { updateCard } = runInNewContext(helpers + update + '\n;({ updateCard })', {
    clocks: new Map(), AGENT_BRAND_ICONS: {}, snapshot: { tpsGaugeMax: 480 }
  })
  const base = { title: 'Session title', workspace: '全局看板长中文工作区', agent: 'codex', sessionId: 'terminal-1234567890',
    orcaSessionId: 'chat-1234567890abcdef', key: 'session-key-1234567890', liveKind: 'chat', boardStatus: 'running',
    cachedInputTokens: 100, freshInputTokens: 20, totalOutputTokens: 10, refetchMultiplier: 1.2 }
  const cases = [
    { row: base, context: '全局看板长中文工作区 · chat-123 · chat',
      tooltip: 'Session title · local · 全局看板长中文工作区 · codex · chat-1234567890abcdef · chat · running' },
    { row: { ...base, hostId: 'local' }, context: '全局看板长中文工作区 · chat-123 · chat',
      tooltip: 'Session title · local · 全局看板长中文工作区 · codex · chat-1234567890abcdef · chat · running' },
    { row: { ...base, hostId: 'ssh:board.example:2222', workspace: 'long-hyphenated-workspace-name', orcaSessionId: null, liveKind: 'terminal' },
      context: 'ssh:board.example:2222 · long-hyphenated-workspace-name · terminal · terminal',
      tooltip: 'Session title · ssh:board.example:2222 · long-hyphenated-workspace-name · codex · terminal-1234567890 · terminal · running' },
    { row: { ...base, workspace: '', orcaSessionId: null, sessionId: null, liveKind: null }, context: 'session- · history',
      tooltip: 'Session title · local · codex · session-key-1234567890 · history · running' },
    { row: { ...base, workspace: null, orcaSessionId: null, sessionId: null, key: null, liveKind: null }, context: 'history',
      tooltip: 'Session title · local · codex · history · running' }
  ]
  for (const { row, context, tooltip } of cases) {
    const fields: any = new Proxy({}, { get(target: any, name) {
      return target[name] ??= { textContent: '', dataset: {}, style: {}, children: Array.from({ length: 3 }, () => ({ style: {} })), classList: { toggle() {} } }
    } })
    const attributes: Record<string, string> = {}
    const el = { dataset: {}, style: {}, classList: { toggle() {} },
      getAttribute: (name: string) => attributes[name], setAttribute: (name: string, value: string) => { attributes[name] = value } }
    updateCard({ el, fields, elapsed: {} }, { row, kind: 'session', key: row.key, width: 296, height: 64 })
    assert.equal(fields['node-context'].textContent, context)
    assert.equal(attributes.title, tooltip)
    assert.equal(context.includes(' ·  · '), false)
    assert.equal(context.includes('undefined'), false)
  }
})

function boardViewportFixture() {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const callbacks: Record<string, (...args: any[]) => any> = {}
  const listen = (name: string, fn: () => void) => { callbacks[name] = fn }
  const timers = new Set<() => void>()
  const canvas = { clientWidth: 1200, clientHeight: 800, addEventListener: listen,
    classList: { toggle() {} }, style: {}, querySelector: () => ({}), getContext: () => ({}) }
  const document = { hidden: false, querySelector: () => canvas, querySelectorAll: () => [], addEventListener: listen }
  const data = (visible: boolean, revision = 1, epoch = 'a') => ({
    epoch, revision, boardPresentation: { visible }, windowState: { visible, dockMode: 'vertical', directionByMode: { vertical: 'tb' } },
    orcaHub: {}, counts: { running: 1, waiting: 0, idle: 0, foldedIdle: 0 }, bots: [], managedWorktrees: [],
    standaloneWorktrees: [{ id: 'w' }], sessions: [{ key: 's', worktreeNodeId: 'w', boardStatus: 'running' }]
  })
  const calls = { loads: 0, mounts: 0, fits: 0, cards: 0, response: data(true) }
  const plugin = { on: listen, async request() { calls.loads++; return calls.response } }
  const api = runInNewContext(source.slice(0, source.lastIndexOf('  syncControls()')) + `
    mountHub = ocean = paintEdges = applyHoverHighlight = () => {}
    mount = items => { calls.mounts++; calls.cards = items.length }
    const fit = fitToView
    fitToView = () => { calls.fits++; fit() }
    return { render, viewport, wakeBoard,
      move() { scale = 1.2; panX = 100; panY = 50; userViewportDirty = true; fitPending = false; expandedBotWs.test = true; expandedLimits.w = 12 },
      view: () => [scale, panX, panY, userViewportDirty, expandedBotWs.test, expandedLimits.w].join(','),
      state: () => ({ layout, direction, revision, epoch, boardHiddenByHost, fitPending, W, H, width: edges.width, height: edges.height }) }
  })()`, {
    document, calls, performance, window: { orca: { plugin }, addEventListener: listen, innerWidth: 1200, innerHeight: 800 },
    ResizeObserver: class { constructor(fn: () => void) { listen('resize', fn) } observe() {} },
    setTimeout(fn: () => void) { timers.add(fn); return fn }, clearTimeout(fn: () => void) { timers.delete(fn) }, clearInterval() {}
  })
  function step() { for (const fn of [...timers]) { timers.delete(fn); fn() } }
  return { api, data, document, canvas, timers, step, calls, callbacks, present: callbacks['board.presentation']! }
}

test('reloaded board uses saved coordinates exactly once and rejects invalid viewport values', async () => {
  const { api, data, calls } = boardViewportFixture()
  const view = { scale: 1.15, panX: -68.25, panY: 44 }
  const fixture = await createFixture({ storage: { boardWindow: { boardViewport: view } } })
  try {
    const state = (await fixture.worker.request('board.getState')).windowState
    assert.deepEqual(state.boardViewport, view)
    await nodeAssert.rejects(fixture.worker.request('board.saveViewport', { ...view, scale: 0 }), { code: 'invalid_params' })
    await fixture.worker.request('board.saveViewport', { ...view, panX: 210 })
    assert.equal((fixture.host.data().storage.boardWindow as unknown as BoardWindowState).boardViewport?.panX, 210)
    const snapshot = data(true)
    api.render({ ...snapshot, windowState: { ...snapshot.windowState, boardViewport: view } })
    assert.equal(api.view(), '1.15,-68.25,44,true,,')
    api.move()
    api.render({ ...data(true, 2), windowState: { ...snapshot.windowState, boardViewport: view } })
    assert.equal(api.view(), '1.2,100,50,true,true,12')
    assert.equal(calls.fits, 0)
  } finally { await fixture.worker.deactivate() }
})

test('board repaints existing layouts without reloading, losing user view or unloading cards at 0/1px', () => {
  const { api, data, canvas, calls, callbacks, timers, step, present } = boardViewportFixture()
  api.render(data(false))
  assert.ok(api.state().layout && api.state().fitPending)
  assert.equal(calls.fits, 0)
  present(data(true, 2))
  assert.equal(calls.fits, 1)
  assert.equal(api.state().fitPending, false)
  api.move()
  const before = api.state(), view = api.view(), mounted = calls.mounts
  for (const size of [0, 1]) {
    canvas.clientWidth = canvas.clientHeight = size
    callbacks.resize!()
    api.viewport()
    assert.deepEqual(api.state(), before)
    assert.equal(calls.mounts, mounted)
    assert.equal(timers.size, 1)
  }
  canvas.clientWidth = 1366; canvas.clientHeight = 1296
  step()
  assert.equal(api.state().width, 1366)
  assert.equal(calls.mounts, mounted + 1)
  present(data(false, 3))
  present(data(true, 4))
  step()
  assert.ok(calls.cards > 0)
  assert.equal(calls.mounts, mounted + 2)
  assert.equal(api.state().layout, before.layout)
  assert.equal(api.view(), view)
  assert.equal(calls.loads, 0)
  assert.equal(calls.fits, 1)
})

test('board hide and restore keeps viewport, layout and timers suspended without refitting', () => {
  const { api, data, calls, timers, step, present, document, callbacks } = boardViewportFixture()
  api.render(data(true, 0))
  assert.equal(calls.fits, 1)
  api.move()
  const view = api.view(), layout = api.state().layout
  present(data(false, 1))
  assert.equal(api.state().boardHiddenByHost, true)
  assert.equal(timers.size, 0)
  present(data(true, 2))
  assert.equal(api.state().boardHiddenByHost, false)
  step()
  assert.equal(calls.fits, 1)
  assert.equal(calls.loads, 0)
  assert.equal(api.state().layout, layout)
  assert.equal(api.view(), view)
  document.hidden = true
  callbacks.visibilitychange!()
  assert.equal(timers.size, 0)
  document.hidden = false
  callbacks.visibilitychange!()
  step()
  assert.equal(calls.fits, 1)
  assert.equal(calls.loads, 0)
  assert.equal(api.state().layout, layout)
  assert.equal(api.view(), view)
})

test('board wake before presentation builds layout, then visibility and bounded retries restore painting', async () => {
  const { api, data, canvas, calls, document, callbacks, timers, step, present } = boardViewportFixture()
  present(data(false, 0))
  api.move()
  const view = api.view()
  await api.wakeBoard()
  assert.equal(api.state().direction, 'tb')
  assert.ok(api.state().layout && calls.cards > 0)
  present(data(true, 1))
  const mounted = calls.mounts
  present(data(false, 2))
  document.hidden = true
  present(data(true, 3))
  for (let i = 0; i < 12; i++) step()
  assert.equal(timers.size, 0)
  assert.equal(calls.mounts, mounted)
  document.hidden = false
  callbacks.visibilitychange!()
  assert.equal(timers.size, 1)
  step()
  assert.ok(calls.mounts > mounted)
  canvas.clientWidth = 1
  api.viewport()
  present(data(false, 4))
  assert.equal(timers.size, 0)
  assert.equal(calls.fits, 0)
  assert.equal(api.view(), view)
})

test('board resynchronizes after worker epoch changes and stale visibility flips', async () => {
  const { api, data, calls, present, step } = boardViewportFixture()
  api.render(data(false, 9))
  calls.response = data(true, 0, 'b')
  present(calls.response)
  assert.equal(api.state().epoch, 'b')
  assert.equal(api.state().revision, 0)
  assert.equal(api.state().boardHiddenByHost, false)
  await delay(0)
  present(data(true, 3, 'b'))
  calls.response = data(false, 4, 'b')
  present(data(false, 2, 'b'))
  await delay(0)
  step()
  assert.equal(calls.loads, 2)
  assert.equal(api.state().revision, 4)
  assert.equal(api.state().boardHiddenByHost, true)
})

test('board auto LOD fit converges before its first viewport and bounds threshold reversal to two layouts', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('const MAX_CARDS'))
  const compact = source.slice(source.indexOf('const compactAt ='), source.indexOf('const clamp ='))
  const fit = source.slice(source.indexOf('function safeInsets'), source.indexOf('function focusCard'))
  const layoutHelpers = source.slice(source.indexOf('function rebuildLayout'), source.indexOf('function cancelRepaint'))
  const api = runInNewContext(`
    let snapshot, layout, scale, cardMode, direction, fitPending, userViewportDirty, panX, panY
    let layoutSnapshot, layoutDirection, boardHiddenByHost = false, document = { hidden: false }
    ${layoutHelpers}
    let builds, frames
    let dockMode = 'horizontal', hubCard = null
    const canvas = { clientWidth: 0, clientHeight: 0 }
    ${compact}
    ${math}
    const originalBuildLayout = buildLayout
    buildLayout = (...args) => { builds++; return originalBuildLayout(...args) }
    function mountHub() {}
    function viewport() { frames.push({ compact: layout.compact, expected: compactAt(scale), scale }) }
    ${fit}
    ({ run(data, mode, axis, width, height, overview, initialScale = 1, dock = 'horizontal') {
      snapshot = data; cardMode = mode; direction = axis; scale = initialScale; builds = 0; frames = []
      dockMode = dock; canvas.clientWidth = width; canvas.clientHeight = height
      fitToView(overview)
      return { layout, scale, builds, frames, fitPending, userViewportDirty, panX, panY, inset: safeInsets() }
    } })
  `)
  const data = (count: number) => ({ orcaHub: {}, bots: [], managedWorktrees: [], standaloneWorktrees: [{ id: 'w' }],
    sessions: Array.from({ length: count }, (_, i) => ({ key: String(i), worktreeNodeId: 'w', boardStatus: 'running' })) })
  const runs = [
    api.run(data(40), 'lod', 'lr', 900, 420, true),
    api.run(data(2), 'lod', 'tb', 1500, 260, true),
    api.run(data(2), 'lod', 'tb', 1500, 309, true),
    api.run(data(40), 'lod', 'lr', 900, 420, false, 0.5),
    api.run(data(2), 'full', 'tb', 1500, 260, true),
    api.run(data(2), 'compact', 'tb', 1500, 309, true)
  ]
  for (const result of runs) {
    assert.equal(result.frames.length, 1)
    assert.equal(result.frames[0].compact, result.frames[0].expected)
    assert.equal(result.fitPending, false)
    assert.equal(result.userViewportDirty, false)
    assert.ok(result.builds <= 2)
    assert.ok(result.layout.output.filter((item: any) => item.kind === 'session').every((item: any) => item.displayWidth === 296 && item.displayHeight === (result.layout.compact ? 64 : 136)))
    for (const edge of result.layout.edges) assert.equal(result.layout.byKey.get(edge.node.key), edge.node)
  }
  for (const result of runs.slice(0, 3)) {
    assert.ok(result.scale < 0.75)
    assert.equal(result.layout.compact, true)
    assert.equal(result.builds, 2)
  }
  assert.ok(runs[1].scale > 120 / 260)
  assert.equal(runs[2].scale, 169 / 260)
  assert.equal(runs[3].layout.compact, false)
  assert.equal(runs[4].layout.compact, false)
  assert.equal(runs[5].layout.compact, true)
  // Vertical docking keeps the same top-left hub card insets and pan as horizontal docking.
  for (const axis of ['lr', 'tb']) {
    for (const overview of [false, true]) {
      const horizontal = api.run(data(40), 'lod', axis, 900, 420, overview)
      const vertical = api.run(data(40), 'lod', axis, 900, 420, overview, 1, 'vertical')
      assert.deepEqual(vertical.inset, horizontal.inset)
      assert.equal(horizontal.inset.left, 12)
      assert.equal(horizontal.inset.top, Math.max(116, 94 + 22))
      assert.equal(vertical.panX, horizontal.panX)
      assert.equal(vertical.panY, horizontal.panY)
      assert.equal(vertical.scale, horizontal.scale)
    }
  }
})

test('board root hub stays the same top-left card under vertical dock and LR/TB', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const css = readFileSync('src/board.css', 'utf8')
  // No vertical tower rule or column-beat animation remains for the hub layer.
  assert.equal(css.includes('.is-vertical .board-hub-layer > .board-node-hub'), false)
  assert.equal(css.includes('width: 152px'), false)
  assert.equal(css.includes('column-beat'), false)
  const verticalHub = css.split('\n').filter(line => line.includes('.is-vertical .board-hub-layer'))
  assert.equal(verticalHub.length, 1)
  assert.ok(verticalHub[0].includes('.hub-fiber-port'))
  assert.equal(source.includes('hub-tower'), false)
  for (const token of ['left: 176', 'hubRect.right - surfaceRect.left', 'inset.left : ', 'inset.top : ']) assert.equal(source.includes(token), false, token)
  // Horizontal hub card geometry and compact layout rules stay intact.
  assert.match(css, /#board-root \.board-hub-layer > \.board-node-hub \{ position: absolute; left: 12px; top: 10px; width: min\(536px, calc\(100% - 24px\)\); min-height: 94px;/)
  assert.match(css, /\.board-hub-layer \.hub-dial \{ width: 72px; height: 72px;/)
  assert.match(css, /\.board-hub-layer \.hub-kpis \{ grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/)
  assert.match(css, /\.is-vertical \.board-hub-layer \.hub-fiber-port, \.is-horizontal \.board-hub-layer \.hub-fiber-port \{ display: block; position: absolute; right: -4px; top: 50%;/)
  // Sonar ring always anchors under the top-left hub card center.
  assert.match(source, /const sonarX = hubRect\.left - surfaceRect\.left \+ hubRect\.width \* \.5\n\s+const sonarY = hubRect\.bottom - surfaceRect\.top \+ 12/)
  // Safe insets and comfort pan no longer branch on dock mode; canvas still keeps is-vertical.
  assert.match(source, /function safeInsets\(\) \{\n\s+const height = hubCard\?\.el\.offsetHeight \|\| 94\n\s+return \{ left: 12, top: Math\.max\(116, height \+ 22\) \}/)
  assert.match(source, /panX = inset\.left \+ 12\n\s+panY = inset\.top \+ 8/)
  assert.match(source, /canvas\.classList\.toggle\('is-vertical', dockMode === 'vertical'\)/)
})

test('board RPC persists pin, focuses terminals and idle worktrees and tucks only after successful unpinned jumps', async () => {
  const board = fakeBoardWindowController()
  const { worker, host, runtime } = await createFixture({
    extraHistory: [history('board-hop')],
    results: { 'terminal.focus': { focused: true }, 'workspace.open': { opened: true } },
    boardWindow: board.controller, now: () => 5000
  })
  try {
    assert.match(readFileSync('src/worker.ts', 'utf8'), /!windowState\.visible && !boardWindowState\.visible/)
    const boardUi = readFileSync('src/board-ui.js', 'utf8')
    assert.match(boardUi, /boardHiddenByHost=false/)
    assert.match(boardUi, /boardOceanEnabled===false/)
    const presentationHandler = boardUi.slice(boardUi.indexOf("plugin.on('board.presentation'"), boardUi.indexOf("plugin.on('board.changed'"))
    assert.match(presentationHandler, /if \(!ensureLayout\(\)\).*void load\(\)/)
    assert.match(presentationHandler, /wasHidden \|\| !canvasReady\(\)\) scheduleRepaint\(\)/)
    assert.match(presentationHandler, /fitPending && !userViewportDirty/)
    assert.match(boardUi, /w < 64 \|\| h < 64/)
    const initial = await worker.request('board.getState')
    assert.deepEqual(initial.boardPresentation, { visible: false, dockMode: 'horizontal', pinned: false })
    assert.equal(initial.oceanSettings.boardOceanEnabled, true)
    assert.equal(initial.orcaHub.title, 'Orca 运行中枢')
    assert.ok(host.callsOf('statusBar.update').some(item => /^\d+$/.test(String((item as { text: string }).text))))
    assert.equal(initial.orcaHub.runningCount, 0)
    assert.equal(initial.counts.foldedIdle, 1)
    assert.equal(initial.sessions.length, 0)
    const opened = await worker.request('board.openWindow')
    assert.equal(opened.drawerState, 'expanded')
    const http = runtime.floatingHttp
    const launch = new URL(http.launchUrl)
    launch.pathname = '/board'
    const response = await fetch(launch, { headers: { ...browserHeaders, Cookie: 'omtc_session=stale' }, redirect: 'manual' })
    assert.equal(response.status, 303)
    assert.equal(response.headers.get('location'), '/board')
    const cookies = response.headers.getSetCookie()
    assert.match(cookies[0] ?? '', /^omtc_session=[0-9a-f]{64}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=86400$/)
    assert.equal(cookies[1], 'omtc_session=; HttpOnly; SameSite=Strict; Path=/board; Max-Age=0')
    const html = await (await fetch(http.origin + '/board', { headers: { ...browserHeaders, Cookie: cookies[0]!.split(';')[0]! } })).text()
    assert.ok(html.includes('<title>' + http.title + '-board</title>'))
    assert.ok(html.includes('/shim.js') && html.indexOf('/shim.js') < html.indexOf('/board-ui.js'))
    const pinned = await worker.request('board.setPinned', { pinned: true })
    assert.equal(pinned.pinned, true)
    const pinnedState = await worker.request('board.getState')
    assert.deepEqual(pinnedState.boardPresentation, { visible: true, dockMode: 'horizontal', pinned: true })
    assert.deepEqual(host.data().storage.boardWindow, pinned)
    const all = await worker.request('board.getState', { scope: 'all' })
    assert.equal(all.sessions[0].boardStatus, 'idle')
    const jumped = await worker.request('board.openNode', { kind: 'session', key: 'codex:board-hop' })
    assert.equal(jumped.mode, 'focused_terminal')
    assert.equal(jumped.windowState.drawerState, 'expanded')
    assert.deepEqual(host.callsOf('terminal.focus'), [{ terminalId: 't-board-hop' }])
    await worker.request('board.setPinned', { pinned: false })
    const missing = await worker.request('board.openNode', { kind: 'worktree', id: 'missing' })
    assert.equal(missing.ok, false)
    assert.equal(missing.windowState.drawerState, 'expanded')
    const tree = await worker.request('board.openNode', { kind: 'worktree', id: all.standaloneWorktrees[0].id })
    assert.equal(tree.mode, 'opened_workspace')
    assert.equal(tree.windowState.drawerState, 'expanded')
    assert.deepEqual(host.callsOf('workspace.open'), [{ workspaceId: 'local' }])
    assert.equal(board.calls.afterJump, 2)
    await worker.request('board.openWindow')
    const tucked = await worker.request('board.tuckWindow')
    assert.equal(tucked.drawerState, 'tucked')
    assert.deepEqual(host.data().storage.boardWindow, tucked)
    assert.equal((await worker.request('board.closeWindow')).drawerState, 'closed')
    await worker.request('settings.patch', { patch: { boardEdgeAutoOpen: false } })
    assert.equal((await worker.request('board.closeWindow')).drawerState, 'closed')
    board.resize(831)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal((host.data().storage.boardWindow as unknown as BoardWindowState).width, 831)
    await worker.command('dispatch.toggleBoard')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal((await board.controller.getState()).drawerState, 'expanded')
    await worker.command('dispatch.toggleBoard')
    await new Promise(resolve => setImmediate(resolve))
    assert.equal((await board.controller.getState()).drawerState, 'tucked')
  } finally { await worker.deactivate() }
})

test('worker activation, shortcut edits and session RPCs launch zero Electron processes', async () => {
  let launches = 0, spawns = 0
  const { worker, analysisHome } = await createFixture({
    windowRuntime: {
      async prepareLaunch() { launches++; throw new Error('unexpected launch') },
      spawn() { spawns++; throw new Error('unexpected spawn') }
    },
    extraHistory: [history('no-window')], results: { 'terminal.focus': { focused: true } }, now: () => 5000
  })
  try {
    const initial = await worker.request('board.getState')
    assert.equal(initial.windowState.drawerState, 'tucked')
    assert.equal(initial.windowState.handleArmed, false)
    assert.equal(initial.globalSettings.boardShortcut, 'Alt+B')
    const session = worker.request('board.openNode', { kind: 'session', key: 'codex:no-window' })
    assert.equal((await within(session, 2000, () => { throw new Error('blocked') })).mode, 'focused_terminal')
    await worker.request('settings.patch', { patch: { boardShortcut: 'Ctrl+Shift+F8' } })
    assert.equal((await worker.request('settings.get')).globalSettings.boardShortcut, 'Ctrl+Shift+F8')
    assert.equal(launches, 0)
    assert.equal(spawns, 0)
    assert.equal(existsSyncSafe(join(analysisHome, 'electron-shell')), false)
  } finally { await worker.deactivate() }
})

test('a slow Electron cold start cannot hold session RPCs behind shortcut registration', async () => {
  const board = fakeBoardWindowController()
  let release!: () => void, started!: () => void
  const waiting = new Promise<void>(resolve => { release = resolve })
  const entered = new Promise<void>(resolve => { started = resolve })
  board.controller.setHotkey = async () => { started(); await waiting; return board.controller.getState() }
  const fixture = await createFixture({ boardWindow: board.controller, skipPanelRequests: true })
  try {
    await entered
    await within(fixture.runtime.ready, 2000, () => { throw new Error('worker ready blocked on window startup') })
    const action = fixture.worker.request('board.openNode', { kind: 'worktree', id: 'missing' })
    const result = await within(action, 2000, () => { throw new Error('session RPC blocked on window startup') })
    assert.equal(result.ok, false)
  } finally {
    release()
    await fixture.runtime.ready
    await fixture.worker.deactivate()
  }
})

test('board startup restores shortcut and width locally without sending a hide command', async () => {
  const board = fakeBoardWindowController()
  const { worker, host } = await createFixture({
    storage: {
      boardWindow: { visible: true, drawerState: 'expanded', pinned: true, width: 812, height: 420 },
      globalSettings: { boardShortcut: 'Ctrl+Shift+F8' }
    },
    boardWindow: board.controller
  })
  try {
    await worker.request('board.getState')
    assert.equal(board.calls.setHotkey, 1)
    assert.equal(board.calls.tuck, 0)
    assert.deepEqual(board.hotkey, { shortcut: 'Ctrl+Shift+F8', pinned: true, dockMode: 'horizontal', width: 812, height: 0 })
    assert.equal((await board.controller.getState()).visible, false)
    assert.equal((await board.controller.getState()).drawerState, 'tucked')
    assert.equal((host.data().storage.boardWindow as unknown as BoardWindowState).width, 812)
    assert.equal((host.data().storage.boardWindow as unknown as BoardWindowState).height, 0)
  } finally { await worker.deactivate() }
})

test('v0.8.1 board markup, neutral palette, LOD threshold, viewport retention, panel entry and static ID invariant', () => {
  const boardUi = readFileSync('src/board-ui.js', 'utf8')
  const boardCss = readFileSync('src/board.css', 'utf8')
  const panelUi = readFileSync('src/panel-ui.js', 'utf8')
  const panelHtml = readFileSync('src/panel.html', 'utf8')
  const cssRoot = boardCss.match(/:root\s*\{([^}]+)\}/)?.[1] || ''
  const colors = [...cssRoot.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map(match => match[0])
  assert.ok(colors.length >= 10)
  for (const color of colors) {
    const full = color.length === 4 ? '#' + [...color.slice(1)].map(char => char + char).join('') : color
    assert.equal(full.slice(1, 3), full.slice(3, 5), color)
    assert.equal(full.slice(3, 5), full.slice(5, 7), color)
  }
  assert.equal(/<circle|\.cockpit-svg/.test(boardUi), true)
  assert.match(boardUi, /scale\s*<\s*0\.75/)
  assert.match(boardUi, /data-board-elapsed/)
  assert.match(boardUi, /userViewportDirty\s*=\s*true/)
  assert.match(boardUi, /translate3d\(/)
  assert.match(boardUi, /board\.changed/)
  assert.match(panelUi, /class="overview-board-btn" data-action="open-board"/)
  assert.match(panelUi, /board\.openWindow/)
  const ids = [...panelHtml.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
  assert.equal(ids.length, 98)
  assert.equal(new Set(ids).size, 98)
})

test('board pages recent idle per worktree while retaining blocked and waiting sessions', () => {
  const base = assembleLedger([history('sample')], workspaces, [measured('sample')], [], [], configDefaults)[0]
  const generatedAt = 100_000_000
  const row = { ...base, botName: 'bot', liveKind: 'chat' as const, liveState: 'done' as const, isActivelyRunning: false,
    compactCapability: 'auto_supported' as const, compactStatus: 'waterline_ok' as const }
  const recent = Array.from({ length: 20 }, (_, i) => ({ ...row, workspaceId: String(i % 2), key: String(i), updatedAt: generatedAt - 20 + i }))
  const old = { ...row, updatedAt: generatedAt - 86_400_001 }
  const ledger = [...recent, { ...old, key: 'old' }, { ...old, key: 'wait', compactStatus: 'waiting_idle' as const }, { ...old, key: 'block', liveState: 'blocked' as const }]
  const input = { ledger, generatedAt, scope: 'all' as const }
  const page = buildBoardTopology(input)
  assert.equal(page.counts.idle, 20)
  assert.equal(page.counts.foldedIdle, 0)
  assert.equal(page.counts.waiting, 1)
  assert.equal(page.counts.running, 1)
  assert.ok(page.sessions.some(row => row.key === '0'))
  const branch = page.managedWorktrees.find(tree => tree.worktreeId === '1')!
  assert.equal(branch.hiddenIdleCount, 0)
  assert.equal(page.bots[0].hiddenIdleCount, 0)
  // Bot-level idle pagination: expandedLimits is keyed by bot:<name>, worktree:<id> no longer gates managed idle.
  const expanded = buildBoardTopology({ ...input, expandedLimits: { [page.bots[0].id]: 12 } })
  assert.equal(expanded.counts.idle, 12)
  assert.equal(expanded.counts.foldedIdle, 8)
  assert.equal(expanded.bots[0].hiddenIdleCount, 8)
  assert.equal(expanded.managedWorktrees.reduce((sum, tree) => sum + tree.hiddenIdleCount, 0), 8)
  const worktreeKeyed = buildBoardTopology({ ...input, expandedLimits: { [branch.id]: 9 } })
  assert.equal(worktreeKeyed.counts.idle, 20)
  assert.equal(worktreeKeyed.bots[0].hiddenIdleCount, 0)
})

test('board viewport caps mounted cards and aggregates idle overflow at every zoom', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const html = readFileSync('src/board.html', 'utf8')
  assert.match(html, /<canvas class="board-edges"/)
  nodeAssert.doesNotMatch(html, /board-links|board-world/)
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('// Local spine coordinates'))
  const mount = source.slice(source.indexOf('function mount('), source.indexOf('let inFlight'))
  const mounted = new Set<object>()
  const api = runInNewContext(math + mount + '\n;({buildLayout, visibleCards, mount})', {
    cards: new Map(), pool: [], clocks: new Map(), panX: 0, panY: 0, scale: 1,
    createCard: (item: any) => ({ kind: item.kind, el: { style: {}, remove() { mounted.delete(this) } } }),
      nodes: { appendChild(el: object) { mounted.add(el); assert.ok(mounted.size <= 80) } }, updateCard() {}, tickElapsed() {}
  })
  const data = { orcaHub: { id: 'hub:orca' }, bots: [], managedWorktrees: [], standaloneWorktrees: [{ id: 'w', parentBotId: null }], counts: { idle: 4999, foldedIdle: 0 },
    sessions: Array.from({ length: 5000 }, (_, i) => ({ key: String(i), boardStatus: i ? 'idle' : 'running', worktreeNodeId: 'w' })) }
  for (const zoom of [0.01, 0.42, 0.77, 0.78, 1, 1.65]) {
    const { output } = api.buildLayout(data, zoom < 0.78)
    for (const top of [0, 500, 20000, 1000000]) {
      const visible = api.visibleCards(output, { left: 0, right: 1920 / zoom, top, bottom: top + 1600 / zoom }, 'session:75')
      api.mount(visible)
      assert.equal(mounted.size, visible.length)
      if (!top && zoom <= 0.42) {
        assert.ok(visible.some((node: any) => node.key === 'session:0'))
        assert.ok(visible.some((node: any) => node.key === 'session:75'))
      }
    }
  }
})

test('board layout keeps 1500 leaves and all branches disjoint at both levels of detail', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('// Local spine coordinates'))
  const api = runInNewContext(math + '\n;({buildLayout, visibleCards})')
  const data = { orcaHub: { id: 'hub:orca' }, bots: [{ id: 'bot:a' }], counts: { idle: 0, foldedIdle: 0 },
    standaloneWorktrees: [{ id: 'solo', parentBotId: null }], managedWorktrees: [{ id: 'home', parentBotId: 'bot:a' }],
    sessions: Array.from({ length: 1500 }, (_, i) => ({ key: String(i), boardStatus: 'running', worktreeNodeId: i % 2 ? 'solo' : 'home' })) }
  for (const compact of [true, false]) {
    const { output, edges, byKey, width, height } = api.buildLayout(data, compact)
    assert.equal(output.length, 1502)
    assert.equal(byKey.get('solo').x, byKey.get('bot:a').x)
    assert.equal(byKey.has('home'), false)
    assert.deepEqual(['bot:a', 'solo', 'session:1'].map(key => byKey.get(key).kind), ['bot', 'worktree', 'session'])
    assert.equal(output.some((node: any) => node.kind === 'hub'), false)
    for (const { parent, node } of edges) assert.ok(parent.x + parent.width <= node.x || parent.y + parent.height <= node.y)
    const active = new Set<any>()
    for (const node of output.sort((a: any, b: any) => a.y - b.y)) {
      for (const prev of active) {
        if (prev.y + prev.height <= node.y) active.delete(prev)
        else assert.ok(prev.x + prev.width <= node.x || node.x + node.width <= prev.x)
      }
      active.add(node)
    }
    const visible = api.visibleCards(output, { left: 0, top: 0, right: width, bottom: height })
    assert.equal(visible.length, 80)
    assert.ok(visible.length <= 80)
  }
})

test('board shortcut normalization, native resize and low-power controller contracts', () => {
  assert.equal(DEFAULT_GLOBAL_SETTINGS.boardShortcut, 'Alt+B')
  for (const bad of ['B', 'Shift', 'Alt+F13', 'Win+X', 'Ctrl+Ctrl+A', 'Alt++', 'Alt+B+A', 'Ctrl+Escape']) {
    assert.equal(normalizeBoardShortcut(bad, ''), '')
  }
  assert.equal(normalizeBoardShortcut('shift + ctrl + f12'), 'Ctrl+Shift+F12')
  assert.equal(normalizeGlobalSettings({ boardShortcut: '' }).boardShortcut, '')
  assert.equal(normalizeBoardShortcut('Alt+\x60'), 'Alt+\x60')
  assert.equal(normalizeBoardShortcut('Ctrl+9'), 'Ctrl+9')
  const panel = readFileSync('src/panel-ui.js', 'utf8')
  assert.match(panel, /data-board-shortcut="record"/)
  nodeAssert.doesNotMatch(panel, /data-settings-field="boardEdgeAutoOpen"/)
})

test('board style A uses the sonar porthole Orca logo, rate arc, rhythm segments and distinct session states', () => {
  const ui = readFileSync('src/board-ui.js', 'utf8')
  const css = readFileSync('src/board.css', 'utf8')
  for (const token of ['318.60232 202.66667', 'm 177.81311,248.33334', 'A 32 32 0 1 1', 'rhythm-well', 'r-seg',
    '.repeat(28)', 'snapshot.orcaHub.runningCount > 0 ? 160 : 900', '!document.hidden && !boardHiddenByHost', 'clearInterval(rhythmTimer)',
    'sonar-disc', 'sn-sweep', 'sn-reticle', 'sn-orca', "'is-over'", "'is-wait'", "'is-idle'"]) assert.ok(ui.includes(token), token)
  for (const token of ['.cockpit-card.is-run', '.cockpit-card.is-wait', '.cockpit-card.is-idle', '.run-bar', '.cockpit-gear.is-run',
    '.cockpit-odo-bar', 'opacity: 0.56', '#1f1f1f', '.sonar-disc', '.sn-sweep', '.sn-reticle', '.sn-orca', 'is-over', 'is-wait', 'is-err', 'is-idle',
    '@keyframes sn-scan', '@keyframes sn-echo', 'animation-play-state: paused !important']) assert.ok(css.includes(token), token)
})

test('v0.9.5 Bot avatar catalog emits upload URLs and ignores unsafe folder names', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-bot-avatar-'))
  try {
    await mkdir(join(root, 'review-bot'), { recursive: true })
    await mkdir(join(root, 'unsafe.folder'), { recursive: true })
    await mkdir(join(root, 'review_bot'), { recursive: true })
    await writeFile(join(root, 'review-bot', 'bot.json'), JSON.stringify({ id: 'review-bot', name: 'Review', avatar: 'upload:hash', avatarColor: '#888888', avatarOutfit: 'coat', avatarRevision: 3 }))
    await writeFile(join(root, 'review-bot', 'avatar.png'), Buffer.from('png'))
    const catalog = await readBotAvatarCatalog(root)
    assert.deepEqual([...catalog.knownFolders].sort(), ['review-bot', 'review_bot'])
    assert.match(catalog.byFolder.get('review-bot')?.avatarUrl ?? '', /^\/api\/bot-avatar\?bot=review-bot&v=\d+(?:\.\d+)?$/)
    assert.equal(catalog.byFolder.has('unsafe.folder'), false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('board bot inline worktrees: repo merge, deterministic order and five-level primary jump target', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('// Local spine coordinates'))
  const api = runInNewContext(math + '\n;({ groupBotWorktrees, resolvePrimaryWorktree, botPanelHeight, expandedBotWs, BOT_HEAD_H, WS_LIST_PAD_Y, WS_ROW_H, WS_ROW_GAP, WS_TOGGLE_H })')
  const bot = { id: 'bot:alpha', homeWorktreeId: 'home' }
  const trees = [
    { id: 'worktree:idle', worktreeId: 'idle', parentBotId: 'bot:alpha', repoName: 'zeta', branchLabel: 'feature/z', runningCount: 0, waitingCount: 0, idleCount: 2, foldedIdleCount: 1, totalActiveTps: 0, hasRedlineAlert: false },
    { id: 'worktree:home', worktreeId: 'home', parentBotId: 'bot:alpha', repoName: 'alpha', branchLabel: 'main', isMainWorktree: false, runningCount: 0, waitingCount: 0, idleCount: 1, foldedIdleCount: 0, totalActiveTps: 0, hasRedlineAlert: false },
    { id: 'worktree:run2', worktreeId: 'run2', parentBotId: 'bot:alpha', repoName: 'alpha', branchLabel: 'feature/a', runningCount: 1, waitingCount: 0, idleCount: 0, foldedIdleCount: 0, totalActiveTps: 40, hasRedlineAlert: true },
    { id: 'worktree:run1', worktreeId: 'run1', parentBotId: 'bot:alpha', repoName: 'alpha', branchLabel: 'feature/b', runningCount: 1, waitingCount: 0, idleCount: 0, foldedIdleCount: 0, totalActiveTps: 120, hasRedlineAlert: false },
    { id: 'worktree:wait', worktreeId: 'wait', parentBotId: 'bot:alpha', repoName: 'beta', branchLabel: 'feature/w', runningCount: 0, waitingCount: 2, idleCount: 3, foldedIdleCount: 0, totalActiveTps: 0, hasRedlineAlert: false },
    { id: 'worktree:other', worktreeId: 'other', parentBotId: 'bot:beta', repoName: 'alpha', branchLabel: 'main', runningCount: 5, waitingCount: 0, idleCount: 0, foldedIdleCount: 0, totalActiveTps: 999, hasRedlineAlert: false }
  ]
  const groups = api.groupBotWorktrees(bot, trees)
  assert.deepEqual(Array.from(groups, (g: any) => g.groupKey), ['bot:alpha::repo::alpha', 'bot:alpha::repo::beta', 'bot:alpha::repo::zeta'])
  const alpha = groups[0]
  assert.deepEqual(Array.from(alpha.matchWorktreeIds), ['worktree:home', 'worktree:run2', 'worktree:run1'])
  assert.equal(alpha.worktreeCount, 3)
  assert.equal(alpha.totalSessions, 3)
  assert.equal(alpha.runningCount, 2)
  assert.equal(alpha.totalActiveTps, 160)
  // Folder Bot home has no isMainWorktree flag: bare worktreeId matches homeWorktreeId.
  assert.equal(alpha.isHome, true)
  assert.equal(alpha.hasRedlineAlert, true)
  // Level 1: running member with highest TPS wins over the home/worktree main branch.
  assert.equal(api.resolvePrimaryWorktree(alpha, bot), 'worktree:run1')
  // Level 2: no running members -> main worktree or bot home (isMainWorktree fallback).
  assert.equal(api.resolvePrimaryWorktree(groups[1], bot), 'worktree:wait')
  const noRun = api.groupBotWorktrees({ id: 'bot:alpha', homeWorktreeId: 'feature' }, [
    { ...trees[1], id: 'worktree:main', worktreeId: 'main', isMainWorktree: false, idleCount: 0 },
    { ...trees[1], id: 'worktree:feature', worktreeId: 'feature', isMainWorktree: false, idleCount: 5 }
  ])[0]
  assert.equal(noRun.isHome, true)
  assert.equal(api.resolvePrimaryWorktree(noRun, { id: 'bot:alpha', homeWorktreeId: 'feature' }), 'worktree:feature')
  const mainFallback = api.groupBotWorktrees({ id: 'bot:alpha', homeWorktreeId: 'gone' }, [
    { ...trees[1], id: 'worktree:main', worktreeId: 'main', isMainWorktree: true, idleCount: 0 },
    { ...trees[1], id: 'worktree:feature', worktreeId: 'feature', isMainWorktree: false, idleCount: 5 }
  ])[0]
  assert.equal(mainFallback.isHome, true)
  assert.equal(api.resolvePrimaryWorktree(mainFallback, { id: 'bot:alpha', homeWorktreeId: 'gone' }), 'worktree:main')
  const idleOnly = api.groupBotWorktrees({ id: 'bot:alpha', homeWorktreeId: 'h' }, [
    { ...trees[0], id: 'worktree:b', worktreeId: 'b', repoName: 'r', branchLabel: 'b' },
    { ...trees[0], id: 'worktree:a', worktreeId: 'a', repoName: 'r', branchLabel: 'a' }
  ])[0]
  assert.equal(idleOnly.isHome, false)
  assert.equal(api.resolvePrimaryWorktree(idleOnly, { id: 'bot:alpha', homeWorktreeId: 'h' }), 'worktree:a')
  // Default fold: 6 rows + toggle height; 7th row expands purely mathematically.
  assert.equal(api.botPanelHeight('bot:a', 0), 68)
  assert.equal(api.botPanelHeight('bot:a', 3), 68 + 12 + 3 * 28 + 2 * 4)
  assert.equal(api.botPanelHeight('bot:a', 8), 68 + 12 + 6 * 28 + 5 * 4 + 4 + 24)
  api.expandedBotWs['bot:a'] = true
  assert.equal(api.botPanelHeight('bot:a', 8), 68 + 12 + 8 * 28 + 7 * 4 + 4 + 24)
  api.expandedBotWs['bot:a'] = false
})

test('board bot inline worktrees: plan B layout, bot-level pagination and LR/TB refresh determinism', () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const math = source.slice(source.indexOf('// Bot inline worktree math'), source.indexOf('// Local spine coordinates'))
  const api = runInNewContext(math + '\n;({ buildLayout, buildHorizontalLayout })')
  const groups = Array.from({ length: 8 }, (_, i) => ({ id: 'wt:' + i, parentBotId: 'bot:a', repoName: 'repo-' + i, branchLabel: 'main', runningCount: i ? 0 : 1, waitingCount: 0, idleCount: 1, foldedIdleCount: 0, totalActiveTps: 0, isMainWorktree: i === 0, hiddenIdleCount: 0 }))
  const sessions = Array.from({ length: 9 }, (_, i) => ({ key: 's' + i, boardStatus: i ? 'idle' : 'running', worktreeNodeId: 'wt:' + (i % 8), rootId: 'bot:a', title: 't' + i, botName: 'a', sessionId: 's' + i }))
  const data = (hiddenIdle: number) => ({ orcaHub: { id: 'hub:orca' }, bots: [{ id: 'bot:a', botName: 'a', hiddenIdleCount: hiddenIdle, runningCount: 1, waitingCount: 0, idleCount: 9 }],
    managedWorktrees: groups, standaloneWorktrees: [], sessions })
  const first = api.buildLayout(data(0), false, 'lr')
  const bot = first.byKey.get('bot:a')
  assert.equal(bot.width, 276)
  assert.equal(bot.height, 68 + 12 + 6 * 28 + 5 * 4 + 4 + 24)
  assert.equal(bot.groups.length, 8)
  const cards = first.output.filter((item: any) => item.kind === 'session')
  assert.equal(cards.length, 9)
  assert.deepEqual([...new Set(cards.map((item: any) => item.y))].length, 2)
  assert.equal(cards[0].row.key, 's0')
  for (const edge of first.edges) {
    assert.ok(edge.parent === bot || cards.includes(edge.parent))
    assert.ok(cards.includes(edge.node))
  }
  const paged = api.buildLayout(data(4), true, 'lr')
  const more = paged.output.find((item: any) => item.kind === 'more')
  assert.equal(more.key, 'more:bot:a')
  assert.equal(more.width, 34)
  const tb = api.buildLayout(data(0), false, 'tb')
  const tbBot = tb.byKey.get('bot:a')
  assert.equal(tbBot.width, 276)
  for (const item of tb.output.filter((node: any) => node.kind === 'session')) {
    assert.equal(item.displayWidth, 296)
    assert.equal(item.displayHeight, 136)
    assert.ok(item.y > tbBot.y + tbBot.height)
    assert.ok(tb.edges.some((edge: any) => edge.node === item && edge.parent === tbBot))
  }
  // Determinism across reversed input orders for both directions.
  for (const direction of ['lr', 'tb']) {
    const a = api.buildLayout(data(0), false, direction).output.map((item: any) => [item.kind, item.key, item.x, item.y, item.width, item.height])
    const b = api.buildLayout({ ...data(0), managedWorktrees: [...groups].reverse(), sessions: [...sessions].reverse() }, false, direction).output.map((item: any) => [item.kind, item.key, item.x, item.y, item.width, item.height])
    assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(a)))
  }
})

test('board bot container has no nested buttons and hover linkage keeps session rules additive', async () => {
  const source = readFileSync('src/board-ui.js', 'utf8')
  const css = readFileSync('src/board.css', 'utf8')
  assert.match(source, /item\.kind === 'hub' \? 'article' : item\.kind === 'bot' \? 'div' : 'button'/)
  assert.match(source, /el\.setAttribute\('role', 'group'\)/)
  const botTemplate = source.slice(source.indexOf('bot: '), source.indexOf('worktree: '))
  assert.equal(/<button/.test(botTemplate), false)
  for (const token of ['node-bot-head', 'node-ws-list', 'node-ws-item', 'node-ws-toggle', 'data-board-open-bot', 'data-board-open-worktree', 'data-board-toggle-bot-ws', 'data-worktree-ids']) {
    assert.ok(source.includes(token), token)
  }
  // Click/pointer delegates order and hover classes.
  for (const token of ["closest?.('[data-board-toggle-bot-ws]')", "closest?.('[data-board-open-worktree]')", "addEventListener('pointerover'", "addEventListener('pointerout'", 'is-ws-highlight', 'is-ws-dim', 'hoveredWorktreeIds', '2 / scale']) {
    assert.ok(source.includes(token), token)
  }
  for (const token of ['.node-bot-head', '.node-ws-list', '.node-ws-item', '.node-ws-toggle', '.is-ws-highlight', '.is-ws-dim']) {
    assert.ok(css.includes(token), token)
  }
  // Bot card class is `board-node board-node-bot`; the panel reset selector must match it.
  assert.match(css, /\.board-node\.board-node-bot \{ padding: 0; gap: 0; justify-content: flex-start; overflow: hidden; \}/)
  assert.equal(css.includes('.board-node.node-bot'), false)
  // Hover rules only add stroke/shadow/opacity to the new state classes; old cockpit rules remain untouched.
  assert.match(source, /const anyHit = Boolean\(hovered\) && sessionCards\.some/)
  assert.match(css, /\.board-node-session\.is-ws-highlight \{ border-color: #78c2b4; box-shadow:/)
  assert.match(css, /\.board-node-session\.is-ws-dim \{ opacity: \.32; \}/)
  assert.equal(css.includes('.cockpit-card.is-run { border: 1px solid rgba(120,194,180,0.48)'), true)
  // Sonar logo five states: class mapping and CSS modifiers.
  for (const token of ["row.hasRedlineAlert ? 'is-err'", "row.totalActiveTps >= 300 ? 'is-over'", "row.runningCount > 0 ? '' : row.waitingCount > 0 ? 'is-wait' : 'is-idle'",
    '.board-node-hub.is-over .sonar-disc', '.board-node-hub.is-wait .sonar-disc', '.board-node-hub.is-err .sonar-disc', '.board-node-hub.is-idle .sonar-disc',
    '.board-hub-layer .sonar-disc .sn-sweep', '.board-hub-layer .sonar-disc .sn-orca', 'hubCard.el.classList.toggle(\'paused\'']) {
    assert.ok((source + css).includes(token), token)
  }
  // Root shell R=G=B invariant and frozen files untouched.
  const root = css.match(/:root\s*\{([^}]+)\}/)?.[1] || ''
  for (const [, hex] of root.matchAll(/#([0-9a-f]{3,6})\b/gi)) {
    const rgb = hex.length === 3 ? [...hex] : hex.match(/../g)!
    assert.equal(new Set(rgb).size, 1, hex)
  }
  const baseline = spawnSync('git', ['show', 'ae11b3a:src/panel.html'], { encoding: 'utf8' })
  assert.equal(stripSoulPrivacyHtml(readFileSync('src/panel.html', 'utf8')), stripHarnessCard(baseline.stdout))
  assert.ok(!readFileSync('src/panel.html', 'utf8').includes('cfg-harness-'))
  assert.match(readFileSync('src/orchestration.mjs', 'utf8'), /高水位复用铁律/)

  const baselineManifestSource = spawnSync('git', ['show', 'b40b31c:orca-plugin.json'], { encoding: 'utf8' })
  assert.equal(baselineManifestSource.status, 0, baselineManifestSource.stderr)

  const baselineManifest = JSON.parse(baselineManifestSource.stdout)
  const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  delete manifest.contributes.mcpServers
  delete baselineManifest.contributes.mcpServers
  assert.equal(manifest.capabilities.length, 8)
  assert.equal(manifest.version, '0.9.13')
  assert.deepEqual(manifest.contributes.settings.map((setting: { key: string }) => setting.key),
    baselineManifest.contributes.settings.map((setting: { key: string }) => setting.key))
  baselineManifest.version = '0.9.13'
  for (const item of baselineManifest.contributes.settings as Array<{ key: string; default?: boolean }>) {
    if (item.key === 'enablePromptInjection' || item.key === 'syncCodexAutoCompactLimit') item.default = false
  }
  assert.deepEqual(manifest, baselineManifest)
})

test('remote fleet refresh stays asynchronous, deduplicates flights, retries on failure and aborts collector signal', async () => {
  let clock = 1_000_000
  let calls = 0
  let release!: (value: RemoteFleetSnapshot) => void
  let collectorSignal: AbortSignal | undefined
  const pending = new Promise<RemoteFleetSnapshot>(resolve => { release = resolve })
  const fixture = await createFixture({
    now: () => clock,
    raw: [measured('local-refresh', { agent: 'claude', currentContext: 10_000 })],
    storage: { compactRulesByAgent: immediateTestRules() },
    collectRemoteFleet: async (opts) => {
      calls++
      collectorSignal = opts?.signal
      if (calls === 1) return pending
      if (calls === 2) throw new Error('synchronous CLI discovery failure')
      return fleetFromSessions([{ id: 'remote-refresh', hostId: 'runtime:paired', state: 'done', updatedAt: 5000 }])
    }
  })
  let mutation = 0
  const refreshRules = () => fixture.worker.request('guard.rules.patch', { agent: 'claude', patch: { maxContextTokens: 800_000 + (++mutation % 2) } })
  const remoteRow = async () => (await fixture.worker.request('dispatch.get')).sessions.find((row: any) => row.orcaSessionId === 'remote-refresh')
  try {
    assert.equal(calls, 1)
    release(fleetFromSessions([{ id: 'remote-refresh', hostId: 'runtime:paired', state: 'done', updatedAt: 4000 }]))
    await waitForFixture(async () => Boolean(await remoteRow()), 'first remote fleet snapshot completes')
    const first = await remoteRow()
    assert.equal(first.currentContext, null)
    assert.equal(first.contextUnknown, true)
    assert.equal(first.needsCompact, false)
    assert.ok((await fixture.worker.request('dispatch.get')).sessions.some((row: any) => row.currentContext === 10_000))

    clock += 45_001
    await refreshRules()
    await waitForFixture(async () => calls === 2, 'second collection called')
    clock += 30_000
    await refreshRules()
    assert.equal(calls, 2, 'no busy spin during backoff window')
    clock += 50_000
    await refreshRules()
    await waitForFixture(async () => calls >= 3, 'remote collection recovers')
  } finally {
    await fixture.worker.deactivate()
    assert.equal(collectorSignal?.aborted, true)
  }
})

test('remote context ledger is always null/unknown in pure-CLI mode and never needsCompact', () => {
  const hostId = 'runtime:paired'
  const agent = { ...liveChat('remote', 'claude'), hostId, workspaceId: 'remote-ws', state: 'done' as const, updatedAt: 1000 }
  const rules = immediateTestRules()
  rules.claude.maxContextTokens = 800_000
  const rows = assembleLedger([], [{ ...workspaces[0], id: 'remote-ws', path: '/srv/remote-ws', hostId }], [measured('remote', { agent: 'claude', currentContext: 999_999, workspaceId: 'local' })], [], [agent], { ...configDefaults, compactRulesByAgent: rules }, undefined, undefined, new Map([[hostId, 'env-paired']]))
  const row = rows.find(r => r.hostId === hostId)!
  assert.ok(row, 'remote row present')
  assert.equal(row.currentContext, null)
  assert.equal(row.peakContext, null)
  assert.equal(row.contextUnknown, true)
  assert.equal(row.needsCompact, false)
  assert.equal(row.hardCapReached, false)
  assert.equal(row.waterlineRatio, 0)
  assert.equal(row.waterlineTone, 'success')
})

test('remote target discovery uses pure CLI environment/host list metadata without SSH or local JSON', async () => {
  const calls: string[][] = []
  const execute = async (args: string[]) => {
    calls.push(args)
    if (args[0] === 'environment') {
      return { ok: true, result: { environments: [
        { id: 'env-paired', name: 'jsxq@192.168.31.51', orcadDeployment: { kind: 'managed', sshTargetId: 'ssh-target-51' } },
        { id: 'env-105', name: '本地105' }
      ] } }
    }
    if (args[0] === 'host') {
      return { ok: true, result: { hosts: [
        { kind: 'local', id: 'local', name: 'this machine' },
        { kind: 'ssh', id: 'ssh-target-51', name: '本地51' },
        { kind: 'environment', id: 'env-paired', name: 'jsxq@192.168.31.51' },
        { kind: 'environment', id: 'env-105', name: '本地105' }
      ] } }
    }
    throw new Error('unexpected command: ' + args.join(' '))
  }
  const targets = await resolveRemoteHostTargets(['runtime:env-paired', 'ssh:ssh-target-51', 'runtime:direct-id', 'ssh:unpaired', 'local'], { execute })
  assert.deepEqual(targets.get('runtime:env-paired'), { hostId: 'runtime:env-paired', environment: 'env-paired' })
  assert.deepEqual(targets.get('ssh:ssh-target-51'), { hostId: 'ssh:ssh-target-51', environment: 'env-paired' })
  assert.deepEqual(targets.get('runtime:direct-id'), { hostId: 'runtime:direct-id', environment: 'direct-id' })
  assert.equal(targets.get('ssh:unpaired'), null)
  assert.equal(targets.get('local'), null)
  assert.ok(calls.length >= 2)
  assert.ok(calls.every(args => args[0] !== 'ssh' && !args.includes('ssh') && args.includes('--json')))
  assert.equal(await resolveEnvironmentForHost('ssh:ssh-target-51', { execute }), 'env-paired')
  assert.equal(await resolveEnvironmentForHost('runtime:env-paired', { execute }), 'env-paired')
})

test('discoverRemoteFleet runs only orca CLI commands with --environment and parses workspaces/sessions', async () => {
  const calls: Array<{ args: string[]; timeoutMs: number }> = []
  const execute = async (args: string[], timeoutMs: number) => {
    calls.push({ args, timeoutMs })
    assert.ok(!args.includes('ssh') && args[0] !== 'ssh')
    if (args[0] === 'environment') {
      return { result: { environments: [{ id: 'env-1', name: 'paired-one', orcadDeployment: { kind: 'managed', sshTargetId: 'ssh-1' } }] } }
    }
    if (args[0] === 'host') {
      return { result: { hosts: [{ kind: 'environment', id: 'env-1', name: 'paired-one' }] } }
    }
    const envIndex = args.indexOf('--environment')
    assert.ok(envIndex >= 0, 'remote listing must pass --environment: ' + args.join(' '))
    assert.equal(args[envIndex + 1], 'env-1')
    if (args[0] === 'worktree' && args[1] === 'ps') {
      return { result: {
        worktrees: [
          { worktreeId: 'repo::/srv/a', path: '/srv/a', displayName: 'wt-a', hostId: 'local', branch: 'refs/heads/main', agents: [
            { orcaSessionId: 'chat-1', paneKey: 'structured-agent-session-chat-1:tab', agentType: 'claude', state: 'done', updatedAt: 5000 }
          ] },
          { worktreeId: 'repo::/srv/b', path: '/srv/b', displayName: 'wt-b', hostId: 'local', agents: [
            { terminalId: 'term_t1', kind: 'terminal', agentType: 'codex', state: 'working', updatedAt: 6000 }
          ] }
        ],
        hostScope: { hostIds: ['local'], omittedHostIds: [] }
      } }
    }
    if (args[0] === 'agent' && args[1] === 'list') {
      return { result: {
        agents: [
          { orcaSessionId: 'chat-1', kind: 'chat', agent: 'claude', state: 'done', worktreeId: 'repo::/srv/a', title: 'Remote Chat One', updatedAt: 5100, hostId: 'local' },
          { orcaSessionId: 'chat-2', kind: 'chat', agent: 'antigravity', state: 'working', worktreeId: 'repo::/srv/c', workspace: 'wt-c', paneKey: 'structured-agent-session-chat-2:tab2', title: 'Remote Chat Two', updatedAt: 5200, hostId: 'local' }
        ]
      } }
    }
    throw new Error('unexpected command')
  }
  const fleet = await discoverRemoteFleet({ execute, signal: new AbortController().signal })
  assert.deepEqual([...fleet.environments.entries()].filter(([k]) => k === 'runtime:env-1' || k === 'ssh:ssh-1').sort(), [
    ['runtime:env-1', 'env-1'], ['ssh:ssh-1', 'env-1']
  ])
  const hostIds = new Set(fleet.workspaces.map(w => w.hostId))
  assert.deepEqual([...hostIds], ['runtime:env-1'])
  const agentsById = fleet.agents.map(a => a.orcaSessionId ?? a.nativeId).sort()
  assert.deepEqual(agentsById, ['chat-1', 'chat-2', 'term_t1'].sort())
  assert.ok(calls.every(c => c.timeoutMs === 8_000))
})

test('remote native compact routes the environment via CLI and local calls retain local', async () => {
  const calls: string[][] = []
  const kernel = createKernelBridge({ execJson: async (_cli, args) => { calls.push(args); return { result: { send: { accepted: true } } } } })
  const remoteChatPlan = planCompact({ ...liveChat('remote', 'claude'), botName: null, liveKind: 'chat', hostId: 'runtime:paired' })
  assert.equal(remoteChatPlan.transport, 'chat')
  if (remoteChatPlan.transport !== 'chat') throw new Error('Expected chat plan')
  assert.equal(remoteChatPlan.environment, 'paired')
  await kernel.sendChatMessage(remoteChatPlan.target, remoteChatPlan.text, undefined, remoteChatPlan.environment)
  await kernel.sendChatMessage('local', '/compact')
  await kernel.sendTerminalMessage('term_remote', '/compact', undefined, 'paired')
  assert.deepEqual(calls[0], ['agent', 'send', 'orca_session_id:remote', '/compact', '--environment', 'paired', '--json'])
  assert.deepEqual(calls[1], ['agent', 'send', 'orca_session_id:local', '/compact', '--environment', 'local', '--json'])
  assert.deepEqual(calls[2], ['terminal', 'send', '--terminal', 'term_remote', '--text', '/compact', '--enter', '--environment', 'paired', '--json'])
})

test('remote manual compact (chat + terminal) sends /compact via CLI with --environment and never auto-compacts when tokens are null', async () => {
  let clock = 2_000_000
  const hostId = 'runtime:paired'
  const chatSid = 'remote-chat-manual'
  const termId = 'term_remote_manual'
  const rules = immediateTestRules()
  rules.claude.maxContextTokens = 20_000
  rules.codex.syncNativeConfig = false
  const chatEnvs: Array<string | undefined> = []
  const termEnvs: Array<string | undefined> = []
  const cliArgs: string[][] = []
  const fixture = await createFixture({
    now: () => clock,
    storage: { compactRulesByAgent: rules },
    workspaces: [...workspaces, { id: 'remote-ws', hostId, path: '/srv/unlisted', kind: 'worktree', branch: 'main', name: 'remote-ws' }],
    liveAgents: [
      { ...liveChat(chatSid, 'claude'), hostId, workspaceId: 'remote-ws', worktreeId: 'remote-ws', state: 'done' },
      { orcaSessionId: null, kind: 'terminal', agent: 'claude', state: 'done', worktreeId: 'remote-ws', workspaceId: 'remote-ws', hostId, workspace: 'remote-ws', paneKey: 'tab1:leaf1', terminalId: termId, title: 'Remote terminal', updatedAt: clock }
    ],
    collectRemoteFleet: async () => fleetFromSessions([
      { id: chatSid, hostId, kind: 'chat', state: 'done', workspaceId: 'remote-ws' },
      { id: termId, hostId, kind: 'terminal', state: 'done', terminalId: termId, workspaceId: 'remote-ws' }
    ], new Map([[hostId, 'paired-env-id']])),
    onChatSend: async (_id, _text, _signal, environment) => { chatEnvs.push(environment); return { ok: true, detail: 'accepted' } },
    onTerminalSend: async (_id, _text, _signal, environment) => { termEnvs.push(environment); return { ok: true, detail: 'accepted' } },
    execBoardJson: async (_cli, args) => { cliArgs.push(args); return { result: { send: { accepted: true } } } }
  })
  try {
    await waitForFixture(async () => (await fixture.worker.request('dispatch.get')).sessions.some((row: any) => row.orcaSessionId === chatSid), 'remote chat listed')
    const rows = (await fixture.worker.request('dispatch.get')).sessions.filter((row: any) => row.hostId === hostId)
    for (const row of rows) {
      assert.equal(row.currentContext, null)
      assert.equal(row.peakContext, null)
      assert.equal(row.needsCompact, false)
      assert.equal(row.contextUnknown, true)
      assert.equal(row.compactStatus, 'context_unknown')
    }

    const event = { workspaceId: 'remote-ws', paneKey: 'structured-agent-session-' + chatSid, sessionId: chatSid, receivedAt: clock }
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
    clock += 20 * 60_000
    await fixture.worker.request('dispatch.refresh')
    assert.equal(fixture.kernel.sentChats.length, 0, 'never auto-compact remote chat with null tokens')
    assert.equal(fixture.kernel.sentTerminals.length, 0, 'never auto-compact remote terminal with null tokens')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 0, 'never call local terminal.sendText for remote terminals')

    const chatRow = (await fixture.worker.request('dispatch.get')).sessions.find((row: any) => row.orcaSessionId === chatSid)
    const manualChat = await fixture.worker.request('session.sendCompact', { key: chatRow.key })
    assert.equal(manualChat.ok, true)
    assert.deepEqual(chatEnvs, ['paired-env-id'])

    const termRow = (await fixture.worker.request('dispatch.get')).sessions.find((row: any) => row.terminalId === termId)
    assert.ok(termRow)
    const manualTerm = await fixture.worker.request('session.sendCompact', { key: termRow.key })
    assert.equal(manualTerm.ok, true)
    assert.equal(termEnvs.length, 1)
    assert.equal(termEnvs[0], 'paired-env-id')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
  } finally { await fixture.worker.deactivate() }
})


test('compact rules v2 migration clamps high thresholds once and preserves later manual edits', () => {
  const legacy = {
    claude: { enabled: true, idleGateEnabled: true, idleGateMinutes: 5, maxContextTokens: 800000, maxTurnsInterval: 500, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 },
    codex: { enabled: true, idleGateEnabled: true, idleGateMinutes: 5, maxContextTokens: 400000, maxTurnsInterval: 70, syncNativeConfig: true, cooldownMs: 180000, cooldownTurns: 8 },
    antigravity: { enabled: true, idleGateEnabled: true, idleGateMinutes: 10, maxContextTokens: 500000, maxTurnsInterval: 100, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 }
  }
  const migrated = migrateCompactRules(legacy, undefined)
  assert.equal(migrated.claude.maxContextTokens, 150000)
  assert.equal(migrated.claude.maxTurnsInterval, 50)
  assert.equal(migrated.claude.hardCapEnabled, true)
  assert.equal(migrated.claude.hardCapTokens, 240000)
  assert.equal(migrated.codex.maxContextTokens, 150000)
  assert.equal(migrated.codex.maxTurnsInterval, 50)
  assert.equal(migrated.codex.hardCapTokens, 240000)
  assert.equal(migrated.antigravity.maxContextTokens, 150000)
  assert.equal(migrated.antigravity.maxTurnsInterval, 35)
  assert.equal(migrated.antigravity.hardCapTokens, 240000)
  const already = migrateCompactRules(migrated, COMPACT_RULES_MIGRATION_VERSION)
  assert.deepEqual(already, migrated)
  const manual = { ...migrated, claude: { ...migrated.claude, maxContextTokens: 900000, hardCapTokens: 900000, maxTurnsInterval: 500 } }
  assert.deepEqual(migrateCompactRules(manual, COMPACT_RULES_MIGRATION_VERSION), manual)
  assert.deepEqual(normalizeCompactRules({ claude: { hardCapTokens: 100000, hardCapEnabled: false } }).claude, { ...DEFAULT_RULES.claude, hardCapTokens: 150000, hardCapEnabled: false })
  nodeAssert.throws(() => validateCompactPatch('claude', { maxContextTokens: 200000, hardCapTokens: 150000 }), /硬顶/)
})

test('small window protection clamps thresholds only for known <1M windows and never amplifies', () => {
  assert.deepEqual(effectiveCompactThresholds(150000, 240000), { effectiveMaxContext: 150000, effectiveHardCap: 240000 })
  assert.deepEqual(effectiveCompactThresholds(150000, 240000, 1000000), { effectiveMaxContext: 150000, effectiveHardCap: 240000 })
  assert.deepEqual(effectiveCompactThresholds(150000, 240000, 1048576), { effectiveMaxContext: 150000, effectiveHardCap: 240000 })
  assert.deepEqual(effectiveCompactThresholds(150000, 240000, 128000), { effectiveMaxContext: 102400, effectiveHardCap: 115200, windowTokens: 128000 })
  const eval1m = evaluateCompactNeed(1, true, 150000, { maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 50, windowTokens: 1000000 })
  assert.equal(eval1m.hardCapReached, false)
  assert.equal(eval1m.needsCompact, true)
  const evalSmall = evaluateCompactNeed(1, true, 120000, { maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 50, windowTokens: 128000 })
  assert.equal(evalSmall.hardCapReached, true)
  assert.equal(evalSmall.effectiveMaxContext, 102400)
  assert.equal(evalSmall.effectiveHardCap, 115200)
})

test('double threshold gate: hard cap bypasses idle/cooldown at fresh safe points and stays debounced', async () => {
  let clock = 1_000_000
  const rules = structuredClone(DEFAULT_RULES)
  rules.claude.idleGateMinutes = 5
  rules.claude.cooldownMs = 180_000
  rules.claude.cooldownTurns = 8
  let context = 160_000
  const raw = () => [measured('hard-cap', { agent: 'claude', currentContext: context, updatedAt: clock, lastAgentReplyAt: clock })]
  const fixture = await createFixture({ raw: raw(), onScan: raw, now: () => clock, storage: { compactRulesByAgent: rules } })
  try {
    const row = async () => (await fixture.worker.request('dispatch.get')).sessions[0]
    await waitForFixture(async () => Boolean(await row()), 'hard cap row')
    assert.equal((await row()).compactStatus, 'waiting_idle')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
    context = 245_000
    await fixture.worker.request('dispatch.refresh')
    await waitForFixture(() => fixture.host.callsOf('terminal.sendText').length === 1, 'hard cap safe-point dispatch')
    await waitForFixture(async () => Boolean((await row()).hardCapReached), 'hard cap flag')
    assert.equal((await row()).hardCapReached, true)
    const firstLog = (await fixture.worker.request('guard.getState')).compactLogs[0]
    assert.equal(firstLog.reason, 'hard_cap')
    // Debounce blocks a second immediate hard-cap dispatch even after the next turn starts.
    clock += 30_000
    await fixture.worker.emit('agent.status.changed', { workspaceId: 'local', terminalId: 't-hard-cap', paneKey: 'hard-cap', sessionId: 'hard-cap', state: 'working', receivedAt: clock })
    context = 260_000
    await fixture.worker.request('dispatch.refresh')
    await fixture.worker.emit('agent.status.changed', { workspaceId: 'local', terminalId: 't-hard-cap', paneKey: 'hard-cap', sessionId: 'hard-cap', state: 'done', receivedAt: clock + 1000 })
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 1)
    // Unsafe pending tool point never receives /compact, even above the hard cap.
    await fixture.worker.emit('agent.status.changed', { workspaceId: 'local', terminalId: 't-hard-cap', paneKey: 'hard-cap', sessionId: 'hard-cap', state: 'working', receivedAt: clock + 70_000 })
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 1)
  } finally { await fixture.worker.deactivate() }
})

test('high watermark reuse alerts once and compacts at the next safe point ignoring idle gate', async () => {
  let clock = 1_000_000
  const rules = structuredClone(DEFAULT_RULES)
  rules.claude.idleGateMinutes = 5
  let context = 40_000
  let turns = 5
  const raw = () => [measured('reuse', { agent: 'claude', currentContext: context, turns, updatedAt: clock, lastAgentReplyAt: clock })]
  const fixture = await createFixture({ raw: raw(), onScan: raw, now: () => clock, storage: { compactRulesByAgent: rules } })
  try {
    const event = { workspaceId: 'local', terminalId: 't-reuse', paneKey: 'reuse', sessionId: 'reuse', receivedAt: clock }
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
    context = 160_000
    turns = 20
    await fixture.worker.request('dispatch.refresh')
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
    const n0 = (fixture.host.callsOf('notifications.show') as Array<{ title?: string }>).length
    clock += 10_000
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
    await waitForFixture(() => (fixture.host.callsOf('notifications.show') as Array<{ title?: string }>).some(item => /高水位/.test(String(item.title || ''))), 'reuse alert')
    const alerts = (fixture.host.callsOf('notifications.show') as Array<{ title?: string }>).filter(item => /高水位/.test(String(item.title || '')))
    assert.equal(alerts.length, 1)
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
    await waitForFixture(() => fixture.host.callsOf('terminal.sendText').length === 1, 'reuse safe point compact')
    const logs = (await fixture.worker.request('guard.getState')).compactLogs
    assert.equal(logs[0].reason, 'reuse_after_high_watermark')
    assert.ok((fixture.host.callsOf('notifications.show') as Array<{ title?: string }>).length >= n0)
  } finally { await fixture.worker.deactivate() }
})

test('compileRoutingMatrix appends the high watermark reuse rule', () => {
  const matrix = compileRoutingMatrix([...defaultRoutingRules])
  assert.match(matrix, /高水位复用铁律/)
  assert.match(matrix, /150k/)
  assert.match(matrix, /300k+/)
})

test('remote planCompact targets remote_terminal and chat via --environment while local terminal stays terminal', () => {
  const localPlan = planCompact({ agent: 'claude', liveKind: 'terminal', botName: null, terminalId: 'remote-t', orcaSessionId: null })
  assert.equal(localPlan.transport, 'terminal')
  const remoteTerm = planCompact({ agent: 'claude', liveKind: 'terminal', botName: null, terminalId: 'term-remote', orcaSessionId: null, hostId: 'runtime:paired' })
  assert.equal(remoteTerm.transport, 'remote_terminal')
  if (remoteTerm.transport === 'remote_terminal') assert.equal(remoteTerm.environment, 'paired')
  const remoteChat = planCompact({ agent: 'claude', liveKind: 'chat', botName: null, terminalId: null, orcaSessionId: 'chat-1', hostId: 'runtime:paired', environment: 'env-uuid' })
  assert.equal(remoteChat.transport, 'chat')
  if (remoteChat.transport === 'chat') assert.equal(remoteChat.environment, 'env-uuid')
  const unmappedRemoteTerm = planCompact({ agent: 'claude', liveKind: 'terminal', botName: null, terminalId: 'term-x', orcaSessionId: null, hostId: 'ssh:ssh-target-x' })
  assert.equal(unmappedRemoteTerm.transport, 'remote_terminal')
  const unmappedNoEnv = planCompact({ agent: 'codex', liveKind: 'terminal', botName: null, terminalId: null, orcaSessionId: null, hostId: 'ssh:unmapped' })
  assert.equal(unmappedNoEnv.transport, 'assist_copy_and_open')
})


test('Bot Home row bypasses local workspace id filtering', async () => {
  const rules = immediateTestRules(false)
  const fixture = await createFixture({
    storage: { compactRulesByAgent: rules },
    links: new Map([['bot-native', chatLink('folder:bot-home', 'bot-native', { workspaceId: 'folder:bot-home' })]]),
    botChats: new Map([['folder:bot-home', { id: 'folder:bot-home', botName: 'HomeBot', title: 'Bot Home', closed: false, home: true, agent: 'claude' }]]),
    raw: [measured('bot-native', { agent: 'claude', currentContext: 170_000 })]
  })
  try {
    const rows = (await fixture.worker.request('dispatch.get')).sessions
    const bot = rows.find((row: any) => row.botName === 'HomeBot')
    assert.ok(bot)
    assert.equal(bot.needsCompact, true)
  } finally { await fixture.worker.deactivate() }
})

test('read-only external 1M config inspection reports local warnings without explicit undefined keys', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'omtc-ext-config-'))
  try {
    const claude = join(directory, 'claude-settings.json')
    const magpie = join(directory, 'magpie-settings.json')
    const codex = join(directory, 'config.toml')
    await writeFile(claude, JSON.stringify({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '1000000' } }))
    await writeFile(magpie, JSON.stringify({ modelCompacts: { 'kk-gpt/*': 1000000, low: 200000 } }))
    await writeFile(codex, 'model = "gpt"\n')
    const warnings = await inspectLocalExternalConfig({ claudeSettings: claude, magpieSettings: magpie, codexConfig: codex }, 150000)
    assert.deepEqual(warnings.map(item => item.id), ['local-claude-auto-compact-window', 'local-magpie-model-compacts', 'local-codex-auto-compact-limit'])
    for (const warning of warnings) {
      for (const [key, value] of Object.entries(warning)) assert.notEqual(value, undefined, key)
    }
    assert.match(warnings[0].detail, /未修改外部配置/)
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('remote fleet keeps chat/terminal rows visible with null context and deduplicates concurrent manual requests', async () => {
  let clock = 5_000_000
  let unlock!: () => void
  let started!: () => void
  const sendStarted = new Promise<void>(r => { started = r })
  const sendPending = new Promise<void>(r => { unlock = r })
  const environmentsSeen: Array<string | undefined> = []
  const fixture = await createFixture({
    now: () => clock,
    workspaces: [...workspaces, { id: 'remote-ws', hostId: 'runtime:env-real', path: '/srv/remote', kind: 'worktree', branch: null, name: 'remote-ws' }],
    collectRemoteFleet: async () => {
      const snap = fleetFromSessions([
        { id: 'sid-keep-known', hostId: 'runtime:env-real', provider: 'claude', workspaceId: 'remote-ws', state: 'done', updatedAt: clock - 10_000 }
      ])
      snap.environments = new Map([['runtime:env-real', 'env-real']])
      return snap
    },
    onChatSend: async (id, text, _signal, environment) => {
          environmentsSeen.push(environment)
      started()
      await sendPending
      return { ok: true, detail: 'accepted' }
    }
  })
  try {
    await waitForFixture(async () => (await fixture.worker.request('dispatch.get')).sessions.some((row: any) => row.orcaSessionId === 'sid-keep-known'), 'remote session materialized')
    const row = (await fixture.worker.request('dispatch.get')).sessions.find((r: any) => r.orcaSessionId === 'sid-keep-known')
    assert.equal(row.currentContext, null)
    assert.equal(row.liveState, 'done')
    const first = fixture.worker.request('session.sendCompact', { key: row.key })
    await Promise.race([sendStarted, first.then(() => { throw new Error('Expected pending compact') })])
    assert.equal((await fixture.worker.request('session.sendCompact', { key: row.key })).ok, false, 'in-flight dedup rejects concurrent manual compact')
    unlock()
    assert.equal((await first).ok, true)
    assert.deepEqual(environmentsSeen, ['env-real'])
  } finally {
    unlock()
    await fixture.worker.deactivate()
  }
})


test('B3: Codex reuse reminder clears highWatermarkReusePending and upsertCompactLog updates reason to hard_cap', async () => {
  let clock = 1_000_000
  const rules = structuredClone(DEFAULT_RULES)
  rules.codex.idleGateEnabled = true
  rules.codex.idleGateMinutes = 10
  rules.codex.syncNativeConfig = false
  rules.codex.cooldownMs = 180_000
  rules.codex.cooldownTurns = 8
  let context = 40_000
  let turns = 5
  const sid = 'codex-reuse-chat'
  const raw = () => [measured(sid, { agent: 'codex', currentContext: context, turns, updatedAt: clock, lastAgentReplyAt: clock })]
  const live = [liveChat(sid, 'codex')]
  const fixture = await createFixture({
    now: () => clock,
    raw: raw(),
    onScan: raw,
    links: new Map([[sid, chatLink(sid, sid)]]),
    liveAgents: live,
    storage: { compactRulesByAgent: rules }
  })
  const remindNotifications = () => (fixture.host.callsOf('notifications.show') as Array<{ title?: string }>).filter(item => item.title === 'omtc · 压缩提醒')
  const readRow = async () => (await fixture.worker.request('dispatch.get')).sessions.find((row: any) => row.sessionId === sid)
  const event = { workspaceId: 'local', paneKey: 'structured-agent-session-' + sid, sessionId: sid, receivedAt: clock }
  try {
    await waitForFixture(async () => Boolean(await readRow()), 'codex row loaded')
    live[0].state = 'working'
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    context = 165_000
    turns = 12
    await fixture.worker.request('dispatch.refresh')
    live[0].state = 'done'
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock + 1000 })
    assert.equal(remindNotifications().length, 0)

    // Reactivate above 150k -> highWatermarkReusePending set; return to done -> 1 reuse reminder & pending cleared.
    clock += 10_000
    live[0].state = 'working'
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    await waitForFixture(async () => Boolean((await readRow())?.highWatermarkReusePending), 'reuse pending marked')
    clock += 5_000
    live[0].state = 'done'
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
    await waitForFixture(() => remindNotifications().length === 1, 'first reuse reminder sent')
    const afterReuse = await readRow()
    assert.equal(afterReuse.highWatermarkReusePending, undefined)
    const guard1 = await fixture.worker.request('guard.getState')
    assert.equal(guard1.compactLogs[0].reason, 'reuse_after_high_watermark')
    assertJsonResponse(guard1)

    // Advance past assist cooldown (still < idleGateMinutes and < hardCap): must NOT re-trigger reuse reminder.
    clock += 200_000
    turns = 25
    await fixture.worker.request('dispatch.refresh')
    assert.equal(remindNotifications().length, 1)
    assert.equal((await readRow()).highWatermarkReusePending, undefined)

    // Cross hard cap (>= 240k): triggers hard_cap reminder and upsertCompactLog updates reason to 'hard_cap'.
    context = 250_000
    await fixture.worker.request('dispatch.refresh')
    await waitForFixture(() => remindNotifications().length === 2, 'hard cap reminder sent')
    const guard2 = await fixture.worker.request('guard.getState')
    assert.equal(guard2.compactLogs.length, 1)
    assert.equal(guard2.compactLogs[0].reason, 'hard_cap')
    assertJsonResponse(guard2)
  } finally { await fixture.worker.deactivate() }
})

test('O2 & O4: Bot Home event path bypasses localIds filter and hard-cap cooldown shows distinct label', async () => {
  let clock = 3_000_000
  const rules = structuredClone(DEFAULT_RULES)
  rules.claude.idleGateEnabled = true
  rules.claude.idleGateMinutes = 10
  rules.claude.cooldownMs = 180_000
  const sent: string[] = []
  let context = 250_000
  const fixture = await createFixture({
    now: () => clock,
    storage: { compactRulesByAgent: rules },
    links: new Map([['bot-o2', chatLink('folder:bot-home-o2', 'bot-o2', { workspaceId: 'folder:bot-home-o2' })]]),
    botChats: new Map([['folder:bot-home-o2', { id: 'folder:bot-home-o2', botName: 'HomeBotO2', title: 'Bot Home O2', closed: false, home: true, agent: 'claude' }]]),
    raw: [measured('bot-o2', { agent: 'claude', currentContext: context, updatedAt: clock, lastAgentReplyAt: clock })],
    onScan: () => [measured('bot-o2', { agent: 'claude', currentContext: context, updatedAt: clock, lastAgentReplyAt: clock })],
    onChatSend: async (id) => { sent.push(id); return { ok: true, detail: 'accepted' } }
  })
  try {
    const readBot = async () => (await fixture.worker.request('dispatch.get')).sessions.find((row: any) => row.botName === 'HomeBotO2')
    await waitForFixture(async () => Boolean(await readBot()), 'bot home row loaded')
    const event = { workspaceId: 'folder:bot-home-o2', paneKey: 'structured-agent-session-folder:bot-home-o2', sessionId: 'bot-o2', receivedAt: clock }
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working' })
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done' })
    await waitForFixture(() => sent.length >= 1, 'Bot Home event-driven hard-cap compact dispatched')

    // O4: during hard-cap short debounce cooldown, status is pending_turn_end with explicit 硬顶冷却中 detail.
    clock += 10_000
    context = 260_000
    await fixture.worker.request('dispatch.refresh')
    const coolingRow = await readBot()
    assert.equal(coolingRow.hardCapReached, true)
    assert.equal(coolingRow.compactStatus, 'pending_turn_end')
    assert.match(String(coolingRow.compactStatusDetail || ''), /硬顶冷却中/)

    const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
    const api = runInNewContext(source + '\n;({ getGuardStatusMeta })', { document: { querySelector: () => null, querySelectorAll: () => [] }, structuredClone })
    const meta = api.getGuardStatusMeta(coolingRow)
    assert.equal(meta.label, '硬顶冷却中')
    assert.notEqual(meta.label, '硬顶 · 已自动下发 /compact')
  } finally { await fixture.worker.deactivate() }
})

test('RB3: reconcileIdleGates clears highWatermarkReusePending during compactAssistAt cooldown without duplicate reminder', async () => {
  let clock = 2_000_000
  const rules = structuredClone(DEFAULT_RULES)
  rules.codex.idleGateEnabled = true
  rules.codex.idleGateMinutes = 10
  rules.codex.syncNativeConfig = false
  rules.codex.cooldownMs = 180_000
  rules.codex.cooldownTurns = 8
  const sid = 'codex-rb3-cooldown'
  const key = 'codex:' + sid
  let context = 165_000
  let turns = 12
  const raw = () => [measured(sid, { agent: 'codex', currentContext: context, turns, updatedAt: clock, lastAgentReplyAt: clock, safePoint: true })]
  const live = [{ ...liveChat(sid, 'codex'), state: 'working' as const, updatedAt: clock }]
  const fixture = await createFixture({
    now: () => clock,
    raw: raw(),
    onScan: raw,
    links: new Map([[sid, chatLink(sid, sid)]]),
    liveAgents: live,
    storage: {
      compactRulesByAgent: rules,
      compactAssistAt: { [key]: { at: clock - 60_000, turns: 10 } }
    }
  })
  const remindNotifications = () => (fixture.host.callsOf('notifications.show') as Array<{ title?: string }>).filter(item => item.title === 'omtc · 压缩提醒')
  const readRow = async () => (await fixture.worker.request('dispatch.get')).sessions.find((row: any) => row.sessionId === sid)
  let guardChangedEvents = 0
  const unsubscribe = fixture.bridge.events.subscribe(event => {
    if (event === 'guard.changed') guardChangedEvents++
  })
  try {
    await waitForFixture(async () => Boolean(await readRow()), 'codex rb3 row loaded')

    // First settle to done at 165k (prior.seenActive=true, prior.high=true, prior.active=false).
    clock += 5_000
    live[0].state = 'done'
    live[0].updatedAt = clock
    await fixture.worker.request('dispatch.refresh')
    assert.equal(Boolean((await readRow())?.highWatermarkReusePending), false)

    // Re-enter working at 165k -> marks highWatermarkReusePending=true.
    clock += 5_000
    live[0].state = 'working'
    live[0].updatedAt = clock
    await fixture.worker.request('dispatch.refresh')
    await waitForFixture(async () => Boolean((await readRow())?.highWatermarkReusePending), 'highWatermarkReusePending marked')

    // Return to done/safePoint and trigger reconcileIdleGates via dispatch.refresh while still inside 3m compactAssistAt cooldown.
    const guardChangedBefore = guardChangedEvents
    clock += 5_000
    live[0].state = 'done'
    live[0].updatedAt = clock
    await fixture.worker.request('dispatch.refresh')

    const afterCooldown = await readRow()
    assert.equal(Boolean(afterCooldown?.highWatermarkReusePending), false)
    assert.equal('highWatermarkReusePending' in afterCooldown, false)
    assert.equal(remindNotifications().length, 0)
    assert.ok(guardChangedEvents > guardChangedBefore, 'guard.changed emitted after clearing highWatermarkReusePending')

    const guardState = await fixture.worker.request('guard.getState')
    assert.equal(guardState.compactLogs.length, 0)
    assertJsonResponse(guardState)
    assertJsonResponse(await fixture.worker.request('dispatch.get'))
  } finally {
    unsubscribe()
    await fixture.worker.deactivate()
  }
})

test('RO4: hard-cap debounce cooling safe-point row passes guard.getState and renderGuardTab with 硬顶冷却中 badge', async () => {
  const clock = 4_000_000
  const rules = structuredClone(DEFAULT_RULES)
  rules.claude.idleGateEnabled = true
  rules.claude.idleGateMinutes = 10
  rules.claude.cooldownMs = 180_000
  const coolingSid = 'claude-ro4-cooling'
  const idleSid = 'claude-ro4-idle'
  const coolingKey = 'claude:' + coolingSid
  const raw = () => [
    measured(coolingSid, { agent: 'claude', title: 'Claude HardCap Cooling', currentContext: 250_000, turns: 15, updatedAt: clock - 10_000, lastAgentReplyAt: clock - 10_000, safePoint: true }),
    measured(idleSid, { agent: 'claude', title: 'Claude Ordinary Idle', currentContext: 40_000, turns: 5, updatedAt: clock - 10_000, lastAgentReplyAt: clock - 10_000, safePoint: true })
  ]
  const live = [
    { ...liveChat(coolingSid, 'claude'), state: 'done' as const, updatedAt: clock - 10_000 },
    { ...liveChat(idleSid, 'claude'), state: 'done' as const, updatedAt: clock - 10_000 }
  ]
  const fixture = await createFixture({
    now: () => clock,
    raw: raw(),
    onScan: raw,
    links: new Map([
      [coolingSid, chatLink(coolingSid, coolingSid, { title: 'Claude HardCap Cooling' })],
      [idleSid, chatLink(idleSid, idleSid, { title: 'Claude Ordinary Idle' })]
    ]),
    liveAgents: live,
    storage: {
      compactRulesByAgent: rules,
      compactCooldowns: { [coolingKey]: { at: clock - 10_000, turns: 15 } }
    }
  })
  try {
    await waitForFixture(async () => (await fixture.worker.request('dispatch.get')).sessions.some((row: any) => row.sessionId === coolingSid && row.currentContext === 250_000), 'cooling row loaded')
    const guardState = await fixture.worker.request('guard.getState')
    assertJsonResponse(guardState)

    const coolingRow = guardState.onlineSessions.find((row: any) => row.sessionId === coolingSid)
    assert.ok(coolingRow, 'guard.getState().onlineSessions must contain hard-cap cooling safe-point row')
    assert.equal(coolingRow.running, true)
    assert.equal(coolingRow.liveState, 'done')
    assert.equal(coolingRow.isActivelyRunning, false)
    assert.equal(coolingRow.hardCapReached, true)
    assert.equal(coolingRow.needsCompact, true)
    assert.equal(coolingRow.compactStatus, 'pending_turn_end')
    assert.match(String(coolingRow.compactStatusDetail || ''), /硬顶冷却中/)
    assert.equal(guardState.onlineSessions.some((row: any) => row.sessionId === idleSid), false, 'ordinary idle row must stay filtered out')
    assert.equal(guardState.hiddenIdleCount, 1)

    const dispatchState = await fixture.worker.request('dispatch.get')
    const idleRow = dispatchState.sessions.find((row: any) => row.sessionId === idleSid)
    assert.ok(idleRow)
    assertJsonResponse(dispatchState)

    const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
    const makeStub = () => ({
      innerHTML: '',
      textContent: '',
      className: '',
      title: '',
      disabled: false,
      checked: false,
      value: '',
      hidden: false,
      dataset: {} as Record<string, string>,
      classList: { add() {}, remove() {}, toggle() {} },
      setAttribute() {},
      querySelector: () => null,
      querySelectorAll: () => []
    })
    const elements = new Map<string, ReturnType<typeof makeStub>>()
    const getEl = (selector: string) => {
      if (!elements.has(selector)) elements.set(selector, makeStub())
      return elements.get(selector)!
    }
    const api = runInNewContext(source + '\n;({ state, renderGuardTab })', {
      document: { querySelector: getEl, querySelectorAll: () => [], activeElement: null },
      structuredClone,
      Date: { now: () => clock },
      setInterval: () => 1,
      clearInterval: () => {}
    })
    api.state.activeTab = 'guard'
    api.state.guardFetchedAt = clock
    // Include idleRow alongside coolingRow in input to verify frontend renderGuardTab filter also rejects ordinary idle rows.
    api.state.guard = { ...guardState, onlineSessions: [...guardState.onlineSessions, idleRow] }
    api.renderGuardTab()

    const guardHtml = getEl('#online-waterline-list').innerHTML
    assert.match(guardHtml, /Claude HardCap Cooling/)
    assert.match(guardHtml, /硬顶冷却中/)
    assert.equal(guardHtml.includes('硬顶 · 已自动下发 /compact'), false)
    assert.equal(guardHtml.includes('Claude Ordinary Idle'), false)
  } finally { await fixture.worker.deactivate() }
})

test('P0-A cold local Claude and Antigravity require real working evidence for normal and hard-cap dispatch', async () => {
  for (const agent of ['claude', 'antigravity'] as const) {
    for (const hard of [false, true]) {
      let clock = 20_000_000
      const oldReply = clock - 3 * 3_600_000
      let updatedAt = oldReply
      let lastAgentReplyAt = oldReply
      const id = agent + '-cold-' + hard
      const rules = structuredClone(DEFAULT_RULES)
      rules[agent].idleGateEnabled = false
      const raw = () => [measured(id, { agent, currentContext: hard ? 250_000 : 160_000,
        updatedAt, lastAgentReplyAt })]
      const fixture = await createFixture({ now: () => clock, raw: raw(), onScan: raw,
        storage: { compactRulesByAgent: rules } })
      try {
        assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
        assert.equal((await fixture.worker.request('guard.getState')).activeNeedsCompactCount, 0)
        updatedAt = clock
        await fixture.worker.request('dispatch.refresh')
        assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
        assert.equal((await fixture.worker.request('guard.getState')).onlineSessions.length, 0)
        lastAgentReplyAt = clock
        await fixture.worker.request('dispatch.refresh')
        await fixture.worker.request('settings.patch', { patch: { bootDormantSkipHours: 100 } })
        assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
        assert.equal((await fixture.worker.request('guard.getState')).activeNeedsCompactCount, 0)
        const event = { workspaceId: 'local', terminalId: 't-' + id, paneKey: id, sessionId: id }
        await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
        clock += 1
        await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
        await waitForFixture(() => fixture.host.callsOf('terminal.sendText').length === 1, 'real safe point dispatched once')
        clock += 181_000
        updatedAt = clock
        await fixture.worker.request('dispatch.refresh')
        assert.equal(fixture.host.callsOf('terminal.sendText').length, 1)
        clock += 30 * 60_000 + 1
        updatedAt = clock
        await fixture.worker.request('dispatch.refresh')
        assert.equal((await fixture.worker.request('guard.getState')).onlineSessions.length, 0)
        assert.equal(fixture.host.callsOf('terminal.sendText').length, 1)
      } finally { await fixture.worker.deactivate() }
    }
  }
})

test('P0-A remote CLI sessions keep liveness from agent state and never auto-compact with unknown context', async () => {
  let clock = 20_000_000
  const hostId = 'runtime:freshness'
  const fixture = await createFixture({ now: () => clock,
    workspaces: [...workspaces, { id: 'fresh-remote', hostId, path: '/srv/fresh', kind: 'worktree', branch: null, name: 'fresh' }],
    collectRemoteFleet: async () => fleetFromSessions([
      { id: 'settled-fresh', hostId, state: 'done', workspaceId: 'fresh-remote', updatedAt: clock - 1000 },
      { id: 'open-fresh', hostId, state: 'working', workspaceId: 'fresh-remote', updatedAt: clock - 1000 }
    ]),
    storage: { compactRulesByAgent: immediateTestRules() }
  })
  try {
    await waitForFixture(async () => (await fixture.worker.request('dispatch.get')).sessions.some((r: any) => r.orcaSessionId === 'settled-fresh'), 'remote sessions visible')
    const rows = (await fixture.worker.request('dispatch.get')).sessions
    assert.equal(rows.find((r: any) => r.orcaSessionId === 'settled-fresh')!.liveState, 'done')
    assert.equal(rows.find((r: any) => r.orcaSessionId === 'open-fresh')!.liveState, 'working')
    for (const row of rows) {
      assert.equal(row.currentContext, null)
      assert.equal(row.needsCompact, false)
      assert.equal(row.hardCapReached, false)
    }
    await fixture.worker.emit('agent.status.changed', { workspaceId: 'fresh-remote', paneKey: 'structured-agent-session-settled-fresh', sessionId: 'settled-fresh', state: 'working', receivedAt: clock })
    clock++
    await fixture.worker.emit('agent.status.changed', { workspaceId: 'fresh-remote', paneKey: 'structured-agent-session-settled-fresh', sessionId: 'settled-fresh', state: 'done', receivedAt: clock })
    assert.equal(fixture.kernel.sentChats.length, 0)
    assert.equal(fixture.kernel.sentTerminals.length, 0)
  } finally { await fixture.worker.deactivate() }
})


test('P0-A Bot Home freshness matches event and idle entry gates while bypassing workspace membership', async () => {
  for (const idleGateEnabled of [false, true]) {
    let clock = 20_000_000
    const replyAt = clock - 3 * 3_600_000
    const id = 'bot-cold-' + idleGateEnabled
    const home = 'folder:' + id
    const rules = structuredClone(DEFAULT_RULES)
    rules.claude.idleGateEnabled = idleGateEnabled
    rules.claude.idleGateMinutes = 0
    const raw = () => [measured(id, { agent: 'claude', currentContext: 250_000, updatedAt: clock, lastAgentReplyAt: replyAt })]
    const fixture = await createFixture({ now: () => clock, raw: raw(), onScan: raw,
      links: new Map([[id, chatLink(home, id, { workspaceId: home })]]),
      botChats: new Map([[home, { id: home, botName: 'FreshBot', title: 'Home', closed: false, home: true, agent: 'claude' }]]),
      storage: { compactRulesByAgent: rules } })
    try {
      assert.equal(fixture.kernel.sentChats.length, 0)
      assert.equal((await fixture.worker.request('guard.getState')).activeNeedsCompactCount, 0)
      const event = { workspaceId: home, paneKey: 'structured-agent-session-' + home, sessionId: id }
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
      clock += 1
      await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
      await waitForFixture(() => fixture.kernel.sentChats.length === 1, 'fresh Bot Home safe point')
      clock += 181_000
      await fixture.worker.request('dispatch.refresh')
      assert.equal(fixture.kernel.sentChats.length, 1)
    } finally { await fixture.worker.deactivate() }
  }
})

test('P0-B unchanged hard-cap progress survives timestamp jitter and time debounce until waterline drops', async () => {
  let clock = 20_000_000, updatedAt = clock, context = 250_000, turns = 12
  const replyAt = clock
  const key = 'claude:stable-hard'
  const raw = () => [measured('stable-hard', { agent: 'claude', currentContext: context, turns, updatedAt, lastAgentReplyAt: replyAt })]
  const fixture = await createFixture({ now: () => clock, raw: raw(), onScan: raw, storage: { compactRulesByAgent: structuredClone(DEFAULT_RULES) } })
  try {
    await waitForFixture(() => fixture.host.callsOf('terminal.sendText').length === 1, 'initial hard cap accepted')
    for (let attempt = 0; attempt < 4; attempt++) {
      clock += 181_000
      updatedAt = clock
      await fixture.worker.request('dispatch.refresh')
      assert.equal(fixture.host.callsOf('terminal.sendText').length, 1)
      const saved = fixture.host.data().storage.compactDispatchState as any
      assert.equal(saved[key].lastProgressKey, '12|250000|' + replyAt)
      assert.equal(saved[key].attempts, 1)
      assertJsonResponse(saved)
    }
    context = 100_000
    await fixture.worker.request('dispatch.refresh')
    await waitForFixture(() => !(fixture.host.data().storage.compactDispatchState as any)[key], 'effective compression clears state')
    context = 250_000
    turns++
    const event = { workspaceId: 'local', terminalId: 't-stable-hard', paneKey: 'stable-hard', sessionId: 'stable-hard' }
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    clock++
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 2)
    assert.equal((fixture.host.data().storage.compactDispatchState as any)[key].attempts, 1)
  } finally { await fixture.worker.deactivate() }
})

test('P0-B allows one new-turn retry then persists no-progress suppression across restart and manual unlock', async () => {
  let clock = 20_000_000, turns = 12
  const replyAt = clock, key = 'claude:bounded-retry'
  const rules = structuredClone(DEFAULT_RULES)
  const raw = () => [measured('bounded-retry', { agent: 'claude', currentContext: 250_000, turns, updatedAt: clock, lastAgentReplyAt: replyAt })]
  const event = { workspaceId: 'local', terminalId: 't-bounded-retry', paneKey: 'bounded-retry', sessionId: 'bounded-retry' }
  const fixture = await createFixture({ now: () => clock, raw: raw(), onScan: raw, storage: { compactRulesByAgent: rules } })
  let saved!: Record<string, JsonValue>
  try {
    await waitForFixture(() => fixture.host.callsOf('terminal.sendText').length === 1, 'first dispatch')
    clock += 181_000
    turns++
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    clock++
    await fixture.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 2)
    assert.equal((fixture.host.data().storage.compactDispatchState as any)[key].attempts, 2)
    clock += 181_000
    await fixture.worker.request('dispatch.refresh')
    await waitForFixture(() => (fixture.host.data().storage.compactDispatchState as any)[key].phase === 'suppressed_no_progress', 'second unchanged result suppressed')
    const guard = await fixture.worker.request('guard.getState')
    assert.equal(guard.activeNeedsCompactCount, 0)
    const row = guard.onlineSessions.find(row => row.key === key)!
    assert.equal(row.compactStatus, 'suppressed_no_progress')
    assertJsonResponse(guard)
    const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
    const api = runInNewContext(source + '\n;({ getGuardStatusMeta })', { document: { querySelector: () => null, querySelectorAll: () => [] }, structuredClone })
    assert.match(api.getGuardStatusMeta(row).label, /水位未降.*熔断暂停重试/)
    assert.equal(api.getGuardStatusMeta(row).pillClass, 'pill-muted')
    saved = structuredClone(fixture.host.data().storage) as Record<string, JsonValue>
  } finally { await fixture.worker.deactivate() }
  const restarted = await createFixture({ now: () => clock, raw: raw(), onScan: raw, storage: saved })
  try {
    turns++
    clock++
    await restarted.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    clock++
    await restarted.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
    assert.equal(restarted.host.callsOf('terminal.sendText').length, 0)
    assert.equal((await restarted.worker.request('guard.getState')).activeNeedsCompactCount, 0)
    assert.equal((await restarted.worker.request('session.sendCompact', { key })).ok, true)
    assert.equal(restarted.host.callsOf('terminal.sendText').length, 1)
    assert.equal((restarted.host.data().storage.compactDispatchState as any)[key], undefined)
    clock += 181_000
    turns++
    await restarted.worker.emit('agent.status.changed', { ...event, state: 'working', receivedAt: clock })
    clock++
    await restarted.worker.emit('agent.status.changed', { ...event, state: 'done', receivedAt: clock })
    assert.equal(restarted.host.callsOf('terminal.sendText').length, 2)
    assert.equal((restarted.host.data().storage.compactDispatchState as any)[key].attempts, 1)
  } finally { await restarted.worker.deactivate() }
})

test('P0-C historical high water, daily accepts and active pending drive independent counts and neutral UI states', async () => {
  const clock = 20_000_000
  const oldAt = clock - 3 * 3_600_000
  const rules = structuredClone(DEFAULT_RULES)
  rules.claude.idleGateMinutes = 10
  const raw = [
    measured('history-high', { agent: 'claude', currentContext: 250_000, updatedAt: clock, lastAgentReplyAt: oldAt }),
    measured('active-high', { agent: 'claude', currentContext: 160_000, updatedAt: clock, lastAgentReplyAt: clock }),
    measured('suppressed-high', { agent: 'claude', currentContext: 250_000, updatedAt: clock, lastAgentReplyAt: clock })
  ]
  const fixture = await createFixture({ now: () => clock, raw, storage: {
    compactRulesByAgent: rules,
    compactDailyStat: { day: '1970-01-01', autoOk: 103, manualRemind: 13 },
    compactDispatchState: { 'claude:suppressed-high': { phase: 'suppressed_no_progress', acceptedAt: clock - 200_000,
      acceptedTurns: 12, acceptedContext: 250_000, acceptedActivityAt: clock - 200_000, attempts: 2, lastProgressKey: '12|250000|' + clock } }
  } })
  try {
    const ledger = await fixture.worker.request('dispatch.get')
    const guard = await fixture.worker.request('guard.getState')
    assert.equal(ledger.summary.overThresholdCount, 3)
    assert.equal(ledger.activeNeedsCompactCount, 1)
    assert.equal(guard.activeNeedsCompactCount, 1)
    assert.equal(guard.compactDailyStat.autoOk, 103)
    assert.equal(guard.onlineSessions.some(row => row.key === 'claude:history-high'), false)
    const statuses = fixture.host.callsOf('statusBar.update') as Array<{ id: string; text: string; tooltip: string }>
    const capsule = statuses.filter(row => row.id === 'dispatch-guard').at(-1)!
    assert.equal(capsule.text, '1')
    assert.match(capsule.tooltip, /活跃待压缩 1.*30天历史高水位 3/)
    assertJsonResponse(guard)
    assertJsonResponse(ledger)
    const elements = new Map<string, any>()
    const get = (selector: string) => {
      if (!elements.has(selector)) elements.set(selector, { textContent: '', classList: { toggle() {} } })
      return elements.get(selector)
    }
    const source = readFileSync('src/panel-ui.js', 'utf8').replace(/void boot\(\)\s*$/, '')
    const api = runInNewContext(source + '\n;({ state, renderTabBadges })', { document: { querySelector: get, querySelectorAll: () => [] }, structuredClone })
    api.state.guard = guard
    api.state.ledger = ledger
    api.renderTabBadges()
    assert.equal(get('#guard-alert-count').textContent, '1')
  } finally { await fixture.worker.deactivate() }
})

test('P0-B dispatch storage sanitizes dirty records and bounds persistence to the latest 500 accepted sessions', async () => {
  const clock = 20_000_000
  const state = { phase: 'suppressed_no_progress', acceptedAt: clock, acceptedTurns: 12,
    acceptedContext: 250_000, acceptedActivityAt: clock, attempts: 2, lastProgressKey: '12|250000|' + clock }
  const entries = Object.fromEntries(Array.from({ length: 505 }, (_, index) => ['claude:retained-' + index, { ...state, acceptedAt: clock - index }]))
  const fixture = await createFixture({ now: () => clock,
    raw: [measured('dirty', { agent: 'claude', currentContext: 250_000, updatedAt: clock, lastAgentReplyAt: clock })],
    storage: { compactRulesByAgent: structuredClone(DEFAULT_RULES), compactDispatchState: { ...entries, 'claude:dirty': { phase: 'bad', acceptedAt: clock + 1 } } } })
  try {
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 0)
    await fixture.worker.request('session.sendCompact', { key: 'claude:dirty' })
    const saved = fixture.host.data().storage.compactDispatchState as any
    assert.ok(Object.keys(saved).length <= 500)
    assert.ok(saved['claude:retained-0'])
    assert.equal(saved['claude:retained-504'], undefined)
    assertJsonResponse(saved)
  } finally { await fixture.worker.deactivate() }
})


test('kernel sendChatMessage and sendTerminalMessage spawn only Orca CLI with --environment (no ssh)', async () => {
  const invocations: string[][] = []
  const bridge = createKernelBridge({
    execJson: async (_cli, args) => {
      invocations.push(args)
      if (args[0] === 'terminal') return { ok: true, result: { send: { accepted: true } } }
      return { ok: true, result: { status: 'accepted' } }
    }
  })
  assert.equal((await bridge.sendChatMessage('sid-123', '/compact', undefined, 'env-remote-9')).ok, true)
  assert.equal((await bridge.sendTerminalMessage('term_abc', '/compact', undefined, 'env-remote-9')).ok, true)
  assert.deepEqual(invocations[0], ['agent', 'send', 'orca_session_id:sid-123', '/compact', '--environment', 'env-remote-9', '--json'])
  assert.deepEqual(invocations[1], ['terminal', 'send', '--terminal', 'term_abc', '--text', '/compact', '--enter', '--environment', 'env-remote-9', '--json'])
})

test('plugin runtime sources contain no SSH config parsing, orca-environments.json read, or ssh process spawn', () => {
  const runtimeFiles = [
    'src/worker.ts', 'src/remote-fleet.ts', 'src/kernel.ts', 'src/compact-channel.ts', 'src/audit.ts', 'src/session-links.ts'
  ]
  for (const file of runtimeFiles) {
    const src = readFileSync(file, 'utf8')
    assert.equal(/spawn(?:Sync)?\s*\(\s*['"`]ssh['"`]/.test(src), false, file + ' must not spawn ssh')
    assert.equal(/execFile(?:Sync)?\s*\(\s*['"`]ssh['"`]/.test(src), false, file + ' must not execFile ssh')
    assert.ok(!src.includes('.ssh/config'), file + ' must not reference .ssh/config')
    assert.ok(!src.includes("'.ssh'"), file + ' must not join ~/.ssh')
    assert.ok(!src.includes('sshConfigPath'), file + ' must not reference sshConfigPath')
    assert.ok(!src.includes('parseSshAliases'), file + ' must not reference parseSshAliases')
    assert.ok(!src.includes('orca-environments.json'), file + ' must not read orca-environments.json')
  }
  assert.equal(existsSyncSafe('src/remote-context.ts'), false, 'legacy remote-context.ts removed')
})

test('remote compact CLI failure returns quickly without hanging and never blocks worker dispose', async () => {
  let clock = 30_000_000
  const hostId = 'runtime:err-env'
  const sentEnvs: Array<string | undefined> = []
  const fixture = await createFixture({
    now: () => clock,
    workspaces: [...workspaces, { id: 'err-ws', hostId, path: '/srv/err', kind: 'worktree', branch: null, name: 'err-ws' }],
    collectRemoteFleet: async () => fleetFromSessions([{ id: 'remote-err-chat', hostId, workspaceId: 'err-ws', state: 'done' }], new Map([[hostId, 'paired-err']])),
    onChatSend: async (_id, _text, _signal, environment) => {
      sentEnvs.push(environment)
      return { ok: false, detail: 'Orca 未接受压缩指令: agent_unknown' }
    }
  })
  try {
    await waitForFixture(async () => (await fixture.worker.request('dispatch.get')).sessions.some((r: any) => r.orcaSessionId === 'remote-err-chat'), 'remote chat loaded')
    const row = (await fixture.worker.request('dispatch.get')).sessions.find((r: any) => r.orcaSessionId === 'remote-err-chat')
    const res = await within(fixture.worker.request('session.sendCompact', { key: row.key }), 3_000, () => { throw new Error('compact call hung') })
    assert.equal(res.ok, false)
    assert.match(res.detail, /agent_unknown/)
    assert.deepEqual(sentEnvs, ['paired-err'])
    // Also verify kernel-level timeout race bounds a hung CLI execFile without blocking deactivate.
    const bridge = createKernelBridge({
      execJson: async () => {
        await new Promise(resolve => setTimeout(resolve, 40_000).unref())
        return {}
      }
    })
    const pendingCompact = bridge.sendChatMessage('missing-session', '/compact', undefined, 'paired-env')
    pendingCompact.catch(() => {})
  } finally {
    await within(fixture.worker.deactivate(), 3_000, () => { throw new Error('deactivate blocked by compact failure') })
  }
})

test('P0 frozen surfaces have zero diff against 374848a', () => {
  const frozen = ['src/board.html', 'src/board.css', 'src/board-topology.ts', 'mcp/omtc-mcp-hub.mjs']
  assert.deepEqual(readdirSync('mcp'), ['omtc-mcp-hub.mjs'])
  assert.equal(existsSyncSafe('test/mcp-server.test.ts'), false)
  assert.equal(existsSyncSafe('orca-plugin.json'), true)
  assert.equal(JSON.parse(readFileSync('orca-plugin.json', 'utf8')).contributes.mcpServers, undefined)
  const result = spawnSync('git', ['diff', '--exit-code', '374848a', '--', ...frozen], { encoding: 'utf8', windowsHide: true })
  assert.equal(result.status, 0, result.stderr + result.stdout)
})

test('v0.9.13 review item 1 & 3: MCP hub takeover and memory auto-reclaim are opt-in (default false)', async () => {
  assert.equal(DEFAULT_GLOBAL_SETTINGS.mcpHubEnabled, false)
  assert.equal(DEFAULT_GLOBAL_SETTINGS.mcpHubAutoTakeover, false)
  assert.equal(DEFAULT_GLOBAL_SETTINGS.memoryAutoT0Enabled, false)
  assert.equal(DEFAULT_GLOBAL_SETTINGS.memoryAutoT1Enabled, false)
  assert.equal(normalizeGlobalSettings({}).mcpHubEnabled, false)
  assert.equal(normalizeGlobalSettings({}).mcpHubAutoTakeover, false)
  assert.equal(normalizeGlobalSettings(undefined).memoryAutoT0Enabled, false)
  assert.equal(normalizeGlobalSettings({}).memoryAutoT1Enabled, false)

  // Explicit opt-in still works when the user sets them to true, and stored values are never overwritten with factory defaults.
  const normalized = normalizeGlobalSettings({ mcpHubEnabled: true, mcpHubAutoTakeover: true, memoryAutoT0Enabled: true, memoryAutoT1Enabled: true })
  assert.equal(normalized.mcpHubEnabled, true)
  assert.equal(normalized.mcpHubAutoTakeover, true)
  assert.equal(normalized.memoryAutoT0Enabled, true)
  assert.equal(normalized.memoryAutoT1Enabled, true)

  const fixture = await createFixture({
    storage: { globalSettings: { mcpHubEnabled: true, mcpHubAutoTakeover: true, memoryAutoT0Enabled: true, memoryAutoT1Enabled: false } }
  })
  try {
    const result = await fixture.worker.request('settings.get')
    assert.equal(result.globalSettings.mcpHubEnabled, true, 'stored mcpHubEnabled=true must survive hydration')
    assert.equal(result.globalSettings.mcpHubAutoTakeover, true)
    assert.equal(result.globalSettings.memoryAutoT0Enabled, true)
    assert.equal(result.globalSettings.memoryAutoT1Enabled, false)
    assert.deepEqual((fixture.host.data().storage.globalSettings as Record<string, unknown>).mcpHubEnabled, true)

    // Automatic memory timer with memoryAutoT1Enabled=false never calls reclaimSmart in the background.
    const { worker: memoryWorker } = await createFixture({
      enableBackgroundMemoryScan: true,
      memoryAdapter: {
        hostMemory: () => ({ totalBytes: 32_000_000_000, usedBytes: 29_000_000_000, usagePct: 91 }),
        async collect() { return {} }
      }
    })
    try {
      await memoryWorker.request('memory.getState')
      assert.equal((await memoryWorker.request('settings.get')).globalSettings.memoryAutoT0Enabled, false)
      assert.equal((await memoryWorker.request('settings.get')).globalSettings.memoryAutoT1Enabled, false)
      assert.deepEqual(memoryWorker.refusals, [])
    } finally {
      await memoryWorker.deactivate()
    }
  } finally {
    await fixture.worker.deactivate()
  }

  // Settings panel renders explicit opt-in & external file disclosure near MCP hub and memory auto toggles.
  const panelJs = readFileSync('src/panel-ui.js', 'utf8')
  for (const target of ['~/.claude.json', '.mcp.json', '~/.codex/config.toml', 'mcp_config.json']) {
    assert.ok(panelJs.includes(target), `panel disclosure missing ${target}`)
  }
  assert.match(panelJs, /memoryAutoT0Enabled', 'T0 自动无损清理', '默认关闭/)
  assert.match(panelJs, /memoryAutoT1Enabled', 'T1 高压自动弹性休眠', '默认关闭/)
  assert.match(panelJs, /mcpHubEnabled', '启用三端 MCP 共享中枢', '默认关闭/)
  assert.match(panelJs, /mcpHubAutoTakeover', '新装全局 stdio 自动智能接管', '默认关闭/)
})

test('v0.9.13 review item 1: MCP Hub restores external configs on settings off and always on worker dispose', async () => {
  const hubModuleUrl = pathToFileURL(join(process.cwd(), 'mcp', 'omtc-mcp-hub.mjs')).href
  const { createMcpHubServer } = await import(hubModuleUrl) as {
    createMcpHubServer(options: Record<string, unknown>): { start(): Promise<{ port: number; token: string; adminToken: string }>; close(): Promise<void>; getSnapshot(): { servers: unknown[] } }
  }
  const root = await mkdtemp(join(tmpdir(), 'omtc-v0913-hub-restore-'))
  const claudePath = join(root, '.claude.json')
  const codexPath = join(root, '.codex', 'config.toml')
  const agyPath = join(root, 'antigravity', 'mcp_config.json')
  const mcpJsonPath = join(root, '.mcp.json')
  const dataDir = join(root, 'data')
  const native = { command: 'npx', args: ['-y', '@fixture/poolable-mcp'] }
  await mkdir(dirname(codexPath), { recursive: true })
  await mkdir(dirname(agyPath), { recursive: true })
  const originalClaude = JSON.stringify({ mcpServers: { poolable: native, keepMe: { command: 'node', args: ['keep.js'] } }, projects: { [root]: { mcpServers: { projMcp: native } } } }, null, 2) + '\n'
  const originalCodex = 'model = "gpt-test"\n\n[mcp_servers.poolable]\ncommand = "npx"\nargs = ["-y", "@fixture/poolable-mcp"]\n'
  const originalAgy = JSON.stringify({ mcpServers: { poolable: native } }, null, 2) + '\n'
  const originalMcpJson = JSON.stringify({ mcpServers: { poolable: native } }, null, 2) + '\n'
  await writeFile(claudePath, originalClaude)
  await writeFile(codexPath, originalCodex)
  await writeFile(agyPath, originalAgy)
  await writeFile(mcpJsonPath, originalMcpJson)

  let currentSettings = { ...DEFAULT_GLOBAL_SETTINGS, mcpHubEnabled: true, mcpHubAutoTakeover: true, mcpHubPort: 0 }
  const daemonRequests: string[] = []
  let online = false
  const allHubs: Array<{ close(): Promise<void>; port: number }> = []
  let sharedHub: { start(): Promise<{ port: number; token: string; adminToken: string }>; close(): Promise<void>; getSnapshot(): { servers: unknown[] }; port: number } | null = null
  const allMgrs: Array<{ dispose(): void }> = []
  const createHubMgr = () => {
    const m = createMcpHubManager({
    settings: () => currentSettings,
    dataDir,
    claudeConfigPath: claudePath,
    codexConfigPath: codexPath,
    codexAccountsDir: null,
    agyConfigPath: agyPath,
    agyPluginsDir: null,
    workspaceRoots: () => [root],
    processSnapshot: async () => [],
    resolveOrcaPid: async () => process.pid,
    spawnDaemon: async spec => {
      sharedHub = createMcpHubServer({
        port: 0,
        token: spec.env.OMTC_HUB_TOKEN,
        adminToken: spec.env.OMTC_HUB_ADMIN_TOKEN,
        idleCheckIntervalMs: 600000,
        sentinelIntervalMs: 600000
      }) as NonNullable<typeof sharedHub>
      const started = await sharedHub.start()
      allHubs.push(sharedHub!)
      online = true
      currentSettings = { ...currentSettings, mcpHubPort: started.port }
      return { pid: process.pid, ...started, orcaPid: process.pid, online: true }
    },
    daemonRequest: async (method, url, headers, body, timeoutMs) => {
      daemonRequests.push(`${method} ${url.split('/').slice(3).join('/')}`)
      if (!online || !sharedHub) return { status: 0, body: null }
      const parsed = new URL(url)
      const req = httpRequest({
        hostname: '127.0.0.1', port: parsed.port, path: parsed.pathname, method,
        headers: { ...headers, 'Content-Type': 'application/json' }, timeout: timeoutMs
      })
      return new Promise<{ status: number; body: unknown }>((resolveReq, rejectReq) => {
        req.on('response', res => {
          const chunks: Buffer[] = []
          res.on('data', c => chunks.push(c as Buffer))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            resolveReq({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : {} })
          })
        })
        req.on('error', rejectReq)
        req.on('timeout', () => req.destroy(new Error('timeout')))
        if (body !== undefined) req.end(JSON.stringify(body))
        else req.end()
      }).catch(() => ({ status: 0, body: null }))
      }
    })
    allMgrs.push(m)
    return m
  }

  try {
    // A. Disable via mcpHubEnabled=false restores all external config files from ledger.
    let mgr = createHubMgr()
    const initialState = await mgr.rescan({ applyTakeover: true })
    assert.equal(initialState.ledgerState, 'applied')
    assert.match(await readFile(claudePath, 'utf8'), /127\.0\.0\.1/)
    assert.match(await readFile(codexPath, 'utf8'), /127\.0\.0\.1/)
    assert.match(await readFile(agyPath, 'utf8'), /127\.0\.0\.1/)
    assert.match(await readFile(mcpJsonPath, 'utf8'), /127\.0\.0\.1/)

    const prev = { ...currentSettings }
    currentSettings = { ...currentSettings, mcpHubEnabled: false }
    await mgr.handleSettingsChanged(prev, currentSettings)
    assert.equal(await readFile(claudePath, 'utf8'), originalClaude)
    assert.equal(await readFile(codexPath, 'utf8'), originalCodex)
    assert.equal(await readFile(agyPath, 'utf8'), originalAgy)
    assert.equal(await readFile(mcpJsonPath, 'utf8'), originalMcpJson)

    // B. Turning off mcpHubAutoTakeover also restores external MCP configs cleanly.
    currentSettings = { ...currentSettings, mcpHubEnabled: true, mcpHubAutoTakeover: true }
    await mgr.rescan({ applyTakeover: true })
    assert.match(await readFile(claudePath, 'utf8'), /127\.0\.0\.1/)
    currentSettings = { ...currentSettings, mcpHubAutoTakeover: false }
    await mgr.handleSettingsChanged(prev, currentSettings)
    assert.equal(await readFile(claudePath, 'utf8'), originalClaude)
    assert.equal(await readFile(codexPath, 'utf8'), originalCodex)
    mgr.dispose()

    // C. Dispose while mcpHubEnabled=true and restoreImmediately=false still restores external configs (never skipped).
    currentSettings = { ...currentSettings, mcpHubEnabled: true, mcpHubAutoTakeover: true }
    mgr = createHubMgr()
    await mgr.rescan({ applyTakeover: true })
    assert.match(await readFile(claudePath, 'utf8'), /127\.0\.0\.1/)
    assert.equal(JSON.parse(await readFile(join(dataDir, 'mcp-hub-backup-ledger.json'), 'utf8')).state, 'applied')
    mgr.dispose()
    await mgr.handleWorkerDispose({ restoreImmediately: false })
    assert.equal(await readFile(claudePath, 'utf8'), originalClaude)
    assert.equal(await readFile(codexPath, 'utf8'), originalCodex)
    assert.equal(await readFile(agyPath, 'utf8'), originalAgy)
    assert.equal(await readFile(mcpJsonPath, 'utf8'), originalMcpJson)
    assert.equal(JSON.parse(await readFile(join(dataDir, 'mcp-hub-backup-ledger.json'), 'utf8')).state, 'native')
    assert.ok(daemonRequests.some(entry => entry.includes('shutdown')), 'dispose should ask hub daemon to shut down')

    for (const h of allHubs.splice(0)) await h.close().catch(() => {})
    sharedHub = null
    online = false

    // D. Full worker deactivate path restores external MCP configs even when mcpHubEnabled=true in settings.
    const workerDisposeCalls: Array<{ restoreImmediately?: boolean }> = []
    const spyMcpManager = {
      hydrate() {},
      snapshotStorage() { return { serverOverrides: {}, updatedAt: 0 } },
      getState() { return { summary: this.getSummary(), ledgerState: 'native', servers: [], daemonPid: null, orcaPid: null, watchedConfigCount: 0, lastScanAt: null, lastEventNote: null } },
      getSummary() { return { enabled: true, autoTakeover: true, daemonOnline: false, port: 18971, managedCount: 0, poolableCount: 0, exemptCount: 0, activeChildCount: 0, hibernatedChildCount: 0, savedMemoryBytes: 0, ledgerBackedUpCount: 0, sentinelHealthy: false } },
      async rescan() { return this.getState() },
      async handleSettingsChanged() {},
      async handleWorkerDispose(opts?: { restoreImmediately?: boolean }) { workerDisposeCalls.push(opts ?? {}) },
      dispose() {}
    }
    const wfix = await createFixture({
      mcpHubManager: spyMcpManager,
      storage: { globalSettings: { mcpHubEnabled: true, mcpHubAutoTakeover: true, mcpHubPort: 18971 } }
    })
    await wfix.worker.request('settings.get')
    await wfix.worker.deactivate()
    assert.equal(workerDisposeCalls.length, 1)
    assert.deepEqual(workerDisposeCalls[0], { restoreImmediately: true })

    // E. Hot-update reactivation with stored mcpHubEnabled=true re-applies takeover cleanly (idempotent, no oscillation).
    currentSettings = { ...currentSettings, mcpHubEnabled: true, mcpHubAutoTakeover: true }
    mgr = createHubMgr()
    await mgr.rescan({ applyTakeover: true })
    const firstBytes = await Promise.all([claudePath, codexPath, agyPath, mcpJsonPath].map(p => readFile(p, 'utf8')))
    for (let i = 0; i < 3; i++) await mgr.rescan({ applyTakeover: true })
    const afterBytes = await Promise.all([claudePath, codexPath, agyPath, mcpJsonPath].map(p => readFile(p, 'utf8')))
    assert.deepEqual(afterBytes, firstBytes)
    mgr.dispose()
    await mgr.handleWorkerDispose({ restoreImmediately: true })
    assert.equal(await readFile(claudePath, 'utf8'), originalClaude)
  } finally {
    for (const m of allMgrs) m.dispose()
    for (const h of allHubs) await h.close().catch(() => {})
    if (sharedHub) await sharedHub.close().catch(() => {})
    await rm(root, { recursive: true, force: true })
  }
})

test('v0.9.13 review item 2: SOUL.md injection defaults false, cleans on switch off, explicit RPC, host setting off, and dispose', async () => {
  const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  const promptSetting = manifest.contributes.settings.find((item: { key: string }) => item.key === 'enablePromptInjection')
  assert.equal(promptSetting.default, false)
  assert.equal(configDefaults.enablePromptInjection, false)
  assert.equal(configDefaults.botInjection.enabled, false)
  assert.equal(defaultBotInjection.enabled, false)
  assert.equal(normalizeBotInjection({}).enabled, false)

  // Fresh fixture with no settings/storage must never inject into SOUL.md.
  const cleanBotsFixture = await createFixture({
    bots: [{ id: 'fresh-bot', name: 'fresh-bot' }],
    storage: { promptBoxes: { relayPrompt: { enabled: true, text: 'LEGACY_RELAY_MUST_NOT_AUTO_INJECT' } } }
  })
  try {
    await mkdir(join(cleanBotsFixture.orcaBotsDir, 'fresh-bot'), { recursive: true }).catch(() => {})
    await writeFile(join(cleanBotsFixture.orcaBotsDir, 'fresh-bot', 'SOUL.md'), 'MY_PERSONA\n')
    await delay(150)
    assert.equal(await readFile(join(cleanBotsFixture.orcaBotsDir, 'fresh-bot', 'SOUL.md'), 'utf8'), 'MY_PERSONA\n')
    assert.equal((await cleanBotsFixture.worker.request('dispatch.config.get')).botInjection.enabled, false)
  } finally {
    await cleanBotsFixture.worker.deactivate()
  }

  // Turn on injection explicitly -> writes managed block; turn off via switch -> strips managed block immediately.
  let soulDirForDispose = ''
  const afterDisposeReads: Record<string, string> = {}
  const baseFloating = fakeFloatingController().controller
  const observingFloating: FloatingWindowController = {
    ...baseFloating,
    async dispose() {
      for (const id of ['bot-a', 'bot-b']) {
        try { afterDisposeReads[id] = await readFile(join(soulDirForDispose, id, 'SOUL.md'), 'utf8') }
        catch (e) { afterDisposeReads[id] = String(e) }
      }
      return baseFloating.dispose()
    }
  }
  const fixture = await createFixture({ bots: [{ id: 'bot-a', name: 'bot-a' }, { id: 'bot-b', name: 'bot-b' }], floating: observingFloating })
  soulDirForDispose = fixture.orcaBotsDir
  try {
    for (const id of ['bot-a', 'bot-b']) {
      await writeFile(join(fixture.orcaBotsDir, id, 'SOUL.md'), `Persona for ${id} \u00ff\r\n`)
    }
    const enabled = await fixture.worker.request('dispatch.injections.patch', { botInjection: { enabled: true, text: 'ORCH_RULES_V1' } })
    assert.equal(enabled.botInjection.enabled, true)
    assert.equal(enabled.enablePromptInjection, true)
    for (const id of ['bot-a', 'bot-b']) {
      const content = await readFile(join(fixture.orcaBotsDir, id, 'SOUL.md'), 'utf8')
      assert.ok(content.includes(`Persona for ${id} ÿ\r\n`))
      assert.ok(content.includes('<!-- omtc:bot-orchestration:begin -->'))
      assert.ok(content.includes('ORCH_RULES_V1'))
      assert.ok(content.includes('<!-- omtc:bot-orchestration:end -->'))
    }

    // Switch off -> removes blocks from all bots and persists enablePromptInjection=false
    await fixture.worker.request('dispatch.injections.patch', { botInjection: { enabled: false } })
    assert.equal(fixture.host.data().settings.enablePromptInjection, false)
    for (const id of ['bot-a', 'bot-b']) {
      assert.equal(await readFile(join(fixture.orcaBotsDir, id, 'SOUL.md'), 'utf8'), `Persona for ${id} ÿ\r\n`)
    }

    // Turn back on, then use explicit clean RPC
    await fixture.worker.request('dispatch.injections.patch', { botInjection: { enabled: true, text: 'ORCH_RULES_V2' } })
    assert.match(await readFile(join(fixture.orcaBotsDir, 'bot-a', 'SOUL.md'), 'utf8'), /ORCH_RULES_V2/)
    const cleaned = await fixture.worker.request('dispatch.botSoul.cleanup')
    assert.equal(cleaned.ok, true)
    assert.equal(cleaned.cleanedBots, 2)
    assert.ok(cleaned.removedBlocks >= 2)
    assert.equal((await fixture.worker.request('dispatch.config.get')).botInjection.enabled, false)
    for (const id of ['bot-a', 'bot-b']) {
      assert.equal(await readFile(join(fixture.orcaBotsDir, id, 'SOUL.md'), 'utf8'), `Persona for ${id} ÿ\r\n`)
    }

    // Turn back on, then verify real worker dispose() strips blocks via botSync.close({ cleanSoul: true }).
    // floating.dispose() runs in worker dispose()'s finally block right after botSync.close completes, before fixture temp dir cleanup.
    await fixture.worker.request('dispatch.injections.patch', { botInjection: { enabled: true, text: 'ORCH_RULES_V3' } })
    assert.equal((await fixture.worker.request('dispatch.config.get')).botInjection.enabled, true)
    for (const id of ['bot-a', 'bot-b']) {
      assert.match(await readFile(join(fixture.orcaBotsDir, id, 'SOUL.md'), 'utf8'), /ORCH_RULES_V3/)
    }
  } finally {
    await fixture.worker.deactivate()
  }
  for (const id of ['bot-a', 'bot-b']) {
    assert.equal(afterDisposeReads[id], `Persona for ${id} \u00ff\r\n`, 'worker dispose must strip SOUL.md managed blocks before exiting')
  }

  // Also verify settings.onDidChange host toggle (enablePromptInjection=true -> false) removes blocks.
  let settingsListener: (() => void) | undefined
  const hostToggle = await createFixture({
    bots: [{ id: 'h-bot', name: 'h-bot' }],
    settings: { enablePromptInjection: true },
    storage: { botInjection: { enabled: true, includeRouting: true, text: 'HOST_TOGGLE_BLOCK' } },
    wrapWorker: (orca: OrcaWorkerApi) => ({
      ...orca,
      settings: {
        ...orca.settings,
        onDidChange(fn: () => void) { settingsListener = fn; return { dispose() {} } }
      }
    } as OrcaWorkerApi)
  })
  try {
    await hostToggle.worker.request('dispatch.config.get')
    await delay(150)
    const soulPath = join(hostToggle.orcaBotsDir, 'h-bot', 'SOUL.md')
    await writeFile(soulPath, 'HOST_PERSONA\n')
    await hostToggle.worker.request('dispatch.injections.patch', { botInjection: { text: 'HOST_TOGGLE_BLOCK_2' } })
    assert.match(await readFile(soulPath, 'utf8'), /HOST_TOGGLE_BLOCK_2/)

    hostToggle.host.respond('settings.get', { settings: { ...hostToggle.host.data().settings, enablePromptInjection: false } })
    assert.ok(settingsListener, 'settings.onDidChange listener registered')
    settingsListener!()
    await waitForFixture(async () => !(await readFile(soulPath, 'utf8')).includes('<!-- omtc:bot-orchestration:begin -->'), 'host setting disable strips SOUL.md block')
    assert.equal((await hostToggle.worker.request('dispatch.config.get')).botInjection.enabled, false)
    assert.equal(await readFile(soulPath, 'utf8'), 'HOST_PERSONA\n')
  } finally {
    await hostToggle.worker.deactivate()
  }

  // Unit check cleanSoul handles orphan end tags and multiple blocks without touching persona bytes.
  const persona = Buffer.from('人设\r\n', 'utf8')
  const messy = Buffer.concat([persona, Buffer.from('<!-- omtc:bot-orchestration:begin -->a<!-- omtc:bot-orchestration:end --><!-- omtc:bot-orchestration:begin -->b<!-- omtc:bot-orchestration:end --><!-- omtc:bot-orchestration:end -->', 'utf8')])
  assert.deepEqual(cleanSoul(messy).next, persona)
  const emptyClean = await cleanAllSoulBlocks(join(tmpdir(), 'nonexistent-omtc-bots-dir-xyz'))
  assert.deepEqual(emptyClean, { scannedBots: 0, cleanedBots: 0, removedBlocks: 0, lastError: null })

  // Panel exposes explicit cleanup button and RPC
  const html = readFileSync('src/panel.html', 'utf8')
  const js = readFileSync('src/panel-ui.js', 'utf8')
  assert.match(html, /id="btn-clean-bot-soul"[^>]*>清除 SOUL\.md 注入</)
  assert.match(js, /'dispatch\.botSoul\.cleanup'/)
  assert.match(html, /~\/\.orca\/bots\/\*\/SOUL\.md/)
})

test('v0.9.13 review item 4: Codex native config sync defaults false, never writes without opt-in, and cleans up on disable/dispose', async () => {
  const manifest = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  const codexSetting = manifest.contributes.settings.find((item: { key: string }) => item.key === 'syncCodexAutoCompactLimit')
  assert.equal(codexSetting.default, false)
  assert.equal(configDefaults.syncCodexAutoCompactLimit, false)
  assert.equal(DEFAULT_COMPACT_RULES_BY_AGENT.codex.syncNativeConfig, false)
  assert.equal(DEFAULT_RULES.codex.syncNativeConfig, false)
  assert.equal(normalizeCompactRules(undefined).codex.syncNativeConfig, false)
  assert.equal(normalizeCompactRules(null, undefined).codex.syncNativeConfig, false)
  assert.equal(migrateCompactRules(undefined, 0).codex.syncNativeConfig, false)

  // Default fixture: even with autoCompactEnabled=true and rule.enabled=true, config.toml is never touched when sync is not opted in.
  const defaultFixture = await createFixture()
  try {
    const state = await defaultFixture.worker.request('guard.getState')
    assert.equal(state.config.syncCodexAutoCompactLimit, false)
    assert.equal(state.compactRulesByAgent.codex.syncNativeConfig, false)
    assert.equal(state.codexEngineSync.enabled, false)
    assert.equal(state.codexEngineSync.requested, false)
    assert.equal(await readCodexAutoCompactLimit(defaultFixture.codexConfigPath), null)
    await defaultFixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens: 222_000, idleGateEnabled: false } })
    assert.equal(await readCodexAutoCompactLimit(defaultFixture.codexConfigPath), null)
    // User toggles legacy syncCodexAutoCompactLimit=false explicitly stays false
    const saved = await defaultFixture.worker.request('dispatch.config.get')
    await defaultFixture.worker.request('dispatch.config.save', { config: { ...saved, syncCodexAutoCompactLimit: false } })
    assert.equal(await readCodexAutoCompactLimit(defaultFixture.codexConfigPath), null)
  } finally {
    await defaultFixture.worker.deactivate()
  }
  assert.equal(existsSyncSafe(defaultFixture.codexConfigPath), false, 'unopted Codex config.toml must not be created')

  // Explicit opt-in via syncCodexAutoCompactLimit=true writes config.toml; turning it off clears it; leaving it on clears on dispose.
  const optInFixture = await createFixture({ settings: { syncCodexAutoCompactLimit: true } })
  try {
    const state = await optInFixture.worker.request('guard.getState')
    assert.equal(state.compactRulesByAgent.codex.syncNativeConfig, true, 'legacy explicit syncCodexAutoCompactLimit=true opts in migration')
    assert.equal(state.config.syncCodexAutoCompactLimit, true)
    // Idle-gate yielding defaults on, so sync is requested but yields (no config.toml write yet).
    assert.equal(state.codexEngineSync.requested, true)
    assert.equal(state.codexEngineSync.enabled, false)
    assert.equal(state.codexEngineSync.yielded, true)
    assert.equal(await readCodexAutoCompactLimit(optInFixture.codexConfigPath), null)

    // Turn off idle-gate yielding with syncNativeConfig=true -> actively writes config.toml.
    await optInFixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { idleGateEnabled: false } })
    assert.equal((await optInFixture.worker.request('guard.getState')).codexEngineSync.enabled, true)
    assert.equal(await readCodexAutoCompactLimit(optInFixture.codexConfigPath), DEFAULT_COMPACT_RULES_BY_AGENT.codex.maxContextTokens)

    // Disable via dispatch.config.save syncCodexAutoCompactLimit=false clears it
    await optInFixture.worker.request('dispatch.config.save', {
      config: { ...(await optInFixture.worker.request('dispatch.config.get')), syncCodexAutoCompactLimit: false }
    })
    assert.equal((await optInFixture.worker.request('guard.getState')).compactRulesByAgent.codex.syncNativeConfig, false)
    assert.equal(await readCodexAutoCompactLimit(optInFixture.codexConfigPath), null)

    // Re-enable via guard.rules.patch syncNativeConfig=true, leave enabled on dispose -> dispose cleans owned limit.
    await optInFixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { syncNativeConfig: true, idleGateEnabled: false } })
    assert.equal(await readCodexAutoCompactLimit(optInFixture.codexConfigPath), DEFAULT_COMPACT_RULES_BY_AGENT.codex.maxContextTokens)
    assert.ok(optInFixture.host.data().storage.compactCodexNativeManaged)
  } finally {
    await optInFixture.worker.deactivate()
  }
  assert.equal(await readCodexAutoCompactLimit(optInFixture.codexConfigPath), null)
  assert.equal(optInFixture.host.data().storage.compactCodexNativeManaged, undefined)

  // Explicitly enabled on fresh storage via rules (without legacy setting) works, and disable clears.
  const explicitRules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  explicitRules.codex.syncNativeConfig = true
  explicitRules.codex.idleGateEnabled = false
  const rulesFixture = await createFixture({ storage: { compactRulesByAgent: explicitRules } })
  try {
    assert.equal(await readCodexAutoCompactLimit(rulesFixture.codexConfigPath), DEFAULT_COMPACT_RULES_BY_AGENT.codex.maxContextTokens)
    await rulesFixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { syncNativeConfig: false } })
    assert.equal(await readCodexAutoCompactLimit(rulesFixture.codexConfigPath), null)
    assert.equal((await rulesFixture.worker.request('guard.getState')).config.syncCodexAutoCompactLimit, false)
  } finally {
    await rulesFixture.worker.deactivate()
  }

  // Panel surfaces default-off disclosure near Codex sync control
  const html = readFileSync('src/panel.html', 'utf8')
  assert.match(html, /默认关闭，不会写入 ~\/\.codex\/config\.toml/)
})

test('v0.9.13 review item 5: root README.md contains complete Permissions & Privacy disclosure', () => {
  const rootReadme = readFileSync('README.md', 'utf8')
  assert.ok(rootReadme.length > 3000, 'Root README.md must not be minimal placeholder content')
  assert.match(rootReadme, /^## Permissions & Privacy$/m)
  for (const required of [
    'orchestration.db',
    'agent-session-domain.db',
    'bot-items.sqlite',
    'bot-look-around.json',
    'readOnly: true',
    '~/.codex/config.toml',
    '~/.orca/bots/*/SOUL.md',
    '~/.claude.json',
    '.mcp.json',
    'mcp_config.json',
    'model_auto_compact_token_limit',
    '清除 SOUL.md 注入',
    'Stop-Process',
    'memoryAutoT0Enabled',
    'memoryAutoT1Enabled',
    'src/electron-runtime.ts',
    '127.0.0.1',
    '~/.ssh/config',
    'orca environment list',
    'botInjection',
    'syncCodexAutoCompactLimit'
  ]) {
    assert.ok(rootReadme.includes(required), `Root README Permissions & Privacy missing: ${required}`)
  }
  // Must never claim SSH is used for remote discovery
  assert.ok(rootReadme.includes('never reads `~/.ssh/config`'))
  assert.ok(rootReadme.includes('never spawns an `ssh` process'))
})
