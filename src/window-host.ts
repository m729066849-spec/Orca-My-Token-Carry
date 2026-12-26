import { spawn } from 'node:child_process'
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
  return { request, pid: endpoint.pid, close: () => socket.destroy() }
}

export type WindowHost = {
  floating: FloatingWindowController
  board: BoardWindowController
  dispose(): Promise<void>
}

export function createWindowHost(options: {
  getLaunchUrl(): string
  getBoardState(): BoardWindowState
  getShortcut(): string
  dataDir?: string
  assetDir?: string
  log?(message: string): void
}): WindowHost {
  const root = options.dataDir ? join(options.dataDir, 'electron-shell') : shellRoot(resolvePluginDataPaths().dataDir)
  const metadata = join(root, 'ready.json')
  const panelListeners = new Set<(e: FloatingControllerEvent) => void>()
  const boardListeners = new Set<(state: BoardWindowState) => void>()
  let panel = initialFloatingState(), board = options.getBoardState()
  let active: Channel | undefined, connecting: Promise<Channel> | undefined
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
      void ensureConnected().catch(error => { options.log?.('omtc reconnect: ' + error.message); reconnect() })
    }, Math.min(10000, 500 * 2 ** Math.min(5, failures++)))
    retry.unref()
  }
  async function discover(): Promise<Channel | undefined> {
    let entry: Endpoint
    try { entry = JSON.parse(await readFile(metadata, 'utf8')) } catch { return }
    if (entry?.protocol !== 1 || entry.userData !== join(root, 'userData') || !Number.isInteger(entry.port) ||
        entry.port < 1 || entry.port > 65535 || !/^[a-f0-9]{64}$/.test(entry.token)) return
    const current = connect(entry, apply, replaced => {
      if (current !== active) return
      active = undefined
      clearInterval(heartbeat)
      if (replaced) stopped = true
      else reconnect()
    })
    try { await current.request('hello', { token: entry.token }) } catch { current.close(); return }
    active = current
    try {
      await current.request('attach', { url: options.getLaunchUrl(), shortcut: options.getShortcut(), panel, board: options.getBoardState() })
      failures = 0
      heartbeat = setInterval(() => { void current.request('ping').catch(() => current.close()) }, 5000)
      heartbeat.unref()
      return current
    } catch (error) { current.close(); throw error }
  }
  async function launch() {
    const existing = await discover()
    if (existing) return existing
    const { exe, args, env, appDir } = await prepareLaunch(root, join(resolvePanelAssetDir(options.assetDir), 'electron-main.cjs'))
    if (stopped) throw new Error('cancelled')
    const child = spawn(exe, args, { env, detached: true, stdio: 'ignore', windowsHide: false })
    let failed: Error | undefined
    child.once('error', error => { failed = error })
    child.unref()
    const deadline = Date.now() + 60000
    do {
      await delay(75)
      if (failed) throw failed
      const channel = await discover()
      if (channel) {
        if (channel.pid === child.pid) void pruneRuntimes(root, appDir).catch(error => options.log?.('omtc cache: ' + error.message))
        return channel
      }
      if (child.exitCode !== null) throw new Error('Electron shell exited before ready: ' + child.exitCode)
    } while (Date.now() < deadline)
    child.kill()
    throw new Error('window_host_start_timeout')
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
      await connecting?.catch(() => {})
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
        if (!shortcut && !active && !connecting && !await readFile(metadata).catch(() => null)) {
          board = options.getBoardState()
          return board
        }
        const state = await boardAction('hotkey', { shortcut })
        if (shortcut && !state.handleArmed) options.log?.('看板快捷键不可用 ' + shortcut)
        return state
      },
      onEvent(fn) { boardListeners.add(fn); return () => boardListeners.delete(fn) }, dispose
    },
    dispose
  }
}
