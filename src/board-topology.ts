import type { BoardBotNode, BoardCounts, BoardHubNode, BoardQuery, BoardSessionNode, BoardTopologySnapshot, BoardWindowState, BoardWorktreeNode, GlobalSettings, SessionRow } from './protocol'

type BoardWorkspace = { id?: string; name?: string; path?: string; branch?: string | null; kind?: string; project?: string | null; botName?: string | null; botFolder?: string | null; isBotHome?: boolean; parentWorktreeId?: string | null; hostId?: string | null }
type BoardLedgerRow = SessionRow & { workspaceId?: string | null; workspacePath?: string | null }
export type BoardTopologyInput = BoardQuery & { ledger: BoardLedgerRow[]; workspaces?: BoardWorkspace[]; liveAgents?: unknown[]; worktreePs?: unknown; workerList?: unknown; settings?: Pick<GlobalSettings, 'tpsYellowMin' | 'tpsGreenMin' | 'tpsBlueMin' | 'tpsRainbowMin' | 'contextRedlinePct'> & { tpsGaugeMax?: number; maxContextTokens?: number; maxTurnsInterval?: number }; windowState?: BoardWindowState; generatedAt?: number }
type Entry = Record<string, unknown>
const DEFAULT_WINDOW: BoardWindowState = { visible: false, drawerState: 'closed', pinned: false, handleArmed: false, width: 0, height: 0, dockMode: 'horizontal', directionByMode: { horizontal: 'lr', vertical: 'lr' }, bounds: null }
function normalizeWindowState(raw: BoardWindowState | undefined): BoardWindowState {
  const saved = raw ?? {}
  const height = typeof saved.height === 'number' && Number.isSafeInteger(saved.height) && saved.height >= 240 && saved.height <= 100000
    ? saved.height : 0
  return { ...DEFAULT_WINDOW, ...saved, height: height === 420 ? 0 : height,
    dockMode: saved.dockMode === 'vertical' ? 'vertical' : 'horizontal',
    directionByMode: { horizontal: saved.directionByMode?.horizontal === 'tb' ? 'tb' : 'lr', vertical: saved.directionByMode?.vertical === 'tb' ? 'tb' : 'lr' } }
}
const entry = (value: unknown): Entry => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Entry : {}
const stringValue = (value: unknown, fallback = ''): string => typeof value === 'string' && value.trim() ? value.trim() : fallback
const numberValue = (value: unknown, fallback = 0): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback
const nullableNumber = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
const nullableString = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const records = (value: unknown): Entry[] => {
  if (Array.isArray(value)) return value.map(entry)
  const root = entry(entry(value).result ?? value)
  for (const key of ['items', 'worktrees', 'workers']) if (Array.isArray(root[key])) {
    return root[key]!.map(item => ({
      ...entry(item),
      ...(root.hostId !== undefined && entry(item).hostId === undefined ? { hostId: root.hostId } : {}),
      ...(root.workspaceId !== undefined && entry(item).workspaceId === undefined ? { workspaceId: root.workspaceId } : {}),
      ...(root.workspace !== undefined && entry(item).workspace === undefined ? { workspace: root.workspace } : {})
    }))
  }
  return []
}
const normalizedPath = (value: string | null): string => value ? value.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() : ''
const normalizedHost = (value: unknown): string => stringValue(value).toLowerCase()
const qualifiedId = (hostId: unknown, id: string): string => {
  const host = normalizedHost(hostId)
  return host && host !== 'local' ? `${host}:${id}` : id
}
function repoName(workspace: BoardWorkspace | undefined, path: string | null, label: string): string { const fromWorkspace = stringValue(workspace?.project) || stringValue(workspace?.name); if (fromWorkspace) return fromWorkspace; return (path?.replace(/\\/g, '/').replace(/\/$/, '').split('/').filter(Boolean).at(-1)) || label || 'workspace' }
function agentName(value: unknown): 'antigravity' | 'codex' | 'claude' { const normalized = stringValue(value).toLowerCase(); if (normalized.includes('claude')) return 'claude'; if (normalized.includes('antigravity') || normalized.includes('agy')) return 'antigravity'; return 'codex' }
export function boardOnline(row: SessionRow, now: number): boolean {
  if (row.botChatClosed || row.liveState === 'offline') return false
  if (statusFor(row) !== 'idle') return true
  return row.liveKind != null && !(row.liveKind === 'chat' && row.liveState === 'done' && now - row.updatedAt > 86_400_000)
}
function statusFor(row: SessionRow): BoardSessionNode['boardStatus'] { if (row.isActivelyRunning || row.liveState === 'working' || row.liveState === 'blocked') return 'running'; if (row.compactStatus === 'waiting_idle') return 'waiting_idle'; return 'idle' }
function gearFor(row: SessionRow, status: BoardSessionNode['boardStatus']): BoardSessionNode['gearLabel'] { if (status === 'running') return row.liveState === 'blocked' ? 'B · BLOCK' : 'D · RUN'; if (status === 'waiting_idle') return 'N · WAIT'; return 'P · IDLE' }
function zoneFor(value: number | null, settings: BoardTopologyInput['settings']): BoardSessionNode['tpsZone'] { if (value === null || value <= 0) return 'idle'; const yellow = numberValue(settings?.tpsYellowMin, 40); const green = numberValue(settings?.tpsGreenMin, 90); const blue = numberValue(settings?.tpsBlueMin, 150); const rainbow = numberValue(settings?.tpsRainbowMin, 300); if (value < yellow) return 'red'; if (value < green) return 'amber'; if (value < blue) return 'green'; if (value < rainbow) return 'blue'; return 'rainbow' }
function indexBy<T>(items: T[], key: (row: T) => string) {
  const result = new Map<string, T>()
  for (const item of items) { const id = key(item); if (id && !result.has(id)) result.set(id, item) }
  return result
}

