import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, constants, existsSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs'
import { copyFile, link, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join, posix, sep, win32 } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const coreFiles = ['icudtl.dat', 'v8_context_snapshot.bin', 'resources.pak']
const linuxNames = ['orca-ide', 'orca', 'Orca']
const linuxPaths = [...linuxNames, 'resources/bin/orca-ide']
const pathFor = (platform: NodeJS.Platform) => platform === 'win32' ? win32 : posix
const cache = (env: NodeJS.ProcessEnv) => env.XDG_CACHE_HOME || posix.join(env.HOME || homedir(), '.cache')

type LinuxGuiOptions = {
  ppid?: number
  uid?: number
  read?: (file: string) => string
  exists?: (file: string) => boolean
}

// Orca's trusted-worker allowlist drops display variables. Only borrow the nearest GUI session.
export function mergeLinuxGuiEnv(base: NodeJS.ProcessEnv, {
  ppid = process.ppid, uid = process.getuid?.(), read = file => readFileSync(file, 'utf8'), exists = existsSync
}: LinuxGuiOptions = {}) {
  const env = { ...base }
  for (let i = 0; i < 12 && ppid > 1; i++) {
    const dir = '/proc/' + ppid
    try {
      const entries = read(dir + '/environ').split('\0')
      if (entries.some(entry => /^(DISPLAY|WAYLAND_DISPLAY)=./.test(entry))) {
        for (const key of ['DISPLAY', 'WAYLAND_DISPLAY', 'XAUTHORITY', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP', 'XDG_CACHE_HOME']) {
          const entry = entries.find(item => item.startsWith(key + '='))
          if (entry && env[key] === undefined) env[key] = entry.slice(key.length + 1)
        }
        break
      }
    } catch { /* A restricted environ can still have a readable PPid. */ }
    try { ppid = Number(read(dir + '/status').match(/^PPid:\s*(\d+)/m)?.[1]) } catch { break }
  }
  const runtime = env.XDG_RUNTIME_DIR || (uid !== undefined && '/run/user/' + uid)
  if (!env.WAYLAND_DISPLAY && !env.DISPLAY && runtime && exists(posix.join(runtime, 'wayland-0'))) {
    env.XDG_RUNTIME_DIR = runtime
    env.WAYLAND_DISPLAY = 'wayland-0'
  }
  return env
}

export function shellRoot(profile: string, env = process.env, platform = process.platform) {
  const path = pathFor(platform)
  const base = platform === 'win32' ? env.LOCALAPPDATA || path.join(env.USERPROFILE || homedir(), 'AppData', 'Local')
    : platform === 'darwin' ? path.join(env.HOME || homedir(), 'Library', 'Caches')
    : cache(platform === 'linux' && !env.XDG_CACHE_HOME ? mergeLinuxGuiEnv(env) : env)
  return path.join(base, 'Orca', 'omtc-electron-shell', createHash('sha256').update(profile).digest('hex').slice(0, 24))
}

export function orcaCandidates(env = process.env, platform = process.platform, executable = process.execPath, extracted: string[] = []) {
  const path = pathFor(platform)
  const cli = env.ORCA_CLI_COMMAND
  const candidates = [env.ORCA_APP_EXECUTABLE, env.OMTC_ORCA_EXECUTABLE]
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA || path.join(env.USERPROFILE || homedir(), 'AppData', 'Local')
    candidates.push(path.join(local, 'Programs', 'orca', 'Orca.exe'),
      path.join(env.ProgramFiles || path.join(env.SYSTEMDRIVE || 'C:', 'Program Files'), 'Orca', 'Orca.exe'),
      cli && path.join(path.dirname(cli), '..', '..', 'Orca.exe'))
    if (/^orca\.exe$/i.test(path.basename(executable))) candidates.push(executable)
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Orca.app/Contents/MacOS/Orca', path.join(env.HOME || homedir(), 'Applications/Orca.app/Contents/MacOS/Orca'),
      executable, '/Applications/Electron.app/Contents/MacOS/Electron', path.join(env.HOME || homedir(), 'Applications/Electron.app/Contents/MacOS/Electron'))
  } else if (platform === 'linux') {
    const appDir = env.APPDIR
    const roots = appDir && !appDir.includes('/.mount_') ? [appDir, ...extracted] : [...extracted, appDir]
    for (const dir of [...roots, '/opt/Orca', '/opt/orca-ide', '/opt/orca']) {
      if (dir) for (const name of linuxPaths) candidates.push(posix.join(dir, name))
    }
    candidates.push(executable)
  }
  return [...new Set(candidates.filter((file): file is string => Boolean(file && path.isAbsolute(file))))]
}

