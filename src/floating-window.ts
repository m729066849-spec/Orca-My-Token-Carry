import { randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, isAbsolute, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { JsonValue, PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca/host'
import type { OrcaWorkerApi, PanelCaller } from 'orca/worker'
import type { BoardWindowState } from './protocol'

type RpcContext = { signal: AbortSignal; caller: PanelCaller }
type RpcInput<K> = K extends keyof PluginRequests ? PluginRequestInput<K> : unknown
type RpcOutput<K> = K extends keyof PluginRequests ? PluginRequestOutput<K> : unknown
type RpcHandler<K extends string> = (input: RpcInput<K>, context: RpcContext) => RpcOutput<K> | Promise<RpcOutput<K>>
type EventListener = (event: string, payload: unknown) => void

export type RpcRegistry = {
  register<K extends string>(name: K, handler: RpcHandler<K>): () => void
  invoke(name: string, input: unknown, signal: AbortSignal): Promise<unknown>
  has(name: string): boolean
}

export type EventFanout = {
  subscribe(listener: EventListener): () => void
  emit(event: string, payload: unknown): void
}

export function createPanelBridge(orca: Pick<OrcaWorkerApi, 'panels'>): { rpc: RpcRegistry; events: EventFanout } {
  const handlers = new Map<string, RpcHandler<string>>()
  const listeners = new Set<EventListener>()
  return {
    rpc: {
      register<K extends string>(name: K, handler: RpcHandler<K>) {
        const invoke: RpcHandler<string> = (input, context) => handler(input as RpcInput<K>, context)
        handlers.set(name, invoke)
        let mirror: ReturnType<OrcaWorkerApi['panels']['handle']> | undefined
        try {
          mirror = orca.panels.handle(name as string, (input, { signal, panel }) => invoke(input, { signal, caller: panel }))
        } catch {}
        return () => {
          if (handlers.get(name) === invoke) handlers.delete(name)
          try { mirror?.dispose() } catch {}
        }
      },
      async invoke(name, input, signal) {
        const handler = handlers.get(name)
        if (!handler) throw rpcError('unknown_method')
        signal.throwIfAborted()
        return handler(input, { signal, caller: { id: 'floating', surface: 'panel', contributionId: 'console' } })
      },
      has: name => handlers.has(name)
    },
    events: {
      subscribe(listener) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
      emit(event, payload) {
        for (const listener of listeners) {
          try { listener(event, payload) } catch {}
        }
        try { orca.panels.post(event, payload as JsonValue | undefined) } catch {}
      }
    }
  }
}

function rpcError(code: string) {
  return Object.assign(new Error(code), { code })
}

const disconnectCodes = new Set([
  'ECONNRESET',
  'ECONNABORTED',
  'EPIPE',
  'ERR_STREAM_PREMATURE_CLOSE',
  'ERR_STREAM_DESTROYED',
  'ERR_STREAM_WRITE_AFTER_END',
  'ABORT_ERR'
])

function isDisconnectError(error?: unknown, depth = 0): boolean {
  if (!error || depth > 4) return false
  if (typeof error === 'string') return /^(?:aborted|premature close|socket hang up)$/i.test(error.trim())
  const cause = error as NodeJS.ErrnoException & { cause?: unknown; stack?: string }
  if (disconnectCodes.has(cause.code ?? '')) return true
  if (typeof cause.message === 'string' && /\b(?:aborted|premature close|socket hang up)\b/i.test(cause.message)) return true
  if (typeof cause.stack === 'string' && (cause.stack.includes('abortIncoming') || cause.stack.includes('socketOnClose'))) return true
  return isDisconnectError(cause.cause, depth + 1)
}

function clientDisconnected(req: IncomingMessage, res: ServerResponse, error?: unknown): boolean {
  return req.aborted || (req.destroyed && !req.complete) || res.destroyed ||
    (res.closed && !res.writableFinished) || Boolean(req.socket?.destroyed) || isDisconnectError(error)
}

export type FloatingBounds = { x: number; y: number; w: number; h: number }
export type FloatingLayoutResetMode = 'size' | 'position' | 'all'
export type FloatingWindowPrefs = {
  topmost: boolean
  compactBounds: FloatingBounds | null
  positionedByUser?: boolean
  resizedByUser?: boolean
  heightVersion?: number
}
export type FloatingWindowSnapshot = FloatingWindowPrefs & {
  connected: boolean
  hwnd: string | null
  visible: boolean
  iconic: boolean
  settingsOpen?: boolean
  maximized?: boolean
  focused?: boolean
}
export type FloatingControllerEvent =
  | { type: 'state'; snapshot: FloatingWindowSnapshot }
  | { type: 'connection'; connected: boolean }
  | { type: 'command'; cmd: 'refresh' | 'fit' }
  | { type: 'command'; cmd: 'topmost'; topmost: boolean; snapshot: FloatingWindowSnapshot }
  | { type: 'command'; cmd: 'settings-toggle'; open: boolean; snapshot: FloatingWindowSnapshot }
  | { type: 'placement'; snapshot: FloatingWindowSnapshot }

export type FloatingWindowController = {
  minimize?(): Promise<FloatingWindowSnapshot>
  maximize?(): Promise<FloatingWindowSnapshot>
  toggle(): Promise<FloatingWindowSnapshot>
  show(): Promise<FloatingWindowSnapshot>
  hide(): Promise<FloatingWindowSnapshot>
  close(): Promise<FloatingWindowSnapshot>
  setTopmost(value: boolean): Promise<FloatingWindowSnapshot>
  move(x: number, y: number): Promise<FloatingWindowSnapshot>
  getState(): Promise<FloatingWindowSnapshot>
  restore(prefs: FloatingWindowPrefs): Promise<FloatingWindowSnapshot>
  resetLayout?(mode?: FloatingLayoutResetMode): Promise<FloatingWindowSnapshot>
  setSettingsOpen?(open: boolean): Promise<FloatingWindowSnapshot>
  onEvent(listener: (event: FloatingControllerEvent) => void): () => void
  dispose(): Promise<void>
}

declare module 'orca' {
  interface PluginRequests {
    'window.getState': { output: FloatingWindowSnapshot }
    'window.setTopmost': { input: { value: boolean }; output: FloatingWindowSnapshot }
    'window.minimize': { output: FloatingWindowSnapshot }
    'window.chrome': { input: { window: 'panel' | 'board'; action: 'maximize' | 'minimize' | 'refresh' | 'sync' }; output: void }
    'window.close': { output: FloatingWindowSnapshot }
    'window.move': { input: { x: number; y: number }; output: FloatingWindowSnapshot }
    'window.resetLayout': { input: { mode?: FloatingLayoutResetMode } | undefined; output: FloatingWindowSnapshot }
    'window.setSettingsOpen': { input: { open: boolean }; output: FloatingWindowSnapshot }
  }
  interface PluginPanelEvents {
    'window.state.changed': FloatingWindowSnapshot
  }
}

const EMPTY_WINDOW = { connected: false, hwnd: null, visible: false, iconic: false, settingsOpen: false }

export function normalizeBounds(raw: unknown, heightVersion = 0, resizedByUser = false): FloatingBounds | null {
  if (!raw || typeof raw !== 'object') return null
  const { x, y, w, h } = raw as FloatingBounds
  if (![x, y, w, h].every(value => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647)) return null
  if (w < 120 || h < 1) return null
  const upgraded = heightVersion < 3 && !resizedByUser && h <= 780 ? 820 : h
  return { x, y, w: 480, h: Math.max(520, upgraded) }
}

export function floatingPrefs(raw: unknown): FloatingWindowPrefs {
  const value = (raw ?? {}) as Partial<FloatingWindowPrefs>
  return {
    topmost: value.topmost !== false,
    compactBounds: normalizeBounds(value.compactBounds, value.heightVersion, value.resizedByUser),
    heightVersion: Math.max(3, Number.isSafeInteger(value.heightVersion) ? value.heightVersion! : 3),
    ...(value.resizedByUser === true ? { resizedByUser: true } : {}),
    ...(value.positionedByUser === true ? { positionedByUser: true } : {})
  }
}

export function resetFloatingPrefs(
  current: FloatingWindowPrefs,
  mode: FloatingLayoutResetMode = 'all'
): FloatingWindowPrefs {
  if (mode === 'size') {
    return {
      topmost: current.topmost,
      compactBounds: current.compactBounds ? { x: current.compactBounds.x, y: current.compactBounds.y, w: 480, h: 820 } : null,
      heightVersion: 3,
      ...(current.positionedByUser === true ? { positionedByUser: true } : {})
    }
  }
  if (mode === 'position') {
    return {
      topmost: current.topmost,
      compactBounds: current.compactBounds,
      heightVersion: 3,
      ...(current.resizedByUser === true ? { resizedByUser: true } : {})
    }
  }
  return {
    topmost: current.topmost,
    compactBounds: null,
    heightVersion: 3
  }
}

export function initialFloatingState(): FloatingWindowSnapshot {
  return { ...floatingPrefs(null), ...EMPTY_WINDOW }
}

const LOOPBACK = '127.0.0.1'
const BODY_LIMIT = 2 * 1024 * 1024
const SESSION_SECONDS = 86400
const WINDOW_EVENT = 'window.state.changed'
const STATIC_ASSETS = {
  '/panel.css': 'text/css',
  '/panel-ui.js': 'text/javascript',
  '/window-chrome.js': 'text/javascript',
  '/board.css': 'text/css',
  '/board-ui.js': 'text/javascript'
} as const
const PANEL_FILES = ['panel.html', 'panel.css', 'panel-ui.js']

export function resolvePanelAssetDir(
  assetDir?: string,
  modulePanelPath = fileURLToPath(new URL('./panel.html', import.meta.url))
): string {
  const hasAssets = (directory: string) => PANEL_FILES.every(file => existsSync(join(directory, file)))
  for (const directory of [assetDir, dirname(modulePanelPath)]) {
    if (directory && hasAssets(directory)) return directory
  }

  const data = process.env.ORCA_USER_DATA_PATH || (process.env.APPDATA && join(process.env.APPDATA, 'orca'))
  let installError: unknown
  if (data && isAbsolute(data)) {
    const pluginId = (() => { try { return JSON.parse(readFileSync(join(dirname(modulePanelPath), '..', 'orca-plugin.json'), 'utf8')).id } catch { return '' } })()
    const root = (() => { try { for (const entry of readdirSync(join(data, 'plugins'), { withFileTypes: true })) { if (!entry.isDirectory()) continue; const candidate = join(data, 'plugins', entry.name); try { const hash = readFileSync(join(candidate, 'current'), 'utf8').trim(); if (!/^[a-f0-9]{64}$/.test(hash)) continue; const manifestPath = join(candidate, hash, 'orca-plugin.json'); const manifest = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : {}; if (!pluginId || manifest.id === pluginId || entry.name.endsWith('.' + pluginId)) return candidate } catch {} } } catch {} return '' })()
    let hash: string | undefined
    try {
      if (!root) throw new Error('plugin_not_found')
      hash = readFileSync(join(root, 'current'), 'utf8').trim()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') installError = error
    }
    if (hash && /^[a-f0-9]{64}$/.test(hash)) {
      const directory = join(root, hash, 'src')
      if (hasAssets(directory)) return directory
    }
  }
  const source = join(process.cwd(), 'src')
  if (hasAssets(source)) return source
  throw new Error(`omtc panel assets are unavailable (${PANEL_FILES.join(', ')})`, { cause: installError })
}

const SHIM = `(() => {
  const source = new EventSource('/api/events')
  const listeners = new Map()
  function applyScheme() {
    document.documentElement.classList.remove('light')
    document.documentElement.classList.add('dark')
  }
  applyScheme()

  window.__OMTC_FLOATING__ = true;
  window.orca = {
    plugin: {
      async request(name, input, options) {
        const response = await fetch('/api/rpc', {
          method: 'POST', credentials: 'same-origin', signal: options?.signal,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ name, input, timeoutMs: options?.timeoutMs })
        })
        const body = await response.json().catch(() => ({}))
        if (!body.ok) {
          const code = body.error?.code ?? body.error ?? 'action_failed'
          throw Object.assign(new Error(body.error?.message ?? code), { code })
        }
        return body.output
      },
      on(name, handler) {
        if (!listeners.has(name)) {
          const handlers = new Set()
          const receive = event => {
            const payload = JSON.parse(event.data)
            for (const fn of handlers) { try { fn(payload) } catch {} }
          }
          listeners.set(name, { handlers, receive })
          source.addEventListener(name, receive)
        }
        const { handlers, receive } = listeners.get(name)
        handlers.add(handler)

        return { dispose() {
          handlers.delete(handler)
          if (!handlers.size) {
            source.removeEventListener(name, receive)
            listeners.delete(name)
          }
        } }
      }
    },
    on(name, handler) {
      if (name === 'theme') {
        handler({ colorScheme: 'dark' })
      }
      return { dispose() {} }
    }
  }
})()`

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.destroyed || res.writableEnded || res.headersSent) return
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
}

