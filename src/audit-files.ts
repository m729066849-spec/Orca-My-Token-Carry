import { Buffer } from 'node:buffer'
import { createReadStream, type Dirent } from 'node:fs'
import { lstat, open, readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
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
type DirDiscoveryCache = {
  dirMtimeMs: number
  checkedAt: number
  maxFileMtimeMs: number
  subdirs: string[]
  candidates: Candidate[]
  incomplete: boolean
}
type AgySessionCache = {
  sessionMtimeMs: number
  brainMtimeMs: number
  checkedAt: number
  maxFileMtimeMs: number
  candidates: Candidate[]
  incomplete: boolean
}

const AGY_NON_SESSION_DIRS = new Set(['chunks', 'media', 'steps', 'tasks', 'builtin', 'scratch'])
const COLD_DISCOVERY_TTL_MS = 60_000
const COLD_ARCHIVE_TTL_MS = 300_000
type ReadDirectory = (path: string) => Promise<Dirent[]>
const readDirectory: ReadDirectory = path => readdir(path, { withFileTypes: true })

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

async function fingerprint(path: string): Promise<Signature | undefined> {
  try {
    const stat = await lstat(path)
    if (stat.isFile()) return { mtimeMs: stat.mtimeMs, size: stat.size }
  } catch (error) {
    if (!missing(error)) throw error
  }
}

function unchanged(a: Signature, b?: Signature): boolean {
  return !!b && a.mtimeMs === b.mtimeMs && a.size === b.size
}

type DiscoverCacheOptions = {
  cache: Map<string, DirDiscoveryCache>
  nowMs: number
  cutoffMs: number
  forceDiscovery: boolean
  isPinned: (file: Candidate) => boolean
}

async function discover(root: string, agent: 'claude' | 'codex', signal: AbortSignal,
  markIncomplete: () => void, list: ReadDirectory, cacheOptions?: DiscoverCacheOptions): Promise<Candidate[]> {
  const pending = [root]
  const found: Candidate[] = []
  while (pending.length && !signal.aborted) {
    const folder = pending.pop()!
    try {
      const folderStat = await lstat(folder)
      if (!folderStat.isDirectory()) continue
      const cached = cacheOptions?.cache.get(folder)
      if (cacheOptions && !cacheOptions.forceDiscovery && cached && !cached.incomplete && cached.dirMtimeMs === folderStat.mtimeMs &&
        cached.maxFileMtimeMs < cacheOptions.nowMs - HOT_WINDOW_MS &&
        !cached.candidates.some(cacheOptions.isPinned)) {
        const ttl = cacheOptions.cutoffMs > 0 && cached.maxFileMtimeMs < cacheOptions.cutoffMs
          ? COLD_ARCHIVE_TTL_MS
          : COLD_DISCOVERY_TTL_MS
        if (cacheOptions.nowMs - cached.checkedAt < ttl) {
          for (const sub of cached.subdirs) pending.push(sub)
          found.push(...cached.candidates)
          continue
        }
      }
      const paths = await list(folder)
      const subdirs: string[] = []
      const localFound: Candidate[] = []
      let maxFileMtimeMs = 0
      let folderIncomplete = false
      for (const entry of paths) {
        if (signal.aborted) break
        const path = join(folder, entry.name)
        if (entry.isDirectory() && entry.name !== 'subagents') {
          pending.push(path)
          subdirs.push(path)
        }
        if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue
        const signature = await fingerprint(path).catch(() => {
          markIncomplete()
          folderIncomplete = true
          return undefined
        })
        if (signature?.size) {
          const candidate: Candidate = { ...signature, path, agent }
          found.push(candidate)
          localFound.push(candidate)
          if (signature.mtimeMs > maxFileMtimeMs) maxFileMtimeMs = signature.mtimeMs
        }
      }
      if (cacheOptions) {
        if (signal.aborted || folderIncomplete) {
          cacheOptions.cache.delete(folder)
        } else {
          cacheOptions.cache.set(folder, {
            dirMtimeMs: folderStat.mtimeMs,
            checkedAt: cacheOptions.nowMs,
            maxFileMtimeMs,
            subdirs,
            candidates: localFound,
            incomplete: false
          })
        }
      }
    } catch (error) {
      if (!missing(error)) {
        markIncomplete()
        cacheOptions?.cache.delete(folder)
      }
    }
  }
  if (signal.aborted) markIncomplete()
  return found
}

type AgyCacheOptions = {
  cache: Map<string, AgySessionCache>
  nowMs: number
  cutoffMs: number
  forceDiscovery: boolean
  isPinned: (file: Candidate) => boolean
}

export async function discoverAgy(root: string, signal: AbortSignal, markIncomplete = () => {},
  list: ReadDirectory = readDirectory, cacheOptions?: AgyCacheOptions): Promise<Candidate[]> {
  let hadError = false
  function onError(error: unknown): undefined {
    if (!missing(error)) {
      hadError = true
      markIncomplete()
    }
    return undefined
  }

  async function statDir(path: string): Promise<number | undefined> {
    if (signal.aborted) return undefined
    const stat = await lstat(path).catch(onError)
    return stat?.isDirectory() ? stat.mtimeMs : undefined
  }

  async function isDirectory(path: string): Promise<boolean> {
    return (await statDir(path)) !== undefined
  }

  async function directories(path: string): Promise<string[]> {
    if (!await isDirectory(path) || signal.aborted) return []
    const entries = await list(path).catch(onError) ?? []
    return entries.filter(entry => entry.isDirectory() && !AGY_NON_SESSION_DIRS.has(entry.name)).map(entry => join(path, entry.name))
  }

  async function transcript(folder: string): Promise<Candidate[]> {
    if (signal.aborted) return []
    const path = join(folder, 'transcript.jsonl')
    const signature = await fingerprint(path).catch(onError)
    return signature?.size ? [{ ...signature, path, agent: 'antigravity' }] : []
  }

  const sessions = await directories(root)
  const found = await Promise.all(sessions.map(async session => {
    const sessionMtimeMs = await statDir(session)
    if (sessionMtimeMs === undefined) return []
    const brainPath = join(session, 'brain')
    const brainMtimeMs = (await statDir(brainPath)) ?? -1
    const cached = cacheOptions?.cache.get(session)
    if (cacheOptions && !cacheOptions.forceDiscovery && cached && !cached.incomplete &&
      cached.sessionMtimeMs === sessionMtimeMs && cached.brainMtimeMs === brainMtimeMs &&
      cached.maxFileMtimeMs < cacheOptions.nowMs - HOT_WINDOW_MS &&
      !cached.candidates.some(cacheOptions.isPinned)) {
      const ttl = cacheOptions.cutoffMs > 0 && cached.maxFileMtimeMs < cacheOptions.cutoffMs
        ? COLD_ARCHIVE_TTL_MS
        : COLD_DISCOVERY_TTL_MS
      if (cacheOptions.nowMs - cached.checkedAt < ttl) {
        return cached.candidates
      }
    }
    const errBefore = hadError
    const [shallow, conversations] = await Promise.all([transcript(session), directories(brainPath)])
    const nested = await Promise.all(conversations.map(async conversation => {
      if (!await isDirectory(conversation)) return []
      const generated = join(conversation, '.system_generated')
      const logs = join(generated, 'logs')
      const convShallow = await transcript(conversation)
      if (!await isDirectory(generated) || !await isDirectory(logs)) return convShallow
      return convShallow.concat(await transcript(logs))
    }))
    const candidates = shallow.concat(nested.flat())
    if (cacheOptions) {
      if (signal.aborted || (!errBefore && hadError)) {
        cacheOptions.cache.delete(session)
      } else {
        let maxFileMtimeMs = 0
        for (const item of candidates) {
          if (item.mtimeMs > maxFileMtimeMs) maxFileMtimeMs = item.mtimeMs
        }
        cacheOptions.cache.set(session, {
          sessionMtimeMs,
          brainMtimeMs,
          checkedAt: cacheOptions.nowMs,
          maxFileMtimeMs,
          candidates,
          incomplete: false
        })
      }
    }
    return candidates
  }))
  if (signal.aborted) {
    markIncomplete()
    return []
  }
  return found.flat()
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
  const prior = previous && file.size - previous.end <= MAX_LINE && await appended(file, previous) ? previous : undefined
  const parser = prior?.parser ?? transcriptParser(file.agent, fallbackId(file))
  const pending: { line: string; oversizedBytes: number }[] = []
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
    if (prior) pending.push({ line, oversizedBytes })
    else if (oversizedBytes) parser.addOversizedOutput(line, oversizedBytes)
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
  signal.throwIfAborted()
  const cleanEnd = !line && !oversizedBytes && suffix.at(-1) === 10
  if (!cleanEnd) accept('', true)
  for (const entry of pending) {
    if (entry.oversizedBytes) parser.addOversizedOutput(entry.line, entry.oversizedBytes)
    else if (entry.line.trim()) parser.add(entry.line)
  }
  const data = parser.finish(file.mtimeMs)
  if (data) data.updatedAt ||= file.mtimeMs
  return {
    data,
    cursor: cleanEnd ? { end: file.size, mtimeMs: file.mtimeMs, suffix, parser } : undefined
  }
}

export type AuditScanOptions = {
  cutoffMs?: number
  pinnedPaths?: ReadonlySet<string>
  pinnedSessionIds?: ReadonlySet<string>
  forceDiscovery?: boolean
}

export type AuditSnapshot = { raw: Iterable<Measurement>; indexes: Iterable<Measurement>; revision?: number }

export type FileAuditor = {
  scan(signal: AbortSignal, publish: (snapshot: AuditSnapshot) => void, options?: AuditScanOptions): Promise<void>
  invalidateDiscovery?(): void
}

function isPinnedMeasurement(row: Measurement, options?: AuditScanOptions): boolean {
  const ids = options?.pinnedSessionIds
  if (!ids?.size) return false
  const id = row.id.toLowerCase()
  return ids.has(id) || ids.has(`${row.agent}:${id}`)
}

function isPinnedCandidate(file: Candidate, options?: AuditScanOptions, existingData?: Measurement): boolean {
  if (options?.pinnedPaths?.has(file.path)) return true
  const ids = options?.pinnedSessionIds
  if (!ids?.size) return false
  const fb = fallbackId(file).toLowerCase()
  if (ids.has(fb) || ids.has(`${file.agent}:${fb}`)) return true
  if (existingData) {
    const id = existingData.id.toLowerCase()
    if (ids.has(id) || ids.has(`${existingData.agent}:${id}`)) return true
  }
  return false
}

export function createFileAudit({ home = homedir(), orcaHome = env.APPDATA ? join(env.APPDATA, 'orca') : join(home, '.config', 'orca'),
  list = readDirectory }: { home?: string; orcaHome?: string; list?: ReadDirectory } = {}): FileAuditor {
  const files = new Map<string, CacheEntry<Measurement>>()
  const indexes = new Map<string, CacheEntry<Measurement[]>>()
  const cursors = new Map<string, Cursor>()
  const dirCache = new Map<string, DirDiscoveryCache>()
  const agySessionCache = new Map<string, AgySessionCache>()
  let scanQueue = Promise.resolve()
  let revision = 0
  let lastCutoffMs = 0

  function snapshot(cutoffMs = 0, options?: AuditScanOptions): AuditSnapshot {
    const allIndexes = Array.from(indexes.values()).flatMap(entry => entry.data)
    const filteredIndexes = cutoffMs > 0
      ? allIndexes.filter(row => row.updatedAt >= cutoffMs || isPinnedMeasurement(row, options))
      : allIndexes
    return {
      raw: Array.from(files.values(), entry => entry.data),
      indexes: filteredIndexes,
      revision
    }
  }

  async function scan(signal: AbortSignal, publish: (snapshot: AuditSnapshot) => void, options?: AuditScanOptions): Promise<void> {
    if (signal.aborted) return
    const cutoffMs = typeof options?.cutoffMs === 'number' && Number.isFinite(options.cutoffMs) && options.cutoffMs > 0
      ? options.cutoffMs
      : 0
    const widened = lastCutoffMs > 0 && (cutoffMs === 0 || cutoffMs < lastCutoffMs)
    if (options?.forceDiscovery || widened) {
      dirCache.clear()
      agySessionCache.clear()
    }
    if (cutoffMs !== lastCutoffMs) {
      lastCutoffMs = cutoffMs
      revision++
    }

    for (const agent of ['claude', 'codex'] as const) {
      const path = join(orcaHome, 'orca-' + agent + '-usage.json')
      try {
        const stamp = await fingerprint(path)
        if (signal.aborted) return
        if (!stamp) {
          if (indexes.delete(path)) revision++
        } else if (!unchanged(stamp, indexes.get(path))) {
          const json = JSON.parse((await readFile(path, { encoding: 'utf8', signal })).replace(/^\uFEFF/, ''))
          if (!signal.aborted) {
            indexes.set(path, { ...stamp, data: readUsageIndex(agent, json) })
            revision++
          }
        }
      } catch { /* an index rewrite may be in flight */ }
    }
    if (signal.aborted) return
    publish(snapshot(cutoffMs, options))

    const nowMs = Date.now()
    const isPinned = (file: Candidate) => isPinnedCandidate(file, options, files.get(file.path)?.data)
    const forceDiscovery = Boolean(options?.forceDiscovery)
    const incompleteRoots = new Set<string>()
    const transcriptRoots = [
      { root: join(home, '.claude', 'projects'), agent: 'claude' },
      { root: join(home, '.codex', 'sessions'), agent: 'codex' },
      { root: join(orcaHome, 'agy-sessions'), agent: 'antigravity' }
    ] as const
    const discoveredAll = (await Promise.all(transcriptRoots.map(({ root, agent }) => {
      const markIncomplete = () => incompleteRoots.add(root)
      return agent === 'antigravity'
        ? discoverAgy(root, signal, markIncomplete, list, { cache: agySessionCache, nowMs, cutoffMs, forceDiscovery, isPinned })
        : discover(root, agent, signal, markIncomplete, list, { cache: dirCache, nowMs, cutoffMs, forceDiscovery, isPinned })
    }))).flat()
    if (signal.aborted) return

    const discovered = cutoffMs > 0
      ? discoveredAll.filter(file => file.mtimeMs >= cutoffMs || isPinned(file))
      : discoveredAll
    const present = new Set(discovered.map(file => file.path))
    for (const path of files.keys()) {
      if (present.has(path) || [...incompleteRoots].some(root => {
        const fromRoot = relative(root, path)
        return fromRoot !== '..' && !fromRoot.startsWith('..' + sep) && !isAbsolute(fromRoot)
      })) continue
      files.delete(path)
      cursors.delete(path)
      revision++
    }
    const changed = discovered.filter(file => !unchanged(file, files.get(file.path)))
    changed.sort((a, b) => b.mtimeMs - a.mtimeMs)

    let lastPublish = performance.now()
    for (const file of changed) {
      if (signal.aborted) return
      try {
        const latest = await fingerprint(file.path)
        const { data, cursor } = latest?.size ? await parse({ ...file, ...latest }, signal, cursors.get(file.path)) : {}
        if (signal.aborted) return
        cursors.delete(file.path)
        if (data && latest) {
          files.set(file.path, { ...latest, data: { ...data, fileMtimeMs: latest.mtimeMs } })
          revision++
        } else if (files.delete(file.path)) {
          revision++
        }
        if (data && cursor && cursor.mtimeMs >= Date.now() - HOT_WINDOW_MS) {
          if (cursors.size >= HOT_FILES) {
            const oldest = [...cursors].sort((a, b) => a[1].mtimeMs - b[1].mtimeMs)[0]
            if (oldest[1].mtimeMs <= cursor.mtimeMs) cursors.delete(oldest[0])
          }
          if (cursors.size < HOT_FILES) cursors.set(file.path, cursor)
        }
      } catch { /* continue on a truncated, locked or removed transcript */ }
      if (performance.now() - lastPublish >= 750) {
        publish(snapshot(cutoffMs, options))
        lastPublish = performance.now()
      }
    }
    if (!signal.aborted) publish(snapshot(cutoffMs, options))
  }

  return {
    scan(signal: AbortSignal, publish: (snapshot: AuditSnapshot) => void, options?: AuditScanOptions): Promise<void> {
      const result = scanQueue.then(() => scan(signal, publish, options))
      scanQueue = result.catch(() => {})
      return result
    },
    invalidateDiscovery(): void {
      dirCache.clear()
      agySessionCache.clear()
    }
  }
}
