import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { freemem, homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { env, pid as currentProcessPid, platform } from 'node:process'
import { promisify } from 'node:util'
import { resolveOrcaCli, runOrcaJson } from './kernel'
import {
  DEFAULT_GLOBAL_SETTINGS,
  normalizeMemoryGovernanceStorage,
  type AgentKind,
  type GlobalSettings,
  type MemoryCandidateItem,
  type MemoryEntityKind,
  type MemoryGovernanceState,
  type MemoryGovernanceStorage,
  type MemoryOpenHoldoutResult,
  type MemoryReclaimHistoryEntry,
  type MemoryReclaimResult,
  type MemoryShieldBadge,
  type MemoryShieldKind,
  type MemorySummary,
  type MemoryTier
} from './protocol'

const execFileAsync = promisify(execFile)
const HEAVY_CACHE_TTL_MS = 120_000
const T1_COOLDOWN_MS = 10 * 60_000
const AUTO_T1_SILENT_MS = 300_000
const AUTO_T1_BACKOFF_MS = 60_000
const MAX_AUTO_T1_PER_ROUND = 1
const SESSION_RECHECK_TIMEOUT_MS = 15_000
const SESSION_RECHECK_REFUSAL = '会话仍活跃或状态未确认，已拒绝休眠'
const HISTORY_LIMIT = 40
const CODEX_START_TIME_TOLERANCE_MS = 3_000
const AGENT_PROCESS_NAMES = new Set(['agy.exe', 'claude.exe', 'codex.exe'])

export const HARD_PROCESS_BLACKLIST = new Set([
  'orca.exe',
  'orca-sidecar.exe',
  'orca-terminal-host.exe',
  'codex-windows-sandbox-service.exe',
  'system',
  'idle',
  'smss.exe',
  'csrss.exe',
  'wininit.exe',
  'winlogon.exe',
  'services.exe',
  'lsass.exe',
  'svchost.exe',
  'explorer.exe',
  'dwm.exe',
  'fontdrvhost.exe',
  'sihost.exe',
  'taskhostw.exe',
  'ctfmon.exe'
])

export type ProcessSnapshotRow = {
  processId: number
  parentProcessId: number
  name: string
  commandLine: string
  creationTimeMs: number
  cpuPct?: number
  memoryBytes?: number
}

export type HostMemorySample = {
  totalBytes: number
  usedBytes: number
  usagePct?: number
}

export type CodexSessionRecord = {
  sessionId: string
  provider: string
  pid: number | null
  processStartTimeMs: number | null
  rootExited: boolean
}

export type MemoryProcessAttribution = {
  rootPid: number | null
  descendantPids: number[]
  canHibernatePid: boolean
  attributionAmbiguous: boolean
  detail: string
}

export type MemoryAuditActivity = {
  sessionId: string
  lastActivityAt?: number
  awaitingAgentReply?: boolean
  pendingToolCalls?: number
}

export type MemoryCollectorSnapshot = {
  diagnostics?: unknown
  agents?: unknown
  agentsHealthy?: boolean
  terminals?: unknown
  tabs?: unknown
  annotations?: Record<string, unknown>
  workers?: unknown
  workersHealthy?: boolean
  ports?: unknown
  automations?: unknown
  cleanup?: unknown
  bots?: unknown
  botChatsByBot?: Record<string, unknown>
  botItems?: unknown
  botChats?: unknown
  sessionDomainRecords?: unknown[]
  sessionDomainHealthy?: boolean
  auditActivity?: readonly MemoryAuditActivity[]
  lookAround?: unknown
  processes?: ProcessSnapshotRow[]
  hostMemory?: HostMemorySample
  activeWorktreeId?: string | null
  activeWorkspaceId?: string | null
}

export type MemoryExecutionAdapter = {
  execute?: (item: MemoryCandidateItem, signal?: AbortSignal) => Promise<{ ok: boolean; freedBytes?: number; detail: string }>
  openHoldout?: (item: MemoryCandidateItem, mode: 'workspace' | 'diff', signal?: AbortSignal) => Promise<MemoryOpenHoldoutResult>
  openItem?: (item: MemoryCandidateItem, mode: 'default' | 'diff', signal?: AbortSignal) => Promise<MemoryOpenHoldoutResult>
  switchTab?: (browserPageId: string, signal?: AbortSignal) => Promise<{ ok: boolean; detail?: string }>
  switchTerminal?: (handle: string, signal?: AbortSignal) => Promise<{ ok: boolean; detail?: string }>
  activateWorktree?: (selector: string, signal?: AbortSignal) => Promise<{ ok: boolean; detail?: string }>
  terminateProcessTree?: (pids: number[], signal?: AbortSignal) => Promise<{ ok: boolean; freedBytes?: number; detail: string }>
  killPid?: (pid: number, signal?: AbortSignal) => Promise<{ ok: boolean; detail?: string }>
}

export type MemoryCollectorAdapter = MemoryExecutionAdapter & {
  collect?: (signal?: AbortSignal) => Promise<MemoryCollectorSnapshot>
  collectSessionSafety?: (sessionId: string, signal?: AbortSignal) => Promise<MemoryCollectorSnapshot>
  runJson?: (args: string[], timeoutMs?: number, signal?: AbortSignal) => Promise<Record<string, unknown>>
  readJson?: (path: string) => Promise<unknown>
  readSqlite?: (path: string, query: string, sessionId?: string) => Promise<unknown[]>
  processSnapshot?: (signal?: AbortSignal) => Promise<ProcessSnapshotRow[]>
  hostMemory?: () => HostMemorySample
}

export type MemoryManagerDeps = {
  settings?: () => GlobalSettings
  collector?: MemoryCollectorAdapter
  execution?: MemoryExecutionAdapter
  hostMemory?: () => HostMemorySample
  storage?: MemoryGovernanceStorage
  now?: () => number
  processId?: number
  orcaDataDir?: string
  resolveCli?: () => string
  auditActivity?: () => readonly MemoryAuditActivity[]
  hostContext?: () => { activeWorktreeId?: string | null; activeWorkspaceId?: string | null }
  openWorkspace?: (workspaceId: string) => Promise<{ opened: boolean }>
  openChangedDiff?: (worktreePath: string) => Promise<{ ok: boolean; detail: string }>
  switchTab?: (browserPageId: string, signal?: AbortSignal) => Promise<{ ok: boolean; detail?: string }>
  switchTerminal?: (handle: string, signal?: AbortSignal) => Promise<{ ok: boolean; detail?: string }>
  activateWorktree?: (selector: string, signal?: AbortSignal) => Promise<{ ok: boolean; detail?: string }>
}

export type MemoryManager = {
  getState(): MemoryGovernanceState
  getSummary(): MemorySummary
  refresh(options?: { force?: boolean; signal?: AbortSignal }): Promise<MemoryGovernanceState>
  reclaimOne(id: string, optionsOrSignal?: AbortSignal | { signal?: AbortSignal }): Promise<MemoryReclaimResult>
  reclaimSmart(options?: { includeT1?: boolean; trigger?: 'manual_smart' | 'auto_t0' | 'auto_t1_pressure'; signal?: AbortSignal }): Promise<MemoryReclaimResult>
  setPin(id: string, pinned: boolean): MemoryGovernanceState
  openHoldout(id: string, mode: 'workspace' | 'diff', optionsOrSignal?: AbortSignal | { signal?: AbortSignal }): Promise<MemoryOpenHoldoutResult>
  openItem(id: string, mode?: 'default' | 'diff', optionsOrSignal?: AbortSignal | { signal?: AbortSignal }): Promise<MemoryOpenHoldoutResult>
  quickCheck(): { hostTotalBytes: number; hostUsedBytes: number; hostUsagePct: number; pressureActive: boolean }
  hydrate(raw: unknown): void
  snapshotStorage(): MemoryGovernanceStorage
  dispose(): void
}

type RecordValue = Record<string, unknown>
type TriggerKind = MemoryReclaimHistoryEntry['trigger']
type ItemExecMeta = {
  handle?: string
  verdict?: string
  closeWholeTab?: boolean
  browserPageId?: string
  dispatchId?: string
  terminalHandle?: string
  sessionId?: string
  rootPid?: number | null
  rootName?: string
  rootCreationTimeMs?: number
  lastActivityAt?: number
}

function record(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {}
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function optNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function bool(value: unknown): boolean {
  return value === true
}

function normalizePathSlashes(value: string): string {
  return value.replace(/\\/g, '/').toLowerCase()
}

export function normKey(v?: string | null): string {
  return v ? v.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase() : ''
}

function worktreeLookupKeys(...values: (string | null | undefined)[]): string[] {
  const keys = new Set<string>()
  for (const raw of values) {
    const normalized = normKey(raw)
    if (!normalized) continue
    keys.add(normalized)
    const sepIdx = normalized.indexOf('::')
    if (sepIdx >= 0) {
      const suffix = normKey(normalized.slice(sepIdx + 2))
      if (suffix) keys.add(suffix)
    }
  }
  return [...keys]
}

function addWorktreeKeys(set: Set<string>, ...values: (string | null | undefined)[]): void {
  for (const key of worktreeLookupKeys(...values)) set.add(key)
}

function hasAnyWorktreeKey(set: ReadonlySet<string>, ...values: (string | null | undefined)[]): boolean {
  for (const key of worktreeLookupKeys(...values)) {
    if (set.has(key)) return true
  }
  return false
}

function setWorktreeMap<T>(map: Map<string, T>, value: T, ...keys: (string | null | undefined)[]): void {
  for (const key of worktreeLookupKeys(...keys)) {
    if (!map.has(key)) map.set(key, value)
  }
}

function getWorktreeMap<T>(map: ReadonlyMap<string, T>, ...keys: (string | null | undefined)[]): T | undefined {
  for (const key of worktreeLookupKeys(...keys)) {
    const hit = map.get(key)
    if (hit !== undefined) return hit
  }
  return undefined
}

function normalizeAgentKind(value: unknown): AgentKind | null {
  const clean = text(value).toLowerCase()
  if (clean === 'claude' || clean === 'claude-code') return 'claude'
  if (clean === 'codex') return 'codex'
  if (clean === 'antigravity' || clean === 'agy') return 'antigravity'
  return null
}

function parseEpochMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed) && parsed > 0) return parsed
  }
  return null
}

function resultPayload(value: unknown): RecordValue {
  const root = record(value)
  if ('result' in root && root.result && typeof root.result === 'object' && !Array.isArray(root.result)) {
    return root.result as RecordValue
  }
  return root
}

function rows(value: unknown, ...keys: string[]): unknown[] {
  return optionalRows(value, ...keys) ?? []
}

function optionalRows(value: unknown, ...keys: string[]): unknown[] | undefined {
  if (Array.isArray(value)) return value
  const root = record(value)
  const payload = resultPayload(value)
  for (const source of payload === root ? [payload] : [payload, root]) {
    for (const key of keys) {
      if (Array.isArray(source[key])) return source[key] as unknown[]
      if (Array.isArray(record(source[key]).items)) return record(source[key]).items as unknown[]
    }
  }
  return undefined
}

function sessionKey(value: unknown): string {
  return text(value).toLowerCase().replace(/^orca_session_id:/, '')
}

function hasAutoT1Silence(lastActivityAt: number | undefined, now: number): boolean {
  return Boolean(lastActivityAt && now - lastActivityAt >= AUTO_T1_SILENT_MS)
}

function agentSessionId(row: RecordValue): string {
  return text(row.orcaSessionId || row.sessionId || row.id)
}

const ACTIVE_AGENT_STATES = new Set(['working', 'blocked', 'waiting', 'running', 'busy'])
const ACTIVE_WORKER_STATES = new Set(['queued', 'starting', 'ready', 'active', ...ACTIVE_AGENT_STATES])

function getAgentState(row: RecordValue): string {
  const state = text(row.state).toLowerCase()
  return state === 'done' || ACTIVE_AGENT_STATES.has(state) ? state : 'unknown'
}

function isLocalWorker(row: RecordValue): boolean {
  const host = text(row.host).toLowerCase()
  return !host || host === 'local'
}

function isActiveWorker(row: RecordValue): boolean {
  const liveness = text(row.liveness).toLowerCase()
  return liveness === 'live' || (liveness !== 'exited' && (
    ACTIVE_WORKER_STATES.has(text(row.state).toLowerCase()) || text(row.terminalState).toLowerCase() === 'active'
  ))
}

function workerWorkspaceKeys(row: RecordValue): string[] {
  return [row.worktreeId, row.workspace, row.workspaceId, row.worktreePath, row.workspacePath, row.path].map(text)
}

function workerSessionId(worker: RecordValue, agents: readonly unknown[]): string {
  const direct = text(worker.orcaSessionId || worker.sessionId)
  if (direct) return direct
  const handle = normKey(text(worker.terminal || worker.terminalHandle))
  const dispatch = text(worker.dispatchId || worker.id).toLowerCase()
  for (const value of agents) {
    const agent = record(value)
    if ((handle && handle === normKey(text(agent.terminalHandle || agent.terminalId || agent.paneKey))) ||
        (dispatch && dispatch === text(agent.dispatchId).toLowerCase())) {
      const id = text(agent.orcaSessionId || agent.sessionId)
      if (id) return id
    }
  }
  return ''
}

function chatWorkspaces(agent: RecordValue): string[] {
  return [text(agent.worktreeId || agent.workspaceId || agent.workspace), text(agent.worktreePath || agent.workspacePath || agent.path)]
}

