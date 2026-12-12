import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { env, execPath, platform } from 'node:process'
import type { LiveAgentInfo } from './audit'
import type { KernelAgent, KernelCatalog, KernelEffort, KernelModel } from './protocol'

export type KernelBridge = {
  resolveCli(): string
  fetchCatalog(signal?: AbortSignal): Promise<KernelCatalog>
  listLiveAgents(signal?: AbortSignal): Promise<LiveAgentInfo[]>
  sendChatMessage(orcaSessionId: string, text: string, signal?: AbortSignal): Promise<{ ok: boolean; detail: string }>
}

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

function runOrcaJson(cli: string, args: string[], timeoutMs = 12_000, signal?: AbortSignal): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('aborted'))
      return
    }
    const child = execFile(
      cli,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        encoding: 'utf8',
        signal
      },
      (error, stdout, stderr) => {
        const text = (stdout || '').trim()
        if (text) {
          try {
            const parsed = JSON.parse(text) as Record<string, unknown>
            resolve(parsed)
            return
          } catch {
            // fall through to error handling
          }
        }
        if (error) {
          reject(new Error((stderr || error.message || 'Orca CLI 执行失败').trim()))
          return
        }
        reject(new Error('Orca CLI 返回空响应'))
      }
    )
    child.on('error', err => reject(err))
  })
}

function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
}

function parseEfforts(raw: unknown): KernelEffort[] {
  if (!Array.isArray(raw)) return []
  const list: KernelEffort[] = []
  for (const item of raw) {
    const obj = asRecord(item)
    const value = typeof obj.value === 'string' ? obj.value.trim() : ''
    if (!value) continue
    list.push({
      value,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : value,
      description: typeof obj.description === 'string' ? obj.description : undefined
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
    const id = typeof obj.id === 'string' ? obj.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    models.push({
      id,
      label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim() : id,
      description: typeof obj.description === 'string' ? obj.description : undefined,
      isDefault: Boolean(obj.isDefault),
      efforts: parseEfforts(obj.efforts),
      defaultEffort: typeof obj.defaultEffort === 'string' ? obj.defaultEffort : undefined
    })
  }
  return models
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
      kind: rawKind === 'terminal' ? 'terminal' : 'chat',
      agent: typeof obj.agent === 'string' ? obj.agent : 'unknown',
      state,
      worktreeId: typeof obj.worktreeId === 'string' ? obj.worktreeId : null,
      workspace: typeof obj.workspace === 'string' ? obj.workspace : null,
      paneKey: typeof obj.paneKey === 'string' ? obj.paneKey : null,
      terminalId: typeof obj.terminalId === 'string' ? obj.terminalId : null,
      title: typeof obj.title === 'string' ? obj.title : null,
      updatedAt: typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt) ? obj.updatedAt : 0
    })
  }
  return out
}

export function createKernelBridge(): KernelBridge {
  return {
    resolveCli: resolveOrcaCli,
    async fetchCatalog(signal?: AbortSignal): Promise<KernelCatalog> {
      const cli = resolveOrcaCli()
      try {
        const installedPayload = await runOrcaJson(cli, ['agent', 'installed', '--environment', 'local', '--json'], 10_000, signal)
        const installed = parseInstalledAgents(installedPayload)
        if (!installed.length) {
          return { ...fallbackKernelCatalog(), syncedAt: Date.now(), error: '未发现已安装的本机客户端，已回退默认模型表' }
        }
        const settled = await Promise.allSettled(
          installed.map(async agent => {
            const modelsPayload = await runOrcaJson(
              cli,
              ['agent', 'models', '--environment', 'local', '--agent', agent.id, '--json'],
              12_000,
              signal
            )
            return {
              ...agent,
              models: parseAgentModelsPayload(modelsPayload)
            } satisfies KernelAgent
          })
        )
        const agents: KernelAgent[] = installed.map((agent, index) => {
          const item = settled[index]
          return item.status === 'fulfilled' ? item.value : { ...agent, models: [] }
        })
        return {
          agents,
          syncedAt: Date.now(),
          source: 'live'
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        return {
          ...fallbackKernelCatalog(),
          syncedAt: Date.now(),
          source: 'fallback',
          error: message
        }
      }
    },
    async listLiveAgents(signal?: AbortSignal): Promise<LiveAgentInfo[]> {
      const cli = resolveOrcaCli()
      try {
        const payload = await runOrcaJson(cli, ['agent', 'list', '--environment', 'local', '--json'], 8_000, signal)
        return parseLiveAgentsPayload(payload)
      } catch {
        return []
      }
    },
    async sendChatMessage(orcaSessionId: string, text: string, signal?: AbortSignal): Promise<{ ok: boolean; detail: string }> {
      const cli = resolveOrcaCli()
      const target = orcaSessionId.startsWith('orca_session_id:') ? orcaSessionId : `orca_session_id:${orcaSessionId}`
      try {
        const payload = await runOrcaJson(cli, ['agent', 'send', target, text, '--environment', 'local', '--json'], 12_000, signal)
        const ok = payload.ok !== false
        if (!ok) {
          const errObj = asRecord(payload.error)
          const msg = typeof errObj.message === 'string' ? errObj.message : '发送未获内核接受'
          return { ok: false, detail: msg }
        }
        return { ok: true, detail: `已通过 Chat 通道投递 ${text}` }
      } catch (err) {
        return { ok: false, detail: err instanceof Error ? err.message : String(err) }
      }
    }
  }
}
