import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { access, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, sep } from 'node:path'
import { createInterface } from 'node:readline'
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
  boardWidth?: number
  boardHeight?: number
  boardDockMode?: 'horizontal' | 'vertical'
}
export type FloatingControllerEvent =
  | { type: 'state'; snapshot: FloatingWindowSnapshot }
  | { type: 'connection'; connected: boolean }
  | { type: 'command'; cmd: 'refresh' | 'fit' }
  | { type: 'command'; cmd: 'topmost'; topmost: boolean; snapshot: FloatingWindowSnapshot }
  | { type: 'command'; cmd: 'settings-toggle'; open: boolean; snapshot: FloatingWindowSnapshot }
  | { type: 'placement'; snapshot: FloatingWindowSnapshot }

export type FloatingWindowController = {
  setBoardHotkey?(shortcut: string, pinned: boolean, dockMode: 'horizontal' | 'vertical', width: number, height: number): Promise<FloatingWindowSnapshot>
  setBoardDockMode?(mode: 'horizontal' | 'vertical', width: number, height: number): Promise<FloatingWindowSnapshot>
  toggle(): Promise<FloatingWindowSnapshot>
  show(): Promise<FloatingWindowSnapshot>
  hide(): Promise<FloatingWindowSnapshot>
  close(): Promise<FloatingWindowSnapshot>
  setTopmost(value: boolean): Promise<FloatingWindowSnapshot>
  afterJump?(pinned: boolean): Promise<FloatingWindowSnapshot>
  prepareJump?(): Promise<FloatingWindowSnapshot>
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
  'board.presentation',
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
          .replace('</head>', '<script src="/shim.js"></script>\n  </head>'))
        return
      }
      case '/board':
      case '/board/': return sendText(res, 'text/html', (await readFile(join(assetDir, 'board.html'), 'utf8'))
        .replace('<title>omtc 全局看板</title>', `<title>${title}-board</title>`)
        .replace('</head>', '<script src="/shim.js"></script></head>'))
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

