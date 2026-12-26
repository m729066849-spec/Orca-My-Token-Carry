import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter, once } from 'node:events'
import { createRequire } from 'node:module'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join, dirname, win32 } from 'node:path'
import { existsSync } from 'node:fs'
import { lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises'
import { prepareElectronShell, orcaCandidates, runtimeKind, linuxSwitches, resolveOrcaExecutable, shellEnvironment, shellRoot } from '../src/electron-runtime'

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
  assert.ok(roots.includes('/opt/orca-ide/orca-ide') && roots.includes('/tmp/.mount_orcaXYZ/orca-ide'))
  assert.equal(runtimeKind('/usr/lib/electron/electron', 'linux', p => p.endsWith('/default_app.asar')), 'default')
  assert.equal(runtimeKind('/usr/bin/orca', 'linux', () => false), undefined)
  await assert.rejects(resolveOrcaExecutable({}, 'linux'), /无图形显示环境/)
  const env = shellEnvironment('/tmp/data', { ELECTRON_RUN_AS_NODE: '1', BUN_BE_BUN: '1', NODE_OPTIONS: '-r file', DISPLAY: ':0' })
  assert.deepEqual(env, { DISPLAY: ':0', ORCA_USER_DATA_PATH: '/tmp/data', OMTC_USER_DATA_DIR: '/tmp/data' })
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
  const run = createWindows({ BrowserWindow: Fake, screen, session: { fromPartition: () => web } }, () => {})
  const init = { cmd: 'attach', url, shortcut: '', panel: { topmost: true }, board: { dockMode: 'horizontal', pinned: false, width: 0, height: 0 } }
  for (const bad of [url.replace('127.0.0.1', 'localhost'), url + '&x=1', url.replace('http:', 'file:'), url.replace('127.0.0.1', 'example.com')]) {
    assert.throws(() => launchOrigin(bad))
  }
  run(init)
  assert.throws(() => run({ cmd: 'bounds', window: 'panel', bounds: { x: NaN } }))
  assert.throws(() => run({ cmd: 'dock', window: 'board', mode: 'unknown' }))
  assert.throws(() => run({ cmd: 'show', window: 'other' }))
  run({ cmd: 'show', window: 'panel' }); run({ cmd: 'show', window: 'board' })
  assert.equal(windows.length, 2)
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
