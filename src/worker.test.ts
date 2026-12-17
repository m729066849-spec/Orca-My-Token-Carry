import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { get as httpGet } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as delay } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { JsonValue } from 'orca/host'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  classifyDepthTier,
  classifyTaskCategory,
  extractRealUserPrompt,
  transcriptParser,
  type HistorySession,
  type LiveAgentInfo,
  type Measurement,
  type Workspace
} from './audit'
import {
  createKernelBridge,
  fallbackKernelCatalog,
  mergeKernelAgents,
  parseAgentModelsPayload,
  parseInstalledAgents,
  parseLiveAgentsPayload,
  runOrcaJson,
  type BotChatInfo,
  type KernelBridge,
  type TerminalIdentity
} from './kernel'
import {
  DEFAULT_COMPACT_RULES_BY_AGENT,
  canonicalModelStem,
  compileOrchestrationPrompt,
  compilePrompts,
  configDefaults,
  defaultPrompts,
  defaultRelayPromptText,
  defaultStageFenceConfig,
  defaultRoutingRules,
  defaultWorkerFencePromptText,
  limits,
  matchImportedRouteTarget,
  migrateRoutingRule,
  normalizeInjectionScope,
  normalizePrompts,
  occupancyCategories,
  RULE_MARKER,
  stripModelRouteGroupPrefix,
  type CallerIdentityKind,
  type InjectionScope,
  type KernelCatalog,
  type OccupancyCategory
} from './protocol'
import { clearCodexAutoCompactLimit, defaultCodexConfigPath, readCodexAutoCompactLimit, writeCodexAutoCompactLimit } from './codex-config'
import { CLAUDE_COMPACT_INSTRUCTION, planCompact } from './compact-channel'
import {
  CONTROLLER_SCRIPT, createFloatingWindowController, createPanelBridge, edgeBinary, floatingPrefs,
  initialFloatingState, resolvePanelAssetDir, within,
  type FloatingBounds, type FloatingControllerEvent, type FloatingWindowController, type FloatingWindowSnapshot
} from './floating-window'
import { readSessionLinks, type SessionLink } from './session-links'
import * as main from './worker'
import { assembleLedger, evaluateCompactNeed } from './audit'
import { compactAgent, normalizeCompactRules, validateCompactPatch, waterlineTone, type CompactAgent } from './compact-rules'


function transportTestRules(syncNativeConfig = true) {
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  for (const rule of Object.values(rules)) { rule.maxContextTokens = 150000; rule.maxTurnsInterval = 40 }
  rules.codex.syncNativeConfig = syncNativeConfig
  return rules
}

function snapshotHostCodexConfig(): string | null {
  try {
    return createHash('sha256').update(readFileSync(defaultCodexConfigPath())).digest('hex')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const hostCodexConfigBeforeTests = snapshotHostCodexConfig()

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
  botChats?: Map<string, BotChatInfo>
  botChatsOpen?: KernelBridge['botChatsOpen']
  readInjectionScopeIndex?: KernelBridge['readInjectionScopeIndex']
  lookupTerminalIdentitySync?: KernelBridge['lookupTerminalIdentitySync']
}): KernelBridge & { sentChats: { id: string; text: string }[]; openedChats: { id: string; botName: string }[] } {
  const sentChats: { id: string; text: string }[] = []
  const openedChats: { id: string; botName: string }[] = []
  return {
    sentChats,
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
    readInjectionScopeIndex: options?.readInjectionScopeIndex ?? (() => ({ byTerminal: new Map(), botSessionIds: new Set() })),
    lookupTerminalIdentitySync: options?.lookupTerminalIdentitySync ?? (() => ({ kind: 'unknown' })),
    async botChatsOpen(id, botName) {
      openedChats.push({ id, botName })
      return options?.botChatsOpen ? options.botChatsOpen(id, botName) : { ok: true, detail: '已聚焦' }
    },
    async sendChatMessage(id: string, text: string) {
      sentChats.push({ id, text })
      return options?.onChatSend ? options.onChatSend(id, text) : { ok: true, detail: `已通过 Chat 通道投递 ${text}` }
    }
  }
}

function fakeFloatingController() {
  let state = initialFloatingState()
  let foreground = true
  let rect: FloatingBounds = { x: 2988, y: 740, w: 440, h: 640 }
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
      rect = { x, y, w: 440, h: 640 }
      saveBounds()
      return state
    },
    async getState() { return state },
    async restore(prefs) { return update(prefs) },
    onEvent(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    async dispose() { calls.dispose++ }
  }
  return {
    controller, calls,
    move(bounds: FloatingBounds) { rect = bounds },
    cover() { foreground = false },
    minimize() { update({ iconic: true }) }
  }
}

async function createFixture(options?: {
  raw?: Measurement[]
  extraHistory?: HistorySession[]
  liveAgents?: LiveAgentInfo[]
  links?: Map<string, SessionLink>
  botChats?: Map<string, BotChatInfo>
  botChatsOpen?: KernelBridge['botChatsOpen']
  readInjectionScopeIndex?: KernelBridge['readInjectionScopeIndex']
  lookupTerminalIdentitySync?: KernelBridge['lookupTerminalIdentitySync']
  onChatSend?: KernelBridge['sendChatMessage']
  catalog?: KernelCatalog
  fetchCatalog?: KernelBridge['fetchCatalog']
  now?: () => number
  onScan?: () => Measurement[] | Promise<Measurement[]>
  results?: Record<string, unknown>
  storage?: Record<string, JsonValue>
  settings?: Record<string, JsonValue>
  codexConfigPath?: string
  floating?: FloatingWindowController
  panelBridge?: ReturnType<typeof createPanelBridge>
  skipPanelRequests?: boolean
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
      'workspace.list': { workspaces, truncated: false },
      'workspace.readContext': context,
      'agents.list': { agents },
      'agent.listSessions': { sessions: historyRows, truncated: false },
      'terminal.sendText': { accepted: true },
      'notifications.show': { delivered: true },
      ...options?.results
    },
    settings: {
      enablePromptInjection: configDefaults.enablePromptInjection,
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

  const kernel = createMockKernel(options)
  const analysisHome = await mkdtemp(join(tmpdir(), 'omcz-worker-'))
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
      bridge = options?.panelBridge ?? createPanelBridge(orca)
      runtime = main.createWorker(orca, {
        files: {
          async scan(_signal, publish) {
            const rows = options?.onScan ? await options.onScan() : rawList
            publish({ raw: rows, indexes: [] })
          }
        },
        kernel,
        readSessionLinks: async () => options?.links ?? new Map(),
        now: options?.now,
        analysisHome,
        codexConfigPath,
        floating: options?.floating ?? fakeFloatingController().controller,
        floatingHttpPort: 0,
        panelBridge: bridge
      })
    },
    deactivate: cleanup
  }, { host }).catch(async error => {
    await cleanup()
    throw error
  })

  try {
    if (!options?.skipPanelRequests) await worker.request('dispatch.get')
    if (rawList.length || options?.onScan) await worker.request('dispatch.refresh')
  } catch (error) {
    await worker.deactivate()
    throw error
  }
  return { worker, host, kernel, analysisHome, codexConfigPath, runtime, bridge }
}

test('contains zero deprecated billing, pool, gateway, handoff, or launch-override concepts', () => {
  const root = process.cwd()
  const filesToCheck = [
    'orca-plugin.json',
    'src/protocol.ts',
    'src/audit.ts',
    'src/audit-files.ts',
    'src/kernel.ts',
    'src/worker.ts',
    'src/panel.html',
    'src/panel.css',
    'src/panel-ui.js'
  ]
  const forbidden = [
    '免费池',
    '付费池',
    '订阅池占比',
    '可剥离额度',
    'Gateway',
    'hard-deny',
    'soft-handoff',
    'injectOnLaunch',
    'defaultCodexModel',
    'agent.launch.before',
    'HANDOFF_MARKER',
    'wasteCategory'
  ]
  for (const rel of filesToCheck) {
    const content = readFileSync(join(root, rel), 'utf8')
    for (const term of forbidden) {
      assert.equal(content.includes(term), false, `Found forbidden term "${term}" in ${rel}`)
    }
  }
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8'))
  assert.equal(manifest.id, 'token-dispatch-console')
  assert.equal(manifest.version, '0.4.0')
  assert.equal(manifest.name, 'omtc')
  assert.equal(manifest.engines.orca, '>=1.4.291')
  assert.deepEqual(manifest.contributes.hooks, [{ event: 'agent.prompt.before', onError: 'pass' }])
  assert.equal(manifest.contributes.panels, undefined)
  assert.equal(manifest.contributes.statusBarItems[0].command, 'dispatch.toggleFloating')
  assert.deepEqual(manifest.contributes.commands.map((command: { id: string }) => command.id), ['dispatch.refresh', 'dispatch.toggleFloating'])
  const [mcp] = manifest.contributes.mcpServers
  assert.equal(mcp.name, 'omtc-orchestration')
  assert.equal(mcp.command, 'node')
  assert.deepEqual(Object.keys(mcp).sort(), ['args', 'command', 'name'])
  assert.deepEqual(manifest.capabilities, [
    'history:read', 'workspace:read', 'workspace:write', 'agent:read', 'agent:launch',
    'terminal:send', 'storage:own', 'settings:own', 'notifications:show'
  ].map(kind => ({ kind })))
  assert.deepEqual(manifest.contributes.settings.map((setting: { key: string }) => setting.key), [
    'enablePromptInjection', 'autoCompactEnabled', 'maxContextTokens', 'guardShowWaiting', 'maxTurnsInterval',
    'compactCommand', 'extraOrchestrationNotes', 'agentRoutesIngestMode', 'syncCodexAutoCompactLimit'
  ])
})

