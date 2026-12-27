import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { env, execPath, platform } from 'node:process'
import type { LiveAgentInfo, Workspace } from './audit'
import { extractOrcaSessionIdFromPaneKey } from './audit'

/**
 * Pure-CLI remote fleet discovery and --environment routing.
 *
 * Every lookup and delivery below runs through the official `orca` CLI with `--environment`:
 * - `orca environment list --json` / `orca host list --json` for paired environment metadata
 *   (including which `ssh:<targetId>` rows belong to a managed environment via `orcadDeployment.sshTargetId`).
 * - `orca worktree ps --environment <env> --json` / `orca worktree list --environment <env> --json`
 *   and `orca agent list --environment <env> --json` for remote workspaces and sessions.
 *
 * This module NEVER reads user remote-shell configuration or local environment JSON files,
 * and NEVER spawns a remote-shell client. Orca's CLI JSON does not expose context token usage, so remote context
 * waterlines remain unknown (null) and never trigger waterline-based automatic compression.
 */

export type RemoteFleetSession = {
  sessionId: string
  kind: 'chat' | 'terminal'
  live: LiveAgentInfo
}

export type RemoteFleetSnapshot = {
  workspaces: Workspace[]
  agents: LiveAgentInfo[]
  /** Maps a hostId (`runtime:<envId>` or managed `ssh:<targetId>`) to the paired Orca environment id for `--environment`. */
  environments: Map<string, string>
  failedHosts: Set<string>
  fetchedAt: number
}

export type RemoteCliExecutor = (args: string[], timeoutMs: number, signal?: AbortSignal) => Promise<Record<string, unknown>>

export type RemoteDiscoveryOptions = {
  signal?: AbortSignal
  timeoutMs?: number
  execute?: RemoteCliExecutor
  hostIds?: Iterable<string | null | undefined>
  now?: () => number
  onFailure?: (hostId: string, reason: string) => void
}

export type RemoteTargetOptions = {
  signal?: AbortSignal
  timeoutMs?: number
  execute?: RemoteCliExecutor
  onFailure?: (hostId: string, reason: string) => void
}

const DEFAULT_TIMEOUT_MS = 8_000
const OUTPUT_LIMIT = 8 * 1024 * 1024
const RUNTIME_HOST_PREFIX = 'runtime:'
const SSH_HOST_PREFIX = 'ssh:'
const ENV_FLAG = '--environment'
const MAX_ENVIRONMENTS = 32
const MAX_SESSIONS_PER_ENV = 300
const MAX_SESSIONS_PER_PS_WORKTREE = 300

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function timestamp(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Date.parse(value))) return Date.parse(value)
  return undefined
}

export function runtimeEnvironmentId(hostId: string | null | undefined): string | undefined {
  if (typeof hostId !== 'string' || !hostId.startsWith(RUNTIME_HOST_PREFIX)) return undefined
  const raw = hostId.slice(RUNTIME_HOST_PREFIX.length)
  if (!raw || raw.includes('|')) return undefined
  try { return decodeURIComponent(raw) || undefined } catch { return raw }
}

export function runtimeHostId(environmentId: string): string {
  return `${RUNTIME_HOST_PREFIX}${encodeURIComponent(environmentId)}`
}

export function sshTargetExecutionHostId(targetId: string): string {
  return `${SSH_HOST_PREFIX}${encodeURIComponent(targetId)}`
}

function sshTargetIdFromHostId(hostId: string): string | undefined {
  if (!hostId.startsWith(SSH_HOST_PREFIX)) return undefined
  const raw = hostId.slice(SSH_HOST_PREFIX.length)
  if (!raw || raw.includes('|')) return undefined
  try { return decodeURIComponent(raw) || undefined } catch { return raw }
}

export function isRemoteHostId(hostId: string | null | undefined): boolean {
  return Boolean(hostId && hostId !== 'local' && (hostId.startsWith(RUNTIME_HOST_PREFIX) || hostId.startsWith(SSH_HOST_PREFIX)))
}

