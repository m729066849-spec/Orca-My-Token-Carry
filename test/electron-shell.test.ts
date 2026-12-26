import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ChildProcess } from 'node:child_process'
import { EventEmitter, once } from 'node:events'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, dirname, win32 } from 'node:path'
import { existsSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { prepareElectronShell, orcaCandidates, runtimeKind, linuxSwitches, mergeLinuxGuiEnv, resolveMacHelperPrefix, resolveOrcaExecutable, shellEnvironment, shellRoot } from '../src/electron-runtime'
import { createWindowHost, type WindowRuntime } from '../src/window-host'

const { createControlServer, createWindows, placement, smallSharedMemory, launchOrigin } = createRequire(import.meta.url)('../src/electron-main.cjs')
const url = 'http://127.0.0.1:34211/?token=' + 'a'.repeat(64)

test('Orca discovery prefers the GUI override, local install, extracted AppImage and per-profile cache', async () => {
  const win = { LOCALAPPDATA: 'C:/home/local', ORCA_APP_EXECUTABLE: 'D:/app/Orca.exe' }
  assert.deepEqual(orcaCandidates(win, 'win32', 'C:/daemon/Orca.exe').slice(0, 2),
    ['D:/app/Orca.exe', win32.join(win.LOCALAPPDATA, 'Programs', 'orca', 'Orca.exe')])
  assert.notEqual(shellRoot('A', win, 'win32'), shellRoot('B', win, 'win32'))
  assert.match(shellRoot('A', win, 'win32'), /local\\Orca\\omtc-electron-shell/)
  assert.deepEqual(orcaCandidates({ HOME: '/Users/test' }, 'darwin').slice(0, 2),
    ['/Applications/Orca.app/Contents/MacOS/Orca', '/Users/test/Applications/Orca.app/Contents/MacOS/Orca'])
  const roots = orcaCandidates({ APPDIR: '/tmp/.mount_orcaXYZ' }, 'linux', '/proc/test', ['/cache/root'])
  assert.equal(roots[0], '/cache/root/orca-ide')
  assert.ok(roots.includes('/cache/root/resources/bin/orca-ide'))
  assert.ok(roots.includes('/opt/orca-ide/orca-ide') && roots.includes('/tmp/.mount_orcaXYZ/orca-ide'))
  assert.equal(runtimeKind('/usr/lib/electron/electron', 'linux', p => p.endsWith('/default_app.asar'), () => true), 'default')
  assert.equal(runtimeKind('C:/Electron/electron.exe', 'win32', p => p.endsWith('default_app.asar')), undefined)
  assert.equal(runtimeKind('/usr/bin/orca', 'linux', () => false), undefined)
  const env = shellEnvironment('/tmp/data', { ELECTRON_RUN_AS_NODE: '1', BUN_BE_BUN: '1', NODE_OPTIONS: '-r file', DISPLAY: ':0' })
  assert.deepEqual(env, { DISPLAY: ':0', ORCA_USER_DATA_PATH: '/tmp/data', OMTC_USER_DATA_DIR: '/tmp/data' })
})

test('Linux trusted workers inherit only the nearest GUI session and keep their own values', () => {
  const base = { HOME: '/home/test', XAUTHORITY: '/worker', XDG_SESSION_TYPE: 'x11' }
  const files: Record<string, string> = {
    '/proc/31/status': 'Name: worker\nPPid:\t30\n', '/proc/30/environ': 'PATH=/app\0', '/proc/30/status': 'PPid: 29',
    '/proc/29/environ': 'DISPLAY=:0\0XAUTHORITY=/parent\0XDG_CURRENT_DESKTOP=GNOME\0XDG_SESSION_TYPE=wayland\0XDG_CACHE_HOME=/cache=a\0NODE_OPTIONS=bad\0',
    '/proc/29/status': 'PPid: 28', '/proc/28/environ': 'WAYLAND_DISPLAY=wayland-9\0'
  }
  const env = mergeLinuxGuiEnv(base, { ppid: 31, read: file => { if (!(file in files)) throw new Error('denied'); return files[file] } })
  assert.deepEqual(env, { ...base, DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'GNOME', XDG_CACHE_HOME: '/cache=a' })
  assert.equal(shellEnvironment('/data', env).DISPLAY, ':0')
  assert.ok(shellRoot('profile', env, 'linux').startsWith('/cache=a/'))
  assert.deepEqual(mergeLinuxGuiEnv({}, { ppid: 28, read: file => files[file] }), { WAYLAND_DISPLAY: 'wayland-9' })
  assert.equal(mergeLinuxGuiEnv({ DISPLAY: ':1' }, { ppid: 29, read: file => files[file] }).DISPLAY, ':1')
  assert.equal(mergeLinuxGuiEnv({}, { ppid: 42, read: () => 'WAYLAND_DISPLAY=wayland-1\0' }).WAYLAND_DISPLAY, 'wayland-1')
})

test('Linux display fallback probes wayland-0 and rejects a headless worker after at most 12 ancestors', async () => {
  let reads = 0
  const gui = { ppid: 80, uid: 123, exists: () => false, read: (file: string) => file.endsWith('status') ? 'PPid: 79' : (++reads, '') }
  await assert.rejects(resolveOrcaExecutable({}, 'linux', gui), /无图形显示环境/)
  assert.equal(reads, 12)
  for (const base of [{}, { XDG_RUNTIME_DIR: '/xdg' }]) {
    const dir = base.XDG_RUNTIME_DIR || '/run/user/123'
    const env = mergeLinuxGuiEnv(base, { ...gui, ppid: 1, exists: file => file === dir + '/wayland-0' })
    assert.equal(env.WAYLAND_DISPLAY, 'wayland-0')
    assert.equal(env.XDG_RUNTIME_DIR, dir)
  }
})

test('shell environment removes AppImage and Node overrides and filters only mounted library and data paths', () => {
  const removed = ['ELECTRON_RUN_AS_NODE', 'BUN_BE_BUN', 'ELECTRON_NO_ASAR', 'NODE_OPTIONS', 'NODE_PATH', 'ORCA_BYPASS_SINGLE_INSTANCE_LOCK',
    'APPIMAGE', 'APPDIR', 'ARGV0', 'OWD', 'APPIMAGE_LIBRARY_PATH', 'LD_PRELOAD']
  const source = { ...Object.fromEntries(removed.map(key => [key, '1'])), APPDIR: '/app/',
    LD_LIBRARY_PATH: ':/lib::/app:/app/lib:/tmp/.mount_FOO/a:/app2:/usr/lib:', XDG_DATA_DIRS: '/tmp/.mount_A:/app/share::/usr/share:/app' }
  const env = shellEnvironment('/data', source)
  for (const key of removed) assert.equal(key in env, false, key)
  assert.equal(env.LD_LIBRARY_PATH, '/lib:/app2:/usr/lib')
  assert.equal(env.XDG_DATA_DIRS, '/usr/share')
  assert.equal(source.APPDIR, '/app/')
  const empty = shellEnvironment('/data', { APPDIR: '/app', LD_LIBRARY_PATH: '/app::/app/lib', XDG_DATA_DIRS: ':/tmp/.mount_Orca:/app/' })
  assert.equal('LD_LIBRARY_PATH' in empty, false)
  assert.equal('XDG_DATA_DIRS' in empty, false)
})

test('Linux AppImage mirror requires an ELF binary with adjacent core files', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-elf-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'orca-ide').replaceAll('\\', '/')
  await writeFile(file, '#!/bin/sh\n')
  assert.equal(runtimeKind(file, 'linux', () => true), undefined)
  await writeFile(file, Buffer.from([0x7f, 69, 76, 70]))
  for (const part of ['icudtl.dat', 'v8_context_snapshot.bin', 'resources.pak']) {
    assert.equal(runtimeKind(file, 'linux', path => !path.endsWith('/' + part)), undefined)
  }
  assert.equal(runtimeKind(file, 'linux', () => true), 'mirror')
})