test('status bar toggles a single floating window and keeps refresh independent', async () => {
  const fake = fakeFloatingController()
  const { worker, host, runtime } = await createFixture({ floating: fake.controller })
  try {
    assert.equal(runtime.floatingHttp.listening, false)
    await worker.command('dispatch.refresh')
    assert.equal(runtime.floatingHttp.listening, false)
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
    const root = join(directory, 'plugins', 'local.token-dispatch-console')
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
    assert.ok(status.some(item => item.text.includes('正在唤起悬浮窗')))
    assert.ok(!status.at(-1)?.text.includes('正在唤起悬浮窗'))
  } finally {
    await worker.deactivate()
  }
})

if (process.platform === 'win32') {
  test('Edge resolves from SystemDrive under the Orca worker environment allowlist', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'omtc-edge-lookup-'))
    try {
      const app = join(directory, 'Program Files (x86)', 'Microsoft', 'Edge', 'Application')
      const binary = join(app, 'msedge.exe')
      await mkdir(app, { recursive: true })
      await writeFile(binary, '')
      assert.equal(await edgeBinary({ SYSTEMDRIVE: directory, LOCALAPPDATA: join(directory, 'local') }), binary)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('floating PowerShell controller parses, compiles, and exits without opening Edge', async () => {
    const parse = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
$tokens = $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseInput([Console]::In.ReadToEnd(), [ref]$tokens, [ref]$errors)
if ($errors.Length -ne 0) { throw ($errors.Message -join ', ') }
$calls = $ast.FindAll({ param($node)
  $node -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -and
  $node.Static -and $node.Expression.Extent.Text -eq '[OmtcWindow]' -and $node.Member.Value -eq 'StartEdge'
}, $true)
if ($calls.Count -ne 1 -or $calls[0].Arguments.Count -ne 3 -or
    $calls[0].Arguments[0].Extent.Text -ne '$script:edgeJob') { throw 'StartEdge must receive the Edge job handle' }
$styleCalls = $ast.FindAll({ param($node)
  $node -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -and
  $node.Static -and $node.Expression.Extent.Text -eq '[OmtcWindow]' -and $node.Member.Value -eq 'StyleFloating'
}, $true)
if ($styleCalls.Count -ne 2) { throw 'StyleFloating must run on launch and restore' }
$fitCalls = $ast.FindAll({ param($node)
  $node -is [System.Management.Automation.Language.InvokeMemberExpressionAst] -and
  $node.Static -and $node.Expression.Extent.Text -eq '[OmtcWindow]' -and $node.Member.Value -eq 'FitContent'
}, $true)
if ($fitCalls.Count -ne 1 -or $fitCalls[0].Arguments.Count -ne 5 -or
    $fitCalls[0].Arguments[3].Extent.Text -ne '440' -or $fitCalls[0].Arguments[4].Extent.Text -ne '640') {
  throw 'Visible content must always be fixed at 440 by 640'
}
`
    const parsed = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand',
      Buffer.from(parse, 'utf16le').toString('base64')
    ], { input: CONTROLLER_SCRIPT, encoding: 'utf8', windowsHide: true, timeout: 10_000 })
    assert.equal(parsed.status, 0, parsed.error?.message ?? parsed.stderr)

    const directory = await mkdtemp(join(tmpdir(), 'omtc-floating-ready-'))
    const profileDir = join(directory, 'profile')
    const pidFile = `${profileDir}.pid.json`
    const diagnostics: string[] = []
    const createController = () => createFloatingWindowController({
      title: 'omtc-floating-ready-test', profileDir,
      getLaunchUrl() { throw new Error('This test must never open an Edge window') },
      log: line => diagnostics.push(line)
    })
    try {
      const controller = createController()
      let pid: number
      try {
        assert.deepEqual(await controller.setTopmost(true), { ...initialFloatingState(), connected: true })
        pid = JSON.parse(await readFile(pidFile, 'utf8')).psPid
        assert.ok(Number.isInteger(pid) && pid > 0)
        assert.equal(process.kill(pid, 0), true)
        assert.equal((await controller.close()).connected, false)
        assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
        await assert.rejects(readFile(pidFile), { code: 'ENOENT' })
        assert.equal((await controller.getState()).connected, false)
        await assert.rejects(readFile(pidFile), { code: 'ENOENT' })
        assert.equal((await controller.setTopmost(false)).connected, true)
        pid = JSON.parse(await readFile(pidFile, 'utf8')).psPid
      } finally {
        await controller.dispose()
      }
      assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' })
      await assert.rejects(readFile(pidFile), { code: 'ENOENT' })
      const hash = createHash('sha256').update(CONTROLLER_SCRIPT).digest('hex')
      const dll = join(directory, `omtc-floating-${hash}.dll`)
      const compiledAt = (await stat(dll)).mtimeMs
      const restarted = createController()
      try {
        assert.deepEqual(await restarted.setTopmost(true), { ...initialFloatingState(), connected: true })
        assert.equal((await stat(dll)).mtimeMs, compiledAt)
        assert.deepEqual(diagnostics, [])
      } finally {
        await restarted.dispose()
      }
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
}

test('floating window persists only compact coordinates and topmost; minimize restores and close relaunches', async () => {
  const fake = fakeFloatingController()
  const { worker, host } = await createFixture({ floating: fake.controller })
  const compactBounds = { x: 2800, y: 730, w: 440, h: 640 }
  try {
    assert.deepEqual(floatingPrefs({ mode: 'wide', wideBounds: compactBounds, compactBounds: { ...compactBounds, w: 1020 } }), { topmost: true, compactBounds })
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
    assert.deepEqual(host.data().storage.floatingWindow, { topmost: false, compactBounds })
    await assert.rejects(worker.request('window.move', { x: NaN, y: 2 }), { code: 'invalid_params' })
    await assert.rejects(worker.request('window.move', { x: 1, y: 100001 }), { code: 'invalid_params' })
  } finally { await worker.deactivate() }
  const restarted = await createFixture({ storage: host.data().storage })
  try {
    assert.equal(restarted.runtime.floatingHttp.listening, false)
    assert.deepEqual(floatingPrefs(await restarted.worker.request('window.getState')), { topmost: false, compactBounds })
  } finally { await restarted.worker.deactivate() }
})

const browserHeaders = { 'Sec-Fetch-Site': 'same-origin' }
type FloatingHttp = ReturnType<typeof main.createWorker>['floatingHttp']

async function floatingCookie(http: FloatingHttp) {
  const response = await fetch(http.launchUrl, { headers: { 'Sec-Fetch-Site': 'none' }, redirect: 'manual' })
  const cookie = response.headers.get('set-cookie') ?? ''
  assert.equal(response.status, 303)
  assert.equal(response.headers.get('location'), '/')
  assert.match(cookie, /^omtc_sid=[0-9a-f]{48}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=86400$/)
  assert.equal(response.headers.get('access-control-allow-origin'), null)
  await response.text()
  return cookie.split(';')[0]!
}

async function readEventStream(http: FloatingHttp, cookie: string) {
  const response = await fetch(`${http.origin}/api/events`, { headers: { ...browserHeaders, Cookie: cookie } })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /^text\/event-stream/)
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
  let buffered = ''
  return {
    reader,
    async next() {
      while (!buffered.includes('\n\n')) {
        const { value, done } = await within(reader.read(), 1000, () => { throw new Error('SSE event timed out') })
        if (done) throw new Error('SSE ended before the next event')
        buffered += value
      }
      const boundary = buffered.indexOf('\n\n')
      const event = buffered.slice(0, boundary)
      buffered = buffered.slice(boundary + 2)
      return event
    }
  }
}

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
    await deny(await post('dispatch.get', {}, { Cookie: 'omtc_sid=' + 'a'.repeat(48) }))
    for (const token of ['bad', 'z'.repeat(64)]) {
      await deny(await fetch(`${http.origin}/?token=${token}`, { headers: browserHeaders, redirect: 'manual' }))
    }
    await deny(await fetch(http.launchUrl, { headers: { ...browserHeaders, Origin: 'http://evil.example' }, redirect: 'manual' }))
    const cookie = await floatingCookie(http)
    const headers = { ...browserHeaders, Cookie: cookie }
    await deny(await post('dispatch.get', {}, { Cookie: cookie, Origin: 'http://evil.example' }))
    await deny(await fetch(http.origin, { headers: { Cookie: cookie } }))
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
    assert.match(await first.next(), /^event: window\.state\.changed\ndata: .*"connected":true/)
    second = await readEventStream(http, cookie)
    assert.equal(await second.next(), 'event: ready\ndata: {}')
    assert.match(await second.next(), /^event: window\.state\.changed/)
    assert.match(await first.next(), /^event: window\.state\.changed/)
    bridge.events.emit('dispatch.changed', { revision: 101 })
    for (const stream of [first, second]) assert.equal(await stream.next(), 'event: dispatch.changed\ndata: {"revision":101}')
    await post('window.setTopmost', { value: false }, { Cookie: cookie }).then(res => res.text())
    assert.match(await first.next(), /^event: window\.state\.changed\ndata: .*"topmost":false/)
    await second.reader.cancel()
    assert.match(await first.next(), /^event: window\.state\.changed/)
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
      'dispatch.get', 'dispatch.config.get', 'dispatch.config.save', 'dispatch.openSession', 'routes.export',
      'routes.import', 'analysis.preparePrompt', 'analysis.loadRoutesFile', 'kernel.getModels', 'kernel.refreshModels',
      'guard.getState', 'guard.setEnabled', 'guard.rules.patch', 'guard.rules.reset', 'guard.preferences.patch', 'session.sendCompact', 'dispatch.refresh', 'window.getState', 'window.setTopmost', 'window.minimize', 'window.close', 'window.move'
    ]) assert.ok(bridge.rpc.has(name), name)
    const signal = new AbortController().signal
    const result = await bridge.rpc.invoke('dispatch.get', {}, signal)
    assert.ok(result && typeof result === 'object' && 'sessions' in result)
    await assert.rejects(bridge.rpc.invoke('unknown', undefined, signal), { code: 'unknown_method', message: 'unknown_method' })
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
    assert.match(await stream.next(), /^event: window\.state\.changed/)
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

test('parses kernel CLI payloads and compiles UI routing matrix synchronously into agent.prompt.before', async () => {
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
    readInjectionScopeIndex: () => ({
      byTerminal: new Map([['t-main', { kind: 'bot_worker' }]]),
      botSessionIds: new Set()
    })
  })
  try {
    const t0 = performance.now()
    const orch = await worker.hooks.fire('agent.prompt.before', {
      agent: 'antigravity',
      terminalId: 't-main',
      inputKind: 'orchestration',
      prompt: '请拆分本需求并分派子任务'
    })
    const elapsed = performance.now() - t0
    assert.ok(elapsed < 50, `Hook took ${elapsed}ms`)
    assert.equal(orch.kind, 'continue')
    if (orch.kind !== 'continue') throw new Error('expected continue')
    assert.ok(orch.event.prompt.startsWith(RULE_MARKER))
    assert.ok(orch.event.prompt.includes('--agent claude --model kk-gpt/deepseek-v4.1-flash-1017'))
    assert.ok(orch.event.prompt.includes('--agent antigravity --model gemini-4-neon --effort high'))
    assert.ok(orch.event.prompt.includes('--agent codex --model gpt-6.3-astra --effort xhigh'))

    // Idempotent if already marked
    const second = await worker.hooks.fire('agent.prompt.before', {
      agent: 'antigravity',
      terminalId: 't-main',
      inputKind: 'orchestration',
      prompt: orch.event.prompt
    })
    assert.deepEqual(second, orch)

    const promptEvent = { agent: 'codex', terminalId: 't-main', prompt: '继续执行测试' }
    const driving = await worker.hooks.fire('agent.prompt.before', { ...promptEvent, inputKind: 'driving' })
    assert.equal(driving.kind === 'continue' && driving.event.prompt, promptEvent.prompt)
    const launch = await worker.hooks.fire('agent.prompt.before', { ...promptEvent, inputKind: 'launch' })
    assert.ok(launch.kind === 'continue' && launch.event.prompt.includes('长程四棒拆单铁律'))
    assert.ok(launch.kind === 'continue' && launch.event.prompt.includes('git diff --check'))

    // Custom routing update hot-reloads in memory immediately
    const customRules = [
      ...defaultRoutingRules.slice(0, 1),
      {
        id: 'custom-sql',
        icon: '🗄️',
        taskName: 'SQL 调优',
        taskDesc: '慢查询分析',
        primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'max' },
        fallbacks: [
          { agent: '', model: '未匹配模型', effort: '' },
          { agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' },
          { agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' }
        ],
        enabled: true
      }
    ]
    const { prompts: _prompts, ...legacyConfig } = configDefaults
    await worker.request('dispatch.config.save', {
      config: { ...legacyConfig, routingRules: customRules, extraOrchestrationNotes: '优先跑单测。' }
    })
    const updated = await worker.hooks.fire('agent.prompt.before', {
      agent: 'codex',
      terminalId: 't-main',
      inputKind: 'orchestration',
      prompt: '分派任务'
    })
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('SQL 调优'))
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('--effort max'))
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('主路由: --agent codex --model gpt-6.2-sol --effort max'))
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('次级路由（备选1）: --agent claude --model kk-gpt/gpt-6.2-sol --effort high'))
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('次级路由（备选2）: --agent codex --model kk-gpt/hy4flash-free'))
    assert.ok(updated.kind === 'continue' && !updated.event.prompt.includes('未匹配模型'))
    assert.ok(updated.kind === 'continue' && updated.event.prompt.includes('优先跑单测。'))
    const fenceOff = { ...defaultStageFenceConfig, playbookEnabled: false, workerFenceEnabled: false }
    assert.equal(compileOrchestrationPrompt(
      [{ ...customRules[1], primary: { agent: 'codex', model: '', effort: '' } }], fenceOff
    ), '')

    const catalog = await worker.request('kernel.refreshModels')
    assert.ok(catalog.agents.length >= 3)
    assert.equal(compileOrchestrationPrompt([], fenceOff), '')
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

const scopeScenarios: { scope: InjectionScope; kinds: CallerIdentityKind[]; allowed: CallerIdentityKind[] }[] = [
  { scope: 'bot_only', kinds: ['bot', 'bot_worker', 'harness_worker', 'harness_tui', 'unknown'], allowed: ['bot', 'bot_worker'] },
  { scope: 'all', kinds: ['harness_tui', 'unknown'], allowed: ['harness_tui', 'unknown'] }
]

for (const { scope, kinds, allowed } of scopeScenarios) {
  test(`PTY injection matrix for ${scope}`, async () => {
    const { worker } = await createFixture({
      storage: scope === 'all' ? { injectionScope: scope } : {},
      readInjectionScopeIndex: () => ({
        byTerminal: new Map(kinds.map(kind => [`t-${kind}`, { kind }])),
        botSessionIds: new Set()
      }),
      lookupTerminalIdentitySync: () => { throw new Error('Warm hook should skip SQLite lookup') }
    })
    try {
      assert.equal((await worker.request('dispatch.config.get')).injectionScope, scope)
      const prompt = '运行任务'
      for (const kind of kinds) {
        for (const inputKind of ['launch', 'orchestration', 'driving'] as const) {
          const start = performance.now()
          const result = await worker.hooks.fire('agent.prompt.before', { agent: 'codex', terminalId: `t-${kind}`, inputKind, prompt })
          assert.ok(performance.now() - start < 50)
          assert.equal(result.kind, 'continue')
          if (result.kind !== 'continue') throw new Error('expected continue')
          if (inputKind !== 'driving' && allowed.includes(kind)) {
            assert.ok(result.event.prompt.startsWith(RULE_MARKER))
            assert.ok(result.event.prompt.endsWith(prompt))
          } else {
            assert.equal(result.event.prompt, prompt)
          }
        }
      }
      assert.deepEqual(worker.refusals, [])
    } finally {
      await worker.deactivate()
    }
  })
}

test('cold PTY hook fails closed, looks up each miss once and refreshes the index in the background', async () => {
  const lookedUp: string[] = []
  let indexReads = 0
  let refreshed = false
  const { worker } = await createFixture({
    readInjectionScopeIndex: () => {
      indexReads++
      return {
        byTerminal: refreshed ? new Map([['t-unknown', { kind: 'bot_worker' }]]) : new Map(),
        botSessionIds: new Set()
      }
    },
    lookupTerminalIdentitySync: terminalId => {
      lookedUp.push(terminalId)
      return { kind: terminalId === 't-confirmed' ? 'bot_worker' : 'unknown' }
    }
  })
  const prompt = '冷启动时运行任务'
  const fire = (terminalId: string) => worker.hooks.fire('agent.prompt.before', {
    agent: 'codex', terminalId, inputKind: 'launch', prompt
  })
  try {
    const initialReads = indexReads
    const start = performance.now()
    const cold = await fire('t-unknown')
    assert.ok(performance.now() - start < 50)
    assert.equal(cold.kind === 'continue' && cold.event.prompt, prompt)
    assert.deepEqual(await fire('t-unknown'), cold)
    const confirmed = await fire('t-confirmed')
    assert.ok(confirmed.kind === 'continue' && confirmed.event.prompt.startsWith(RULE_MARKER))
    assert.deepEqual(lookedUp, ['t-unknown', 't-confirmed'])
    assert.equal(indexReads, initialReads)
    refreshed = true
    const deadline = Date.now() + 2_000
    while (indexReads === initialReads && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10))
    assert.ok(indexReads > initialReads, 'The cold lookup should schedule a background index refresh')
    const warm = await fire('t-unknown')
    assert.ok(warm.kind === 'continue' && warm.event.prompt.startsWith(RULE_MARKER))
    assert.deepEqual(lookedUp, ['t-unknown', 't-confirmed'])
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('PTY scope cross-checks bound Bot sessions and worker creators against Bot chats', async () => {
  const bot = { botName: '测试 Bot', title: 'Bot 会话', closed: false, home: true }
  const { worker } = await createFixture({
    extraHistory: [history('native-bot')],
    links: new Map([['native-bot', chatLink('bot-session', 'native-bot')]]),
    botChats: new Map([['bot-session', bot]]),
    readInjectionScopeIndex: () => ({
      byTerminal: new Map<string, TerminalIdentity>([
        ['t-native-bot', { kind: 'unknown' }],
        ['t-bot-worker', { kind: 'harness_worker', creatorSessionId: 'bot-session' }]
      ]),
      botSessionIds: new Set()
    })
  })
  try {
    for (const terminalId of ['t-native-bot', 't-bot-worker']) {
      const result = await worker.hooks.fire('agent.prompt.before', {
        agent: 'codex', terminalId, inputKind: 'orchestration', prompt: 'Bot 分派任务'
      })
      assert.ok(result.kind === 'continue' && result.event.prompt.startsWith(RULE_MARKER))
    }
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

test('scope migrates old storage, broadcasts changes and round-trips through save, restart and route packages', async () => {
  const { worker, host } = await createFixture({ storage: { routingRules: [] } })
  let savedStorage: Record<string, JsonValue>
  try {
    const config = await worker.request('dispatch.config.get')
    assert.equal(config.injectionScope, 'bot_only')
    const saved = await worker.request('dispatch.config.save', { config: { ...config, injectionScope: 'all' } })
    assert.equal(saved.injectionScope, 'all')
    assert.equal(host.data().storage.injectionScope, 'all')
    assert.equal(host.data().settings.injectionScope, undefined)
    assert.deepEqual(worker.posts.filter(post => post.event === 'dispatch.config.changed').at(-1)?.payload, saved)
    const { injectionScope: _injectionScope, ...legacyConfig } = saved
    assert.equal((await worker.request('dispatch.config.save', { config: legacyConfig })).injectionScope, 'all')
    savedStorage = host.data().storage as Record<string, JsonValue>
  } finally {
    await worker.deactivate()
  }
  const restarted = await createFixture({ storage: savedStorage })
  try {
    const config = await restarted.worker.request('dispatch.config.get')
    assert.equal(config.injectionScope, 'all')
    const exported = await restarted.worker.request('routes.export')
    assert.equal(exported.injectionScope, 'all')
    const legacy = await restarted.worker.request('routes.import', { json: exported.rules })
    assert.equal(legacy.injectionScope, undefined)
    assert.equal((await restarted.worker.request('dispatch.config.get')).injectionScope, 'all')
    await restarted.worker.request('dispatch.config.save', { config: { ...config, injectionScope: 'bot_only' } })
    const preview = await restarted.worker.request('routes.import', { json: exported, persist: false })
    assert.equal(preview.injectionScope, 'all')
    assert.equal(restarted.host.data().storage.injectionScope, 'bot_only')
    const imported = await restarted.worker.request('routes.import', { json: exported })
    assert.equal(imported.injectionScope, 'all')
    assert.equal(restarted.host.data().storage.injectionScope, 'all')
    assert.deepEqual(await restarted.worker.request('routes.export'), exported)
    assert.deepEqual(restarted.worker.posts.filter(post => post.event === 'dispatch.config.changed').at(-1)?.payload,
      await restarted.worker.request('dispatch.config.get'))
    assert.deepEqual(restarted.worker.refusals, [])
  } finally {
    await restarted.worker.deactivate()
  }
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
      state: 'waiting',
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
      state: 'waiting',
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
    const expected = { id: 'orca_session_id:' + chatId, text: CLAUDE_COMPACT_INSTRUCTION }
    assert.deepEqual(kernel.sentChats[0], expected)

    const manualRes = await worker.request('session.sendCompact', { key: `claude:${native}` })
    assert.equal(manualRes.ok, true)
    assert.equal(manualRes.entry?.trigger, 'manual')
    assert.equal(manualRes.entry?.channel, 'chat')
    assert.deepEqual(kernel.sentChats, [expected, expected])

    const guard = await worker.request('guard.getState')
    assert.deepEqual(guard.onlineSessions, [])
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

test('exports portable models and imports all targets with preview, persistence, and hot prompt injection', async () => {
  const { worker, host } = await createFixture({ storage: { injectionScope: 'all' } })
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
    const fired = await worker.hooks.fire('agent.prompt.before', {
      agent: 'codex', terminalId: 't1', inputKind: 'orchestration', prompt: '分派任务'
    })
    assert.ok(fired.kind === 'continue' && fired.event.prompt.includes('导入规则'))
    assert.ok(fired.kind === 'continue' && !fired.event.prompt.includes('gpt-6.1-sol'))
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
      assert.deepEqual(kernel.sentChats, [{ id: 'orca_session_id:' + orcaId, text: CLAUDE_COMPACT_INSTRUCTION }])
      assert.equal(host.callsOf('terminal.sendText').length, 0)
    } finally {
      await worker.deactivate()
    }
  } finally {
    db.close()
    await rm(home, { recursive: true, force: true })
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
    assert.deepEqual(kernel.sentChats, [{ id: 'orca_session_id:' + active, text: CLAUDE_COMPACT_INSTRUCTION }])
  } finally {
    await worker.deactivate()
  }
})

test('Codex engine sync publishes the saved threshold and skips duplicate safe-point dispatch', async () => {
  const { worker, host, kernel, codexConfigPath } = await createFixture({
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
    assert.deepEqual(initial.codexEngineSync, { enabled: true, requested: true, operation: 'write', synced: true, configuredLimit: 200_000, configPath: codexConfigPath })
    assert.equal(await readCodexAutoCompactLimit(codexConfigPath), 200_000)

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

test('Antigravity sends the bare slash command on both the safe point and manual Chat paths', async () => {
  const agent = 'antigravity'
  const orcaSessionId = 'agy-chat'
  const native = 'agy-native'
  const key = agent + ':' + native
  const { worker, host, kernel } = await createFixture({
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
    assert.equal(after.sessions.find(row => row.key === 'claude:auto')?.compactStatus, 'dispatched')
    const status = await worker.request('guard.getState')
    assert.equal(status.compactLogs[0].detail, '已自动下发 /compact 指令（渠道已接收，当前轮收尾执行）')
    await worker.emit('agent.status.changed', { ...event, state: 'working' })
    const active = (await worker.request('guard.getState')).onlineSessions.find(row => row.key === 'claude:auto')!
    assert.equal(active.compactStatus, 'pending_turn_end')
    assert.ok(active.compactStatusDetail?.includes('180 秒 / 8 轮'))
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
  const rows = [measured('race', { agent: 'claude', currentContext: 175_000 })]
  const event = { workspaceId: 'local', paneKey: 'old-race-pane', sessionId: 'race', receivedAt: 3000 }
  let startNextTurn: (() => Promise<void>) | undefined
  const { worker, host, kernel } = await createFixture({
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
    assert.ok((await kernel.sendChatMessage('chat-id', CLAUDE_COMPACT_INSTRUCTION)).ok)
    assert.ok((await kernel.sendChatMessage('orca_session_id:agy-chat', '/compact')).ok)
    assert.deepEqual(calls[4], ['bot', 'chats', 'open', 'chat-id', '--bot', 'test-bot', '--focus', '--environment', 'local', '--json'])
    assert.deepEqual(calls[5], ['agent', 'send', 'orca_session_id:chat-id', CLAUDE_COMPACT_INSTRUCTION, '--environment', 'local', '--json'])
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

test('prompt boxes save and hot-inject independently, with priority over legacy fields', async () => {
  const { worker, host } = await createFixture({ storage: { injectionScope: 'all' } })
  try {
    const config = await worker.request('dispatch.config.get')
    assert.deepEqual(config.stageFenceConfig, defaultStageFenceConfig)
    assert.deepEqual(config.prompts, defaultPrompts)
    for (const term of ['长程四棒拆单铁律', '①', '②', '③', '④']) {
      assert.ok(config.prompts.relayPrompt.text.includes(term), term)
    }
    for (const term of ['static_only', 'tsc --noEmit', 'node --check', 'git diff --check']) {
      assert.ok(config.prompts.workerFencePrompt.text.includes(term), term)
    }

    const relayText = '自定义协调段落\n  保留内部缩进。'
    const workerText = '自定义执行段落\n  保留内部缩进。'
    const save = (relayEnabled: boolean, workerEnabled: boolean) => worker.request('dispatch.config.save', {
      config: {
        ...config,
        routingRules: [],
        extraOrchestrationNotes: '旧版备注',
        stageFenceConfig: { ...config.stageFenceConfig, customRule: '旧版围栏' },
        prompts: {
          relayPrompt: { enabled: relayEnabled, text: relayText },
          workerFencePrompt: { enabled: workerEnabled, text: workerText }
        }
      }
    })
    const prompt = '做本棒工作'
    const launch = () => worker.hooks.fire('agent.prompt.before', {
      agent: 'codex', terminalId: 't-fence', inputKind: 'launch', prompt
    })
    const saved = await save(true, true)
    assert.deepEqual(host.data().storage.promptBoxes, saved.prompts)
    const both = await launch()
    assert.equal(both.kind === 'continue' && both.event.prompt, [RULE_MARKER, relayText, workerText, prompt].join('\n\n'))
    await save(false, true)
    const fenceOnly = await launch()
    assert.equal(fenceOnly.kind === 'continue' && fenceOnly.event.prompt, [RULE_MARKER, workerText, prompt].join('\n\n'))
    await save(true, false)
    const relayOnly = await launch()
    assert.equal(relayOnly.kind === 'continue' && relayOnly.event.prompt, [RULE_MARKER, relayText, prompt].join('\n\n'))
    const disabled = await save(false, false)
    assert.equal(compilePrompts(disabled.prompts, disabled.routingRules), '')
    const unchanged = await launch()
    assert.equal(unchanged.kind === 'continue' && unchanged.event.prompt, prompt)
    assert.deepEqual(worker.refusals, [])
  } finally {
    await worker.deactivate()
  }
})

test('normalizes partial prompt boxes without consulting legacy fields', () => {
  const text = '自'.repeat(limits.promptBoxMax)
  const fenceOff = { ...defaultStageFenceConfig, playbookEnabled: false, workerFenceEnabled: false }
  assert.deepEqual(normalizePrompts({ relayPrompt: { enabled: false, text: `  ${text}截断  ` } }, fenceOff, '旧备注'), {
    relayPrompt: { enabled: false, text },
    workerFencePrompt: defaultPrompts.workerFencePrompt
  })
  assert.deepEqual(normalizePrompts({ workerFencePrompt: { text: '  ' } }, fenceOff, '旧备注'), {
    relayPrompt: defaultPrompts.relayPrompt,
    workerFencePrompt: { enabled: true, text: '' }
  })
})

test('hydrate migrates legacy settings once and keeps later edits across restarts', async () => {
  const stageFenceConfig = {
    ...defaultStageFenceConfig,
    selfCheckBoundary: 'unit_15s',
    playbookEnabled: false,
    workerFenceEnabled: false,
    customRule: '围栏自定义规则'
  }
  const notes = '自定义备注第一行\n  自定义备注第二行'
  const settings = { extraOrchestrationNotes: `  ${notes}\n` }
  const first = await createFixture({ storage: { stageFenceConfig, routingRules: [] }, settings })
  let editedStorage: Record<string, JsonValue>
  try {
    const config = await first.worker.request('dispatch.config.get')
    assert.deepEqual(config.prompts.relayPrompt, { enabled: true, text: notes })
    assert.equal(config.prompts.workerFencePrompt.enabled, false)
    assert.ok(config.prompts.workerFencePrompt.text.includes('15 秒'))
    assert.ok(config.prompts.workerFencePrompt.text.endsWith(stageFenceConfig.customRule))
    assert.deepEqual(first.host.data().storage.promptBoxes, config.prompts)
    assert.equal(compilePrompts(config.prompts, config.routingRules), `${RULE_MARKER}\n\n${notes}`)
    await first.worker.request('dispatch.config.save', {
      config: {
        ...config,
        prompts: {
          relayPrompt: { enabled: false, text: '修改后的协调提示词' },
          workerFencePrompt: { enabled: true, text: '修改后的执行提示词' }
        }
      }
    })
    editedStorage = first.host.data().storage
  } finally {
    await first.worker.deactivate()
  }
  const restarted = await createFixture({ storage: editedStorage, settings })
  try {
    const config = await restarted.worker.request('dispatch.config.get')
    assert.deepEqual(config.prompts, {
      relayPrompt: { enabled: false, text: '修改后的协调提示词' },
      workerFencePrompt: { enabled: true, text: '修改后的执行提示词' }
    })
    assert.deepEqual(restarted.host.data().storage.promptBoxes, editedStorage.promptBoxes)
  } finally {
    await restarted.worker.deactivate()
  }
})

test('route packages round-trip prompt boxes and migrate legacy-only packages', async () => {
  const { worker, host } = await createFixture()
  try {
    const config = await worker.request('dispatch.config.get')
    const prompts = {
      relayPrompt: { enabled: false, text: '导出的协调提示词' },
      workerFencePrompt: { enabled: true, text: '导出的执行提示词' }
    }
    await worker.request('dispatch.config.save', { config: { ...config, routingRules: [], prompts } })
    const exported = await worker.request('routes.export')
    assert.deepEqual(exported.prompts, prompts)
    assert.deepEqual(exported.stageFenceConfig, config.stageFenceConfig)

    const stageFenceConfig = {
      ...defaultStageFenceConfig, selfCheckBoundary: 'unit_15s', playbookEnabled: false, workerFenceEnabled: false
    }
    const legacy = await worker.request('routes.import', {
      json: { format: exported.format, rules: [], stageFenceConfig }
    })
    assert.equal(legacy.saved, true)
    assert.deepEqual(legacy.stageFenceConfig, stageFenceConfig)
    assert.deepEqual(host.data().storage.stageFenceConfig, stageFenceConfig)
    assert.deepEqual(legacy.prompts?.relayPrompt, { enabled: false, text: defaultRelayPromptText })
    assert.equal(legacy.prompts?.workerFencePrompt.enabled, false)
    assert.ok(legacy.prompts?.workerFencePrompt.text.includes('15 秒'))
    assert.deepEqual(host.data().storage.promptBoxes, legacy.prompts)
    assert.equal(compilePrompts(legacy.prompts, legacy.rules), '')

    const preview = await worker.request('routes.import', {
      json: { format: exported.format, rules: [], ...prompts }, persist: false
    })
    assert.deepEqual(preview.prompts, prompts)
    assert.deepEqual(host.data().storage.promptBoxes, legacy.prompts)
    const restored = await worker.request('routes.import', { json: exported })
    assert.deepEqual(restored.prompts, prompts)
    assert.deepEqual(host.data().storage.promptBoxes, prompts)
    assert.deepEqual(await worker.request('routes.export'), exported)
    assert.deepEqual(worker.posts.filter(post => post.event === 'dispatch.routes.updated').at(-1)?.payload, restored)
  } finally {
    await worker.deactivate()
  }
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

test('panel UI exposes v0.4.0 runtime injection scope switcher, dual prompt boxes, Codex sync controls, clean DOM, and unique IDs', () => {
  const root = process.cwd()
  const manifest = JSON.parse(readFileSync(join(root, 'orca-plugin.json'), 'utf8')) as { version?: string }
  const html = readFileSync(join(root, 'src/panel.html'), 'utf8')
  const js = readFileSync(join(root, 'src/panel-ui.js'), 'utf8')
  const css = readFileSync(join(root, 'src/panel.css'), 'utf8')

  assert.equal(manifest.version, '0.4.0')
  assert.ok(html.includes('v0.4.0'))
  assert.ok(html.includes('aria-label="omtc v0.4.0"'))
  for (const staleVer of ['0.3.5', '0.3.4', '0.3.3', '0.3.2']) {
    assert.equal(html.includes(staleVer), false, `Stale version "${staleVer}" still in src/panel.html`)
    assert.equal(js.includes(staleVer), false, `Stale version "${staleVer}" still in src/panel-ui.js`)
  }

  for (const id of [
    'float-window-controls',
    'btn-float-topmost',
    'btn-float-minimize',
    'btn-float-close',
    'float-sync-status',
    'injection-scope-row',
    'injection-scope-badge',
    'injection-scope-hint',
    'btn-scope-bot-only',
    'btn-scope-all',
    'cfg-sync-codex',
    'codex-sync-status-row',
    'codex-sync-badge',
    'codex-sync-label',
    'codex-sync-meta',
    'cfg-relay-enabled',
    'cfg-relay-prompt',
    'btn-reset-relay-prompt',
    'cfg-worker-fence-enabled',
    'cfg-worker-fence-prompt',
    'btn-reset-worker-fence-prompt',
    'btn-save-prompts',
    'stage-fence-status'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `Missing #${id} in src/panel.html`)
  }
  for (const attr of [
    'data-injection-scope="bot_only"',
    'data-injection-scope="all"',
    '运行时注入范围',
    '仅 Bot（默认）',
    'Bot + Harness 全部'
  ]) {
    assert.ok(html.includes(attr), `Missing "${attr}" in src/panel.html`)
  }
  for (const title of ['长程四棒拆单 &amp; Worker 防越界约束', '执行层 · Worker 单棒职责紧箍咒']) {
    assert.ok(html.includes(title), `Missing title "${title}" in src/panel.html`)
  }
  for (const removed of [
    'data-self-check',
    'stage-relay-strip',
    'cfg-stage-playbook',
    'worker-fence-body',
    'cfg-ban-heavy-tests',
    'cfg-ban-deploy',
    'cfg-ban-unasked-push',
    'cfg-fence-custom-rule',
    'btn-copy-stage-fence',
    'cfg-extra-notes',
    'routing-preview'
  ]) {
    assert.equal(html.includes(removed), false, `Removed legacy token "${removed}" still in src/panel.html`)
  }

  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
  assert.equal(new Set(ids).size, ids.length, 'Duplicate DOM id found in src/panel.html')

  for (const token of [
    'DEFAULT_INJECTION_SCOPE',
    'normalizeInjectionScope',
    'renderInjectionScopeControls',
    '#injection-scope-row',
    '#injection-scope-badge',
    '#injection-scope-hint',
    '[data-injection-scope]',
    '已保存运行时注入范围（新会话/重连 MCP 生效）',
    '运行时注入总开关已关闭，当前 PTY 会话均跳过 Hook 注入。',
    'engine_native_auto',
    '⚡ 引擎自动压缩（手动兜底）',
    '⚡ Codex 引擎原生自动压缩已托管',
    '⚡ 引擎原生自动压缩',
    '⚡ 原生 /compact 通道',
    'codexEngineSync',
    'syncCodexAutoCompactLimit',
    'syncNativeConfig',
    '#codex-sync-badge',
    '#codex-sync-label',
    '#codex-sync-meta',
    'renderPromptBoxes',
    'readDraftPromptsFromDom',
    '#cfg-relay-enabled',
    '#cfg-relay-prompt',
    '#btn-reset-relay-prompt',
    '#cfg-worker-fence-enabled',
    '#cfg-worker-fence-prompt',
    '#btn-reset-worker-fence-prompt',
    '#btn-save-prompts',
    '#stage-fence-status'
  ]) {
    assert.ok(js.includes(token), `Missing "${token}" in src/panel-ui.js`)
  }
  for (const removedJs of ['customRuleSaveTimer', '#cfg-extra-notes', '#routing-preview', 'data-self-check']) {
    assert.equal(js.includes(removedJs), false, `Removed legacy JS token "${removedJs}" still in src/panel-ui.js`)
  }

  assert.ok(css.includes('.injection-scope-row'))
  assert.ok(css.includes('.injection-scope-head'))
  assert.ok(css.includes('.injection-scope-row.is-disabled'))
  assert.ok(css.includes('.pill-cap-engine'))
  assert.ok(css.includes('#codex-sync-status-row'))
  assert.ok(css.includes('.stage-fence-card .textarea'))
  assert.ok(css.includes('.stage-fence-card .textarea.is-disabled'))
  for (const removedCss of [
    '.stage-relay-strip',
    '.stage-step',
    '.stage-num',
    '.stage-arrow',
    '.worker-fence-body',
    '.boundary-seg',
    '.boundary-btn',
    '.boundary-tag',
    '.redline-list',
    '.redline-check',
    '.fence-custom-input'
  ]) {
    assert.equal(css.includes(removedCss), false, `Removed legacy CSS "${removedCss}" still in src/panel.css`)
  }
})

