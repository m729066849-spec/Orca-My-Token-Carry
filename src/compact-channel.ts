import type { SessionRow } from './protocol'
import { compactAgent } from './compact-rules'

type Target = Pick<SessionRow, 'agent' | 'liveKind' | 'botName' | 'terminalId' | 'orcaSessionId'> & { hostId?: string | null; environment?: string | null }

function runtimeEnvironmentId(hostId: string | null | undefined): string | undefined {
  return hostId?.startsWith('runtime:') ? defaultEnvironmentForHost(hostId) : undefined
}

function defaultEnvironmentForHost(hostId: string | null | undefined): string | undefined {
  if (!hostId || hostId === 'local') return undefined
  if (hostId.startsWith('runtime:')) {
    const raw = hostId.slice('runtime:'.length)
    try { return decodeURIComponent(raw) || raw } catch { return raw }
  }
  return undefined
}

export function planCompact(
  { agent, liveKind, botName, terminalId, orcaSessionId, hostId, environment: targetEnvironment }: Target,
  options?: { environment?: string }
) {
  const client = compactAgent(agent)
  const remote = Boolean(hostId && hostId !== 'local')
  const environment = options?.environment ?? targetEnvironment ?? defaultEnvironmentForHost(hostId)

  if (!remote && liveKind === 'terminal' && terminalId && !botName) {
    return { transport: 'terminal', terminalId, text: '/compact', enter: true } as const
  }
  if (remote) {
    // Remote terminal handles belong to the remote runtime: deliver via `orca terminal send --environment`.
    if ((liveKind === 'terminal' || (liveKind !== 'chat' && terminalId)) && terminalId && !botName && !String(terminalId).startsWith('orca_session_id:')) {
      return {
        transport: 'remote_terminal',
        terminalId,
        ...(environment ? { environment } : {}),
        text: '/compact',
        enter: true
      } as const
    }
    // Remote chat sessions (or an Orca session id without a terminal handle): `orca agent send`.
    if ((environment || runtimeEnvironmentId(hostId)) && (client || liveKind === 'chat') && orcaSessionId) {
      return {
        transport: 'chat',
        target: 'orca_session_id:' + orcaSessionId,
        now: false,
        ...(environment ? { environment } : {}),
        text: '/compact'
      } as const
    }
    return {
      transport: 'assist_copy_and_open',
      copyText: '/compact',
      reason: !environment
        ? '未找到该远端主机对应的已配对 Orca 环境（--environment），无法通过 CLI 后台投递；请复制 /compact 后跳转执行'
        : '远端会话缺少可用于 Orca CLI 投递的会话或终端句柄，请复制 /compact 后在远端手动执行'
    } as const
  }
  if ((client === 'claude' || client === 'antigravity') && orcaSessionId) {
    return {
      transport: 'chat',
      target: 'orca_session_id:' + orcaSessionId,
      now: false,
      text: '/compact'
    } as const
  }
  return {
    transport: 'assist_copy_and_open',
    copyText: '/compact',
    reason: 'Orca 未向插件开放该客户端后台压缩 RPC：已为你复制 /compact 并打开窗口，请在输入框粘贴回车执行原生压缩'
  } as const
}