function list(dir: string) { try { return readdirSync(dir) } catch { return [] } }
function isExecutable(file: string, platform = process.platform) {
  try { const info = statSync(file); return info.isFile() && (platform === 'win32' || (info.mode & 0o111) !== 0) } catch { return false }
}
function isElf(file: string) {
  try {
    const fd = openSync(file, 'r')
    try {
      const header = Buffer.alloc(4)
      return readSync(fd, header, 0, 4, 0) === 4 && header.readUInt32BE() === 0x7f454c46
    } finally { closeSync(fd) }
  } catch { return false }
}
function extractedRoots(env: NodeJS.ProcessEnv) {
  const base = posix.join(cache(env), 'orca/appimage')
  return list(base).map(name => posix.join(base, name, 'squashfs-root'))
    .filter(dir => linuxPaths.some(name => isExecutable(posix.join(dir, name), 'linux')))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
}

// Electron 45's LoadAppPackage resolves app.asar before app and default_app.asar, even on macOS.
// A positional argument is interpreted only by default_app.asar. Never spawn the IDE as a fallback.
export function runtimeKind(file: string, platform = process.platform, exists = existsSync as (file: string) => boolean, elf = isElf) {
  const path = pathFor(platform), name = path.basename(file)
  if (platform === 'linux' && !elf(file)) return
  const resources = platform === 'darwin' ? path.join(path.dirname(file), '../Resources') : path.join(path.dirname(file), 'resources')
  const packaged = exists(path.join(resources, 'app.asar')) || exists(path.join(resources, 'app/package.json'))
  if (platform !== 'win32' && !packaged && exists(path.join(resources, 'default_app.asar'))) return 'default'
  if (platform === 'darwin') {
    const contents = path.dirname(path.dirname(file))
    if (name === 'Orca' && packaged && exists(path.join(contents, 'Info.plist')) &&
        exists(path.join(contents, 'Frameworks/Electron Framework.framework'))) return 'bundle'
    return
  }
  if (!packaged || !coreFiles.every(part => exists(path.join(path.dirname(file), part)))) return
  if (platform === 'win32' && /^orca\.exe$/i.test(name) || platform === 'linux' && linuxNames.includes(name)) return 'mirror'
}

export async function resolveOrcaExecutable(env = process.env, platform = process.platform, gui?: LinuxGuiOptions) {
  if (platform === 'linux') env = mergeLinuxGuiEnv(env, gui)
  if (platform === 'linux' && !env.WAYLAND_DISPLAY && !env.DISPLAY) throw new Error('无图形显示环境，无法打开独立窗口')
  const candidates = orcaCandidates(env, platform, process.execPath, platform === 'linux' ? extractedRoots(env) : [])
  function find(paths: string[]) {
    for (let file of paths) {
      if (!isExecutable(file, platform)) continue
      try { file = realpathSync(file) } catch { continue }
      const kind = runtimeKind(file, platform)
      if (kind) return { file, kind, env }
    }
  }
  const installed = find(candidates)
  if (installed) return installed
  if (platform === 'darwin') {
    const hits = await execute('/usr/bin/mdfind', ["kMDItemCFBundleIdentifier == 'com.stablyai.orca' || kMDItemCFBundleIdentifier == 'com.github.Electron'"], { timeout: 2000 }).catch(() => null)
    const app = find((hits?.stdout ?? '').split('\n').filter(dir => dir.endsWith('.app')).flatMap(dir =>
      ['Orca', 'Electron'].map(name => join(dir, 'Contents/MacOS', name))))
    if (app) return app
  }
  if (platform === 'linux') {
    // Follow only our ancestors. A system Electron shim can be a symlink or a launcher script.
    let pid = process.ppid
    for (let i = 0; i < 12 && pid > 1; i++) {
      const dir = '/proc/' + pid
      const parent = find([dir + '/exe'])
      if (parent) return parent
      const status = await readFile(dir + '/status', 'utf8').catch(() => '')
      pid = Number(status.match(/^PPid:\s*(\d+)/m)?.[1])
    }
    const dirs = (env.PATH || '').split(':').filter(dir => dir.startsWith('/'))
    const names = dirs.flatMap(dir => list(dir).filter(name => /^electron\d*$/.test(name)).map(name => posix.join(dir, name)))
    names.sort((a, b) => Number(basename(b).slice(8) || 9999) - Number(basename(a).slice(8) || 9999))
    const system = find(names)
    if (system) return system
    for (const file of names) {
      if (!isExecutable(file, platform)) continue
      const lib = join('/usr/lib', basename(file), 'electron')
      const aur = find([lib])
      if (aur) return aur
    }
  }
  throw new Error('未找到 Orca 运行时，请检查安装目录或 ORCA_APP_EXECUTABLE')
}