function collectChatSafety(snapshot: MemoryCollectorSnapshot) {
  const agentRows = rows(snapshot.agents, 'agents', 'sessions')
  const agentsBySession = new Map<string, RecordValue[]>()
  const liveWorkerSessions = new Set<string>()
  const liveWorkerWorkspaces = new Set<string>()
  const liveWorkerTerminals = new Set<string>()
  const activityBySession = new Map<string, { lastActivityAt: number; active: boolean }>()

  function mergeActivity(key: string, lastActivityAt: number, active: boolean) {
    if (!key) return
    const previous = activityBySession.get(key)
    activityBySession.set(key, {
      lastActivityAt: Math.max(lastActivityAt, previous?.lastActivityAt ?? 0),
      active: active || previous?.active === true
    })
  }

  for (const value of agentRows) {
    const agent = record(value)
    const key = sessionKey(agentSessionId(agent))
    if (!key) continue
    const matches = agentsBySession.get(key) ?? []
    matches.push(agent)
    agentsBySession.set(key, matches)
    mergeActivity(key, parseEpochMs(agent.updatedAt) ?? 0, false)
  }
  for (const value of rows(snapshot.workers, 'workers', 'items')) {
    const worker = record(value)
    if (!isLocalWorker(worker) || !isActiveWorker(worker)) continue
    const handle = normKey(text(worker.terminal || worker.terminalHandle))
    if (handle) liveWorkerTerminals.add(handle)
    const key = sessionKey(workerSessionId(worker, agentRows))
    if (key) liveWorkerSessions.add(key)
    addWorktreeKeys(liveWorkerWorkspaces, ...workerWorkspaceKeys(worker))
  }
  for (const value of snapshot.sessionDomainRecords ?? []) {
    const row = record(value)
    const key = sessionKey(row.session_id || row.sessionId)
    let active = false
    try {
      const payload = typeof row.record_json === 'string' ? record(JSON.parse(row.record_json)) : row
      if (payload.lastTurn && typeof payload.lastTurn === 'object') {
        const turnState = text(record(payload.lastTurn).state).toLowerCase()
        active = turnState !== 'done' && turnState !== 'settled'
      }
    } catch {
      active = true
    }
    mergeActivity(key, Math.max(parseEpochMs(row.last_activity_at) ?? 0, parseEpochMs(row.last_event_at) ?? 0), active)
  }
  for (const audit of snapshot.auditActivity ?? []) {
    mergeActivity(sessionKey(audit.sessionId), parseEpochMs(audit.lastActivityAt) ?? 0,
      audit.awaitingAgentReply === true || num(audit.pendingToolCalls) > 0)
  }

  return {
    agentRows,
    liveWorkerTerminals,
    forSession(sessionId: string, workspaces: readonly (string | null)[], isLookAround = false) {
      const key = sessionKey(sessionId)
      const agents = agentsBySession.get(key) ?? []
      const states = new Set(agents.map(getAgentState))
      const state = snapshot.agentsHealthy !== false && states.size === 1 ? getAgentState(agents[0]) : 'unknown'
      const activity = activityBySession.get(key)
      const inLiveWorker = liveWorkerSessions.has(key) || (!isLookAround &&
        hasAnyWorktreeKey(liveWorkerWorkspaces, ...workspaces, ...agents.flatMap(chatWorkspaces)))
      const activeReason = (!isLookAround && state !== 'done') || ACTIVE_AGENT_STATES.has(state)
        ? `会话处于 ${state} 状态`
        : inLiveWorker
          ? '关联活跃 Worker 或所属工作区'
          : !isLookAround && snapshot.workersHealthy === false
            ? '未能确认活跃 Worker 与所属工作区'
          : activity?.active
            ? '会话轮次未结束、等待响应或仍有待完成的工具调用'
            : !isLookAround && snapshot.sessionDomainHealthy === false
              ? '未能确认会话轮次与活动记录'
              : ''
      return { state, activeReason, lastActivityAt: activity?.lastActivityAt ?? 0 }
    }
  }
}

function idHash(sessionId: string): string {
  return createHash('sha256').update(sessionId).digest('hex').slice(0, 32)
}

function resolveOrcaDataDir(override?: string): string {
  if (override) return override
  const fromEnv = env.ORCA_USER_DATA_PATH?.trim()
  if (fromEnv) return fromEnv
  const appData = env.APPDATA || join(homedir(), 'AppData', 'Roaming')
  return join(appData, 'orca')
}

function collectAncestorPids(processes: ProcessSnapshotRow[], startPid: number): Set<number> {
  const byPid = new Map(processes.map(row => [row.processId, row]))
  const ancestors = new Set<number>()
  let cursor = startPid
  while (cursor > 0 && !ancestors.has(cursor)) {
    ancestors.add(cursor)
    cursor = byPid.get(cursor)?.parentProcessId ?? 0
  }
  return ancestors
}

function pathDescendants(processes: ProcessSnapshotRow[], rootPid: number): number[] {
  const children = new Map<number, number[]>()
  for (const row of processes) {
    if (row.processId <= 0 || row.processId === row.parentProcessId) continue
    const list = children.get(row.parentProcessId) ?? []
    list.push(row.processId)
    children.set(row.parentProcessId, list)
  }
  const out: number[] = []
  const visited = new Set<number>([rootPid])
  const visit = (pid: number) => {
    for (const child of children.get(pid) ?? []) {
      if (visited.has(child)) continue
      visited.add(child)
      visit(child)
      out.push(child)
    }
  }
  visit(rootPid)
  return out
}

export function safeProcessTreePids(
  processes: ProcessSnapshotRow[],
  rootPid: number,
  currentPid = currentProcessPid,
  listeningPids?: ReadonlySet<number>
): { ok: boolean; pids: number[]; detail: string } {
  if (!Number.isSafeInteger(rootPid) || rootPid <= 4) {
    return { ok: false, pids: [], detail: '目标根进程 PID 无效，已拒绝操作' }
  }
  const byPid = new Map(processes.map(row => [row.processId, row]))
  if (!byPid.has(rootPid)) {
    return { ok: false, pids: [], detail: '目标根进程不在当前快照中，已保护' }
  }
  const ancestors = collectAncestorPids(processes, currentPid)
  const descendants = pathDescendants(processes, rootPid)
  const all = [...descendants, rootPid]
  const legacyListening = new Set(processes.filter(row => row.cpuPct === -1).map(row => row.processId))

  for (const pid of all) {
    const row = byPid.get(pid)
    const name = row?.name.toLowerCase() ?? ''
    if (pid <= 4 || pid === currentPid || ancestors.has(pid)) {
      return { ok: false, pids: [], detail: '进程树命中当前进程或祖先链，已保护' }
    }
    if (listeningPids?.has(pid) || legacyListening.has(pid)) {
      return { ok: false, pids: [], detail: '进程树命中监听端口进程，已保护' }
    }
    if (!row || !name || HARD_PROCESS_BLACKLIST.has(name)) {
      return { ok: false, pids: [], detail: `进程树命中系统黑名单 ${name || 'unknown'}，已保护` }
    }
  }
  return { ok: true, pids: all, detail: '进程树校验通过' }
}

export function normalizeCodexSessionRecords(raw: unknown[]): CodexSessionRecord[] {
  const out: CodexSessionRecord[] = []
  for (const entry of array(raw)) {
    const row = record(entry)
    let sessionId = text(row.sessionId || row.session_id)
    let payload = row
    if (typeof row.record_json === 'string' && row.record_json.trim()) {
      try {
        payload = record(JSON.parse(row.record_json))
        if (!sessionId) sessionId = text(payload.sessionId)
      } catch {
        continue
      }
    }
    if (!sessionId) continue
    const provider = text(payload.provider || payload.agent).toLowerCase() || (typeof row.pid === 'number' ? 'codex' : '')
    if (provider && provider !== 'codex') continue
    const placement = record(payload.lastRunPlacement)
    const placementAgent = record(placement.agent)
    const lease = record(payload.lease)
    const ownerProcess = record(lease.ownerProcess)
    const pid = optNum(row.pid) ?? optNum(placementAgent.pid) ?? optNum(ownerProcess.pid)
    const processStartTimeMs =
      optNum(row.processStartTimeMs) ??
      optNum(placementAgent.processStartTimeMs) ??
      optNum(ownerProcess.processStartTimeMs)
    const claimStatus = text(lease.claimStatus).toLowerCase()
    const rootExited =
      row.rootExited === true ||
      placement.rootExited === true ||
      claimStatus === 'released' ||
      Boolean(lease.deathEvidence)
    out.push({ sessionId, provider: provider || 'codex', pid, processStartTimeMs, rootExited })
  }
  return out
}

function findAgentRootProcesses(
  processes: ProcessSnapshotRow[],
  byPid = new Map(processes.map(row => [row.processId, row]))
): ProcessSnapshotRow[] {
  return processes.filter(row => {
    const name = row.name.toLowerCase()
    if (!AGENT_PROCESS_NAMES.has(name)) return false
    const visited = new Set<number>([row.processId])
    let cursor = row.parentProcessId
    while (cursor > 0 && !visited.has(cursor)) {
      visited.add(cursor)
      const parent = byPid.get(cursor)
      if (!parent) break
      if (AGENT_PROCESS_NAMES.has(parent.name.toLowerCase())) return false
      cursor = parent.parentProcessId
    }
    return true
  })
}

function hasLiveUnattributableAgentProcess(
  byPid: ReadonlyMap<number, ProcessSnapshotRow>,
  agentRoots: readonly ProcessSnapshotRow[],
  sessionId: string,
  agent: AgentKind | null,
  codexRecords: readonly CodexSessionRecord[]
): boolean {
  const cleanSessionId = sessionId.trim()
  if (!cleanSessionId) return false
  const sidLower = cleanSessionId.toLowerCase()
  const isCodexTarget = agent === 'codex' ||
    (agent === null && codexRecords.some(item => item.sessionId.toLowerCase() === sidLower))
  if (isCodexTarget) {
    const liveMatches = codexRecords.filter(
      item => !item.rootExited && item.pid !== null && item.pid > 4 && item.processStartTimeMs !== null && item.sessionId.toLowerCase() === sidLower
    )
    return liveMatches.some(item => {
      const proc = byPid.get(item.pid!)
      return Boolean(
        proc &&
        proc.name.toLowerCase() === 'codex.exe' &&
        Math.abs(proc.creationTimeMs - item.processStartTimeMs!) <= CODEX_START_TIME_TOLERANCE_MS
      )
    })
  }
  const expectedHash = idHash(cleanSessionId)
  const expectedExe = agent === 'antigravity' ? 'agy.exe' : agent === 'claude' ? 'claude.exe' : null
  return agentRoots.some(row => {
    const name = row.name.toLowerCase()
    if (name !== 'agy.exe' && name !== 'claude.exe') return false
    if (expectedExe && name !== expectedExe) return false
    const cmd = normalizePathSlashes(row.commandLine)
    return cmd.includes(`chat-scratch/${expectedHash}`) || cmd.includes(`agy-sessions/${expectedHash}`)
  })
}

export function attributeAgentProcessTree(
  processes: ProcessSnapshotRow[],
  sessionId: string,
  agent: AgentKind | null,
  processStartTimeMs?: number,
  codexRecords?: unknown[]
): MemoryProcessAttribution {
  const cleanSessionId = sessionId.trim()
  if (!cleanSessionId) {
    return { rootPid: null, descendantPids: [], canHibernatePid: false, attributionAmbiguous: true, detail: '缺少会话标识' }
  }
  const byPid = new Map(processes.map(row => [row.processId, row]))
  const roots = findAgentRootProcesses(processes, byPid)

  const normalizedCodex = normalizeCodexSessionRecords(codexRecords ?? [])
  const isCodexTarget = agent === 'codex' ||
    (agent === null && normalizedCodex.some(item => item.sessionId.toLowerCase() === cleanSessionId.toLowerCase()))

  if (isCodexTarget) {
    const liveRecords = normalizedCodex.filter(
      item => !item.rootExited && item.pid !== null && item.pid > 4 && item.processStartTimeMs !== null
    )
    const sessionMatches = liveRecords.filter(item => item.sessionId.toLowerCase() === cleanSessionId.toLowerCase())
    if (sessionMatches.length !== 1) {
      return { rootPid: null, descendantPids: [], canHibernatePid: false, attributionAmbiguous: true, detail: 'Codex 存活归因记录不唯一或已退出' }
    }
    const targetRecord = sessionMatches[0]
    const pid = targetRecord.pid!
    if (liveRecords.filter(item => item.pid === pid).length !== 1) {
      return { rootPid: null, descendantPids: [], canHibernatePid: false, attributionAmbiguous: true, detail: 'Codex PID 在多条存活会话中碰撞' }
    }
    const startRef = processStartTimeMs !== undefined && Number.isFinite(processStartTimeMs)
      ? processStartTimeMs
      : targetRecord.processStartTimeMs!
    if (
      targetRecord.processStartTimeMs !== null &&
      processStartTimeMs !== undefined &&
      Math.abs(targetRecord.processStartTimeMs - processStartTimeMs) > CODEX_START_TIME_TOLERANCE_MS
    ) {
      return { rootPid: null, descendantPids: [], canHibernatePid: false, attributionAmbiguous: true, detail: 'Codex 启动时间戳与数据库不一致' }
    }
    const matchedProcesses = roots.filter(row =>
      row.processId === pid &&
      row.name.toLowerCase() === 'codex.exe' &&
      startRef > 0 &&
      Math.abs(row.creationTimeMs - startRef) <= CODEX_START_TIME_TOLERANCE_MS
    )
    if (matchedProcesses.length !== 1) {
      return { rootPid: null, descendantPids: [], canHibernatePid: false, attributionAmbiguous: true, detail: 'Codex 进程归因未满足四项安全条件' }
    }
    const rootPid = matchedProcesses[0].processId
    return { rootPid, descendantPids: pathDescendants(processes, rootPid), canHibernatePid: true, attributionAmbiguous: false, detail: 'Codex 进程归因通过' }
  }

  const expectedHash = idHash(cleanSessionId)
  const expectedExe = agent === 'antigravity' ? 'agy.exe' : agent === 'claude' ? 'claude.exe' : null
  const nameMatches = roots.filter(row => {
    const name = row.name.toLowerCase()
    if (name !== 'agy.exe' && name !== 'claude.exe') return false
    if (expectedExe && name !== expectedExe) return false
    const cmd = normalizePathSlashes(row.commandLine)
    return cmd.includes(`chat-scratch/${expectedHash}`) || cmd.includes(`agy-sessions/${expectedHash}`)
  })
  if (nameMatches.length !== 1) {
    return { rootPid: null, descendantPids: [], canHibernatePid: false, attributionAmbiguous: true, detail: 'Agent 进程归因不唯一' }
  }
  const rootPid = nameMatches[0].processId
  return { rootPid, descendantPids: pathDescendants(processes, rootPid), canHibernatePid: true, attributionAmbiguous: false, detail: 'Agent 进程归因通过' }
}

