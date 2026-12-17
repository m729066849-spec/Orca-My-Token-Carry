import { randomUUID } from 'node:crypto'
import { link, lstat, mkdir, open, readFile, rename, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { TextDecoder } from 'node:util'

export type CodexSyncResult = { synced: boolean; configuredLimit: number | null; error?: string }

const key = 'model_auto_compact_token_limit'
const keyPattern = new RegExp("^[ \\t]*([\"']?)" + key + "\\1[ \\t]*=[ \\t]*")
const integerPattern = /^([+-]?[0-9][0-9_]*|0x[0-9a-fA-F_]+|0o[0-7_]+|0b[01_]+)[ \t]*(?:#.*)?$/
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException)?.code
}

function conflict(): Error {
  return new Error('Codex config.toml 在同步期间被外部修改，请重试')
}

async function readConfig(path: string): Promise<{ bytes: Buffer; mode: number } | null> {
  try {
    const metadata = await lstat(path)
    if (!metadata.isFile()) throw new Error('Codex config.toml 不是普通文件')
    return { bytes: await readFile(path), mode: metadata.mode }
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return null
    throw error
  }
}

async function replaceConfig(path: string, original: Awaited<ReturnType<typeof readConfig>>, next: string): Promise<void> {
  const bytes = Buffer.from(next)
  if (original?.bytes.equals(bytes)) return
  const directory = dirname(path)
  if (!original) await mkdir(directory, { recursive: true })
  const temporary = join(directory, '.omtc-codex-' + randomUUID() + '.tmp')
  const handle = await open(temporary, 'wx', original?.mode ?? 0o600)
  try {
    try { await handle.writeFile(bytes) } finally { await handle.close() }
    if (!original) {
      try { await link(temporary, path) } catch (error) {
        if (errorCode(error) === 'EEXIST') throw conflict()
        throw error
      }
      return
    }
    for (let attempt = 0; ; attempt++) {
      const current = await readConfig(path)
      if (!current?.bytes.equals(original.bytes)) throw conflict()
      try {
        await rename(temporary, path)
        return
      } catch (error) {
        const code = errorCode(error)
        if (process.platform !== 'win32' || attempt >= 3 || (code !== 'EPERM' && code !== 'EBUSY')) throw error
        await delay(40)
      }
    }
  } finally {
    await unlink(temporary).catch(error => { if (errorCode(error) !== 'ENOENT') throw error })
  }
}

export function defaultCodexConfigPath(): string {
  return join(homedir(), '.codex', 'config.toml')
}

function scanTopLevel(body: string): {
  topEnd: number
  existing: { valueStart: number; valueEnd: number } | null
} {
  let offset = 0
  let depth = 0
  let quote = ''
  for (const line of body.split(/(?<=\n)/)) {
    const content = line.replace(/\r?\n$/, '')
    if (depth === 0 && !quote) {
      if (content.trimStart().startsWith('[')) return { topEnd: offset, existing: null }
      const assignment = keyPattern.exec(content)
      if (assignment) {
        const valueStart = assignment[0].length
        const value = integerPattern.exec(content.slice(valueStart))
        if (!value) throw new Error(key + ' must be a TOML integer')
        return {
          topEnd: body.length,
          existing: { valueStart: offset + valueStart, valueEnd: offset + valueStart + value[1].length }
        }
      }
    }

    // Multiline strings and arrays can contain lines that look like table headers or assignments.
    for (let index = 0; index < content.length; index++) {
      const char = content[index]
      if (quote) {
        if (char === '\\' && quote[0] === '"') {
          index++
        } else if (content.startsWith(quote, index)) {
          index += quote.length - 1
          if (quote.length === 3) {
            while (content[index + 1] === char) index++
          }
          quote = ''
        }
      } else if (char === '#') {
        break
      } else if (char === '"' || char === "'") {
        const triple = char.repeat(3)
        quote = content.startsWith(triple, index) ? triple : char
        index += quote.length - 1
      } else if (char === '[') {
        depth++
      } else if (char === ']') {
        depth--
      }
    }
    offset += line.length
  }
  return { topEnd: body.length, existing: null }
}