test('panel-ui.js default prompt constants and injectionScope normalizer stay synced with orchestration.mjs', () => {
  const js = readFileSync(join(process.cwd(), 'src/panel-ui.js'), 'utf8')
  const start = js.indexOf('const DEFAULT_INJECTION_SCOPE')
  const end = js.indexOf('const DEFAULT_STAGE_FENCE')
  assert.ok(start >= 0 && end > start, 'Could not locate scope/prompt constant declarations in src/panel-ui.js')
  const snippet = js.slice(start, end)
  const extracted = runInNewContext(
    `${snippet};\n({ DEFAULT_INJECTION_SCOPE, normalizeInjectionScope, PROMPT_BOX_MAX, DEFAULT_RELAY_PROMPT, DEFAULT_WORKER_FENCE_PROMPT, DEFAULT_PROMPTS })`,
    Object.create(null)
  ) as {
    DEFAULT_INJECTION_SCOPE: InjectionScope
    normalizeInjectionScope: (raw: unknown) => InjectionScope
    PROMPT_BOX_MAX: number
    DEFAULT_RELAY_PROMPT: string
    DEFAULT_WORKER_FENCE_PROMPT: string
    DEFAULT_PROMPTS: typeof defaultPrompts
  }
  assert.equal(extracted.DEFAULT_INJECTION_SCOPE, configDefaults.injectionScope)
  assert.equal(extracted.DEFAULT_INJECTION_SCOPE, 'bot_only')
  for (const sample of ['bot_only', 'all', 'invalid', '', null, undefined, 123, {}]) {
    assert.equal(extracted.normalizeInjectionScope(sample), normalizeInjectionScope(sample))
  }
  assert.equal(extracted.normalizeInjectionScope('bot_only'), 'bot_only')
  assert.equal(extracted.normalizeInjectionScope('all'), 'all')
  assert.equal(extracted.normalizeInjectionScope('invalid'), 'bot_only')
  assert.equal(extracted.normalizeInjectionScope(undefined), 'bot_only')
  assert.equal(extracted.PROMPT_BOX_MAX, limits.promptBoxMax)
  assert.equal(extracted.DEFAULT_RELAY_PROMPT, defaultRelayPromptText)
  assert.equal(extracted.DEFAULT_WORKER_FENCE_PROMPT, defaultWorkerFencePromptText)
  assert.deepEqual(structuredClone(extracted.DEFAULT_PROMPTS), defaultPrompts)
})

