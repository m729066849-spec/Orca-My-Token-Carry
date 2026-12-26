import { spawn } from 'node:child_process'
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { hostSessionKey } from './audit'

export type RemoteContext = {
  currentContext: number | null
  updatedAt?: number
  windowTokens?: number
  autoCompactAtTokens?: number
  source: 'transcript' | 'report'
}
export type RemoteKnownSession = {
  sessionId: string
  provider?: string
  title?: string
  workspaceId?: string
  updatedAt?: number
  status?: string
  turnState?: string
}
export type RemoteHostMetadata = {
  claudeAutoCompactWindow?: number
  knownSessions: RemoteKnownSession[]
}
export type RemoteHostTarget = { hostId: string; alias: string }
export type RemoteContexts = Map<string, RemoteContext> & {
  failedHosts?: Set<string>
  metadata?: Map<string, RemoteHostMetadata>
}
export type RemoteTargetOptions = {
  homeDir?: string
  environmentsPath?: string
  sshConfigPath?: string
  aliases?: Map<string, string>
  onFailure?: (hostId: string, reason: string) => void
}
export type RemoteCollectOptions = { discover?: boolean }

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function nonnegative(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

function timestamp(value: unknown): number | undefined {
  return nonnegative(value) ?? (typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : undefined)
}

export function parseRemoteContextOutput(stdout: string): Map<string, RemoteContext> {
  const contexts = new Map<string, RemoteContext>()
  let rows: unknown
  try { rows = JSON.parse(stdout) } catch { return contexts }
  if (rows && typeof rows === 'object' && !Array.isArray(rows)) rows = record(rows).rows
  if (!Array.isArray(rows)) return contexts
  for (const entry of rows) {
    const row = record(entry)
    if (typeof row.sid !== 'string') continue
    const transcript = record(row.transcript)
    const report = record(row.report)
    const transcriptTotal = nonnegative(transcript.total)
    const reportUsed = report.kind === undefined || report.kind === 'report' ? nonnegative(report.usedTokens) : undefined
    const currentContext = transcriptTotal ?? reportUsed
    if (currentContext === undefined) continue
    const fromTranscript = transcriptTotal !== undefined
    const updatedAt = fromTranscript ? timestamp(transcript.mtimeMs) ?? timestamp(transcript.ts) : timestamp(report.capturedAt)
    const windowTokens = nonnegative(transcript.windowTokens) ?? nonnegative(report.windowTokens)
    const autoCompactAtTokens = nonnegative(report.autoCompactAtTokens)
    contexts.set(row.sid.toLowerCase(), {
      currentContext,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
      ...(windowTokens !== undefined ? { windowTokens } : {}),
      ...(autoCompactAtTokens !== undefined ? { autoCompactAtTokens } : {}),
      source: fromTranscript ? 'transcript' : 'report'
    })
  }
  return contexts
}

export function parseRemoteMetadataOutput(stdout: string): { claudeAutoCompactWindow?: number; knownSessions: RemoteKnownSession[] } {
  let parsed: unknown
  try { parsed = JSON.parse(stdout) } catch { return { knownSessions: [] } }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { knownSessions: [] }
  const metadata = record(parsed)
  const window = nonnegative(metadata.claudeAutoCompactWindow)
  const knownSessions: RemoteKnownSession[] = []
  const seen = new Set<string>()
  for (const entry of Array.isArray(metadata.knownSessions) ? metadata.knownSessions : []) {
    const row = record(entry)
    if (typeof row.sessionId !== 'string' || !row.sessionId.trim()) continue
    if (/^structworker_/i.test(row.sessionId)) continue
    const key = row.sessionId.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    const updatedAt = timestamp(row.updatedAt)
    knownSessions.push({
      sessionId: row.sessionId.trim(),
      ...(typeof row.provider === 'string' && row.provider ? { provider: row.provider } : {}),
      ...(typeof row.title === 'string' && row.title ? { title: row.title } : {}),
      ...(typeof row.workspaceId === 'string' && row.workspaceId ? { workspaceId: row.workspaceId } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
      ...(typeof row.status === 'string' && row.status ? { status: row.status } : {}),
      ...(typeof row.turnState === 'string' && row.turnState ? { turnState: row.turnState } : {})
    })
  }
  return {
    ...(window !== undefined ? { claudeAutoCompactWindow: window } : {}),
    knownSessions
  }
}

// Resolve explicit Host blocks only. Includes, Match and wildcard-dependent aliases remain unresolved.
export function parseSshAliases(config: string): Map<string, { hostname?: string; user?: string }> {
  const blocks = new Map<string, { hostname?: string; user?: string }>()
  let hosts: string[] = []
  for (const line of config.split(/\r?\n/)) {
    const parts = line.replace(/\s+#.*$/, '').trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? []
    const keyword = parts[0]?.toLowerCase()
    if (keyword === 'host') {
      hosts = parts.slice(1).filter(name => /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name))
      for (const host of hosts) if (!blocks.has(host)) blocks.set(host, {})
    } else if (keyword === 'match' || keyword === 'include') {
      hosts = []
    } else if (keyword === 'hostname' || keyword === 'user') {
      const value = parts[1]?.replace(/^(["'])(.*)\1$/, '$2')
      for (const host of hosts) {
        const fields = blocks.get(host)!
        const key = keyword === 'hostname' ? 'hostname' : 'user'
        fields[key] ??= value
      }
    }
  }
  return blocks
}

export async function resolveRemoteHostTargets(hostIds: string[], options: RemoteTargetOptions = {}): Promise<Map<string, RemoteHostTarget | null>> {
  const home = options.homeDir ?? homedir()
  const envPath = options.environmentsPath ?? join(process.env.ORCA_USER_DATA_PATH || join(process.env.APPDATA || join(home, 'AppData', 'Roaming'), 'orca'), 'orca-environments.json')
  const configPath = options.sshConfigPath ?? join(home, '.ssh', 'config')
  const [rawEnvironments, sshConfig] = await Promise.all([
    readFile(envPath, 'utf8').catch(() => ''), readFile(configPath, 'utf8').catch(() => '')
  ])
  let environments: unknown[] = []
  try {
    const parsed = record(JSON.parse(rawEnvironments)).environments
    if (Array.isArray(parsed)) environments = parsed
  } catch {}
  const blocks = parseSshAliases(sshConfig)
  const output = new Map<string, RemoteHostTarget | null>()
  for (const hostId of hostIds) {
    const id = hostId.startsWith('runtime:') ? hostId.slice('runtime:'.length) : ''
    const environment = record(environments.find(item => record(item).id === id))
    const address = typeof environment.name === 'string' ? environment.name.match(/^([^@\s]+)@([^\s:]+)(?::\d+)?$/) : null
    const alias = options.aliases?.get(hostId) ?? (address ? [...blocks].find(([, fields]) =>
      fields.hostname?.toLowerCase() === address[2].toLowerCase() && fields.user === address[1])?.[0] : undefined)
    if (id && alias && /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(alias)) {
      output.set(hostId, { hostId, alias })
    } else {
      output.set(hostId, null)
      options.onFailure?.(hostId, !id ? 'Unsupported remote host ID' : !address ? 'Environment has no SSH address' : 'Matching SSH alias unavailable')
    }
  }
  return output
}

export const REMOTE_CONTEXT_BATCH_SIZE = 25
export const REMOTE_CONTEXT_SOURCE_TAIL_BYTES = 65536

export const REMOTE_CONTEXT_SCRIPT = String.raw`import base64
import glob
import json
import math
import os
import re
import sqlite3
import sys


def number(value):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if math.isfinite(value) and value >= 0 else None


def open_ro(path):
    database = sqlite3.connect('file:' + os.path.expanduser(path) + '?mode=ro', uri=True, timeout=3)
    database.execute('PRAGMA query_only=ON')
    return database


def read_claude_window():
    try:
        with open(os.path.expanduser('~/.claude/settings.json'), 'rb') as handle:
            data = json.loads(handle.read().decode('utf-8', 'replace'))
        raw = (data.get('env') or {}).get('CLAUDE_CODE_AUTO_COMPACT_WINDOW')
        return number(float(raw)) if isinstance(raw, (str, int, float)) and str(raw).strip() else None
    except (OSError, ValueError, AttributeError, TypeError):
        return None


def latest_claude_transcript(native):
    if not isinstance(native, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', native):
        return None
    paths = glob.glob(os.path.expanduser('~/.claude/projects/*/' + native + '.jsonl'))
    if not paths:
        return None
    try:
        path = max(paths, key=os.path.getmtime)
        mtime_ms = os.path.getmtime(path) * 1000
        with open(path, 'rb') as transcript:
            transcript.seek(0, 2)
            end = transcript.tell()
            transcript.seek(max(0, end - 1048576))
            lines = transcript.read().splitlines()
        for line in reversed(lines):
            try:
                entry = json.loads(line)
            except (ValueError, UnicodeDecodeError):
                continue
            if not isinstance(entry, dict) or entry.get('type') != 'assistant':
                continue
            message = entry.get('message') or {}
            usage = message.get('usage') or {}
            input_tokens = number(usage.get('input_tokens'))
            cache_read = number(usage.get('cache_read_input_tokens', 0))
            cache_creation = number(usage.get('cache_creation_input_tokens', 0))
            if input_tokens is not None and cache_read is not None and cache_creation is not None:
                return {
                    'total': input_tokens + cache_read + cache_creation,
                    'input': input_tokens,
                    'cacheRead': cache_read,
                    'cacheCreation': cache_creation,
                    'ts': number(entry.get('timestamp')),
                    'mtimeMs': mtime_ms,
                }
    except OSError:
        pass
    return None


_codex_rollouts = None


def codex_rollout_paths():
    global _codex_rollouts
    if _codex_rollouts is None:
        try:
            _codex_rollouts = glob.glob(os.path.expanduser('~/.codex/sessions/**/*.jsonl'), recursive=True)
        except OSError:
            _codex_rollouts = []
    return _codex_rollouts


def latest_codex_transcript(thread):
    if not isinstance(thread, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', thread):
        return None
    paths = [path for path in codex_rollout_paths() if thread in path]
    if not paths:
        return None
    try:
        path = max(paths, key=os.path.getmtime)
        mtime_ms = os.path.getmtime(path) * 1000
        with open(path, 'rb') as rollout:
            rollout.seek(0, 2)
            end = rollout.tell()
            rollout.seek(max(0, end - 65536))
            lines = rollout.read().splitlines()
        for line in reversed(lines):
            try:
                entry = json.loads(line)
            except (ValueError, UnicodeDecodeError):
                continue
            if not isinstance(entry, dict) or entry.get('type') != 'event_msg':
                continue
            payload = entry.get('payload') or {}
            if payload.get('type') != 'token_count':
                continue
            info = payload.get('info') or {}
            last = info.get('last_token_usage') or {}
            total = number(last.get('total_tokens'))
            if total is not None:
                return {
                    'total': total,
                    'windowTokens': number(info.get('model_context_window')),
                    'mtimeMs': mtime_ms,
                }
    except OSError:
        pass
    return None


def latest_transcript(provider, native):
    if provider == 'claude':
        return latest_claude_transcript(native)
    if provider == 'codex':
        return latest_codex_transcript(native)
    return None


def load_epochs(database):
    epochs = {}
    try:
        for sid, epoch in database.execute('select session_id, epoch from journal_chat_state where epoch is not null'):
            if isinstance(sid, str) and isinstance(epoch, str) and epoch:
                epochs[sid] = epoch
    except sqlite3.Error:
        pass
    return epochs


def latest_report(database, sid, epoch=None):
    try:
        if isinstance(epoch, str) and epoch:
            rows = database.execute("""
                select payload_json
                  from journal_items
                 where session_id=? and epoch=? and hidden=0 and kind='turn'
                 order by ordinal desc limit 20
            """, (sid, epoch)).fetchall()
        else:
            rows = database.execute("""
                select payload_json
                  from journal_items
                 where session_id=? and +kind='turn'
                 order by sequence desc, ordinal desc limit 20
            """, (sid,)).fetchall()
    except sqlite3.Error:
        return None
    for (payload_json,) in rows:
        try:
            payload = json.loads(payload_json)
        except (ValueError, TypeError):
            continue
        body = (payload or {}).get('body') or {}
        used = ((body.get('contextUsage') or {}).get('used')) or {}
        if used.get('kind') != 'report':
            continue
        report = {key: number(used.get(key)) for key in ('usedTokens', 'windowTokens', 'autoCompactAtTokens', 'capturedAt')}
        state = body.get('state')
        report['turnState'] = state if state in ('running', 'completed', 'failed', 'cancelled', 'done', 'open', 'settled') else None
        return report
    return None


def load_records(database):
    records = {}
    try:
        for sid, record_json in database.execute('select session_id, record_json from agent_session_records'):
            try:
                record = json.loads(record_json)
            except (ValueError, TypeError):
                continue
            if not isinstance(record, dict):
                continue
            provider = record.get('provider')
            native = None
            for item in reversed(record.get('providerHandleChain') or []):
                handle = (item or {}).get('handle') or {}
                provider = handle.get('provider') or handle.get('agent') or provider
                field = 'sessionId' if provider == 'claude' else 'threadId' if provider == 'codex' else 'nativeId'
                native = handle.get(field)
                if native:
                    break
            location = record.get('location') or {}
            last_turn = record.get('lastTurn') if isinstance(record.get('lastTurn'), dict) else {}
            turn_state = last_turn.get('state') if isinstance(last_turn.get('state'), str) and last_turn.get('state') else None
            used = ((last_turn.get('contextUsage') or {}).get('used')) or {}
            record_report = None
            if isinstance(used, dict) and used.get('kind') == 'report' and number(used.get('usedTokens')) is not None:
                record_report = {key: number(used.get(key)) for key in ('usedTokens', 'windowTokens', 'autoCompactAtTokens', 'capturedAt')}
                if turn_state:
                    record_report['turnState'] = turn_state
            updated_at = number(record.get('updatedAt'))
            turn_at = number(last_turn.get('at'))
            if turn_at is not None:
                updated_at = max(updated_at or 0, turn_at)
            records[str(sid)] = {
                'provider': provider if provider in ('claude', 'codex', 'antigravity', 'dsh') else None,
                'native': native if isinstance(native, str) and re.fullmatch(r'[A-Za-z0-9_-]+', native) else None,
                'title': record.get('conversationName') or record.get('title') or None,
                'workspaceId': location.get('workspaceId') or record.get('workspaceId') or None,
                'updatedAt': updated_at,
                'turnState': turn_state,
                'report': record_report,
            }
    except sqlite3.Error:
        pass
    return records


def discover_known_sessions(records):
    merged = {}
    try:
        orchestration = open_ro('~/.orca/orchestration.db')
        try:
            rows = orchestration.execute("""
                select assignee_orca_session_id, task_id, status, coalesce(last_heartbeat_at, completed_at, created_at)
                  from dispatch_contexts
                 where coalesce(assignee_orca_session_id, '') <> ''
                   and (status in ('pending', 'dispatched') or capability_revoked_at is null)
                 order by coalesce(last_heartbeat_at, completed_at, created_at) desc limit 40
            """).fetchall()
        finally:
            orchestration.close()
        for sid, task_id, status, ts in rows:
            if not isinstance(sid, str) or not sid.strip() or sid.startswith('structworker_'):
                continue
            entry = merged.setdefault(sid, {'sessionId': sid})
            if isinstance(task_id, str) and task_id and not entry.get('title'):
                entry['title'] = task_id
            if isinstance(status, str) and status:
                entry['status'] = status
            spec = records.get(sid) or {}
            if spec.get('provider') and not entry.get('provider'):
                entry['provider'] = spec['provider']
            if spec.get('workspaceId') and not entry.get('workspaceId'):
                entry['workspaceId'] = spec['workspaceId']
            if spec.get('title') and not entry.get('title'):
                entry['title'] = spec['title']
            if spec.get('turnState') and not entry.get('turnState'):
                entry['turnState'] = spec['turnState']
            updated = number(ts)
            if updated is not None and updated > 0 and updated < 100000000000:
                updated = updated * 1000
            if updated is not None:
                entry['updatedAt'] = max(entry.get('updatedAt') or 0, updated)
            if spec.get('updatedAt') is not None:
                entry['updatedAt'] = max(entry.get('updatedAt') or 0, spec['updatedAt'])
    except (sqlite3.Error, OSError):
        pass
    recent = sorted(records.items(), key=lambda item: item[1].get('updatedAt') or 0, reverse=True)[:40]
    for sid, spec in recent:
        entry = merged.setdefault(sid, {'sessionId': sid})
        if spec.get('provider') and not entry.get('provider'):
            entry['provider'] = spec['provider']
        if spec.get('workspaceId') and not entry.get('workspaceId'):
            entry['workspaceId'] = spec['workspaceId']
        if spec.get('title') and not entry.get('title'):
            entry['title'] = spec['title']
        if spec.get('turnState') and not entry.get('turnState'):
            entry['turnState'] = spec['turnState']
        if spec.get('updatedAt') is not None:
            entry['updatedAt'] = max(entry.get('updatedAt') or 0, spec['updatedAt'])
    ordered = sorted(merged.values(), key=lambda item: item.get('updatedAt') or 0, reverse=True)[:40]
    return [item for item in ordered if isinstance(item.get('sessionId'), str) and not item['sessionId'].startswith('structworker_')]


def collect(database, records, epochs, sid):
    spec = records.get(sid) or {}
    provider = spec.get('provider')
    native = spec.get('native')
    transcript = latest_transcript(provider, native)
    report = spec.get('report')
    if report is None:
        codex_complete = (
            provider == 'codex'
            and isinstance(transcript, dict)
            and transcript.get('total') is not None
            and transcript.get('windowTokens') is not None
        )
        if not codex_complete:
            report = latest_report(database, sid, epochs.get(sid))
    return {
        'sid': sid,
        'provider': provider,
        'native': native,
        'transcript': transcript,
        'report': report,
    }


payload = json.loads(base64.b64decode(sys.argv[1]))
output = []
known_sessions = []
window = None
try:
    database = open_ro('~/.orca/agent-session-domain.db')
    try:
        records = load_records(database)
        epochs = load_epochs(database)
        if payload.get('discover'):
            known_sessions = discover_known_sessions(records)
            window = read_claude_window()
        for sid in payload.get('sids', []):
            try:
                output.append(collect(database, records, epochs, sid))
            except (ValueError, TypeError, AttributeError, sqlite3.Error):
                output.append({'sid': sid, 'transcript': None, 'report': None})
    finally:
        database.close()
except sqlite3.Error:
    for sid in payload.get('sids', []):
        output.append({'sid': sid, 'transcript': None, 'report': None})
if payload.get('discover'):
    print(json.dumps({'rows': output, 'knownSessions': known_sessions, 'claudeAutoCompactWindow': window}, separators=(',', ':')))
else:
    print(json.dumps(output, separators=(',', ':')))
`

export type RemoteSshExecutor = (alias: string, script: string, input: string, signal?: AbortSignal) => Promise<string>

export async function collectRemoteContexts(
  targets: Map<string, RemoteHostTarget | null>, sidsByHost: Map<string, string[]>, signal?: AbortSignal,
  execute: RemoteSshExecutor = runRemoteSsh, options: RemoteCollectOptions = {}
): Promise<RemoteContexts> {
  const contexts: RemoteContexts = new Map()
  contexts.failedHosts = new Set()
  contexts.metadata = new Map()
  const groups = new Map<string, { hosts: string[]; sids: Set<string> }>()
  for (const [hostId, sids] of sidsByHost) {
    const target = targets.get(hostId)
    if (!target) { contexts.failedHosts.add(hostId); continue }
    const group = groups.get(target.alias) ?? { hosts: [], sids: new Set<string>() }
    group.hosts.push(hostId)
    for (const sid of sids) group.sids.add(sid)
    groups.set(target.alias, group)
  }
  await Promise.all([...groups].map(async ([alias, group]) => {
    const all = [...group.sids]
    const batches: string[][] = []
    for (let index = 0; index < all.length; index += REMOTE_CONTEXT_BATCH_SIZE) batches.push(all.slice(index, index + REMOTE_CONTEXT_BATCH_SIZE))
    if (!batches.length) batches.push([])
    let failed = false
    let discovered = false
    for (let index = 0; index < batches.length; index++) {
      const batch = batches[index]
      const request: { sids: string[]; discover?: boolean } = { sids: batch }
      if (options.discover && !discovered) request.discover = true
      try {
        const stdout = await execute(alias, REMOTE_CONTEXT_SCRIPT, JSON.stringify(request), signal)
        const parsed = JSON.parse(stdout)
        const rows = Array.isArray(parsed) ? parsed : record(parsed).rows
        if (rows !== undefined && !Array.isArray(rows)) throw new Error('Invalid remote context response')
        const bySid = parseRemoteContextOutput(stdout)
        for (const sid of batch) {
          const context = bySid.get(sid.toLowerCase())
          if (!context) continue
          for (const hostId of group.hosts) contexts.set(hostSessionKey(sid, hostId), context)
        }
        if (request.discover && parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(record(parsed).rows)) {
          discovered = true
          const metadata = parseRemoteMetadataOutput(stdout)
          for (const hostId of group.hosts) contexts.metadata!.set(hostId, { ...metadata })
        }
      } catch {
        failed = true
      }
    }
    if (failed) for (const hostId of group.hosts) contexts.failedHosts!.add(hostId)
  }))
  return contexts
}

export async function readRemoteContexts(sidsByHost: Map<string, string[]>, signal?: AbortSignal, options: RemoteCollectOptions = {}): Promise<RemoteContexts> {
  const targets = await resolveRemoteHostTargets([...sidsByHost.keys()], {
    onFailure: (hostId, reason) => console.warn('Remote context target unavailable', hostId, reason)
  })
  return collectRemoteContexts(targets, sidsByHost, signal, runRemoteSsh, options)
}

export function runRemoteSsh(alias: string, script: string, input: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(alias)) { reject(new Error('Invalid SSH alias')); return }
    const encoded = Buffer.from(input).toString('base64')
    const child = spawn('ssh', [
      '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=accept-new',
      alias, 'python3', '-', encoded
    ], { stdio: ['pipe', 'pipe', 'ignore'], signal, windowsHide: true })
    const chunks: Buffer[] = []
    let size = 0
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 1_800_000) { child.kill(); reject(new Error('Remote context output limit exceeded')) }
      else chunks.push(chunk)
    })
    child.once('error', reject)
    child.stdin.on('error', reject)
    child.once('close', code => {
      clearTimeout(timer)
      if (code === 0) resolve(Buffer.concat(chunks).toString('utf8'))
      else reject(new Error('Remote context SSH failed'))
    })
    const timer = setTimeout(() => { child.kill(); reject(new Error('Remote context collection timed out')) }, 15_000)
    timer.unref?.()
    child.stdin.end(script)
  })
}
