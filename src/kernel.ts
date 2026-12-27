import { execFile } from 'node:child_process'
import { existsSync, statSync, type Dirent } from 'node:fs'
import { readFile, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { env, execPath, platform } from 'node:process'
import type { DatabaseSync } from 'node:sqlite'
import { extractOrcaSessionIdFromPaneKey, type LiveAgentInfo } from './audit'
import { LIVE_KERNEL_CATALOG_VERSION, type CallerIdentityKind, type KernelAgent, type KernelCatalog, type KernelEffort, type KernelModel } from './protocol'

export type KernelBridge = {
  resolveCli(): string
  readLocalCatalogFast(cached: KernelCatalog | null, sessions: ObservedModel[]): Promise<KernelCatalog>
  fetchCatalog(base: KernelCatalog, signal?: AbortSignal, onProgress?: (partial: KernelCatalog) => void): Promise<KernelCatalog>
  listLiveAgents(signal?: AbortSignal, environment?: string): Promise<LiveAgentInfo[]>
  listBotChats(signal?: AbortSignal): Promise<Map<string, BotChatInfo>>
  readInjectionScopeIndex(orcaDataDir?: string, options?: { force?: boolean }): InjectionScopeIndex
  lookupTerminalIdentitySync(terminalId: string, orcaDataDir?: string): TerminalIdentity
  botChatsOpen(orcaSessionId: string, botName: string, signal?: AbortSignal): Promise<{ ok: boolean; detail: string }>
  sendChatMessage(orcaSessionId: string, text: string, signal?: AbortSignal, environment?: string): Promise<{ ok: boolean; detail: string }>
  sendTerminalMessage(terminalId: string, text: string, signal?: AbortSignal, environment?: string): Promise<{ ok: boolean; detail: string }>
}

export type TerminalIdentity = { kind: CallerIdentityKind; creatorSessionId?: string }

export type InjectionScopeIndex = {
  byTerminal: Map<string, TerminalIdentity>
  botSessionIds: Set<string>
}

export type BotChatInfo = {
  botName: string
  title: string
  closed: boolean
  home: boolean
  workspacePath?: string
  agent?: string
}

export type KernelDeps = {
  execBotList?: (signal?: AbortSignal) => Promise<unknown>
  execBotChats?: (botName: string, signal?: AbortSignal) => Promise<unknown>
  execBotChatsOpen?: (orcaSessionId: string, botName: string, signal?: AbortSignal) => Promise<unknown>
  execJson?: typeof runOrcaJson
  botHome?: string
  now?: () => number
}

export type BotAvatarMetadata = {
  folder: string
  name?: string
  avatarUrl?: string
  mascotId: string
  color: string
  outfit: string
  revision?: string | number
}

export type WorktreeAgentInfo = LiveAgentInfo & { orcaSessionId: string; hostId: string | null; workspaceId: string | null }

export async function readBotAvatarCatalog(botsDir: string): Promise<{ knownFolders: Set<string>; byFolder: Map<string, BotAvatarMetadata> }> {
  const entries = await readdir(botsDir, { withFileTypes: true }).catch(() => [])
  const folders = entries.filter(entry => entry.isDirectory() && /^[a-zA-Z0-9_-]+$/.test(entry.name))
  const knownFolders = new Set(folders.map(entry => entry.name))
  const byFolder = new Map<string, BotAvatarMetadata>()
  await Promise.all(folders.map(async entry => {
    const folder = entry.name
    const [bot, image] = await Promise.all([
      readJsonFile(join(botsDir, folder, 'bot.json')),
      stat(join(botsDir, folder, 'avatar.png')).catch(() => undefined)
    ])
    const avatar = typeof bot.avatar === 'string' ? bot.avatar : ''
    const upload = avatar.startsWith('upload:') && image?.isFile()
    const mascot = avatar.match(/^mascot:([a-z0-9_-]+)$/i)?.[1]
    byFolder.set(folder, {
      folder,
      ...(typeof bot.name === 'string' && bot.name.trim() ? { name: bot.name.trim() } : {}),
      ...(upload ? { avatarUrl: '/api/bot-avatar?bot=' + encodeURIComponent(folder) + '&v=' + encodeURIComponent(String(image?.mtimeMs ?? '')) } : {}),
      mascotId: mascot || 'H1',
      color: typeof bot.avatarColor === 'string' ? bot.avatarColor : '',
      outfit: typeof bot.avatarOutfit === 'string' ? bot.avatarOutfit : '',
      ...(typeof bot.avatarRevision === 'string' || typeof bot.avatarRevision === 'number' ? { revision: bot.avatarRevision } : {})
    })
  }))
  return { knownFolders, byFolder }
}

type ObservedModel = { agent: string; model: string | null }

export function fallbackKernelCatalog(): KernelCatalog {
  return {
    syncedAt: 0,
    source: 'fallback',
    agents: [
      {
        id: 'claude',
        name: 'Claude',
        default: true,
        models: [
          {
            id: 'kk-gpt/deepseek-v4.1-flash-1017',
            label: 'DeepSeek V4.1 Flash',
            description: '高速检索与日常排障',
            isDefault: true,
            efforts: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' },
              { value: 'xhigh', label: 'Extra high' },
              { value: 'max', label: 'Max' }
            ]
          },
          {
            id: 'kk-gpt/gpt-6.2-sol',
            label: 'GPT-6.2 Sol',
            description: '均衡主力编码模型',
            isDefault: false,
            efforts: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' },
              { value: 'xhigh', label: 'Extra high' },
              { value: 'max', label: 'Max' }
            ]
          }
        ]
      },
      {
        id: 'codex',
        name: 'Codex',
        default: false,
        models: [
          {
            id: 'gpt-6.2-sol',
            label: 'GPT-6.2-Sol',
            description: '主力编码与后端/协议开发',
            isDefault: false,
            defaultEffort: 'medium',
            efforts: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' },
              { value: 'xhigh', label: 'Extra high' },
              { value: 'max', label: 'Max' },
              { value: 'ultra', label: 'Ultra' }
            ]
          },
          {
            id: 'gpt-6.3-astra',
            label: 'GPT-6.3-Astra',
            description: '高难度攻坚与架构设计',
            isDefault: false,
            defaultEffort: 'high',
            efforts: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' },
              { value: 'xhigh', label: 'Extra high' },
              { value: 'max', label: 'Max' },
              { value: 'ultra', label: 'Ultra' }
            ]
          },
          {
            id: 'kk-gpt/hy4flash-free',
            label: 'hy4flash-free',
            description: '轻脚本与批处理任务',
            isDefault: false,
            efforts: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' }
            ]
          }
        ]
      },
      {
        id: 'antigravity',
        name: 'Antigravity',
        default: false,
        models: [
          {
            id: 'gemini-4-neon',
            label: 'Gemini 4 Neon',
            description: '前端交互与 UI 视觉开发',
            isDefault: true,
            defaultEffort: 'high',
            efforts: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' },
              { value: 'xhigh', label: 'Extra' }
            ]
          },
          {
            id: 'gemini-4-carbon',
            label: 'Gemini 4 Carbon',
            description: '多模态与全局审校',
            isDefault: false,
            efforts: [
              { value: 'low', label: 'Low' },
              { value: 'medium', label: 'Medium' },
              { value: 'high', label: 'High' }
            ]
          }
        ]
      }
    ]
  }
}