export async function writeCodexAutoCompactLimit(path: string, limit: number, expectedLimit?: number): Promise<CodexSyncResult> {
  try {
    const configuredLimit = Math.max(1, Math.round(limit))
    if (!Number.isSafeInteger(configuredLimit)) throw new Error(key + ' must be a safe integer')
    const assignment = key + ' = ' + configuredLimit
    const original = await readConfig(path)
    if (original === null) {
      if (expectedLimit !== undefined) throw conflict()
      await replaceConfig(path, original, assignment + '\n')
      return { synced: true, configuredLimit }
    }

    const raw = utf8.decode(original.bytes)
    const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
    const body = raw.slice(bom.length)
    const { topEnd, existing } = scanTopLevel(body)
    if (expectedLimit !== undefined && (!existing || Number(body.slice(existing.valueStart, existing.valueEnd).replace(/_/g, '')) !== expectedLimit)) {
      throw conflict()
    }
    const eol = body.includes('\r\n') ? '\r\n' : '\n'
    let next: string
    if (existing) {
      next = body.slice(0, existing.valueStart) + configuredLimit + body.slice(existing.valueEnd)
    } else if (!body.length) {
      next = assignment + '\n'
    } else if (topEnd === 0) {
      next = assignment + eol + eol + body
    } else if (topEnd === body.length) {
      const separator = body.endsWith('\n') ? '' : eol
      next = body + separator + assignment + eol
    } else {
      let at = topEnd
      while (at > 0 && (body[at - 1] === '\r' || body[at - 1] === '\n')) at--
      next = body.slice(0, at) + eol + assignment + body.slice(at)
    }
    await replaceConfig(path, original, bom + next)
    return { synced: true, configuredLimit }
  } catch (error) {
    return { synced: false, configuredLimit: null, error: error instanceof Error ? error.message : String(error) }
  }
}

export async function readCodexAutoCompactLimit(path: string): Promise<number | null> {
  try {
    return await inspectCodexAutoCompactLimit(path)
  } catch {
    return null
  }
}

// Ownership reconciliation must distinguish absent keys from unreadable/malformed files.
export async function inspectCodexAutoCompactLimit(path: string): Promise<number | null> {
  const original = await readConfig(path)
  if (original === null) return null
  const body = utf8.decode(original.bytes).replace(/^\uFEFF/, '')
  const { existing } = scanTopLevel(body)
  return existing ? Number(body.slice(existing.valueStart, existing.valueEnd).replace(/_/g, '')) : null
}

export async function clearCodexAutoCompactLimit(path: string, expectedLimit?: number): Promise<CodexSyncResult> {
  try {
    const original = await readConfig(path)
    if (original === null) return { synced: true, configuredLimit: null }
    const raw = utf8.decode(original.bytes)
    const bom = raw.startsWith('\uFEFF') ? '\uFEFF' : ''
    const body = raw.slice(bom.length)
    const { existing } = scanTopLevel(body)
    if (existing && expectedLimit !== undefined && Number(body.slice(existing.valueStart, existing.valueEnd).replace(/_/g, '')) !== expectedLimit) {
      return { synced: false, configuredLimit: null, error: 'Codex 阈值已被外部修改，未撤销外部值' }
    }
    if (existing) {
      const start = body.lastIndexOf('\n', existing.valueStart) + 1
      const newline = body.indexOf('\n', existing.valueEnd)
      const end = newline < 0 ? body.length : newline + 1
      const comment = body.slice(existing.valueEnd, end).indexOf('#')
      const suffix = comment < 0 ? '' : body.slice(existing.valueEnd + comment, end)
      await replaceConfig(path, original, bom + body.slice(0, start) + suffix + body.slice(end))
    }
    return { synced: true, configuredLimit: null }
  } catch (error) {
    return { synced: false, configuredLimit: null, error: error instanceof Error ? error.message : String(error) }
  }
}
