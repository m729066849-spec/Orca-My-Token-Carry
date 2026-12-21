import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export function readJsonFile(path) {
  try { return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')) } catch { return null }
}

export function resolvePluginDataPaths(options = {}) {
  const env = options.env ?? process.env
  const modulePath = options.modulePath instanceof URL ? fileURLToPath(options.modulePath) : options.modulePath ?? fileURLToPath(import.meta.url)
  let runtimePath = modulePath
  try { runtimePath = realpathSync(modulePath) } catch {}
  const installedKey = new RegExp('(?:^|/)plugins/([^/]+)/(?:current|[a-f0-9]{64})(?:/|$)', 'i')
    .exec(runtimePath.replace(/\\/g, '/'))?.[1]
  const pluginId = options.pluginId ?? readJsonFile(join(dirname(modulePath), '..', 'orca-plugin.json'))?.id ?? 'token-dispatch-console'
  const userDataDir = env.ORCA_USER_DATA_PATH?.trim() || join(env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'orca')
  let pluginKey = env.ORCA_PLUGIN_KEY?.trim() || installedKey
  if (!pluginKey && options.scan !== false && !options.dataDir && !options.storagePath) {
    const candidates = new Map()
    for (const folder of ['plugins', 'plugins-data']) {
      let entries = []
      try { entries = readdirSync(join(userDataDir, folder), { withFileTypes: true }) } catch {}
      for (const entry of entries) {
        if (!entry.isDirectory()) continue
        if (entry.name === pluginId) continue
        const root = join(userDataDir, folder, entry.name)
        const hasStorage = existsSync(join(userDataDir, 'plugins-data', entry.name, 'storage.json'))
        let manifest = folder === 'plugins' ? readJsonFile(join(root, 'current', 'orca-plugin.json')) : null
        if (!manifest && folder === 'plugins') {
          try {
            const hash = readFileSync(join(root, 'current'), 'utf8').trim()
            if (/^[a-f0-9]{64}$/.test(hash)) manifest = readJsonFile(join(root, hash, 'orca-plugin.json'))
          } catch {}
        }
        if (manifest?.id === pluginId || (folder === 'plugins-data' && hasStorage && entry.name.endsWith('.' + pluginId))) {
          candidates.set(entry.name, { key: entry.name, local: entry.name === 'local.' + pluginId, hasStorage })
        }
      }
    }
    pluginKey = [...candidates.values()].sort((a, b) => Number(b.local) - Number(a.local) ||
      Number(b.hasStorage) - Number(a.hasStorage) || a.key.localeCompare(b.key))[0]?.key
  }
  pluginKey ||= 'local.' + pluginId
  const dataDir = options.dataDir?.trim() || (options.storagePath ? dirname(options.storagePath) : join(userDataDir, 'plugins-data', pluginKey))
  // Explicit directories only permit sibling migration inside their own plugins-data tree.
  const legacyDir = dirname(dataDir).replace(/\\/g, '/').endsWith('/plugins-data')
    ? join(dirname(dataDir), pluginId) : null
  return { pluginId, pluginKey, userDataDir, dataDir, legacyDir, storagePath: options.storagePath || join(dataDir, 'storage.json') }
}
