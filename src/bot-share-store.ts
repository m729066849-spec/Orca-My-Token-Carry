import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { isRecord } from './bot-share-crypto.ts'

export type BotShareDevice = { runtimeId: string; deviceId: string; deviceToken: string; endpoint: string; hostPublicKeyB64: string; scope: 'runtime'; pairedAt: number; lastVerifiedAt: number }
export type BotShareSession = { sessionId: string; chatId: string; botId: string; createdAt: number }
export type BotShareVisitor = { id: string; label: string; botId: string; tokenHash: string; createdAt: number; revokedAt: number | null; sessions: BotShareSession[] }
type ShareState = { visitors: BotShareVisitor[] }
const emptyState: ShareState = { visitors: [] }
export const visitorHash = (token: string) => createHash('sha256').update(token).digest('hex')
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
export const validVisitorToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)
export const deviceTokenPattern = /^[0-9a-f]{48,128}$/
export function publicVisitor(visitor: BotShareVisitor) {
  const { id, label, botId, createdAt, revokedAt, sessions } = visitor
  return { id, label, botId, createdAt, revokedAt, sessionCount: sessions.length }
}
function validSession(value: unknown): value is BotShareSession {
  return isRecord(value) && typeof value.sessionId === 'string' && typeof value.chatId === 'string' && typeof value.botId === 'string' && typeof value.createdAt === 'number'
}
function validVisitor(value: unknown): value is BotShareVisitor {
  return isRecord(value) && typeof value.id === 'string' && typeof value.label === 'string' && typeof value.botId === 'string' &&
    isHash(value.tokenHash) && typeof value.createdAt === 'number' && (value.revokedAt === null || typeof value.revokedAt === 'number') &&
    Array.isArray(value.sessions) && value.sessions.every(validSession)
}
async function readJson(path: string): Promise<unknown> {
  try { return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')) }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
}

export class BotShareStore {
  private tail = Promise.resolve()
  private readonly statePath: string
  private readonly devicePath: string
  private readonly dataDir: string
  constructor(dataDir: string) {
    this.dataDir = dataDir
    this.statePath = join(dataDir, 'bot-share-state.json')
    this.devicePath = join(dataDir, 'bot-share-device.json')
  }
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.tail.then(operation)
    this.tail = pending.then(() => {}, () => {})
    return pending
  }
  private async writeJson(path: string, value: unknown) {
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    const temp = path + '.' + randomUUID() + '.tmp'
    try {
      const handle = await open(temp, 'wx', 0o600)
      try { await handle.writeFile(JSON.stringify(value) + '\n', 'utf8'); await handle.sync() }
      finally { await handle.close() }
      await rename(temp, path)
    } finally { await rm(temp, { force: true }).catch(() => {}) }
  }
  private async readState(): Promise<ShareState> {
    const value = await readJson(this.statePath)
    if (value === null) return structuredClone(emptyState)
    if (!isRecord(value) || !Array.isArray(value.visitors) || !value.visitors.every(validVisitor)) throw new Error('Invalid sharing state')
    return { visitors: value.visitors }
  }
  readDevice() {
    return this.serialize(async (): Promise<BotShareDevice | null> => {
      const value = await readJson(this.devicePath)
      if (value === null) return null
      if (!isRecord(value) || typeof value.runtimeId !== 'string' || typeof value.deviceId !== 'string' || typeof value.deviceToken !== 'string' ||
          !deviceTokenPattern.test(value.deviceToken) || typeof value.endpoint !== 'string' || typeof value.hostPublicKeyB64 !== 'string' ||
          value.scope !== 'runtime' || typeof value.pairedAt !== 'number' || typeof value.lastVerifiedAt !== 'number') throw new Error('Invalid sharing device record')
      return value as BotShareDevice
    })
  }
  saveDevice(device: BotShareDevice) { return this.serialize(() => this.writeJson(this.devicePath, device)) }
  clearDevice() { return this.serialize(() => rm(this.devicePath, { force: true })) }
  listVisitors() { return this.serialize(async () => (await this.readState()).visitors.map(publicVisitor)) }
  findVisitor(id: string) { return this.serialize(async () => (await this.readState()).visitors.find(visitor => visitor.id === id)) }
  createVisitor(botId: string, label: string) {
    return this.serialize(async () => {
      const state = await this.readState()
      if (state.visitors.length >= 1024) throw new Error('Visitor limit reached')
      const token = randomBytes(32).toString('base64url')
      const visitor: BotShareVisitor = { id: randomUUID(), label, botId, tokenHash: visitorHash(token), createdAt: Date.now(), revokedAt: null, sessions: [] }
      state.visitors.push(visitor)
      await this.writeJson(this.statePath, state)
      return { visitor: publicVisitor(visitor), token }
    })
  }
  revokeVisitor(id: string) {
    return this.serialize(async () => {
      const state = await this.readState()
      const visitor = state.visitors.find(entry => entry.id === id)
      if (!visitor || visitor.revokedAt !== null) return false
      visitor.revokedAt = Date.now()
      await this.writeJson(this.statePath, state)
      return true
    })
  }
  authenticate(token: string, botId: string) {
    return this.serialize(async () => {
      if (!validVisitorToken(token)) return undefined
      const hash = Buffer.from(visitorHash(token), 'hex')
      let matched: BotShareVisitor | undefined
      for (const visitor of (await this.readState()).visitors) {
        if (timingSafeEqual(hash, Buffer.from(visitor.tokenHash, 'hex')) && visitor.botId === botId && visitor.revokedAt === null) matched = visitor
      }
      return matched
    })
  }
  findSession(visitorId: string, sessionId: string) {
    return this.serialize(async () => (await this.readState()).visitors.find(visitor => visitor.id === visitorId)?.sessions.find(session => session.sessionId === sessionId))
  }
  allocateSession(visitorId: string, botId: string, allocate: () => Promise<string>) {
    return this.serialize(async () => {
      const state = await this.readState()
      const visitor = state.visitors.find(entry => entry.id === visitorId && entry.botId === botId && entry.revokedAt === null)
      if (!visitor) return { error: 'forbidden' } as const
      if (visitor.sessions.length >= 32) return { error: 'session_limit' } as const
      const sessionId = await allocate()
      if (state.visitors.some(entry => entry.sessions.some(session => session.sessionId === sessionId))) return { error: 'session_conflict' } as const
      const session = { sessionId, chatId: sessionId, botId, createdAt: Date.now() }
      visitor.sessions.push(session)
      await this.writeJson(this.statePath, state)
      return { session } as const
    })
  }
}
