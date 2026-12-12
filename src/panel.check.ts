import { defineCheck } from 'orca/testing'
import type { HistorySession, Workspace } from './audit'

function workspace(id: string, name: string): Workspace {
  return { id, name, kind: 'folder', path: `F:/${id}`, branch: null, hostId: 'local' }
}

function session(id: string, workspaceId: string, messages: number, tokens: number, title: string): HistorySession {
  return {
    sessionId: id, workspaceId, messageCount: messages, totalTokens: tokens, title, agent: 'codex',
    hostId: 'local', running: false, branch: null, createdAt: 1, updatedAt: 1
  }
}

export default defineCheck({
  empty: {},
  healthy: {
    results: {
      'workspace.list': { workspaces: [workspace('ledger-api', '账单接口')], truncated: false },
      'agent.listSessions': { sessions: [session('a', 'ledger-api', 24, 245000, '实现账单 API')], truncated: false }
    }
  },
  overLimitDanger: {
    results: {
      'workspace.list': { workspaces: [workspace('ledger-api', '账单接口'), workspace('frontend', '前端工作区')], truncated: false },
      'agent.listSessions': { sessions: [
        session('b', 'ledger-api', 96, 4200000, '后端协议'),
        session('c', 'frontend', 64, 1120000, '前端 UI')
      ], truncated: false }
    }
  },
  hookSettings: {
    storage: { 'dispatch.tab': 'settings' },
    settings: { injectOnLaunch: true, circuitBreakerMode: 'hard-deny', maxTurnsThreshold: 36 }
  }
})