function sendText(res: ServerResponse, contentType: string, value: string): void {
  if (res.destroyed || res.writableEnded || res.headersSent) return
  res.writeHead(200, { 'Content-Type': `${contentType}; charset=utf-8` }).end(value)
}

const FROZEN_SSE_EVENTS = new Set([
  'state',
  'dispatch.changed',
  'guard.changed',
  'dispatch.config.changed',
  'dispatch.botSync.changed',
  'kernel.models.changed',
  'settings.changed',
  'memory.changed',
  'mcpHub.changed',
  'botShare.changed'
])

export function createFloatingHttpServer(options: {
  assetDir?: string
  botAvatarDir?: string
  getKnownBotFolders?: () => ReadonlySet<string>
  log?(message: string): void
  port?: number
  themeClass?: 'dark' | 'light'
  rpc: RpcRegistry
  events: EventFanout
  getWindowState(): FloatingWindowSnapshot
  shouldFreezeSse?: () => boolean
  onClientReady?: () => void
  signal?: AbortSignal
}) {
  const instanceTag = randomBytes(8).toString('hex')
  const title = `omtc-floating-${instanceTag}`
  const token = Buffer.from(randomBytes(32).toString('hex'))
  const sessions = new Map<string, number>()
  const clients = new Map<ServerResponse, ReturnType<typeof setInterval>>()
  const sockets = new Set<import('node:net').Socket>()
  let dirtyWhileFrozen = false
  let origin = ''
  let host = ''
  let closing = false
  let starting: Promise<void> | undefined
  let stopping: Promise<void> | undefined
  let unsubscribe: (() => void) | undefined
  let assetDir: string

  function clearSse(res: ServerResponse): boolean {
    const heartbeat = clients.get(res)
    if (!heartbeat) return false
    clearInterval(heartbeat)
    clients.delete(res)
    return true
  }

  function dropSse(res: ServerResponse): void {
    const removed = clearSse(res)
    res.destroy()
    if (removed) broadcastWindowState()
  }

  function writeEvent(res: ServerResponse, event: string, payload: unknown): void {
    try {
      if (res.destroyed || res.writableEnded || res.writableNeedDrain) dropSse(res)
      else res.write(`event: ${event}\ndata: ${JSON.stringify(payload ?? null)}\n\n`)
    } catch { dropSse(res) }
  }

  function windowState(): FloatingWindowSnapshot {
    return { ...options.getWindowState(), connected: clients.size > 0 }
  }

  function broadcastWindowState(): void {
    options.events.emit(WINDOW_EVENT, windowState())
  }

  function subscribeSse(res: ServerResponse, sid: string): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-store',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no'
    })
    const heartbeat = setInterval(() => {
      try {
        if ((sessions.get(sid) ?? 0) <= Date.now() || res.destroyed || res.writableEnded || res.writableNeedDrain) dropSse(res)
        else res.write(': ping\n\n')
      } catch { dropSse(res) }
    }, 25_000)
    heartbeat.unref?.()
    clients.set(res, heartbeat)
    res.once('close', () => {
      if (clearSse(res)) broadcastWindowState()
    })
    res.once('error', () => dropSse(res))
    writeEvent(res, 'ready', {})
    try { options.onClientReady?.() } catch {}
    broadcastWindowState()
  }

  async function handleRpc(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const tooLarge = () => {
      res.setHeader('Connection', 'close')
      sendJson(res, 413, { ok: false, error: { code: 'payload_too_large', message: 'payload_too_large' } })
      req.resume()
    }
    if (Number(req.headers['content-length']) > BODY_LIMIT) return tooLarge()
    const chunks: Buffer[] = []
    let length = 0
    try {
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        length += chunk.length
        if (length > BODY_LIMIT) return tooLarge()
        chunks.push(chunk)
      }
    } catch (error) {
      if (clientDisconnected(req, res, error)) return
      throw error
    }
    if (clientDisconnected(req, res)) return

    let input: { name?: unknown; input?: unknown; timeoutMs?: unknown } | null
    try { input = JSON.parse(Buffer.concat(chunks, length).toString('utf8')) }
    catch { input = null }
    if (!input || typeof input.name !== 'string' || !input.name) {
      sendJson(res, 400, { ok: false, error: { code: 'invalid_params', message: 'invalid_params' } })
      return
    }
    const controller = new AbortController()
    const signal = options.signal ? AbortSignal.any([controller.signal, options.signal]) : controller.signal
    const onClose = () => controller.abort(rpcError('cancelled'))
    const timeoutMs = typeof input.timeoutMs === 'number' && Number.isFinite(input.timeoutMs)
      ? Math.min(120_000, Math.max(1, Math.trunc(input.timeoutMs))) : 30_000
    const deadline = setTimeout(() => controller.abort(rpcError('timeout')), timeoutMs)
    res.once('close', onClose)
    let onAbort: () => void = () => {}
    let output: unknown
    try {
      signal.throwIfAborted()
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
      })
      output = await Promise.race([options.rpc.invoke(input.name, input.input, signal), aborted])
    } catch (error) {
      if (clientDisconnected(req, res, error)) return
      const code = (error as { code?: unknown } | null)?.code
      const message = error instanceof Error ? error.message : 'action_failed'
      if (typeof code !== 'string') {
        logHttpError(error)
        sendJson(res, 500, { ok: false, error: { message, code: 'action_failed' } })
      } else {
        sendJson(res, 200, { ok: false, error: { message, code } })
      }
      return
    } finally {
      clearTimeout(deadline)
      res.removeListener('close', onClose)
      signal.removeEventListener('abort', onAbort)
    }
    if (!clientDisconnected(req, res)) sendJson(res, 200, { ok: true, output })
  }

  function expireSessions(now: number): void {
    for (const [sid, expires] of sessions) if (expires <= now) sessions.delete(sid)
  }

  async function serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
    const forbidden = () => sendJson(res, 403, { error: 'forbidden' })
    const site = req.headers['sec-fetch-site']
    const mode = req.headers['sec-fetch-mode']
    if (closing || !host || req.headers.host !== host || req.method === 'OPTIONS' ||
      (req.headers.origin !== undefined && req.headers.origin !== origin) ||
      (site !== undefined && site !== 'same-origin' && site !== 'none') ||
      (mode !== undefined && mode !== 'cors' && mode !== 'same-origin' && mode !== 'navigate' && mode !== 'no-cors')) {
      return forbidden()
    }
    const target = req.url ?? ''
    const boardLaunch = target.startsWith('/board?')
    if (req.method === 'GET' && (target.startsWith('/?') || boardLaunch)) {
      const query = new URLSearchParams(target.slice(target.indexOf('?') + 1))
      const values = query.getAll('token')
      const candidate = Buffer.from(values[0] ?? '')
      if (query.size !== 1 || candidate.length !== token.length || !timingSafeEqual(candidate, token)) return forbidden()
      const now = Date.now()
      expireSessions(now)
      const session = token.toString()
      sessions.set(session, now + SESSION_SECONDS * 1000)
      res.writeHead(303, {
        'Set-Cookie': [
          `omtc_session=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}`,
          'omtc_session=; HttpOnly; SameSite=Strict; Path=/board; Max-Age=0'
        ],
        Location: boardLaunch ? '/board' : '/'
      }).end()
      return
    }
    expireSessions(Date.now())
    const session = (req.headers.cookie ?? '').split(';').map(part => {
      const separator = part.indexOf('=')
      if (separator < 0 || part.slice(0, separator).trim() !== 'omtc_session') return undefined
      const candidate = Buffer.from(part.slice(separator + 1).trim())
      return candidate.length === token.length && timingSafeEqual(candidate, token) && sessions.has(candidate.toString())
        ? candidate.toString() : undefined
    }).find(Boolean)
    if (!session) return forbidden()

    let requestUrl: URL
    try { requestUrl = new URL(target, origin || 'http://127.0.0.1') }
    catch { return forbidden() }
    if (req.method === 'GET' && requestUrl.pathname === '/api/bot-avatar') {
      const folders = options.getKnownBotFolders?.()
      const values = requestUrl.searchParams.getAll('bot')
      const folder = values.length === 1 ? values[0] : ''
      if (!options.botAvatarDir || !folder || !/^[a-zA-Z0-9_-]+$/.test(folder) ||
          [...requestUrl.searchParams.keys()].some(key => key !== 'bot' && key !== 'v') || !folders?.has(folder)) {
        res.writeHead(404).end()
        return
      }
      try {
        const root = await realpath(options.botAvatarDir)
        const file = await realpath(join(root, folder, 'avatar.png'))
        if (!file.toLowerCase().startsWith((root + sep).toLowerCase()) || !(await stat(file)).isFile()) {
          res.writeHead(404).end()
          return
        }
        const image = await readFile(file)
        res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': image.length, 'Cache-Control': 'no-store' }).end(image)
      } catch { res.writeHead(404).end() }
      return
    }
    if (req.method === 'GET' && requestUrl.pathname === '/favicon.ico') { res.writeHead(204).end(); return }

    if (req.method === 'POST' && target === '/api/rpc') return handleRpc(req, res)
    if (req.method !== 'GET') return forbidden()
    switch (target) {
      case '/api/events': return subscribeSse(res, session)
      case '/shim.js': return sendText(res, 'text/javascript', SHIM)
      case '/': {
        const html = await readFile(join(assetDir, 'panel.html'), 'utf8')
        sendText(res, 'text/html', html
          .replace('<html lang="zh-CN">', '<html lang="zh-CN" class="dark">')
          .replace('<title>omtc</title>', `<title>${title}</title>`)
          .replace('</head>', '<script src="/shim.js"></script><script defer src="/window-chrome.js"></script>\n  </head>'))
        return
      }
      case '/board':
      case '/board/': return sendText(res, 'text/html', (await readFile(join(assetDir, 'board.html'), 'utf8'))
        .replace('<title>omtc 全局看板</title>', `<title>${title}-board</title>`)
        .replace('</head>', '<script src="/shim.js"></script><script defer src="/window-chrome.js"></script></head>'))
      case '/window-chrome.js':
      case '/panel.css':
      case '/panel-ui.js':
      case '/board.css':
      case '/board-ui.js': {
        return sendText(res, STATIC_ASSETS[target as keyof typeof STATIC_ASSETS], await readFile(join(assetDir, target.slice(1)), 'utf8'))
      }
      default: return forbidden()
    }
  }

  function logHttpError(error: unknown): void {
    options.log?.(`omtc floating HTTP: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (req, res) => {
    req.on('error', (error: unknown) => {
      if (!clientDisconnected(req, res, error)) logHttpError(error)
    })
    res.on('error', (error: unknown) => {
      if (!clientDisconnected(req, res, error)) logHttpError(error)
    })
    void serve(req, res).catch(error => {
      if (clientDisconnected(req, res, error)) return
      logHttpError(error)
      if (res.headersSent) res.destroy()
      else sendJson(res, 500, { error: 'internal_error' })
    })
  })
  server.on('clientError', (error: unknown, socket: import('node:net').Socket) => {
    if (isDisconnectError(error) || socket.destroyed) {
      socket.destroy()
      return
    }
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n')
    else socket.destroy()
  })
  server.on('connection', (socket: import('node:net').Socket) => {
    sockets.add(socket)
    socket.on('error', (error: unknown) => {
      if (!isDisconnectError(error) && !socket.destroyed) socket.destroy()
    })
    socket.once('close', () => sockets.delete(socket))
  })

  function closeAllSse(): void {
    if (!clients.size) return
    for (const res of clients.keys()) {
      clearSse(res)
      res.end()
    }
    broadcastWindowState()
  }

  return {
    start(): Promise<void> {
      if (closing || options.signal?.aborted) return Promise.reject(rpcError('cancelled'))
      return starting ??= new Promise<void>((resolve, reject) => {
        assetDir = resolvePanelAssetDir(options.assetDir)
        function onError(error: Error) { reject(error) }
        server.once('error', onError)
        server.listen(options.port ?? 0, LOOPBACK, () => {
          server.removeListener('error', onError)
          const address = server.address()
          if (!address || typeof address === 'string') return reject(new Error('Loopback address unavailable'))
          host = `${LOOPBACK}:${address.port}`
          origin = `http://${host}`
          unsubscribe = options.events.subscribe((event, payload) => {
            if (!/^[\w.-]+$/.test(event)) return
            if (FROZEN_SSE_EVENTS.has(event) && options.shouldFreezeSse?.()) {
              dirtyWhileFrozen = true
              return
            }
            for (const res of clients.keys()) writeEvent(res, event, payload)
          })
          resolve()
        })
      }).catch(error => {
        starting = undefined
        throw error
      })
    },
    get origin() { return origin },
    get launchUrl() { return `${origin}/?token=${token.toString()}` },
    get title() { return title },
    get listening() { return server.listening },
    get sseClientCount() { return clients.size },
    get sessionCount() { return sessions.size },
    windowState,
    broadcastWindowState,
    consumeFrozenDirty(): boolean {
      const dirty = dirtyWhileFrozen
      dirtyWhileFrozen = false
      return dirty
    },
    closeAllSse,
    close(): Promise<void> {
      closing = true
      closeAllSse()
      return stopping ??= Promise.resolve(starting).catch(() => {}).then(() => new Promise<void>(resolve => {
        unsubscribe?.()
        if (!server.listening) return resolve()
        const timeout = setTimeout(() => {
          server.closeAllConnections()
          for (const socket of sockets) socket.destroy()
          resolve()
        }, 500)
        server.close(() => {
          clearTimeout(timeout)
          resolve()
        })
      }))
    },
    clearSessions() { sessions.clear() }
  }
}

export async function within<T>(promise: Promise<T>, timeoutMs: number, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([promise, new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => {
        try { resolve(onTimeout()) } catch (error) { reject(error) }
      }, timeoutMs)
    })])
  } finally {
    clearTimeout(timer)
  }
}

export type BoardWindowController = {
  setHotkey?(shortcut: string, pinned: boolean, dockMode: 'horizontal' | 'vertical', width: number, height: number): Promise<BoardWindowState>
  setDockMode?(mode: 'horizontal' | 'vertical'): Promise<BoardWindowState>
  minimize?(): Promise<BoardWindowState>
  maximize?(): Promise<BoardWindowState>
  open(): Promise<BoardWindowState>
  tuck(): Promise<BoardWindowState>
  close(): Promise<BoardWindowState>
  setPinned(value: boolean): Promise<BoardWindowState>
  getState(): Promise<BoardWindowState>
  afterJump(): Promise<BoardWindowState>
  prepareJump?(): Promise<BoardWindowState>
  onEvent(listener: (state: BoardWindowState) => void): () => void
  dispose(): Promise<void>
}
