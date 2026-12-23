import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { homedir } from 'node:os'
import { agentSessionPayloadFingerprint } from './bot-share-crypto.ts'
import { BotShareStore } from './bot-share-store.ts'
import { BotShareWs } from './bot-share-ws.ts'

export type BotShareServerOptions = {
  port: number; lan: boolean; origin: string; store: BotShareStore; connection: BotShareWs
  botId: string; onEvent?: (event: unknown) => void; subscribeEvents?: (visitorId: string, listener: (event: unknown) => void) => () => void
}
const cookieName = 'omtc_share_session'
const blockedMethods = /^(memory\.|tools\.|agentSession\.delete$|bots\.share\.|bots\.(update|delete)$|settings\.|pairing\.|computer\.|terminal\.|browser\.|file\.|access\.|automation\.|groups\.)/
const maxBody = 2 * 1024 * 1024
function headers(res: ServerResponse) {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
  res.setHeader('Cache-Control', 'no-store')
}
function send(res: ServerResponse, status: number, value: unknown) {
  headers(res)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value, (_key, item) => typeof item === 'string' ? item.split(homedir()).join('~') : item))
}
function parseCookie(value: string | undefined) {
  return value?.split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
}

export class BotShareServer {
  private server?: Server
  private sessions = new Map<string, string>()
  private sseClients = new Set<ServerResponse>()
  private failures = new Map<string, { count: number; until: number }>()
  private uploadBuffers = new Map<string, { visitorId: string; sessionId: string; byteLength: number; receivedBytes: number }>()
  private uploadedPaths = new Map<string, Map<string, string>>()
  private streamAborts = new Map<string, AbortController>()

  private options: BotShareServerOptions

  constructor(options: BotShareServerOptions) { this.options = options }

  listen() {
    if (this.server) return Promise.resolve()
    if (this.options.lan && (this.options.port === 0 || !this.options.origin)) throw new Error('LAN sharing requires a fixed port and Origin')
    if (this.options.origin) {
      const origin = new URL(this.options.origin)
      if (!['http:', 'https:'].includes(origin.protocol) || origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password || this.options.origin.includes('*')) throw new Error('Invalid sharing Origin')
    }
    this.server = createServer((req, res) => { void this.handle(req, res).catch(() => send(res, 500, { error: 'internal_error' })) })
    return new Promise<void>((resolve, reject) => {
      const server = this.server!
      server.once('error', reject)
      server.listen(this.options.port, this.options.lan ? '0.0.0.0' : '127.0.0.1', () => {
        server.removeListener('error', reject)
        resolve()
      })
    })
  }

  address() { return this.server?.address() }