export const CONTROLLER_SCRIPT = String.raw`
param([string]$ProfileDir, [string]$AssemblyCachePath)
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$source = @'
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class OmtcWindow {
  public delegate bool EnumProc(IntPtr h, IntPtr param);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc callback, IntPtr param);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr param);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder text, int capacity);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder text, int capacity);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetFocus();
  [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr child);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint command);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT rect);
  [DllImport("user32.dll")] internal static extern bool GetClientRect(IntPtr h, out RECT rect);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT point);
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref RECT rect, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", EntryPoint="SetWindowLongPtrW", SetLastError=true)] internal static extern IntPtr SetWindowLongPtr(IntPtr h, int index, IntPtr value);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT rect, int size);
  [DllImport("user32.dll", SetLastError=true)] internal static extern int SetWindowLong(IntPtr h, int index, int value);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int height, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int command);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint action, uint param, out RECT rect, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint message, IntPtr w, IntPtr l);
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)] static extern IntPtr CommandLineToArgvW(string command, out int argc);
  [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr memory);
  [DllImport("user32.dll")] internal static extern bool DestroyWindow(IntPtr window);
  [DllImport("user32.dll", SetLastError=true)] internal static extern IntPtr SetParent(IntPtr child, IntPtr parent);
  [DllImport("user32.dll")] internal static extern IntPtr GetParent(IntPtr child);
  [DllImport("user32.dll")] internal static extern IntPtr SetFocus(IntPtr window);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
  [DllImport("user32.dll")] internal static extern bool ScreenToClient(IntPtr window, ref POINT point);
  [DllImport("shcore.dll")] static extern int GetDpiForMonitor(IntPtr monitor, int kind, out uint x, out uint y);

  public static bool UsesProfile(string command, string profile) {
    if (String.IsNullOrEmpty(command)) return false;
    int count;
    IntPtr args = CommandLineToArgvW(command, out count);
    if (args == IntPtr.Zero) return false;
    try {
      bool match = false;
      for (int i = 1; i < count; i++) {
        string arg = Marshal.PtrToStringUni(Marshal.ReadIntPtr(args, i * IntPtr.Size));
        if (arg.StartsWith("--user-data-dir=", StringComparison.OrdinalIgnoreCase))
          match = String.Equals(arg.Substring(16), profile, StringComparison.OrdinalIgnoreCase);
      }
      return match;
    } finally { LocalFree(args); }
  }

  public static uint Owner(IntPtr h) { uint pid; GetWindowThreadProcessId(h, out pid); return pid; }

  public static RECT ExtendedFrameBounds(IntPtr window) {
    RECT rect;
    if (DwmGetWindowAttribute(window, 9, out rect, Marshal.SizeOf(typeof(RECT))) == 0) return rect;
    if (GetWindowRect(window, out rect)) return rect;
    return new RECT();
  }

  static IntPtr orcaHwnd;
  static long nextOrcaCheck;
  static uint orcaPid;
  public static IntPtr FindOrcaMainWindow() {
    long now = DateTime.UtcNow.Ticks / TimeSpan.TicksPerMillisecond;
    bool valid = orcaHwnd != IntPtr.Zero && IsWindow(orcaHwnd) && Owner(orcaHwnd) == orcaPid;
    if (now < nextOrcaCheck && (valid || orcaHwnd == IntPtr.Zero)) return orcaHwnd;
    nextOrcaCheck = now + 1000;
    if (valid && IsWindowVisible(orcaHwnd)) return orcaHwnd;
    if (valid && IsIconic(orcaHwnd)) return orcaHwnd;
    var checkedOwners = new Dictionary<uint, bool>();
    IntPtr result = IntPtr.Zero;
    long largest = 0;
    EnumWindows((h, param) => {
      if (!IsWindowVisible(h)) return true;
      if ((GetWindowLong(h, -20) & 0x80) != 0 || GetWindow(h, 4) != IntPtr.Zero) return true;
      try {
        uint pid = Owner(h);
        bool matches;
        if (!checkedOwners.TryGetValue(pid, out matches)) {
          using (var process = System.Diagnostics.Process.GetProcessById((int)pid))
            matches = String.Equals(process.ProcessName, "orca", StringComparison.OrdinalIgnoreCase);
          checkedOwners[pid] = matches;
        }
        if (!matches) return true;
        RECT rect = ExtendedFrameBounds(h);
        long area = (long)Math.Max(0, rect.Right - rect.Left) * Math.Max(0, rect.Bottom - rect.Top);
        if (area > largest) { largest = area; result = h; }
      } catch { return true; }
      return true;
    }, IntPtr.Zero);
    orcaPid = result == IntPtr.Zero ? 0 : Owner(result);
    return orcaHwnd = result;
  }

  public static int BoardMaxWidth(RECT orcaBounds, uint dpi) {
    int width = orcaBounds.Right - orcaBounds.Left;
    return Math.Max(Scale(340, dpi), Math.Min(width - Scale(160, dpi), (int)Math.Round(width * 0.88)));
  }
  public static RECT BoardBounds(int widthDip, int heightDip, bool vertical) {
    IntPtr host = FindOrcaMainWindow();
    if (host == IntPtr.Zero || IsIconic(host) || !IsWindowVisible(host)) return new RECT();
    var bounds = ExtendedFrameBounds(host);
    uint dpi = Math.Max(96u, GetDpiForWindow(host));
    int usableTop = bounds.Top + Scale(36, dpi), usableBottom = bounds.Bottom - Scale(24, dpi);
    int usableHeight = Math.Max(Scale(240, dpi), usableBottom - usableTop);
    if (vertical) {
      int height = Math.Max(Scale(240, dpi), Math.Min(usableHeight, Scale(heightDip > 0 ? heightDip : ToDip((int)Math.Round(usableHeight * .5), dpi), dpi)));
      return new RECT { Left = bounds.Left, Top = usableBottom - height, Right = bounds.Right, Bottom = usableBottom };
    }
    int requestedWidth = widthDip > 0 ? widthDip : ToDip((int)Math.Round((bounds.Right - bounds.Left) * .5), dpi);
    int width = Math.Max(Scale(340, dpi), Math.Min(BoardMaxWidth(bounds, dpi), Scale(requestedWidth, dpi)));
    return new RECT { Left = bounds.Right - width, Top = usableTop, Right = bounds.Right, Bottom = usableBottom };
  }
  public static bool IsOrcaForeground() {
    IntPtr orca = FindOrcaMainWindow();
    if (orca == IntPtr.Zero) return false;
    uint pid; GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    return pid != 0 && pid == orcaPid;
  }
  public static bool IsOutsideWindow(IntPtr window) {
    POINT point; RECT rect;
    return GetCursorPos(out point) && GetWindowRect(window, out rect) &&
      (point.X < rect.Left || point.X >= rect.Right || point.Y < rect.Top || point.Y >= rect.Bottom);
  }
  public static bool IsMouseButtonDown() { return GetAsyncKeyState(0x01) < 0 || GetAsyncKeyState(0x02) < 0; }

  public static IntPtr OrcaWindow() {
    IntPtr result = FindOrcaMainWindow();
    return result == IntPtr.Zero ? GetForegroundWindow() : result;
  }

  public static int Scale(int dip, uint dpi) { return (int)Math.Round(dip * dpi / 96.0); }
  public static int ToDip(int pixels, uint dpi) { return (int)Math.Round(pixels * 96.0 / Math.Max(96, dpi)); }

  static uint MonitorDpi(IntPtr screen, IntPtr fallback) {
    uint x, y;
    if (GetDpiForMonitor(screen, 0, out x, out y) == 0 && x != 0) return x;
    return fallback == IntPtr.Zero ? 96u : Math.Max(96u, GetDpiForWindow(fallback));
  }

  internal static RECT WorkArea(IntPtr window) {
    return MonitorInfo(MonitorFromWindow(window, 2));
  }

  internal static RECT WorkAreaAt(RECT rect) { return MonitorInfo(MonitorFromRect(ref rect, 2)); }
  internal static uint DpiAt(RECT rect) { return MonitorDpi(MonitorFromRect(ref rect, 2), IntPtr.Zero); }

  static RECT MonitorInfo(IntPtr screen) {
    var monitor = new MONITORINFO(); monitor.Size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(screen, ref monitor)) throw new Exception("work_area_unavailable");
    return monitor.Work;
  }

  public static RECT Placement(IntPtr host, bool saved, int x, int y, int height, bool resized) {
    var desired = new RECT { Left = x, Top = y, Right = x == Int32.MaxValue ? x : x + 1, Bottom = y == Int32.MaxValue ? y : y + 1 };
    IntPtr screen = saved ? MonitorFromRect(ref desired, 2) : MonitorFromWindow(host, 2);
    RECT work = MonitorInfo(screen), client;
    var origin = new POINT();
    uint dpi = MonitorDpi(screen, host);
    int right = work.Right, top = work.Bottom;
    if (!saved && host != IntPtr.Zero && GetClientRect(host, out client) && ClientToScreen(host, ref origin)) {
      right = origin.X + client.Right - Scale(8, dpi);
      top = origin.Y + client.Bottom - Scale(28, dpi);
    }
    return CalculatePlacement(work, new RECT { Right = right, Top = top }, dpi, saved, x, y, height, resized);
  }

  public static RECT PlaceAtAnchor(IntPtr host, int right, int top, int height, bool resized) {
    IntPtr screen = MonitorFromWindow(host, 2);
    return CalculatePlacement(MonitorInfo(screen), new RECT { Right = right, Top = top }, MonitorDpi(screen, host), false, 0, 0, height, resized);
  }

  public static RECT CalculatePlacement(RECT work, RECT anchor, uint dpi, bool saved, int x, int y, int heightDip, bool resized) {
    int width = Scale(480, dpi);
    int available = Math.Max(1, work.Bottom - work.Top - (resized ? 0 : Scale(24, dpi)));
    int height = Math.Min(available, Scale(Math.Max(520, Math.Min(100000, heightDip)), dpi));
    if (!saved) { x = anchor.Right - width; y = anchor.Top - height - Scale(4, dpi); }
    x = Math.Max(work.Left, Math.Min(work.Right - width, x));
    y = Math.Max(work.Top, Math.Min(work.Bottom - height, y));
    return new RECT { Left = x, Top = y, Right = x + width, Bottom = y + height };
  }

  public static RECT CalculateViewport(int width, int height, RECT insets) {
    return new RECT { Left = -insets.Left, Top = -insets.Top, Right = width + insets.Right, Bottom = height + insets.Bottom };
  }

  public static RECT CalculateVerticalResize(RECT work, RECT start, uint dpi, int delta, bool fromTop) {
    int minimum = Math.Min(Scale(520, dpi), work.Bottom - work.Top);
    start.Left = Math.Max(work.Left, Math.Min(work.Right - Scale(480, dpi), start.Left));
    start.Right = start.Left + Scale(480, dpi);
    if (fromTop) {
      start.Bottom = Math.Max(work.Top + minimum, Math.Min(work.Bottom, start.Bottom));
      start.Top = Math.Max(work.Top, Math.Min(start.Bottom - minimum, start.Top + delta));
    } else {
      start.Top = Math.Min(work.Bottom - minimum, Math.Max(work.Top, start.Top));
      start.Bottom = Math.Min(work.Bottom, Math.Max(start.Top + minimum, start.Bottom + delta));
    }
    return start;
  }

  internal static bool TryRendererInsets(IntPtr edge, out RECT insets) {
    insets = new RECT();
    RECT outer;
    if (!GetWindowRect(edge, out outer)) return false;
    long largest = 0;
    RECT found = new RECT();
    EnumChildWindows(edge, (child, param) => {
      var name = new StringBuilder(128);
      GetClassName(child, name, name.Capacity);
      if (name.ToString() != "Chrome_RenderWidgetHostHWND") return true;
      RECT client;
      var origin = new POINT();
      if (!GetClientRect(child, out client) || !ClientToScreen(child, ref origin)) return true;
      long area = (long)client.Right * client.Bottom;
      if (area <= largest || origin.X < outer.Left || origin.Y < outer.Top ||
          origin.X + client.Right > outer.Right || origin.Y + client.Bottom > outer.Bottom) return true;
      found = new RECT { Left = origin.X - outer.Left, Top = origin.Y - outer.Top,
        Right = outer.Right - origin.X - client.Right, Bottom = outer.Bottom - origin.Y - client.Bottom };
      largest = area;
      return true;
    }, IntPtr.Zero);
    insets = found;
    return largest > 0;
  }

  internal static void FocusEdge(IntPtr edge) {
    IntPtr target = edge;
    if (IsWindow(edge)) {
      EnumChildWindows(edge, (child, param) => {
        if (!IsWindowVisible(child)) return true;
        var name = new StringBuilder(128);
        GetClassName(child, name, name.Capacity);
        if (name.ToString() == "Chrome_RenderWidgetHostHWND") { target = child; return false; }
        return true;
      }, IntPtr.Zero);
    }
    uint pid;
    uint targetThread = GetWindowThreadProcessId(target, out pid), current = GetCurrentThreadId();
    if (targetThread == 0) return;
    bool attached = targetThread != current && AttachThreadInput(current, targetThread, true);
    try { SetFocus(target); }
    finally { if (attached) AttachThreadInput(current, targetThread, false); }
  }

  public static bool FocusWithin(IntPtr edge) {
    IntPtr focus = GetFocus();
    return focus != IntPtr.Zero && (focus == edge || IsChild(edge, focus));
  }

  public static bool MatchesWindow(IntPtr h, string title) {
    if (!IsWindow(h)) return false;
    var text = new StringBuilder(256);
    GetClassName(h, text, text.Capacity);
    if (text.ToString() != "Chrome_WidgetWin_1") return false;
    GetWindowText(h, text, text.Capacity);
    return text.ToString().StartsWith(title, StringComparison.Ordinal);
  }

  public static IntPtr[] FindCandidates(string title) {
    var result = new List<IntPtr>();
    EnumWindows((h, param) => {
      if (!MatchesWindow(h, title)) return true;
      RECT rect;
      if (!GetWindowRect(h, out rect)) return true;
      if (!IsIconic(h) && (rect.Right - rect.Left < 120 || rect.Bottom - rect.Top < 120)) return true;
      result.Add(h);
      return true;
    }, IntPtr.Zero);
    return result.ToArray();
  }

  public static void Activate(IntPtr h) {
    uint pid;
    uint foreground = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    uint current = GetCurrentThreadId();
    bool attached = foreground != 0 && foreground != current && AttachThreadInput(current, foreground, true);
    try { BringWindowToTop(h); SetForegroundWindow(h); }
    finally { if (attached) AttachThreadInput(current, foreground, false); }
  }

  [StructLayout(LayoutKind.Sequential)] struct JobLimits {
    public long ProcessUserTime, JobUserTime;
    public uint Flags;
    public UIntPtr MinWorkingSet, MaxWorkingSet;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)] struct JobInfo {
    public JobLimits Limits;
    public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [StructLayout(LayoutKind.Sequential)] struct StartupInfo {
    public int Size;
    public IntPtr Reserved, Desktop, Title;
    public uint X, Y, Width, Height, XCount, YCount, FillAttribute, Flags;
    public ushort ShowWindow, ReservedSize;
    public IntPtr ReservedData, StandardInput, StandardOutput, StandardError;
  }
  [StructLayout(LayoutKind.Sequential)] struct ProcessInfo {
    public IntPtr Process, Thread;
    public uint ProcessId, ThreadId;
  }
  [DllImport("kernel32.dll", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr security, IntPtr name);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int kind, ref JobInfo info, int size);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)] static extern bool CreateProcess(
    string path, StringBuilder command, IntPtr ps, IntPtr ts, bool inherit, uint flags, IntPtr env,
    string directory, ref StartupInfo startup, out ProcessInfo process);
  [DllImport("kernel32.dll", SetLastError=true)] static extern uint ResumeThread(IntPtr thread);
  [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process, uint code);
  [DllImport("kernel32.dll")] public static extern bool CloseHandle(IntPtr handle);

  public static IntPtr CreateEdgeJob() {
    IntPtr job = CreateJobObject(IntPtr.Zero, IntPtr.Zero);
    if (job == IntPtr.Zero) throw new Win32Exception();
    var info = new JobInfo();
    // Allow Edge's nested sandbox jobs to stay in this process tree.
    info.Limits.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    if (SetInformationJobObject(job, 9, ref info, Marshal.SizeOf(typeof(JobInfo)))) return job;
    var error = new Win32Exception();
    CloseHandle(job);
    throw error;
  }

  public static void StartEdge(IntPtr job, string path, string args) {
    var startup = new StartupInfo();
    startup.Size = Marshal.SizeOf(typeof(StartupInfo));
    // Request a hidden first show, then establish shell/frame styles before exposing the card.
    startup.Flags = 1; // STARTF_USESHOWWINDOW
    startup.ShowWindow = 0; // SW_HIDE
    ProcessInfo process;
    var command = new StringBuilder("\"" + path + "\" " + args);
    // Assign the suspended process before Edge can start its own children.
    if (!CreateProcess(path, command, IntPtr.Zero, IntPtr.Zero, false, 0x4, IntPtr.Zero, null, ref startup, out process))
      throw new Win32Exception();
    try {
      if (!AssignProcessToJobObject(job, process.Process) || ResumeThread(process.Thread) == UInt32.MaxValue)
        throw new Win32Exception();
    } catch {
      TerminateProcess(process.Process, 1);
      throw;
    } finally {
      CloseHandle(process.Thread);
      CloseHandle(process.Process);
    }
  }
}

public sealed class OmtcHotKey : IDisposable {
  const uint WM_HOTKEY = 0x0312, WM_QUIT = 0x0012;
  const uint MOD_ALT = 1, MOD_CONTROL = 2, MOD_SHIFT = 4, MOD_NOREPEAT = 0x4000;
  [StructLayout(LayoutKind.Sequential)] struct Message {
    internal IntPtr Window;
    internal uint Id;
    internal IntPtr WParam, LParam;
    internal uint Time;
    internal OmtcWindow.POINT Point;
    internal uint Reserved;
  }
  [DllImport("user32.dll", SetLastError=true)] static extern bool RegisterHotKey(IntPtr h, int id, uint modifiers, uint key);
  [DllImport("user32.dll")] static extern bool UnregisterHotKey(IntPtr h, int id);
  [DllImport("user32.dll")] static extern int GetMessage(out Message message, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern bool PeekMessage(out Message message, IntPtr h, uint min, uint max, uint flags);
  [DllImport("user32.dll")] static extern bool PostThreadMessage(uint id, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  readonly System.Threading.Thread thread;
  uint threadId;
  public OmtcHotKey(string shortcut, uint key, OmtcInput input) {
    bool registered = false;
    using (var ready = new System.Threading.ManualResetEventSlim()) {
      thread = new System.Threading.Thread(() => {
        threadId = GetCurrentThreadId();
        Message message;
        PeekMessage(out message, IntPtr.Zero, 0, 0, 0);
        uint mods = MOD_NOREPEAT;
        if (shortcut.Contains("Alt+")) mods |= MOD_ALT;
        if (shortcut.Contains("Ctrl+")) mods |= MOD_CONTROL;
        if (shortcut.Contains("Shift+")) mods |= MOD_SHIFT;
        registered = key != 0 && mods != MOD_NOREPEAT && RegisterHotKey(IntPtr.Zero, 1, mods, key);
        ready.Set();
        if (!registered) return;
        try {
          while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0)
            if (message.Id == WM_HOTKEY) input.ToggleBoard();
        } finally { UnregisterHotKey(IntPtr.Zero, 1); }
      });
      thread.IsBackground = true;
      thread.Start();
      ready.Wait();
    }
    if (!registered) throw new Exception("hotkey_unavailable");
  }
  public void Dispose() {
    if (thread.IsAlive) PostThreadMessage(threadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
    thread.Join();
  }
}

public sealed class OmtcHostWindow : IDisposable {
  const int WS_POPUP = unchecked((int)0x80000000), WS_CHILD = 0x40000000, WS_THICKFRAME = 0x00040000;
  const int WS_CLIPCHILDREN = 0x02000000, WS_CLIPSIBLINGS = 0x04000000, WS_VISIBLE = 0x10000000;
  const int WS_EX_TOOLWINDOW = 0x80, SW_HIDE = 0, SW_SHOW = 5;
  const uint WM_NCCALCSIZE = 0x83, WM_NCHITTEST = 0x84, WM_GETMINMAXINFO = 0x24, WM_DPICHANGED = 0x02E0;
  const uint WM_EXITSIZEMOVE = 0x232, WM_SIZING = 0x214, WM_SIZE = 5, WM_TIMER = 0x113;
  const uint WM_SETFOCUS = 0x0007, WM_ACTIVATE = 0x0006, WM_MOUSEACTIVATE = 0x0021, WM_PARENTNOTIFY = 0x0210;
  const uint WM_LBUTTONDOWN = 0x0201;
  const uint WM_NCACTIVATE = 0x0086;
  const int MA_ACTIVATE = 1;
  const int HTCLIENT = 1, HTCAPTION = 2, HTLEFT = 10, HTTOP = 12, HTBOTTOM = 15;
  const uint InvokeMessage = 0x8001;
  delegate IntPtr WindowProc(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] struct WindowClass {
    internal uint Size, Style;
    internal WindowProc Procedure;
    internal int ClassExtra, WindowExtra;
    internal IntPtr Instance, Icon, Cursor, Background;
    internal string Menu, Name;
    internal IntPtr SmallIcon;
  }
  [StructLayout(LayoutKind.Sequential)] struct Message {
    internal IntPtr Hwnd;
    internal uint Id;
    internal IntPtr WParam, LParam;
    internal uint Time;
    internal OmtcWindow.POINT Point;
    internal uint Reserved;
  }
  [StructLayout(LayoutKind.Sequential)] struct TrackMouse {
    internal int Size;
    internal uint Flags;
    internal IntPtr Window;
    internal uint HoverTime;
  }
  [StructLayout(LayoutKind.Sequential)] struct MinMaxInfo {
    internal OmtcWindow.POINT Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize;
  }
  [StructLayout(LayoutKind.Sequential)] struct PaintInfo {
    internal IntPtr Dc;
    internal int Erase;
    internal OmtcWindow.RECT Paint;
    internal int Restore, Incremental;
    [MarshalAs(UnmanagedType.ByValArray, SizeConst=32)] internal byte[] Reserved;
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern ushort RegisterClassEx(ref WindowClass windowClass);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern bool UnregisterClass(string name, IntPtr instance);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateWindowEx(int ex, string cls, string name,
    int style, int x, int y, int width, int height, IntPtr parent, IntPtr menu, IntPtr instance, IntPtr data);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr DefWindowProc(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetMessage(out Message message, IntPtr h, uint min, uint max);
  [DllImport("user32.dll")] static extern bool TranslateMessage(ref Message message);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr DispatchMessage(ref Message message);
  [DllImport("user32.dll")] static extern void PostQuitMessage(int code);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr wp, IntPtr lp);
  [DllImport("user32.dll")] static extern IntPtr LoadCursor(IntPtr module, IntPtr cursor);
  [DllImport("user32.dll")] static extern IntPtr SetCursor(IntPtr cursor);
  [DllImport("user32.dll")] static extern bool TrackMouseEvent(ref TrackMouse mouse);
  [DllImport("user32.dll")] static extern IntPtr SetCapture(IntPtr h);
  [DllImport("user32.dll")] static extern bool ReleaseCapture();
  [DllImport("user32.dll")] static extern UIntPtr SetTimer(IntPtr h, UIntPtr id, uint interval, IntPtr callback);
  [DllImport("user32.dll")] static extern bool KillTimer(IntPtr h, UIntPtr id);
  static readonly UIntPtr BlurTimer = new UIntPtr(2);
  [DllImport("user32.dll")] static extern bool InvalidateRect(IntPtr h, IntPtr rect, bool erase);
  [DllImport("user32.dll")] static extern IntPtr BeginPaint(IntPtr h, out PaintInfo info);
  [DllImport("user32.dll")] static extern bool EndPaint(IntPtr h, ref PaintInfo info);
  [DllImport("user32.dll")] static extern int FillRect(IntPtr dc, ref OmtcWindow.RECT rect, IntPtr brush);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int DrawText(IntPtr dc, string text, int count, ref OmtcWindow.RECT rect, uint flags);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int pvAttribute, int cbAttribute);
  [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr hwnd, IntPtr hrgn, bool redraw);
  [DllImport("gdi32.dll")] static extern IntPtr CreateSolidBrush(uint color);
  [DllImport("gdi32.dll")] static extern IntPtr CreatePen(int style, int width, uint color);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr handle);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRoundRectRgn(int left, int top, int right, int bottom, int ellipseWidth, int ellipseHeight);
  [DllImport("gdi32.dll")] static extern bool FillRgn(IntPtr dc, IntPtr region, IntPtr brush);
  [DllImport("gdi32.dll")] static extern bool FrameRgn(IntPtr dc, IntPtr region, IntPtr brush, int width, int height);
  [DllImport("gdi32.dll")] static extern bool Polyline(IntPtr dc, OmtcWindow.POINT[] points, int count);
  [DllImport("gdi32.dll")] static extern int SetBkMode(IntPtr dc, int mode);
  [DllImport("gdi32.dll")] static extern uint SetTextColor(IntPtr dc, uint color);
  [DllImport("gdi32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateFont(int height, int width, int escapement,
    int orientation, int weight, uint italic, uint underline, uint strikeout, uint charset, uint precision,
    uint clip, uint quality, uint pitch, string font);

  readonly System.Threading.Thread thread;
  readonly System.Threading.ManualResetEventSlim ready = new System.Threading.ManualResetEventSlim();
  readonly System.Collections.Concurrent.ConcurrentQueue<string> events = new System.Collections.Concurrent.ConcurrentQueue<string>();
  readonly WindowProc procedure, gripProcedure;
  readonly string version;
  readonly bool boardMode;
  readonly string className;
  const int ButtonCount = 5;
  Exception startupError;
  Action pending;
  IntPtr handle, clip, grip, edge;
  OmtcWindow.RECT insets, resizeStart;
  uint dpi = 96, insetsDpi = 96;
  int hover = -1, pressed = -1, resizeHit, resizeStartY, layoutWidth, layoutHeight, layoutTitleHeight;
  int fallbackRgnWidth, fallbackRgnHeight;
  bool boardVertical;
  uint fallbackRgnDpi;
  volatile bool sizing;
  public bool IsSizing { get { return sizing; } }
  public int BoardWidth { get; private set; }
  public int BoardHeight { get; private set; }
  public bool BoardVertical { get { return boardVertical; } }
  bool topmost, measuredInsets, settingsOpen, useFallbackCornerRgn;

  public IntPtr Handle { get { return handle; } }
  public bool HasEdge { get { return OmtcWindow.IsWindow(edge); } }
  public bool HasEvents { get { return !events.IsEmpty; } }
  const uint WM_CLOSE = 0x0010;
  void CloseFromChrome() { if (boardMode) events.Enqueue("manual-tuck"); else { Hide(); events.Enqueue("close"); } }
  public void SlideOpen(OmtcWindow.RECT target) {
    int width = target.Right - target.Left;
    var initial = target;
    initial.Left = target.Right - 1;
    Place(initial);
    Show();
    var clock = System.Diagnostics.Stopwatch.StartNew();
    while (OmtcWindow.IsWindowVisible(handle)) {
      double progress = Math.Min(1.0, clock.ElapsedMilliseconds / 150.0);
      var frame = target;
      frame.Left += (int)Math.Round((width - 1) * Math.Pow(1 - progress, 3));
      Place(frame);
      if (progress >= 1) break;
      System.Threading.Thread.Sleep(12);
    }
  }
  public string TakeEvent() { string value; return events.TryDequeue(out value) ? value : null; }
  int Px(int dip) { return OmtcWindow.Scale(dip, dpi); }
  static IntPtr Result(int code) { return new IntPtr(code); }

  public OmtcHostWindow(OmtcWindow.RECT bounds, string versionLabel, bool isBoard = false) {
    version = versionLabel;
    boardMode = isBoard;
    BoardWidth = 650;
    BoardHeight = 420;
    className = (isBoard ? "OmtcBoardWindow-" : "OmtcHostWindow-") + Guid.NewGuid().ToString("N");
    procedure = ProcessMessage;
    gripProcedure = ProcessGripMessage;
    thread = new System.Threading.Thread(() => Run(bounds));
    thread.IsBackground = true;
    thread.SetApartmentState(System.Threading.ApartmentState.STA);
    thread.Start();
    ready.Wait();
    ready.Dispose();
    if (startupError != null) throw startupError;
  }

  void Run(OmtcWindow.RECT bounds) {
    OmtcWindow.SetThreadDpiAwarenessContext(new IntPtr(-4));
    IntPtr instance = GetModuleHandle(null);
    try {
      dpi = OmtcWindow.DpiAt(bounds);
      var definition = new WindowClass { Size = (uint)Marshal.SizeOf(typeof(WindowClass)), Procedure = procedure,
        Instance = instance, Cursor = LoadCursor(IntPtr.Zero, Result(32512)), Name = className };
      if (RegisterClassEx(ref definition) == 0) throw new Win32Exception();
      handle = CreateWindowEx(WS_EX_TOOLWINDOW, className, boardMode ? "omtc board" : "omtc", WS_POPUP | WS_CLIPCHILDREN | WS_CLIPSIBLINGS | (boardMode ? WS_THICKFRAME : 0),
        bounds.Left, bounds.Top, bounds.Right - bounds.Left, bounds.Bottom - bounds.Top, IntPtr.Zero, IntPtr.Zero, instance, IntPtr.Zero);
      if (handle == IntPtr.Zero) throw new Win32Exception();
      dpi = Math.Max(96u, OmtcWindow.GetDpiForWindow(handle));
      ApplyWindowCornerPreference(handle);
      clip = CreateWindowEx(0, "STATIC", "", WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN | WS_CLIPSIBLINGS,
        0, 0, 0, 0, handle, IntPtr.Zero, instance, IntPtr.Zero);
      if (clip == IntPtr.Zero) throw new Win32Exception();
      if (boardMode) OmtcWindow.ShowWindow(clip, SW_HIDE);
      if (!boardMode) {
        definition.Name = className + "-grip";
        definition.Procedure = gripProcedure;
        definition.Cursor = LoadCursor(IntPtr.Zero, Result(32645));
        if (RegisterClassEx(ref definition) == 0) throw new Win32Exception();
        grip = CreateWindowEx(0, definition.Name, "", WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
          0, 0, 0, 0, handle, IntPtr.Zero, instance, IntPtr.Zero);
        if (grip == IntPtr.Zero) throw new Win32Exception();
      }
      Layout(handle);
    } catch (Exception error) {
      startupError = error;
    } finally { ready.Set(); }
    if (startupError == null) {
      Message message;
      while (GetMessage(out message, IntPtr.Zero, 0, 0) > 0) { TranslateMessage(ref message); DispatchMessage(ref message); }
    }
    if (OmtcWindow.IsWindow(handle)) OmtcWindow.DestroyWindow(handle);
    if (!boardMode) UnregisterClass(className + "-grip", instance);
    UnregisterClass(className, instance);
  }

  void OnHost(Action action) {
    if (!OmtcWindow.IsWindow(handle)) return;
    Exception failure = null;
    pending = () => { try { action(); } catch (Exception error) { failure = error; } };
    try { SendMessage(handle, InvokeMessage, IntPtr.Zero, IntPtr.Zero); }
    finally { pending = null; }
    if (failure != null) throw failure;
  }

  public void Attach(IntPtr window) {
    OmtcWindow.RECT initial;
    bool found = OmtcWindow.TryRendererInsets(window, out initial);
    uint initialDpi = Math.Max(96u, OmtcWindow.GetDpiForWindow(window));
    OmtcWindow.ShowWindow(window, SW_HIDE);
    const int oldFrame = 0x00CF0000;
    OmtcWindow.SetWindowLong(window, -16, (OmtcWindow.GetWindowLong(window, -16) & ~(WS_POPUP | oldFrame)) | WS_CHILD | WS_CLIPSIBLINGS);
    OmtcWindow.SetParent(window, clip);
    if (OmtcWindow.GetParent(window) != clip || (OmtcWindow.GetWindowLong(window, -16) & WS_CHILD) == 0)
      throw new Exception("window_embed_failed");
    OmtcWindow.SetWindowPos(window, IntPtr.Zero, 0, 0, 0, 0, 0x37);
    OnHost(() => {
      edge = window;
      if (boardMode) BindOwner();
      if (boardMode) OmtcWindow.ShowWindow(clip, SW_SHOW);
      insets = found ? initial : new OmtcWindow.RECT { Left = OmtcWindow.Scale(7, initialDpi), Top = OmtcWindow.Scale(30, initialDpi),
        Right = OmtcWindow.Scale(7, initialDpi), Bottom = OmtcWindow.Scale(7, initialDpi) };
      insetsDpi = initialDpi;
      measuredInsets = found;
      Layout(handle);
      SetTimer(handle, new UIntPtr(1), 150, IntPtr.Zero);
    });
    OmtcWindow.ShowWindow(window, SW_SHOW);
    for (int attempt = 0; attempt < 25; attempt++) {
      bool aligned = false;
      OnHost(() => { Layout(handle); aligned = IsViewportAligned(); });
      if (aligned) return;
      System.Threading.Thread.Sleep(30);
    }
    throw new Exception("window_content_timeout");
  }

  public void Place(OmtcWindow.RECT bounds) {
    OnHost(() => PlaceOnHost(handle, bounds));
  }
  public void SetBoardLayout(int width, int height, bool vertical) {
    if (!boardMode) return;
    OnHost(() => {
      BoardWidth = width <= 0 ? 0 : Math.Max(340, width);
      BoardHeight = vertical && height <= 0 ? 0 : Math.Max(240, height);
      boardVertical = vertical;
      BindOwner();
      OmtcWindow.RECT target = OmtcWindow.BoardBounds(BoardWidth, BoardHeight, boardVertical);
      if (target.Right > target.Left && target.Bottom > target.Top) PlaceOnHost(handle, target);
    });
  }
  public void BindOwner() {
    if (!boardMode) return;
    IntPtr owner = OmtcWindow.FindOrcaMainWindow();
    if (owner != IntPtr.Zero && owner != handle) OmtcWindow.SetWindowLongPtr(handle, -8 /* GWLP_HWNDPARENT */, owner);
  }
  static void PlaceOnHost(IntPtr window, OmtcWindow.RECT bounds) {
    if (!OmtcWindow.SetWindowPos(window, IntPtr.Zero, bounds.Left, bounds.Top, bounds.Right - bounds.Left, bounds.Bottom - bounds.Top, 0x14))
      throw new Exception("window_move_failed");
  }
  public void Show() {
    OmtcWindow.ShowWindow(handle, SW_SHOW);
    OmtcWindow.Activate(handle);
    if (HasEdge) OmtcWindow.FocusEdge(edge);
  }
  public void Hide() { OmtcWindow.ShowWindow(handle, SW_HIDE); }
  public void RequestEdgeClose() {
    if (!HasEdge) return;
    OmtcWindow.PostMessage(edge, 0x10, IntPtr.Zero, IntPtr.Zero);
    for (int attempt = 0; attempt < 6 && HasEdge; attempt++) System.Threading.Thread.Sleep(20);
  }
  public void SetTopmost(bool value) { OnHost(() => ChangeTopmost(handle, value)); }
  public void KeepVisible() {
    OnHost(() => {
      if (!OmtcWindow.IsWindowVisible(handle)) OmtcWindow.ShowWindow(handle, SW_SHOW);
      if (!OmtcWindow.SetWindowPos(handle, IntPtr.Zero, 0, 0, 0, 0, 0x13)) throw new Exception("window_reorder_failed");
    });
  }
  void ChangeTopmost(IntPtr hwnd, bool value) {
    if (!OmtcWindow.SetWindowPos(hwnd, Result(value ? -1 : -2), 0, 0, 0, 0, 0x13)) throw new Exception("window_topmost_failed");
    topmost = value;
    InvalidateRect(hwnd, IntPtr.Zero, false);
  }
  public void SetSettingsOpen(bool value) { OnHost(() => ChangeSettingsOpen(handle, value)); }
  void ChangeSettingsOpen(IntPtr hwnd, bool value) {
    if (settingsOpen == value) return;
    settingsOpen = value;
    InvalidateRect(hwnd, IntPtr.Zero, false);
  }
  public void Dispose() {
    OnHost(() => OmtcWindow.DestroyWindow(handle));
    thread.Join();
  }

  bool IsViewportAligned() {
    OmtcWindow.RECT content, outer, viewport;
    if (!OmtcWindow.TryRendererInsets(edge, out content)) {
      if (!measuredInsets) return false;
      content = insets;
    }
    if (!OmtcWindow.GetWindowRect(edge, out outer) || !OmtcWindow.GetWindowRect(clip, out viewport)) return false;
    return outer.Left + content.Left == viewport.Left && outer.Top + content.Top == viewport.Top &&
      outer.Right - content.Right == viewport.Right && outer.Bottom - content.Bottom == viewport.Bottom;
  }

  void ApplyWindowCornerPreference(IntPtr hwnd) {
    useFallbackCornerRgn = false;
    try {
      int preference = 2; // DWMWCP_ROUND
      int hr = DwmSetWindowAttribute(hwnd, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, ref preference, Marshal.SizeOf(typeof(int)));
      int borderColor = 0x002A2A2A;
      DwmSetWindowAttribute(hwnd, 34 /* DWMWA_BORDER_COLOR */, ref borderColor, Marshal.SizeOf(typeof(int)));
      if (hr == 0) return;
    } catch { }
    useFallbackCornerRgn = true;
    UpdateFallbackCornerRegion(hwnd);
  }

  void UpdateFallbackCornerRegion(IntPtr hwnd) {
    if (!useFallbackCornerRgn || hwnd == IntPtr.Zero) return;
    OmtcWindow.RECT client;
    if (!OmtcWindow.GetClientRect(hwnd, out client) || client.Right <= 0 || client.Bottom <= 0) return;
    if (fallbackRgnWidth == client.Right && fallbackRgnHeight == client.Bottom && fallbackRgnDpi == dpi) return;
    int diameter = Math.Max(2, Px(16)); // 8 DIP corner radius fallback for legacy Win10
    IntPtr region = CreateRoundRectRgn(0, 0, client.Right + 1, client.Bottom + 1, diameter, diameter);
    if (region == IntPtr.Zero) return;
    if (SetWindowRgn(hwnd, region, true) == 0) {
      DeleteObject(region);
    } else {
      fallbackRgnWidth = client.Right;
      fallbackRgnHeight = client.Bottom;
      fallbackRgnDpi = dpi;
    }
  }

  void Layout(IntPtr hwnd) {
    if (clip == IntPtr.Zero) return;
    OmtcWindow.RECT client;
    if (!OmtcWindow.GetClientRect(hwnd, out client)) return;
    if (useFallbackCornerRgn) UpdateFallbackCornerRegion(hwnd);
    int leftGutterPx = boardMode ? Px(6) : 0;
    int contentWidth = Math.Max(1, client.Right - leftGutterPx);
    int titleHeight = Px(36), height = Math.Max(1, client.Bottom - titleHeight);
    if (layoutWidth != client.Right || layoutHeight != client.Bottom || layoutTitleHeight != titleHeight) {
      layoutWidth = client.Right; layoutHeight = client.Bottom; layoutTitleHeight = titleHeight;
      OmtcWindow.SetWindowPos(clip, IntPtr.Zero, leftGutterPx, titleHeight, contentWidth, height, 0x14);
      if (grip != IntPtr.Zero) OmtcWindow.SetWindowPos(grip, IntPtr.Zero, 0, client.Bottom - Px(7), client.Right, Px(7), 0x10);
    }
    if (!HasEdge) return;
    uint edgeDpi = Math.Max(96u, OmtcWindow.GetDpiForWindow(edge));
    OmtcWindow.RECT measured;
    if (OmtcWindow.TryRendererInsets(edge, out measured)) {
      insets = measured;
      insetsDpi = edgeDpi;
      measuredInsets = true;
    } else if (edgeDpi != insetsDpi) {
      insets = new OmtcWindow.RECT {
        Left = (int)Math.Round(insets.Left * edgeDpi / (double)insetsDpi), Top = (int)Math.Round(insets.Top * edgeDpi / (double)insetsDpi),
        Right = (int)Math.Round(insets.Right * edgeDpi / (double)insetsDpi), Bottom = (int)Math.Round(insets.Bottom * edgeDpi / (double)insetsDpi) };
      insetsDpi = edgeDpi;
    }
    var viewport = OmtcWindow.CalculateViewport(contentWidth, height, insets);
    OmtcWindow.RECT outer, container;
    if (!OmtcWindow.GetWindowRect(edge, out outer) || !OmtcWindow.GetWindowRect(clip, out container)) return;
    if (outer.Left - container.Left != viewport.Left || outer.Top - container.Top != viewport.Top ||
        outer.Right - container.Left != viewport.Right || outer.Bottom - container.Top != viewport.Bottom) {
      OmtcWindow.SetWindowPos(edge, IntPtr.Zero, viewport.Left, viewport.Top, viewport.Right - viewport.Left, viewport.Bottom - viewport.Top, 0x4014);
    }
  }

  OmtcWindow.POINT MousePoint(IntPtr data) {
    long packed = data.ToInt64();
    return new OmtcWindow.POINT { X = (short)(packed & 0xffff), Y = (short)((packed >> 16) & 0xffff) };
  }
  int ButtonAt(IntPtr hwnd, OmtcWindow.POINT point) {
    OmtcWindow.RECT rect;
    OmtcWindow.GetClientRect(hwnd, out rect);
    int first = rect.Right - ButtonCount * Px(36);
    return point.X >= first && point.X < rect.Right && point.Y >= 0 && point.Y < Px(36) ? (point.X - first) / Px(36) : -1;
  }

  IntPtr ProcessGripMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam) {
    if (message == 0x0201) { BeginResize(HTBOTTOM); return IntPtr.Zero; }
    if (message == 0x000F) {
      PaintInfo paint;
      IntPtr dc = BeginPaint(hwnd, out paint);
      try { Fill(dc, paint.Paint, 0x141414); }
      finally { EndPaint(hwnd, ref paint); }
      return IntPtr.Zero;
    }
    return DefWindowProc(hwnd, message, wparam, lparam);
  }

  void BeginResize(int hit) {
    OmtcWindow.POINT cursor;
    if (!OmtcWindow.GetCursorPos(out cursor) || !OmtcWindow.GetWindowRect(handle, out resizeStart)) return;
    resizeHit = hit;
    resizeStartY = cursor.Y;
    SetCapture(handle);
  }
  void UpdateResize() {
    OmtcWindow.POINT cursor;
    if (!OmtcWindow.GetCursorPos(out cursor)) return;
    var target = OmtcWindow.CalculateVerticalResize(OmtcWindow.WorkArea(handle), resizeStart, dpi, cursor.Y - resizeStartY, resizeHit == HTTOP);
    sizing = target.Top != resizeStart.Top || target.Bottom != resizeStart.Bottom;
    PlaceOnHost(handle, target);
  }
  void ClampToWorkArea(IntPtr hwnd) {
    if (boardMode) return;
    OmtcWindow.RECT existing;
    if (!OmtcWindow.GetWindowRect(hwnd, out existing)) return;
    var target = OmtcWindow.CalculatePlacement(OmtcWindow.WorkArea(hwnd), existing, dpi, true,
      existing.Left, existing.Top, OmtcWindow.ToDip(existing.Bottom - existing.Top, dpi), true);
    if (!target.Equals(existing)) PlaceOnHost(hwnd, target);
  }

  void EndResize(bool release) {
    resizeHit = 0;
    if (release) ReleaseCapture();
    if (sizing) SendMessage(handle, WM_EXITSIZEMOVE, IntPtr.Zero, IntPtr.Zero);
  }

  IntPtr ProcessMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam) {
    try {
      switch (message) {
      case InvokeMessage: if (pending != null) pending(); return IntPtr.Zero;
      case WM_SETFOCUS:
        if (hwnd == handle && edge != IntPtr.Zero) OmtcWindow.FocusEdge(edge);
        return IntPtr.Zero;
      case WM_ACTIVATE:
        if (boardMode && !topmost && !sizing && HasEdge && (wparam.ToInt64() & 0xffff) == 0 && OmtcWindow.IsWindowVisible(handle)) {
          if (OmtcWindow.IsOutsideWindow(handle) && OmtcWindow.IsMouseButtonDown()) {
            KillTimer(hwnd, BlurTimer);
            events.Enqueue("auto-tuck");
            return IntPtr.Zero;
          }
          SetTimer(hwnd, BlurTimer, 200, IntPtr.Zero);
          return IntPtr.Zero;
        }
        if (boardMode && (wparam.ToInt64() & 0xffff) != 0) KillTimer(hwnd, BlurTimer);
        if ((wparam.ToInt64() & 0xffff) != 0 && edge != IntPtr.Zero && !OmtcWindow.FocusWithin(edge)) OmtcWindow.FocusEdge(edge);
        break;
      case WM_PARENTNOTIFY:
        if ((wparam.ToInt64() & 0xffff) == WM_LBUTTONDOWN && (topmost || boardMode) && OmtcWindow.IsWindowVisible(handle) && OmtcWindow.GetForegroundWindow() != handle) {
          OmtcWindow.Activate(handle);
          return IntPtr.Zero;
        }
        break;
      case WM_MOUSEACTIVATE:
        if ((topmost || boardMode) && OmtcWindow.IsWindowVisible(handle) && OmtcWindow.GetForegroundWindow() != handle) {
          OmtcWindow.Activate(handle);
          return Result(MA_ACTIVATE);
        }
        break;
      case WM_NCCALCSIZE: return IntPtr.Zero;
      case WM_NCACTIVATE: return Result(1);
      case WM_NCHITTEST:
        var point = MousePoint(lparam);
        OmtcWindow.ScreenToClient(hwnd, ref point);
        if (boardMode) return Result(boardVertical ? (point.Y < Px(6) ? HTTOP : HTCLIENT) : (point.X < Px(6) ? HTLEFT : HTCLIENT));
        OmtcWindow.RECT rect;
        OmtcWindow.GetClientRect(hwnd, out rect);
        if (point.Y >= rect.Bottom - Px(7)) return Result(HTBOTTOM);
        if (point.Y < Px(36)) {
          if (point.X < Px(132) || ButtonAt(hwnd, point) >= 0) return Result(HTCLIENT);
          return Result(point.Y < Px(7) ? HTTOP : HTCAPTION);
        }
        return Result(HTCLIENT);
      case 0x00A1:
        if (boardMode && (wparam.ToInt32() == HTLEFT || wparam.ToInt32() == HTTOP)) {
          sizing = true;
          try { SendMessage(hwnd, 0x0112, Result(0xF000 | wparam.ToInt32()), lparam); }
          finally { sizing = false; }
          return IntPtr.Zero;
        }
        if (!boardMode && (wparam.ToInt64() == HTTOP || wparam.ToInt64() == HTBOTTOM)) { BeginResize(wparam.ToInt32()); return IntPtr.Zero; }
        break;
      case 0x0020:
        if (boardMode && (lparam.ToInt64() & 0xffff) == (boardVertical ? HTTOP : HTLEFT)) {
          SetCursor(LoadCursor(IntPtr.Zero, Result(boardVertical ? 32645 : 32644)));
          return Result(1);
        }
        if (!boardMode && (resizeHit != 0 || (lparam.ToInt64() & 0xffff) == HTTOP || (lparam.ToInt64() & 0xffff) == HTBOTTOM)) {
          SetCursor(LoadCursor(IntPtr.Zero, Result(32645)));
          return Result(1);
        }
        break;
      case WM_GETMINMAXINFO:
        var limits = (MinMaxInfo)Marshal.PtrToStructure(lparam, typeof(MinMaxInfo));
        var work = OmtcWindow.WorkArea(hwnd);
        if (boardMode) {
          var anchor = OmtcWindow.FindOrcaMainWindow();
          var orcaBounds = anchor == IntPtr.Zero ? work : OmtcWindow.ExtendedFrameBounds(anchor);
          if (boardVertical) {
            int usableTop = orcaBounds.Top + Px(36), usableBottom = orcaBounds.Bottom - Px(24);
            limits.MinTrackSize.X = limits.MaxTrackSize.X = Math.Max(1, orcaBounds.Right - orcaBounds.Left);
            limits.MinTrackSize.Y = Px(240);
            limits.MaxTrackSize.Y = Math.Max(Px(240), usableBottom - usableTop);
          } else {
            OmtcWindow.RECT docked = OmtcWindow.BoardBounds(BoardWidth, BoardHeight, false);
            limits.MinTrackSize.X = Px(340);
            limits.MaxTrackSize.X = OmtcWindow.BoardMaxWidth(orcaBounds, dpi);
            limits.MinTrackSize.Y = limits.MaxTrackSize.Y = Math.Max(1, docked.Bottom - docked.Top);
          }
        } else {
          limits.MinTrackSize.X = limits.MaxTrackSize.X = Px(480);
          limits.MaxTrackSize.Y = work.Bottom - work.Top;
          limits.MinTrackSize.Y = Math.Min(Px(520), limits.MaxTrackSize.Y);
        }
        Marshal.StructureToPtr(limits, lparam, false);
        return IntPtr.Zero;
      case WM_DPICHANGED:
        if (boardMode) {
          dpi = (uint)(wparam.ToInt64() & 0xffff);
          InvalidateRect(hwnd, IntPtr.Zero, false);
          return IntPtr.Zero;
        }
        var suggested = (OmtcWindow.RECT)Marshal.PtrToStructure(lparam, typeof(OmtcWindow.RECT));
        OmtcWindow.RECT previous;
        OmtcWindow.GetWindowRect(hwnd, out previous);
        int heightDip = OmtcWindow.ToDip(previous.Bottom - previous.Top, dpi);
        dpi = (uint)(wparam.ToInt64() & 0xffff);
        PlaceOnHost(hwnd, OmtcWindow.CalculatePlacement(OmtcWindow.WorkAreaAt(suggested), suggested, dpi, true,
          suggested.Left, suggested.Top, heightDip, true));
        InvalidateRect(hwnd, IntPtr.Zero, false);
        return IntPtr.Zero;
      case WM_SIZING:
        sizing = true;
        if (boardMode) {
          var proposed = (OmtcWindow.RECT)Marshal.PtrToStructure(lparam, typeof(OmtcWindow.RECT));
          IntPtr anchor = OmtcWindow.FindOrcaMainWindow();
          var locked = OmtcWindow.BoardBounds(BoardWidth, BoardHeight, boardVertical);
          if (anchor != IntPtr.Zero && boardVertical) {
            var orcaBounds = OmtcWindow.ExtendedFrameBounds(anchor);
            int usableTop = orcaBounds.Top + Px(36), usableBottom = orcaBounds.Bottom - Px(24);
            int top = Math.Max(usableBottom - Math.Max(Px(240), usableBottom - usableTop), Math.Min(usableBottom - Px(240), proposed.Top));
            locked.Left = orcaBounds.Left; locked.Right = orcaBounds.Right; locked.Top = top; locked.Bottom = usableBottom;
          } else if (anchor != IntPtr.Zero) {
            var orcaBounds = OmtcWindow.ExtendedFrameBounds(anchor);
            int width = Math.Max(Px(340), Math.Min(orcaBounds.Right - proposed.Left, OmtcWindow.BoardMaxWidth(orcaBounds, dpi)));
            locked.Left = orcaBounds.Right - width; locked.Right = orcaBounds.Right;
          }
          Marshal.StructureToPtr(locked, lparam, false);
          return Result(1);
        }
        break;
      case WM_EXITSIZEMOVE:
        if (boardMode) {
          OmtcWindow.RECT final;
          if (sizing && OmtcWindow.GetWindowRect(hwnd, out final)) {
            BoardWidth = Math.Max(340, OmtcWindow.ToDip(final.Right - final.Left, dpi));
            BoardHeight = Math.Max(240, OmtcWindow.ToDip(final.Bottom - final.Top, dpi));
            events.Enqueue("resized");
          }
          sizing = false;
          return IntPtr.Zero;
        }
        ClampToWorkArea(hwnd);
        events.Enqueue(sizing ? "resize" : "move"); sizing = false;
        return IntPtr.Zero;
      case WM_SIZE: Layout(hwnd); InvalidateRect(hwnd, IntPtr.Zero, false); return IntPtr.Zero;
      case WM_TIMER:
        if (boardMode && wparam.ToInt64() == 2) {
          KillTimer(hwnd, BlurTimer);
          if (!sizing && !topmost && OmtcWindow.IsWindowVisible(hwnd) && OmtcWindow.GetForegroundWindow() != hwnd && !OmtcWindow.IsOrcaForeground()) {
            events.Enqueue("auto-tuck");
          }
        } else if (OmtcWindow.IsWindowVisible(hwnd)) Layout(hwnd);
        return IntPtr.Zero;
      case 0x007E: // WM_DISPLAYCHANGE
      case 0x001A: // WM_SETTINGCHANGE
        if (OmtcWindow.IsWindowVisible(hwnd)) {
          ClampToWorkArea(hwnd);
          events.Enqueue("bounds");
        }
        break;
      case 0x000F: Draw(hwnd); return IntPtr.Zero;
      case 0x0014: return Result(1);
      case 0x0200:
        if (resizeHit != 0) { UpdateResize(); return IntPtr.Zero; }
        int button = ButtonAt(hwnd, MousePoint(lparam));
        if (hover != button) { hover = button; InvalidateRect(hwnd, IntPtr.Zero, false); }
        var tracking = new TrackMouse { Size = Marshal.SizeOf(typeof(TrackMouse)), Flags = 2, Window = hwnd };
        TrackMouseEvent(ref tracking);
        return IntPtr.Zero;
      case 0x02A3: hover = -1; InvalidateRect(hwnd, IntPtr.Zero, false); return IntPtr.Zero;
      case 0x0201:
        pressed = ButtonAt(hwnd, MousePoint(lparam));
        if (pressed >= 0) { SetCapture(hwnd); InvalidateRect(hwnd, IntPtr.Zero, false); }
        return IntPtr.Zero;
      case 0x0202:
        if (resizeHit != 0) { UpdateResize(); EndResize(true); return IntPtr.Zero; }
        int clicked = pressed;
        pressed = -1;
        if (clicked >= 0) ReleaseCapture();
        InvalidateRect(hwnd, IntPtr.Zero, false);
        if (clicked != ButtonAt(hwnd, MousePoint(lparam))) return IntPtr.Zero;
        if (clicked == 0) {
          if (boardMode) { events.Enqueue("fit"); }
          else {
            if (!OmtcWindow.IsWindowVisible(hwnd)) OmtcWindow.ShowWindow(hwnd, SW_SHOW);
            ChangeSettingsOpen(hwnd, !settingsOpen);
            events.Enqueue(settingsOpen ? "settings-open" : "settings-close");
          }
        }
        if (clicked == 1) events.Enqueue("refresh");
        if (clicked == 2) { ChangeTopmost(hwnd, !topmost); events.Enqueue(topmost ? "topmost-on" : "topmost-off"); }
        if (clicked == 3) { Hide(); events.Enqueue(boardMode ? "tuck" : "minimize"); }
        if (clicked == 4) CloseFromChrome();
        return IntPtr.Zero;
      case 0x0215:
        if (resizeHit != 0) EndResize(false);
        pressed = -1; InvalidateRect(hwnd, IntPtr.Zero, false); return IntPtr.Zero;
      case WM_CLOSE: CloseFromChrome(); return IntPtr.Zero;
      case 0x0002: PostQuitMessage(0); return IntPtr.Zero;
      }
    } catch (Exception error) { Console.Error.WriteLine("omtc native host: " + error.Message); }
    return DefWindowProc(hwnd, message, wparam, lparam);
  }

  static uint Color(uint rgb) { return ((rgb & 255) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 255); }
  static OmtcWindow.RECT Box(int x, int y, int w, int h) {
    return new OmtcWindow.RECT { Left = x, Top = y, Right = x + w, Bottom = y + h };
  }
  static void Fill(IntPtr dc, OmtcWindow.RECT rect, uint color) {
    IntPtr brush = CreateSolidBrush(Color(color));
    if (brush == IntPtr.Zero) return;
    try { FillRect(dc, ref rect, brush); } finally { DeleteObject(brush); }
  }
  void FillRoundedBox(IntPtr dc, OmtcWindow.RECT rect, int radiusDip, uint fillColor, uint borderColor) {
    int diameter = Math.Max(2, Px(radiusDip * 2));
    IntPtr region = CreateRoundRectRgn(rect.Left, rect.Top, rect.Right, rect.Bottom, diameter, diameter);
    IntPtr fillBrush = CreateSolidBrush(Color(fillColor));
    IntPtr borderBrush = CreateSolidBrush(Color(borderColor));
    try {
      if (region != IntPtr.Zero && fillBrush != IntPtr.Zero) FillRgn(dc, region, fillBrush);
      if (region != IntPtr.Zero && borderBrush != IntPtr.Zero) {
        int stroke = Math.Max(1, Px(1));
        FrameRgn(dc, region, borderBrush, stroke, stroke);
      }
    } finally {
      if (borderBrush != IntPtr.Zero) DeleteObject(borderBrush);
      if (fillBrush != IntPtr.Zero) DeleteObject(fillBrush);
      if (region != IntPtr.Zero) DeleteObject(region);
    }
  }
  void Text(IntPtr dc, OmtcWindow.RECT rect, string value, int size, uint color, uint flags = 0x824) {
    var font = CreateFont(-Px(size), 0, 0, 0, 600, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI");
    if (font == IntPtr.Zero) return;
    var old = SelectObject(dc, font);
    try { SetTextColor(dc, Color(color)); DrawText(dc, value, value.Length, ref rect, flags); }
    finally { SelectObject(dc, old); DeleteObject(font); }
  }
  void Stroke(IntPtr dc, int x, int y, params int[] coordinates) {
    var points = new OmtcWindow.POINT[coordinates.Length / 2];
    for (int index = 0; index < points.Length; index++) points[index] = new OmtcWindow.POINT { X = x + Px(coordinates[index * 2]), Y = y + Px(coordinates[index * 2 + 1]) };
    Polyline(dc, points, points.Length);
  }
  void Draw(IntPtr hwnd) {
    PaintInfo paint;
    IntPtr dc = BeginPaint(hwnd, out paint);
    try {
      OmtcWindow.RECT area;
      OmtcWindow.GetClientRect(hwnd, out area);
      Fill(dc, Box(0, 0, area.Right, area.Bottom), 0x141414);
      Fill(dc, Box(0, 0, area.Right, Px(36)), 0x222222);
      Fill(dc, Box(0, Px(35), area.Right, Px(1)), 0x303030);
      if (boardMode) {
        Fill(dc, Box(0, 0, Px(6), area.Bottom), 0x222222);
        Fill(dc, Box(Px(2), (area.Bottom - Px(36)) / 2, Px(2), Px(36)), 0x404040);
      }
      SetBkMode(dc, 1);
      var brandPen = CreatePen(0, Math.Max(1, Px(1)), Color(0xf0f0f0u));
      if (brandPen != IntPtr.Zero) {
        var oldBrand = SelectObject(dc, brandPen);
        try {
          int bx = Px(12), by = Px(10);
          Stroke(dc, bx, by, 1,3, 15,3, 15,13, 1,13, 1,3);
          Stroke(dc, bx, by, 4,6, 6,8, 4,10);
          Stroke(dc, bx, by, 8,10, 11,10);
        } finally { SelectObject(dc, oldBrand); DeleteObject(brandPen); }
      }
      Text(dc, Box(Px(31), 0, Px(38), Px(36)), "omtc", 14, 0xf0f0f0);
      var badge = Box(Px(68), Px(9), Px(52), Px(18));
      FillRoundedBox(dc, badge, 6, 0x2d2d2du, 0x3d3d3du);
      Text(dc, badge, version, 11, 0xacacac, 0x825);
      for (int button = 0; button < ButtonCount; button++) {
        int left = area.Right - (ButtonCount - button) * Px(36), x = left + Px(10), y = Px(10);
        bool active = button == hover || button == pressed || (button == 0 && settingsOpen) || (button == 2 && topmost);
        if (active) {
          uint bg = pressed == button ? (button == 4 ? 0x404040u : 0x373737u) :
            ((button == 0 && settingsOpen) || (button == 2 && topmost) ? (hover == button ? 0x373737u : 0x2d2d2du) : 0x2d2d2du);
          if (button == 0) {
            uint border = settingsOpen ? 0x404040u : bg;
            FillRoundedBox(dc, Box(left + Px(4), Px(4), Px(28), Px(28)), 6, bg, border);
          } else {
            Fill(dc, Box(left, 0, Px(36), Px(35)), bg);
          }
        }
        var pen = CreatePen(0, Math.Max(1, Px(1)), Color(active ? 0xf0f0f0u : 0xacacacu));
        if (pen != IntPtr.Zero) {
          var old = SelectObject(dc, pen);
          try {
            if (button == 0) {
              Stroke(dc, x, y, 7,4, 7,2, 9,2, 9,4, 11,5, 13,4, 14,6, 12,7, 12,9, 14,10, 13,12, 11,11, 9,12, 9,14, 7,14, 7,12, 5,11, 3,12, 2,10, 4,9, 4,7, 2,6, 3,4, 5,5, 7,4);
              Stroke(dc, x, y, 11,8, 10,9, 9,10, 8,11, 7,10, 6,9, 5,8, 6,7, 7,6, 8,5, 9,6, 10,7, 11,8);
            }
            if (button == 1) { Stroke(dc, x, y, 13,6, 11,3, 7,2, 3,4, 2,8, 4,12, 8,14, 12,12, 14,9); Stroke(dc, x, y, 14,2, 14,7, 9,7); }
            if (button == 2) { Stroke(dc, x, y, 4,3, 12,3, 10,5, 10,8, 13,10, 3,10, 6,8, 6,5, 4,3); Stroke(dc, x, y, 8,10, 8,15); }
            if (button == 3) Stroke(dc, x, y, 2,11, 15,11);
            if (button == 4) { Stroke(dc, x, y, 3,3, 13,13); Stroke(dc, x, y, 13,3, 3,13); }
          } finally { SelectObject(dc, old); DeleteObject(pen); }
        }
      }
    } finally { EndPaint(hwnd, ref paint); }
  }
}

public sealed class OmtcInput {
  readonly System.Collections.Concurrent.BlockingCollection<string> lines = new System.Collections.Concurrent.BlockingCollection<string>();
  bool leftDown, rightDown;
  public OmtcInput() {
    var thread = new System.Threading.Thread(() => {
      try { string line; while ((line = Console.ReadLine()) != null) lines.Add(line); }
      finally { lines.CompleteAdding(); }
    });
    thread.IsBackground = true;
    thread.Start();
  }
  public bool Ended { get { return lines.IsCompleted; } }
  public void ToggleBoard() {
    try { lines.Add("hotkey"); } catch (InvalidOperationException) { }
  }
  public string ReadBoard(OmtcHostWindow host, int width, int height, bool vertical, bool pinned, bool restore, DateTime jumpGraceUntil) {
    string line;
    while (!Ended) {
      if (host == null) return lines.TryTake(out line, -1) ? line : null;
      if (host.HasEvents) return null;
      bool visible = OmtcWindow.IsWindowVisible(host.Handle);
      bool left = OmtcWindow.GetAsyncKeyState(0x01) < 0, right = OmtcWindow.GetAsyncKeyState(0x02) < 0;
      bool outsidePress = (left && !leftDown || right && !rightDown) && OmtcWindow.IsOutsideWindow(host.Handle);
      leftDown = left; rightDown = right;
      if (visible && !pinned) {
        IntPtr orca = OmtcWindow.FindOrcaMainWindow();
        if (outsidePress || orca != IntPtr.Zero && OmtcWindow.IsIconic(orca) ||
            OmtcWindow.GetForegroundWindow() != host.Handle && !OmtcWindow.IsOrcaForeground() && DateTime.UtcNow >= jumpGraceUntil) return "auto-tuck";
      }
      if ((visible || restore) && !host.IsSizing) {
        var target = OmtcWindow.BoardBounds(width, height, vertical);
        OmtcWindow.RECT actual;
        if (target.Right > target.Left) {
          if (!visible || !OmtcWindow.GetWindowRect(host.Handle, out actual) || !actual.Equals(target)) return null;
        } else if (visible) return null;
      }
      if (lines.TryTake(out line, visible ? 16 : 200)) return line;
    }
    return null;
  }
  public string Read() { string line; return lines.TryTake(out line, 35) ? line : null; }
}
'@

try {
  if (-not [IO.File]::Exists($AssemblyCachePath)) {
    $staging = Join-Path ([IO.Path]::GetDirectoryName($AssemblyCachePath)) ("omtc-floating-$([guid]::NewGuid()).dll")
    try {
      Add-Type -TypeDefinition $source -OutputAssembly $staging
      try { [IO.File]::Move($staging, $AssemblyCachePath) }
      catch { if (-not [IO.File]::Exists($AssemblyCachePath)) { throw } }
    } finally {
      Remove-Item -LiteralPath $staging -Force -ErrorAction SilentlyContinue
    }
  }
  Add-Type -Path $AssemblyCachePath
} catch {
  [Console]::Error.WriteLine("omtc controller assembly cache: $($_.Exception.Message)")
  Add-Type -TypeDefinition $source
}

if (-not [OmtcWindow]::SetProcessDpiAwarenessContext([IntPtr](-4))) {
  [OmtcWindow]::SetThreadDpiAwarenessContext([IntPtr](-4)) | Out-Null
}

$script:hostWindow = $null
$script:hotkey = $null
$script:edgeJob = [IntPtr]::Zero
$script:prefs = $null
$script:settingsOpen = $false
$script:edgePath = ''
$script:title = ''
$script:version = ''
$script:boardMode = $false
$script:boardWidth = 0
$script:boardHeight = 0
$script:boardDockMode = 'horizontal'
$script:jumpGraceUntil = [DateTime]::MinValue
$script:holdingAfterJump = $false
$script:restoreBoard = $false
$script:boardUrl = $null
$script:anchorWindow = [OmtcWindow]::OrcaWindow()

function Find-EdgeWindow {
  foreach ($candidate in [OmtcWindow]::FindCandidates($script:title)) {
    $ownerId = [OmtcWindow]::Owner($candidate)
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerId AND Name='msedge.exe'" -OperationTimeoutSec 2
    if ($proc -and [OmtcWindow]::UsesProfile($proc.CommandLine, $ProfileDir)) { return $candidate }
  }
  return [IntPtr]::Zero
}

function Stop-ProfileEdge {
  $edgeProcesses = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -OperationTimeoutSec 2 | Where-Object {
    [OmtcWindow]::UsesProfile($_.CommandLine, $ProfileDir)
  })
  foreach ($process in $edgeProcesses) {
    Stop-Process -Id ([int]$process.ProcessId) -Force -ErrorAction SilentlyContinue
  }
  $watch = [Diagnostics.Stopwatch]::StartNew()
  do {
    $remaining = @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -OperationTimeoutSec 2 | Where-Object {
      [OmtcWindow]::UsesProfile($_.CommandLine, $ProfileDir)
    })
    if (-not $remaining.Count) { return }
    Start-Sleep -Milliseconds 50
  } while ($watch.ElapsedMilliseconds -lt 3000)
  throw 'edge_profile_busy'
}

function Get-Snapshot {
  $window = if ($script:hostWindow) { $script:hostWindow.Handle } else { [IntPtr]::Zero }
  $snapshot = @{
    connected = $true
    hwnd = $(if ($window -ne [IntPtr]::Zero) { $window.ToInt64().ToString() } else { $null })
    visible = ($window -ne [IntPtr]::Zero -and [OmtcWindow]::IsWindowVisible($window))
    iconic = $false
    settingsOpen = [bool]$script:settingsOpen
    topmost = $script:prefs.topmost
    compactBounds = $script:prefs.compactBounds
    heightVersion = $script:prefs.heightVersion
  }
  if ($script:prefs.positionedByUser) { $snapshot.positionedByUser = $true }
  if ($script:prefs.resizedByUser) { $snapshot.resizedByUser = $true }
  if ($script:boardMode) {
    $snapshot.boardWidth = $script:boardWidth
    $snapshot.boardHeight = $script:boardHeight
    $snapshot.boardDockMode = $script:boardDockMode
  }
  return $snapshot
}

function Save-Bounds {
  if (-not $script:hostWindow) { return }
  $window = $script:hostWindow.Handle
  $rect = New-Object OmtcWindow+RECT
  if ([OmtcWindow]::GetWindowRect($window, [ref]$rect)) {
    $dpi = [Math]::Max([uint32]96, [OmtcWindow]::GetDpiForWindow($window))
    if ($script:boardMode) {
      $script:prefs.compactBounds = @{ x = $rect.Left; y = $rect.Top; w = [Math]::Max(0, $rect.Right - $rect.Left); h = [Math]::Max(0, $rect.Bottom - $rect.Top) }
    } else {
      $script:prefs.compactBounds = @{ x = $rect.Left; y = $rect.Top; w = 480; h = [OmtcWindow]::ToDip(($rect.Bottom - $rect.Top), $dpi) }
    }
  }
}

function Get-Bounds {
  if ($script:boardMode) {
    return [OmtcWindow]::BoardBounds($script:boardWidth, $script:boardHeight, $script:boardDockMode -eq 'vertical')
  }
  $saved = $script:prefs.compactBounds
  $positioned = [bool]($saved -and $script:prefs.positionedByUser)
  $resized = [bool]$script:prefs.resizedByUser
  $height = if ($saved -and ($resized -or $positioned)) { [int]$saved.h } else { 820 }
  $script:anchorWindow = [OmtcWindow]::OrcaWindow()
  $rect = [OmtcWindow]::Placement($script:anchorWindow, $positioned, $(if ($positioned) { $saved.x } else { 0 }), $(if ($positioned) { $saved.y } else { 0 }), $height, $resized)
  if (-not $positioned) {
    try {
      Add-Type -AssemblyName UIAutomationClient
      Add-Type -AssemblyName UIAutomationTypes
      $root = [System.Windows.Automation.AutomationElement]::FromHandle($script:anchorWindow)
      $condition = [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
      $buttons = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $condition)
      $hostRect = New-Object OmtcWindow+RECT
      [OmtcWindow]::GetWindowRect($script:anchorWindow, [ref]$hostRect) | Out-Null
      foreach ($button in $buttons) {
        $current = $button.Current
        $anchor = $current.BoundingRectangle
        if ($current.Name -match 'omtc' -and -not $current.IsOffscreen -and $anchor.Width -gt 0 -and
            $anchor.Top -ge $hostRect.Bottom - 100 -and $anchor.Bottom -le $hostRect.Bottom) {
          $rect = [OmtcWindow]::PlaceAtAnchor($script:anchorWindow, [int][Math]::Round($anchor.Right), [int][Math]::Round($anchor.Top), $height, $resized)
          break
        }
      }
    } catch {}
  }
  return $rect
}

function Destroy-Floating {
  $script:restoreBoard = $false
  if ($script:hostWindow) { Save-Bounds; $script:hostWindow.RequestEdgeClose() }
  if ($script:edgeJob -ne [IntPtr]::Zero) { [OmtcWindow]::CloseHandle($script:edgeJob) | Out-Null }
  $script:edgeJob = [IntPtr]::Zero
  if ($script:hostWindow) { $script:hostWindow.Dispose(); $script:hostWindow = $null }
  $script:settingsOpen = $false
}

function Launch-Window([string]$url) {
  Destroy-Floating
  if ([string]::IsNullOrEmpty($url)) { $url = $script:boardUrl }
  if ($script:boardMode) { $script:boardUrl = $url }
  $bounds = Get-Bounds
  if ($script:boardMode -and ($bounds.Right -le $bounds.Left -or $bounds.Bottom -le $bounds.Top)) { throw 'orca_window_unavailable' }
  $width = $bounds.Right - $bounds.Left
  $height = $bounds.Bottom - $bounds.Top
  $arguments = @(
    ('"--user-data-dir=' + $ProfileDir + '"'), ('"--app=' + $url + '"'),
    "--window-size=$width,$height", "--window-position=$($bounds.Left),$($bounds.Top)",
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-breakpad',
    '--disable-background-mode', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=msEdgeStartupBoost,CalculateNativeWinOcclusion'
  )
  try {
    $script:hostWindow = [OmtcHostWindow]::new($bounds, $script:version, $script:boardMode)
    if ($script:boardMode) { $script:hostWindow.SetBoardLayout($script:boardWidth, $script:boardHeight, $script:boardDockMode -eq 'vertical') }
    if ($script:boardMode) { $script:hostWindow.SlideOpen($bounds) }
    $script:edgeJob = [OmtcWindow]::CreateEdgeJob()
    [OmtcWindow]::StartEdge($script:edgeJob, $script:edgePath, ($arguments -join ' '))
    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
      $edge = Find-EdgeWindow
      if ($edge -ne [IntPtr]::Zero) { break }
      Start-Sleep -Milliseconds 60
    } while ($watch.ElapsedMilliseconds -lt 15000)
    if ($edge -eq [IntPtr]::Zero) { throw 'window_launch_timeout' }
    $script:hostWindow.Attach($edge)
    $script:hostWindow.SetTopmost($script:prefs.topmost)
    $script:hostWindow.SetSettingsOpen($script:settingsOpen)
    if (-not $script:boardMode -or [OmtcWindow]::IsWindowVisible($script:hostWindow.Handle)) { $script:hostWindow.Show() }
    Save-Bounds
  } catch {
    Destroy-Floating
    throw
  }
}

function Show-Floating([string]$url) {
  if (-not [string]::IsNullOrEmpty($url) -and $script:boardMode) { $script:boardUrl = $url }
  if ([string]::IsNullOrEmpty($url) -and $script:boardMode) { $url = $script:boardUrl }
  if (-not $script:hostWindow -or -not $script:hostWindow.HasEdge) { Launch-Window $url; return }
  $bounds = Get-Bounds
  if ($script:boardMode -and ($bounds.Right -le $bounds.Left -or $bounds.Bottom -le $bounds.Top)) { return }
  $script:restoreBoard = $false
  $script:hostWindow.SetTopmost($script:prefs.topmost)
  $script:hostWindow.SetSettingsOpen($script:settingsOpen)
  if ($script:boardMode -and -not [OmtcWindow]::IsWindowVisible($script:hostWindow.Handle)) { $script:hostWindow.SlideOpen($bounds) }
  else { $script:hostWindow.Place($bounds); $script:hostWindow.Show() }
  Save-Bounds
}

function Sync-BoardPlacement {
  if (-not $script:hostWindow -or $script:hostWindow.IsSizing) { return }
  $visible = [OmtcWindow]::IsWindowVisible($script:hostWindow.Handle)
  if (-not $visible -and -not $script:restoreBoard) { return }
  $next = Get-Bounds
  $script:hostWindow.BindOwner()
  if ($next.Right -le $next.Left -or $next.Bottom -le $next.Top) {
    if (-not $visible) { return }
    $script:restoreBoard = [bool]$script:prefs.topmost
    $script:hostWindow.Hide()
  } else {
    $script:hostWindow.Place($next)
    if ($script:restoreBoard) { [OmtcWindow]::ShowWindow($script:hostWindow.Handle, 4) | Out-Null }
    $script:restoreBoard = $false
    Save-Bounds
  }
  [Console]::WriteLine((@{ event = 'state'; state = (Get-Snapshot) } | ConvertTo-Json -Depth 6 -Compress))
}

function Animate-BoardTuck {
  if (-not $script:hostWindow) { return }
  $bounds = Get-Bounds
  $width = $bounds.Right - $bounds.Left
  if ([OmtcWindow]::IsWindowVisible($script:hostWindow.Handle) -and $width -gt 0 -and $bounds.Bottom -gt $bounds.Top) {
    $started = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    while ($true) {
      $progress = [Math]::Min(1.0, ([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - $started) / 180.0)
      $easeOutCubic = 1.0 - [Math]::Pow(1.0 - $progress, 3.0)
      if ($script:boardDockMode -eq 'vertical') {
        $height = $bounds.Bottom - $bounds.Top
        $currentHeight = [Math]::Max(1, [int][Math]::Round($height * (1.0 - $easeOutCubic)))
        $script:hostWindow.Place((New-Object OmtcWindow+RECT -Property @{ Left = $bounds.Left; Top = $bounds.Bottom - $currentHeight; Right = $bounds.Right; Bottom = $bounds.Bottom }))
      } else {
        $currentWidth = [Math]::Max(1, [int][Math]::Round($width * (1.0 - $easeOutCubic)))
        $script:hostWindow.Place((New-Object OmtcWindow+RECT -Property @{ Left = $bounds.Right - $currentWidth; Top = $bounds.Top; Right = $bounds.Right; Bottom = $bounds.Bottom }))
      }
      if ($progress -ge 1.0) { break }
      Start-Sleep -Milliseconds 12
    }
  }
  $script:hostWindow.Hide()
  if ($width -gt 0 -and $bounds.Bottom -gt $bounds.Top) { $script:hostWindow.Place($bounds) }
  $script:restoreBoard = $false
  $script:holdingAfterJump = $false
}

function Read-NativeEvents {
  while ($script:hostWindow -and ($message = $script:hostWindow.TakeEvent())) {
    switch ($message) {
      'fit' { [Console]::WriteLine('{"event":"command","cmd":"fit"}') }
      'refresh' { [Console]::WriteLine('{"event":"command","cmd":"refresh"}') }
      'settings-open' { $script:settingsOpen = $true }
      'settings-close' { $script:settingsOpen = $false }
      'topmost-on' { $script:prefs.topmost = $true }
      'topmost-off' { $script:prefs.topmost = $false }
      'tuck' {
        $script:restoreBoard = $false
      }
      'auto-tuck' {
        if (-not $script:prefs.topmost) { Animate-BoardTuck }
      }
      'manual-tuck' { Animate-BoardTuck }
      'resized' {
        $script:boardWidth = $script:hostWindow.BoardWidth
        $script:boardHeight = $script:hostWindow.BoardHeight
        [Console]::WriteLine((@{ event = 'resized'; width = $script:boardWidth; height = $script:boardHeight; dockMode = $script:boardDockMode } | ConvertTo-Json -Compress))
      }
      'move' { $script:prefs | Add-Member -NotePropertyName positionedByUser -NotePropertyValue $true -Force }
      'resize' {
        $script:prefs | Add-Member -NotePropertyName positionedByUser -NotePropertyValue $true -Force
        $script:prefs | Add-Member -NotePropertyName resizedByUser -NotePropertyValue $true -Force
      }
      'close' {
        [Console]::WriteLine('{"event":"command","cmd":"close"}')
        Destroy-Floating
        return $true
      }
    }
    if ($message -eq 'refresh' -or $message -eq 'fit') { continue }
    if ($message -eq 'settings-open' -or $message -eq 'settings-close') {
      if ($script:hostWindow -and -not [OmtcWindow]::IsWindowVisible($script:hostWindow.Handle)) {
        $script:hostWindow.Show()
      }
      Save-Bounds
      $event = @{ event = 'command'; cmd = 'settings-toggle'; open = $script:settingsOpen; state = (Get-Snapshot) }
      [Console]::WriteLine(($event | ConvertTo-Json -Depth 6 -Compress))
      continue
    }
    Save-Bounds
    if ($message -like 'topmost-*') {
      $event = @{ event = 'command'; cmd = 'topmost'; topmost = $script:prefs.topmost; state = (Get-Snapshot) }
    } elseif ($message -eq 'minimize' -or $message -eq 'tuck') {
      $event = @{ event = 'state'; state = (Get-Snapshot) }
    } else {
      $event = @{ event = 'placement'; state = (Get-Snapshot) }
    }
    [Console]::WriteLine(($event | ConvertTo-Json -Depth 6 -Compress))
  }
  return $false
}

$pidFile = "$ProfileDir.pid.json"
$profileLock = $null
try {
  # The lock is held by the controller process so it releases on forced exit.
  # A PID left after acquiring the lock belongs to an earlier controller.
  $profileLock = [IO.File]::Open("$ProfileDir.lock", [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  Stop-ProfileEdge
  if ([IO.File]::Exists($pidFile)) { [IO.File]::Delete($pidFile) }
  [IO.File]::WriteAllText($pidFile, (@{ psPid = $PID; profileDir = $ProfileDir } | ConvertTo-Json -Compress))
  [Console]::WriteLine('{"event":"ready"}')
  $commandInput = [OmtcInput]::new()
  while (-not $commandInput.Ended) {
    if (Read-NativeEvents) { return }
    if ($script:boardMode) {
      if ($script:holdingAfterJump -and [DateTime]::UtcNow -ge $script:jumpGraceUntil) { $script:holdingAfterJump = $false }
      $line = $commandInput.ReadBoard($script:hostWindow, $script:boardWidth, $script:boardHeight, $script:boardDockMode -eq 'vertical', [bool]$script:prefs.topmost, $script:restoreBoard, $script:jumpGraceUntil)
      if ($null -eq $line) {
        if (-not $commandInput.Ended -and $script:hostWindow -and -not $script:hostWindow.HasEvents) { Sync-BoardPlacement }
        continue
      }
      if ($line -eq 'hotkey') {
        try {
          if ($script:hostWindow -and [OmtcWindow]::IsWindowVisible($script:hostWindow.Handle)) { Animate-BoardTuck }
          else { Show-Floating $script:boardUrl }
          [Console]::WriteLine((@{ event = 'state'; state = (Get-Snapshot) } | ConvertTo-Json -Depth 6 -Compress))
        } catch { [Console]::Error.WriteLine($_.Exception.Message) }
        continue
      }
      if ($line -eq 'auto-tuck') { Animate-BoardTuck; [Console]::WriteLine((@{ event = 'state'; state = (Get-Snapshot) } | ConvertTo-Json -Depth 6 -Compress)); continue }
      if ($line -eq 'manual-tuck') { Animate-BoardTuck; [Console]::WriteLine((@{ event = 'state'; state = (Get-Snapshot) } | ConvertTo-Json -Depth 6 -Compress)); continue }
    } else { $line = $commandInput.Read() }
    if ($null -eq $line) { continue }
    $request = $null
    try {
      $request = $line | ConvertFrom-Json
      $parameters = $request.params
      $window = if ($script:hostWindow) { $script:hostWindow.Handle } else { [IntPtr]::Zero }
      switch ($request.cmd) {
        'init' {
          $script:edgePath = $parameters.edgePath
          $script:title = $parameters.title
          $script:version = $parameters.version
          $script:prefs = $parameters.prefs
          $script:settingsOpen = [bool]$parameters.settingsOpen
          $script:boardMode = [bool]$parameters.boardMode
        }
        'set-hotkey' {
          $script:boardUrl = $parameters.url
          $script:prefs.topmost = [bool]$parameters.pinned
          $script:boardWidth = if ([int]$parameters.width -gt 0) { [Math]::Max(340, [int]$parameters.width) } else { 0 }
          $script:boardHeight = if ([int]$parameters.height -gt 0) { [Math]::Max(240, [int]$parameters.height) } else { 0 }
          $script:boardDockMode = if ($parameters.dockMode -eq 'vertical') { 'vertical' } else { 'horizontal' }
          if ($script:hostWindow) { $script:hostWindow.SetBoardLayout($script:boardWidth, $script:boardHeight, $script:boardDockMode -eq 'vertical') }
          if ($script:hotkey) { $script:hotkey.Dispose(); $script:hotkey = $null }
          if ($parameters.shortcut) {
            $script:hotkey = [OmtcHotKey]::new($parameters.shortcut, $parameters.key, $commandInput)
          }
        }
        'toggle' {
          if ($window -ne [IntPtr]::Zero -and $script:hostWindow.HasEdge -and [OmtcWindow]::IsWindowVisible($window) -and
              (([OmtcWindow]::GetWindowLong($window, -20) -band 8) -ne 0 -or [OmtcWindow]::GetForegroundWindow() -eq $window)) {
            $script:hostWindow.Hide()
          } else { Show-Floating $parameters.url }
        }
        'show' { Show-Floating $parameters.url }
        'hide' {
          if ($script:hostWindow) { if ($script:boardMode) { Animate-BoardTuck } else { $script:hostWindow.Hide() } }
          $script:restoreBoard = $false
        }
        'prepare-jump' {
          $script:jumpGraceUntil = [DateTime]::UtcNow.AddMilliseconds(1500)
          $script:holdingAfterJump = $true
        }
        'after-jump' {
          $script:anchorWindow = [OmtcWindow]::FindOrcaMainWindow()
          $script:jumpGraceUntil = [DateTime]::UtcNow.AddMilliseconds(1500)
          $script:holdingAfterJump = $true
          if ($script:hostWindow) { $script:hostWindow.KeepVisible() }
        }
        'set-dock-mode' {
          $script:boardDockMode = if ($parameters.mode -eq 'vertical') { 'vertical' } else { 'horizontal' }
          $script:boardWidth = if ([int]$parameters.width -gt 0) { [Math]::Max(340, [int]$parameters.width) } else { 0 }
          $script:boardHeight = if ([int]$parameters.height -gt 0) { [Math]::Max(240, [int]$parameters.height) } else { 0 }
          if ($script:hostWindow) { $script:hostWindow.SetBoardLayout($script:boardWidth, $script:boardHeight, $script:boardDockMode -eq 'vertical') }
          Save-Bounds
        }
        'state' { if ($script:hostWindow -and -not $script:hostWindow.HasEdge) { Destroy-Floating } }
        'setTopmost' {
          if ($script:hostWindow) { $script:hostWindow.SetTopmost($parameters.value) }
          $script:prefs.topmost = $parameters.value
        }
        'move' {
          if ($script:hostWindow) {
            Save-Bounds
            $target = [OmtcWindow]::Placement($window, $true, $parameters.x, $parameters.y, $script:prefs.compactBounds.h, [bool]$script:prefs.resizedByUser)
            $script:hostWindow.Place($target)
            $script:prefs | Add-Member -NotePropertyName positionedByUser -NotePropertyValue $true -Force
            Save-Bounds
          }
        }
        'restore' {
          $script:prefs = $parameters.prefs
          if ($script:hostWindow) {
            $script:hostWindow.SetTopmost($script:prefs.topmost)
            $script:hostWindow.Place((Get-Bounds))
            Save-Bounds
          }
        }
        'resetLayout' {
          $script:prefs = $parameters.prefs
          if ($script:hostWindow) {
            $script:hostWindow.SetTopmost($script:prefs.topmost)
            $script:hostWindow.Place((Get-Bounds))
            Save-Bounds
          }
        }
        'setSettingsOpen' {
          $script:settingsOpen = [bool]$parameters.open
          if ($script:hostWindow) { $script:hostWindow.SetSettingsOpen($script:settingsOpen) }
        }
        'destroy' { Destroy-Floating }
        'quit' { return }
        default { throw 'unknown_controller_command' }
      }
      [Console]::WriteLine((@{ id = $request.id; state = (Get-Snapshot) } | ConvertTo-Json -Depth 6 -Compress))
    } catch {
      $code = $_.Exception.Message
      if ($code -notmatch '^[a-z_]+$') { $code = 'window_operation_failed' }
      [Console]::WriteLine((@{ id = $request.id; error = $code } | ConvertTo-Json -Compress))
    }
  }
} finally {
  if ($script:hotkey) { $script:hotkey.Dispose() }
  Destroy-Floating
  if ($profileLock) {
    try { [IO.File]::Delete($pidFile) } finally { $profileLock.Dispose() }
  }
}
`