test('floating UI has exactly three icon buttons, drag RPC, SSE, and no size switch', () => {
  const html = readFileSync(join(process.cwd(), 'src/panel.html'), 'utf8')
  const js = readFileSync(join(process.cwd(), 'src/panel-ui.js'), 'utf8')
  const css = readFileSync(join(process.cwd(), 'src/panel.css'), 'utf8')
  const controls = html.match(/id="float-window-controls"[\s\S]*?<\/div>/)?.[0] ?? ''
  const buttons = [...controls.matchAll(/<button[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/button>/g)]
  assert.deepEqual(buttons.map(match => match[1]), ['btn-float-minimize', 'btn-float-topmost', 'btn-float-close'])
  for (const button of buttons) {
    assert.match(button[2], /<svg/)
    assert.equal(button[2].replace(/<[^>]+>/g, '').trim(), '')
    assert.match(button[0], /aria-label=/)
  }
  for (const token of ['window.getState', 'window.setTopmost', 'window.minimize', 'window.close', 'window.move', "orca.plugin.on('window.state.changed'", 'setPointerCapture', 'devicePixelRatio']) {
    assert.ok(js.includes(token), token)
  }
  for (const source of [html, js, css, CONTROLLER_SCRIPT]) {
    assert.doesNotMatch(source, /setMode|wideBounds|is-wide|1020|btn-float-mode/)
  }
  for (const token of ['WS_EX_TOOLWINDOW', 'WS_EX_APPWINDOW', 'WS_CAPTION', 'WS_THICKFRAME', 'StyleFloating', '0x37']) assert.ok(CONTROLLER_SCRIPT.includes(token), token)
  assert.match(css, /\.float-ctl-btn\[aria-pressed="true"\]/)
  assert.match(css, /cursor: move/)
  const floating = readFileSync(join(process.cwd(), 'src/floating-window.ts'), 'utf8')
  assert.ok(floating.includes("source.addEventListener('window.state.changed'"))
  assert.ok(floating.includes('source.addEventListener(name, receive)'))
  assert.ok(floating.includes("if (name === 'window.state.changed' && lastState) handler(lastState)"))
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
  const first = await createFixture()
  let storage: Record<string, JsonValue>
  try {
    await assert.rejects(first.worker.request('guard.setEnabled', { enabled: 'false' } as never))
    assert.deepEqual(await first.worker.request('guard.setEnabled', { enabled: false }), { autoCompactEnabled: false })
    assert.equal(first.host.data().storage.autoCompactEnabled, false)
    assert.equal(first.host.data().settings.autoCompactEnabled, false)
    assert.equal(await readCodexAutoCompactLimit(first.codexConfigPath), null)
    assert.equal((await first.worker.request('guard.getState')).config.autoCompactEnabled, false)
    const statuses = first.host.callsOf('statusBar.update')
    assert.match(String(statuses.at(-1)?.text), /自动压缩关闭/)
    assert.match(String(statuses.at(-1)?.tooltip), /自动 \/compact 关闭/)
    storage = first.host.data().storage as Record<string, JsonValue>
  } finally { await first.worker.deactivate() }
  const second = await createFixture({ storage, settings: { autoCompactEnabled: true } })
  try {
    assert.equal((await second.worker.request('dispatch.config.get')).autoCompactEnabled, false)
    assert.equal(second.host.data().settings.autoCompactEnabled, false)
    assert.equal(await readCodexAutoCompactLimit(second.codexConfigPath), null)
    await second.worker.request('guard.setEnabled', { enabled: true })
    assert.equal(second.host.data().storage.autoCompactEnabled, true)
    assert.equal(await readCodexAutoCompactLimit(second.codexConfigPath), DEFAULT_COMPACT_RULES_BY_AGENT.codex.maxContextTokens)
    assert.match(String(second.host.callsOf('statusBar.update').at(-1)?.text), /自动压缩开启/)
  } finally { await second.worker.deactivate() }
})

for (const agent of ['claude', 'antigravity', 'codex']) {
  test(`disabled guard suppresses automatic ${agent} chat sends and reminders and can be re-enabled`, async () => {
    const native = 'guard-' + agent, chatId = 'chat-' + agent
    const fixture = await createFixture({
      raw: [measured(native, { agent, currentContext: 290_000 })],
      liveAgents: [liveChat(chatId, agent)], links: new Map([[native, chatLink(chatId, native)]]),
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
  const fixture = await createFixture({ raw: rows, onScan: async () => {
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

test('drag covers the header, coalesces pointer movement at DPI scale and excludes all three buttons', async () => {
  const source = readFileSync(join(process.cwd(), 'src/panel-ui.js'), 'utf8')
  const bind = source.slice(source.indexOf('function bindFloatingDrag()'), source.indexOf('async function handleSendCompact'))
  const listeners = new Map<string, (event: any) => void>()
  const moves: unknown[] = []
  const snapshots: unknown[] = []
  const bar = { addEventListener: (name: string, fn: (e: any) => void) => listeners.set(name, fn), setPointerCapture() {} }
  runInNewContext(bind + '\nbindFloatingDrag()', {
    $: (selector: string) => { assert.equal(selector, '.topbar'); return bar },
    window: { __OMTC_FLOATING__: true, devicePixelRatio: 1.5 },
    state: { floating: { compactBounds: { x: -400, y: 200, w: 440, h: 640 } } },
    orca: { plugin: { request: async (_name: string, position: unknown) => { moves.push(position); return position } } },
    applyFloatingState: (snapshot: unknown) => snapshots.push(snapshot), showToast: assert.fail, Math
  })
  const event = (patch = {}) => ({ button: 0, pointerId: 7, screenX: 200, screenY: 100, target: { closest: () => null }, preventDefault() {}, ...patch })
  for (const id of ['btn-float-minimize', 'btn-float-topmost', 'btn-float-close']) {
    listeners.get('pointerdown')!(event({ target: { closest: () => ({ id }) } }))
    listeners.get('pointermove')!(event({ screenX: 240 }))
  }
  assert.equal(moves.length, 0)
  listeners.get('pointerdown')!(event())
  listeners.get('pointermove')!(event({ screenX: 240, screenY: 120 }))
  listeners.get('pointermove')!(event({ screenX: 260, screenY: 140 }))
  listeners.get('pointerup')!(event())
  await delay(0)
  assert.deepEqual(structuredClone(moves.at(-1)), { x: -310, y: 260 })
  const before = moves.length
  listeners.get('pointermove')!(event({ screenX: 280 }))
  assert.equal(moves.length, before)
  assert.ok(snapshots.length)
  assert.equal(floatingPrefs({ positionedByUser: true }).positionedByUser, true)
  assert.equal(floatingPrefs({ compactBounds: { x: 1, y: 2, w: 440, h: 640 } }).positionedByUser, undefined)
})

if (process.platform === 'win32') test('native placement uses DPI gaps, negative monitors and clamps saved coordinates to the work area', () => {
  const csharp = CONTROLLER_SCRIPT.match(/\$source = @'\r?\n([\s\S]*?)\r?\n'@/)![1]
  const script = `Add-Type -TypeDefinition ([Console]::In.ReadToEnd())
$work = New-Object OmtcWindow+RECT
$work.Left=-1920; $work.Top=0; $work.Right=0; $work.Bottom=1040
$anchor = New-Object OmtcWindow+RECT
$anchor.Right=-10; $anchor.Top=1000
foreach ($dpi in @(96,144,192)) {
  $r=[OmtcWindow]::CalculatePlacement($work,$anchor,$dpi,$false,0,0)
  if ($r.Left -ne -450 -or $r.Top -ne (360 - 4*$dpi/96) -or $r.Bottom -gt 1000) { throw 'DPI anchor failed' }
}
$r=[OmtcWindow]::CalculatePlacement($work,$anchor,144,$true,-99999,99999)
if ($r.Left -ne -1920 -or $r.Top -ne 400 -or $r.Bottom -ne 1040) { throw 'saved clamp failed' }
`
  const result = spawnSync('powershell.exe', ['-NoProfile', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    input: csharp, encoding: 'utf8', windowsHide: true, timeout: 10_000
  })
  assert.equal(result.status, 0, result.stderr)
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
    saved = first.host.data().storage as Record<string, JsonValue>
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
  assert.deepEqual(repaired.claude, { ...DEFAULT_COMPACT_RULES_BY_AGENT.claude, enabled: false, maxContextTokens: 245123, action: 'remind' })
  assert.deepEqual(repaired.antigravity, DEFAULT_COMPACT_RULES_BY_AGENT.antigravity)
  assert.equal(repaired.codex.syncNativeConfig, false)
  assert.equal(compactAgent('agy'), 'antigravity')
  assert.equal(compactAgent('claude-code'), 'claude')
  assert.equal(compactAgent('unknown'), null)
  assert.equal(planCompact({ agent: 'agy', liveKind: 'chat', botName: null, terminalId: null, orcaSessionId: 'alias' }).transport, 'chat')
  assert.equal(planCompact({ agent: 'claude-code', liveKind: 'chat', botName: null, terminalId: null, orcaSessionId: 'alias' }).transport, 'chat')
  for (const [agent, patch] of [['other', { enabled: true }], ['claude', { syncNativeConfig: true }], ['codex', { action: 'auto' }], ['claude', { maxContextTokens: NaN }], ['codex', { enabled: 'true' }], ['claude', { maxTurnsInterval: 4 }], ['codex', { cooldownMs: 3600001 }], ['codex', []], ['codex', {}]] as const) {
    assert.throws(() => validateCompactPatch(agent, patch))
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
    await assert.rejects(fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens: 220000 }, expectedRevision: initial.guardConfigRevision }), /规则已更新/)
    for (const input of [{ agent: 'codex', patch: { action: 'auto' } }, { agent: 'claude', patch: { maxTurnsInterval: 5.2 } }, { agent: 'codex', patch: { enabled: false }, unexpected: true }]) {
      await assert.rejects(fixture.worker.request('guard.rules.patch', input as never))
    }
    const reset = await fixture.worker.request('guard.rules.reset', { agent: 'claude' })
    assert.deepEqual(reset.rule, DEFAULT_COMPACT_RULES_BY_AGENT.claude)
    assert.deepEqual(reset.compactRulesByAgent.antigravity, b.compactRulesByAgent.antigravity)
    assert.deepEqual(reset.compactRulesByAgent.codex, initial.compactRulesByAgent.codex)
    await assert.rejects(fixture.worker.request('guard.preferences.patch', { guardShowWaiting: 'true' } as never))
    assert.deepEqual(await fixture.worker.request('guard.preferences.patch', { guardShowWaiting: true }), { guardShowWaiting: true })
  } finally { await fixture.worker.deactivate() }
})

for (const agent of ['claude', 'antigravity'] as const) {
  test(`v0.4 ${agent} remind never sends on terminal or Chat, manual remains available`, async () => {
    const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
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
    const fixture = await createFixture({ raw: rows, onScan: async () => { if (block) await new Promise<void>(resolve => { release = resolve }); return rows } })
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
    const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
    rules.codex.enabled = enabled
    rules.codex.syncNativeConfig = syncNativeConfig
    const fixture = await createFixture({ storage: { compactRulesByAgent: rules, autoCompactEnabled: master } })
    try {
      const state = await fixture.worker.request('guard.getState')
      assert.equal(state.codexEngineSync.enabled, master && enabled && syncNativeConfig)
      assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), master && enabled && syncNativeConfig ? 200000 : null)
      assert.deepEqual(state.compactRulesByAgent, rules)
    } finally { await fixture.worker.deactivate() }
  })
}

test('v0.4 Codex ownership survives restarts, retracts managed values and preserves external edits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-v04-ownership-')), path = join(dir, 'config.toml')
  try {
    await writeFile(path, '# user\nmodel_auto_compact_token_limit = 150000\n[profiles.work]\nmodel_auto_compact_token_limit = 9\n')
    const first = await createFixture({ codexConfigPath: path })
    let saved: Record<string, JsonValue>
    try {
      assert.equal(await readCodexAutoCompactLimit(path), 200000)
      assert.deepEqual(first.host.data().storage.compactCodexNativeManaged, { path, lastWrittenLimit: 200000 })
      saved = first.host.data().storage as Record<string, JsonValue>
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
      assert.deepEqual((await second.worker.request('guard.getState')).compactRulesByAgent, DEFAULT_COMPACT_RULES_BY_AGENT)
    } finally { await second.worker.deactivate() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('v0.4 unrelated configuration saves perform zero Codex file I/O', async () => {
  const fixture = await createFixture()
  try {
    // Removing the managed file detects even an unnecessary native read/reconcile.
    await rm(fixture.codexConfigPath)
    await fixture.worker.request('guard.rules.patch', { agent: 'claude', patch: { maxContextTokens: 220000 } })
    await fixture.worker.request('guard.rules.patch', { agent: 'antigravity', patch: { action: 'remind' } })
    await fixture.worker.request('guard.preferences.patch', { guardShowWaiting: true })
    const config = await fixture.worker.request('dispatch.config.get')
    await fixture.worker.request('dispatch.config.save', { config: { ...config, compactCommand: '/compact custom' } })
    await fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxTurnsInterval: 70, cooldownMs: 1000 } })
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), null)
    assert.deepEqual(fixture.host.data().storage.compactCodexNativeManaged, { path: fixture.codexConfigPath, lastWrittenLimit: 200000 })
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
      await assert.rejects(fixture.worker.request('guard.getState'), /injected migration/)
      assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), null)
      await assert.rejects(fixture.worker.request('guard.setEnabled', { enabled: true }), /injected migration/)
    } finally { await fixture.worker.deactivate() }
  }
})

