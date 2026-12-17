import { Buffer } from 'node:buffer'
import { createReadStream } from 'node:fs'
import { lstat, open, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, sep } from 'node:path'
import { env } from 'node:process'
import { setImmediate } from 'node:timers/promises'
import { readUsageIndex, transcriptParser, type Measurement, type SourceAgent } from './audit'

type Signature = { mtimeMs: number; size: number }
type CacheEntry<T> = Signature & { data: T }
type Candidate = Signature & { path: string; agent: SourceAgent }
type Cursor = {
  end: number
  mtimeMs: number
  suffix: Buffer
  parser: ReturnType<typeof transcriptParser>
}

const AGY_NON_SESSION_DIRS = new Set(['chunks', 'media', 'steps', 'tasks', 'builtin', 'scratch'])

async function fingerprint(path: string): Promise<Signature | undefined> {
  try {
    const stat = await lstat(path)
    if (stat.isFile()) return { mtimeMs: stat.mtimeMs, size: stat.size }
  } catch { /* missing or inaccessible */ }
}

function unchanged(a: Signature, b?: Signature): boolean {
  return !!b && a.mtimeMs === b.mtimeMs && a.size === b.size
}

async function discover(root: string, agent: 'claude' | 'codex', signal: AbortSignal): Promise<Candidate[]> {
  const pending = [root]
  const found: Candidate[] = []
  while (pending.length && !signal.aborted) {
    const folder = pending.pop()!
    try {
      if (!(await lstat(folder)).isDirectory()) continue
      const paths = await readdir(folder, { withFileTypes: true })
      for (const entry of paths) {
        const path = join(folder, entry.name)
        if (entry.isDirectory() && entry.name !== 'subagents') pending.push(path)
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
        const signature = await fingerprint(path)
        if (signature?.size) found.push({ ...signature, path, agent })
      }
    } catch { /* an unreadable directory does not affect other roots */ }
  }
  return found
}

export async function discoverAgy(root: string, signal: AbortSignal): Promise<Candidate[]> {
  async function isDirectory(path: string): Promise<boolean> {
    return !signal.aborted && (await lstat(path).catch(() => undefined))?.isDirectory() === true
  }

  async function directories(path: string): Promise<string[]> {
    if (!await isDirectory(path) || signal.aborted) return []
    const entries = await readdir(path, { withFileTypes: true }).catch(() => [])
    return entries.filter(entry => entry.isDirectory() && !AGY_NON_SESSION_DIRS.has(entry.name)).map(entry => join(path, entry.name))
  }

  async function transcript(folder: string): Promise<Candidate[]> {
    if (signal.aborted) return []
    const path = join(folder, 'transcript.jsonl')
    const signature = await fingerprint(path)
    return signature?.size ? [{ ...signature, path, agent: 'antigravity' }] : []
  }

  const sessions = await directories(root)
  const found = await Promise.all(sessions.map(async session => {
    if (!await isDirectory(session)) return []
    const [shallow, conversations] = await Promise.all([transcript(session), directories(join(session, 'brain'))])
    const nested = await Promise.all(conversations.map(async conversation => {
      if (!await isDirectory(conversation)) return []
      const generated = join(conversation, '.system_generated')
      const logs = join(generated, 'logs')
      const shallow = await transcript(conversation)
      if (!await isDirectory(generated) || !await isDirectory(logs)) return shallow
      return shallow.concat(await transcript(logs))
    }))
    return shallow.concat(nested.flat())
  }))
  return signal.aborted ? [] : found.flat()
}

function fallbackId(file: Candidate): string {
  if (file.agent !== 'antigravity') return basename(file.path, '.jsonl')
  const parent = dirname(file.path).split(sep)
  const brain = parent.lastIndexOf('brain')
  return (brain >= 0 ? parent[brain + 1] : parent.at(-1)) || file.path
}

const MAX_LINE = 512 * 1024
const HOT_FILES = 16
const HOT_WINDOW_MS = 60 * 60_000

async function appended(file: Candidate, cursor: Cursor): Promise<boolean> {
  if (file.size <= cursor.end || file.mtimeMs < cursor.mtimeMs) return false
  const handle = await open(file.path, 'r')
  try {
    const suffix = Buffer.alloc(cursor.suffix.length)
    const { bytesRead } = await handle.read(suffix, 0, suffix.length, cursor.end - suffix.length)
    return bytesRead === suffix.length && suffix.equals(cursor.suffix)
  } finally {
    await handle.close()
  }
}