const PROFILE_DIR = join(tmpdir(), 'omtc-floating-edge-profile')
const CONTROLLER_HASH = createHash('sha256').update(CONTROLLER_SCRIPT).digest('hex')
const CONTROLLER_READY_TIMEOUT_MS = 25_000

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

export async function edgeBinary(env = process.env): Promise<string> {
  // Orca forwards SystemDrive but filters both ProgramFiles variables from its worker environment.
  const systemRoot = env.SYSTEMDRIVE ? `${env.SYSTEMDRIVE}${sep}` : undefined
  const roots = [env['PROGRAMFILES(X86)'], env.PROGRAMFILES, env.LOCALAPPDATA]
  if (systemRoot) roots.push(join(systemRoot, 'Program Files (x86)'), join(systemRoot, 'Program Files'))
  for (const root of new Set(roots)) {
    if (!root || !isAbsolute(root)) continue
    const candidate = join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    if (await access(candidate).then(() => true, () => false)) return candidate
  }
  throw rpcError('edge_not_found')
}

function boardVirtualKey(shortcut: string): number {
  const key = shortcut.split('+').at(-1) || ''
  if (/^[A-Z0-9]$/.test(key)) return key.charCodeAt(0)
  if (/^F\d+$/.test(key)) return 111 + Number(key.slice(1))
  const punctuation: Record<string, number> = { ';': 186, '=': 187, ',': 188, '-': 189, '.': 190, '/': 191,
    '\x60': 192, '[': 219, '\\': 220, ']': 221, "'": 222 }
  return punctuation[key] ?? 0
}