function readHostMemorySample(injected?: () => HostMemorySample): { hostTotalBytes: number; hostUsedBytes: number; hostUsagePct: number } {
  if (injected) {
    const sample = injected()
    const hostTotalBytes = Math.max(0, num(sample.totalBytes))
    const hostUsedBytes = Math.min(hostTotalBytes || Infinity, Math.max(0, num(sample.usedBytes)))
    const hostUsagePct = sample.usagePct !== undefined && Number.isFinite(sample.usagePct)
      ? Math.max(0, Math.min(100, sample.usagePct))
      : hostTotalBytes > 0 ? (hostUsedBytes / hostTotalBytes) * 100 : 0
    return { hostTotalBytes, hostUsedBytes, hostUsagePct }
  }
  const hostTotalBytes = totalmem()
  const hostUsedBytes = Math.max(0, hostTotalBytes - freemem())
  const hostUsagePct = hostTotalBytes > 0 ? (hostUsedBytes / hostTotalBytes) * 100 : 0
  return { hostTotalBytes, hostUsedBytes, hostUsagePct }
}

function readMemValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, value)
  const obj = record(value)
  return Math.max(0, num(obj.memory ?? obj.memoryBytes ?? obj.workingSetBytes))
}

function subtreeMemoryBytes(
  processes: ProcessSnapshotRow[],
  processByPid: ReadonlyMap<number, ProcessSnapshotRow>,
  rootPid: number | null
): number {
  if (rootPid === null || rootPid <= 4) return 0
  const root = processByPid.get(rootPid)
  if (!root) return 0
  let total = Math.max(0, num(root.memoryBytes))
  for (const pid of pathDescendants(processes, rootPid)) {
    total += Math.max(0, num(processByPid.get(pid)?.memoryBytes))
  }
  return total
}

function defaultSummary(settings: GlobalSettings, hostSample?: () => HostMemorySample): MemorySummary {
  const { hostTotalBytes, hostUsedBytes, hostUsagePct } = readHostMemorySample(hostSample)
  return {
    hostTotalBytes,
    hostUsedBytes,
    hostUsagePct,
    orcaTotalBytes: 0,
    orcaAppBytes: 0,
    orcaAppMainBytes: 0,
    orcaAppRendererBytes: 0,
    orcaAppOtherBytes: 0,
    orcaTerminalBytes: 0,
    orcaAgentBytes: 0,
    reclaimableBytes: 0,
    t0Count: 0,
    t0Bytes: 0,
    t1Count: 0,
    t1Bytes: 0,
    t2Count: 0,
    shieldedCount: 0,
    totalFreedBytes: 0,
    lastScanAt: null,
    scanning: false,
    autoT1ThresholdPct: settings.memoryAutoT1ThresholdPct,
    pressureActive: hostUsagePct >= settings.memoryAutoT1ThresholdPct
  }
}

function shield(kind: MemoryShieldKind, detail: string): MemoryShieldBadge {
  const labels: Record<MemoryShieldKind, string> = {
    active_work: '活动工作',
    scheduled_wakeup: '定时唤醒',
    active_port_or_cpu: '端口或 CPU 活跃',
    unsaved_assets: '未保存资产',
    core_focus_or_pinned: '焦点或钉住'
  }
  return { kind, label: labels[kind], detail }
}