test('v0.4 native failure never rolls back a successfully persisted Codex rule', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-v04-error-'))
  const fixture = await createFixture({ codexConfigPath: dir })
  try {
    const result = await fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens: 230000 } })
    assert.equal(result.rule.maxContextTokens, 230000)
    assert.ok(result.codexEngineSync.error)
    assert.equal((fixture.host.data().storage.compactRulesByAgent as typeof DEFAULT_COMPACT_RULES_BY_AGENT).codex.maxContextTokens, 230000)
  } finally { await fixture.worker.deactivate(); await rm(dir, { recursive: true, force: true }) }
})

test('v0.4 master pauses every remembered client without changing any rule', async () => {
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.enabled = false
  rules.antigravity.action = 'remind'
  const fixture = await createFixture({ storage: { compactRulesByAgent: rules } })
  try {
    await fixture.worker.request('guard.setEnabled', { enabled: false })
    assert.deepEqual((await fixture.worker.request('guard.getState')).compactRulesByAgent, rules)
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), null)
    await fixture.worker.request('guard.setEnabled', { enabled: true })
    assert.deepEqual((await fixture.worker.request('guard.getState')).compactRulesByAgent, rules)
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), 200000)
    const statuses = fixture.host.callsOf('statusBar.update') as { text: string }[]
    assert.ok(statuses.at(-1)?.text.includes('(2/3)'))
    await fixture.worker.request('guard.rules.patch', { agent: 'antigravity', patch: { enabled: false } })
    await fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { enabled: false } })
    assert.ok((fixture.host.callsOf('statusBar.update').at(-1) as { text: string }).text.includes('(0/3)'))
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 success cooldowns isolate each session and use that client time and turn requirements', async () => {
  let clock = 1000000, turns = 10
  const rules = structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT)
  rules.claude.cooldownMs = 1000; rules.claude.cooldownTurns = 2
  rules.antigravity.cooldownMs = 5000; rules.antigravity.cooldownTurns = 1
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
    clock += 501
    await turn('claude', 'same')
    await turn('antigravity', 'same')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 4)
    clock += 4000
    await turn('antigravity', 'same')
    assert.equal(fixture.host.callsOf('terminal.sendText').length, 5)
    const cooldowns = fixture.host.data().storage.compactCooldowns as Record<string, unknown>
    assert.ok(cooldowns['claude:other'])
    assert.ok(cooldowns['antigravity:same'])
    assert.ok(cooldowns['claude:same'])
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 rules storage write failure restores runtime and never changes native limit', async () => {
  const fixture = await createFixture()
  try {
    fixture.host.respond('storage.set', (params: { key: string }) => {
      if (params.key === 'compactRulesByAgent') throw new Error('injected rule write failure')
      return { ok: true }
    })
    await assert.rejects(fixture.worker.request('guard.rules.patch', { agent: 'codex', patch: { maxContextTokens: 250000 } }), /injected rule write/)
    assert.equal((await fixture.worker.request('guard.getState')).compactRulesByAgent.codex.maxContextTokens, 200000)
    assert.equal(await readCodexAutoCompactLimit(fixture.codexConfigPath), 200000)
  } finally { await fixture.worker.deactivate() }
})