type ControllerReply = {
  width?: number
  height?: number
  dockMode?: 'horizontal' | 'vertical'
  id: number
  state?: FloatingWindowSnapshot
  error?: string
  event?: string
  cmd?: string
  topmost?: boolean
  open?: boolean
}

function connectController(controllerPath: string, profileDir: string, assemblyCachePath: string, onEvent: (reply: ControllerReply) => void, log?: (message: string) => void) {
  const child: ChildProcessWithoutNullStreams = spawn('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', controllerPath, '-ProfileDir', profileDir,
    '-AssemblyCachePath', assemblyCachePath
  ], { windowsHide: true })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  const diagnostics = createInterface({ input: child.stderr, crlfDelay: Infinity })
  let sequence = 0
  let readySignal: ((ready: boolean) => void) | undefined
  const ready = new Promise<boolean>(resolve => { readySignal = resolve })
  const pending = new Map<number, (reply: ControllerReply | undefined) => void>()
  function kill() { child.kill('SIGKILL') }
  process.once('exit', kill)
  child.on('error', error => log?.(`omtc PowerShell launch: ${error.message}`))
  diagnostics.on('line', line => { if (line.trim()) log?.(`omtc PowerShell: ${line.slice(0, 2048)}`) })
  child.stdin.on('error', error => log?.(`omtc PowerShell stdin: ${error.message}`))

  const exited = new Promise<void>(resolve => {
    child.once('close', resolve)
  }).finally(() => {
    process.removeListener('exit', kill)
    lines.close()
    diagnostics.close()
    readySignal?.(false)
    for (const resolve of pending.values()) resolve(undefined)
  })

  lines.on('line', line => {
    if (line.length > 8192) return child.kill('SIGKILL')
    try {
      const reply: ControllerReply = JSON.parse(line)
      if (reply.event === 'ready') readySignal?.(true)
      else if (reply.event) onEvent(reply)
      else pending.get(reply.id)?.(reply)
    } catch {}
  })

  function unavailable(): never {
    kill()
    throw rpcError('window_controller_unavailable')
  }
  function write(packet: object): void {
    if (!child.stdin.writable) unavailable()
    child.stdin.write(`${JSON.stringify(packet)}\n`)
  }

  return {
    exited,
    async ready(): Promise<void> {
      if (!await within(ready, CONTROLLER_READY_TIMEOUT_MS, unavailable)) unavailable()
    },
    async request(cmd: string, params?: object): Promise<FloatingWindowSnapshot> {
      const id = ++sequence
      const reply = new Promise<ControllerReply | undefined>(resolve => pending.set(id, resolve))
      try {
        write({ id, cmd, params })
        const result = await within(reply, cmd === 'toggle' || cmd === 'show' ? 18_000 : 5000, unavailable)
        if (!result) unavailable()
        if (!result.state) throw rpcError(result.error ?? 'window_operation_failed')
        return result.state
      } finally {
        pending.delete(id)
      }
    },
    async dispose(): Promise<void> {
      try {
        if (child.stdin.writable) {
          write({ cmd: 'destroy' })
          write({ cmd: 'quit' })
          child.stdin.end()
        }
        await within(exited, 1000, kill)
      } finally {
        kill()
        await exited
      }
    },
    kill
  }
}

