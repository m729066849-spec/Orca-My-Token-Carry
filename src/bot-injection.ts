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

async function updateSoul(path: string, text: string | null): Promise<void> {
  const metadata = await lstat(path).catch(error => { if (!missing(error)) throw error })
  if (metadata && !metadata.isFile()) throw new Error('SOUL.md 不是普通文件')
  const original = metadata ? await readFile(path) : Buffer.alloc(0)
  const next = reconcileSoul(original, text)
  if (next.equals(original)) return
  const temporary = join(dirname(path), '.omtc-soul-' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, next, { flag: 'wx', mode: metadata?.mode ?? 0o600 })
    for (let attempt = 0; ; attempt++) {
      const current = await readFile(path).catch(error => { if (!missing(error)) throw error })
      if (metadata ? !current?.equals(original) : current !== undefined) throw new Error('SOUL.md 在同步时发生变更')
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
    async close() {
      stopped = true
      clearTimeout(timer)
      for (const watcher of watchers.values()) watcher.close()
      watchers.clear()
      await queue
    }
  }
}