test('macOS helper preflight requires Electron or CFBundleName and a matching executable', () => {
  const contents = '/Apps/OMTC.app/Contents'
  const check = (bundle: string, names: string[], binary: string) => resolveMacHelperPrefix(contents, bundle, dir => {
    assert.equal(dir, contents + '/Frameworks')
    return names.map(name => name + ' Helper.app')
  }, file => file === contents + '/Frameworks/' + binary + ' Helper.app/Contents/MacOS/' + binary + ' Helper')
  assert.equal(check('Orca', ['Electron', 'Orca'], 'Electron'), 'Electron')
  assert.equal(check('Orca', ['Orca'], 'Orca'), 'Orca')
  assert.equal(check('Custom', ['Custom'], 'Custom'), 'Custom')
  assert.throws(() => check('Custom', ['Orca'], 'Orca'), /CFBundleName/)
  assert.throws(() => check('Orca', ['Orca'], 'Missing'), /Helper/)
})

test('Linux OS sandbox and shared memory policies cover users, privileged helpers, containers and WSLg', () => {
  assert.deepEqual(linuxSwitches(false, true, false), ['--disable-setuid-sandbox'])
  assert.deepEqual(linuxSwitches(false, false, true), [])
  assert.deepEqual(linuxSwitches(false, false, false), ['--no-sandbox'])
  assert.deepEqual(linuxSwitches(true, true, true), ['--no-sandbox'])
  assert.equal(smallSharedMemory('', () => ({ blocks: 16384, bsize: 4096 })), true)
  assert.equal(smallSharedMemory('', () => ({ blocks: 131072, bsize: 4096 })), false)
  assert.equal(smallSharedMemory('', () => { throw new Error() }), true)
  assert.equal(smallSharedMemory('0'), false)
  assert.equal(smallSharedMemory('1'), true)
})