type WorktreeInfo = { id: string; path: string | null; repo: string; botName: string | null; parentId: string; branch: string; main: boolean; botFolder: string | null; isBotHome: boolean; hostId: string | null; workspaceId: string | null }
type BotHome = { workspaceId: string; path: string | null; hostId: string | null }
export function boardIndex(input: Pick<BoardTopologyInput, 'workspaces' | 'worktreePs' | 'workerList'>) {
  const workspaces = input.workspaces ?? []
  const metadata = [...records(input.worktreePs), ...records(input.workerList)]
  const workspaceIds = indexBy(workspaces, w => qualifiedId(w.hostId, stringValue(w.id)))
  const workspacePaths = indexBy(workspaces, w => `${normalizedHost(w.hostId)}|${normalizedPath(w.path ?? null)}`)
  const metaId = (m: Entry) => qualifiedId(m.hostId, stringValue(m.worktreeId || m.workspaceId || m.id))
  const metaIds = indexBy(metadata, metaId)
  const metaPaths = indexBy(metadata, m => `${normalizedHost(m.hostId)}|${normalizedPath(stringValue(m.path || m.workspacePath))}`)
  return (row: BoardLedgerRow): WorktreeInfo => {
    const raw = entry(row)
    const path = nullableString(row.workspacePath) || nullableString(row.workspace)
    const workspaceId = stringValue(row.workspaceId)
    const sameId = workspaces.filter(item => stringValue(item.id) === workspaceId)
    const hostId = nullableString(row.hostId) || (sameId.length === 1 ? nullableString(sameId[0].hostId) : null)
    const key = normalizedPath(path)
    const workspace = workspaceIds.get(qualifiedId(hostId, workspaceId)) ?? workspacePaths.get(`${normalizedHost(hostId)}|${key}`)
    const qualifiedWorkspaceId = qualifiedId(hostId, workspaceId)
    const meta = metaIds.get(qualifiedWorkspaceId) ?? metaPaths.get(`${normalizedHost(hostId)}|${key}`) ?? {}
    const rawMetaId = stringValue(meta.worktreeId || meta.workspaceId || meta.id)
    const id = qualifiedWorkspaceId || qualifiedId(hostId, rawMetaId) || qualifiedId(hostId, workspace?.id || 'path:' + (key || row.key))
    const lineage = entry(raw.workspaceLineage)
    const parentId = stringValue(raw.parentWorktreeId || raw.parentWorkspaceKey || lineage.parentWorktreeId || lineage.parentWorkspaceKey || meta.parentWorktreeId || workspace?.parentWorktreeId)
    const repo = repoName(workspace, path, row.workspace)
    const botName = nullableString(meta.bot) || nullableString(meta.botName) || nullableString(workspace?.botName) || nullableString(row.botName)
    const botFolder = nullableString(meta.botFolder) || nullableString(workspace?.botFolder)
    const botHomePath = path?.replace(/\\/g, '/').match(/\/\.orca\/bots\/[^/]+\/?$/i)
    return { id, path, repo, botName, parentId: qualifiedId(hostId, parentId), hostId: hostId || null, workspaceId: workspaceId || null,
      branch: stringValue(workspace?.branch) || stringValue(meta.branch || meta.branchLabel) || 'workspace',
      main: workspace?.kind === 'folder' || meta.isMainWorktree === true || stringValue(meta.kind) === 'main',
      botFolder: botFolder || (botHomePath ? path : null),
      isBotHome: Boolean(raw.home === true || meta.botHome === true || meta.isBotHome === true || workspace?.isBotHome === true || botHomePath) }
  }
}

