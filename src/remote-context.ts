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
  source: 'transcript' | 'report'
}
export type RemoteHostTarget = { hostId: string; alias: string }
export type RemoteContexts = Map<string, RemoteContext> & { failedHosts?: Set<string> }
export type RemoteTargetOptions = {
  homeDir?: string
  environmentsPath?: string
  sshConfigPath?: string
  aliases?: Map<string, string>
  onFailure?: (hostId: string, reason: string) => void
}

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
    const windowTokens = nonnegative(report.windowTokens)
    contexts.set(row.sid.toLowerCase(), {
      currentContext,
      ...(updatedAt !== undefined ? { updatedAt } : {}),
      ...(windowTokens !== undefined ? { windowTokens } : {}),
      source: fromTranscript ? 'transcript' : 'report'
    })
  }
  return contexts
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


def latest_transcript(provider, native):
    if provider != 'claude' or not isinstance(native, str) or not re.fullmatch(r'[A-Za-z0-9_-]+', native):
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


def collect(database, sid):
    row = database.execute('select record_json from agent_session_records where session_id=?', (sid,)).fetchone()
    provider = native = None
    if row:
        record = json.loads(row[0])
        provider = record.get('provider')
        for item in reversed(record.get('providerHandleChain', [])):
            handle = item.get('handle', {})
            provider = handle.get('provider') or handle.get('agent') or provider
            field = 'sessionId' if provider == 'claude' else 'threadId' if provider == 'codex' else 'nativeId'
            native = handle.get(field)
            if native:
                break
    transcript = latest_transcript(provider, native)
    report = None
    row = database.execute("""
        select json_extract(payload_json, '$.body.contextUsage.used'),
               json_extract(payload_json, '$.body.state')
          from journal_items
         where session_id=? and kind='turn'
           and json_extract(payload_json, '$.body.contextUsage.used.kind')='report'
         order by sequence desc, ordinal desc limit 1
    """, (sid,)).fetchone()
    if row:
        used = json.loads(row[0])
        report = {key: number(used.get(key)) for key in ('usedTokens', 'windowTokens', 'autoCompactAtTokens', 'capturedAt')}
        report['turnState'] = row[1] if row[1] in ('running', 'completed', 'failed', 'cancelled', 'done') else None
    return {
        'sid': sid,
        'provider': provider if provider in ('claude', 'codex', 'antigravity', 'dsh') else None,
        'native': native if isinstance(native, str) and re.fullmatch(r'[A-Za-z0-9_-]+', native) else None,
        'transcript': transcript,
        'report': report,
    }


payload = json.loads(base64.b64decode(sys.argv[1]))
output = []
database_uri = 'file:' + os.path.expanduser('~/.orca/agent-session-domain.db') + '?mode=ro'
with sqlite3.connect(database_uri, uri=True, timeout=1) as database:
    for sid in payload.get('sids', []):
        try:
            output.append(collect(database, sid))
        except (ValueError, TypeError, AttributeError, sqlite3.Error):
            output.append({'sid': sid, 'transcript': None, 'report': None})
print(json.dumps(output, separators=(',', ':')))
`

export type RemoteSshExecutor = (alias: string, script: string, input: string, signal?: AbortSignal) => Promise<string>

export async function collectRemoteContexts(
  targets: Map<string, RemoteHostTarget | null>, sidsByHost: Map<string, string[]>, signal?: AbortSignal,
  execute: RemoteSshExecutor = runRemoteSsh
): Promise<RemoteContexts> {
  const contexts: RemoteContexts = new Map()
  contexts.failedHosts = new Set()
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
    try {
      const stdout = await execute(alias, REMOTE_CONTEXT_SCRIPT, JSON.stringify({ sids: [...group.sids] }), signal)
      if (!Array.isArray(JSON.parse(stdout))) throw new Error('Invalid remote context response')
      const bySid = parseRemoteContextOutput(stdout)
      for (const hostId of group.hosts) for (const sid of sidsByHost.get(hostId) ?? []) {
        const context = bySid.get(sid.toLowerCase())
        if (context) contexts.set(hostSessionKey(sid, hostId), context)
      }
    } catch {
      for (const hostId of group.hosts) contexts.failedHosts!.add(hostId)
    }
  }))
  return contexts
}

export async function readRemoteContexts(sidsByHost: Map<string, string[]>, signal?: AbortSignal): Promise<RemoteContexts> {
  const targets = await resolveRemoteHostTargets([...sidsByHost.keys()], {
    onFailure: (hostId, reason) => console.warn('Remote context target unavailable', hostId, reason)
  })
  return collectRemoteContexts(targets, sidsByHost, signal)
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
    const timer = setTimeout(() => { child.kill(); reject(new Error('Remote context collection timed out')) }, 6000)
    timer.unref?.()
    child.stdin.end(script)
  })
}
