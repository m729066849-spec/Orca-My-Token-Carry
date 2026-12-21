import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { readJsonFile } from './plugin-data-paths.mjs'

export function writeHubFileAtomic(path, content) {
  mkdirSync(dirname(path), { recursive: true })
  const temporary = path + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, content, { mode: 0o600, flag: 'wx' })
    renameSync(temporary, path)
  } finally {
    try { unlinkSync(temporary) } catch {}
  }
}

export function migrateHubLedger(dataDir, legacyDir, ledgerPath = join(dataDir, 'mcp-hub-backup-ledger.json')) {
  if (!legacyDir || resolve(dataDir) === resolve(legacyDir)) return
  const legacyPath = join(legacyDir, 'mcp-hub-backup-ledger.json')
  const legacy = readJsonFile(legacyPath)
  const current = readJsonFile(ledgerPath)
  if (legacy?.state !== 'applied' || !Array.isArray(legacy.entries) || !legacy.entries.length) return
  if (existsSync(ledgerPath) && !(current?.state === 'native' && Array.isArray(current.entries) && current.entries.length === 0)) return
  writeHubFileAtomic(ledgerPath, readFileSync(legacyPath))
  renameSync(legacyPath, legacyPath + '.migrated.' + randomUUID())
}

export function isHubToken(value) {
  return typeof value === 'string' && /^[a-f0-9]{48}$/.test(value)
}

function tokenFromLedger(path) {
  const ledger = readJsonFile(path)
  if (ledger?.state !== 'applied' || !Array.isArray(ledger.entries)) return null
  for (const entry of ledger.entries) {
    if (typeof entry.configPath !== 'string') continue
    let content
    if (entry.format === 'toml') {
      try {
        const lines = readFileSync(entry.configPath, 'utf8').split(/\r?\n/)
        const names = ['[mcp_servers.' + entry.serverKey + ']', '[mcp_servers.' + JSON.stringify(entry.serverKey) + ']', "[mcp_servers.'" + entry.serverKey + "']"]
        let active = false
        content = ''
        for (const line of lines) {
          if (line.trim().startsWith('[')) active = names.includes(line.trim())
          if (active) content += line + '\n'
        }
      } catch { continue }
    } else {
      const config = readJsonFile(entry.configPath)
      const container = entry.jsonContainer === 'project' ? config?.projects?.[entry.projectKey] : config
      content = JSON.stringify(container?.mcpServers?.[entry.serverKey] ?? null)
    }
    const token = new RegExp('http://127[.]0[.]0[.]1:[0-9]+/mcp/([a-f0-9]{48})/').exec(content)?.[1]
    if (token) return token
  }
  return null
}

export function loadHubToken(dataDir, legacyDir = null, ledgerPath = join(dataDir, 'mcp-hub-backup-ledger.json'), lockPath = join(dataDir, 'mcp-hub.lock.json')) {
  const authPath = join(dataDir, 'mcp-hub-auth.json')
  const persisted = readJsonFile(authPath)?.capabilityToken
  if (isHubToken(persisted)) return persisted
  const directories = [...new Set([dataDir, legacyDir].filter(Boolean))]
  const tokens = [readJsonFile(lockPath)?.token, ...directories.map(dir => readJsonFile(join(dir, 'mcp-hub.lock.json'))?.token)]
  let capabilityToken = tokens.find(isHubToken)
  capabilityToken ||= tokenFromLedger(ledgerPath)
  for (const dir of directories) capabilityToken ||= tokenFromLedger(join(dir, 'mcp-hub-backup-ledger.json'))
  capabilityToken ||= randomBytes(24).toString('hex')
  mkdirSync(dataDir, { recursive: true })
  // Publish a complete file without replacing a concurrently published stable token.
  const temporary = authPath + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temporary, JSON.stringify({ capabilityToken }) + '\n', { mode: 0o600, flag: 'wx' })
    try { linkSync(temporary, authPath) } catch (error) {
      if (error.code !== 'EEXIST') throw error
      const winner = readJsonFile(authPath)?.capabilityToken
      if (isHubToken(winner)) capabilityToken = winner
      else {
        renameSync(temporary, authPath)
        return capabilityToken
      }
    }
  } finally {
    try { unlinkSync(temporary) } catch {}
  }
  return capabilityToken
}