function dedupeShields(shields: MemoryShieldBadge[]): MemoryShieldBadge[] {
  const seen = new Set<string>()
  const out: MemoryShieldBadge[] = []
  for (const badge of shields) {
    const key = `${badge.kind}:${badge.detail}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(badge)
  }
  return out
}

function makeItem(
  input: Partial<MemoryCandidateItem> & Pick<MemoryCandidateItem, 'id' | 'kind' | 'title'>,
  pinnedIds: Set<string>
): MemoryCandidateItem {
  const baseShields = dedupeShields(input.shields ?? [])
  const pinned = pinnedIds.has(input.id) || input.pinned === true
  const allShields = pinned && !baseShields.some(item => item.kind === 'core_focus_or_pinned' && item.detail === '用户已钉住')
    ? [...baseShields, shield('core_focus_or_pinned', '用户已钉住')]
    : baseShields
  const blocked = allShields.length > 0 || input.tier === 'T2' || input.attributionAmbiguous === true
  const canReclaim = !blocked && input.canReclaim !== false && (input.tier === 'T0' || input.tier === 'T1')
  const tier: MemoryTier = input.tier === 'T2'
    ? 'T2'
    : allShields.length > 0
      ? 'PROTECTED'
      : (input.tier ?? 'PROTECTED')
  const defaultActionLabel = tier === 'T2'
    ? '查看差异'
    : allShields.length > 0
      ? '受保护'
      : tier === 'T1'
        ? '安全休眠'
        : canReclaim
          ? '释放'
          : '受保护'
  const canOpenWindow = input.canOpenWindow === true
  return {
    id: input.id,
    kind: input.kind,
    tier,
    title: input.title,
    subtitle: input.subtitle ?? '',
    worktreeId: input.worktreeId ?? null,
    worktreePath: input.worktreePath ?? null,
    agent: input.agent ?? null,
    memoryBytes: Math.max(0, input.memoryBytes ?? 0),
    cpuPct: Math.max(0, input.cpuPct ?? 0),
    pinned,
    shields: allShields,
    canReclaim,
    canHibernatePid: input.canHibernatePid === true && !blocked,
    attributionAmbiguous: input.attributionAmbiguous === true,
    canOpenWindow,
    openLabel: canOpenWindow ? (input.openLabel ?? '跳转窗口') : '',
    actionLabel: input.actionLabel ?? defaultActionLabel,
    reason: input.reason ?? (canReclaim ? '无免疫条件' : allShields.map(item => item.detail).join('；')),
    updatedAt: input.updatedAt ?? null
  }
}

async function defaultReadJson(path: string): Promise<unknown> {
  try {
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

async function defaultReadSqlite(path: string, query: string, sessionId?: string): Promise<unknown[]> {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return db.prepare(query).all(...(sessionId ? [sessionId] : [])) as unknown[]
  } finally {
    db.close()
  }
}

async function defaultProcessSnapshot(signal?: AbortSignal): Promise<ProcessSnapshotRow[]> {
  if (platform !== 'win32') return []
  const script =
    '@(Get-CimInstance Win32_Process | ForEach-Object { ' +
    '$ct = 0; if ($_.CreationDate) { $ct = [DateTimeOffset]::new([DateTime]$_.CreationDate).ToUnixTimeMilliseconds() }; ' +
    '[pscustomobject]@{ processId=[int]$_.ProcessId; parentProcessId=[int]$_.ParentProcessId; name=[string]$_.Name; commandLine=[string]$_.CommandLine; creationTimeMs=[double]$ct; memoryBytes=[double]$_.WorkingSetSize } ' +
    '}) | ConvertTo-Json -Compress'
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 10_000, maxBuffer: 8 * 1024 * 1024, signal }
    )
    const trimmed = stdout.trim()
    if (!trimmed) return []
    const parsed = JSON.parse(trimmed)
    const list = Array.isArray(parsed) ? parsed : [parsed]
    return list.flatMap(value => {
      const item = record(value)
      const processId = num(item.processId)
      if (processId <= 0) return []
      return [{
        processId,
        parentProcessId: num(item.parentProcessId),
        name: text(item.name),
        commandLine: text(item.commandLine),
        creationTimeMs: num(item.creationTimeMs),
        memoryBytes: num(item.memoryBytes)
      }]
    })
  } catch {
    return []
  }
}

async function defaultKillPid(pid: number, expectedName?: string, signal?: AbortSignal): Promise<{ ok: boolean; detail: string }> {
  if (!Number.isSafeInteger(pid) || pid <= 4 || pid === currentProcessPid) {
    return { ok: false, detail: `拒绝终止受保护 PID ${pid}` }
  }
  if (platform !== 'win32') {
    return { ok: false, detail: '当前平台不支持进程休眠' }
  }
  const blacklistExpr = [...HARD_PROCESS_BLACKLIST].map(n => `'${n}'`).join(',')
  const expected = expectedName ? expectedName.toLowerCase().replace(/'/g, '') : ''
  const script =
    `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; ` +
    `if (-not $p) { 'gone'; exit 0 }; ` +
    `$n = ($p.ProcessName + '.exe').ToLower(); ` +
    `if ($n -in @(${blacklistExpr})) { Write-Error "blacklisted:$n"; exit 2 }; ` +
    (expected ? `if ($n -ne '${expected}') { Write-Error "mismatch:$n"; exit 3 }; ` : '') +
    `Stop-Process -Id ${pid} -Force -ErrorAction Stop; 'killed'`
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: 8_000, signal }
    )
    const result = stdout.trim()
    return { ok: true, detail: result === 'gone' ? `进程 ${pid} 已退出` : `已安全终止进程 ${pid}` }
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) }
  }
}

function createCollector(deps: MemoryManagerDeps): MemoryCollectorAdapter {
  const injected = deps.collector
  const dataDir = resolveOrcaDataDir(deps.orcaDataDir)
  const runJson = injected
    ? (injected.runJson ?? (async () => ({})))
    : (args: string[], timeoutMs = 15_000, signal?: AbortSignal) =>
        runOrcaJson(deps.resolveCli?.() ?? resolveOrcaCli(), args, timeoutMs, signal)
  const readJson = injected ? (injected.readJson ?? (async () => null)) : defaultReadJson
  const readSqlite = injected ? injected.readSqlite : defaultReadSqlite
  const processSnapshot = injected
    ? (injected.processSnapshot ?? (async () => []))
    : defaultProcessSnapshot

  const collectSessionDomain = async (sessionId?: string): Promise<Pick<MemoryCollectorSnapshot, 'sessionDomainRecords' | 'sessionDomainHealthy'>> => {
    if (!readSqlite) return {}
    const query = sessionId
      ? `SELECT scoped.session_id, r.record_json, c.last_activity_at,
          (SELECT MAX(saved_at) FROM journal_events WHERE session_id = scoped.session_id) AS last_event_at
        FROM (SELECT ? AS session_id) scoped
        LEFT JOIN agent_session_records r USING (session_id)
        LEFT JOIN journal_chat_state c USING (session_id)`
      : `WITH events AS (SELECT session_id, MAX(saved_at) AS last_event_at FROM journal_events GROUP BY session_id),
          sessions AS (SELECT session_id FROM agent_session_records UNION SELECT session_id FROM journal_chat_state UNION SELECT session_id FROM events)
        SELECT sessions.session_id, r.record_json, c.last_activity_at, events.last_event_at
        FROM sessions LEFT JOIN agent_session_records r USING (session_id)
        LEFT JOIN journal_chat_state c USING (session_id) LEFT JOIN events USING (session_id)`
    try {
      const sessionDomainRecords = await readSqlite(join(dataDir, 'agent-session-domain.db'), query, sessionId)
      return { sessionDomainRecords, sessionDomainHealthy: true }
    } catch {
      return { sessionDomainHealthy: false }
    }
  }

  const collectAgents = async (signal?: AbortSignal): Promise<Pick<MemoryCollectorSnapshot, 'agents' | 'agentsHealthy'>> => {
    try {
      const payload = await runJson(['agent', 'list', '--environment', 'local', '--json'], 8_000, signal)
      const agents = optionalRows(payload, 'agents', 'sessions')
      return { agents, agentsHealthy: payload.ok !== false && agents !== undefined }
    } catch {
      return { agentsHealthy: false }
    }
  }

  const collectWorkers = async (signal?: AbortSignal): Promise<Pick<MemoryCollectorSnapshot, 'workers' | 'workersHealthy'>> => {
    const workers: unknown[] = []
    const cursors = new Set<string>()
    const args = ['orchestration', 'worker-list', '--limit', '100', '--environment', 'local', '--json']
    let cursor = ''
    try {
      do {
        signal?.throwIfAborted()
        const payload = await runJson(cursor ? [...args, '--cursor', cursor] : args, 8_000, signal)
        const page = optionalRows(payload, 'workers', 'items')
        const result = resultPayload(payload)
        if (payload.ok === false || !page || text(record(result.scope).source) === 'bound') {
          return { workers, workersHealthy: false }
        }
        workers.push(...page)
        cursor = text(result.nextCursor)
        if (cursors.has(cursor)) return { workers, workersHealthy: false }
        if (cursor) cursors.add(cursor)
      } while (cursor)
      return { workers, workersHealthy: true }
    } catch {
      return { workers, workersHealthy: false }
    }
  }

  if (injected?.collect) {
    return {
      ...injected,
      runJson,
      readJson,
      processSnapshot,
      collectSessionSafety: injected.collectSessionSafety ?? ((_, signal) => injected.collect!(signal))
    }
  }

  return {
    ...injected,
    runJson,
    readJson,
    readSqlite,
    processSnapshot,
    collectSessionSafety: injected?.collectSessionSafety ?? (async (sessionId, signal) => {
      const [agents, workers] = await Promise.all([collectAgents(signal), collectWorkers(signal)])
      signal?.throwIfAborted()
      const domain = await collectSessionDomain(sessionId)
      return { ...agents, ...workers, ...domain }
    }),
    async collect(signal) {
      const safeCall = async (args: string[], timeout = 15_000): Promise<RecordValue> => {
        try {
          return await runJson(args, timeout, signal)
        } catch {
          return {}
        }
      }
      const [diagnostics, agents, terminals, tabs, workers, ports, automations, cleanup, botsPayload, lookAround, processes, domain] =
        await Promise.all([
          safeCall(['diagnostics', 'memory', '--environment', 'local', '--json']),
          collectAgents(signal),
          safeCall(['terminal', 'list', '--environment', 'local', '--json']),
          safeCall(['tab', 'list', '--worktree', 'all', '--json']),
          collectWorkers(signal),
          safeCall(['ports', '--all', '--json']),
          safeCall(['automations', 'list', '--json']),
          safeCall(['workspace', 'cleanup', 'preview', '--json']),
          safeCall(['bot', 'list', '--environment', 'local', '--json']),
          readJson(join(dataDir, 'bot-look-around.json')).catch(() => null),
          processSnapshot(signal).catch((): ProcessSnapshotRow[] => []),
          collectSessionDomain()
        ])

      const botChatsByBot: Record<string, unknown> = {}
      const botNames: string[] = []
      for (const value of rows(botsPayload, 'bots', 'items')) {
        const name = text(record(value).name)
        if (name) botNames.push(name)
      }
      await Promise.all(
        botNames.map(async name => {
          botChatsByBot[name] = await safeCall(['bot', 'chats', '--bot', name, '--all', '--environment', 'local', '--json'], 8_000)
        })
      )

      let botItems: unknown = []
      if (readSqlite) {
        try {
          botItems = await readSqlite(
            join(dataDir, 'bot-items.sqlite'),
            "SELECT i.uid, i.number, i.owner_bot_id, i.chat_id, i.status, i.title, l.kind AS link_kind, l.ref AS link_ref FROM items i LEFT JOIN active_item_links l ON l.item_uid = i.uid WHERE i.status NOT IN ('done', 'canceled')"
          )
        } catch {
          if (botNames.length > 0) {
            const fallbackItems: unknown[] = []
            await Promise.all(
              botNames.map(async name => {
                const payload = await safeCall(['bot', 'item', 'list', '--bot', name, '--limit', '100', '--environment', 'local', '--json'], 8_000)
                fallbackItems.push(...rows(payload, 'items'))
              })
            )
            botItems = fallbackItems
          }
        }
      }

      const annotations: Record<string, unknown> = {}
      const candidateTabIds: string[] = []
      for (const value of rows(tabs, 'tabs', 'items')) {
        const item = record(value)
        const pageId = text(item.browserPageId || item.pageId || item.id)
        const cleanUrl = normalizePathSlashes(text(item.url).split(/[?#]/)[0])
        if (!pageId || !cleanUrl.startsWith('file://') || !cleanUrl.includes('/chat-scratch/') || !cleanUrl.endsWith('.html')) continue
        if (!bool(item.active)) candidateTabIds.push(pageId)
      }
      await Promise.all(
        candidateTabIds.map(async pageId => {
          try {
            const payload = await runJson(['tab', 'annotations', '--page', pageId, '--environment', 'local', '--json'], 6_000, signal)
            annotations[pageId] = rows(payload, 'annotations', 'items')
          } catch {
            annotations[pageId] = { __error: true }
          }
        })
      )

      const hostCtx = deps.hostContext?.()
      return {
        diagnostics,
        ...agents,
        terminals,
        tabs,
        annotations,
        ...workers,
        ports,
        automations,
        cleanup,
        bots: botsPayload,
        botChatsByBot,
        botItems,
        ...domain,
        lookAround,
        processes,
        activeWorktreeId: hostCtx?.activeWorktreeId ?? null,
        activeWorkspaceId: hostCtx?.activeWorkspaceId ?? null
      }
    }
  }
}

type BuildOutput = {
  items: MemoryCandidateItem[]
  execMeta: Map<string, ItemExecMeta>
  listeningProtectedPids: Set<number>
}

function buildItems(
  snapshot: MemoryCollectorSnapshot,
  storage: MemoryGovernanceStorage,
  processId: number,
  hostContextFallback?: { activeWorktreeId?: string | null; activeWorkspaceId?: string | null }
): BuildOutput {
  const pinnedIds = new Set(storage.pinnedIds)
  const execMeta = new Map<string, ItemExecMeta>()
  const processRows = snapshot.processes ?? []
  const processByPid = new Map(processRows.map(row => [row.processId, row]))
  const agentRoots = findAgentRootProcesses(processRows, processByPid)
  const selfChain = collectAncestorPids(processRows, processId)
  const activeWorktreeId = text(snapshot.activeWorktreeId ?? hostContextFallback?.activeWorktreeId) || null
  const activeWorkspaceId = text(snapshot.activeWorkspaceId ?? hostContextFallback?.activeWorkspaceId) || null

  const diagnostics = resultPayload(snapshot.diagnostics)
  const diagWorktrees = new Map<string, RecordValue>()
  const diagChatsBySession = new Map<string, { worktreeId: string | null; worktreePath: string | null; repoName: string; agent: AgentKind | null; name: string; cpu: number; memory: number }>()
  type DiagSessionInfo = { pid: number | null; cpu: number; memory: number; privateMemory: number; sessionId: string; handle: string }
  const diagSessionByPane = new Map<string, DiagSessionInfo>()
  const diagSessionById = new Map<string, DiagSessionInfo>()
  const diagSessionByHandle = new Map<string, DiagSessionInfo>()

  for (const value of rows(snapshot.diagnostics, 'worktrees', 'items')) {
    const wt = record(value)
    const wtId = text(wt.worktreeId || wt.workspaceId || wt.id)
    const wtPath = text(wt.path || wt.worktreePath)
    const repoName = text(wt.repoName)
    if (wtId || wtPath) setWorktreeMap(diagWorktrees, wt, wtId, wtPath)
    for (const rawSess of array(wt.sessions)) {
      const s = record(rawSess)
      const info: DiagSessionInfo = {
        pid: optNum(s.pid),
        cpu: num(s.cpu ?? s.cpuPct),
        memory: num(s.memory ?? s.memoryBytes),
        privateMemory: num(s.privateMemory ?? s.privateBytes),
        sessionId: text(s.sessionId),
        handle: text(s.handle || s.terminalHandle)
      }
      const paneKey = text(s.paneKey)
      if (paneKey) diagSessionByPane.set(normKey(paneKey), info)
      if (info.sessionId) diagSessionById.set(info.sessionId.toLowerCase(), info)
      if (info.handle) diagSessionByHandle.set(normKey(info.handle), info)
    }
    for (const rawChat of array(wt.chats)) {
      const c = record(rawChat)
      const sid = text(c.agentSessionId || c.orcaSessionId || c.sessionId)
      if (!sid) continue
      diagChatsBySession.set(sessionKey(sid), {
        worktreeId: wtId || null,
        worktreePath: wtPath || null,
        repoName,
        agent: normalizeAgentKind(c.agent),
        name: text(c.name || c.title),
        cpu: num(c.cpu ?? c.cpuPct),
        memory: num(c.memory ?? c.memoryBytes)
      })
    }
  }

  const addResolvedWorktreeKeys = (target: Set<string>, ...values: (string | null | undefined)[]): void => {
    addWorktreeKeys(target, ...values)
    const diag = getWorktreeMap(diagWorktrees, ...values)
    if (diag) {
      addWorktreeKeys(
        target,
        text(diag.worktreeId || diag.workspaceId || diag.id),
        text(diag.path || diag.worktreePath)
      )
    }
  }

  const activeFocusKeys = new Set<string>()
  addResolvedWorktreeKeys(activeFocusKeys, activeWorktreeId, activeWorkspaceId)

  // Ports: separate real workspace/external listening ports from internal loopback ACP ports of agent binaries.
  const portWorktrees = new Set<string>()
  const portTerminalHandles = new Set<string>()
  const portSessionIds = new Set<string>()
  const rawPortPids = new Set<number>()
  for (const value of rows(snapshot.ports, 'ports', 'items')) {
    const p = record(value)
    const pid = optNum(p.pid) ?? optNum(p.listeningPid)
    const kind = text(p.kind).toLowerCase()
    const bindHost = text(p.bindHost).toLowerCase()
    const portNum = num(p.port)
    const procName = text(p.processName).toLowerCase()
    const owner = record(p.owner)
    const portWt = record(p.worktree)
    const portWtValues = [
      text(owner.worktreeId),
      text(owner.workspaceId),
      text(owner.worktreePath),
      text(owner.path),
      text(owner.cwd),
      text(owner.projectPath),
      text(portWt.worktreeId),
      text(portWt.id),
      text(portWt.path),
      text(portWt.worktreePath),
      text(p.worktreeId),
      text(p.workspaceId),
      text(p.worktreePath),
      text(p.path),
      text(p.cwd),
      text(p.workspacePath),
      text(p.projectPath)
    ]
    const isInternalAgentLoopback =
      kind === 'external' &&
      AGENT_PROCESS_NAMES.has(procName) &&
      (bindHost === '127.0.0.1' || bindHost === '::1') &&
      portNum >= 49152
    if (!isInternalAgentLoopback) {
      if (kind === 'workspace' || (pid !== null && pid > 4) || (!kind && portWtValues.some(Boolean))) {
        addResolvedWorktreeKeys(portWorktrees, ...portWtValues)
        const termHandle = normKey(text(owner.terminalHandle || owner.handle || owner.terminal || p.terminalHandle || p.terminal))
        if (termHandle) portTerminalHandles.add(termHandle)
        const ownerSid = text(owner.orcaSessionId || owner.sessionId || p.orcaSessionId || p.sessionId).toLowerCase()
        if (ownerSid) portSessionIds.add(ownerSid)
      }
      if (pid !== null && pid > 4) {
        rawPortPids.add(pid)
      }
    }
  }
  const listeningProtectedPids = new Set<number>()
  for (const pid of rawPortPids) {
    for (const anc of collectAncestorPids(processRows, pid)) listeningProtectedPids.add(anc)
  }

  // Bot chats & Home chat identification.
  const botHomeSessionIds = new Set<string>()
  const botHomeByBotId = new Map<string, Set<string>>()
  const botIdByName = new Map<string, string>()
  for (const value of rows(snapshot.bots, 'bots', 'items')) {
    const b = record(value)
    const id = text(b.id)
    const name = text(b.name)
    if (id && name) botIdByName.set(name, id)
  }
  const ingestBotChats = (chatsInput: unknown, botNameHint?: string) => {
    for (const value of rows(chatsInput, 'chats', 'items')) {
      const c = record(value)
      const id = text(c.id || c.sessionId || c.orcaSessionId)
      if (!id) continue
      const closed = c.closed === true
      const title = text(c.title || c.name)
      const isHome = !closed && (c.home === true || title === 'Home')
      if (isHome) {
        botHomeSessionIds.add(id.toLowerCase())
        const botId = text(c.botId) || (botNameHint ? botIdByName.get(botNameHint) ?? '' : '')
        if (botId) {
          const set = botHomeByBotId.get(botId) ?? new Set<string>()
          set.add(id.toLowerCase())
          botHomeByBotId.set(botId, set)
        }
      }
    }
  }
  if (snapshot.botChatsByBot) {
    for (const [botName, payload] of Object.entries(snapshot.botChatsByBot)) {
      ingestBotChats(payload, botName)
    }
  }
  if (snapshot.botChats) ingestBotChats(snapshot.botChats)

  // Open Bot Items -> active_work protection.
  const itemProtectedSessions = new Set<string>()
  const itemProtectedDispatches = new Set<string>()
  const itemProtectedWorktrees = new Set<string>()
  for (const value of rows(snapshot.botItems, 'items')) {
    const item = record(value)
    const status = text(item.status).toLowerCase()
    if (status === 'done' || status === 'canceled') continue
    const chatId = text(item.chat_id || item.chatId)
    if (chatId) itemProtectedSessions.add(chatId.toLowerCase())
    addResolvedWorktreeKeys(
      itemProtectedWorktrees,
      text(item.worktreeId || item.worktree_id || item.workspaceId || item.workspace_id),
      text(item.worktreePath || item.worktree_path)
    )
    const linkKind = text(item.link_kind || item.linkKind).toLowerCase()
    const linkRef = text(item.link_ref || item.linkRef)
    if (linkKind === 'dispatch' && linkRef) {
      itemProtectedDispatches.add(linkRef.replace(/^dispatch:/i, '').toLowerCase())
    } else if ((linkKind === 'worktree' || linkKind === 'workspace') && linkRef) {
      addResolvedWorktreeKeys(itemProtectedWorktrees, linkRef.replace(/^(?:worktree|workspace):/i, ''))
    }
    for (const rawLink of array(item.links)) {
      const linkStr = typeof rawLink === 'string' ? rawLink : text(record(rawLink).ref)
      if (/^dispatch:/i.test(linkStr)) {
        itemProtectedDispatches.add(linkStr.replace(/^dispatch:/i, '').toLowerCase())
      } else if (/^(?:worktree|workspace):/i.test(linkStr)) {
        addResolvedWorktreeKeys(itemProtectedWorktrees, linkStr.replace(/^(?:worktree|workspace):/i, ''))
      }
    }
  }

  // Live Workers -> active_work protection.
  const workerList = rows(snapshot.workers, 'workers', 'items')
  const chatSafety = collectChatSafety(snapshot)
  const { liveWorkerTerminals } = chatSafety

  // Enabled Automations -> scheduled_wakeup protection.
  const scheduledSessions = new Set<string>()
  const scheduledWorkspaces = new Set<string>()
  for (const value of rows(snapshot.automations, 'automations', 'items')) {
    const auto = record(value)
    if (auto.enabled !== true) continue
    const wsId = text(auto.workspaceId || auto.worktreeId)
    const wsPath = text(auto.worktreePath || auto.workspacePath || auto.path)
    const bot = record(auto.bot)
    const botChat = record(bot.chat)
    const botChatSessionId = text(botChat.sessionId)
    if (botChatSessionId) {
      scheduledSessions.add(botChatSessionId.toLowerCase())
    } else if (text(bot.botId)) {
      const botId = text(bot.botId)
      for (const homeId of botHomeByBotId.get(botId) ?? []) scheduledSessions.add(homeId)
      if (wsId || wsPath) {
        // Also protect folder-workspace Home chat if botChats was not present in a minimal fixture.
        const wsKeys = new Set<string>()
        addResolvedWorktreeKeys(wsKeys, wsId, wsPath)
        for (const [sid, info] of diagChatsBySession) {
          if (info.name === 'Home' && hasAnyWorktreeKey(wsKeys, info.worktreeId, info.worktreePath)) {
            scheduledSessions.add(sid)
          }
        }
      }
    } else if (wsId || wsPath) {
      addResolvedWorktreeKeys(scheduledWorkspaces, wsId, wsPath)
    }
  }

  // Uncommitted changes -> unsaved_assets protection + T2 worktree_holdout.
  const holdoutWorktrees = new Map<string, { worktreeId: string; worktreePath: string | null; title: string; subtitle: string; ignoredCount: number }>()
  const holdoutWorktreeKeys = new Set<string>()
  for (const value of rows(snapshot.cleanup, 'rows', 'worktrees', 'items')) {
    const row = record(value)
    const wtId = text(row.worktreeId || row.workspaceId || row.id)
    const rawPath = text(row.path || row.worktreePath)
    const evalObj = record(row.evaluation)
    const cause = text(evalObj.cause || row.status || row.kind).toLowerCase()
    if ((!wtId && !rawPath) || cause !== 'uncommitted-changes') continue
    const ignored = record(row.ignoredFiles)
    const wtDiag = getWorktreeMap(diagWorktrees, wtId, rawPath)
    const resolvedWtId = wtId || text(wtDiag?.worktreeId || wtDiag?.workspaceId || wtDiag?.id) || rawPath
    const resolvedPath = rawPath || text(wtDiag?.path || wtDiag?.worktreePath) || null
    const dedupeKey = normKey(resolvedWtId) || normKey(resolvedPath)
    if (!dedupeKey) continue
    addResolvedWorktreeKeys(holdoutWorktreeKeys, resolvedWtId, resolvedPath)
    if (!holdoutWorktrees.has(dedupeKey)) {
      holdoutWorktrees.set(dedupeKey, {
        worktreeId: resolvedWtId,
        worktreePath: resolvedPath,
        title: text(row.displayName || row.repoName || wtDiag?.worktreeName) || resolvedWtId,
        subtitle: text(row.branch || resolvedPath) || resolvedWtId,
        ignoredCount: num(ignored.count)
      })
    }
  }

  // Look-around ended runs.
  const lookAroundEnded = new Map<string, number>()
  const laRoot = record(snapshot.lookAround)
  for (const botVal of Object.values(record(laRoot.bots))) {
    for (const runVal of array(record(botVal).runs)) {
      const run = record(runVal)
      const sid = text(run.sessionId)
      const endedAt = optNum(run.endedAt)
      if (sid && endedAt && endedAt > 0) {
      lookAroundEnded.set(sessionKey(sid), Math.max(lookAroundEnded.get(sessionKey(sid)) ?? 0, endedAt))
      }
    }
  }

  const codexRecords = normalizeCodexSessionRecords(snapshot.sessionDomainRecords ?? [])
  const items: MemoryCandidateItem[] = []

  // 1. Terminals (T0 / PROTECTED)
  const terminalList = rows(snapshot.terminals, 'terminals', 'items')
  const livingTabs = new Set<string>()
  const livingTerminalHandles = new Set<string>()
  for (const value of terminalList) {
    const t = record(value)
    const verdict = text(t.verdict).toLowerCase()
    if (verdict !== 'exited') {
      if (text(t.tabId)) livingTabs.add(text(t.tabId))
      const h = text(t.handle || t.id)
      if (h) livingTerminalHandles.add(normKey(h))
    }
  }
  for (const value of terminalList) {
    const t = record(value)
    const handle = text(t.handle || t.id)
    if (!handle) continue
    const handleKey = normKey(handle)
    const worktreeId = text(t.worktreeId || t.workspaceId) || null
    const rawWorktreePath = text(t.worktreePath || t.path || t.cwd) || null
    const diagWt = getWorktreeMap(diagWorktrees, worktreeId, rawWorktreePath)
    const worktreePath = rawWorktreePath || text(diagWt?.path || diagWt?.worktreePath) || null
    const tabId = text(t.tabId)
    const leafId = text(t.leafId)
    const paneKey = tabId && leafId ? normKey(`${tabId}:${leafId}`) : ''
    const termSessionId = text(t.sessionId)
    const diagInfo =
      (paneKey ? diagSessionByPane.get(paneKey) : undefined) ??
      diagSessionByHandle.get(handleKey) ??
      (termSessionId ? diagSessionById.get(termSessionId.toLowerCase()) : undefined) ??
      diagSessionById.get(handle.toLowerCase())
    const pid = optNum(t.pid) ?? diagInfo?.pid ?? null
    const cpuPct = Math.max(num(t.cpuPct), diagInfo?.cpu ?? 0)
    const subtreeMem = subtreeMemoryBytes(processRows, processByPid, pid)
    const memoryBytes = Math.max(
      num(t.memoryBytes),
      diagInfo?.memory ?? 0,
      diagInfo?.privateMemory ?? 0,
      subtreeMem
    )
    const verdict = text(t.verdict).toLowerCase()
    const termState = text(t.state).toLowerCase()
    const shields: MemoryShieldBadge[] = []
    if (
      ['working', 'blocked', 'waiting'].includes(termState) ||
      liveWorkerTerminals.has(handleKey) ||
      hasAnyWorktreeKey(itemProtectedWorktrees, worktreeId, worktreePath)
    ) {
      shields.push(
        shield(
          'active_work',
          liveWorkerTerminals.has(handleKey)
            ? '关联 Worker 正在运行'
            : ['working', 'blocked', 'waiting'].includes(termState)
              ? `终端状态 ${termState}`
              : '所属工作区存在开放 Bot Item'
        )
      )
    }
    if (hasAnyWorktreeKey(scheduledWorkspaces, worktreeId, worktreePath)) {
      shields.push(shield('scheduled_wakeup', '所属工作区存在启用中的定时任务'))
    }
    if (
      cpuPct > 0.5 ||
      hasAnyWorktreeKey(portWorktrees, worktreeId, worktreePath) ||
      portTerminalHandles.has(handleKey) ||
      (pid !== null && listeningProtectedPids.has(pid))
    ) {
      shields.push(shield('active_port_or_cpu', '存在活跃端口或高 CPU 占用'))
    }
    if (hasAnyWorktreeKey(activeFocusKeys, worktreeId, worktreePath)) {
      shields.push(shield('core_focus_or_pinned', '当前焦点工作树'))
    }
    if (pid !== null && selfChain.has(pid)) {
      shields.push(shield('core_focus_or_pinned', '当前进程自保护链'))
    }
    const closeWholeTab = Boolean(tabId) && !livingTabs.has(tabId)
    const itemId = `terminal:${handle}`
    const isExited = verdict === 'exited'
    const canOpenWindow = !isExited || Boolean(worktreeId || worktreePath)
    const candidate = makeItem({
      id: itemId,
      kind: 'terminal',
      tier: isExited ? 'T0' : 'PROTECTED',
      title: text(t.title) || handle,
      subtitle: worktreePath || worktreeId || '本地终端',
      worktreeId,
      worktreePath,
      memoryBytes,
      cpuPct,
      shields,
      canReclaim: isExited,
      canOpenWindow,
      openLabel: canOpenWindow ? (isExited ? '跳转工作区' : '跳转终端') : '',
      actionLabel: isExited ? (closeWholeTab ? '关闭死终端页签' : '关闭死终端') : '运行中',
      reason: isExited ? (closeWholeTab ? '终端已退出，无同页签存活窗格' : '终端已退出，仅关闭当前窗格') : '终端仍处于存活态',
      updatedAt: parseEpochMs(t.updatedAt ?? t.lastOutputAt)
    }, pinnedIds)
    items.push(candidate)
    execMeta.set(itemId, { handle, verdict: isExited ? 'exited' : (verdict || 'living'), closeWholeTab })
  }

  // 2. Browser Tabs (all open tabs: old chat-scratch/*.html -> T0, latest/active/annotated/normal -> PROTECTED)
  type BrowserTabEntry = {
    pageId: string
    title: string
    url: string
    isScratchHtml: boolean
    worktreeId: string | null
    worktreePath: string | null
    groupKey: string
    generation: number
    index: number
    active: boolean
    memoryBytes: number
    cpuPct: number
    updatedAt: number | null
  }
  const allTabs: BrowserTabEntry[] = []
  for (const value of rows(snapshot.tabs, 'tabs', 'items')) {
    const tab = record(value)
    const pageId = text(tab.browserPageId || tab.pageId || tab.id)
    if (!pageId) continue
    const url = text(tab.url)
    const cleanUrl = normalizePathSlashes(url.split(/[?#]/)[0])
    const isScratchHtml = cleanUrl.startsWith('file://') && cleanUrl.includes('/chat-scratch/') && cleanUrl.endsWith('.html')
    const worktreeId = text(tab.worktreeId || tab.workspaceId) || null
    const rawWtPath = text(tab.worktreePath || tab.path) || null
    const diagWt = getWorktreeMap(diagWorktrees, worktreeId, rawWtPath)
    const worktreePath = rawWtPath || text(diagWt?.path || diagWt?.worktreePath) || null
    allTabs.push({
      pageId,
      title: text(tab.title) || (isScratchHtml ? 'Chat scratch' : (url || pageId)),
      url,
      isScratchHtml,
      worktreeId,
      worktreePath,
      groupKey: normKey(worktreeId || worktreePath) || '__default__',
      generation: num(tab.generation),
      index: num(tab.index),
      active: bool(tab.active),
      memoryBytes: Math.max(0, num(tab.memoryBytes)),
      cpuPct: Math.max(0, num(tab.cpuPct)),
      updatedAt: parseEpochMs(tab.updatedAt)
    })
  }
  const scratchTabs = allTabs.filter(t => t.isScratchHtml)
  const latestPageByGroup = new Map<string, string>()
  for (const groupKey of new Set(scratchTabs.map(t => t.groupKey))) {
    const groupTabs = scratchTabs.filter(t => t.groupKey === groupKey)
    groupTabs.sort((a, b) => (b.generation - a.generation) || (b.index - a.index))
    if (groupTabs[0]) latestPageByGroup.set(groupKey, groupTabs[0].pageId)
  }
  for (const tab of allTabs) {
    const shields: MemoryShieldBadge[] = []
    if (tab.active) shields.push(shield('core_focus_or_pinned', '网页页签处于活动态'))
    if (hasAnyWorktreeKey(activeFocusKeys, tab.worktreeId, tab.worktreePath)) {
      shields.push(shield('core_focus_or_pinned', '所属工作区为当前焦点'))
    }
    const rawAnno = snapshot.annotations?.[tab.pageId]
    if (Array.isArray(rawAnno) && rawAnno.length > 0) {
      shields.push(shield('unsaved_assets', '浏览器页含未发送批注'))
    } else if (rawAnno && !Array.isArray(rawAnno) && bool(record(rawAnno).__error)) {
      shields.push(shield('unsaved_assets', '未能确认浏览器页批注状态，安全保留'))
    }
    const itemId = `tab:${tab.pageId}`
    if (tab.isScratchHtml) {
      const isLatest = latestPageByGroup.get(tab.groupKey) === tab.pageId
      const reason = tab.active
        ? '网页页签处于活动态'
        : isLatest
          ? '当前工作区最新预览页'
          : '旧 chat-scratch 预览页'
      items.push(makeItem({
        id: itemId,
        kind: 'browser_tab',
        tier: isLatest ? 'PROTECTED' : 'T0',
        title: tab.title,
        subtitle: tab.url,
        worktreeId: tab.worktreeId,
        worktreePath: tab.worktreePath,
        memoryBytes: tab.memoryBytes,
        cpuPct: tab.cpuPct,
        shields,
        canReclaim: !isLatest,
        canOpenWindow: true,
        openLabel: '跳转页签',
        actionLabel: isLatest ? '最新预览保留' : '关闭旧预览',
        reason,
        updatedAt: tab.updatedAt
      }, pinnedIds))
    } else {
      items.push(makeItem({
        id: itemId,
        kind: 'browser_tab',
        tier: 'PROTECTED',
        title: tab.title,
        subtitle: tab.url || tab.worktreePath || tab.worktreeId || 'Orca 浏览器页签',
        worktreeId: tab.worktreeId,
        worktreePath: tab.worktreePath,
        memoryBytes: tab.memoryBytes,
        cpuPct: tab.cpuPct,
        shields,
        canReclaim: false,
        canOpenWindow: true,
        openLabel: '跳转页签',
        actionLabel: '受保护',
        reason: tab.active ? '网页页签处于活动态' : '普通打开网页页签',
        updatedAt: tab.updatedAt
      }, pinnedIds))
    }
    execMeta.set(itemId, { browserPageId: tab.pageId })
  }

  // 3. Workers (T0 / PROTECTED)
  for (const value of workerList) {
    const w = record(value)
    if (!isLocalWorker(w)) continue
    const dispatchId = text(w.dispatchId || w.id)
    if (!dispatchId) continue
    const liveness = text(w.liveness).toLowerCase()
    const isActive = isActiveWorker(w)
    const terminalState = text(w.terminalState).toLowerCase()
    if (!isActive && terminalState !== 'reclaimable') continue
    const shields: MemoryShieldBadge[] = []
    if (isActive) shields.push(shield('active_work', 'Worker 仍在运行'))
    if (itemProtectedDispatches.has(dispatchId.toLowerCase())) {
      shields.push(shield('active_work', '关联开放 Bot Item'))
    }
    const worktreeId = text(w.worktreeId || w.workspace || w.workspaceId) || null
    const rawWtPath = text(w.worktreePath || w.path) || null
    const diagWt = getWorktreeMap(diagWorktrees, worktreeId, rawWtPath)
    const worktreePath = rawWtPath || text(diagWt?.path || diagWt?.worktreePath) || null
    if (hasAnyWorktreeKey(activeFocusKeys, worktreeId, worktreePath)) {
      shields.push(shield('core_focus_or_pinned', '所属工作区为当前焦点'))
    }
    const termHandle = text(w.terminal || w.terminalHandle)
    const workerAgent = normalizeAgentKind(text(w.agent).split('/')[0])
    const realSessionId = workerSessionId(w, chatSafety.agentRows)
    const diagChat = realSessionId ? diagChatsBySession.get(sessionKey(realSessionId)) : undefined
    const diagTerm =
      (termHandle ? diagSessionByHandle.get(normKey(termHandle)) : undefined) ??
      (realSessionId ? diagSessionById.get(realSessionId.toLowerCase()) : undefined)
    const workerPid = optNum(w.pid) ?? diagTerm?.pid ?? null
    const workerAttr = realSessionId
      ? attributeAgentProcessTree(processRows, realSessionId, workerAgent, optNum(w.processStartTimeMs) ?? undefined, codexRecords)
      : null
    const workerTreeMem = Math.max(
      subtreeMemoryBytes(processRows, processByPid, workerPid),
      subtreeMemoryBytes(processRows, processByPid, workerAttr?.rootPid ?? null)
    )
    const memoryBytes = Math.max(
      num(w.memoryBytes),
      diagChat?.memory ?? 0,
      diagTerm?.memory ?? 0,
      diagTerm?.privateMemory ?? 0,
      workerTreeMem
    )
    const cpuPct = Math.max(num(w.cpuPct), diagChat?.cpu ?? 0, diagTerm?.cpu ?? 0)
    const isReclaimable = terminalState === 'reclaimable' && !isActive
    const hasLiveTerminal = Boolean(termHandle) && (livingTerminalHandles.has(normKey(termHandle)) || isActive)
    const canOpenWindow = Boolean(worktreeId || worktreePath || hasLiveTerminal)
    const itemId = `worker:${dispatchId}`
    items.push(makeItem({
      id: itemId,
      kind: 'worker',
      tier: isReclaimable ? 'T0' : 'PROTECTED',
      title: text(w.title) || dispatchId,
      subtitle: `${text(w.agent) || 'worker'} · ${terminalState || liveness}`,
      worktreeId,
      worktreePath,
      agent: workerAgent,
      memoryBytes,
      cpuPct,
      shields,
      canReclaim: isReclaimable,
      canOpenWindow,
      openLabel: canOpenWindow ? (hasLiveTerminal ? '跳转终端' : '跳转工作区') : '',
      actionLabel: isReclaimable ? '释放 Worker' : '运行中',
      reason: isReclaimable ? '已结算 Worker 待释放终端资源' : 'Worker 仍在线',
      updatedAt: parseEpochMs(w.updatedAt)
    }, pinnedIds))
    execMeta.set(itemId, {
      dispatchId,
      terminalHandle: termHandle || undefined,
      sessionId: realSessionId || undefined,
      verdict: hasLiveTerminal ? 'living' : 'exited'
    })
  }

  // 4. Merged Agent Chats & Look-Around Runs (T0 look_around / T1 chat / PROTECTED)
  type MergedChat = {
    sessionId: string
    title: string
    agent: AgentKind | null
    worktreeId: string | null
    worktreePath: string | null
    repoName: string
    memoryBytes: number
    cpuPct: number
    updatedAt: number | null
    processStartTimeMs?: number
  }
  const mergedChats = new Map<string, MergedChat>()
  for (const [sidLower, info] of diagChatsBySession) {
    mergedChats.set(sidLower, {
      sessionId: sidLower,
      title: info.name || sidLower,
      agent: info.agent,
      worktreeId: info.worktreeId,
      worktreePath: info.worktreePath,
      repoName: info.repoName,
      memoryBytes: info.memory,
      cpuPct: info.cpu,
      updatedAt: null
    })
  }
  for (const value of chatSafety.agentRows) {
    const a = record(value)
    const sessionId = agentSessionId(a)
    if (!sessionId) continue
    const key = sessionKey(sessionId)
    const diagInfo = mergedChats.get(key)
    const startMs = optNum(a.processStartTimeMs) ?? undefined
    const [worktreeId, worktreePath] = chatWorkspaces(a)
    mergedChats.set(key, {
      sessionId,
      title: text(a.title) || diagInfo?.title || sessionId,
      agent: normalizeAgentKind(a.agent) ?? diagInfo?.agent ?? null,
      worktreeId: worktreeId || diagInfo?.worktreeId || null,
      worktreePath: worktreePath || diagInfo?.worktreePath || null,
      repoName: diagInfo?.repoName || '',
      memoryBytes: Math.max(num(a.memoryBytes), diagInfo?.memoryBytes ?? 0),
      cpuPct: Math.max(num(a.cpuPct), diagInfo?.cpuPct ?? 0),
      updatedAt: parseEpochMs(a.updatedAt) ?? diagInfo?.updatedAt ?? null,
      processStartTimeMs: startMs
    })
  }

  for (const chat of mergedChats.values()) {
    const sidLower = chat.sessionId.toLowerCase()
    const isLookAround = lookAroundEnded.has(sessionKey(chat.sessionId))
    const diagWt = getWorktreeMap(diagWorktrees, chat.worktreeId, chat.worktreePath)
    const chatWorktreePath = chat.worktreePath || text(diagWt?.path || diagWt?.worktreePath) || null
    const shields: MemoryShieldBadge[] = []

    const safety = chatSafety.forSession(chat.sessionId, [chat.worktreeId, chatWorktreePath], isLookAround)
    if (safety.activeReason) shields.push(shield('active_work', safety.activeReason))
    if (itemProtectedSessions.has(sidLower) || hasAnyWorktreeKey(itemProtectedWorktrees, chat.worktreeId, chatWorktreePath)) {
      shields.push(shield('active_work', '关联开放 Bot Item'))
    }
    if (scheduledSessions.has(sidLower) || hasAnyWorktreeKey(scheduledWorkspaces, chat.worktreeId, chatWorktreePath)) {
      shields.push(shield('scheduled_wakeup', '绑定启用中的定时任务'))
    }
    if (chat.cpuPct > 0.5 || hasAnyWorktreeKey(portWorktrees, chat.worktreeId, chatWorktreePath) || portSessionIds.has(sidLower)) {
      shields.push(shield('active_port_or_cpu', chat.cpuPct > 0.5 ? `CPU 活跃 (${chat.cpuPct.toFixed(1)}%)` : '所属工作区存在监听端口'))
    }
    if (hasAnyWorktreeKey(holdoutWorktreeKeys, chat.worktreeId, chatWorktreePath)) {
      shields.push(shield('unsaved_assets', '所属工作树存在未提交改动'))
    }
    const isBotHome = botHomeSessionIds.has(sidLower) ||
      (chat.title === 'Home' && ((chat.worktreeId?.startsWith('folder:') ?? false) || chat.repoName === 'Bots'))
    if (isBotHome) {
      shields.push(shield('core_focus_or_pinned', 'Bot 主 Home 会话'))
    }
    if (hasAnyWorktreeKey(activeFocusKeys, chat.worktreeId, chatWorktreePath)) {
      shields.push(shield('core_focus_or_pinned', '当前焦点工作树'))
    }

    const attribution = attributeAgentProcessTree(processRows, chat.sessionId, chat.agent, chat.processStartTimeMs, codexRecords)
    let canHibernatePid = attribution.canHibernatePid
    let attributionAmbiguous = attribution.attributionAmbiguous
    let rootCreationTimeMs = 0
    let rootName = ''
    let treeMemoryBytes = chat.memoryBytes

    if (attribution.rootPid !== null) {
      const treePids = new Set([attribution.rootPid, ...attribution.descendantPids])
      const treeRows = processRows.filter(row => treePids.has(row.processId))
      const rootRow = treeRows.find(row => row.processId === attribution.rootPid)
      rootCreationTimeMs = rootRow?.creationTimeMs ?? 0
      rootName = rootRow?.name.toLowerCase() ?? ''
      const matchedSubtreeBytes = treeRows.reduce((sum, row) => sum + num(row.memoryBytes), 0)
      treeMemoryBytes = Math.max(treeMemoryBytes, matchedSubtreeBytes)
      if (treeRows.some(row => num(row.cpuPct) > 0.5)) {
        shields.push(shield('active_port_or_cpu', '子进程 CPU 活跃'))
      }
      const safety = safeProcessTreePids(processRows, attribution.rootPid, processId, listeningProtectedPids)
      if (!safety.ok) {
        canHibernatePid = false
        if (safety.detail.includes('当前进程或祖先链')) {
          shields.push(shield('core_focus_or_pinned', safety.detail))
        } else if (safety.detail.includes('监听端口')) {
          shields.push(shield('active_port_or_cpu', safety.detail))
        } else {
          attributionAmbiguous = true
        }
      }
    } else if (treeMemoryBytes <= 0 && !canHibernatePid) {
      // Dormant historical chat with exited 0 MB process is not an ambiguous live process; clear ambiguity so it is filtered out.
      if (!hasLiveUnattributableAgentProcess(processByPid, agentRoots, chat.sessionId, chat.agent, codexRecords)) {
        attributionAmbiguous = false
      }
    }

    const itemId = isLookAround ? `look_around:${chat.sessionId}` : `agent:${chat.sessionId}`
    const kind: MemoryEntityKind = isLookAround ? 'look_around' : 'chat'
    const isPinned = pinnedIds.has(itemId)
    const onlyUnknownStateShield = safety.state === 'unknown' && safety.activeReason === '会话处于 unknown 状态' && shields.length === 1
    if (treeMemoryBytes <= 0 && !canHibernatePid && !attributionAmbiguous &&
        (shields.length === 0 || onlyUnknownStateShield) && !isPinned) {
      continue
    }

    const isFinished = isLookAround || (snapshot.agentsHealthy !== false && safety.state === 'done')
    const tier: MemoryTier = isFinished ? (isLookAround ? 'T0' : 'T1') : 'PROTECTED'
    const canReclaim = isFinished && canHibernatePid && !attributionAmbiguous
    const canOpenWindow = Boolean(chat.worktreeId || chatWorktreePath || chat.sessionId)

    items.push(makeItem({
      id: itemId,
      kind,
      tier,
      title: chat.title,
      subtitle: `${chat.agent ?? 'agent'} · ${isLookAround ? '已完结巡检' : safety.state}`,
      worktreeId: chat.worktreeId,
      worktreePath: chatWorktreePath,
      agent: chat.agent,
      memoryBytes: treeMemoryBytes,
      cpuPct: chat.cpuPct,
      shields,
      canReclaim,
      canHibernatePid,
      attributionAmbiguous,
      canOpenWindow,
      openLabel: canOpenWindow ? '跳转会话' : '',
      actionLabel: isLookAround ? '清理巡检残影' : (canReclaim ? '安全休眠' : (attributionAmbiguous ? '归因不明' : '受保护')),
      reason: attributionAmbiguous && !shields.length
        ? attribution.detail
        : isLookAround
          ? '已完结单次只读巡检进程'
          : safety.activeReason || (safety.state === 'done'
            ? '已完结支线会话，休眠仅回收进程并保留全部记录'
            : `会话状态 ${safety.state}`),
      updatedAt: chat.updatedAt ?? lookAroundEnded.get(sessionKey(chat.sessionId)) ?? null
    }, pinnedIds))
    execMeta.set(itemId, {
      sessionId: chat.sessionId,
      rootPid: attribution.rootPid,
      rootName,
      rootCreationTimeMs,
      lastActivityAt: safety.lastActivityAt
    })
  }

  // 5. T2 Worktree Holdouts (read-only + jump / diff only)
  for (const info of holdoutWorktrees.values()) {
    const canOpenWindow = Boolean(info.worktreeId || info.worktreePath)
    items.push(makeItem({
      id: `holdout:${info.worktreeId}`,
      kind: 'worktree_holdout',
      tier: 'T2',
      title: info.title,
      subtitle: info.worktreePath || info.subtitle,
      worktreeId: info.worktreeId,
      worktreePath: info.worktreePath,
      memoryBytes: 0,
      cpuPct: 0,
      shields: [shield('unsaved_assets', info.ignoredCount > 0 ? `存在未提交改动与 ${info.ignoredCount} 个忽略文件` : '工作树存在未提交改动')],
      canReclaim: false,
      canHibernatePid: false,
      canOpenWindow,
      openLabel: canOpenWindow ? '跳转工作区' : '',
      actionLabel: '查看工作树/差异',
      reason: '仅支持只读体检与跳转工作区或打开未提交 Diff，严禁删除工作树',
      updatedAt: null
    }, pinnedIds))
  }

  items.sort((a, b) =>
    (b.memoryBytes - a.memoryBytes) ||
    (b.cpuPct - a.cpuPct) ||
    ((b.canReclaim ? 1 : 0) - (a.canReclaim ? 1 : 0))
  )

  return { items, execMeta, listeningProtectedPids }
}

function resolveAbortSignal(optionsOrSignal?: AbortSignal | { signal?: AbortSignal }): AbortSignal | undefined {
  if (!optionsOrSignal) return undefined
  if (typeof (optionsOrSignal as AbortSignal).aborted === 'boolean') return optionsOrSignal as AbortSignal
  return (optionsOrSignal as { signal?: AbortSignal }).signal
}

export function createMemoryManager(deps: MemoryManagerDeps = {}): MemoryManager {
  const now = deps.now ?? Date.now
  const settings = deps.settings ?? (() => DEFAULT_GLOBAL_SETTINGS)
  const collector = createCollector(deps)
  const execution: MemoryExecutionAdapter = {
    execute: deps.execution?.execute ?? deps.collector?.execute,
    openHoldout: deps.execution?.openHoldout ?? deps.collector?.openHoldout,
    openItem: deps.execution?.openItem ?? deps.collector?.openItem,
    switchTab: deps.switchTab ?? deps.execution?.switchTab ?? deps.collector?.switchTab,
    switchTerminal: deps.switchTerminal ?? deps.execution?.switchTerminal ?? deps.collector?.switchTerminal,
    activateWorktree: deps.activateWorktree ?? deps.execution?.activateWorktree ?? deps.collector?.activateWorktree,
    terminateProcessTree: deps.execution?.terminateProcessTree ?? deps.collector?.terminateProcessTree,
    killPid: deps.execution?.killPid ?? deps.collector?.killPid
  }
  const hasRealOrMockRunJson = !deps.collector || Boolean(deps.collector.runJson)
  const hostMemoryReader = deps.hostMemory ?? deps.collector?.hostMemory
  const processId = deps.processId ?? currentProcessPid

  let storage = normalizeMemoryGovernanceStorage(deps.storage)
  let state: MemoryGovernanceState = {
    summary: defaultSummary(settings(), hostMemoryReader),
    items: [],
    history: storage.history,
    pinnedIds: storage.pinnedIds,
    revision: 0
  }
  let scanPromise: Promise<MemoryGovernanceState> | undefined
  let lastHeavyScanAt = 0
  let heavySnapshot: MemoryCollectorSnapshot | undefined
  let execMeta = new Map<string, ItemExecMeta>()
  let listeningProtectedPids = new Set<number>()
  let autoT1Running = false
  let autoT1NextAt = -Infinity
  const reclaimingIds = new Set<string>()
  let disposed = false

  const updateSummary = (items: MemoryCandidateItem[], previous: MemorySummary, scanning: boolean, touchScanAt = true): MemorySummary => {
    const currentSettings = settings()
    const { hostTotalBytes, hostUsedBytes, hostUsagePct } = readHostMemorySample(hostMemoryReader)
    const diag = resultPayload(heavySnapshot?.diagnostics)
    const diagHost = record(diag.host)
    const effectiveTotal = hostTotalBytes || num(diagHost.totalMemory)
    const effectiveUsed = hostTotalBytes ? hostUsedBytes : num(diagHost.usedMemory)
    const effectivePct = hostTotalBytes
      ? hostUsagePct
      : num(diagHost.memoryUsagePercent, effectiveTotal > 0 ? (effectiveUsed / effectiveTotal) * 100 : 0)

    const t0 = items.filter(item => item.tier === 'T0' && item.canReclaim)
    const t1 = items.filter(item => item.tier === 'T1' && item.canReclaim)
    const t2 = items.filter(item => item.tier === 'T2')
    const reclaimable = items.filter(item => item.canReclaim)
    const appObj = record(diag.app)
    const agentObj = record(diag.agentProcesses)
    const orcaAppMainBytes = readMemValue(appObj.main)
    const orcaAppRendererBytes = readMemValue(appObj.renderer)
    const orcaAppOtherBytes = readMemValue(appObj.other)
    const orcaAppBytes = num(appObj.memory ?? appObj.memoryBytes, orcaAppMainBytes + orcaAppRendererBytes + orcaAppOtherBytes)
    const orcaAgentBytes = num(agentObj.memory ?? agentObj.memoryBytes)
    const orcaTerminalBytes = items
      .filter(item => item.kind === 'terminal' && item.memoryBytes > 0)
      .reduce((sum, item) => sum + item.memoryBytes, 0)

    return {
      hostTotalBytes: effectiveTotal,
      hostUsedBytes: effectiveUsed,
      hostUsagePct: effectivePct,
      orcaTotalBytes: num(diag.totalMemory ?? diag.totalBytes),
      orcaAppBytes,
      orcaAppMainBytes,
      orcaAppRendererBytes,
      orcaAppOtherBytes,
      orcaTerminalBytes,
      orcaAgentBytes,
      reclaimableBytes: reclaimable.reduce((sum, item) => sum + item.memoryBytes, 0),
      t0Count: t0.length,
      t0Bytes: t0.reduce((sum, item) => sum + item.memoryBytes, 0),
      t1Count: t1.length,
      t1Bytes: t1.reduce((sum, item) => sum + item.memoryBytes, 0),
      t2Count: t2.length,
      shieldedCount: items.filter(item => item.shields.length > 0).length,
      totalFreedBytes: storage.totalFreedBytes,
      lastScanAt: scanning ? previous.lastScanAt : (touchScanAt ? now() : previous.lastScanAt),
      scanning,
      autoT1ThresholdPct: currentSettings.memoryAutoT1ThresholdPct,
      pressureActive: effectivePct >= currentSettings.memoryAutoT1ThresholdPct
    }
  }

  function applyItems(items: MemoryCandidateItem[], scanning = false, touchScanAt = true): MemoryGovernanceState {
    state = {
      ...state,
      items,
      summary: updateSummary(items, state.summary, scanning, touchScanAt),
      history: storage.history,
      pinnedIds: storage.pinnedIds,
      revision: state.revision + 1
    }
    return state
  }

  async function refresh(options: { force?: boolean; signal?: AbortSignal } = {}): Promise<MemoryGovernanceState> {
    if (disposed) return state
    if (scanPromise) return scanPromise
    const force = options.force === true
    const heavy = force || now() - lastHeavyScanAt >= HEAVY_CACHE_TTL_MS || !heavySnapshot
    scanPromise = (async () => {
      applyItems(state.items, true, false)
      let snapshot = heavySnapshot
      try {
        if (heavy || !snapshot) {
          snapshot = await collector.collect?.(options.signal) ?? {}
        } else if (collector.processSnapshot) {
          snapshot = { ...snapshot, processes: await collector.processSnapshot(options.signal) }
        }
        if (snapshot) {
          heavySnapshot = snapshot
          if (heavy) lastHeavyScanAt = now()
          const built = buildItems(withLiveAudit(snapshot), storage, processId, deps.hostContext?.())
          execMeta = built.execMeta
          listeningProtectedPids = built.listeningProtectedPids
          return applyItems(built.items, false, true)
        }
      } catch (error) {
        state = {
          ...state,
          summary: { ...state.summary, scanning: false, lastScanAt: now() },
          revision: state.revision + 1
        }
        throw error
      }
      return applyItems(state.items, false, true)
    })().finally(() => {
      scanPromise = undefined
    })
    return scanPromise
  }

  function quickCheck() {
    const { hostTotalBytes, hostUsedBytes, hostUsagePct } = readHostMemorySample(hostMemoryReader)
    return {
      hostTotalBytes,
      hostUsedBytes,
      hostUsagePct,
      pressureActive: hostUsagePct >= settings().memoryAutoT1ThresholdPct
    }
  }

  function withLiveAudit(snapshot: MemoryCollectorSnapshot): MemoryCollectorSnapshot {
    return deps.auditActivity
      ? { ...snapshot, auditActivity: [...(snapshot.auditActivity ?? []), ...deps.auditActivity()] }
      : snapshot
  }

  async function canStillHibernate(item: MemoryCandidateItem, meta: ItemExecMeta, trigger: TriggerKind, signal?: AbortSignal): Promise<boolean> {
    if (!meta.sessionId || !collector.collectSessionSafety || signal?.aborted) return false
    const controller = new AbortController()
    const combinedSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
    let abort: (() => void) | undefined
    const timer = setTimeout(() => controller.abort(), SESSION_RECHECK_TIMEOUT_MS)
    try {
      const abortSentinel = Symbol('session-recheck-aborted')
      const aborted = new Promise<typeof abortSentinel>(resolve => {
        abort = () => resolve(abortSentinel)
        combinedSignal.addEventListener('abort', abort, { once: true })
      })
      const safetyRequest = collector.collectSessionSafety(meta.sessionId, combinedSignal).then(
        snapshot => ({ ok: true as const, snapshot }),
        () => ({ ok: false as const })
      )
      if (combinedSignal.aborted) return false
      const result = await Promise.race([safetyRequest, aborted])
      if (result === abortSentinel || !result.ok || combinedSignal.aborted || result.snapshot.workersHealthy === false) return false
      const snapshot = result.snapshot
      const safety = collectChatSafety(withLiveAudit(snapshot)).forSession(meta.sessionId, [item.worktreeId, item.worktreePath])
      return !safety.activeReason && (trigger !== 'auto_t1_pressure' ||
        hasAutoT1Silence(Math.max(meta.lastActivityAt ?? 0, safety.lastActivityAt), now()))
    } catch {
      return false
    } finally {
      clearTimeout(timer)
      if (abort) combinedSignal.removeEventListener('abort', abort)
    }
  }

  async function executeItemAction(item: MemoryCandidateItem, trigger: TriggerKind, signal?: AbortSignal): Promise<{ ok: boolean; freedBytes?: number; detail: string }> {
    const meta = execMeta.get(item.id) ?? {}
    if (execution.execute) {
      if (item.kind === 'chat' && !await canStillHibernate(item, meta, trigger, signal)) {
        return { ok: false, detail: SESSION_RECHECK_REFUSAL }
      }
      return execution.execute(item, signal)
    }
    if (item.kind === 'terminal') {
      const handle = meta.handle || item.id.replace(/^terminal:/, '')
      const args = ['terminal', 'close', '--terminal', handle, ...(meta.closeWholeTab ? ['--tab'] : []), '--environment', 'local', '--json']
      try {
        const res = await collector.runJson?.(args, 10_000, signal)
        const ok = res?.ok !== false
        return { ok, freedBytes: ok ? item.memoryBytes : 0, detail: ok ? (meta.closeWholeTab ? '已关闭死终端及空页签' : '已关闭死终端窗格') : '终端关闭被拒绝' }
      } catch (error) {
        return { ok: false, freedBytes: 0, detail: error instanceof Error ? error.message : String(error) }
      }
    }
    if (item.kind === 'browser_tab') {
      const pageId = meta.browserPageId || item.id.replace(/^tab:/, '')
      try {
        const res = await collector.runJson?.(['tab', 'close', '--page', pageId, '--environment', 'local', '--json'], 10_000, signal)
        const ok = res?.ok !== false
        return { ok, freedBytes: ok ? item.memoryBytes : 0, detail: ok ? '已关闭旧 chat-scratch 预览页签' : '浏览器页签关闭被拒绝' }
      } catch (error) {
        return { ok: false, freedBytes: 0, detail: error instanceof Error ? error.message : String(error) }
      }
    }
    if (item.kind === 'worker') {
      const dispatchId = meta.dispatchId || item.id.replace(/^worker:/, '')
      try {
        const res = await collector.runJson?.(['orchestration', 'worker-release', '--dispatch', dispatchId, '--environment', 'local', '--json'], 10_000, signal)
        const ok = res?.ok !== false
        return { ok, freedBytes: ok ? item.memoryBytes : 0, detail: ok ? '已释放 settled Worker 终端' : 'Worker 释放失败' }
      } catch (error) {
        return { ok: false, freedBytes: 0, detail: error instanceof Error ? error.message : String(error) }
      }
    }
    if (item.kind === 'chat' || item.kind === 'look_around') {
      const rootPid = meta.rootPid ?? null
      if (!item.canHibernatePid || item.attributionAmbiguous || rootPid === null || rootPid <= 4) {
        return { ok: false, freedBytes: 0, detail: '进程归因未通过安全门禁，拒绝休眠' }
      }
      const latestProcesses = collector.processSnapshot
        ? await collector.processSnapshot(signal).catch(() => heavySnapshot?.processes ?? [])
        : (heavySnapshot?.processes ?? [])
      const effectiveProcesses = latestProcesses.length > 0 ? latestProcesses : (heavySnapshot?.processes ?? [])
      const rootNow = effectiveProcesses.find(row => row.processId === rootPid)
      if (!rootNow) {
        return { ok: true, freedBytes: item.memoryBytes, detail: '目标进程已自行退出' }
      }
      if (meta.rootName && rootNow.name.toLowerCase() !== meta.rootName) {
        return { ok: false, freedBytes: 0, detail: `进程 PID ${rootPid} 已被 ${rootNow.name} 复用，已保护` }
      }
      if (meta.rootCreationTimeMs && Math.abs(rootNow.creationTimeMs - meta.rootCreationTimeMs) > CODEX_START_TIME_TOLERANCE_MS) {
        return { ok: false, freedBytes: 0, detail: `进程 PID ${rootPid} 启动时间发生变化，已保护` }
      }
      const safety = safeProcessTreePids(effectiveProcesses, rootPid, processId, listeningProtectedPids)
      if (!safety.ok) {
        return { ok: false, freedBytes: 0, detail: safety.detail }
      }
      if (item.kind === 'chat' && !await canStillHibernate(item, meta, trigger, signal)) {
        return { ok: false, detail: SESSION_RECHECK_REFUSAL }
      }
      if (execution.terminateProcessTree) {
        return execution.terminateProcessTree(safety.pids, signal)
      }
      const byPid = new Map(effectiveProcesses.map(row => [row.processId, row]))
      for (const pid of safety.pids) {
        const name = byPid.get(pid)?.name.toLowerCase()
        if (!name || HARD_PROCESS_BLACKLIST.has(name)) {
          return { ok: false, freedBytes: 0, detail: `进程树成员 ${pid} 命中黑名单，中止` }
        }
        const killRes = execution.killPid
          ? await execution.killPid(pid, signal)
          : await defaultKillPid(pid, name, signal)
        if (!killRes.ok) {
          return { ok: false, freedBytes: 0, detail: killRes.detail || `进程 ${pid} 终止失败` }
        }
      }
      return { ok: true, freedBytes: item.memoryBytes, detail: `已自底向上安全休眠进程树 (${safety.pids.join(',')})` }
    }
    return { ok: false, freedBytes: 0, detail: '不支持的资源回收类型' }
  }

  function isInT1Cooldown(item: MemoryCandidateItem): boolean {
    if (item.tier !== 'T1') return false
    const t = now()
    const sid = execMeta.get(item.id)?.sessionId || item.id.replace(/^agent:/, '')
    return (storage.t1CooldownBySession[item.id] ?? 0) > t || (storage.t1CooldownBySession[sid] ?? 0) > t
  }

  async function reclaimWithTrigger(
    id: string,
    trigger: TriggerKind,
    signal?: AbortSignal
  ): Promise<MemoryReclaimResult> {
    const item = state.items.find(candidate => candidate.id === id)
    if (!item || item.shields.length > 0 || !item.canReclaim || (item.tier !== 'T0' && item.tier !== 'T1')) {
      return { ok: false, reclaimedCount: 0, freedBytes: 0, skippedCount: 1, entries: [], state }
    }
    if (isInT1Cooldown(item) || reclaimingIds.has(id)) {
      return { ok: false, reclaimedCount: 0, freedBytes: 0, skippedCount: 1, entries: [], state }
    }
    reclaimingIds.add(id)
    const result = await executeItemAction(item, trigger, signal).finally(() => reclaimingIds.delete(id))
    const freedBytes = result.ok ? Math.max(0, result.freedBytes ?? item.memoryBytes) : 0
    const entry: MemoryReclaimHistoryEntry = {
      id: `${now()}-${item.id}`,
      at: now(),
      trigger,
      targetId: item.id,
      title: item.title,
      tier: item.tier,
      freedBytes,
      ok: result.ok,
      detail: result.detail
    }
    storage.history = [...storage.history, entry].slice(-HISTORY_LIMIT)
    if (result.ok) {
      storage.totalFreedBytes += freedBytes
      if (item.tier === 'T1') {
        storage.t1CooldownBySession[item.id] = now() + T1_COOLDOWN_MS
      }
    }
    const nextItems = result.ok ? state.items.filter(candidate => candidate.id !== id) : state.items
    const next = applyItems(nextItems, false, false)
    return {
      ok: result.ok,
      reclaimedCount: result.ok ? 1 : 0,
      freedBytes,
      skippedCount: result.ok ? 0 : 1,
      entries: [entry],
      state: next
    }
  }

  async function reclaimOne(id: string, optionsOrSignal?: AbortSignal | { signal?: AbortSignal }): Promise<MemoryReclaimResult> {
    return reclaimWithTrigger(id, 'manual_one', resolveAbortSignal(optionsOrSignal))
  }

  async function reclaimSmart(
    options: { includeT1?: boolean; trigger?: 'manual_smart' | 'auto_t0' | 'auto_t1_pressure'; signal?: AbortSignal } = {}
  ): Promise<MemoryReclaimResult> {
    const trigger = options.trigger ?? 'manual_smart'
    const autoT1 = trigger === 'auto_t1_pressure'
    if (autoT1 && (autoT1Running || now() < autoT1NextAt || !quickCheck().pressureActive)) {
      return { ok: true, reclaimedCount: 0, freedBytes: 0, skippedCount: 0, entries: [], state }
    }
    const includeT1 = trigger === 'manual_smart' && options.includeT1 !== false
    const candidates = state.items
      .filter(item => {
        if (!item.canReclaim || item.shields.length > 0) return false
        if (trigger === 'auto_t0') return item.tier === 'T0'
        if (autoT1) return item.tier === 'T1' && heavySnapshot?.workersHealthy !== false &&
          hasAutoT1Silence(execMeta.get(item.id)?.lastActivityAt, now())
        return item.tier === 'T0' || (includeT1 && item.tier === 'T1')
      })
      .sort((a, b) => {
        if (a.tier !== b.tier) return a.tier === 'T0' ? -1 : 1
        return b.memoryBytes - a.memoryBytes
      })

    const entries: MemoryReclaimHistoryEntry[] = []
    let reclaimedCount = 0
    let freedBytes = 0
    let skippedCount = 0

    if (autoT1) autoT1Running = true
    try {
      for (const item of candidates) {
        if (autoT1 && (options.signal?.aborted || !quickCheck().pressureActive)) break
        const result = await reclaimWithTrigger(item.id, trigger, options.signal)
        entries.push(...result.entries)
        reclaimedCount += result.reclaimedCount
        freedBytes += result.freedBytes
        skippedCount += result.skippedCount
        if (autoT1 && (reclaimedCount >= MAX_AUTO_T1_PER_ROUND ||
            result.entries.some(entry => entry.detail !== SESSION_RECHECK_REFUSAL))) {
          autoT1NextAt = now() + AUTO_T1_BACKOFF_MS
          break
        }
      }
    } finally {
      if (autoT1) autoT1Running = false
    }
    return { ok: skippedCount === 0, reclaimedCount, freedBytes, skippedCount, entries, state }
  }

  function setPin(id: string, pinned: boolean): MemoryGovernanceState {
    const ids = new Set(storage.pinnedIds)
    if (pinned) ids.add(id)
    else ids.delete(id)
    storage.pinnedIds = [...ids]
    if (heavySnapshot) {
      const built = buildItems(withLiveAudit(heavySnapshot), storage, processId, deps.hostContext?.())
      execMeta = built.execMeta
      listeningProtectedPids = built.listeningProtectedPids
      return applyItems(built.items, false, false)
    }
    if (state.items.some(candidate => candidate.id === id)) {
      const items = state.items.map(candidate => {
        if (candidate.id !== id) return candidate
        const remainingShields = pinned
          ? candidate.shields
          : candidate.shields.filter(badge => !(badge.kind === 'core_focus_or_pinned' && badge.detail === '用户已钉住'))
        const restoredTier: MemoryTier = candidate.kind === 'worktree_holdout'
          ? 'T2'
          : remainingShields.length > 0
            ? 'PROTECTED'
            : (candidate.kind === 'chat' ? 'T1' : 'T0')
        return makeItem({
          ...candidate,
          pinned,
          tier: restoredTier,
          shields: remainingShields,
          canReclaim: remainingShields.length === 0 && !candidate.attributionAmbiguous && candidate.kind !== 'worktree_holdout'
        }, ids)
      })
      return applyItems(items, false, false)
    }
    state = { ...state, pinnedIds: storage.pinnedIds, revision: state.revision + 1 }
    return state
  }

  async function callSwitchTab(browserPageId: string, signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }> {
    if (!browserPageId) return { ok: false, detail: '缺少浏览器页签 ID' }
    if (execution.switchTab) return execution.switchTab(browserPageId, signal)
    if (!hasRealOrMockRunJson || !collector.runJson) return { ok: false, detail: '未配置页签切换适配器' }
    try {
      const res = await collector.runJson(['tab', 'switch', '--page', browserPageId, '--focus', '--json'], 10_000, signal)
      return { ok: res?.ok !== false, detail: res?.ok !== false ? '已跳转至目标网页页签' : '切换网页页签失败' }
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) }
    }
  }

  async function callSwitchTerminal(handle: string, signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }> {
    if (!handle) return { ok: false, detail: '缺少终端句柄' }
    if (execution.switchTerminal) return execution.switchTerminal(handle, signal)
    if (!hasRealOrMockRunJson || !collector.runJson) return { ok: false, detail: '未配置终端切换适配器' }
    try {
      const res = await collector.runJson(['terminal', 'switch', '--terminal', handle, '--json'], 10_000, signal)
      return { ok: res?.ok !== false, detail: res?.ok !== false ? '已跳转至目标终端' : '切换终端失败' }
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) }
    }
  }

  async function callActivateWorktree(selector: string, signal?: AbortSignal): Promise<{ ok: boolean; detail?: string }> {
    if (!selector) return { ok: false, detail: '缺少工作树标识' }
    if (execution.activateWorktree) return execution.activateWorktree(selector, signal)
    if (!hasRealOrMockRunJson || !collector.runJson) return { ok: false, detail: '未配置工作树激活适配器' }
    try {
      const res = await collector.runJson(['worktree', 'activate', '--worktree', selector, '--json'], 10_000, signal)
      return { ok: res?.ok !== false, detail: res?.ok !== false ? '已激活目标工作树' : '激活工作树失败' }
    } catch (error) {
      return { ok: false, detail: error instanceof Error ? error.message : String(error) }
    }
  }

  async function tryOpenWorkspace(worktreeId: string | null): Promise<boolean> {
    if (!worktreeId || !deps.openWorkspace) return false
    try {
      const res = await deps.openWorkspace(worktreeId)
      return res?.opened === true
    } catch {
      return false
    }
  }

  async function openItem(
    id: string,
    mode: 'default' | 'diff' = 'default',
    optionsOrSignal?: AbortSignal | { signal?: AbortSignal }
  ): Promise<MemoryOpenHoldoutResult> {
    const signal = resolveAbortSignal(optionsOrSignal)
    const item = state.items.find(candidate => candidate.id === id)
    if (!item) {
      return { ok: false, opened: false, detail: '未找到目标内存对象' }
    }
    if (execution.openItem) {
      return execution.openItem(item, mode, signal)
    }
    const meta = execMeta.get(item.id) ?? {}
    try {
      if (item.kind === 'worktree_holdout') {
        if (!item.worktreeId && !item.worktreePath) {
          return { ok: false, opened: false, detail: '未找到受保护工作树' }
        }
        if (execution.openHoldout) {
          return execution.openHoldout(item, mode === 'diff' ? 'diff' : 'workspace', signal)
        }
        if (mode === 'diff') {
          if (item.worktreeId) await tryOpenWorkspace(item.worktreeId)
          if (item.worktreePath && deps.openChangedDiff) {
            const diff = await deps.openChangedDiff(item.worktreePath)
            return { ok: diff.ok, opened: diff.ok, detail: diff.detail || '已打开未提交改动 Diff' }
          }
          return { ok: false, opened: false, detail: '未配置差异打开适配器' }
        }
        if (await tryOpenWorkspace(item.worktreeId)) {
          return { ok: true, opened: true, detail: '已跳转打开工作树' }
        }
        const selector = item.worktreeId || (item.worktreePath ? `path:${item.worktreePath}` : '')
        const activated = await callActivateWorktree(selector, signal)
        return {
          ok: activated.ok,
          opened: activated.ok,
          detail: activated.ok ? (activated.detail || '已跳转打开工作树') : (activated.detail || '工作树打开失败')
        }
      }

      if (item.kind === 'browser_tab') {
        const wsOpened = await tryOpenWorkspace(item.worktreeId)
        const pageId = meta.browserPageId || item.id.replace(/^tab:/, '')
        const switched = await callSwitchTab(pageId, signal)
        const ok = switched.ok
        return {
          ok,
          opened: ok || wsOpened,
          detail: ok
            ? (switched.detail || '已跳转至目标网页页签')
            : wsOpened
              ? '已打开所属工作区，但未能切换至目标页签'
              : (switched.detail || '切换网页页签失败')
        }
      }

      if (item.kind === 'terminal') {
        const wsOpened = await tryOpenWorkspace(item.worktreeId)
        const handle = meta.handle || item.id.replace(/^terminal:/, '')
        const isLiving = meta.verdict !== 'exited'
        if (isLiving && handle) {
          const switched = await callSwitchTerminal(handle, signal)
          if (switched.ok) {
            return { ok: true, opened: true, detail: switched.detail || '已跳转至目标终端' }
          }
          if (wsOpened) {
            return { ok: true, opened: true, detail: '已打开终端所属工作区' }
          }
          if (item.worktreeId) {
            const activated = await callActivateWorktree(item.worktreeId, signal)
            if (activated.ok) {
              return { ok: true, opened: true, detail: activated.detail || '已激活终端所属工作区' }
            }
          }
          return { ok: false, opened: false, detail: switched.detail || '跳转终端失败' }
        }
        if (wsOpened) {
          return { ok: true, opened: true, detail: '终端已退出，已打开所属工作区' }
        }
        if (item.worktreeId) {
          const activated = await callActivateWorktree(item.worktreeId, signal)
          return {
            ok: activated.ok,
            opened: activated.ok,
            detail: activated.ok ? (activated.detail || '已激活终端所属工作区') : (activated.detail || '终端已退出，未能打开工作区')
          }
        }
        return { ok: false, opened: false, detail: '终端已退出且无关联工作区可跳转' }
      }

      if (item.kind === 'chat' || item.kind === 'look_around') {
        const wsOpened = await tryOpenWorkspace(item.worktreeId)
        let activated = false
        if (!wsOpened && (item.worktreeId || item.worktreePath)) {
          const selector = item.worktreeId || `path:${item.worktreePath}`
          const actRes = await callActivateWorktree(selector, signal)
          activated = actRes.ok
        }
        const sessionId = meta.sessionId || item.id.replace(/^(?:agent|look_around):/, '')
        let termSwitched = false
        if (sessionId) {
          const sw = await callSwitchTerminal(`orca_session_id:${sessionId}`, signal)
          termSwitched = sw.ok
        }
        const ok = wsOpened || activated || termSwitched
        return {
          ok,
          opened: ok,
          detail: termSwitched
            ? '已跳转至目标会话'
            : (wsOpened || activated)
              ? '已打开会话所属工作区'
              : '未能打开目标会话窗口'
        }
      }

      if (item.kind === 'worker') {
        const wsOpened = await tryOpenWorkspace(item.worktreeId)
        let activated = false
        if (!wsOpened && (item.worktreeId || item.worktreePath)) {
          const selector = item.worktreeId || `path:${item.worktreePath}`
          const actRes = await callActivateWorktree(selector, signal)
          activated = actRes.ok
        }
        let termSwitched = false
        if (meta.terminalHandle && meta.verdict !== 'exited') {
          const sw = await callSwitchTerminal(meta.terminalHandle, signal)
          termSwitched = sw.ok
        }
        const ok = wsOpened || activated || termSwitched
        return {
          ok,
          opened: ok,
          detail: termSwitched
            ? '已跳转至 Worker 终端'
            : (wsOpened || activated)
              ? '已打开 Worker 所属工作区'
              : '未能打开 Worker 窗口'
        }
      }

      return { ok: false, opened: false, detail: '不支持的跳转对象类型' }
    } catch (error) {
      return { ok: false, opened: false, detail: error instanceof Error ? error.message : String(error) }
    }
  }

  async function openHoldout(
    id: string,
    mode: 'workspace' | 'diff',
    optionsOrSignal?: AbortSignal | { signal?: AbortSignal }
  ): Promise<MemoryOpenHoldoutResult> {
    const item = state.items.find(candidate => candidate.id === id)
    if (!item || item.kind !== 'worktree_holdout' || !item.worktreeId) {
      return { ok: false, opened: false, detail: '未找到受保护工作树' }
    }
    return openItem(id, mode === 'diff' ? 'diff' : 'default', optionsOrSignal)
  }

  function currentSummary(): MemorySummary {
    const currentSettings = settings()
    const { hostTotalBytes, hostUsedBytes, hostUsagePct } = readHostMemorySample(hostMemoryReader)
    const effectivePct = hostTotalBytes > 0 ? hostUsagePct : state.summary.hostUsagePct
    return {
      ...state.summary,
      ...(hostTotalBytes > 0 ? { hostTotalBytes, hostUsedBytes, hostUsagePct } : {}),
      autoT1ThresholdPct: currentSettings.memoryAutoT1ThresholdPct,
      pressureActive: effectivePct >= currentSettings.memoryAutoT1ThresholdPct
    }
  }

  return {
    getState: () => ({ ...state, summary: currentSummary() }),
    getSummary: () => currentSummary(),
    refresh,
    reclaimOne,
    reclaimSmart,
    setPin,
    openHoldout,
    openItem,
    quickCheck,
    hydrate(raw) {
      storage = normalizeMemoryGovernanceStorage(raw)
      if (heavySnapshot) {
        const built = buildItems(withLiveAudit(heavySnapshot), storage, processId, deps.hostContext?.())
        execMeta = built.execMeta
        listeningProtectedPids = built.listeningProtectedPids
        applyItems(built.items, false, false)
        return
      }
      state = {
        ...state,
        history: storage.history,
        pinnedIds: storage.pinnedIds,
        summary: { ...state.summary, totalFreedBytes: storage.totalFreedBytes },
        revision: state.revision + 1
      }
    },
    snapshotStorage: () => ({
      pinnedIds: [...storage.pinnedIds],
      totalFreedBytes: storage.totalFreedBytes,
      history: [...storage.history],
      t1CooldownBySession: { ...storage.t1CooldownBySession }
    }),
    dispose() {
      disposed = true
      scanPromise = undefined
    }
  }
}
