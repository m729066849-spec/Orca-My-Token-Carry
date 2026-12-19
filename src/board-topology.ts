import type { BoardQuery, BoardRootNode, BoardSessionNode, BoardTopologySnapshot, BoardWindowState, BoardWorktreeNode, GlobalSettings, SessionRow } from './protocol'
type BoardWorkspace = { id?: string; name?: string; path?: string; branch?: string | null; kind?: string; project?: string | null }
type BoardLedgerRow = SessionRow & { workspaceId?: string | null; workspacePath?: string | null }
export type BoardTopologyInput = BoardQuery & { ledger: BoardLedgerRow[]; workspaces?: BoardWorkspace[]; liveAgents?: unknown[]; worktreePs?: unknown; workerList?: unknown; settings?: Pick<GlobalSettings, 'tpsYellowMin' | 'tpsGreenMin' | 'tpsBlueMin' | 'tpsRainbowMin' | 'contextRedlinePct'> & { maxContextTokens?: number; maxTurnsInterval?: number }; windowState?: BoardWindowState; generatedAt?: number }
type Entry = Record<string, unknown>
const DEFAULT_WINDOW: BoardWindowState = { visible: false, drawerState: 'closed', pinned: false, handleArmed: false, bounds: null }
const entry = (value: unknown): Entry => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Entry : {}
const stringValue = (value: unknown, fallback = ''): string => typeof value === 'string' && value.trim() ? value.trim() : fallback
const numberValue = (value: unknown, fallback = 0): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback
const nullableNumber = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
const nullableString = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const records = (value: unknown): Entry[] => { if (Array.isArray(value)) return value.map(entry); const root = entry(value); for (const key of ['items', 'worktrees', 'workers']) if (Array.isArray(root[key])) return root[key]!.map(entry); return [] }
const normalizedPath = (value: string | null): string => value ? value.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase() : ''
function repoName(workspace: BoardWorkspace | undefined, path: string | null, label: string): string { const fromWorkspace = stringValue(workspace?.project) || stringValue(workspace?.name); if (fromWorkspace) return fromWorkspace; return (path?.replace(/\\/g, '/').replace(/\/$/, '').split('/').filter(Boolean).at(-1)) || label || 'workspace' }
function agentName(value: unknown): 'antigravity' | 'codex' | 'claude' { const normalized = stringValue(value).toLowerCase(); if (normalized.includes('claude')) return 'claude'; if (normalized.includes('antigravity') || normalized.includes('agy')) return 'antigravity'; return 'codex' }
export function boardOnline(row: SessionRow, now: number): boolean {
  if (row.botChatClosed || row.liveState === 'offline') return false
  if (statusFor(row) !== 'idle') return true
  return row.liveKind != null && !(row.liveKind === 'chat' && row.liveState === 'done' && now - row.updatedAt > 86_400_000)
}
function statusFor(row: SessionRow): BoardSessionNode['boardStatus'] { if (row.isActivelyRunning || row.liveState === 'working' || row.liveState === 'blocked') return 'running'; if (row.compactStatus === 'waiting_idle') return 'waiting_idle'; return 'idle' }
function gearFor(row: SessionRow, status: BoardSessionNode['boardStatus']): BoardSessionNode['gearLabel'] { if (status === 'running') return row.liveState === 'blocked' ? 'B · BLOCK' : 'D · RUN'; if (status === 'waiting_idle') return 'W · 静默'; return 'P · IDLE' }
function zoneFor(value: number | null, settings: BoardTopologyInput['settings']): BoardSessionNode['tpsZone'] { if (value === null || value <= 0) return 'idle'; const yellow = numberValue(settings?.tpsYellowMin, 40); const green = numberValue(settings?.tpsGreenMin, 90); const blue = numberValue(settings?.tpsBlueMin, 150); const rainbow = numberValue(settings?.tpsRainbowMin, 300); if (value < yellow) return 'red'; if (value < green) return 'amber'; if (value < blue) return 'green'; if (value < rainbow) return 'blue'; return 'rainbow' }
function indexBy<T>(items: T[], key: (row: T) => string) {
  const result = new Map<string, T>()
  for (const item of items) {
    const id = key(item)
    if (id && !result.has(id)) result.set(id, item)
  }
  return result
}

