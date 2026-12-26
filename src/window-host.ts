import { spawn, type ChildProcess } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { createConnection } from 'node:net'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { resolvePluginDataPaths } from './plugin-data-paths.mjs'
import { prepareLaunch, pruneRuntimes, shellRoot } from './electron-runtime'
import {
  floatingPrefs, initialFloatingState, resetFloatingPrefs, resolvePanelAssetDir,
  type BoardWindowController, type FloatingControllerEvent, type FloatingWindowController, type FloatingWindowSnapshot
} from './floating-window'
import type { BoardWindowState } from './protocol'

type Windows = { panel: FloatingWindowSnapshot; board: BoardWindowState }
type Endpoint = { protocol: number; pid: number; port: number; token: string; userData: string }
type Channel = ReturnType<typeof connect>

function connect(endpoint: Endpoint, apply: (state: Windows) => void, onClose: (replaced: boolean) => void) {
  const socket = createConnection({ host: '127.0.0.1', port: endpoint.port }).setNoDelay(true).setEncoding('utf8')
  let sequence = 0, buffer = '', replaced = false
  const pending = new Map<number, (error?: string) => void>()
  socket.on('error', () => socket.destroy())
  socket.once('close', () => {
    for (const finish of pending.values()) finish('window_host_disconnected')
    onClose(replaced)
  })
  socket.on('data', chunk => {
    buffer += chunk
    if (buffer.length > 262144) return socket.destroy()
    let end
    while ((end = buffer.indexOf('\n')) !== -1) {
      let reply
      try { reply = JSON.parse(buffer.slice(0, end)) } catch { return socket.destroy() }
      buffer = buffer.slice(end + 1)
      if (reply?.event === 'replaced') { replaced = true; return socket.destroy() }
      if (reply?.state?.panel && reply.state.board) apply(reply.state)
      pending.get(reply?.id)?.(reply?.error)
    }
  })
  function request(cmd: string, data?: object) {
    return new Promise<void>((resolve, reject) => {
      if (socket.destroyed || replaced) return reject(new Error('window_host_disconnected'))
      const id = ++sequence
      // BrowserWindow creation may synchronously block the Electron main loop, including ping replies.
      const timer = setTimeout(() => socket.destroy(), cmd === 'hello' ? 5000 : cmd === 'shutdown' ? 1500 : 60000)
      pending.set(id, error => {
        clearTimeout(timer)
        pending.delete(id)
        if (error) reject(new Error(error))
        else resolve()
      })
      socket.write(JSON.stringify({ ...data, id, cmd }) + '\n')
    })
  }
  return { request, pid: endpoint.pid, shortcut: '', close: () => socket.destroy() }
}

export type WindowHost = {
  floating: FloatingWindowController
  board: BoardWindowController
  dispose(): Promise<void>
}

export type WindowRuntime = { prepareLaunch: typeof prepareLaunch; spawn: typeof spawn }