export function createFloatingWindowController(options: {
  getLaunchUrl(): string
  title: string
  profileDir?: string
  boardMode?: boolean
  onBoardResize?(width: number, height: number, dockMode: 'horizontal' | 'vertical'): void
  log?(message: string): void
}): FloatingWindowController {
  const profileDir = options.profileDir ?? PROFILE_DIR
  const controllerBase = join(dirname(profileDir), `omtc-floating-${CONTROLLER_HASH}`)
  const controllerPath = `${controllerBase}.ps1`
  let state = initialFloatingState()
  let connection: ReturnType<typeof connectController> | undefined
  let disposed: Promise<void> | undefined
  let queue = Promise.resolve()
  let watchTimer: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<(event: FloatingControllerEvent) => void>()

  function emit(event: FloatingControllerEvent) {
    for (const listener of listeners) {
      try { listener(event) } catch {}
    }
  }

  function update(next: FloatingWindowSnapshot): FloatingWindowSnapshot {
    const nextDockMode = next.boardDockMode ?? state.boardDockMode
    const ordered: FloatingWindowSnapshot = {
      ...floatingPrefs(next),
      ...(options.boardMode ? { compactBounds: next.compactBounds } : {}),
      connected: next.connected,
      hwnd: next.hwnd,
      visible: next.visible,
      iconic: next.iconic,
      settingsOpen: next.settingsOpen === true,
      ...(options.boardMode ? {
        boardWidth: next.boardWidth ?? state.boardWidth,
        boardHeight: nextDockMode === 'vertical' ? next.boardHeight ?? state.boardHeight : state.boardHeight,
        boardDockMode: nextDockMode
      } : {})
    }
    const changed = JSON.stringify(state) !== JSON.stringify(ordered)
    state = ordered
    if (changed) emit({ type: 'state', snapshot: state })
    return state
  }

  async function ensureConnected() {
    if (connection) return connection
    if (process.platform !== 'win32') throw rpcError('unsupported_platform')
    const edgePath = await edgeBinary()
    await writeFile(controllerPath, CONTROLLER_SCRIPT, { flag: 'wx' }).catch(async error => {
      if (error.code !== 'EEXIST' || await readFile(controllerPath, 'utf8') !== CONTROLLER_SCRIPT) throw error
    })
    if (disposed) throw rpcError('cancelled')
    const current = connectController(controllerPath, profileDir, controllerBase + '.dll', reply => {
      if (connection !== current || disposed) return
      if (reply.event === 'resized' && typeof reply.width === 'number' && Number.isInteger(reply.width) && reply.width >= 340 &&
          typeof reply.height === 'number' && Number.isInteger(reply.height) && reply.height >= 240) {
        options.onBoardResize?.(reply.width, reply.height, reply.dockMode === 'vertical' ? 'vertical' : 'horizontal')
      }
      if (reply.event === 'command' && (reply.cmd === 'refresh' || reply.cmd === 'fit')) emit({ type: 'command', cmd: reply.cmd })
      if (!reply.state) return
      const snapshot = update(reply.state)
      if (reply.event === 'placement') emit({ type: 'placement', snapshot })
      if (reply.event === 'command' && reply.cmd === 'topmost' && typeof reply.topmost === 'boolean') {
        emit({ type: 'command', cmd: 'topmost', topmost: reply.topmost, snapshot })
      }
      if (reply.event === 'command' && reply.cmd === 'settings-toggle' && typeof reply.open === 'boolean') {
        emit({ type: 'command', cmd: 'settings-toggle', open: reply.open, snapshot })
      }
    }, options.log)
    connection = current
    void current.exited.then(() => {
      if (connection !== current) return
      connection = undefined
      update({ ...state, ...EMPTY_WINDOW })
    })
    try {
      await current.ready()
      if (disposed) throw rpcError('cancelled')
      const manifest = JSON.parse(await readFile(join(dirname(resolvePanelAssetDir()), 'orca-plugin.json'), 'utf8'))
      const version = typeof manifest.version === 'string' ? 'v' + manifest.version : ''
      update(await current.request('init', {
        edgePath,
        title: options.title,
        version,
        boardMode: options.boardMode === true,
        prefs: floatingPrefs(state),
        settingsOpen: state.settingsOpen === true
      }))
      return current
    } catch (error) {
      if (!disposed) current.kill()
      throw error
    }
  }

  function run(task: () => FloatingWindowSnapshot | Promise<FloatingWindowSnapshot>): Promise<FloatingWindowSnapshot> {
    const result = queue.then(() => {
      if (disposed) throw rpcError('cancelled')
      return task()
    })
    queue = result.then(() => {}, () => {})
    return result
  }

  function action(cmd: string, params?: object) {
    return run(async () => {
      const next = update(await (await ensureConnected()).request(cmd, params))
      watchWindow()
      return next
    })
  }

  function watchWindow(): void {
    if (!state.hwnd || watchTimer || disposed || (options.boardMode && !state.visible)) return
    watchTimer = setTimeout(() => {
      void run(async () => connection && state.hwnd ? update(await connection.request('state')) : state)
        .catch(() => {}).finally(() => {
          watchTimer = undefined
          watchWindow()
        })
    }, state.visible ? 750 : 3000)
    watchTimer.unref()
  }

  return {
    setBoardHotkey: (shortcut, pinned, dockMode, width, height) => action('set-hotkey', { url: options.getLaunchUrl(), shortcut, key: boardVirtualKey(shortcut), pinned, dockMode, width, height }),
    setBoardDockMode: (mode, width, height) => action('set-dock-mode', { mode, width, height }),
    toggle: () => action('toggle', { url: options.getLaunchUrl() }),
    show: () => action('show', { url: options.getLaunchUrl() }),
    hide: () => action('hide'),
    close: () => run(async () => {
      clearTimeout(watchTimer)
      watchTimer = undefined
      const current = connection
      if (current) {
        update(await current.request('destroy'))
        await current.dispose()
        if (connection === current) connection = undefined
      }
      return update({ ...state, ...EMPTY_WINDOW })
    }),
    setTopmost: value => action('setTopmost', { value }),
    afterJump: pinned => action('after-jump', { pinned }),
    prepareJump: () => action('prepare-jump'),
    move: (x, y) => action('move', { x, y }),
    getState: () => run(async () => connection ? update(await connection.request('state')) : state),
    restore: prefs => run(async () => connection
      ? update(await connection.request('restore', { prefs }))
      : update({
        ...floatingPrefs(prefs),
        connected: state.connected,
        hwnd: state.hwnd,
        visible: state.visible,
        iconic: state.iconic,
        settingsOpen: state.settingsOpen
      })),
    resetLayout: (mode = 'all') => run(async () => {
      const nextPrefs = resetFloatingPrefs(floatingPrefs(state), mode)
      return connection
        ? update(await connection.request('resetLayout', { prefs: nextPrefs }))
        : update({
          ...nextPrefs,
          connected: state.connected,
          hwnd: state.hwnd,
          visible: state.visible,
          iconic: state.iconic,
          settingsOpen: state.settingsOpen
        })
    }),
    setSettingsOpen: open => run(async () => connection
      ? update(await connection.request('setSettingsOpen', { open }))
      : update({ ...state, settingsOpen: open })),
    onEvent(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    dispose() {
      return disposed ??= Promise.resolve().then(async () => {
        clearTimeout(watchTimer)
        listeners.clear()
        await connection?.dispose()
      })
    }
  }
}

export type BoardWindowController = {
  setHotkey?(shortcut: string, pinned: boolean, dockMode: 'horizontal' | 'vertical', width: number, height: number): Promise<BoardWindowState>
  setDockMode?(mode: 'horizontal' | 'vertical'): Promise<BoardWindowState>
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

const BOARD_PROFILE_DIR = join(tmpdir(), 'omtc-board-edge-profile')

export function createBoardWindowController(options: {
  onCommand?(event: 'fit' | 'refresh'): void
  getLaunchUrl(): string
  title: string
  profileDir?: string
  log?(message: string): void
}): BoardWindowController {
  const floating = createFloatingWindowController({
    getLaunchUrl: options.getLaunchUrl,
    title: options.title,
    profileDir: options.profileDir ?? BOARD_PROFILE_DIR,
    boardMode: true,
    onBoardResize: (width, height, dockMode) => { apply({ width, dockMode, ...(dockMode === 'vertical' ? { height } : {}) }) },
    log: options.log
  })
  let state: BoardWindowState = { width: 0, height: 0, dockMode: 'horizontal', visible: false, drawerState: 'closed', pinned: false, handleArmed: false, bounds: null }
  let disposed: Promise<void> | undefined
  const listeners = new Set<(next: BoardWindowState) => void>()
  const emit = () => { for (const listener of listeners) { try { listener(state) } catch {} } }
  const apply = (patch: Partial<BoardWindowState>) => { state = { ...state, ...patch }; emit(); return state }
  const bounds = (snapshot: FloatingWindowSnapshot): BoardWindowState['bounds'] => snapshot.compactBounds
    ? { x: snapshot.compactBounds.x, y: snapshot.compactBounds.y, width: snapshot.compactBounds.w, height: snapshot.compactBounds.h }
    : null
  let armed = false, bound = false, configured = false, failures = 0, shortcut = ''
  let retry: ReturnType<typeof setTimeout> | undefined
  function disarm() {
    armed = bound = false
    clearTimeout(retry)
    retry = undefined
  }
  function reconnect() {
    if (!armed || disposed || retry) return
    retry = setTimeout(() => {
      retry = undefined
      void setHotkey(shortcut, state.pinned, state.dockMode ?? 'horizontal', state.width ?? 0, state.height ?? 0).catch(() => {})
    }, Math.min(30_000, 1000 * 2 ** Math.min(5, failures++)))
    retry.unref()
  }
  async function setHotkey(value: string, pinned: boolean, dockMode: 'horizontal' | 'vertical', width: number, height: number) {
    if (disposed) throw rpcError('cancelled')
    disarm()
    shortcut = value
    armed = Boolean(value)
    state = { ...state, pinned, dockMode, width, height }
    if (!value && !configured && !state.visible && !state.bounds) return state
    try {
      const snapshot = await floating.setBoardHotkey!(shortcut, pinned, dockMode, width, height)
      failures = 0
      configured = true
      bound = Boolean(shortcut)
      return sync(snapshot)
    } catch (error) {
      reconnect()
      throw error
    }
  }
  function sync(snapshot: FloatingWindowSnapshot): BoardWindowState {
    if (!snapshot.connected) { configured = bound = false; reconnect() }
    const handleArmed = bound && snapshot.connected
    const visible = snapshot.connected && snapshot.visible && !snapshot.iconic
    return apply({ visible, bounds: snapshot.hwnd ? bounds(snapshot) : null, handleArmed,
      width: snapshot.boardWidth ?? state.width, height: snapshot.boardHeight ?? state.height, dockMode: snapshot.boardDockMode ?? state.dockMode,
      drawerState: visible ? 'expanded' : handleArmed || snapshot.hwnd ? 'tucked' : 'closed' })
  }
  const unlisten = floating.onEvent(event => {
    if (event.type === 'state' || event.type === 'placement') sync(event.snapshot)
    if (event.type !== 'command') return
    if (event.cmd === 'topmost') apply({ pinned: event.topmost })
    else options.onCommand?.(event.cmd === 'refresh' ? 'refresh' : 'fit')
  })
  return {
    setHotkey,
    async open() {
      if (!configured && !shortcut) {
        await floating.setBoardHotkey!('', state.pinned, state.dockMode ?? 'horizontal', state.width ?? 0, state.height ?? 0)
        configured = true
      }
      return sync(await floating.show())
    },
    async tuck() { return sync(await floating.hide()) },
    async close() { disarm(); return sync(await floating.close()) },
    async setPinned(value) { sync(await floating.setTopmost(value)); return apply({ pinned: value }) },
    async getState() { return sync(await floating.getState()) },
    async afterJump() { return sync(await floating.afterJump!(state.pinned)) },
    async prepareJump() { return sync(await floating.prepareJump!()) },
    async setDockMode(mode) {
      const next = sync(await floating.setBoardDockMode!(mode, state.width ?? 0, state.height ?? 0))
      return apply({ ...next, dockMode: mode })
    },
    onEvent(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    dispose() { return disposed ??= Promise.resolve().then(async () => { disarm(); unlisten(); listeners.clear(); await floating.dispose() }) }
  }
}