function toBoardSession(row: SessionRow, rootId: string, worktreeNodeId: string, settings: BoardTopologyInput['settings'], maxContext: number, maxTurns: number): BoardSessionNode {
  const status = statusFor(row), effectiveTps = nullableNumber(row.effectiveTps), lastHopTps = nullableNumber(row.lastHopTps)
  const primaryTps = status === 'running' ? (lastHopTps ?? effectiveTps) : effectiveTps
  const currentContext = nullableNumber(row.currentContext), peakContext = nullableNumber(row.peakContext)
  const redlinePct = numberValue(settings?.contextRedlinePct, 85)
  const currentPct = currentContext === null || maxContext <= 0 ? null : Math.round(currentContext / maxContext * 1000) / 10
  const peakPct = peakContext === null || maxContext <= 0 ? null : Math.round(peakContext / maxContext * 1000) / 10
  return { key: row.key, sessionId: row.sessionId, orcaSessionId: row.orcaSessionId ?? null, hostId: row.hostId ?? null,
    workspaceId: row.workspaceId ?? null, targetable: row.targetable, targetReason: row.targetReason ?? null, terminalId: row.terminalId ?? null,
    chatTabId: row.chatTabId ?? null, dispatchId: nullableString(entry(row as unknown).dispatchId), rootId, worktreeNodeId,
    agent: agentName(row.agent), model: row.model ?? null, title: row.title, workspace: row.workspace, botName: row.botName ?? null,
    liveKind: row.liveKind, boardStatus: status, gearLabel: gearFor(row, status), liveState: row.liveState,
    activeHopStartedAt: row.activeHopStartedAt ?? null, idleMs: numberValue(row.idleMs), idleRequiredMs: numberValue(row.idleRequiredMs), updatedAt: row.updatedAt,
    primaryTps, effectiveTps, lastHopTps, tpsPrecision: row.tpsPrecision ?? 'estimated', activeHopIndex: row.activeHopIndex ?? null,
    tpsHopCount: numberValue(row.tpsHopCount), tpsZone: zoneFor(primaryTps, settings), currentContext, peakContext,
    maxContextTokens: maxContext, contextPct: currentPct, peakContextPct: peakPct, redlinePct, waterlineTone: row.waterlineTone ?? 'success',
    needsCompact: Boolean(row.needsCompact), turns: numberValue(row.turns), maxTurns, toolSteps: numberValue(row.toolSteps), totalTokens: numberValue(row.totalTokens),
    cachedInputTokens: numberValue(row.cachedInputTokens), freshInputTokens: numberValue(row.freshInputTokens), totalOutputTokens: numberValue(row.totalOutputTokens),
    hasTokenBreakdown: Boolean(row.hasTokenBreakdown), refetchMultiplier: numberValue(row.refetchMultiplier, 1) }
}

const emptyCounts = (): BoardCounts => ({ runningCount: 0, waitingCount: 0, idleCount: 0, foldedIdleCount: 0, totalActiveTps: 0 })
function addSession(counts: BoardCounts, row: BoardSessionNode, visible: boolean) {
  if (row.boardStatus === 'running') { counts.runningCount++; counts.totalActiveTps += row.primaryTps ?? 0 }
  else if (row.boardStatus === 'waiting_idle') counts.waitingCount++
  else if (visible) counts.idleCount++
  else counts.foldedIdleCount++
}