for (const platform of ['win32', 'linux', 'darwin'] as const) test(platform + ' builds and refreshes a local runtime without the IDE entry', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-runtime-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const root = join(dir, 'cache'), src = join(dir, 'Orca.app', 'Contents')
  const mac = platform === 'darwin', kind = mac ? 'bundle' : 'mirror'
  const file = mac ? 'MacOS/Orca' : platform === 'win32' ? 'Orca.exe' : 'orca-ide'
  const exe = join(src, file)
  const names = mac ? ['Info.plist', 'PkgInfo', 'Resources/app.asar', 'Resources/Assets.car', 'Frameworks/Electron Framework.framework/data']
    : ['icudtl.dat', 'snapshot_blob.bin', 'v8_context_snapshot.bin', 'resources.pak', 'locales/en-US.pak', 'resources/app.asar', 'ffmpeg.dll', 'libvulkan.so.1', 'chrome-sandbox']
  for (const name of [...names, file]) {
    await mkdir(dirname(join(src, name)), { recursive: true })
    await writeFile(join(src, name), name)
  }
  const main = join(dir, 'main.cjs')
  await writeFile(main, 'module.exports = {}')
  const first = await prepareElectronShell(root, exe, main, undefined, kind)
  assert.equal((await lstat(first.exe)).isSymbolicLink(), false)
  assert.equal((await stat(first.exe)).ino, (await stat(exe)).ino)
  assert.equal(existsSync(join(dirname(first.appDir), 'app.asar')), false)
  assert.equal(JSON.parse(await readFile(join(first.appDir, 'package.json'), 'utf8')).main, 'main.cjs')
  if (mac) {
    const contents = dirname(dirname(first.exe))
    assert.equal(await readFile(join(contents, 'Info.plist'), 'utf8'), 'Info.plist')
    assert.equal(await realpath(join(contents, 'Frameworks')), await realpath(join(src, 'Frameworks')))
    assert.equal(await readFile(join(contents, 'Resources/Assets.car'), 'utf8'), 'Resources/Assets.car')
  } else assert.ok(existsSync(join(dirname(first.exe), 'libvulkan.so.1')))
  assert.deepEqual(await prepareElectronShell(root, exe, main, undefined, kind), first)
  await writeFile(main, 'module.exports = {new: true}')
  const cross = await prepareElectronShell(root, exe, main, async () => { throw Object.assign(new Error(), { code: 'EXDEV' }) }, kind)
  assert.notEqual(cross.exe, first.exe)
  assert.notEqual((await stat(cross.exe)).ino, (await stat(exe)).ino)
  assert.equal(await readFile(cross.exe, 'utf8'), file)
  await writeFile(cross.exe, 'truncated-copy')
  await prepareElectronShell(root, exe, main, undefined, kind)
  assert.equal(await readFile(cross.exe, 'utf8'), file)
})