function errorReason(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function cliErrorMessage(payload: Record<string, unknown>): string | undefined {
  const nested = record(payload.error)
  return firstString(nested.message, typeof payload.error === 'string' ? payload.error : undefined)
}

function resolveRemoteFleetCli(): string {
  // Inside the plugin host, process.execPath is the Electron Orca.exe binary and ORCA_CLI_COMMAND may also
  // point at the Electron app; without ELECTRON_RUN_AS_NODE that launches the GUI and fails single-instance.
  const binName = platform === 'win32' ? 'orca.exe' : 'orca'
  const nearExec = join(dirname(execPath), 'resources', 'bin', binName)
  if (existsSync(nearExec)) return nearExec
  const fromEnv = env.ORCA_CLI_COMMAND?.trim()
  if (fromEnv && !/[/\\]Orca\.exe$/i.test(fromEnv)) return fromEnv
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || join(homedirSafe(), 'AppData', 'Local')
    const installed = join(localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.exe')
    if (existsSync(installed)) return installed
  }
  return 'orca'
}

function homedirSafe(): string {
  return env.USERPROFILE || env.HOME || ''
}

export const defaultRemoteCliExecutor: RemoteCliExecutor = (args, timeoutMs, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) { reject(new Error('Orca CLI request aborted')); return }
  const cli = resolveRemoteFleetCli()
  const cliEnv = { ...env }
  delete cliEnv.ELECTRON_RUN_AS_NODE
  delete cliEnv.NODE_OPTIONS
  delete cliEnv.NODE_REPL_EXTERNAL_MODULE
  execFile(cli, args, {
    windowsHide: true,
    timeout: timeoutMs,
    maxBuffer: OUTPUT_LIMIT,
    encoding: 'utf8',
    env: cliEnv,
    signal
  }, (error, stdout, stderr) => {
    const parse = (raw: string | undefined): Record<string, unknown> => {
      try { return record(JSON.parse(raw ?? '')) } catch { return {} }
    }
    const payload = parse(stdout)
    if (error || payload.ok === false) {
      const nested = cliErrorMessage(payload) ?? cliErrorMessage(parse(stderr))
      if (nested) { reject(new Error(nested)); return }
    }
    if (error) {
      reject(new Error(error.killed ? 'Orca CLI timed out' : error.message))
      return
    }
    resolve(payload)
  })
})

async function callCli(execute: RemoteCliExecutor, args: string[], timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
  const payload = await execute(args, timeoutMs, signal)
  if (payload && payload.ok === false) throw new Error(cliErrorMessage(payload) ?? 'Orca CLI returned ok:false')
  const root = record(payload)
  return root.result !== undefined ? record(root.result) : root
}

export type RemoteEnvironmentDirectory = {
  /** Environment ids suitable for `--environment <envId>`. */
  environmentIds: string[]
  /** hostId -> `--environment` selector id (both `runtime:<id>` and managed `ssh:<sshTargetId>` entries). */
  byHostId: Map<string, string>
}

/**
 * Reads paired environment + host metadata strictly through `orca environment list --json`
 * and `orca host list --json` (never from local files on disk).
 */