export function linuxSwitches(root: boolean, userNamespaces: boolean, suidHelper: boolean) {
  if (root || (!userNamespaces && !suidHelper)) return ['--no-sandbox']
  return suidHelper ? [] : ['--disable-setuid-sandbox']
}

export function shellEnvironment(userData: string, source = process.env) {
  const env: NodeJS.ProcessEnv = { ...source, ORCA_USER_DATA_PATH: userData, OMTC_USER_DATA_DIR: userData }
  const appDir = source.APPDIR?.replace(/\/+$/, '')
  for (const key of ['ELECTRON_RUN_AS_NODE', 'BUN_BE_BUN', 'ELECTRON_NO_ASAR', 'NODE_OPTIONS', 'NODE_PATH',
    'ORCA_BYPASS_SINGLE_INSTANCE_LOCK', 'APPIMAGE', 'APPDIR', 'ARGV0', 'OWD', 'APPIMAGE_LIBRARY_PATH', 'LD_PRELOAD']) delete env[key]
  for (const key of ['LD_LIBRARY_PATH', 'XDG_DATA_DIRS']) {
    const paths = env[key]?.split(':').filter(dir => dir && !dir.startsWith('/tmp/.mount_') &&
      !(appDir && (dir === appDir || dir.startsWith(appDir + '/'))))
    if (paths?.length) env[key] = paths.join(':')
    else delete env[key]
  }
  return env
}

export function resolveMacHelperPrefix(contents: string, cfBundleName: string, listDir = list,
  executable = (file: string) => isExecutable(file, 'darwin')) {
  const frameworks = posix.join(contents, 'Frameworks')
  const entries = listDir(frameworks)
  // Electron's main delegate checks its product name, then CFBundleName. A stray Orca helper cannot satisfy either.
  for (const prefix of new Set(['Electron', cfBundleName])) {
    const helper = prefix + ' Helper'
    if (prefix && entries.includes(helper + '.app') && executable(posix.join(frameworks, helper + '.app', 'Contents/MacOS', helper))) return prefix
  }
  throw new Error('缺少可执行的 Electron Helper.app 或 ' + cfBundleName + ' Helper.app，请检查原应用 Contents/Frameworks 和 CFBundleName')
}

export async function prepareLaunch(root: string, main: string) {
  const { file, kind, env } = await resolveOrcaExecutable()
  const { exe, appDir } = await prepareElectronShell(root, file, main, link, kind)
  const userData = join(root, 'userData')
  const args = [...(kind === 'default' ? [appDir] : []), '--user-data-dir=' + userData, '--password-store=basic', '--use-mock-keychain']
  if (process.platform === 'darwin') {
    const contents = dirname(dirname(exe)), plist = join(contents, 'Info.plist')
    const field = async (key: string) => (await execute('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', plist], { timeout: 2000 })).stdout.trim()
    if (await field('CFBundleExecutable') !== basename(exe)) throw new Error('应用 CFBundleExecutable 不匹配')
    resolveMacHelperPrefix(contents, await field('CFBundleName'))
  }
  if (process.platform === 'linux') {
    const helper = await stat(join(dirname(exe), 'chrome-sandbox')).catch(() => null)
    const suid = Boolean(helper && helper.uid === 0 && (helper.mode & 0o7777) === 0o4755)
    const userns = await execute('unshare', ['-Ur', 'true'], { timeout: 2000 }).then(() => true, () => false)
    args.push(...linuxSwitches(process.getuid?.() === 0, userns, suid))
  }
  return { exe, args, env: shellEnvironment(userData, env), appDir }
}