test('v0.4 failed managed retraction retains ownership and reports error while disabled', async () => {
  const fixture = await createFixture()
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

test('v0.4 manifest changes only version and ships only the selected single-card layout', () => {
  const baseline = spawnSync('git', ['show', '07b094b:orca-plugin.json'], { encoding: 'utf8' })
  assert.equal(baseline.status, 0)
  const old = JSON.parse(baseline.stdout), next = JSON.parse(readFileSync('orca-plugin.json', 'utf8'))
  assert.deepEqual({ ...next, version: old.version }, old)
  assert.equal(next.capabilities.length, 9)
  const html = readFileSync('src/panel.html', 'utf8'), js = readFileSync('src/panel-ui.js', 'utf8')
  for (const id of ['guard-agent-tabs', 'guard-rule-editor', 'guard-rule-context-range', 'guard-rule-context-k', 'guard-rule-turns', 'guard-rule-reset', 'guard-rule-save-status']) assert.ok(html.includes('id="' + id + '"'))
  assert.equal((html.match(/id="guard-rule-editor"/g) || []).length, 1)
  assert.equal(html.includes('guard-rules-accordion'), false)
  assert.equal(html.includes('cfg-max-context'), false)
  for (const label of ['🔥 省流激进', '✨ 均衡推荐', '🌊 宽松长程', '客户端压缩规则', '冷却与全局高级设置', '包含等待输入会话']) assert.ok(html.includes(label), label)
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

test('leaves the host Codex config byte-for-byte unchanged across worker tests', () => {
  assert.equal(snapshotHostCodexConfig(), hostCodexConfigBeforeTests)
})
