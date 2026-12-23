import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { homedir, networkInterfaces } from 'node:os'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { agentSessionPayloadFingerprint, isRecord } from './bot-share-crypto.ts'
import { BotShareStream, isShareCursor } from './bot-share-stream.ts'
import { messageBody, ownerCommentFields } from './bot-share-input.ts'
import { BotShareStore } from './bot-share-store.ts'
import { BotShareWs } from './bot-share-ws.ts'

export type BotShareServerOptions = {
  port: number; lan: boolean; origin: string; store: BotShareStore; connection: BotShareWs
  botId: string; onEvent?: (event: unknown) => void
  webDir?: string | URL
}
const cookieName = 'omtc_share_session'
const blockedMethods = /^(memory\.|tools\.|agentSession\.delete$|bots\.share\.|bots\.(update|delete)$|settings\.|pairing\.|computer\.|terminal\.|browser\.|file\.|access\.|automation\.|groups\.)/
const maxBody = 2 * 1024 * 1024
const uploadMaxAgeMs = 30 * 60 * 1000
function headers(res: ServerResponse) {
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self' blob: data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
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
const invalid = (message: string) => Object.assign(new Error(message), { status: 400 })
type Subscription = { visitorId: string; sessionId: string; state: BotShareStream; abort?: AbortController }

export class BotShareServer {
  private server?: Server
  private sessions = new Map<string, string>()
  private revokedVisitors = new Set<string>()
  private sseClients = new Map<ServerResponse, { visitorId: string; cleanup: () => void }>()
  private failures = new Map<string, { count: number; until: number }>()
  private uploadBuffers = new Map<string, { visitorId: string; sessionId: string; byteLength: number; receivedBytes: number; createdAt: number }>()
  private uploadedPaths = new Map<string, Map<string, string>>()
  private streamAborts = new Map<string, AbortController>()
  private subscriptions = new Map<string, Subscription>()
  private runtimeAbort?: AbortController
  private allowedOrigins = new Set<string>()
  private allowedHosts = new Set<string>()
  private agentCache?: { agent?: string; until: number }
  private closed = false

  private options: BotShareServerOptions

  constructor(options: BotShareServerOptions) { this.options = options }

  listen() {
    if (this.server) return Promise.resolve()
    if (!Number.isInteger(this.options.port) || this.options.port < 0 || this.options.port > 65535) throw new Error('Invalid sharing port')
    this.closed = false
    this.allowedOrigins.clear()
    if (this.options.lan && (this.options.port === 0 || !this.options.origin.trim())) throw new Error('LAN sharing requires a fixed port and Origin')
    if (this.options.origin.trim()) for (const value of this.options.origin.split(',').map(origin => origin.trim())) {
      const origin = new URL(value)
      if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== value || origin.username || origin.password || value.includes('*')) throw new Error('Invalid sharing Origin')
      this.allowedOrigins.add(value)
    }
    this.server = createServer({ requireHostHeader: false }, (req, res) => { void this.handle(req, res).catch(error => {
      if (!res.writableEnded && !res.destroyed) send(res, [400, 403, 413].includes(error.status) ? error.status : 500, { error: error.status === 400 ? 'invalid_request' : 'internal_error' })
    }) })
    return new Promise<void>((resolve, reject) => {
      const server = this.server!
      server.once('error', reject)
      server.listen(this.options.port, this.options.lan ? '0.0.0.0' : '127.0.0.1', () => {
        server.removeListener('error', reject)
        const address = server.address() as { port: number }
        this.allowedHosts = new Set(['127.0.0.1:' + address.port, 'localhost:' + address.port, ...[...this.allowedOrigins].map(origin => new URL(origin).host.toLowerCase())])
        if (this.options.lan) for (const entries of Object.values(networkInterfaces())) for (const entry of entries || []) {
          if (!entry.internal) this.allowedHosts.add((entry.family === 'IPv6' ? '[' + entry.address + ']' : entry.address).toLowerCase() + ':' + address.port)
        }
        this.onReady()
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
    try {
      const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!isRecord(parsed)) throw invalid('Invalid JSON object')
      return parsed
    }
    catch { throw Object.assign(new Error('Invalid JSON'), { status: 400 }) }
  }

  private validateRequest(req: IncomingMessage) {
    const host = req.headers.host || ''
    if (!this.allowedHosts.has(host.toLowerCase())) return false
    if (req.headers.origin && req.headers.origin !== 'http://' + host && !this.allowedOrigins.has(req.headers.origin)) return false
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
    return all?.revokedAt === null && !this.revokedVisitors.has(all.id) && !this.closed ? all : undefined
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url || '/', 'http://localhost')
    if (!this.validateRequest(req)) return send(res, 403, { error: 'forbidden' })
    if (req.method === 'OPTIONS') return send(res, 405, { error: 'method_not_allowed' })
    if (url.pathname === '/share/api/login' && req.method === 'POST') {
      const key = req.socket.remoteAddress || 'unknown'
      const failure = this.failures.get(key)
      if (failure && failure.until > Date.now() && failure.count >= 8) return send(res, 429, { error: 'rate_limited' })
      const input = await this.body(req)
      if (typeof input.token !== 'string') return send(res, 401, { error: 'unauthorized' })
      const visitor = await this.options.store.authenticate(input.token, this.options.botId)
      if (!visitor || this.revokedVisitors.has(visitor.id) || this.closed) {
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
    const staticFiles: Record<string, [string, string]> = { '/share': ['index.html', 'text/html'], '/share/': ['index.html', 'text/html'], '/share/app.js': ['app.js', 'text/javascript'], '/share/app.css': ['app.css', 'text/css'] }
    const asset = staticFiles[url.pathname]
    if (asset && req.method === 'GET') {
      const dir = this.options.webDir ?? new URL('./bot-share-web/', import.meta.url)
      try {
        const file = await readFile(typeof dir === 'string' ? join(dir, asset[0]) : new URL(asset[0], dir))
        headers(res)
        res.writeHead(200, { 'Content-Type': asset[1] + '; charset=utf-8' })
        return res.end(file)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return send(res, 404, { error: 'not_found' })
        throw error
      }
    }
    if (!url.pathname.startsWith('/share/api/')) return send(res, 404, { error: 'not_found' })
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
      res.write(': connected\n\n')
      const heartbeat = setInterval(() => { if (!res.destroyed && !res.writableEnded) res.write(': ping\n\n') }, 25000)
      heartbeat.unref?.()
      const cleanup = () => {
        clearInterval(heartbeat)
        this.sseClients.delete(res)
        if (![...this.sseClients.values()].some(client => client.visitorId === visitor.id)) this.clearVisitorStreams(visitor.id)
      }
      this.sseClients.set(res, { visitorId: visitor.id, cleanup })
      res.once('close', cleanup)
      return
    }
    if (req.method === 'GET' && url.pathname === '/share/api/bots') {
      const result = await this.options.connection.request<{ bots?: Array<Record<string, unknown>> }>('bots.list')
      const bots = (result?.bots || []).filter(bot => bot.id === this.options.botId).map(bot => {
        const agent = bot.agent || bot.chatAgent || ''
        return { id: bot.id, name: typeof bot.name === 'string' && bot.name ? bot.name : bot.id,
          agent: typeof agent === 'string' ? agent : '', paused: bot.paused === true }
      })
      return send(res, 200, { bots })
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
      if (this.closed || this.revokedVisitors.has(visitor.id)) return send(res, 401, { error: 'unauthorized' })
      if (input.cursor !== undefined && !isShareCursor(input.cursor)) return send(res, 400, { error: 'invalid_cursor' })
      const key = visitor.id + ':' + sessionId
      this.streamAborts.get(key)?.abort()
      const subscription = { visitorId: visitor.id, sessionId, state: new BotShareStream() }
      if (isShareCursor(input.cursor)) { subscription.state.cursor = input.cursor; subscription.state.epoch = input.cursor.epoch }
      this.subscriptions.set(key, subscription)
      const result = await this.subscribe(key, subscription)
      return send(res, 200, { subscription: result })
    }
    if (req.method === 'GET' && parts[4] === 'options') {
      return send(res, 200, { options: await this.options.connection.request('agentSession.options', { sessionId }) })
    }
    if (req.method === 'GET' && parts[4] === 'models') {
      if (!this.agentCache || this.agentCache.until <= Date.now()) {
        let agent: unknown
        try {
          const result = await this.options.connection.request<{ bots?: Array<Record<string, unknown>> }>('bots.list')
          const bot = result?.bots?.find(bot => bot.id === this.options.botId)
          agent = bot?.agent || bot?.chatAgent
        } catch {}
        this.agentCache = { agent: typeof agent === 'string' && agent ? agent : undefined, until: Date.now() + 10000 }
      }
      try {
        if (this.agentCache.agent) return send(res, 200, { models: await this.options.connection.request('agentSession.modelCatalog', { agent: this.agentCache.agent, sessionId }) })
        const fallback = await this.options.connection.request<{ models?: unknown }>('agentSession.options', { sessionId })
        return fallback.models ? send(res, 200, { models: fallback.models }) : send(res, 502, { error: 'agent_unavailable' })
      } catch { return send(res, 502, { error: 'agent_unavailable' }) }
    }
    if (req.method === 'GET' && parts[4] === 'history') {
      const cursor = url.searchParams.get('cursor')
      const limit = url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : 50
      if (!Number.isInteger(limit) || limit < 1 || limit > 200) return send(res, 400, { error: 'invalid_limit' })
      let parsed: unknown
      if (cursor !== null) {
        try { parsed = cursor.length <= 1024 ? JSON.parse(cursor) : undefined } catch { return send(res, 400, { error: 'invalid_cursor' }) }
        if (!isShareCursor(parsed)) return send(res, 400, { error: 'invalid_cursor' })
      }
      const result = await this.options.connection.request('agentSession.history', { sessionId, direction: cursor === null ? 'tail' : 'before', limit, ...(parsed ? { cursor: parsed } : {}) })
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
      const itemId = parts[5]
      if (itemId.length > 128) return send(res, 400, { error: 'invalid_item' })
      const current = await this.options.connection.request<{ item?: Record<string, unknown> }>('bots.items.owner.show', { botId: this.options.botId, item: itemId, newest: true })
      if ((current?.item?.chat as { id?: string } | undefined)?.id !== session.chatId) return send(res, 404, { error: 'not_found' })
      const result = await this.options.connection.request('bots.items.owner.comment', {
        botId: this.options.botId, item: itemId, ...ownerCommentFields(input, current.item!),
        requestId: randomBytes(16).toString('hex')
      })
      return send(res, 200, { result })
    }
    if (req.method === 'POST' && parts[4] === 'uploads' && parts[5] === 'start') {
      const input = await this.body(req)
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 200 || !Number.isSafeInteger(input.byteLength) || Number(input.byteLength) < 0 || Number(input.byteLength) > 50 * 1024 * 1024) return send(res, 400, { error: 'invalid_upload' })
      const cutoff = Date.now() - uploadMaxAgeMs
      for (const [id, upload] of this.uploadBuffers) if (upload.createdAt < cutoff) this.uploadBuffers.delete(id)
      const result = await this.options.connection.request<{ uploadId?: string }>('agentSessionAttachment.uploadStart', { sessionId: session.sessionId, name: input.name, byteLength: input.byteLength as number })
      if (typeof result?.uploadId !== 'string') return send(res, 502, { error: 'upload_unavailable' })
      this.uploadBuffers.set(result.uploadId, { visitorId: visitor.id, sessionId: session.sessionId, byteLength: Number(input.byteLength), receivedBytes: 0, createdAt: Date.now() })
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
        const body = messageBody(input, this.uploadedPaths.get(visitor.id + ':' + sessionId) || new Map())
        const fields = { body, ...(input.queue === true ? { delivery: 'queue-if-active' as const } : {}) }
        const fence = await this.readFence(sessionId)
        const envelope = {
          sessionId,
          clientOperationId: String(Date.now()) + '-' + randomUUID().replace(/-/g, ''),
          expectedRuntimeFence: fence,
          payloadFingerprint: agentSessionPayloadFingerprint('agentSession.send', sessionId, fields)
        }
        const result = await this.options.connection.request('agentSession.send', { envelope, ...fields })
        return send(res, 200, { result })
      }
      if (action === 'cancel') {
        const fence = await this.readFence(sessionId)
        const envelope = { sessionId, clientOperationId: String(Date.now()) + '-' + randomUUID().replace(/-/g, ''), expectedRuntimeFence: fence, payloadFingerprint: agentSessionPayloadFingerprint('agentSession.cancel', sessionId, {}) }
        return send(res, 200, { result: await this.options.connection.request('agentSession.cancel', { envelope }) })
      }
      if (action === 'options') {
        const patch = input.options
        if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !['model', 'effort', 'fastMode'].includes(key)) || !Object.keys(patch).length) return send(res, 400, { error: 'invalid_options' })
        for (const rawValue of Object.values(patch)) if ((typeof rawValue !== 'string' && typeof rawValue !== 'boolean') || String(rawValue).length > 512) return send(res, 400, { error: 'invalid_options' })
        const results = []
        for (const [key, rawValue] of Object.entries(patch)) {
          const value = typeof rawValue === 'boolean' ? String(rawValue) : rawValue
          if (typeof value !== 'string' || value.length > 512) return send(res, 400, { error: 'invalid_options' })
          const envelope = { sessionId, clientOperationId: String(Date.now()) + '-' + randomUUID().replace(/-/g, ''), expectedRuntimeFence: await this.readFence(sessionId), payloadFingerprint: agentSessionPayloadFingerprint('agentSession.setOption', sessionId, { key, value }) }
          results.push(await this.options.connection.request('agentSession.setOption', { envelope, key, value }))
        }
        return send(res, 200, { results })
      }
      if (blockedMethods.test(action || '')) return send(res, 403, { error: 'forbidden' })
    }
    return send(res, 404, { error: 'not_found' })
  }

  private async readFence(sessionId: string) {
    const result = await this.options.connection.request<{ page?: { fence?: number } }>('agentSession.history', { sessionId, direction: 'tail', limit: 1 })
    const fence = result.page?.fence
    return Number.isSafeInteger(fence) && Number(fence) > 0 ? fence! : null
  }

  private emitVisitor(visitorId: string, event: unknown) {
    for (const [res, client] of this.sseClients) {
      if (client.visitorId === visitorId && !res.destroyed && !res.writableEnded) {
        res.write('data: ' + JSON.stringify(event, (_key, item) => typeof item === 'string' ? item.split(homedir()).join('~') : item) + '\n\n')
      }
    }
    this.options.onEvent?.({ visitorId, ...(isRecord(event) ? event : { event }) })
  }

  private subscribe(key: string, subscription: Subscription) {
    subscription.abort?.abort()
    const abort = new AbortController()
    subscription.abort = abort
    this.streamAborts.set(key, abort)
    return this.options.connection.request('agentSession.subscribe', {
      sessionId: subscription.sessionId,
      ...(subscription.state.cursor ? { cursor: subscription.state.cursor } : {}),
      capabilities: { textAppend: 1, toolOutputAppend: 1 }
    }, { signal: abort.signal, stream: value => {
      if (abort.signal.aborted || this.subscriptions.get(key) !== subscription || !isRecord(value) ||
          (value.sessionId !== undefined && value.sessionId !== subscription.sessionId)) return
      const result = subscription.state.merge(value)
      if (result.event) this.emitVisitor(subscription.visitorId, { sessionId: subscription.sessionId, event: result.event })
      if (result.needsSnapshot) {
        subscription.state = new BotShareStream()
        abort.abort()
        queueMicrotask(() => {
          if (!this.closed && this.subscriptions.get(key) === subscription) void this.subscribe(key, subscription).catch(() => {})
        })
      }
    } })
  }

  onDisconnected() {
    this.runtimeAbort?.abort()
    this.runtimeAbort = undefined
    for (const controller of this.streamAborts.values()) controller.abort()
    this.streamAborts.clear()
    for (const visitorId of new Set([...this.sseClients.values()].map(client => client.visitorId))) this.emitVisitor(visitorId, { type: 'status', connected: false })
  }

  onReady() {
    if (this.closed || !this.server || !this.options.connection.ready) return
    this.agentCache = undefined
    for (const [key, subscription] of this.subscriptions) void this.subscribe(key, subscription).catch(() => {})
    this.runtimeAbort?.abort()
    const abort = new AbortController()
    this.runtimeAbort = abort
    void this.options.connection.request('runtime.clientEvents.subscribe', {}, { signal: abort.signal, stream: value => {
      if (abort.signal.aborted || !isRecord(value)) return
      if (value.type === 'botsChanged') {
        for (const visitorId of new Set([...this.sseClients.values()].map(client => client.visitorId))) this.emitVisitor(visitorId, { type: 'items-changed' })
      }
      if (value.type === 'orchestrationSessionWorkersChanged') {
        for (const subscription of this.subscriptions.values()) if (subscription.sessionId === value.sessionId) {
          this.emitVisitor(subscription.visitorId, { type: 'workers-changed', sessionId: subscription.sessionId })
        }
      }
    } }).catch(() => {})
    for (const visitorId of new Set([...this.sseClients.values()].map(client => client.visitorId))) this.emitVisitor(visitorId, { type: 'status', connected: true })
  }

  private clearVisitorStreams(visitorId: string) {
    for (const [key, subscription] of this.subscriptions) if (subscription.visitorId === visitorId) {
      subscription.abort?.abort()
      this.streamAborts.delete(key)
      this.subscriptions.delete(key)
    }
  }

  revokeVisitor(visitorId: string) {
    this.revokedVisitors.add(visitorId)
    for (const [hash, id] of this.sessions) if (id === visitorId) this.sessions.delete(hash)
    this.clearVisitorStreams(visitorId)
    for (const [res, client] of this.sseClients) if (client.visitorId === visitorId) { client.cleanup(); res.end() }
    for (const [id, upload] of this.uploadBuffers) if (upload.visitorId === visitorId) this.uploadBuffers.delete(id)
    for (const key of this.uploadedPaths.keys()) if (key.startsWith(visitorId + ':')) this.uploadedPaths.delete(key)
  }

  close() {
    this.closed = true
    this.runtimeAbort?.abort()
    this.runtimeAbort = undefined
    this.sessions.clear()
    this.uploadBuffers.clear()
    this.uploadedPaths.clear()
    for (const controller of this.streamAborts.values()) controller.abort()
    this.streamAborts.clear()
    this.subscriptions.clear()
    for (const [res, client] of this.sseClients) { client.cleanup(); res.end() }
    this.sseClients.clear()
    const server = this.server
    this.server = undefined
    return new Promise<void>(resolve => {
      if (!server) return resolve()
      server.close(() => resolve())
      server.closeAllConnections?.()
    })
  }
}