// Run only after the new process owns the profile lock. Never follow framework directory links.
export async function pruneRuntimes(root: string, appDir: string) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^runtime-[a-f0-9]{24}$/.test(entry.name)) continue
    const dir = join(root, entry.name)
    if (appDir.startsWith(dir + sep)) continue
    await rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function linkRuntimeFile(source: string, dest: string, hardlink: typeof link) {
  try { await hardlink(source, dest) } catch (error) {
    if (!['EXDEV', 'EPERM', 'ENOTSUP', 'EMLINK', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
    await copyFile(source, dest, constants.COPYFILE_EXCL)
    const info = await stat(source)
    await utimes(dest, info.atime, info.mtime)
  }
}

// Never modify an existing link in place. Updates publish an entire new runtime atomically.
export async function prepareElectronShell(root: string, executable: string, mainSource: string, hardlink = link,
  kind: 'mirror' | 'bundle' | 'default' = 'mirror') {
  const mirror = kind === 'mirror', bundle = kind === 'bundle'
  const source = bundle ? dirname(dirname(executable)) : dirname(executable)
  const resources = bundle ? 'Resources' : 'resources'
  const binary = bundle ? join('MacOS', basename(executable)) : basename(executable)
  const directories = bundle ? ['Frameworks'] : []
  const files = mirror ? (await readdir(source, { withFileTypes: true }))
    .filter(entry => entry.isFile() && (/\.(dll|pak|so(?:\.\d+)*)$/i.test(entry.name) || coreFiles.includes(entry.name) || ['vk_swiftshader_icd.json', 'snapshot_blob.bin', 'chrome-sandbox', 'chrome_crashpad_handler'].includes(entry.name)))
    .map(entry => entry.name) : []
  if (mirror) {
    for (const file of coreFiles) if (!files.includes(file)) throw new Error('Orca runtime missing ' + file)
    for (const entry of await readdir(join(source, 'locales'), { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith('.pak')) files.push(join('locales', entry.name))
    }
    if (!files.some(file => dirname(file) === 'locales')) throw new Error('Orca locales unavailable')
    files.push(binary)
  } else if (bundle) {
    // Keep the executable's real path inside the new bundle. Only framework/resource directories may be symlinks.
    files.push(binary, 'Info.plist')
    if (existsSync(join(source, 'PkgInfo'))) files.push('PkgInfo')
    for (const entry of await readdir(join(source, resources), { withFileTypes: true })) {
      if (/^(app(?:\.asar(?:\.unpacked)?)?|app-update\.yml)$/i.test(entry.name)) continue
      const part = join(resources, entry.name)
      if (entry.isFile()) files.push(part)
      else if (entry.isDirectory()) directories.push(part)
    }
  }
  const main = await readFile(mainSource)
  const signature = createHash('sha256').update(source).update(main)
  const sources = new Map<string, { size: number; mtimeMs: number }>()
  for (const file of files.sort()) {
    const info = await stat(join(source, file), { bigint: true })
    signature.update([file, info.ino, info.size, info.mtimeNs].join(':'))
    sources.set(file, { size: Number(info.size), mtimeMs: Number(info.mtimeNs) / 1e6 })
  }
  const runtime = join(root, 'runtime-' + signature.digest('hex').slice(0, 24))
  const base = (dir: string) => bundle ? join(dir, 'OMTC.app', 'Contents') : dir
  const appDir = join(base(runtime), resources, 'app')
  const result = { appDir, exe: kind === 'default' ? executable : join(base(runtime), binary) }
  if (existsSync(runtime)) {
    const valid = await Promise.all(files.map(async file => {
      const expected = sources.get(file)!
      const actual = await stat(join(base(runtime), file)).catch(() => null)
      return actual && actual.size === expected.size && Math.abs(actual.mtimeMs - expected.mtimeMs) < 2
    }))
    const cached = await readFile(join(appDir, 'main.cjs')).catch(() => null)
    if (valid.every(Boolean) && cached?.equals(main) && existsSync(join(appDir, 'package.json')) &&
        !existsSync(join(dirname(appDir), 'app.asar')) && directories.every(dir => existsSync(join(base(runtime), dir)))) return result
    await rm(runtime, { recursive: true, force: true })
  }
  await mkdir(root, { recursive: true, mode: 0o700 })
  const staging = await mkdtemp(join(root, 'stage-'))
  try {
    const dest = base(staging)
    const app = join(dest, resources, 'app')
    await mkdir(app, { recursive: true, mode: 0o700 })
    if (mirror) await mkdir(join(dest, 'locales'))
    if (bundle) await mkdir(join(dest, 'MacOS'))
    for (const dir of directories) await symlink(join(source, dir), join(dest, dir), process.platform === 'win32' ? 'junction' : 'dir')
    for (const file of files) await linkRuntimeFile(join(source, file), join(dest, file), hardlink)
    await writeFile(join(app, 'package.json'), JSON.stringify({ name: 'omtc-shell', version: '1.0.0', main: 'main.cjs' }))
    await writeFile(join(app, 'main.cjs'), main)
    try { await rename(staging, runtime) } catch (error) {
      if (!existsSync(join(appDir, 'main.cjs')) || !existsSync(result.exe)) throw error
    }
    return result
  } finally { await rm(staging, { force: true, recursive: true }) }
}
