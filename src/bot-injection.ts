import { randomUUID } from 'node:crypto'
import { watch, type FSWatcher } from 'node:fs'
import { lstat, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { BotSyncStatus } from './protocol'

const beginMarker = Buffer.from('<!-- omtc:bot-orchestration:begin -->')
const endMarker = Buffer.from('<!-- omtc:bot-orchestration:end -->')

export function reconcileSoul(source: Buffer, text: string | null): Buffer {
  const start = source.indexOf(beginMarker)
  const content = text === null ? null : Buffer.from('\n' + text + '\n')
  const body = content && Buffer.concat([beginMarker, content, endMarker])
  if (start < 0) {
    const end = source.indexOf(endMarker)
    if (content && end >= content.length && source.subarray(end - content.length, end).equals(content)) {
      return Buffer.concat([source.subarray(0, end - content.length), beginMarker, source.subarray(end - content.length)])
    }
    return body ? Buffer.concat([source, body]) : source
  }
  const end = source.indexOf(endMarker, start + beginMarker.length)
  if (end < 0) {
    const first = start + beginMarker.length
    if (content && source.subarray(first, first + content.length).equals(content)) {
      const boundary = first + content.length
      return Buffer.concat([source.subarray(0, boundary), endMarker, source.subarray(boundary)])
    }
    throw new Error('SOUL.md 的 omtc 托管块缺少结束标记')
  }
  const before = source.subarray(0, start)
  const after = source.subarray(end + endMarker.length)
  return body ? Buffer.concat([before, body, after]) : Buffer.concat([before, after])
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT'
}

export function cleanSoul(source: Buffer): { next: Buffer; removedBlocks: number } {
  let next = source
  let removedBlocks = 0
  while (true) {
    const start = next.indexOf(beginMarker)
    if (start < 0) break
    const end = next.indexOf(endMarker, start + beginMarker.length)
    if (end < 0) {
      next = Buffer.concat([next.subarray(0, start), next.subarray(start + beginMarker.length)])
      break
    }
    next = Buffer.concat([next.subarray(0, start), next.subarray(end + endMarker.length)])
    removedBlocks++
  }
  const orphanEnd = next.indexOf(endMarker)
  if (orphanEnd >= 0) next = Buffer.concat([next.subarray(0, orphanEnd), next.subarray(orphanEnd + endMarker.length)])
  return { next, removedBlocks }
}

export async function cleanAllSoulBlocks(root: string): Promise<{ scannedBots: number; cleanedBots: number; removedBlocks: number; lastError: string | null }> {
  let scannedBots = 0
  let cleanedBots = 0
  let removedBlocks = 0
  let lastError: string | null = null
  let dirs: Array<{ name: string; isDirectory(): boolean }>
  try {
    dirs = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if (missing(error)) return { scannedBots: 0, cleanedBots: 0, removedBlocks: 0, lastError: null }
    return { scannedBots: 0, cleanedBots: 0, removedBlocks: 0, lastError: error instanceof Error ? error.message : String(error) }
  }
  for (const dir of dirs) {
    if (!dir.isDirectory()) continue
    scannedBots++
    try {
      const path = join(root, dir.name, 'SOUL.md')
      const metadata = await lstat(path).catch(error => { if (!missing(error)) throw error })
      if (!metadata) continue
      if (!metadata.isFile()) throw new Error('SOUL.md 不是普通文件')
      const original = await readFile(path)
      const { next, removedBlocks: count } = cleanSoul(original)
      if (!next.equals(original)) {
        await writeSoulBytes(path, original, next, metadata.mode)
        cleanedBots++
        removedBlocks += count
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
  }
  return { scannedBots, cleanedBots, removedBlocks, lastError }
}

async function writeSoulBytes(path: string, original: Buffer, next: Buffer, mode = 0o600, exists = true): Promise<void> {
  if (next.equals(original)) return
  const temporary = join(dirname(path), '.omtc-soul-' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, next, { flag: 'wx', mode })
    for (let attempt = 0; ; attempt++) {
      const current = await readFile(path).catch(error => { if (!missing(error)) throw error })
      if (exists ? !current?.equals(original) : current !== undefined) throw new Error('SOUL.md 在同步时发生变更')
      try {
        await rename(temporary, path)
        return
      } catch (error) {
        const code = (error as NodeJS.ErrnoException)?.code
        if (process.platform !== 'win32' || attempt >= 3 || (code !== 'EBUSY' && code !== 'EPERM')) throw error
        await delay(40 * 2 ** attempt)
      }
    }
  } finally {
    await unlink(temporary).catch(error => { if (!missing(error)) throw error })
  }
}

async function updateSoul(path: string, text: string | null): Promise<void> {
  const metadata = await lstat(path).catch(error => { if (!missing(error)) throw error })
  if (metadata && !metadata.isFile()) throw new Error('SOUL.md 不是普通文件')
  if (!metadata && text === null) return
  const original = metadata ? await readFile(path) : Buffer.alloc(0)
  const next = reconcileSoul(original, text)
  await writeSoulBytes(path, original, next, metadata?.mode ?? 0o600, Boolean(metadata))
}

export function createBotSync(root: string, getText: () => string | null, publish: (status: BotSyncStatus) => void) {
  const watchers = new Map<string, FSWatcher>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let queue = Promise.resolve()
  let stopped = false

  function schedule() {
    if (stopped) return
    clearTimeout(timer)
    timer = setTimeout(() => { void sync() }, 90)
    timer.unref()
  }

  function forget(path: string) {
    watchers.get(path)?.close()
    watchers.delete(path)
  }

  async function reconcile() {
    let lastError: string | null = null
    let syncedBots = 0
    let totalBots = 0
    const desired = new Set<string>()
    const observe = (path: string, match: (event: string, name: string | null) => boolean) => {
      desired.add(path)
      if (watchers.has(path)) return
      const watcher = watch(path, { persistent: false }, (event, name) => { if (match(event, name)) schedule() })
      watcher.on('error', error => {
        watcher.close()
        if (watchers.get(path) === watcher) watchers.delete(path)
        if (!stopped) publish({ syncedBots, totalBots, watching: false, lastError: error.message })
        schedule()
      })
      watchers.set(path, watcher)
    }
    const report = (error: unknown) => { lastError = error instanceof Error ? error.message : String(error) }
    const text = getText()
    let ancestor = dirname(root)
    for (let child = root; ; child = ancestor, ancestor = dirname(ancestor)) {
      const watchedChild = child
      try {
        observe(ancestor, (event, name) => {
          if (name && name !== basename(watchedChild)) return false
          if (event === 'rename') {
            for (const path of [...watchers.keys()]) {
              if (path === watchedChild || dirname(path) === watchedChild) forget(path)
            }
          }
          return true
        })
        break
      } catch (error) {
        if (!missing(error) || ancestor === dirname(ancestor)) { report(error); break }
      }
    }
    try {
      observe(root, (event, name) => {
        if (event === 'rename' && name) forget(join(root, name))
        return true
      })
      const dirs = await readdir(root, { withFileTypes: true })
      for (const dir of dirs) {
        if (stopped) break
        if (!dir.isDirectory()) continue
        const bot = join(root, dir.name)
        try { observe(bot, (_event, name) => !name || name === 'bot.json' || name === 'SOUL.md') } catch (error) { if (!missing(error)) report(error) }
        try {
          if (!(await lstat(join(bot, 'bot.json'))).isFile()) continue
        } catch (error) {
          if (!missing(error)) report(error)
          continue
        }
        totalBots++
        try {
          await updateSoul(join(bot, 'SOUL.md'), text)
          if (text !== null) syncedBots++
        } catch (error) { report(error) }
      }
    } catch (error) {
      if (!missing(error)) report(error)
    } finally {
      for (const [path, watcher] of watchers) {
        if (desired.has(path) && !stopped) continue
        watcher.close()
        watchers.delete(path)
      }
      if (!stopped) publish({ syncedBots, totalBots, watching: watchers.has(root) || watchers.has(ancestor), lastError })
    }
  }

  function sync() {
    queue = queue.then(() => stopped ? undefined : reconcile())
    return queue
  }

  return {
    sync,
    async clean() {
      const run = queue.then(async () => {
        clearTimeout(timer)
        const result = await cleanAllSoulBlocks(root)
        publish({ syncedBots: 0, totalBots: result.scannedBots, watching: watchers.has(root) && !stopped, lastError: result.lastError })
        return result
      })
      queue = run.then(() => undefined, () => undefined)
      return run
    },
    async close(options: { cleanSoul?: boolean } = {}) {
      stopped = true
      clearTimeout(timer)
      for (const watcher of watchers.values()) watcher.close()
      watchers.clear()
      await queue
      if (options.cleanSoul !== false) {
        const result = await cleanAllSoulBlocks(root)
        if (result.lastError) throw new Error(result.lastError)
      }
    }
  }
}
