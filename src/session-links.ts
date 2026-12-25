import { join } from 'node:path'
import { env } from 'node:process'
import { object } from './audit'
import { sqliteFingerprint } from './kernel'

export type SessionLink = {
  orcaSessionId: string
  kind: 'chat' | 'terminal'
  nativeIds: string[]
  hostId?: string | null
  workspaceId: string | null
  workspaceKind: 'folder' | 'git-worktree' | null
  title: string | null
  tabId: string | null
  placementCount?: number
}

const stringOrNull = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

let cached: { path: string; fingerprint: string; expires: number; links: Map<string, SessionLink> } | undefined

export async function readSessionLinks(
  dataDir = env.ORCA_USER_DATA_PATH || join(env.APPDATA || '', 'orca'),
  options?: { force?: boolean }
): Promise<Map<string, SessionLink>> {
  const links = new Map<string, SessionLink>()
  const path = join(dataDir, 'agent-session-domain.db')
  try {
    const { DatabaseSync } = await import('node:sqlite')
    const fingerprint = sqliteFingerprint(path)
    if (!options?.force && cached?.path === path && cached.expires > Date.now() && cached.fingerprint === fingerprint) {
      return new Map(cached.links)
    }
    const database = new DatabaseSync(path, { readOnly: true })
    try {
      const tabs = new Map<string, string>()
      for (const row of database.prepare('SELECT session_id, tab_id FROM agent_session_tabs ORDER BY tab_id').iterate()) {
        if (typeof row.session_id === 'string' && typeof row.tab_id === 'string') {
          tabs.set(row.session_id, row.tab_id)
        }
      }
      const ranks = new Map<string, [boolean, number]>()
      for (const row of database.prepare('SELECT session_id, record_json FROM agent_session_records ORDER BY session_id').iterate()) {
        if (typeof row.session_id !== 'string' || typeof row.record_json !== 'string') continue
        let record: Record<string, unknown>
        try {
          record = object(JSON.parse(row.record_json))
        } catch {
          continue
        }
        const chain = Array.isArray(record.providerHandleChain) ? record.providerHandleChain : []
        const idsByHandle = chain.map(entry => {
          const handle = object(object(entry).handle)
          const provider = handle.provider ?? handle.agent ?? record.provider
          const ids = provider === 'claude' ? [handle.sessionId, handle.leafUuid]
            : provider === 'codex' ? [handle.threadId]
            : provider === 'antigravity' || provider === 'dsh' ? [handle.nativeId] : []
          return ids.map(stringOrNull).filter((id): id is string => id !== null)
        })
        const location = object(record.location)
        const workspaceKind = location.workspaceKind
        const places = Array.isArray(record.places) ? record.places : Array.isArray(location.places) ? location.places : undefined
        const link: SessionLink = {
          orcaSessionId: row.session_id,
          // The current Orca session-domain records belong to structured Chat.
          kind: record.kind === 'terminal' ? 'terminal' : 'chat',
          nativeIds: [...new Set(idsByHandle.flat())],
          ...(stringOrNull(location.hostId ?? record.hostId) ? { hostId: stringOrNull(location.hostId ?? record.hostId) } : {}),
          workspaceId: stringOrNull(location.workspaceId),
          workspaceKind: workspaceKind === 'folder' || workspaceKind === 'git-worktree' ? workspaceKind : null,
          title: stringOrNull(record.conversationName),
          tabId: tabs.get(row.session_id) ?? null,
          ...(places ? { placementCount: places.length } : {})
        }
        const currentIds = new Set(idsByHandle.at(-1)?.map(id => id.toLowerCase()))
        const updatedAt = typeof record.updatedAt === 'number' ? record.updatedAt : 0
        for (const id of link.nativeIds) {
          const key = id.toLowerCase()
          const current = currentIds.has(key)
          const prior = ranks.get(key)
          if (prior && (prior[0] === current ? prior[1] >= updatedAt : prior[0])) continue
          ranks.set(key, [current, updatedAt])
          links.set(key, link)
        }
      }
      cached = { path, fingerprint, expires: Date.now() + 5000, links: new Map(links) }
      return links
    } finally {
      database.close()
    }
  } catch {
    return new Map()
  }
}