test('control channel requires a valid hello, retires stale owners, and stops on shutdown or an expired lease', async t => {
  const commands: string[] = []
  let stopped = false
  const channel = createControlServer((req: any) => commands.push(req.cmd), () => { stopped = true })
  t.after(() => channel.close())
  channel.server.listen(0, '127.0.0.1')
  await once(channel.server, 'listening')
  const client = () => connect({ port: channel.server.address().port, host: '127.0.0.1' })
  const bad = client()
  bad.write(JSON.stringify({ id: 1, cmd: 'hello', token: '0'.repeat(64) }) + '\n')
  await once(bad, 'close')
  assert.deepEqual(commands, [])
  const good = client(), another = client()
  const hello = JSON.stringify({ id: 2, cmd: 'hello', token: channel.token }) + '\n'
  good.write(hello.slice(0, 10)); good.write(hello.slice(10))
  await once(good, 'data')
  const retire = once(good, 'data')
  another.write(hello)
  await once(another, 'data')
  assert.equal(JSON.parse(String((await retire)[0])).event, 'replaced')
  good.destroy()
  another.write('{"id":3,"cmd":"show"}\n{"id":4,"cmd":"shutdown"}\n')
  another.resume()
  await once(another, 'close')
  assert.deepEqual(commands, ['show'])
  assert.ok(stopped)
  await new Promise<void>(resolve => {
    const expired = createControlServer(() => {}, () => { expired.close(); resolve() }, 25)
    expired.server.listen(0, '127.0.0.1')
  })
})

async function windowFixture(t: import('node:test').TestContext, onSpawn: () => void) {
  const dataDir = await mkdtemp(join(tmpdir(), 'omtc-window-host-'))
  const root = join(dataDir, 'electron-shell')
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  await mkdir(root)
  let launches = 0, kills = 0, started!: () => void
  const spawned = new Promise<void>(resolve => { started = resolve })
  const runtime: WindowRuntime = {
    async prepareLaunch() { return { exe: 'test', args: [], env: {}, appDir: root } },
    spawn: (() => {
      launches++
      const child = new ChildProcess()
      child.unref = () => {}
      child.kill = () => { child.killed = true; kills++; return true }
      onSpawn()
      started()
      return child
    }) as WindowRuntime['spawn']
  }
  const create = () => createWindowHost({ dataDir, runtime, getLaunchUrl: () => url,
    getBoardState: () => ({ visible: false, pinned: false, dockMode: 'horizontal', drawerState: 'tucked', width: 0, height: 0, handleArmed: false, bounds: null }) })
  return { root, create, spawned, get launches() { return launches }, get kills() { return kills } }
}

test('hotkeys never launch a shell, attach once on first open, update live and reattach without spawning', async t => {
  const commands: string[] = []
  let panel: object, board: object
  const control = createControlServer((req: any) => {
    commands.push(req.cmd + ':' + (req.shortcut ?? ''))
    if (req.cmd === 'attach') { panel = req.panel; board = req.board }
    if (req.shortcut !== undefined) board = { ...board, handleArmed: Boolean(req.shortcut) }
    return { panel, board }
  }, () => {})
  t.after(() => control.close())
  control.server.listen(0, '127.0.0.1')
  await once(control.server, 'listening')
  const fixture = await windowFixture(t, () => writeFileSync(join(fixture.root, 'ready.json'), JSON.stringify({
    protocol: 1, pid: 42, token: control.token, port: control.server.address().port, userData: join(fixture.root, 'userData')
  })))
  const host = fixture.create()
  t.after(() => host.dispose())
  const set = (key: string) => host.board.setHotkey!(key, false, 'horizontal', 0, 0)
  assert.equal((await set('Alt+B')).handleArmed, false)
  await writeFile(join(fixture.root, 'ready.json'), 'stale')
  await set('Ctrl+B')
  assert.equal(fixture.launches, 0)
  const opening = host.board.open()
  await fixture.spawned
  await Promise.all([opening, set('Alt+B')])
  assert.equal(fixture.launches, 1)
  assert.deepEqual(commands, ['attach:Alt+B', 'show:'])
  assert.equal((await set('Ctrl+Shift+F8')).handleArmed, true)
  assert.equal((await set('')).handleArmed, false)
  const replacement = fixture.create()
  t.after(() => replacement.dispose())
  await replacement.board.setHotkey!('Ctrl+B', false, 'horizontal', 0, 0)
  assert.equal(fixture.launches, 1)
  assert.deepEqual(commands.slice(2), ['hotkey:Ctrl+Shift+F8', 'hotkey:', 'attach:Ctrl+B'])
})