export async function readRemoteEnvironmentDirectory(
  options: Pick<RemoteDiscoveryOptions, 'execute' | 'signal' | 'timeoutMs'> = {}
): Promise<RemoteEnvironmentDirectory> {
  const execute = options.execute ?? defaultRemoteCliExecutor
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const byHostId = new Map<string, string>()
  const envIds = new Set<string>()

  const registerEnv = (id: string, name?: string) => {
    if (!id || id === 'local') return
    envIds.add(id)
    byHostId.set(runtimeHostId(id), id)
    if (name && name !== 'local') byHostId.set(`${RUNTIME_HOST_PREFIX}${name}`, id)
  }

  const [envList, hostList] = await Promise.allSettled([
    callCli(execute, ['environment', 'list', '--json'], timeoutMs, options.signal),
    callCli(execute, ['host', 'list', '--json'], timeoutMs, options.signal)
  ])

  if (envList.status === 'fulfilled' && Array.isArray(envList.value.environments)) {
    for (const item of envList.value.environments) {
      const envRow = record(item)
      const id = firstString(envRow.id)
      if (!id) continue
      registerEnv(id, firstString(envRow.name))
      const deployment = record(envRow.orcadDeployment)
      const sshTargetId = deployment.kind === 'wsl' ? undefined : firstString(deployment.sshTargetId)
      if (sshTargetId) {
        const sshHost = sshTargetExecutionHostId(sshTargetId)
        // Prefer the managed server (`--environment`) for any row owned by that target.
        if (!byHostId.has(sshHost)) byHostId.set(sshHost, id)
      }
    }
  }

  if (hostList.status === 'fulfilled' && Array.isArray(hostList.value.hosts)) {
    for (const item of hostList.value.hosts) {
      const host = record(item)
      if (host.kind !== 'environment') continue
      const id = firstString(host.id)
      if (id) registerEnv(id, firstString(host.name))
    }
  }

  if (envList.status === 'rejected' && hostList.status === 'rejected') {
    throw envList.reason instanceof Error ? envList.reason : new Error('Unable to list Orca environments')
  }

  return { environmentIds: [...envIds].slice(0, MAX_ENVIRONMENTS), byHostId }
}