export function resolveOrcaCli(): string {
  const fromEnv = env.ORCA_CLI_COMMAND?.trim()
  if (fromEnv) return fromEnv

  const binName = platform === 'win32' ? 'orca.exe' : 'orca'
  const nearExec = join(dirname(execPath), 'resources', 'bin', binName)
  if (existsSync(nearExec)) return nearExec

  const candidates: string[] = []
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
    candidates.push(join(localAppData, 'Programs', 'orca', 'resources', 'bin', 'orca.exe'))
    if (env.ProgramFiles) candidates.push(join(env.ProgramFiles, 'orca', 'resources', 'bin', 'orca.exe'))
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Orca.app/Contents/Resources/bin/orca')
    candidates.push(join(homedir(), 'Applications', 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'))
  } else {
    candidates.push('/usr/local/bin/orca', '/usr/bin/orca', join(homedir(), '.local', 'bin', 'orca'))
  }

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return 'orca'
}

export function parseCliJson(output: string): Record<string, unknown> {
  try {
    return asRecord(JSON.parse(output.replace(/^\uFEFF/, '')))
  } catch {
    // Some Orca launchers precede the final JSON envelope with diagnostic lines.
    for (const line of output.trim().split(/\r?\n/).reverse()) {
      try {
        const value = asRecord(JSON.parse(line))
        if ('ok' in value || 'error' in value) return value
      } catch { /* continue to the next line */ }
    }
    return {}
  }
}

function withDeadline<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Orca CLI 投递超时')), ms)
    timer.unref?.()
    const onAbort = () => { clearTimeout(timer); reject(new Error('Orca CLI 投递已取消')) }
    if (signal?.aborted) { clearTimeout(timer); onAbort(); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    promise.then(value => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); resolve(value) },
      error => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); reject(error) })
  })
}

function cliError(payload: Record<string, unknown>): string | undefined {
  const error = payload.error
  const message = typeof error === 'string' ? error : asRecord(error).message
  return typeof message === 'string' && message.trim() ? message.trim() : undefined
}

const cliFlights = new Map<string, Promise<Record<string, unknown>>>()
const cliTimeouts = new Map<string, number>()

export function runOrcaJson(cli: string, args: string[], timeoutMs = 12_000, signal?: AbortSignal): Promise<Record<string, unknown>> {
  if (signal?.aborted) return Promise.reject(new Error('Orca CLI 请求已取消'))
  // Repeated user commands must still execute independently.
  if (args[1] === 'send' || args.includes('--focus') || args[1] === 'activate') return executeOrcaJson(cli, args, timeoutMs, signal)
  const key = JSON.stringify([cli, ...args])
  const existing = cliFlights.get(key)
  if (existing) return existing
  if ((cliTimeouts.get(key) ?? 0) > Date.now()) return Promise.reject(new Error('Orca CLI 等待响应超时'))
  cliTimeouts.delete(key)
  const flight = executeOrcaJson(cli, args, timeoutMs, signal).catch(error => {
    if (error.message === 'Orca CLI 等待响应超时') {
      const now = Date.now()
      for (const [command, until] of cliTimeouts) if (until <= now) cliTimeouts.delete(command)
      cliTimeouts.set(key, now + 30_000)
    }
    throw error
  }).finally(() => { cliFlights.delete(key) })
  cliFlights.set(key, flight)
  return flight
}

