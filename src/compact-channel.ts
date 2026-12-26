import type { SessionRow } from './protocol'
import { compactAgent } from './compact-rules'

type Target = Pick<SessionRow, 'agent' | 'liveKind' | 'botName' | 'terminalId' | 'orcaSessionId'> & { hostId?: string | null }

export function planCompact({ agent, liveKind, botName, terminalId, orcaSessionId, hostId }: Target) {
  const client = compactAgent(agent)
  const remote = Boolean(hostId && hostId !== 'local')
  // Remote terminal IDs belong to the remote runtime; local terminal.sendText must never receive them.
  if (!remote && liveKind === 'terminal' && terminalId && !botName) {
    return { transport: 'terminal', terminalId, text: '/compact', enter: true } as const
  }
  if ((client === 'claude' || client === 'antigravity') && orcaSessionId) {
    return {
      transport: 'chat',
      target: 'orca_session_id:' + orcaSessionId,
      now: false,
      ...(remote ? { environment: hostId!.replace(/^runtime:/, '') } : {}),
      text: '/compact'
    } as const
  }
  return {
    transport: 'assist_copy_and_open',
    copyText: '/compact',
    reason: remote
      ? '远端会话缺少可用的结构化对话句柄，无法后台投递 /compact，请在远端 Orca 手动执行原生压缩'
      : 'Orca 未向插件开放该客户端后台压缩 RPC：已为你复制 /compact 并打开窗口，请在输入框粘贴回车执行原生压缩'
  } as const
}
