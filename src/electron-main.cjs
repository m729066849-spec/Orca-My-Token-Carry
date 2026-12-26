'use strict'
// Copied verbatim to the local runtime's resources/app/main.cjs.
const { randomBytes, timingSafeEqual } = require('node:crypto')
const fs = require('node:fs')
const net = require('node:net')
const path = require('node:path')

const integer = n => Number.isSafeInteger(n) && Math.abs(n) <= 100000
const rect = b => b && [b.x, b.y, b.width, b.height].every(integer) && b.width > 0 && b.height > 0
function check(valid) { if (!valid) throw new Error('invalid_params') }
function launchOrigin(url) {
  check(typeof url === 'string' && /^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/\?token=[a-f0-9]{64}$/.test(url))
  return new URL(url).origin
}

function createControlServer(command, shutdown, leaseMs = 25000) {
  const token = randomBytes(32)
  let owner, expires = Date.now() + leaseMs
  const send = (socket, data) => {
    if (socket?.writable) socket.write(JSON.stringify(data) + '\n')
  }
  const server = net.createServer(socket => {
    socket.setEncoding('utf8').setNoDelay(true).setTimeout(3000, () => socket.destroy())
    socket.on('error', () => socket.destroy())
    socket.on('close', () => { if (owner === socket) owner = undefined })
    let buffer = ''
    socket.on('data', chunk => {
      buffer += chunk
      if (buffer.length > 65536) return socket.destroy()
      let end
      while ((end = buffer.indexOf('\n')) !== -1 && !socket.destroyed) {
        let req
        try { req = JSON.parse(buffer.slice(0, end)) } catch { return socket.destroy() }
        buffer = buffer.slice(end + 1)
        if (!Number.isSafeInteger(req?.id)) return socket.destroy()
        if (owner !== socket) {
          if (req.cmd !== 'hello' || typeof req.token !== 'string' || !/^[0-9a-f]{64}$/.test(req.token) ||
              !timingSafeEqual(token, Buffer.from(req.token, 'hex'))) return socket.destroy()
          if (owner) {
            send(owner, { event: 'replaced' })
            owner.end()
          }
          owner = socket
          socket.setTimeout(0)
        }
        expires = Date.now() + leaseMs
        try {
          if (req.cmd === 'shutdown') {
            send(socket, { id: req.id })
            socket.end()
            return shutdown()
          }
          const state = req.cmd === 'hello' || req.cmd === 'ping' ? undefined : command(req)
          expires = Date.now() + leaseMs
          send(socket, { id: req.id, state })
        } catch (error) { send(socket, { id: req.id, error: error.message }) }
      }
    })
  })
  const timer = setInterval(() => { if (Date.now() >= expires) shutdown() }, Math.min(1000, leaseMs))
  server.maxConnections = 8
  return {
    server, token: token.toString('hex'),
    publish: state => send(owner, { event: 'changed', state }),
    close() { clearInterval(timer); server.close(); owner?.destroy() }
  }
}

function placement(area, saved, width, height, board, vertical) {
  width = Math.min(area.width, Math.max(board ? 340 : 480, width))
  height = Math.min(area.height, Math.max(board ? 240 : 520, height))
  const x = saved?.x ?? area.x + area.width - width - (board ? 0 : 8)
  const y = saved?.y ?? (board && !vertical ? area.y : area.y + area.height - height - (board ? 0 : 4))
  return { width, height, x: Math.max(area.x, Math.min(area.x + area.width - width, x)),
    y: Math.max(area.y, Math.min(area.y + area.height - height, y)) }
}