function executeOrcaJson(cli: string, args: string[], timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const cliEnv = { ...env }
    delete cliEnv.ELECTRON_RUN_AS_NODE
    delete cliEnv.NODE_OPTIONS
    delete cliEnv.NODE_REPL_EXTERNAL_MODULE
    execFile(
      cli,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        env: cliEnv,
        signal
      },
      (error, stdout, stderr) => {
        const payload = parseCliJson(stdout)
        if (error || payload.ok === false) {
          const message = cliError(payload) ?? cliError(parseCliJson(stderr))
          if (message) {
            reject(new Error(message))
            return
          }
        }
        if (error) {
          const reason = signal?.aborted ? '请求已取消或超时' : error.killed ? '等待响应超时' : '进程执行失败'
          reject(new Error('Orca CLI ' + reason))
          return
        }
        if (!('result' in payload) || payload.ok === false) {
          reject(new Error('Orca CLI 未返回有效结果'))
          return
        }
        resolve(payload)
      }
    )
  })
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

function withRemoteWorktreeBots(worktrees: unknown[]): unknown[] {
  // An environment-scoped page omits the Bot name for worktrees attached to a local Bot home.
  const localBotHomes = new Map<string, string>()
  for (const item of worktrees) {
    const row = asRecord(item)
    const hostId = firstString(row.hostId)
    if (row.botHome !== true || (hostId && hostId !== 'local')) continue
    const id = firstString(row.worktreeId)
    const bot = firstString(row.bot, row.botName)
    if (id && bot) localBotHomes.set(id, bot)
  }
  return worktrees.map(item => {
    const row = asRecord(item)
    const hostId = firstString(row.hostId)
    if (!hostId || hostId === 'local' || firstString(row.bot, row.botName)) return item
    const parent = asRecord(asRecord(row.crossStoreParent).parent)
    const workspaceKey = firstString(parent.workspaceKey)
    const bot = parent.botOwned === true && workspaceKey ? localBotHomes.get(workspaceKey) : undefined
    return bot ? { ...row, bot } : item
  })
}