export function buildBoardTopology(input: BoardTopologyInput): BoardTopologySnapshot {
  const { settings, generatedAt = Date.now() } = input
  const lookup = boardIndex(input)
  const maxContext = Math.max(1, numberValue(settings?.maxContextTokens, 150000))
  const maxTurns = Math.max(1, numberValue(settings?.maxTurnsInterval, 40))
  const online = input.ledger.filter(row => boardOnline(row, generatedAt))
  const infos = new Map<BoardLedgerRow, WorktreeInfo>()
  const owners = new Map<string, string>()
  const homes = new Map<string, BotHome>()
  const children = new Map<string, Set<string>>()
  function register(id: string, parent: string, bot: string | null, home: BotHome | null) {
    if (!id) return
    if (bot) {
      if (!owners.has(id)) owners.set(id, bot)
      if (home) homes.set(bot, home)
    }
    if (parent) {
      if (!children.has(parent)) children.set(parent, new Set())
      children.get(parent)!.add(id)
    }
  }
  // Homes without a live chat still identify their managed repositories and jump targets.
  for (const m of [...records(input.worktreePs), ...records(input.workerList), ...records(input.workspaces)]) {
    const workspaceId = stringValue(m.worktreeId || m.workspaceId || m.id)
    const hostId = nullableString(m.hostId)
    const home = m.botHome === true || m.isBotHome === true
      ? { workspaceId, path: nullableString(m.path || m.workspacePath), hostId } : null
    register(qualifiedId(hostId, workspaceId), qualifiedId(hostId, stringValue(m.parentWorktreeId)), nullableString(m.bot || m.botName), home)
  }
  for (const row of online) {
    const info = lookup(row)
    infos.set(row, info)
    const home = info.isBotHome ? { workspaceId: info.workspaceId ?? info.id, path: info.path, hostId: info.hostId } : null
    register(info.id, info.parentId, info.botName, home)
  }
  // Map iteration includes newly assigned descendants. Existing entries break cycles.
  for (const [id, bot] of owners) {
    for (const child of children.get(id) ?? []) if (!owners.has(child)) owners.set(child, bot)
  }
  const worktrees = new Map<string, BoardWorktreeNode>(), bots = new Map<string, BoardBotNode>()
  const sessions: BoardSessionNode[] = []
  const counts = emptyCounts()
  const sortRank = { running: 0, waiting_idle: 1, idle: 2 }
  const compareText = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
  const ordered = [...online].sort((a, b) => {
    const infoA = infos.get(a)!, infoB = infos.get(b)!
    return sortRank[statusFor(a)] - sortRank[statusFor(b)] ||
      compareText(owners.get(infoA.id) ?? '', owners.get(infoB.id) ?? '') ||
      compareText(infoA.repo, infoB.repo) || compareText(infoA.branch, infoB.branch) ||
      compareText(infoA.id, infoB.id) || compareText(a.key, b.key)
  })
  const idleShownByTree = new Map<string, number>()
  const idleShownByBot = new Map<string, number>()
  for (const row of ordered) {
    const info = infos.get(row)!
    const botName = owners.get(info.id) ?? null
    const parentBotId = botName ? 'bot:' + botName : null
    const rootId = parentBotId ?? 'hub:orca'
    const nodeId = 'worktree:' + info.id
    let tree = worktrees.get(nodeId)
    if (!tree) {
      tree = { id: nodeId, rootId, parentBotId, isStandalone: !botName, botName,
        parentWorktreeId: info.parentId ? 'worktree:' + info.parentId : null, worktreeId: info.workspaceId, hostId: info.hostId, workspacePath: info.path,
        repoName: info.repo, branchLabel: info.branch, isMainWorktree: info.main, ...emptyCounts(), hiddenIdleCount: 0,
        isActive: false, hasRedlineAlert: false }
      worktrees.set(nodeId, tree)
    }
    let bot = bots.get(rootId)
    if (botName && !bot) {
      const home = homes.get(botName)
      // The first active session can be on a different host from the Bot home.
      bot = { id: rootId, hostId: home ? home.hostId : info.hostId, botName, ...emptyCounts(), managedWorktreeCount: 0,
        homeWorktreeId: home?.workspaceId || null, botFolder: home?.path ?? info.botFolder, hasRedlineAlert: false, hiddenIdleCount: 0 }
      bots.set(rootId, bot)
    }
    const status = statusFor(row)
    const session = toBoardSession(row, rootId, nodeId, settings, row.effectiveRule?.maxContextTokens ?? maxContext, row.effectiveRule?.maxTurnsInterval ?? maxTurns)
    let show = true
    if (status === 'idle') {
      if (botName && bot) {
        // Managed worktrees share one idle allowance per Bot; active scope folds all idle and shows no +N capsule.
        const botIdleLimit = input.scope === 'all' ? input.expandedLimits?.[rootId] ?? input.idleLimit ?? Number.POSITIVE_INFINITY : 0
        const botIdleShown = idleShownByBot.get(rootId) ?? 0
        show = botIdleShown < botIdleLimit
        if (show) idleShownByBot.set(rootId, botIdleShown + 1)
        else {
          tree.hiddenIdleCount++
          if (input.scope === 'all') bot.hiddenIdleCount = (bot.hiddenIdleCount ?? 0) + 1
        }
      } else {
        // Standalone worktrees keep their original worktree:<id> pagination contract.
        const idleLimit = input.scope === 'all' ? input.expandedLimits?.[nodeId] ?? input.idleLimit ?? Number.POSITIVE_INFINITY : 0
        const idleShown = idleShownByTree.get(nodeId) ?? 0
        show = idleShown < idleLimit
        if (show) idleShownByTree.set(nodeId, idleShown + 1)
        else tree.hiddenIdleCount++
      }
    }
    if (status !== 'idle') tree.isActive = true
    session.botName = botName
    addSession(tree, session, show)
    if (bot) addSession(bot, session, show)
    addSession(counts, session, show)
    if (session.needsCompact || (session.contextPct !== null && session.contextPct >= session.redlinePct)) {
      tree.hasRedlineAlert = true
      if (bot) bot.hasRedlineAlert = true
    }
    if (show) sessions.push(session)
  }

  if (input.scope !== 'all') {
    const activeWorktrees = new Set<string>()
    const queue = [...worktrees.values()].filter(tree => tree.runningCount > 0).map(tree => tree.id)
    while (queue.length) {
      const id = queue.pop()!
      if (activeWorktrees.has(id)) continue
      activeWorktrees.add(id)
      const parentId = worktrees.get(id)?.parentWorktreeId
      if (parentId && worktrees.has(parentId) && !activeWorktrees.has(parentId)) queue.push(parentId)
    }
    for (const id of [...worktrees.keys()]) if (!activeWorktrees.has(id)) worktrees.delete(id)
    sessions.splice(0, sessions.length, ...sessions.filter(session => worktrees.has(session.worktreeNodeId)))
  }

  for (const [id, tree] of worktrees) {
    const bot = bots.get(tree.rootId)
    if (bot) {
      bot.managedWorktreeCount++
      if (!bot.homeWorktreeId && !bot.botFolder) bot.homeWorktreeId = tree.worktreeId
    }
  }
  for (const [id, bot] of bots) if (!bot.managedWorktreeCount) bots.delete(id)
  const nodeRank = (node: BoardWorktreeNode): number => node.runningCount > 0 ? 0 : node.waitingCount > 0 ? 1 : 2
  const compareWorktrees = (a: BoardWorktreeNode, b: BoardWorktreeNode): number =>
    nodeRank(a) - nodeRank(b) || compareText(a.repoName, b.repoName) || compareText(a.branchLabel, b.branchLabel) ||
    compareText(a.id, b.id)
  const standaloneWorktrees = [...worktrees.values()].filter(tree => tree.isStandalone).sort(compareWorktrees)
  const managedWorktrees = [...worktrees.values()].filter(tree => !tree.isStandalone)
    .sort((a, b) => compareText(a.parentBotId!, b.parentBotId!) || compareWorktrees(a, b))
  const gaugeMax = numberValue(settings?.tpsGaugeMax, 480)
  const hub: BoardHubNode = { id: 'hub:orca', title: 'Orca 运行中枢', ...counts, botCount: bots.size,
    standaloneWorktreeCount: standaloneWorktrees.length, managedWorktreeCount: managedWorktrees.length,
    loadRatio: Math.max(0, Math.min(1, counts.totalActiveTps / Math.max(1, gaugeMax))),
    hasRedlineAlert: [...bots.values()].some(bot => bot.hasRedlineAlert) || [...worktrees.values()].some(tree => tree.hasRedlineAlert) }
  return { generatedAt, windowState: normalizeWindowState(input.windowState), sessions, counts: {
    running: counts.runningCount, waiting: counts.waitingCount, idle: counts.idleCount, foldedIdle: counts.foldedIdleCount, totalActiveTps: counts.totalActiveTps
  }, orcaHub: hub, bots: [...bots.values()].sort((a, b) =>
    (a.runningCount > 0 ? 0 : a.waitingCount > 0 ? 1 : 2) - (b.runningCount > 0 ? 0 : b.waitingCount > 0 ? 1 : 2) ||
    compareText(a.botName, b.botName) || compareText(a.id, b.id)),
    standaloneWorktrees, managedWorktrees }
}