export function createWindowHost(options: {
  getLaunchUrl(): string
  getBoardState(): BoardWindowState
  runtime?: WindowRuntime
  dataDir?: string
  assetDir?: string
  log?(message: string): void
}): WindowHost {
  const root = options.dataDir ? join(options.dataDir, 'electron-shell') : shellRoot(resolvePluginDataPaths().dataDir)
  const metadata = join(root, 'ready.json')
  const runtime = options.runtime ?? { prepareLaunch, spawn }
  const panelListeners = new Set<(e: FloatingControllerEvent) => void>()
  const boardListeners = new Set<(state: BoardWindowState) => void>()
  let panel = initialFloatingState(), board = options.getBoardState()
  let active: Channel | undefined, connecting: Promise<Channel> | undefined
  let discovery: Promise<Channel | undefined> | undefined, handshake: Channel | undefined
  let starting: ChildProcess | undefined, pendingShortcut = ''
  let retry: ReturnType<typeof setTimeout> | undefined, heartbeat: ReturnType<typeof setInterval> | undefined
  let stopped = false, stopping: Promise<void> | undefined, failures = 0

  function apply(next: Windows) {
    if (stopped) return
    const prefsChanged = JSON.stringify(floatingPrefs(next.panel)) !== JSON.stringify(floatingPrefs(panel))
    if (JSON.stringify(panel) !== JSON.stringify(next.panel)) {
      panel = next.panel
      for (const fn of panelListeners) {
        fn({ type: 'state', snapshot: panel })
        if (prefsChanged) fn({ type: 'placement', snapshot: panel })
      }
    }
    const updated = { ...options.getBoardState(), ...next.board }
    if (JSON.stringify(board) !== JSON.stringify(updated)) {
      board = updated
      for (const fn of boardListeners) fn(board)
    }
  }
  function reconnect() {
    if (retry || stopped) return
    retry = setTimeout(() => {
      retry = undefined
      void discover().catch(error => { options.log?.('omtc reconnect: ' + error.message); reconnect() })
    }, Math.min(10000, 500 * 2 ** Math.min(5, failures++)))
    retry.unref()
  }
  function discover() {
    return discovery ??= attachExisting().finally(() => { discovery = undefined })
  }
  async function attachExisting(): Promise<Channel | undefined> {
    let entry: Endpoint
    try { entry = JSON.parse(await readFile(metadata, 'utf8')) } catch { return }
    if (stopped || active) return active
    if (entry?.protocol !== 1 || entry.userData !== join(root, 'userData') || !Number.isInteger(entry.port) ||
        entry.port < 1 || entry.port > 65535 || !/^[a-f0-9]{64}$/.test(entry.token)) return
    const current = connect(entry, apply, replaced => {
      if (current !== active) return
      active = undefined
      clearInterval(heartbeat)
      if (replaced) stopped = true
      else reconnect()
    })
    handshake = current
    try { await current.request('hello', { token: entry.token }) } catch { current.close(); return }
    finally { handshake = undefined }
    if (stopped) { current.close(); return }
    active = current
    try {
      current.shortcut = pendingShortcut
      await current.request('attach', { url: options.getLaunchUrl(), shortcut: current.shortcut, panel, board: options.getBoardState() })
      if (stopped) throw new Error('cancelled')
      if (current.shortcut && !board.handleArmed) options.log?.('看板快捷键不可用 ' + current.shortcut)
      failures = 0
      heartbeat = setInterval(() => { void current.request('ping').catch(() => current.close()) }, 5000)
      heartbeat.unref()
      return current
    } catch (error) { current.close(); throw error }
  }
  async function launch() {
    const existing = await discover()
    if (stopped) throw new Error('cancelled')
    if (existing) return existing
    const { exe, args, env, appDir } = await runtime.prepareLaunch(root, join(resolvePanelAssetDir(options.assetDir), 'electron-main.cjs'))
    if (stopped) throw new Error('cancelled')
    const child = starting = runtime.spawn(exe, args, { env, detached: true, stdio: 'ignore', windowsHide: false })
    let failed: Error | undefined
    child.once('error', error => { failed = error })
    child.unref()
    const deadline = Date.now() + 60000
    try {
      while (Date.now() < deadline) {
        if (stopped) throw new Error('cancelled')
        await delay(75)
        if (stopped) throw new Error('cancelled')
        if (failed) throw failed
        const channel = await discover()
        if (stopped) throw new Error('cancelled')
        if (channel) {
          if (channel.pid === child.pid) void pruneRuntimes(root, appDir).catch(error => options.log?.('omtc cache: ' + error.message))
          return channel
        }
        if (child.exitCode !== null) throw new Error('Electron shell exited before ready: ' + child.exitCode)
      }
      throw new Error('window_host_start_timeout')
    } catch (error) {
      if (!child.killed && child.exitCode === null) child.kill()
      if (stopped) throw new Error('cancelled')
      throw error
    } finally { starting = undefined }
  }
  function ensureConnected() {
    if (stopped) return Promise.reject(new Error('cancelled'))
    if (connecting) return connecting
    if (active) return Promise.resolve(active)
    return connecting = launch().finally(() => { connecting = undefined })
  }
  async function action(window: keyof Windows, cmd: string, params?: object) {
    const channel = await ensureConnected()
    if (stopped) throw new Error('cancelled')
    await channel.request(cmd, { window, ...params })
  }
  const panelAction = async (cmd: string, params?: object) => { await action('panel', cmd, params); return panel }
  const boardAction = async (cmd: string, params?: object) => { await action('board', cmd, params); return board }
  function dispose() {
    return stopping ??= (async () => {
      stopped = true
      clearTimeout(retry)
      panelListeners.clear()
      boardListeners.clear()
      handshake?.close()
      if (starting && starting.exitCode === null) starting.kill()
      clearInterval(heartbeat)
      const current = active
      if (current) {
        try { await current.request('shutdown') } catch {} finally { current.close() }
      }
    })()
  }
  return {
    floating: {
      toggle: () => panelAction('toggle'), show: () => panelAction('show'), hide: () => panelAction('hide'),
      close: () => panelAction('close'), minimize: () => panelAction('minimize'), maximize: () => panelAction('maximize'),
      move: (x, y) => panelAction('move', { x, y }),
      setTopmost: value => panelAction('pin', { value }),
      setSettingsOpen: value => panelAction('settings', { value }),
      getState: async () => active ? panelAction('state') : panel,
      restore: async prefs => {
        if (active) return panelAction('compact', { prefs })
        panel = { ...panel, ...floatingPrefs(prefs) }
        return panel
      },
      resetLayout: mode => panelAction('compact', { prefs: resetFloatingPrefs(panel, mode) }),
      onEvent(fn) { panelListeners.add(fn); return () => panelListeners.delete(fn) }, dispose
    },
    board: {
      open: () => boardAction('show'), close: () => boardAction('close'),
      tuck: async () => !active && !connecting ? board : boardAction('hide'),
      minimize: () => boardAction('minimize'), maximize: () => boardAction('maximize'),
      setPinned: value => boardAction('pin', { value }),
      setDockMode: mode => boardAction('dock', { mode }),
      getState: async () => active ? boardAction('state') : board,
      afterJump: async () => options.getBoardState(),
      async setHotkey(shortcut) {
        // Alt+B lives only in a running shell. A settings change can reattach, never launch one.
        pendingShortcut = shortcut
        if (stopped) return board
        const current = await (connecting ?? active ?? discover())
        if (!current || stopped) return options.getBoardState()
        if (current.shortcut !== pendingShortcut) {
          current.shortcut = pendingShortcut
          await current.request('hotkey', { window: 'board', shortcut: pendingShortcut })
          if (pendingShortcut && !board.handleArmed) options.log?.('看板快捷键不可用 ' + pendingShortcut)
        }
        return board
      },
      onEvent(fn) { boardListeners.add(fn); return () => boardListeners.delete(fn) }, dispose
    },
    dispose
  }
}