export function boardIndex(input: Pick<BoardTopologyInput, 'workspaces' | 'worktreePs' | 'workerList'>) {
  const workspaces = input.workspaces ?? []
  const metadata = [...records(input.worktreePs), ...records(input.workerList)]
  const workspaceIds = indexBy(workspaces, w => stringValue(w.id))
  const workspacePaths = indexBy(workspaces, w => normalizedPath(w.path ?? null))
  const metaId = (m: Entry) => stringValue(m.id || m.worktreeId || m.workspaceId)
  const metaIds = indexBy(metadata, metaId)
  const metaPaths = indexBy(metadata, m => normalizedPath(stringValue(m.path || m.workspacePath)))
  return (row: BoardLedgerRow) => {
    const raw = entry(row)
    const path = nullableString(row.workspacePath) || nullableString(row.workspace)
    const key = normalizedPath(path), workspaceId = stringValue(row.workspaceId)
    const workspace = workspaceIds.get(workspaceId) ?? workspacePaths.get(key)
    const meta = metaIds.get(workspaceId) ?? metaPaths.get(key) ?? {}
    const id = workspaceId || metaId(meta) || 'path:' + (key || row.key)
    const lineage = entry(raw.workspaceLineage)
    const parentId = stringValue(raw.parentWorktreeId || raw.parentWorkspaceKey || lineage.parentWorktreeId || lineage.parentWorkspaceKey || meta.parentWorktreeId)
    const repo = repoName(workspace, path, row.workspace), botName = nullableString(row.botName)
    const rootId = botName ? 'bot:' + botName : 'repo:' + repo
    return { id, path, repo, botName, rootId, nodeId: rootId + ':worktree:' + id, parentId,
      branch: stringValue(workspace?.branch) || stringValue(meta.branch || meta.branchLabel) || 'workspace',
      main: workspace?.kind === 'folder' || meta.isMainWorktree === true || stringValue(meta.kind) === 'main' }
  }
}
function toBoardSession(row: SessionRow, rootId: string, worktreeNodeId: string, settings: BoardTopologyInput['settings'], maxContext: number, maxTurns: number): BoardSessionNode { const status = statusFor(row); const effectiveTps = nullableNumber(row.effectiveTps); const lastHopTps = nullableNumber(row.lastHopTps); const primaryTps = status === 'running' ? (lastHopTps ?? effectiveTps) : effectiveTps; const currentContext = nullableNumber(row.currentContext); const peakContext = nullableNumber(row.peakContext); const redlinePct = numberValue(settings?.contextRedlinePct, 85); const currentPct = currentContext === null || maxContext <= 0 ? null : Math.round(currentContext / maxContext * 1000) / 10; const peakPct = peakContext === null || maxContext <= 0 ? null : Math.round(peakContext / maxContext * 1000) / 10; return { key: row.key, sessionId: row.sessionId, orcaSessionId: row.orcaSessionId ?? null, terminalId: row.terminalId ?? null, chatTabId: row.chatTabId ?? null, dispatchId: nullableString(entry(row as unknown).dispatchId), rootId, worktreeNodeId, agent: agentName(row.agent), model: row.model ?? null, title: row.title, workspace: row.workspace, botName: row.botName ?? null, liveKind: row.liveKind, boardStatus: status, gearLabel: gearFor(row, status), liveState: row.liveState, activeHopStartedAt: row.activeHopStartedAt ?? null, idleMs: numberValue(row.idleMs), idleRequiredMs: numberValue(row.idleRequiredMs), updatedAt: row.updatedAt, primaryTps, effectiveTps, lastHopTps, tpsPrecision: row.tpsPrecision ?? 'estimated', activeHopIndex: row.activeHopIndex ?? null, tpsHopCount: numberValue(row.tpsHopCount), tpsZone: zoneFor(primaryTps, settings), currentContext, peakContext, maxContextTokens: maxContext, contextPct: currentPct, peakContextPct: peakPct, redlinePct, waterlineTone: row.waterlineTone ?? 'success', needsCompact: Boolean(row.needsCompact), turns: numberValue(row.turns), maxTurns, toolSteps: numberValue(row.toolSteps), totalTokens: numberValue(row.totalTokens), cachedInputTokens: numberValue(row.cachedInputTokens), freshInputTokens: numberValue(row.freshInputTokens), totalOutputTokens: numberValue(row.totalOutputTokens), hasTokenBreakdown: Boolean(row.hasTokenBreakdown), refetchMultiplier: numberValue(row.refetchMultiplier, 1) } }
export function buildBoardTopology(input: BoardTopologyInput): BoardTopologySnapshot {
  const { settings, generatedAt = Date.now() } = input
  const lookup = boardIndex(input)
  const roots = new Map<string, BoardRootNode>(), worktrees = new Map<string, BoardWorktreeNode>()
  const sessions: BoardSessionNode[] = []
  const counts = { running: 0, waiting: 0, idle: 0, foldedIdle: 0, totalActiveTps: 0 }
  const maxContext = Math.max(1, numberValue(settings?.maxContextTokens, 150000))
  const maxTurns = Math.max(1, numberValue(settings?.maxTurnsInterval, 40))
  const idleLimit = Math.max(1, Math.floor(numberValue(input.idleLimit, 6)))
  const rank = { running: 0, waiting_idle: 1, idle: 2 }
  const visible = input.ledger.filter(row => {
    if (!boardOnline(row, generatedAt)) return false
    if (input.scope === 'all' || statusFor(row) !== 'idle') return true
    counts.foldedIdle++
    return false
  })
  visible.sort((a, b) => rank[statusFor(a)] - rank[statusFor(b)] || b.updatedAt - a.updatedAt)
  for (const row of visible) {
    const info = lookup(row)
    const { rootId, nodeId, botName, repo } = info
    let root = roots.get(rootId)
    if (!root) {
      root = { id: rootId, kind: botName ? 'bot' : 'repo', label: botName || repo, subtitle: botName ? 'Bot 工作区' : repo,
        botName, repoName: botName ? null : repo, runningCount: 0, waitingCount: 0, idleCount: 0, totalActiveTps: 0, hasRedlineAlert: false }
      roots.set(rootId, root)
    }
    let tree = worktrees.get(nodeId)
    if (!tree) {
      tree = { id: nodeId, rootId, parentWorktreeId: info.parentId ? rootId + ':worktree:' + info.parentId : null,
        worktreeId: info.id, workspacePath: info.path, repoName: repo, branchLabel: info.branch, isMainWorktree: info.main,
        runningCount: 0, waitingCount: 0, idleCount: 0, hiddenIdleCount: 0, isActive: false }
      worktrees.set(nodeId, tree)
    }
    if (statusFor(row) === 'idle') {
      root.idleCount++
      tree.idleCount++
      if (tree.idleCount > Math.max(idleLimit, numberValue(input.expandedLimits?.[nodeId]))) {
        tree.hiddenIdleCount++
        counts.foldedIdle++
        continue
      }
      counts.idle++
    } else tree.isActive = true
    const session = toBoardSession(row, rootId, nodeId, settings, row.effectiveRule?.maxContextTokens ?? maxContext, row.effectiveRule?.maxTurnsInterval ?? maxTurns)
    sessions.push(session)
    if (session.boardStatus === 'running') {
      root.runningCount++
      tree.runningCount++
      counts.running++
      root.totalActiveTps += session.primaryTps ?? 0
      counts.totalActiveTps += session.primaryTps ?? 0
    } else if (session.boardStatus === 'waiting_idle') {
      root.waitingCount++
      tree.waitingCount++
      counts.waiting++
    }
    if (session.needsCompact || (session.contextPct !== null && session.contextPct >= session.redlinePct)) root.hasRedlineAlert = true
  }
  return { generatedAt, windowState: { ...DEFAULT_WINDOW, ...input.windowState }, sessions, counts,
    roots: [...roots.values()].sort((a, b) => b.runningCount - a.runningCount || b.waitingCount - a.waitingCount || b.totalActiveTps - a.totalActiveTps || a.label.localeCompare(b.label)),
    worktrees: [...worktrees.values()].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.repoName.localeCompare(b.repoName) || a.branchLabel.localeCompare(b.branchLabel)) }
}
