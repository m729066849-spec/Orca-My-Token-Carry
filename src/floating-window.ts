import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { access, readFile, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { JsonValue, PluginRequestInput, PluginRequestOutput, PluginRequests } from 'orca/host'
import type { OrcaWorkerApi, PanelCaller } from 'orca/worker'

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

export type FloatingBounds = { x: number; y: number; w: number; h: number }
export type FloatingWindowPrefs = {
  topmost: boolean
  compactBounds: FloatingBounds | null
  positionedByUser?: boolean
}
export type FloatingWindowSnapshot = FloatingWindowPrefs & {
  connected: boolean
  hwnd: string | null
  visible: boolean
  iconic: boolean
}
export type FloatingControllerEvent =
  | { type: 'state'; snapshot: FloatingWindowSnapshot }
  | { type: 'connection'; connected: boolean }

export type FloatingWindowController = {
  toggle(): Promise<FloatingWindowSnapshot>
  show(): Promise<FloatingWindowSnapshot>
  hide(): Promise<FloatingWindowSnapshot>
  close(): Promise<FloatingWindowSnapshot>
  setTopmost(value: boolean): Promise<FloatingWindowSnapshot>
  move(x: number, y: number): Promise<FloatingWindowSnapshot>
  getState(): Promise<FloatingWindowSnapshot>
  restore(prefs: FloatingWindowPrefs): Promise<FloatingWindowSnapshot>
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
  }
  interface PluginPanelEvents {
    'window.state.changed': FloatingWindowSnapshot
  }
}

const EMPTY_WINDOW = { connected: false, hwnd: null, visible: false, iconic: false }

function normalizeBounds(raw: unknown): FloatingBounds | null {
  if (!raw || typeof raw !== 'object') return null
  const { x, y, w, h } = raw as FloatingBounds
  if (![x, y, w, h].every(value => Number.isInteger(value) && value >= -2147483648 && value <= 2147483647)) return null
  return w >= 120 && h >= 120 ? { x, y, w: 440, h: 640 } : null
}