function createWindows({ BrowserWindow, screen, globalShortcut, session }, publish) {
  const panel = { name: 'panel', title: 'OMTC 控制台', pinned: true }
  const board = { name: 'board', title: 'OMTC 全局看板', pinned: false, dockMode: 'horizontal', width: 0, height: 0 }
  let origin, url, shortcut = '', timer
  // Limit even subresources and redirects to the authenticated worker's loopback server.
  const webSession = session.fromPartition('omtc-ui')
  webSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  webSession.setPermissionCheckHandler(() => false)
  webSession.webRequest.onBeforeRequest(({ url }, done) => {
    const allowed = url.startsWith(origin + '/') || url.startsWith('data:') || url.startsWith('blob:' + origin + '/')
    done({ cancel: !allowed })
  })
  function state(item) {
    const win = item.win
    const iconic = Boolean(win?.isMinimized())
    const maximized = Boolean(win?.isMaximized())
    if (win && !iconic && !maximized && !win.isFullScreen()) item.bounds = win.getBounds()
    const b = item.bounds
    const visible = Boolean(win?.isVisible() && !iconic)
    const common = { visible, iconic, maximized, focused: Boolean(win?.isFocused()) }
    if (item === board) return { ...common, pinned: item.pinned, bounds: b ?? null, handleArmed: Boolean(shortcut),
      drawerState: visible ? 'expanded' : item.closed ? 'closed' : 'tucked', width: item.width, height: item.height, dockMode: item.dockMode }
    return { ...common, hwnd: win ? String(win.id) : null, connected: true, settingsOpen: Boolean(item.settingsOpen),
      compactBounds: b ? { x: b.x, y: b.y, w: b.width, h: b.height } : null, heightVersion: 3, topmost: item.pinned,
      positionedByUser: item.positionedByUser, resizedByUser: item.resizedByUser }
  }
  const snapshot = () => ({ panel: state(panel), board: state(board) })
  function changed() {
    timer ??= setTimeout(() => { timer = undefined; publish(snapshot()) }, 90)
  }
  function place(item, dock = false) {
    const saved = item.bounds
    const area = (saved ? screen.getDisplayMatching(saved) : screen.getDisplayNearestPoint(screen.getCursorScreenPoint())).workArea
    if (item === panel) return placement(area, item.positionedByUser && saved || null, 480, saved?.height || 820, false)
    const vertical = item.dockMode === 'vertical'
    if (!dock && saved) return placement(area, saved, saved.width, saved.height, true, vertical)
    return placement(area, null, vertical ? area.width : item.width || Math.round(area.width / 2),
      vertical ? item.height || Math.round(area.height / 2) : area.height, true, vertical)
  }
  function remember(item, resize) {
    const win = item.win
    if (!win || win.isMinimized() || win.isMaximized() || win.isFullScreen()) return
    const bounds = win.getBounds()
    if (item === panel) {
      item.positionedByUser = true
      if (resize) item.resizedByUser = true
    } else if (resize) {
      if (item.dockMode === 'vertical') item.height = bounds.height
      else item.width = bounds.width
    }
    item.bounds = bounds
    changed()
  }
  function pin(item, value) {
    check(typeof value === 'boolean')
    item.pinned = value
    if (item.win && item.win.isAlwaysOnTop() !== value) item.win.setAlwaysOnTop(value)
  }
  function load(item, retry = 0) {
    const win = item.win
    const target = url.replace('/?', item === board ? '/board?' : '/?')
    item.target = target
    win.loadURL(target).catch(() => {
      if (win !== item.win || item.target !== target) return
      if (retry < 2) setTimeout(() => { if (win === item.win && item.target === target) load(item, retry + 1) }, 500)
      else item.failed = true
    })
    item.failed = false
  }
  function tuck(item, closed = false) {
    item.closed = closed
    item.win?.hide()
    changed()
  }
  function create(item) {
    const win = item.win = new BrowserWindow({ ...place(item), title: item.title, frame: false, show: false, resizable: true,
      backgroundColor: '#171717', autoHideMenuBar: true, alwaysOnTop: item.pinned,
      minWidth: item === panel ? 480 : 340, minHeight: item === panel ? 520 : 240,
      webPreferences: { session: webSession, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false }
    })
    win.removeMenu()
    win.on('page-title-updated', event => event.preventDefault())
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', event => event.preventDefault())
    win.webContents.on('will-redirect', (event, location) => {
      if (location !== origin + (item === board ? '/board' : '/')) event.preventDefault()
    })
    win.webContents.on('render-process-gone', () => {
      if (win === item.win && !win.isDestroyed()) load(item)
    })
    win.on('close', event => { event.preventDefault(); tuck(item, true) })
    win.on('closed', () => { item.win = undefined; changed() })
    win.on('moved', () => remember(item, false))
    win.on('resized', () => remember(item, true))
    for (const event of ['move', 'resize', 'show', 'hide', 'minimize', 'restore', 'focus', 'blur', 'maximize', 'unmaximize']) win.on(event, changed)
    load(item)
    return win
  }
  function show(item, inactive = false) {
    const win = item.win || create(item)
    item.closed = false
    if (item.failed) load(item)
    if (win.isMinimized()) win.restore()
    if (inactive) win.showInactive()
    else { win.show(); win.focus() }
    changed()
  }
  function toggle(item) { if (state(item).visible) tuck(item); else show(item) }
  function hotkey(value) {
    check(typeof value === 'string' && (!value || /^(?:(?:Ctrl|Shift|Alt)\+){1,3}(?:[A-Z0-9\x60=\[\]\\;',.\/\-]|F(?:[1-9]|1[0-2]))$/.test(value)))
    if (shortcut === value) return
    if (shortcut) globalShortcut.unregister(shortcut)
    shortcut = ''
    // Unsupported keyboard layouts and reserved shortcuts must not prevent opening via the status bar.
    try { if (value && globalShortcut.register(value, () => toggle(board))) shortcut = value } catch {}
    changed()
  }
  function restorePanel(prefs) {
    const b = prefs.compactBounds
    pin(panel, prefs.topmost)
    panel.bounds = b && [b.x, b.y, b.h].every(integer) && b.h > 0 ? { x: b.x, y: b.y, width: 480, height: b.h } : null
    panel.positionedByUser = prefs.positionedByUser === true
    panel.resizedByUser = prefs.resizedByUser === true
    if (panel.win) {
      if (panel.win.isMaximized()) panel.win.unmaximize()
      panel.win.setBounds(place(panel))
    }
  }
  function attach(req) {
    const nextOrigin = launchOrigin(req.url)
    const first = !url, reload = url && url !== req.url
    if (first) {
      const prefs = req.board
      check(prefs && integer(prefs.width) && integer(prefs.height) && prefs.width >= 0 && prefs.height >= 0)
      check(['horizontal', 'vertical'].includes(prefs.dockMode))
      restorePanel(req.panel)
      pin(board, prefs.pinned)
      board.bounds = rect(prefs.bounds) ? prefs.bounds : null
      board.dockMode = prefs.dockMode
      board.width = prefs.width
      board.height = prefs.height
    }
    url = req.url
    origin = nextOrigin
    hotkey(req.shortcut)
    // A reconnect to the same worker must not reload either page.
    if (reload) for (const item of [panel, board]) {
      if (item.win) { item.settingsOpen = false; load(item) }
    }
    if (first && req.panel.visible) show(panel, true)
    if (first && req.board.visible) show(board, true)
  }
  function command(req) {
    if (req.cmd === 'attach') { attach(req); return snapshot() }
    check(url && ['panel', 'board'].includes(req.window))
    const item = req.window === 'panel' ? panel : board
    const win = item.win
    switch (req.cmd) {
      case 'state': break
      case 'hotkey': hotkey(req.shortcut); break
      case 'toggle': toggle(item); break
      case 'show': show(item, req.inactive === true); break
      case 'hide': tuck(item); break
      case 'close': tuck(item, true); break
      case 'minimize': win?.minimize(); break
      case 'maximize': if (win?.isMaximized()) win.unmaximize(); else win?.maximize(); break
      case 'pin': pin(item, req.value); break
      case 'move':
        check(integer(req.x) && integer(req.y))
        win?.setPosition(req.x, req.y)
        remember(item, false)
        break
      case 'bounds':
        check(rect(req.bounds))
        win?.setBounds(req.bounds)
        remember(item, true)
        break
      case 'dock':
        check(item === board && ['horizontal', 'vertical'].includes(req.mode))
        if (win?.isMaximized()) win.unmaximize()
        item.dockMode = req.mode
        item.bounds = place(item, true)
        win?.setBounds(item.bounds)
        break
      case 'compact': check(item === panel && req.prefs); restorePanel(req.prefs); break
      case 'settings': check(item === panel && typeof req.value === 'boolean'); panel.settingsOpen = req.value; break
      default: throw new Error('unknown_command')
    }
    return snapshot()
  }
  screen.on('display-removed', () => {
    for (const item of [panel, board]) if (item.win && !item.win.isMaximized()) item.win.setBounds(place(item))
  })
  return command
}

function smallSharedMemory(force = process.env.OMTC_DISABLE_DEV_SHM_USAGE, statfs = fs.statfsSync) {
  if (force === '1' || force === '0') return force === '1'
  try {
    const { blocks, bsize } = statfs('/dev/shm')
    return blocks * bsize < 512 * 1024 * 1024
  } catch { return true }
}

function start(electron) {
  const { app, globalShortcut } = electron
  const userData = process.env.OMTC_USER_DATA_DIR
  if (!userData || !path.isAbsolute(userData)) return app.quit()
  const root = path.dirname(userData)
  fs.mkdirSync(userData, { recursive: true, mode: 0o700 })
  app.setPath('userData', userData)
  app.setPath('sessionData', userData)
  app.setPath('crashDumps', userData)
  app.setName('OMTC')
  if (process.platform === 'win32') app.setAppUserModelId('omtc.ElectronShell')
  app.commandLine.appendSwitch('password-store', 'basic')
  app.commandLine.appendSwitch('use-mock-keychain')
  if (process.platform === 'linux' && smallSharedMemory()) app.commandLine.appendSwitch('disable-dev-shm-usage')
  if (!app.requestSingleInstanceLock()) return app.quit()
  // Occluded boards must keep painting. Hidden and minimized windows retain Chromium's normal throttling.
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
  const disabled = app.commandLine.getSwitchValue('disable-features').split(',').map(name => name.trim()).filter(Boolean)
  app.commandLine.appendSwitch('disable-features', [...new Set([...disabled, 'HardwareMediaKeyHandling', 'MediaSessionService'])].join(','))
  app.on('window-all-closed', () => {}) // Global shortcut stays armed until shutdown or lease expiry.
  const ready = path.join(root, 'ready.json')
  app.whenReady().then(() => {
    const command = createWindows(electron, state => control.publish(state))
    const control = createControlServer(command, () => app.quit())
    app.once('before-quit', () => {
      control.close()
      globalShortcut.unregisterAll()
      for (const win of electron.BrowserWindow.getAllWindows()) win.destroy()
      try { if (JSON.parse(fs.readFileSync(ready, 'utf8')).pid === process.pid) fs.unlinkSync(ready) } catch {}
    })
    control.server.on('error', () => app.quit())
    control.server.listen(0, '127.0.0.1', () => {
      const metadata = { pid: process.pid, userData, port: control.server.address().port, token: control.token,
        electron: process.versions.electron, chrome: process.versions.chrome, protocol: 1 }
      fs.writeFileSync(ready + '.tmp', JSON.stringify(metadata), { mode: 0o600 })
      fs.renameSync(ready + '.tmp', ready)
    })
  }).catch(() => app.quit())
}

module.exports = { createControlServer, createWindows, placement, launchOrigin, smallSharedMemory }
if (process.versions.electron && !process.env.ELECTRON_RUN_AS_NODE) start(require('electron'))
