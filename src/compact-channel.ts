import type { SessionRow } from './protocol'
import { compactAgent } from './compact-rules'

export const CLAUDE_COMPACT_INSTRUCTION =
  'Please compact this conversation now. Preserve the current task state, decisions already made, open decisions, and key file paths. Reply with a concise handoff summary.'

type Target = Pick<SessionRow, 'agent' | 'liveKind' | 'botName' | 'terminalId' | 'orcaSessionId'>

export function planCompact({ agent, liveKind, botName, terminalId, orcaSessionId }: Target) {
  const client = compactAgent(agent)
  if (liveKind === 'terminal' && terminalId && !botName) {
    return { transport: 'terminal', terminalId, text: '/compact', enter: true } as const
  }
  if (client === 'claude' && orcaSessionId) {
    return {
      transport: 'chat',
      target: 'orca_session_id:' + orcaSessionId,
      now: false,
      text: CLAUDE_COMPACT_INSTRUCTION
    } as const
  }
  if (client === 'antigravity' && orcaSessionId) {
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