export function floatingPrefs(raw: unknown): FloatingWindowPrefs {
  const value = (raw ?? {}) as Partial<FloatingWindowPrefs>
  return {
    topmost: value.topmost !== false,
    compactBounds: normalizeBounds(value.compactBounds),
    ...(value.positionedByUser === true ? { positionedByUser: true } : {})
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
  '/panel-ui.js': 'text/javascript'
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
    const root = join(data, 'plugins', 'local.token-dispatch-console')
    let hash: string | undefined
    try {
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
  const scheme = window.matchMedia('(prefers-color-scheme: light)')
  let lastState
  function applyScheme() {
    document.documentElement.classList.toggle('light', scheme.matches)
    document.documentElement.classList.toggle('dark', !scheme.matches)
  }
  applyScheme()
  scheme.addEventListener('change', applyScheme)
  source.addEventListener('window.state.changed', event => { lastState = JSON.parse(event.data) })
  source.addEventListener('error', () => {
    if (!lastState) return
    for (const handler of listeners.get('window.state.changed')?.handlers ?? []) {
      try { handler({ ...lastState, connected: false }) } catch {}
    }
  })

  window.__OMTC_FLOATING__ = true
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
        if (name === 'window.state.changed' && lastState) handler(lastState)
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
      const notify = () => handler({ colorScheme: scheme.matches ? 'light' : 'dark' })
      if (name === 'theme') {
        scheme.addEventListener('change', notify)
        notify()
      }
      return { dispose() { scheme.removeEventListener('change', notify) } }
    }
  }
})()`

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(body)
}

function sendText(res: ServerResponse, contentType: string, value: string): void {
  res.writeHead(200, { 'Content-Type': `${contentType}; charset=utf-8` }).end(value)
}

export function createFloatingHttpServer(options: {
  assetDir?: string
  log?(message: string): void
  port?: number
  themeClass?: 'dark' | 'light'
  rpc: RpcRegistry
  events: EventFanout
  getWindowState(): FloatingWindowSnapshot
  signal?: AbortSignal
}) {
  const instanceTag = randomBytes(8).toString('hex')
  const title = `omtc-floating-${instanceTag}`
  const token = Buffer.from(randomBytes(32).toString('hex'))
  const sessions = new Map<string, number>()
  const clients = new Set<ServerResponse>()
  const sockets = new Set<import('node:net').Socket>()
  let origin = ''
  let host = ''
  let closing = false
  let starting: Promise<void> | undefined
  let stopping: Promise<void> | undefined
  let unsubscribe: (() => void) | undefined
  let assetDir: string

  function writeEvent(res: ServerResponse, event: string, payload: unknown): void {
    if (res.writableNeedDrain) res.destroy()
    else res.write(`event: ${event}\ndata: ${JSON.stringify(payload ?? null)}\n\n`)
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
      if ((sessions.get(sid) ?? 0) <= Date.now() || res.writableNeedDrain) res.destroy()
      else res.write(': ping\n\n')
    }, 25_000)
    res.once('close', () => {
      clearInterval(heartbeat)
      if (clients.delete(res)) broadcastWindowState()
    })
    clients.add(res)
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
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      length += chunk.length
      if (length > BODY_LIMIT) return tooLarge()
      chunks.push(chunk)
    }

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
    try {
      signal.throwIfAborted()
      const aborted = new Promise<never>((_resolve, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
      })
      const output = await Promise.race([options.rpc.invoke(input.name, input.input, signal), aborted])
      if (!res.destroyed) sendJson(res, 200, { ok: true, output })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'action_failed'
      const code = (error as { code?: unknown } | null)?.code
      if (!res.destroyed) sendJson(res, 200, { ok: false, error: { message, code: typeof code === 'string' ? code : 'action_failed' } })
    } finally {
      clearTimeout(deadline)
      res.removeListener('close', onClose)
      signal.removeEventListener('abort', onAbort)
    }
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
      (site !== 'same-origin' && site !== 'none') ||
      (mode !== undefined && mode !== 'cors' && mode !== 'same-origin' && mode !== 'navigate' && mode !== 'no-cors')) {
      return forbidden()
    }
    const target = req.url ?? ''
    if (req.method === 'GET' && target.startsWith('/?')) {
      const query = new URLSearchParams(target.slice(2))
      const values = query.getAll('token')
      const candidate = Buffer.from(values[0] ?? '')
      if (query.size !== 1 || candidate.length !== token.length || !timingSafeEqual(candidate, token)) return forbidden()
      const now = Date.now()
      for (const [sid, expires] of sessions) if (expires <= now) sessions.delete(sid)
      const sid = randomBytes(24).toString('hex')
      sessions.set(sid, now + SESSION_SECONDS * 1000)
      res.writeHead(303, {
        'Set-Cookie': `omtc_sid=${sid}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_SECONDS}`,
        Location: '/'
      }).end()
      return
    }
    const sid = /(?:^|;\s*)omtc_sid=([a-f0-9]{48})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1]
    if (!sid || (sessions.get(sid) ?? 0) <= Date.now()) {
      if (sid) sessions.delete(sid)
      return forbidden()
    }

    if (req.method === 'POST' && target === '/api/rpc') return handleRpc(req, res)
    if (req.method !== 'GET') return forbidden()
    switch (target) {
      case '/api/events': return subscribeSse(res, sid)
      case '/shim.js': return sendText(res, 'text/javascript', SHIM)
      case '/': {
        const html = await readFile(join(assetDir, 'panel.html'), 'utf8')
        sendText(res, 'text/html', html
          .replace('<html lang="zh-CN">', `<html lang="zh-CN" class="${options.themeClass ?? 'dark'}">`)
          .replace('<title>omtc</title>', `<title>${title}</title>`)
          .replace('</head>', '<script src="/shim.js"></script>\n  </head>'))
        return
      }
      case '/panel.css':
      case '/panel-ui.js': {
        return sendText(res, STATIC_ASSETS[target], await readFile(join(assetDir, target.slice(1)), 'utf8'))
      }
      default: return forbidden()
    }
  }

  const server = createServer({ requestTimeout: 10_000, headersTimeout: 5_000 }, (req, res) => {
    void serve(req, res).catch(error => {
      options.log?.(`omtc floating HTTP: ${error instanceof Error ? error.stack ?? error.message : String(error)}`)
      if (res.destroyed) return
      if (res.headersSent) res.destroy()
      else sendJson(res, 500, { error: 'internal_error' })
    })
  })
  server.on('connection', socket => {
    sockets.add(socket)
    socket.once('close', () => sockets.delete(socket))
  })

  function closeAllSse(): void {
    if (!clients.size) return
    const open = [...clients]
    clients.clear()
    for (const res of open) res.end()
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
            for (const res of clients) writeEvent(res, event, payload)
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
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT rect);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT rect);
  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT point);
  [StructLayout(LayoutKind.Sequential)] struct MONITORINFO { public int Size; public RECT Monitor, Work; public uint Flags; }
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromRect(ref RECT rect, uint flags);
  [DllImport("user32.dll", CharSet=CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int index);
  [DllImport("user32.dll", SetLastError=true)] static extern int SetWindowLong(IntPtr h, int index, int value);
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
  [DllImport("user32.dll")] static extern int SetWindowRgn(IntPtr h, IntPtr region, bool redraw);
  [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr h, IntPtr region);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int left, int top, int right, int bottom);
  [DllImport("gdi32.dll")] static extern int GetRgnBox(IntPtr region, out RECT rect);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr handle);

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

  public static IntPtr OrcaWindow() {
    IntPtr foreground = GetForegroundWindow(), result = IntPtr.Zero;
    EnumWindows((h, param) => {
      if (!IsWindowVisible(h)) return true;
      try {
        if (!String.Equals(System.Diagnostics.Process.GetProcessById((int)Owner(h)).ProcessName, "orca", StringComparison.OrdinalIgnoreCase)) return true;
        result = h;
        return h != foreground;
      } catch { return true; }
    }, IntPtr.Zero);
    return result == IntPtr.Zero ? foreground : result;
  }

  public static RECT Placement(IntPtr host, bool saved, int x, int y) {
    var monitor = new MONITORINFO(); monitor.Size = Marshal.SizeOf(typeof(MONITORINFO));
    var desired = new RECT { Left = x, Top = y, Right = x + 440, Bottom = y + 640 };
    IntPtr screen = saved ? MonitorFromRect(ref desired, 2) : MonitorFromWindow(host, 2);
    if (!GetMonitorInfo(screen, ref monitor)) throw new Exception("work_area_unavailable");
    RECT client;
    var origin = new POINT();
    int right = monitor.Work.Right, top = monitor.Work.Bottom;
    uint dpi = host == IntPtr.Zero ? 96 : GetDpiForWindow(host);
    if (dpi == 0) dpi = 96;
    // Fallback when Windows UI Automation cannot expose the status capsule.
    if (host != IntPtr.Zero && GetClientRect(host, out client) && ClientToScreen(host, ref origin)) {
      right = origin.X + client.Right - (int)Math.Round(8 * dpi / 96.0);
      top = origin.Y + client.Bottom - (int)Math.Round(28 * dpi / 96.0);
    }
    return CalculatePlacement(monitor.Work, new RECT { Right = right, Top = top }, dpi, saved, x, y);
  }

  public static RECT PlaceAtAnchor(IntPtr host, int right, int top) {
    var monitor = new MONITORINFO(); monitor.Size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromWindow(host, 2), ref monitor)) throw new Exception("work_area_unavailable");
    uint dpi = GetDpiForWindow(host); if (dpi == 0) dpi = 96;
    return CalculatePlacement(monitor.Work, new RECT { Right = right, Top = top }, dpi, false, 0, 0);
  }

  public static RECT CalculatePlacement(RECT work, RECT anchor, uint dpi, bool saved, int x, int y) {
    const int width = 440, height = 640;
    if (!saved) { x = anchor.Right - width; y = anchor.Top - height - (int)Math.Round(4 * dpi / 96.0); }
    x = Math.Max(work.Left, Math.Min(work.Right - width, x));
    y = Math.Max(work.Top, Math.Min(work.Bottom - height, y));
    return new RECT { Left = x, Top = y, Right = x + width, Bottom = y + height };
  }

  public static void MoveContent(IntPtr h, int x, int y) {
    RECT outer, content;
    if (!GetWindowRect(h, out outer) || !ContentRect(h, out content)) throw new Exception("window_content_bounds_failed");
    var desired = new RECT { Left = x, Top = y, Right = x + 440, Bottom = y + 640 };
    var monitor = new MONITORINFO(); monitor.Size = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(MonitorFromRect(ref desired, 2), ref monitor)) throw new Exception("work_area_unavailable");
    var target = CalculatePlacement(monitor.Work, desired, 96, true, x, y);
    if (!SetWindowPos(h, IntPtr.Zero, outer.Left + target.Left - content.Left, outer.Top + target.Top - content.Top, 0, 0, 0x15))
      throw new Exception("window_move_failed");
  }

  public static void StyleFloating(IntPtr h) {
    const int WS_CAPTION = 0x00C00000, WS_THICKFRAME = 0x00040000;
    const int WS_EX_APPWINDOW = 0x00040000, WS_EX_TOOLWINDOW = 0x00000080;
    // Hide before changing shell membership; apply again before every restore.
    ShowWindow(h, 0);
    SetWindowLong(h, -20, (GetWindowLong(h, -20) & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW);
    SetWindowLong(h, -16, (GetWindowLong(h, -16) & ~(WS_CAPTION | WS_THICKFRAME | 0x000B0000)) | unchecked((int)0x80000000));
    // SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE.
    if (!SetWindowPos(h, IntPtr.Zero, 0, 0, 0, 0, 0x37) ||
        (GetWindowLong(h, -16) & (WS_CAPTION | WS_THICKFRAME)) != 0 ||
        (GetWindowLong(h, -20) & (WS_EX_TOOLWINDOW | WS_EX_APPWINDOW)) != WS_EX_TOOLWINDOW)
      throw new Exception("window_style_failed");
  }

  public static bool ContentRect(IntPtr h, out RECT rect) {
    IntPtr content = IntPtr.Zero;
    EnumChildWindows(h, (child, param) => {
      var name = new StringBuilder(128);
      GetClassName(child, name, name.Capacity);
      if (name.ToString() != "Chrome_RenderWidgetHostHWND") return true;
      content = child;
      return false;
    }, IntPtr.Zero);
    rect = new RECT();
    if (content != IntPtr.Zero && GetWindowRect(content, out rect) && rect.Right > rect.Left && rect.Bottom > rect.Top) return true;
    // Chromium may remove the legacy renderer HWND after its first paint.
    // The region then remains the authoritative visible page rectangle.
    IntPtr region = CreateRectRgn(0, 0, 0, 0);
    if (region == IntPtr.Zero) return false;
    try {
      RECT outer, clip;
      if (GetWindowRgn(h, region) <= 1 || GetRgnBox(region, out clip) <= 1 || !GetWindowRect(h, out outer)) return false;
      rect.Left = outer.Left + clip.Left; rect.Top = outer.Top + clip.Top;
      rect.Right = outer.Left + clip.Right; rect.Bottom = outer.Top + clip.Bottom;
      return true;
    } finally { DeleteObject(region); }
  }

  public static void FitContent(IntPtr h, int x, int y, int width, int height) {
    // Edge paints its own caption inside the HWND even without WS_CAPTION.
    // Measure the real renderer, compensate the outer rect, and clip the HWND
    // to the page. Stored coordinates always refer to this visible card.
    for (int attempt = 0; attempt < 30; attempt++) {
      RECT outer, content;
      if (!GetWindowRect(h, out outer) || !ContentRect(h, out content)) {
        System.Threading.Thread.Sleep(30);
        continue;
      }
      int left = content.Left - outer.Left, top = content.Top - outer.Top;
      int right = outer.Right - content.Right, bottom = outer.Bottom - content.Bottom;
      if (left < 0 || top < 0 || right < 0 || bottom < 0) throw new Exception("window_content_bounds_failed");
      if (content.Left != x || content.Top != y || content.Right - content.Left != width || content.Bottom - content.Top != height) {
        if (!SetWindowPos(h, IntPtr.Zero, x - left, y - top, width + left + right, height + top + bottom, 0x14))
          throw new Exception("window_resize_failed");
        System.Threading.Thread.Sleep(30);
        continue;
      }
      IntPtr region = CreateRectRgn(left, top, left + width, top + height);
      if (region == IntPtr.Zero) throw new Exception("window_region_failed");
      if (SetWindowRgn(h, region, true) == 0) {
        DeleteObject(region);
        throw new Exception("window_region_failed");
      }
      // Windows owns the region after a successful SetWindowRgn.
      return;
    }
    throw new Exception("window_content_timeout");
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

$script:hwnd = [IntPtr]::Zero
$script:owner = 0
$script:edgeJob = [IntPtr]::Zero
$script:prefs = $null
$script:edgePath = ''
$script:title = ''
$script:anchorWindow = [OmtcWindow]::OrcaWindow()

function Get-LiveWindow {
  if (-not $script:title) { return [IntPtr]::Zero }
  if ([OmtcWindow]::MatchesWindow($script:hwnd, $script:title) -and [OmtcWindow]::Owner($script:hwnd) -eq $script:owner) {
    return $script:hwnd
  }
  $script:hwnd = [IntPtr]::Zero
  foreach ($candidate in [OmtcWindow]::FindCandidates($script:title)) {
    $ownerId = [OmtcWindow]::Owner($candidate)
    $proc = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerId AND Name='msedge.exe'" -OperationTimeoutSec 2
    if ($proc -and [OmtcWindow]::UsesProfile($proc.CommandLine, $ProfileDir)) {
      $script:hwnd = $candidate
      $script:owner = $ownerId
      break
    }
  }
  return $script:hwnd
}

function Get-Snapshot {
  $window = Get-LiveWindow
  $live = $window -ne [IntPtr]::Zero
  $snapshot = @{
    connected = $true; hwnd = $(if ($live) { $window.ToInt64().ToString() } else { $null })
    visible = $live -and [OmtcWindow]::IsWindowVisible($window)
    iconic = $live -and [OmtcWindow]::IsIconic($window)
    topmost = $script:prefs.topmost
    compactBounds = $script:prefs.compactBounds
  }
  if ($script:prefs.positionedByUser) { $snapshot.positionedByUser = $true }
  return $snapshot
}

function Save-Bounds([IntPtr]$window) {
  if ([OmtcWindow]::IsIconic($window)) { return }
  $rect = New-Object OmtcWindow+RECT
  if ([OmtcWindow]::ContentRect($window, [ref]$rect)) {
    $script:prefs.compactBounds = @{ x = $rect.Left; y = $rect.Top; w = 440; h = 640 }
  }
}

function Get-Bounds {
  $saved = $script:prefs.compactBounds
  if (-not $script:prefs.positionedByUser) { $saved = $null }
  $script:anchorWindow = [OmtcWindow]::OrcaWindow()
  $rect = [OmtcWindow]::Placement($script:anchorWindow, [bool]$saved, $(if ($saved) { $saved.x } else { 0 }), $(if ($saved) { $saved.y } else { 0 }))
  if (-not $saved) {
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
          $rect = [OmtcWindow]::PlaceAtAnchor($script:anchorWindow, [int][Math]::Round($anchor.Right), [int][Math]::Round($anchor.Top))
          break
        }
      }
    } catch { # Work-area fallback also supports Orca hosts without an accessibility tree.
    }
  }
  return @{ x = $rect.Left; y = $rect.Top; w = 440; h = 640 }
}

function Resize-Window([IntPtr]$window, $bounds) {
  [OmtcWindow]::FitContent($window, $bounds.x, $bounds.y, 440, 640)
}

function Set-WindowTopmost([IntPtr]$window, [bool]$value) {
  $order = if ($value) { [IntPtr](-1) } else { [IntPtr](-2) }
  if (-not [OmtcWindow]::SetWindowPos($window, $order, 0, 0, 0, 0, 0x13)) { throw 'window_topmost_failed' }
  # A background window can retain its previous z-order despite a successful call.
  if ((([OmtcWindow]::GetWindowLong($window, -20) -band 8) -ne 0) -ne $value -and
      [OmtcWindow]::IsWindowVisible($window)) {
    [OmtcWindow]::Activate($window)
    if (-not [OmtcWindow]::SetWindowPos($window, $order, 0, 0, 0, 0, 0x13) -or
        (([OmtcWindow]::GetWindowLong($window, -20) -band 8) -ne 0) -ne $value) { throw 'window_topmost_failed' }
  }
}

function Close-EdgeJob {
  if ($script:edgeJob -ne [IntPtr]::Zero) { [OmtcWindow]::CloseHandle($script:edgeJob) | Out-Null }
  $script:edgeJob = [IntPtr]::Zero
  $script:hwnd = [IntPtr]::Zero
}

function Launch-Window([string]$url) {
  $bounds = Get-Bounds
  Close-EdgeJob
  $script:edgeJob = [OmtcWindow]::CreateEdgeJob()
  $arguments = @(
    ('"--user-data-dir=' + $ProfileDir + '"'), ('"--app=' + $url + '"'),
    "--window-size=$($bounds.w),$($bounds.h)", "--window-position=$($bounds.x),$($bounds.y)",
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-breakpad',
    '--disable-background-mode', '--disable-features=msEdgeStartupBoost'
  )
  try {
    [OmtcWindow]::StartEdge($script:edgeJob, $script:edgePath, ($arguments -join ' '))
    $watch = [Diagnostics.Stopwatch]::StartNew()
    do {
      $window = Get-LiveWindow
      if ($window -ne [IntPtr]::Zero) { break }
      Start-Sleep -Milliseconds 60
    } while ($watch.ElapsedMilliseconds -lt 15000)
    if ($window -eq [IntPtr]::Zero) { throw 'window_launch_timeout' }
    [OmtcWindow]::StyleFloating($window)
    Resize-Window $window $bounds
    Save-Bounds $window
    [OmtcWindow]::ShowWindow($window, 5) | Out-Null
    [OmtcWindow]::Activate($window)
    Set-WindowTopmost $window $script:prefs.topmost
    if ($script:prefs.topmost) {
      Start-Sleep -Milliseconds 350
      Set-WindowTopmost $window $true
      Start-Sleep -Milliseconds 150
      Set-WindowTopmost $window $true
    }
  } catch {
    Close-EdgeJob
    throw
  }
}

function Show-Floating([IntPtr]$window, [string]$url) {
  if ($window -eq [IntPtr]::Zero) { Launch-Window $url; return }
  $showMode = if ([OmtcWindow]::IsIconic($window)) { 9 } else { 5 }
  [OmtcWindow]::StyleFloating($window)
  [OmtcWindow]::ShowWindow($window, $showMode) | Out-Null
  Resize-Window $window (Get-Bounds)
  Save-Bounds $window
  [OmtcWindow]::Activate($window)
  Set-WindowTopmost $window $script:prefs.topmost
}

function Hide-Floating([IntPtr]$window) {
  if ($window -eq [IntPtr]::Zero) { return }
  Save-Bounds $window
  [OmtcWindow]::ShowWindow($window, 0) | Out-Null
}

function Destroy-Floating {
  $window = Get-LiveWindow
  if ($window -ne [IntPtr]::Zero) {
    Save-Bounds $window
    [OmtcWindow]::PostMessage($window, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    $watch = [Diagnostics.Stopwatch]::StartNew()
    while ([OmtcWindow]::IsWindow($window) -and $watch.ElapsedMilliseconds -lt 200) { Start-Sleep -Milliseconds 25 }
  }
  Close-EdgeJob
}

$pidFile = "$ProfileDir.pid.json"
$profileLock = $null
try {
  # The lock is held by the controller process so it releases on forced exit.
  # A PID left after acquiring the lock belongs to an earlier controller.
  $profileLock = [IO.File]::Open("$ProfileDir.lock", [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
  if ([IO.File]::Exists($pidFile)) {
    Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" -OperationTimeoutSec 2 | ForEach-Object {
      if ([OmtcWindow]::UsesProfile($_.CommandLine, $ProfileDir)) {
        Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue
      }
    }
    [IO.File]::Delete($pidFile)
  }
  [IO.File]::WriteAllText($pidFile, (@{ psPid = $PID; profileDir = $ProfileDir } | ConvertTo-Json -Compress))
  [Console]::WriteLine('{"event":"ready"}')
  while ($null -ne ($line = [Console]::ReadLine())) {
    $request = $null
    try {
      $request = $line | ConvertFrom-Json
      $parameters = $request.params
      $window = Get-LiveWindow
      switch ($request.cmd) {
        'init' {
          $script:edgePath = $parameters.edgePath
          $script:title = $parameters.title
          $script:prefs = $parameters.prefs
        }
        'toggle' {
          if ($window -ne [IntPtr]::Zero -and [OmtcWindow]::IsWindowVisible($window) -and -not [OmtcWindow]::IsIconic($window) -and
              (([OmtcWindow]::GetWindowLong($window, -20) -band 8) -ne 0 -or [OmtcWindow]::GetForegroundWindow() -eq $window)) {
            Hide-Floating $window
          } else { Show-Floating $window $parameters.url }
        }
        'show' { Show-Floating $window $parameters.url }
        'hide' { Hide-Floating $window }
        'state' {}
        'setTopmost' {
          if ($window -ne [IntPtr]::Zero) { Set-WindowTopmost $window $parameters.value }
          $script:prefs.topmost = $parameters.value
        }
        'move' {
          if ($window -ne [IntPtr]::Zero) {
            [OmtcWindow]::MoveContent($window, $parameters.x, $parameters.y)
            $script:prefs | Add-Member -NotePropertyName positionedByUser -NotePropertyValue $true -Force
            Save-Bounds $window
          }
        }
        'restore' {
          $script:prefs = $parameters.prefs
          if ($window -ne [IntPtr]::Zero) {
            Set-WindowTopmost $window $script:prefs.topmost
            if (-not [OmtcWindow]::IsIconic($window)) { Resize-Window $window (Get-Bounds) }
          }
        }
        'destroy' { Destroy-Floating }
        'quit' { return }
        default { throw 'unknown_controller_command' }
      }
      [Console]::WriteLine((@{ id = $request.id; state = (Get-Snapshot) } | ConvertTo-Json -Depth 6 -Compress))
    } catch {
      # Never echo an exception that could include the launch URL.
      $code = $_.Exception.Message
      if ($code -notmatch '^[a-z_]+$') { $code = 'window_operation_failed' }
      [Console]::WriteLine((@{ id = $request.id; error = $code } | ConvertTo-Json -Compress))
    }
  }
} finally {
  Close-EdgeJob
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

type ControllerReply = { id: number; state?: FloatingWindowSnapshot; error?: string }

function connectController(controllerPath: string, profileDir: string, assemblyCachePath: string, log?: (message: string) => void) {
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
      const reply: ControllerReply & { event?: string } = JSON.parse(line)
      if (reply.event === 'ready') readySignal?.(true)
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

  function update(next: FloatingWindowSnapshot): FloatingWindowSnapshot {
    const ordered = { ...floatingPrefs(next), connected: next.connected, hwnd: next.hwnd, visible: next.visible, iconic: next.iconic }
    const changed = JSON.stringify(state) !== JSON.stringify(ordered)
    state = ordered
    if (changed) {
      for (const listener of listeners) {
        try { listener({ type: 'state', snapshot: state }) } catch {}
      }
    }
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
    const current = connectController(controllerPath, profileDir, `${controllerBase}.dll`, options.log)
    connection = current
    void current.exited.then(() => {
      if (connection !== current) return
      connection = undefined
      update({ ...state, ...EMPTY_WINDOW })
    })
    try {
      await current.ready()
      if (disposed) throw rpcError('cancelled')
      update(await current.request('init', { edgePath, title: options.title, prefs: floatingPrefs(state) }))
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
    if (!state.hwnd || watchTimer || disposed) return
    watchTimer = setTimeout(() => {
      void run(async () => connection && state.hwnd ? update(await connection.request('state')) : state)
        .catch(() => {}).finally(() => {
          watchTimer = undefined
          watchWindow()
        })
    }, 750)
    watchTimer.unref()
  }

  return {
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
    move: (x, y) => action('move', { x, y }),
    getState: () => run(async () => connection ? update(await connection.request('state')) : state),
    restore: prefs => run(async () => connection
      ? update(await connection.request('restore', { prefs })) : update({ ...state, ...prefs })),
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