export async function readBoardWorktreePs(cli: string, signal: AbortSignal, execute = runOrcaJson): Promise<unknown> {
  const args = ['worktree', 'ps', '--limit', '300', '--json']
  const result = asRecord((await execute(cli, args, 8_000, signal)).result)
  const scope = asRecord(result.hostScope)
  const omitted = Array.isArray(scope.omittedHostIds) ? scope.omittedHostIds : []
  const omittedSelectors = Array.isArray(scope.omittedHostSelectors) ? scope.omittedHostSelectors : []
  const runtimePrefix = 'runtime:'
  const runtimes = [...new Set([...omitted, ...omittedSelectors.map(item => asRecord(item).hostId)])].filter((id): id is string =>
    typeof id === 'string' && id.startsWith(runtimePrefix) && id.length > runtimePrefix.length)
  if (!Array.isArray(result.worktrees)) return result
  if (!runtimes.length) return { ...result, worktrees: withRemoteWorktreeBots(result.worktrees) }

  // The remote runtime describes its own machine as local. Use the saved environment ID from the caller's scope.
  const pages = await Promise.allSettled(runtimes.map(async runtimeId => {
    const remote = asRecord((await execute(cli, [...args, '--environment', runtimeId.slice(runtimePrefix.length)], 8_000, signal)).result)
    const remoteScope = asRecord(remote.hostScope)
    const qualify = (id: unknown) => typeof id !== 'string' || !id || id === 'local' ? runtimeId : id
    return {
      hostIds: Array.isArray(remoteScope.hostIds) ? remoteScope.hostIds.map(qualify) : [],
      worktrees: Array.isArray(remote.worktrees) ? remote.worktrees.map(item => {
        const row = asRecord(item)
        return { ...row, hostId: qualify(row.hostId) }
      }) : []
    }
  }))
  const hostIds = new Set(Array.isArray(scope.hostIds) ? scope.hostIds : [])
  const worktrees = [...result.worktrees]
  for (const page of pages) {
    if (page.status !== 'fulfilled') continue
    for (const id of page.value.hostIds) hostIds.add(id)
    for (const row of page.value.worktrees) {
      hostIds.add(row.hostId)
      worktrees.push(row)
    }
  }
  return {
    worktrees: withRemoteWorktreeBots(worktrees),
    hostScope: {
      hostIds: [...hostIds],
      omittedHostIds: omitted.filter(id => !hostIds.has(id)),
      omittedHostSelectors: omittedSelectors.filter(item => !hostIds.has(asRecord(item).hostId))
    }
  }
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

export function parseWorktreePsAgents(payload: unknown): WorktreeAgentInfo[] {
  const root = asRecord(asRecord(payload).result ?? payload)
  const records = Array.isArray(root.items) ? root.items : Array.isArray(root.worktrees) ? root.worktrees : Array.isArray(root.agents) ? [root] : []
  const output: WorktreeAgentInfo[] = []
  for (const item of records) {
    const worktree = asRecord(item)
    const workspace = asRecord(worktree.workspace)
    const workspacePath = firstString(worktree.path, worktree.workspacePath, workspace.path)
    const workspaceLabel = firstString(worktree.displayName, workspace.name, worktree.workspace, workspacePath)
    const hostId = firstString(worktree.hostId, workspace.hostId, root.hostId)
    const workspaceId = firstString(worktree.workspaceId, worktree.worktreeId, workspace.id)
    const agents = Array.isArray(worktree.agents) ? worktree.agents : []
    for (const raw of agents) {
      const agent = asRecord(raw)
      const paneKey = firstString(agent.paneKey, worktree.paneKey)
      const sessionId = firstString(agent.sessionId)
      const orcaSessionId = firstString(agent.orcaSessionId) ?? extractOrcaSessionIdFromPaneKey(paneKey) ?? sessionId
      if (!orcaSessionId) continue
      const rawState = typeof agent.state === 'string' ? agent.state : 'done'
      const state = rawState === 'working' || rawState === 'blocked' || rawState === 'waiting' || rawState === 'done' ? rawState : 'done'
      const terminalId = firstString(agent.terminalId) ?? (typeof agent.address === 'string' && agent.address.startsWith('term_') ? agent.address : null)
      const kind = agent.kind === 'terminal' || (!orcaSessionId && Boolean(terminalId)) || (agent.kind !== 'chat' && terminalId && !String(paneKey ?? '').startsWith('structured-agent-session-')) ? 'terminal' : 'chat'
      const places = Array.isArray(agent.places) ? agent.places : Array.isArray(worktree.places) ? worktree.places : undefined
      const placementCount = places?.length ?? (hostId && hostId !== 'local' && kind === 'chat' ? 0 : undefined)
      output.push({
        orcaSessionId,
        nativeId: firstString(agent.nativeId) ?? (sessionId !== orcaSessionId ? sessionId ?? undefined : undefined),
        hostId,
        workspaceId,
        kind,
        agent: firstString(agent.agentType, agent.agent) ?? 'unknown',
        state,
        worktreeId: workspaceId,
        workspace: firstString(agent.workspace, workspaceLabel),
        ...(workspacePath ? { workspacePath } : {}),
        paneKey,
        terminalId,
        title: firstString(agent.displayName, agent.title, agent.conversationName, agent.taskTitle),
        updatedAt: typeof agent.updatedAt === 'number' && Number.isFinite(agent.updatedAt) ? agent.updatedAt
          : typeof agent.stateStartedAt === 'number' && Number.isFinite(agent.stateStartedAt) ? agent.stateStartedAt : 0,
        ...(placementCount !== undefined ? { placementCount } : {})
      })
    }
  }
  return output
}

function parseEfforts(raw: unknown): KernelEffort[] {
  if (!Array.isArray(raw)) return []
  const list: KernelEffort[] = []
  for (const item of raw) {
    if (typeof item === 'string' && item.trim()) {
      const value = item.trim()
      list.push({ value, label: value })
      continue
    }
    const obj = asRecord(item)
    const value = typeof obj.value === 'string' ? obj.value.trim() : ''
    if (!value) continue
    list.push({
      value,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : value,
      ...(typeof obj.description === 'string' ? { description: obj.description } : {})
    })
  }
  return list
}

function parseModels(raw: unknown): KernelModel[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const models: KernelModel[] = []
  for (const item of raw) {
    const obj = asRecord(item)
    const id = typeof obj.id === 'string' ? obj.id : ''
    if (!id.trim() || seen.has(id)) continue
    seen.add(id)
    models.push({
      id,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : id,
      ...(typeof obj.description === 'string' ? { description: obj.description } : {}),
      isDefault: Boolean(obj.isDefault),
      efforts: parseEfforts(obj.efforts),
      ...(typeof obj.defaultEffort === 'string' ? { defaultEffort: obj.defaultEffort } : {}),
      ...(typeof obj.resolvedModel === 'string' ? { resolvedModel: obj.resolvedModel } : {})
    })
  }
  return models
}

const agentNames = new Map([['claude', 'Claude'], ['codex', 'Codex'], ['antigravity', 'Antigravity'], ['dsh', 'DeepSeek Harness']])

function catalogAgent(id: string, models: KernelModel[], name?: string, isDefault = false): KernelAgent {
  return { id, name: name || agentNames.get(id) || id, default: isDefault, models }
}

export function mergeKernelAgents(...sources: (readonly KernelAgent[])[]): KernelAgent[] {
  const agents = new Map<string, KernelAgent>()
  for (const source of sources) {
    for (const agent of source) {
      const key = agent.id.toLowerCase()
      const previous = agents.get(key)
      const models = new Map((previous?.models ?? []).map(model => [model.id.toLowerCase(), model]))
      for (const model of agent.models) {
        const modelKey = model.id.toLowerCase()
        const existing = models.get(modelKey)
        const defaultEffort = model.defaultEffort ?? existing?.defaultEffort
        models.set(modelKey, existing ? {
          ...model,
          efforts: model.efforts.length ? model.efforts : existing.efforts,
          ...(defaultEffort !== undefined ? { defaultEffort } : {})
        } : model)
      }
      agents.set(key, {
        ...agent,
        models: [...models.values()]
      })
    }
  }
  return [...agents.values()]
}

export function catalogFromSessions(sessions: ObservedModel[]): KernelAgent[] {
  const modelsByAgent = new Map<string, Map<string, KernelModel>>()
  for (const { agent, model } of sessions) {
    if (!agent || agent === 'unknown' || !model?.trim()) continue
    const id = agent.toLowerCase()
    const modelId = model.trim()
    const models = modelsByAgent.get(id) ?? new Map<string, KernelModel>()
    models.set(modelId.toLowerCase(), { id: modelId, label: modelId, isDefault: false, efforts: [] })
    modelsByAgent.set(id, models)
  }
  return [...modelsByAgent].map(([id, models]) => catalogAgent(id, [...models.values()]))
}

async function readJsonFile(file: string): Promise<Record<string, unknown>> {
  try {
    return asRecord(JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')))
  } catch {
    return {}
  }
}

function readOrchestrationDatabase<T>(
  orcaDataDir: string | undefined,
  read: (database: DatabaseSync) => T,
  fallback: T
): T {
  const dataDir = orcaDataDir ?? (env.ORCA_USER_DATA_PATH || (env.APPDATA && join(env.APPDATA, 'orca')))
  if (!dataDir) return fallback
  try {
    const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined
    if (!sqlite) return fallback
    const database = new sqlite.DatabaseSync(join(dataDir, 'orchestration.db'), { readOnly: true })
    try {
      return read(database)
    } finally {
      database.close()
    }
  } catch {
    return fallback
  }
}

function workerIdentity(originRef: unknown, creatorSessionId: unknown, botCreator: boolean): TerminalIdentity {
  const kind = botCreator || (typeof originRef === 'string' && originRef.startsWith('bot-item:'))
    ? 'bot_worker' : 'harness_worker'
  return { kind, ...(typeof creatorSessionId === 'string' ? { creatorSessionId } : {}) }
}

const scopeIndexCache = new Map<string, { fingerprint: string; expires: number; index: InjectionScopeIndex }>()
const botFoldersCache = new Map<string, { fingerprint: string; folders: Map<string, { name: unknown; path: string }> }>()

function statStampSync(path: string): string {
  try {
    const info = statSync(path)
    return `${info.mtimeMs}:${info.size}:${info.ctimeMs}`
  } catch {
    return 'missing'
  }
}

export function sqliteFingerprint(dbPath: string): string {
  return `${statStampSync(dbPath)}|${statStampSync(`${dbPath}-wal`)}`
}

export function readInjectionScopeIndex(orcaDataDir?: string, options?: { force?: boolean }): InjectionScopeIndex {
  const dataDir = orcaDataDir ?? (env.ORCA_USER_DATA_PATH || (env.APPDATA && join(env.APPDATA, 'orca')))
  if (!dataDir) return { byTerminal: new Map(), botSessionIds: new Set() }

  const dbPath = join(dataDir, 'orchestration.db')
  const fp = sqliteFingerprint(dbPath)
  const cached = scopeIndexCache.get(dataDir)
  if (!options?.force && cached && cached.expires > Date.now() && cached.fingerprint === fp) {
    return {
      byTerminal: new Map(cached.index.byTerminal),
      botSessionIds: new Set(cached.index.botSessionIds)
    }
  }
  if (!options?.force && fp === 'missing|missing') {
    return { byTerminal: new Map(), botSessionIds: new Set() }
  }

  const fallbackIndex: InjectionScopeIndex = { byTerminal: new Map(), botSessionIds: new Set() }
  const fresh = readOrchestrationDatabase(dataDir, database => {
    const botSessionIds = new Set<string>()
    const byTerminal = new Map<string, TerminalIdentity>()
    for (const { session_id } of database.prepare('SELECT session_id FROM bot_conversation_acts_for').iterate()) {
      if (typeof session_id !== 'string' || !session_id) continue
      botSessionIds.add(session_id)
      byTerminal.set(`orca_session_id:${session_id}`, { kind: 'bot' })
    }

    const dispatches = new Map<string, { identity: TerminalIdentity; rank: number }>()
    const terminals = new Map<string, { identity: TerminalIdentity; rank: number }>()
    const linkTerminal = (handle: unknown, dispatchId: unknown) => {
      if (typeof handle !== 'string' || !handle || typeof dispatchId !== 'string') return
      const dispatch = dispatches.get(dispatchId)
      const previous = terminals.get(handle)
      if (dispatch && (!previous || dispatch.rank < previous.rank)) terminals.set(handle, dispatch)
    }

    for (const row of database.prepare(`
      SELECT id, assignee_handle, assignee_pane_key, assignee_orca_session_id, creator_orca_session_id, origin_ref, created_at
      FROM dispatch_contexts ORDER BY created_at DESC, id DESC
    `).iterate()) {
      if (typeof row.id !== 'string') continue
      const creator = row.creator_orca_session_id
      const identity = workerIdentity(row.origin_ref, creator, typeof creator === 'string' && botSessionIds.has(creator))
      dispatches.set(row.id, { identity, rank: dispatches.size })
      linkTerminal(row.assignee_handle, row.id)
    }
    // Bound setup and helper shells are deliberately excluded from main agent identity.
    for (const row of database.prepare(`
      SELECT terminal_handle, owner_dispatch_id, origin_dispatch_id
      FROM worker_terminal_resources WHERE terminal_handle IS NOT NULL
    `).iterate()) {
      linkTerminal(row.terminal_handle, row.owner_dispatch_id ?? row.origin_dispatch_id)
    }
    for (const row of database.prepare(`
      SELECT dispatch_id, agent_terminal_handle FROM worker_dispatches WHERE agent_terminal_handle IS NOT NULL
    `).iterate()) {
      linkTerminal(row.agent_terminal_handle, row.dispatch_id)
    }
    for (const [handle, { identity }] of terminals) byTerminal.set(handle, identity)
    return { byTerminal, botSessionIds }
  }, fallbackIndex)

  if (scopeIndexCache.size >= 16 && !scopeIndexCache.has(dataDir)) {
    const oldest = scopeIndexCache.keys().next().value
    if (oldest !== undefined) scopeIndexCache.delete(oldest)
  }
  if (fresh !== fallbackIndex) scopeIndexCache.set(dataDir, { fingerprint: fp, expires: Date.now() + 5000, index: fresh })
  return {
    byTerminal: new Map(fresh.byTerminal),
    botSessionIds: new Set(fresh.botSessionIds)
  }
}

export function lookupTerminalIdentitySync(terminalId: string, orcaDataDir?: string): TerminalIdentity {
  const unknown: TerminalIdentity = { kind: 'unknown' }
  if (!terminalId) return unknown
  return readOrchestrationDatabase(orcaDataDir, database => {
    const dispatch = database.prepare(`
      WITH matches(id) AS (
        SELECT id FROM dispatch_contexts WHERE assignee_handle = ?
        UNION ALL
        SELECT COALESCE(owner_dispatch_id, origin_dispatch_id) FROM worker_terminal_resources WHERE terminal_handle = ?
        UNION ALL
        SELECT dispatch_id FROM worker_dispatches WHERE agent_terminal_handle = ?
      )
      SELECT d.origin_ref, d.creator_orca_session_id, EXISTS (
        SELECT 1 FROM bot_conversation_acts_for b WHERE b.session_id = d.creator_orca_session_id
      ) AS bot_creator
      FROM matches JOIN dispatch_contexts d ON d.id = matches.id
      ORDER BY d.created_at DESC, d.id DESC LIMIT 1
    `).get(terminalId, terminalId, terminalId)
    if (dispatch) {
      return workerIdentity(dispatch.origin_ref, dispatch.creator_orca_session_id, dispatch.bot_creator === 1)
    }
    const prefix = 'orca_session_id:'
    if (terminalId.startsWith(prefix) && database.prepare(
      'SELECT 1 FROM bot_conversation_acts_for WHERE session_id = ?'
    ).get(terminalId.slice(prefix.length))) return { kind: 'bot' }
    return unknown
  }, unknown)
}

export async function readLocalCatalogFast(
  cached: KernelCatalog | null = null,
  _sessions: ObservedModel[] = [],
  _home = homedir()
): Promise<KernelCatalog> {
  return cached?.catalogVersion === LIVE_KERNEL_CATALOG_VERSION && Array.isArray(cached.agents)
    ? { ...cached, source: cached.source || 'local', catalogVersion: LIVE_KERNEL_CATALOG_VERSION }
    : { agents: [], syncedAt: 0, source: 'local', catalogVersion: LIVE_KERNEL_CATALOG_VERSION }
}

export function normalizeCatalog(raw: unknown): KernelCatalog | null {
  const catalog = asRecord(raw)
  if (catalog.catalogVersion !== LIVE_KERNEL_CATALOG_VERSION || !Array.isArray(catalog.agents)) return null
  const agents = parseInstalledAgents({ result: { agents: catalog.agents } })
  const models = new Map(catalog.agents.map(asRecord).map(agent => [agent.id, parseModels(agent.models)]))
  return {
    agents: agents.map(agent => ({ ...agent, models: models.get(agent.id) ?? [] })),
    syncedAt: typeof catalog.syncedAt === 'number' && Number.isFinite(catalog.syncedAt) ? catalog.syncedAt : 0,
    source: catalog.source === 'live' || catalog.source === 'cache' || catalog.source === 'fallback' || catalog.source === 'local'
      ? catalog.source
      : 'local',
    catalogVersion: LIVE_KERNEL_CATALOG_VERSION,
    ...(typeof catalog.error === 'string' ? { error: catalog.error } : {})
  }
}

export function parseInstalledAgents(payload: unknown): { id: string; name: string; default: boolean }[] {
  const root = asRecord(payload)
  const result = asRecord(root.result)
  const rawAgents = Array.isArray(result.agents) ? result.agents : []
  const list: { id: string; name: string; default: boolean }[] = []
  for (const item of rawAgents) {
    const obj = asRecord(item)
    const id = typeof obj.id === 'string' ? obj.id.trim() : ''
    if (!id) continue
    list.push({
      id,
      name: typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : id,
      default: Boolean(obj.default)
    })
  }
  return list
}

export function parseAgentModelsPayload(payload: unknown): KernelModel[] {
  const root = asRecord(payload)
  const result = asRecord(root.result)
  return parseModels(result.models)
}

export function parseLiveAgentsPayload(payload: unknown): LiveAgentInfo[] {
  const root = asRecord(payload)
  const result = asRecord(root.result)
  const rawAgents = Array.isArray(result.agents) ? result.agents : []
  const out: LiveAgentInfo[] = []
  for (const item of rawAgents) {
    const obj = asRecord(item)
    const orcaSessionId = typeof obj.orcaSessionId === 'string' ? obj.orcaSessionId.trim() : ''
    if (!orcaSessionId) continue
    const rawState = typeof obj.state === 'string' ? obj.state : 'done'
    const state = rawState === 'working' || rawState === 'blocked' || rawState === 'waiting' || rawState === 'done'
      ? rawState : 'done'
    const rawKind = typeof obj.kind === 'string' ? obj.kind : 'chat'
    out.push({
      orcaSessionId,
      hostId: typeof obj.hostId === 'string' ? obj.hostId : null,
      workspaceId: typeof obj.workspaceId === 'string' ? obj.workspaceId : (typeof obj.worktreeId === 'string' ? obj.worktreeId : null),
      kind: rawKind === 'terminal' ? 'terminal' : 'chat',
      agent: typeof obj.agent === 'string' ? obj.agent : 'unknown',
      state,
      worktreeId: typeof obj.worktreeId === 'string' ? obj.worktreeId : null,
      workspace: typeof obj.workspace === 'string' ? obj.workspace : null,
      paneKey: typeof obj.paneKey === 'string' ? obj.paneKey : null,
      terminalId: typeof obj.terminalId === 'string' ? obj.terminalId : null,
      title: typeof obj.title === 'string' ? obj.title : null,
      updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0,
      ...(Array.isArray(obj.places) ? { placementCount: obj.places.length } : {})
    })
  }
  return out
}

async function readBotFolders(home: string): Promise<Map<string, { name: unknown; path: string }>> {
  const root = join(home, '.orca', 'bots')
  const rootStat = await stat(root).catch(() => undefined)
  if (!rootStat?.isDirectory()) {
    botFoldersCache.delete(home)
    return new Map()
  }
  const dirs = (await readdir(root, { withFileTypes: true }).catch(() => []) as Dirent[]).filter((dir: Dirent) => dir.isDirectory())
  dirs.sort((a: Dirent, b: Dirent) => a.name.localeCompare(b.name))
  const stamps = await Promise.all(dirs.map(async (dir: Dirent) => {
    const file = join(root, dir.name, 'bot.json')
    const s = await stat(file).catch(() => undefined)
    return `${dir.name}:${s ? `${s.mtimeMs}:${s.size}` : 'missing'}`
  }))
  const fingerprint = `${rootStat.mtimeMs}|${stamps.join('|')}`
  const cached = botFoldersCache.get(home)
  if (cached && cached.fingerprint === fingerprint) {
    return new Map(cached.folders)
  }

  const folders = new Map<string, { name: unknown; path: string }>()
  await Promise.all(dirs.map(async (dir: Dirent) => {
    const path = join(root, dir.name)
    const bot = await readJsonFile(join(path, 'bot.json'))
    if (typeof bot.id === 'string') folders.set(bot.id, { name: bot.name, path })
  }))
  if (botFoldersCache.size >= 8 && !botFoldersCache.has(home)) {
    const oldest = botFoldersCache.keys().next().value
    if (oldest !== undefined) botFoldersCache.delete(oldest)
  }
  botFoldersCache.set(home, { fingerprint, folders })
  return new Map(folders)
}

function botResult(payload: unknown): Record<string, unknown> {
  const envelope = asRecord(payload)
  if (envelope.ok === false) throw new Error(cliError(envelope) ?? 'Orca 未接受 Bot 请求')
  return asRecord(envelope.result)
}

export function createKernelBridge(deps: KernelDeps = {}): KernelBridge {
  const now = deps.now ?? Date.now
  const execute = deps.execJson ?? runOrcaJson
  const runLocal = (args: string[], signal?: AbortSignal) =>
    execute(resolveOrcaCli(), [...args, '--environment', 'local', '--json'], 8_000, signal)
  const execBotList = deps.execBotList ?? (signal => runLocal(['bot', 'list'], signal))
  const execBotChats = deps.execBotChats ?? ((bot, signal) => runLocal(['bot', 'chats', '--bot', bot], signal))
  const execBotChatsOpen = deps.execBotChatsOpen ?? ((id, bot, signal) =>
    runLocal(['bot', 'chats', 'open', id, '--bot', bot, '--focus'], signal))
  let nextBotReadAt = -Infinity
  let botChats = new Map<string, BotChatInfo>()
  let botRead: Promise<Map<string, BotChatInfo>> | undefined

  return {
    resolveCli: resolveOrcaCli,
    readLocalCatalogFast,
    readInjectionScopeIndex,
    lookupTerminalIdentitySync,
    async fetchCatalog(base, signal, onProgress): Promise<KernelCatalog> {
      const cli = resolveOrcaCli()
      const budget = AbortSignal.timeout(45_000)
      const deadline = signal ? AbortSignal.any([signal, budget]) : budget
      const agents = new Map<string, KernelAgent>()
      const failures: string[] = []
      const snapshot = (settled: boolean): KernelCatalog => ({
        agents: [...agents.values()],
        syncedAt: Date.now(),
        source: settled && !failures.length ? 'live' : 'cache',
        catalogVersion: LIVE_KERNEL_CATALOG_VERSION,
        ...(failures.length ? { error: '客户端模型探测失败：' + failures.join('；') } : {})
      })
      try {
        const installedPayload = await runOrcaJson(cli, ['agent', 'installed', '--environment', 'local', '--json'], 10_000, deadline)
        if (!Array.isArray(asRecord(installedPayload.result).agents)) throw new Error('已安装客户端响应格式无效')
        const installed = parseInstalledAgents(installedPayload)
        await Promise.allSettled(
          installed.map(async agent => {
            try {
              const payload = await runOrcaJson(
                cli,
                ['agent', 'models', '--agent', agent.id, '--environment', 'local', '--json'],
                12_000,
                deadline
              )
              if (!Array.isArray(asRecord(payload.result).models)) throw new Error('模型响应格式无效')
              agents.set(agent.id, catalogAgent(agent.id, parseAgentModelsPayload(payload), agent.name, agent.default))
            } catch (error) {
              const previous = base.catalogVersion === LIVE_KERNEL_CATALOG_VERSION
                ? base.agents.find(item => item.id === agent.id)
                : undefined
              if (previous) agents.set(agent.id, previous)
              failures.push(agent.name + ' (' + agent.id + ') · ' + (error instanceof Error ? error.message : '模型同步失败'))
            }
            if (!deadline.aborted) onProgress?.(snapshot(false))
          })
        )
      } catch (error) {
        failures.push('已安装客户端列表 · ' + (error instanceof Error ? error.message : '本机模型同步失败'))
        return { agents: [], syncedAt: Date.now(), source: 'cache', catalogVersion: LIVE_KERNEL_CATALOG_VERSION, error: failures.join('；') }
      }
      return snapshot(true)
    },
    async listLiveAgents(signal?: AbortSignal, environment = 'local'): Promise<LiveAgentInfo[]> {
      const cli = resolveOrcaCli()
      try {
        const payload = await runOrcaJson(cli, ['agent', 'list', '--environment', environment, '--json'], 8_000, signal)
        return parseLiveAgentsPayload(payload)
      } catch {
        return []
      }
    },
    async listBotChats(signal): Promise<Map<string, BotChatInfo>> {
      if (botRead) return botRead
      if (now() < nextBotReadAt || signal?.aborted) return botChats
      nextBotReadAt = now() + 60_000
      botRead = (async () => {
        const [payload, folders] = await Promise.all([execBotList(signal), readBotFolders(deps.botHome ?? homedir())])
        const { bots } = botResult(payload)
        if (!Array.isArray(bots)) return botChats
        const next = new Map<string, BotChatInfo>()
        await Promise.all(bots.map(async value => {
          const bot = asRecord(value)
          if (typeof bot.name !== 'string' || !bot.name.trim()) return
          const botName = bot.name
          try {
            const { chats } = botResult(await execBotChats(botName, signal))
            if (!Array.isArray(chats)) throw new Error('Bot 对话响应格式无效')
            const folder = typeof bot.id === 'string' ? folders.get(bot.id) : undefined
            const workspacePath = folder?.name === botName ? folder.path : undefined
            for (const value of chats) {
              const chat = asRecord(value)
              if (typeof chat.id !== 'string' || !chat.id.trim()) continue
              next.set(chat.id, {
                botName,
                title: typeof chat.title === 'string' ? chat.title : '',
                closed: chat.closed !== false,
                home: chat.home === true,
                ...(typeof bot.agent === 'string' ? { agent: bot.agent } : {}),
                ...(workspacePath ? { workspacePath } : {})
              })
            }
          } catch {
            for (const [id, chat] of botChats) {
              if (chat.botName === botName) next.set(id, chat)
            }
          }
        }))
        if (!signal?.aborted) botChats = next
        return botChats
      })().catch(() => botChats).finally(() => { botRead = undefined })
      return botRead
    },
    async botChatsOpen(orcaSessionId, botName, signal) {
      try {
        botResult(await execBotChatsOpen(orcaSessionId, botName, signal))
        return { ok: true, detail: '已聚焦 Bot 对话' }
      } catch (error) {
        return { ok: false, detail: error instanceof Error ? error.message : '无法聚焦 Bot 对话' }
      }
    },
    async sendChatMessage(orcaSessionId: string, text: string, signal?: AbortSignal, environment = 'local'): Promise<{ ok: boolean; detail: string }> {
      const cli = resolveOrcaCli()
      const target = orcaSessionId.startsWith('orca_session_id:') ? orcaSessionId : `orca_session_id:${orcaSessionId}`
      try {
        const payload = await withDeadline(execute(cli, ['agent', 'send', target, text, '--environment', environment, '--json'], 12_000, signal), 15_000, signal)
        if (payload.ok === false) return { ok: false, detail: cliError(payload) ?? 'Orca 未接受压缩指令' }
        return { ok: true, detail: '已提交压缩指令，忙碌时在当前轮结束后执行' }
      } catch (err) {
        return { ok: false, detail: err instanceof Error ? err.message : String(err) }
      }
    },
    async sendTerminalMessage(terminalId: string, text: string, signal?: AbortSignal, environment = 'local'): Promise<{ ok: boolean; detail: string }> {
      const cli = resolveOrcaCli()
      try {
        const args = ['terminal', 'send', '--terminal', terminalId, '--text', text, '--enter', '--environment', environment, '--json']
        const payload = await withDeadline(execute(cli, args, 15_000, signal), 18_000, signal)
        if (payload.ok === false) return { ok: false, detail: cliError(payload) ?? 'Orca 终端未接受输入' }
        const send = asRecord(asRecord(payload.result).send)
        if (send.accepted === false) return { ok: false, detail: '远程终端未接受输入' }
        return { ok: true, detail: '已通过 Orca CLI 向目标终端下发 /compact' }
      } catch (err) {
        return { ok: false, detail: err instanceof Error ? err.message : String(err) }
      }
    }
  }
}