/** Backwards-simple Map view of the directory for callers that only need hostId -> environment. */
export async function readRemoteEnvironmentMap(
  execute: RemoteCliExecutor = defaultRemoteCliExecutor,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Map<string, string>> {
  return (await readRemoteEnvironmentDirectory({ execute, signal, timeoutMs })).byHostId
}

/**
 * Resolve a remote hostId to `{ hostId, environment }` for `--environment` routing using Orca CLI metadata.
 * - `runtime:<envId>` resolves directly to `<envId>` (and name-form `runtime:<name>` to canonical env id if known).
 * - Managed `ssh:<targetId>` resolves via `orcadDeployment.sshTargetId` from `orca environment list --json`.
 * - Unpaired `ssh:<targetId>` returns null (never falls back to opening an SSH connection).
 */
export async function resolveRemoteHostTargets(
  hostIds: string[],
  options: RemoteTargetOptions = {}
): Promise<Map<string, RemoteHostTarget | null>> {
  let directory: RemoteEnvironmentDirectory | undefined
  try {
    directory = await readRemoteEnvironmentDirectory(options)
  } catch (error) {
    options.onFailure?.('*', errorReason(error))
  }
  const output = new Map<string, RemoteHostTarget | null>()
  for (const hostId of hostIds) {
    if (!hostId || hostId === 'local') {
      output.set(hostId, null)
      options.onFailure?.(hostId, 'Local host does not need --environment remote routing')
      continue
    }
    const mapped = directory?.byHostId.get(hostId)
    const directEnv = runtimeEnvironmentId(hostId)
    const environment = mapped ?? directEnv
    if (environment) output.set(hostId, { hostId, environment })
    else {
      output.set(hostId, null)
      options.onFailure?.(hostId, `Remote host ${hostId} has no paired Orca environment for --environment routing`)
    }
  }
  return output
}

export type RemoteHostTarget = { hostId: string; environment: string }

export async function resolveEnvironmentForHost(
  hostId: string,
  options: RemoteTargetOptions = {}
): Promise<string | null> {
  const direct = runtimeEnvironmentId(hostId)
  if (direct) return direct
  const map = await resolveRemoteHostTargets([hostId], options)
  return map.get(hostId)?.environment ?? null
}

function parseKind(kind: unknown, terminalId: string | undefined, paneKey: string | undefined, orcaSessionId: string | undefined): 'chat' | 'terminal' {
  if (kind === 'terminal') return 'terminal'
  if (kind === 'chat') return 'chat'
  if (terminalId) return 'terminal'
  if (orcaSessionId || (paneKey && paneKey.startsWith('structured-agent-session-'))) return 'chat'
  return 'terminal'
}

function normalizeState(raw: unknown): LiveAgentInfo['state'] {
  return raw === 'working' || raw === 'blocked' || raw === 'waiting' || raw === 'done' ? raw : 'done'
}

function parseAgentListAgents(
  payload: Record<string, unknown>,
  hostId: string,
  workspacesById: Map<string, Workspace>
): RemoteFleetSession[] {
  const rows = Array.isArray(payload.agents) ? payload.agents : []
  const sessions: RemoteFleetSession[] = []
  const seen = new Set<string>()
  for (const item of rows.slice(0, MAX_SESSIONS_PER_ENV)) {
    const row = record(item)
    const paneKey = firstString(row.paneKey) ?? null
    const terminalId = firstString(row.terminalId) ?? null
    const orcaSessionId = firstString(row.orcaSessionId, extractOrcaSessionIdFromPaneKey(paneKey ?? undefined) ?? undefined)
    const kind = parseKind(row.kind, terminalId ?? undefined, paneKey ?? undefined, orcaSessionId)
    const sessionId = kind === 'chat' ? orcaSessionId : (orcaSessionId ?? terminalId ?? undefined)
    if (!sessionId || /^structworker_/i.test(sessionId)) continue
    const dedupeKey = `${kind}:${sessionId.toLowerCase()}`
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    const workspaceId = firstString(row.worktreeId, row.workspaceId) ?? null
    const ws = workspaceId ? workspacesById.get(workspaceId) : undefined
    const updatedAt = timestamp(row.updatedAt) ?? timestamp(row.stateStartedAt) ?? 0
    const state = normalizeState(row.state)
    const workspacePath = firstString(row.workspacePath, row.path, ws?.path, typeof row.worktreeId === 'string' && row.worktreeId.includes('::') ? row.worktreeId.slice(row.worktreeId.indexOf('::') + 2) : undefined)
    const live: LiveAgentInfo = {
      orcaSessionId: kind === 'chat' ? sessionId : orcaSessionId ?? null,
      ...(kind !== 'chat' ? { nativeId: sessionId } : {}),
      hostId,
      workspaceId,
      kind,
      agent: firstString(row.agent, row.agentType) ?? 'unknown',
      state,
      worktreeId: workspaceId,
      workspace: firstString(row.workspace, ws?.name) ?? null,
      ...(workspacePath ? { workspacePath } : {}),
      paneKey,
      terminalId: kind === 'terminal' ? terminalId : null,
      title: firstString(row.title, row.conversationName, row.displayName) ?? null,
      updatedAt,
      placementCount: paneKey ? 1 : (ws ? 1 : 0)
    }
    sessions.push({ sessionId, kind, live })
  }
  return sessions
}

function parsePsAgents(
  payload: Record<string, unknown>,
  hostId: string,
  workspacesById: Map<string, Workspace>
): RemoteFleetSession[] {
  const worktrees = Array.isArray(payload.worktrees) ? payload.worktrees : Array.isArray(payload.items) ? payload.items : []
  const sessions: RemoteFleetSession[] = []
  const seen = new Set<string>()
  for (const item of worktrees) {
    const worktree = record(item)
    const workspaceId = firstString(worktree.worktreeId, worktree.workspaceId) ?? null
    const ws = workspaceId ? workspacesById.get(workspaceId) : undefined
    const agents = Array.isArray(worktree.agents) ? worktree.agents : []
    for (const raw of agents.slice(0, MAX_SESSIONS_PER_PS_WORKTREE)) {
      const agent = record(raw)
      const paneKey = firstString(agent.paneKey) ?? null
      const address = firstString(agent.address)
      const addressTerminal = address?.startsWith('term_') ? address : undefined
      const terminalId = firstString(agent.terminalId, addressTerminal) ?? null
      const orcaSessionId = firstString(agent.orcaSessionId, extractOrcaSessionIdFromPaneKey(paneKey ?? undefined) ?? undefined)
      const kind = parseKind(agent.kind, terminalId ?? undefined, paneKey ?? undefined, orcaSessionId)
      const sessionId = kind === 'chat' ? orcaSessionId : (orcaSessionId ?? terminalId ?? undefined)
      if (!sessionId || /^structworker_/i.test(sessionId)) continue
      const dedupeKey = `${kind}:${sessionId.toLowerCase()}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)
      const state = normalizeState(agent.state)
      const updatedAt = timestamp(agent.updatedAt) ?? timestamp(agent.stateStartedAt) ?? 0
      const live: LiveAgentInfo = {
        orcaSessionId: kind === 'chat' ? sessionId : orcaSessionId ?? null,
        ...(kind !== 'chat' ? { nativeId: sessionId } : {}),
        hostId,
        workspaceId,
        kind,
        agent: firstString(agent.agentType, agent.agent) ?? 'unknown',
        state,
        worktreeId: workspaceId,
        workspace: firstString(worktree.displayName, ws?.name, agent.workspace) ?? null,
        ...(ws?.path || firstString(worktree.path, agent.workspacePath) ? { workspacePath: ws?.path ?? firstString(worktree.path, agent.workspacePath) } : {}),
        paneKey,
        terminalId: kind === 'terminal' ? terminalId : null,
        title: firstString(agent.displayName, agent.title, agent.conversationName, agent.taskTitle) ?? null,
        updatedAt,
        placementCount: Array.isArray(agent.places) ? agent.places.length : (kind === 'chat' ? (paneKey ? 1 : 1) : (terminalId ? 1 : 0))
      }
      sessions.push({ sessionId, kind, live })
    }
  }
  return sessions
}

function parsePsWorkspaces(payload: Record<string, unknown>, hostId: string): Workspace[] {
  const worktrees = Array.isArray(payload.worktrees) ? payload.worktrees : Array.isArray(payload.items) ? payload.items : []
  const workspaces: Workspace[] = []
  for (const item of worktrees) {
    const row = record(item)
    const id = firstString(row.worktreeId, row.id)
    const path = firstString(row.path, row.workspacePath)
    if (!id || !path) continue
    workspaces.push({
      id,
      name: firstString(row.displayName, row.name, row.repo) ?? path.split(/[\\/]/).filter(Boolean).at(-1) ?? id.slice(0, 24),
      path,
      branch: typeof row.branch === 'string' && row.branch ? row.branch.replace(/^refs\/heads\//, '') : null,
      kind: row.workspaceKind === 'folder-workspace' || row.kind === 'folder' ? 'folder' : 'worktree',
      hostId,
      project: firstString(row.repo, row.project) ?? null,
      projectId: firstString(row.repoId, row.projectId) ?? null
    })
  }
  return workspaces
}

function parseListWorkspaces(payload: Record<string, unknown>, hostId: string): Workspace[] {
  const worktrees = Array.isArray(payload.worktrees) ? payload.worktrees : []
  const workspaces: Workspace[] = []
  for (const item of worktrees) {
    const row = record(item)
    const id = firstString(row.id, row.worktreeId)
    const path = firstString(row.path)
    if (!id || !path) continue
    const kind = row.kind === 'folder' || row.workspaceKind === 'folder-workspace' ? 'folder' : 'worktree'
    workspaces.push({
      id,
      name: firstString(row.displayName, row.name) ?? path.split(/[\\/]/).filter(Boolean).at(-1) ?? id.slice(0, 24),
      path,
      branch: typeof row.branch === 'string' && row.branch ? row.branch.replace(/^refs\/heads\//, '') : null,
      kind,
      hostId,
      project: firstString(row.project) ?? null,
      projectId: firstString(row.projectId, row.repoId) ?? null
    })
  }
  return workspaces
}

function ensureWorkspaceForSession(session: RemoteFleetSession, hostId: string, byId: Map<string, Workspace>): void {
  const wsId = session.live.workspaceId
  if (!wsId || byId.has(wsId)) return
  const fromIdPath = wsId.includes('::') ? wsId.slice(wsId.indexOf('::') + 2) : ''
  const path = session.live.workspacePath ?? (fromIdPath || session.live.workspace) ?? ''
  const ws: Workspace = {
    id: wsId,
    name: firstString(session.live.workspace, wsId.split('/').filter(Boolean).at(-1)) ?? wsId,
    path,
    branch: null,
    kind: wsId.startsWith('folder:') ? 'folder' : 'worktree',
    hostId,
    project: null,
    projectId: null
  }
  byId.set(wsId, ws)
}

/**
 * Discover all reachable paired remote Orca environments and their workspaces/sessions via Orca CLI.
 * Never spawns `ssh` and never touches local SSH/environment files.
 */
export async function discoverRemoteFleet(options: RemoteDiscoveryOptions = {}): Promise<RemoteFleetSnapshot> {
  const execute = options.execute ?? defaultRemoteCliExecutor
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const signal = options.signal
  const now = options.now ?? Date.now

  const snapshot: RemoteFleetSnapshot = {
    workspaces: [],
    agents: [],
    environments: new Map(),
    failedHosts: new Set(),
    fetchedAt: now()
  }

  const envTaskMap = new Map<string, string>() // environment selector -> canonical runtime:<envId> hostId
  let directory: RemoteEnvironmentDirectory
  try {
    directory = await readRemoteEnvironmentDirectory({ execute, signal, timeoutMs })
  } catch (error) {
    options.onFailure?.('*', errorReason(error))
    snapshot.failedHosts.add('*')
    // Still attempt explicit runtime:<id> hostIds from caller metadata if directory lookup failed.
    for (const hostId of options.hostIds ?? []) {
      const envId = runtimeEnvironmentId(hostId)
      if (envId && !envTaskMap.has(envId)) envTaskMap.set(envId, runtimeHostId(envId))
    }
    directory = { environmentIds: [], byHostId: new Map() }
  }

  snapshot.environments = new Map(directory.byHostId)

  for (const envId of directory.environmentIds) envTaskMap.set(envId, runtimeHostId(envId))
  for (const hostId of options.hostIds ?? []) {
    if (!hostId || hostId === 'local') continue
    const directEnv = runtimeEnvironmentId(hostId)
    if (directEnv) {
      if (!envTaskMap.has(directEnv)) envTaskMap.set(directEnv, runtimeHostId(directEnv))
      if (!snapshot.environments.has(hostId)) snapshot.environments.set(hostId, directEnv)
      continue
    }
    // Managed ssh:<targetId> rows map to their environment id; still scan that environment once.
    const mappedEnv = directory.byHostId.get(hostId)
    if (mappedEnv && !envTaskMap.has(mappedEnv)) envTaskMap.set(mappedEnv, runtimeHostId(mappedEnv))
  }


  for (const envId of envTaskMap.keys()) snapshot.environments.set(runtimeHostId(envId), envId)
  const tasks = [...envTaskMap].slice(0, MAX_ENVIRONMENTS)

  await Promise.all(tasks.map(async ([environment, canonicalHostId]) => {
    if (signal?.aborted) return
    const [psResult, agentResult] = await Promise.allSettled([
      callCli(execute, ['worktree', 'ps', '--limit', '300', ENV_FLAG, environment, '--json'], timeoutMs, signal),
      callCli(execute, ['agent', 'list', ENV_FLAG, environment, '--json'], timeoutMs, signal)
    ])

    const workspaces: Workspace[] = []
    const byId = new Map<string, Workspace>()
    if (psResult.status === 'fulfilled') {
      for (const ws of parsePsWorkspaces(psResult.value, canonicalHostId)) {
        if (byId.has(ws.id)) continue
        byId.set(ws.id, ws)
        workspaces.push(ws)
      }
    }

    let listAttempted = false
    if (psResult.status !== 'fulfilled' || workspaces.length === 0) {
      listAttempted = true
      try {
        const listResult = await callCli(execute, ['worktree', 'list', '--limit', '300', ENV_FLAG, environment, '--json'], timeoutMs, signal)
        for (const ws of parseListWorkspaces(listResult, canonicalHostId)) {
          if (byId.has(ws.id)) continue
          byId.set(ws.id, ws)
          workspaces.push(ws)
        }
      } catch (error) {
        options.onFailure?.(canonicalHostId, errorReason(error))
      }
    }

    const sessionsByKey = new Map<string, RemoteFleetSession>()
    const addSession = (session: RemoteFleetSession) => {
      const key = `${session.kind}:${session.sessionId.toLowerCase()}`
      const prior = sessionsByKey.get(key)
      if (!prior || session.live.updatedAt >= prior.live.updatedAt) {
        sessionsByKey.set(key, prior ? { ...session, live: { ...prior.live, ...session.live, terminalId: session.live.terminalId ?? prior.live.terminalId, paneKey: session.live.paneKey ?? prior.live.paneKey, workspaceId: session.live.workspaceId ?? prior.live.workspaceId, workspace: session.live.workspace ?? prior.live.workspace, title: session.live.title ?? prior.live.title, workspacePath: session.live.workspacePath ?? prior.live.workspacePath } } : session)
      }
    }

    if (psResult.status === 'fulfilled') {
      for (const session of parsePsAgents(psResult.value, canonicalHostId, byId)) addSession(session)
    }
    if (agentResult.status === 'fulfilled') {
      for (const session of parseAgentListAgents(agentResult.value, canonicalHostId, byId)) addSession(session)
    }

    // Also map by `address: orca_session_id:<id>` or paneKey-derived sessions that already exist.
    for (const session of sessionsByKey.values()) ensureWorkspaceForSession(session, canonicalHostId, byId)

    if (psResult.status === 'rejected' && agentResult.status === 'rejected' && (!listAttempted || byId.size === 0)) {
      snapshot.failedHosts.add(canonicalHostId)
      options.onFailure?.(canonicalHostId, errorReason(psResult.reason))
      return
    }

    // Fill missing workspace names from live workspace field and attach workspacePath to live rows.
    const workspaceRows = [...byId.values()]
    const agents = [...sessionsByKey.values()].map(session => {
      const ws = session.live.workspaceId ? byId.get(session.live.workspaceId) : undefined
      return {
        ...session.live,
        workspace: session.live.workspace ?? ws?.name ?? null,
        ...(ws?.path && !session.live.workspacePath ? { workspacePath: ws.path } : {})
      }
    })

    snapshot.workspaces.push(...workspaceRows)
    snapshot.agents.push(...agents)
  }))

  // Final dedupe by host-qualified identity.
  const wsDedup = new Map<string, Workspace>()
  for (const ws of snapshot.workspaces) wsDedup.set(`${ws.hostId}|${ws.id}`, ws)
  snapshot.workspaces = [...wsDedup.values()]
  const agentDedup = new Map<string, LiveAgentInfo>()
  for (const agent of snapshot.agents) {
    const id = agent.orcaSessionId ?? agent.terminalId ?? agent.nativeId
    if (!id) continue
    agentDedup.set(`${agent.hostId}|${agent.kind}|${id.toLowerCase()}`, agent)
  }
  snapshot.agents = [...agentDedup.values()]
  return snapshot
}