test('dispose cancels a 60s cold start, kills only its child and prevents later launches', async t => {
  const fixture = await windowFixture(t, () => {})
  const host = fixture.create()
  const opening = assert.rejects(host.board.open(), /cancelled/)
  await fixture.spawned
  const start = Date.now()
  await host.dispose()
  await opening
  assert.ok(Date.now() - start < 2000)
  assert.equal(fixture.kills, 1)
  await assert.rejects(host.board.open(), /cancelled/)
  await host.board.setHotkey!('Alt+B', false, 'horizontal', 0, 0)
  assert.equal(fixture.launches, 1)
})

test('isolated windows keep independent state, validate gestures, and reload only on worker rotation', () => {
  const windows: any[] = []
  const area = { x: -1600, y: 0, width: 1600, height: 900 }
  class Fake extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {} })
    bounds: any
    visible = false
    pinned = false
    loads: string[] = []
    constructor(opts: any) { super(); this.bounds = opts; windows.push(this) }
    removeMenu() {}
    getBounds() { const { x, y, width, height } = this.bounds; return { x, y, width, height } }
    setBounds(value: any) { this.bounds = value }
    focus() {}
    isMinimized() { return false }
    isMaximized() { return false }
    isFullScreen() { return false }
    isFocused() { return false }
    isVisible() { return this.visible }
    isAlwaysOnTop() { return this.pinned }
    setAlwaysOnTop(value: boolean) { this.pinned = value }
    show() { this.visible = true }
    hide() { this.visible = false }
    async loadURL(url: string) { this.loads.push(url) }
  }
  const screen = Object.assign(new EventEmitter(), { getCursorScreenPoint() {}, getDisplayNearestPoint: () => ({ workArea: area }), getDisplayMatching: () => ({ workArea: area }) })
  const web = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {}, webRequest: { onBeforeRequest() {} } }
  const keys: string[] = []
  const globalShortcut = { register(key: string) { keys.push('+' + key); return true }, unregister(key: string) { keys.push('-' + key) } }
  const run = createWindows({ BrowserWindow: Fake, screen, globalShortcut, session: { fromPartition: () => web } }, () => {})
  const init = { cmd: 'attach', url, shortcut: '', panel: { topmost: true }, board: { dockMode: 'horizontal', pinned: false, width: 0, height: 0 } }
  for (const bad of [url.replace('127.0.0.1', 'localhost'), url + '&x=1', url.replace('http:', 'file:'), url.replace('127.0.0.1', 'example.com')]) {
    assert.throws(() => launchOrigin(bad))
  }
  run({ ...init, shortcut: 'Alt+B' })
  run({ ...init, shortcut: 'Alt+B' })
  run({ cmd: 'hotkey', window: 'board', shortcut: 'Ctrl+B' })
  run({ cmd: 'hotkey', window: 'board', shortcut: '' })
  assert.deepEqual(keys, ['+Alt+B', '-Alt+B', '+Ctrl+B', '-Ctrl+B'])
  assert.throws(() => run({ cmd: 'bounds', window: 'panel', bounds: { x: NaN } }))
  assert.throws(() => run({ cmd: 'dock', window: 'board', mode: 'unknown' }))
  assert.throws(() => run({ cmd: 'show', window: 'other' }))
  run({ cmd: 'show', window: 'panel' }); run({ cmd: 'show', window: 'board' })
  assert.equal(windows.length, 2)
  assert.equal(windows[0].bounds.resizable, true)
  assert.equal(windows[0].bounds.webPreferences.backgroundThrottling, undefined)
  assert.equal(windows[0].bounds.webPreferences.sandbox, true)
  assert.equal(windows[0].bounds.webPreferences.nodeIntegration, false)
  assert.equal(windows[0].bounds.webPreferences.contextIsolation, true)
  const close = run({ cmd: 'close', window: 'board' })
  assert.equal(close.board.drawerState, 'closed')
  assert.equal(close.panel.visible, true)
  run({ cmd: 'show', window: 'board' }); run(init)
  assert.deepEqual(windows[1].loads, [url.replace('/?', '/board?')])
  const again = run({ ...init, url: url.replace('34211', '34212') })
  assert.equal(again.board.visible, true)
  assert.equal(windows[1].loads.length, 2)
  assert.deepEqual(placement(area, { x: -9000, y: 9999 }, 480, 300, false), { x: -1600, y: 380, width: 480, height: 520 })
})