async function parse(file: Candidate, signal: AbortSignal, previous?: Cursor): Promise<{ data?: Measurement; cursor?: Cursor }> {
  const prior = previous && await appended(file, previous) ? previous : undefined
  const parser = prior?.parser ?? transcriptParser(file.agent, fallbackId(file))
  let suffix = prior?.suffix ?? Buffer.alloc(0)
  let line = ''
  let oversizedBytes = 0
  let sliceStarted = performance.now()
  function accept(part: string, end: boolean): void {
    if (oversizedBytes || line.length + part.length > MAX_LINE) {
      if (!oversizedBytes) oversizedBytes = Buffer.byteLength(line)
      oversizedBytes += Buffer.byteLength(part)
      if (line.length < 4096) line += part.slice(0, 4096 - line.length)
    } else {
      line += part
    }
    if (!end) return
    if (oversizedBytes) parser.addOversizedOutput(line, oversizedBytes)
    else if (line.trim()) parser.add(line)
    line = ''
    oversizedBytes = 0
  }
  const stream = createReadStream(file.path, {
    encoding: 'utf8', highWaterMark: 64 * 1024, start: prior?.end ?? 0, end: file.size - 1, signal
  })
  for await (const chunk of stream) {
    const text = String(chunk)
    const chunkEnd = Buffer.from(text.slice(-128))
    suffix = chunkEnd.length >= 128 ? Buffer.from(chunkEnd.subarray(-128)) : Buffer.concat([suffix, chunkEnd]).subarray(-128)
    const parts = text.split('\n')
    for (let i = 0; i < parts.length; i++) {
      accept(parts[i], i < parts.length - 1)
      if (performance.now() - sliceStarted >= 4) {
        await setImmediate()
        signal.throwIfAborted()
        sliceStarted = performance.now()
      }
    }
  }
  if (stream.bytesRead !== file.size - (prior?.end ?? 0)) throw new Error('Transcript changed size during reading')
  const cleanEnd = !line && !oversizedBytes && suffix.at(-1) === 10
  if (!cleanEnd) accept('', true)
  const data = parser.finish(file.mtimeMs)
  if (data) data.updatedAt ||= file.mtimeMs
  return {
    data,
    cursor: cleanEnd ? { end: file.size, mtimeMs: file.mtimeMs, suffix, parser } : undefined
  }
}

export type AuditSnapshot = { raw: Iterable<Measurement>; indexes: Iterable<Measurement> }

export function createFileAudit() {
  const home = homedir()
  const orcaHome = env.APPDATA ? join(env.APPDATA, 'orca') : join(home, '.config', 'orca')
  const files = new Map<string, CacheEntry<Measurement | undefined>>()
  const indexes = new Map<string, CacheEntry<Measurement[]>>()
  const cursors = new Map<string, Cursor>()

  function snapshot(): AuditSnapshot {
    return {
      raw: Array.from(files.values(), entry => entry.data).filter((row): row is Measurement => !!row),
      indexes: Array.from(indexes.values()).flatMap(entry => entry.data)
    }
  }

  return {
    async scan(signal: AbortSignal, publish: (snapshot: AuditSnapshot) => void): Promise<void> {
      for (const agent of ['claude', 'codex'] as const) {
        const path = join(orcaHome, `orca-${agent}-usage.json`)
        const stamp = await fingerprint(path)
        if (!stamp) {
          indexes.delete(path)
        } else if (!unchanged(stamp, indexes.get(path))) {
          try {
            const json = JSON.parse((await readFile(path, { encoding: 'utf8', signal })).replace(/^\uFEFF/, ''))
            indexes.set(path, { ...stamp, data: readUsageIndex(agent, json) })
          } catch { /* an index rewrite may be in flight */ }
        }
      }
      if (signal.aborted) return
      publish(snapshot())

      const discovered = (await Promise.all([
        discover(join(home, '.claude', 'projects'), 'claude', signal),
        discover(join(home, '.codex', 'sessions'), 'codex', signal),
        discoverAgy(join(orcaHome, 'agy-sessions'), signal)
      ])).flat()
      if (signal.aborted) return
      const present = new Set(discovered.map(file => file.path))
      for (const path of files.keys()) {
        if (!present.has(path)) {
          files.delete(path)
          cursors.delete(path)
        }
      }
      const changed = discovered.filter(file => !unchanged(file, files.get(file.path)))
      changed.sort((a, b) => b.mtimeMs - a.mtimeMs)

      let lastPublish = performance.now()
      for (const file of changed) {
        if (signal.aborted) return
        try {
          const latest = await fingerprint(file.path)
          if (!latest?.size) continue
          const previous = cursors.get(file.path)
          cursors.delete(file.path)
          const { data, cursor } = await parse({ ...file, ...latest }, signal, previous)
          if (data) files.set(file.path, { ...latest, data: { ...data, fileMtimeMs: latest.mtimeMs } })
          if (cursor && cursor.mtimeMs >= Date.now() - HOT_WINDOW_MS) {
            if (cursors.size >= HOT_FILES) {
              const oldest = [...cursors].sort((a, b) => a[1].mtimeMs - b[1].mtimeMs)[0]
              if (oldest[1].mtimeMs <= cursor.mtimeMs) cursors.delete(oldest[0])
            }
            if (cursors.size < HOT_FILES) cursors.set(file.path, cursor)
          }
        } catch { /* continue on a truncated, locked or removed transcript */ }
        if (performance.now() - lastPublish >= 750) {
          publish(snapshot())
          lastPublish = performance.now()
        }
      }
      if (!signal.aborted) publish(snapshot())
    }
  }
}