  private async body(req: IncomingMessage) {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > maxBody) throw Object.assign(new Error('Request too large'), { status: 413 })
      chunks.push(chunk)
    }
    if (size === 0) return {}
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown> }
    catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }) }
  }

  private validateRequest(req: IncomingMessage) {
    const host = req.headers.host || ''
    if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(host) && !this.options.origin) return false
    if (this.options.origin) {
      let configured: URL
      try { configured = new URL(this.options.origin) } catch { return false }
      const allowedHosts = new Set(['localhost', '127.0.0.1', configured.host])
      if (!allowedHosts.has(host)) return false
      if (req.headers.origin && req.headers.origin !== configured.origin) return false
    } else if (req.headers.origin) {
      try { if (new URL(req.headers.origin).host !== host) return false } catch { return false }
    }
    const site = req.headers['sec-fetch-site']
    if (site && site !== 'same-origin' && site !== 'none') return false
    const mode = req.headers['sec-fetch-mode']
    if (mode && mode !== 'same-origin' && mode !== 'navigate' && mode !== 'cors') return false
    return true
  }

  private async visitor(req: IncomingMessage, url: URL) {
    const cookie = parseCookie(req.headers.cookie)
    if (!cookie) return undefined
    const cookieHash = createHash('sha256').update(cookie).digest()
    let visitorId: string | undefined
    for (const [storedHash, id] of this.sessions) {
      const expected = Buffer.from(storedHash, 'hex')
      if (expected.length === cookieHash.length && timingSafeEqual(cookieHash, expected)) visitorId = id
    }
    if (!visitorId) return undefined
    const all = await this.options.store.findVisitor(visitorId)
    return all?.revokedAt === null ? all : undefined
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url || '/', 'http://localhost')
    if (!this.validateRequest(req)) return send(res, 403, { error: 'forbidden' })
    if (url.pathname === '/share/api/login' && req.method === 'POST') {
      const key = req.socket.remoteAddress || 'unknown'
      const failure = this.failures.get(key)
      if (failure && failure.until > Date.now() && failure.count >= 8) return send(res, 429, { error: 'rate_limited' })
      const input = await this.body(req)
      if (typeof input.token !== 'string') return send(res, 401, { error: 'unauthorized' })
      const visitor = await this.options.store.authenticate(input.token, this.options.botId)
      if (!visitor) {
        const next = failure?.until && failure.until < Date.now() ? { count: 1, until: Date.now() + 60000 } : { count: (failure?.count || 0) + 1, until: Date.now() + 60000 }
        this.failures.set(key, next)
        return send(res, 401, { error: 'unauthorized' })
      }
      const session = randomBytes(32).toString('base64url')
      this.sessions.set(createHash('sha256').update(session).digest('hex'), visitor.id)
      headers(res)
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Set-Cookie': cookieName + '=' + session + '; HttpOnly; SameSite=Strict; Path=/share' })
      return res.end(JSON.stringify({ ok: true }))
    }
    if (url.pathname === '/share' || url.pathname === '/share/') {
      headers(res)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end('<!doctype html><meta charset=utf-8><title>Bot share</title><main id=app></main>')
    }
    if (!url.pathname.startsWith('/share/api/')) return send(res, 404, { error: 'not_found' })
    if (req.method === 'OPTIONS') return send(res, 405, { error: 'method_not_allowed' })
    const visitor = await this.visitor(req, url)
    if (!visitor) return send(res, 401, { error: 'unauthorized' })
    if (url.pathname === '/share/api/logout' && req.method === 'POST') {
      const cookie = parseCookie(req.headers.cookie)
      if (cookie) this.sessions.delete(createHash('sha256').update(cookie).digest('hex'))
      headers(res)
      res.writeHead(204, { 'Set-Cookie': cookieName + '=; HttpOnly; SameSite=Strict; Path=/share; Max-Age=0' })
      return res.end()
    }
    if (url.pathname === '/share/api/events' && req.method === 'GET') {
      headers(res)
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' })
      this.sseClients.add(res)
      const listener = (event: unknown) => {
        if (event && typeof event === 'object' && 'visitorId' in event && event.visitorId !== visitor.id) return
        const safe = event && typeof event === 'object' && event.type === 'status' ? { type: 'status', connected: this.options.connection.ready } : event
        if (!res.destroyed && !res.writableEnded) res.write('data: ' + JSON.stringify(safe, (_key, item) => typeof item === 'string' ? item.split(homedir()).join('~') : item) + '\n\n')
      }
      const unsubscribe = this.options.subscribeEvents?.(visitor.id, listener)
      req.once('close', () => {
        unsubscribe?.()
        this.sseClients.delete(res)
        const prefix = visitor.id + ':'
        for (const [key, controller] of this.streamAborts) if (key.startsWith(prefix)) { controller.abort(); this.streamAborts.delete(key) }
      })
      return
    }
    if (req.method === 'GET' && url.pathname === '/share/api/bots') {
      const result = await this.options.connection.request<{ bots?: Array<Record<string, unknown>> }>('bots.list')
      return send(res, 200, { bots: (result?.bots || []).filter(bot => bot.id === this.options.botId) })
    }
    if (req.method === 'GET' && url.pathname === '/share/api/sessions') {
      return send(res, 200, { sessions: visitor.sessions.map(session => ({ id: session.sessionId, createdAt: session.createdAt })) })
    }
    if (req.method === 'POST' && url.pathname === '/share/api/sessions') {
      const input = await this.body(req)
      if (input.botId !== undefined && input.botId !== this.options.botId) return send(res, 403, { error: 'forbidden' })
      const allocation = await this.options.store.allocateSession(visitor.id, this.options.botId, async () => {
        const result = await this.options.connection.request<{ sessionId?: string }>('bots.session.start', { botId: this.options.botId })
        if (typeof result?.sessionId !== 'string') throw new Error('Invalid session allocation')
        return result.sessionId
      })
      return allocation.error ? send(res, 409, { error: allocation.error }) : send(res, 201, { session: allocation.session })
    }
    const parts = url.pathname.split('/').filter(Boolean)
    const sessionId = parts[3]
    const session = visitor.sessions.find(item => item.sessionId === sessionId && item.botId === this.options.botId)
    if (!sessionId || !session) return send(res, 404, { error: 'not_found' })
    if (req.method === 'POST' && parts[4] === 'subscribe') {
      const input = await this.body(req)
      if (input.cursor !== undefined && (typeof input.cursor !== 'object' || input.cursor === null)) return send(res, 400, { error: 'invalid_cursor' })
      const key = visitor.id + ':' + sessionId
      this.streamAborts.get(key)?.abort()
      const abort = new AbortController()
      this.streamAborts.set(key, abort)
      const result = await this.options.connection.request('agentSession.subscribe', {
        sessionId, ...(input.cursor ? { cursor: input.cursor } : {}),
        capabilities: { textAppend: 1, toolOutputAppend: 1 }
      }, { signal: abort.signal, stream: event => this.options.onEvent?.({ visitorId: visitor.id, sessionId, event }) }).catch(error => {
        if (this.streamAborts.get(key) === abort) this.streamAborts.delete(key)
        throw error
      })
      return send(res, 200, { subscription: result })
    }
    if (req.method === 'GET' && parts[4] === 'options') {
      return send(res, 200, { options: await this.options.connection.request('agentSession.options', { sessionId }) })
    }
    if (req.method === 'GET' && parts[4] === 'models') {
      return send(res, 200, { models: await this.options.connection.request('agentSession.modelCatalog', { sessionId }) })
    }
    if (req.method === 'GET' && parts[4] === 'history') {
      const cursor = url.searchParams.get('cursor')
      if (cursor && cursor.length > 1024) return send(res, 400, { error: 'invalid_cursor' })
      const result = await this.options.connection.request('agentSession.history', { sessionId, ...(cursor ? { cursor: JSON.parse(cursor) } : {}) })
      return send(res, 200, { history: result })
    }
    if (req.method === 'GET' && parts[4] === 'items' && !parts[5]) {
      const result = await this.options.connection.request<{ items?: Array<Record<string, unknown>> }>('bots.items.owner.list', { botId: this.options.botId, chatId: session.chatId })
      const items = (result?.items || []).filter(item => (item.chat as { id?: string } | undefined)?.id === session.chatId)
      return send(res, 200, { items })
    }
    if (req.method === 'GET' && parts[4] === 'workers') {
      const result = await this.options.connection.request('orchestration.sessionWorkers', { session: session.sessionId })
      return send(res, 200, { workers: result })
    }
    if (req.method === 'GET' && parts[4] === 'items' && parts[5]) {
      const itemId = parts[5]
      if (itemId.length > 128) return send(res, 400, { error: 'invalid_item' })
      const result = await this.options.connection.request<{ item?: Record<string, unknown> }>('bots.items.owner.show', { botId: this.options.botId, item: itemId, newest: true })
      if ((result?.item?.chat as { id?: string } | undefined)?.id !== session.chatId) return send(res, 404, { error: 'not_found' })
      return send(res, 200, { item: result.item })
    }
    if (req.method === 'POST' && parts[4] === 'items' && parts[5] && parts[6] === 'comment') {
      const input = await this.body(req)
      if (typeof input.text !== 'string' || !input.text.trim() || input.text.length > 8000 || (input.questionId !== undefined && (typeof input.questionId !== 'string' || input.questionId.length > 128))) return send(res, 400, { error: 'invalid_comment' })
      const itemId = parts[5]
      const current = await this.options.connection.request<{ item?: Record<string, unknown> }>('bots.items.owner.show', { botId: this.options.botId, item: itemId, newest: true })
      if ((current?.item?.chat as { id?: string } | undefined)?.id !== session.chatId) return send(res, 404, { error: 'not_found' })
      const result = await this.options.connection.request('bots.items.owner.comment', {
        botId: this.options.botId, item: itemId, text: input.text,
        requestId: randomBytes(16).toString('hex'),
        ...(typeof input.questionId === 'string' ? { questionId: input.questionId } : { plain: true })
      })
      return send(res, 200, { result })
    }
    if (req.method === 'POST' && parts[4] === 'uploads' && parts[5] === 'start') {
      const input = await this.body(req)
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200 || !Number.isSafeInteger(input.byteLength) || Number(input.byteLength) < 0 || Number(input.byteLength) > 50 * 1024 * 1024) return send(res, 400, { error: 'invalid_upload' })
      const result = await this.options.connection.request<{ uploadId?: string }>('agentSessionAttachment.uploadStart', { sessionId: session.sessionId, name: input.name, byteLength: input.byteLength as number })
      if (typeof result?.uploadId !== 'string') return send(res, 502, { error: 'upload_unavailable' })
      this.uploadBuffers.set(result.uploadId, { visitorId: visitor.id, sessionId: session.sessionId, byteLength: Number(input.byteLength), receivedBytes: 0 })
      return send(res, 201, { uploadId: result.uploadId })
    }
    if (req.method === 'POST' && parts[4] === 'uploads' && parts[6] === 'append') {
      const input = await this.body(req)
      const uploadId = parts[5]
      const upload = this.uploadBuffers.get(uploadId)
      if (!upload || upload.visitorId !== visitor.id || upload.sessionId !== session.sessionId || typeof input.contentBase64 !== 'string' || input.contentBase64.length > 524288 || !Number.isSafeInteger(input.offset) || input.offset !== upload.receivedBytes) return send(res, 400, { error: 'invalid_upload_chunk' })
      const bytes = Buffer.from(input.contentBase64, 'base64')
      if (bytes.toString('base64') !== input.contentBase64 || upload.receivedBytes + bytes.length > upload.byteLength) return send(res, 400, { error: 'invalid_upload_chunk' })
      const result = await this.options.connection.request('agentSessionAttachment.uploadAppend', { uploadId, offset: upload.receivedBytes, contentBase64: input.contentBase64 })
      upload.receivedBytes += bytes.length
      return send(res, 200, { result })
    }
    if (req.method === 'POST' && parts[4] === 'uploads' && parts[6] === 'commit') {
      const uploadId = parts[5]
      const upload = this.uploadBuffers.get(uploadId)
      if (!upload || upload.visitorId !== visitor.id || upload.sessionId !== session.sessionId || upload.receivedBytes !== upload.byteLength) return send(res, 400, { error: 'invalid_upload' })
      const result = await this.options.connection.request<{ path?: string }>('agentSessionAttachment.uploadCommit', { uploadId })
      this.uploadBuffers.delete(uploadId)
      if (typeof result?.path !== 'string') return send(res, 502, { error: 'upload_unavailable' })
      const key = visitor.id + ':' + session.sessionId
      const paths = this.uploadedPaths.get(key) || new Map<string, string>()
      paths.set(uploadId, result.path)
      this.uploadedPaths.set(key, paths)
      return send(res, 200, { name: result.name, byteLength: result.byteLength, uploadId })
    }
    if (req.method === 'POST' && parts[4] === 'visuals' && parts[5] === 'read') {
      const input = await this.body(req)
      const file = typeof input.uploadId === 'string' ? this.uploadedPaths.get(visitor.id + ':' + session.sessionId)?.get(input.uploadId) : undefined
      if (!file) return send(res, 403, { error: 'forbidden' })
      const offset = Number.isSafeInteger(input.offset) ? Number(input.offset) : 0
      if (offset < 0 || offset > 8388608) return send(res, 400, { error: 'invalid_offset' })
      return send(res, 200, { visual: await this.options.connection.request('agentSession.readVisualImage', { sessionId, src: file, offset, maxBytes: 1048576 }) })
    }
    if (req.method === 'GET' && parts[4] === 'attachments' && parts[5] === 'read') {
      const uploadId = url.searchParams.get('uploadId') || ''
      const file = this.uploadedPaths.get(visitor.id + ':' + session.sessionId)?.get(uploadId)
      if (!file) return send(res, 403, { error: 'forbidden' })
      return send(res, 200, { attachment: await this.options.connection.request('agentSessionAttachment.read', { path: file }) })
    }
    if (req.method === 'POST') {
      const input = await this.body(req)
      const action = parts[4]
      if (action === 'send') {
        if (typeof input.text !== 'string' || !input.text.trim() || Buffer.byteLength(input.text) > 262144) return send(res, 400, { error: 'invalid_message' })
        const images = Array.isArray(input.images) ? input.images : []
        if (images.length > 20 || images.some(uploadId => typeof uploadId !== 'string' || !this.uploadedPaths.get(visitor.id + ':' + sessionId)?.has(uploadId))) return send(res, 403, { error: 'forbidden_attachment' })
        const body = { kind: 'message', role: 'user', blocks: [{ type: 'text', text: input.text }, ...images.map(uploadId => ({ type: 'image-ref', path: this.uploadedPaths.get(visitor.id + ':' + sessionId)!.get(uploadId as string)! }))] }
        const history = await this.options.connection.request<{ page?: { fence?: number } }>('agentSession.history', { sessionId })
        const envelope = {
          sessionId,
          clientOperationId: String(Date.now()) + '-' + randomUUID().replace(/-/g, ''),
          expectedRuntimeFence: Number.isSafeInteger(history.page?.fence) ? history.page!.fence! : null,
          payloadFingerprint: agentSessionPayloadFingerprint('agentSession.send', sessionId, { body })
        }
        const result = await this.options.connection.request('agentSession.send', { envelope, body })
        return send(res, 200, { result })
      }
      if (action === 'cancel') {
        const history = await this.options.connection.request<{ page?: { fence?: number } }>('agentSession.history', { sessionId })
        const envelope = { sessionId, clientOperationId: String(Date.now()) + '-' + randomUUID().replace(/-/g, ''), expectedRuntimeFence: Number.isSafeInteger(history.page?.fence) ? history.page!.fence! : null, payloadFingerprint: agentSessionPayloadFingerprint('agentSession.cancel', sessionId, {}) }
        return send(res, 200, { result: await this.options.connection.request('agentSession.cancel', { envelope }) })
      }
      if (action === 'options') {
        const patch = input.options
        if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !['model', 'effort', 'fastMode'].includes(key)) || !Object.keys(patch).length) return send(res, 400, { error: 'invalid_options' })
        const history = await this.options.connection.request<{ page?: { fence?: number } }>('agentSession.history', { sessionId })
        const results = []
        for (const [key, rawValue] of Object.entries(patch)) {
          const value = typeof rawValue === 'boolean' ? String(rawValue) : rawValue
          if (typeof value !== 'string' || value.length > 512) return send(res, 400, { error: 'invalid_options' })
          const envelope = { sessionId, clientOperationId: String(Date.now()) + '-' + randomUUID().replace(/-/g, ''), expectedRuntimeFence: Number.isSafeInteger(history.page?.fence) ? history.page!.fence! : null, payloadFingerprint: agentSessionPayloadFingerprint('agentSession.setOption', sessionId, { key, value }) }
          results.push(await this.options.connection.request('agentSession.setOption', { envelope, key, value }))
        }
        return send(res, 200, { results })
      }
      if (blockedMethods.test(action || '')) return send(res, 403, { error: 'forbidden' })
    }
    return send(res, 404, { error: 'not_found' })
  }

  close() {
    this.sessions.clear()
    this.uploadBuffers.clear()
    this.uploadedPaths.clear()
    for (const controller of this.streamAborts.values()) controller.abort()
    this.streamAborts.clear()
    const server = this.server
    this.server = undefined
    return new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve())
  }
}
