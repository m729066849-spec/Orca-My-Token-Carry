import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Readable } from 'node:stream'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { resolvePluginDataPaths } from './plugin-data-paths.mjs'
import { isHubToken, loadHubToken, migrateHubLedger } from './mcp-hub-state.mjs'
import { captureHubStderr, createHubLogger, HUB_LOG_MAX_BYTES, redactHubLog } from './mcp-hub-log.mjs'

const pluginId = 'token-dispatch-console'
const token = 'a'.repeat(48)
const ledgerEntry = {
  client: 'codex', scope: 'user', configPath: 'client-config.json', format: 'json',
  serverKey: 'remote', existed: true, originalJsonValue: { command: 'npx', args: ['server'] },
  originalTomlBlock: null, patchedSha256: 'original-hash', updatedAt: 10
}

test('plugin data resolution stays in an explicit isolated user-data root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-data-paths-'))
  try {
    const data = join(root, 'orca')
    const local = join(data, 'plugins-data', 'local.' + pluginId)
    await mkdir(local, { recursive: true })
    await writeFile(join(local, 'storage.json'), '{}')
    const resolved = resolvePluginDataPaths({
      modulePath: join(root, 'workspace', 'src', 'plugin-data-paths.mjs'),
      pluginId, env: { ORCA_USER_DATA_PATH: data }
    })
    assert.equal(resolved.pluginKey, 'local.' + pluginId)
    assert.equal(resolved.dataDir, local)
    const explicit = resolvePluginDataPaths({
      modulePath: join(root, 'workspace', 'src', 'plugin-data-paths.mjs'),
      pluginId, dataDir: join(root, 'explicit'), env: {}
    })
    assert.equal(explicit.dataDir, join(root, 'explicit'))
    assert.equal(explicit.legacyDir, null)
    const installed = resolvePluginDataPaths({
      modulePath: join(data, 'plugins', 'publisher.' + pluginId, 'current', 'src', 'worker.js'),
      pluginId, env: { ORCA_USER_DATA_PATH: data }
    })
    assert.equal(installed.pluginKey, 'publisher.' + pluginId)
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }) }
})

test('stable token imports validated locks and applied ledger configuration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-hub-token-'))
  const dataDir = join(root, 'plugins-data', 'local.' + pluginId)
  const legacyDir = join(root, 'plugins-data', pluginId)
  try {
    await mkdir(dataDir, { recursive: true })
    await mkdir(legacyDir, { recursive: true })
    const legacyToken = 'b'.repeat(48)
    await writeFile(join(dataDir, 'mcp-hub.lock.json'), JSON.stringify({ token: 'invalid' }))
    await writeFile(join(legacyDir, 'mcp-hub.lock.json'), JSON.stringify({ token: legacyToken }))
    assert.equal(loadHubToken(dataDir, legacyDir), legacyToken)
    assert.deepEqual(JSON.parse(await readFile(join(dataDir, 'mcp-hub-auth.json'), 'utf8')), { capabilityToken: legacyToken })
    await writeFile(join(dataDir, 'mcp-hub.lock.json'), JSON.stringify({ token }))
    assert.equal(loadHubToken(dataDir, legacyDir), legacyToken)

    const fresh = join(root, 'fresh')
    await mkdir(fresh, { recursive: true })
    const configPath = join(root, 'client-config.json')
    await writeFile(configPath, JSON.stringify({ mcpServers: { remote: { url: `http://127.0.0.1:18971/mcp/${token}/remote` } } }))
    await writeFile(join(fresh, 'mcp-hub-backup-ledger.json'), JSON.stringify({ state: 'applied', entries: [{ ...ledgerEntry, configPath }] }))
    assert.equal(loadHubToken(fresh), token)
    assert.equal(isHubToken(token), true)
    assert.equal(isHubToken(token.toUpperCase()), false)
    const invalid = join(root, 'invalid')
    await mkdir(invalid, { recursive: true })
    await writeFile(join(invalid, 'mcp-hub-auth.json'), '{broken')
    assert.equal(isHubToken(loadHubToken(invalid)), true)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('applied legacy ledger migrates byte-for-byte and protects canonical applied data', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-hub-ledger-'))
  const dataDir = join(root, 'plugins-data', 'local.' + pluginId)
  const legacyDir = join(root, 'plugins-data', pluginId)
  try {
    await mkdir(dataDir, { recursive: true })
    await mkdir(legacyDir, { recursive: true })
    const ledgerPath = join(dataDir, 'mcp-hub-backup-ledger.json')
    const legacyPath = join(legacyDir, 'mcp-hub-backup-ledger.json')
    const original = Buffer.from(JSON.stringify({ version: 1, state: 'applied', port: 18971, entries: [ledgerEntry] }, null, 2) + '\n')
    await writeFile(legacyPath, original)
    await writeFile(ledgerPath, JSON.stringify({ version: 1, state: 'native', entries: [] }))
    migrateHubLedger(dataDir, legacyDir, ledgerPath)
    assert.deepEqual(await readFile(ledgerPath), original)
    assert.equal((await readdir(legacyDir)).some(name => name.startsWith('mcp-hub-backup-ledger.json.migrated.')), true)
    const canonical = JSON.stringify({ version: 1, state: 'applied', entries: [{ ...ledgerEntry, serverKey: 'canonical' }] })
    await writeFile(ledgerPath, canonical)
    await writeFile(legacyPath, original)
    migrateHubLedger(dataDir, legacyDir, ledgerPath)
    assert.equal(await readFile(ledgerPath, 'utf8'), canonical)
    assert.equal(await readFile(legacyPath, 'utf8'), original.toString())
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('hub log redacts secrets, limits stderr volume and rotates bounded files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-hub-log-'))
  const logPath = join(root, 'mcp-hub.log')
  try {
    const log = createHubLogger(logPath, [token, 'admin-secret'])
    log(`token=${token} admin-secret Bearer leaked /mcp/${token}/server api_key=secret-value x-omtc-admin-token: leaked-value`)
    const contents = await readFile(logPath, 'utf8')
    for (const secret of [token, 'admin-secret', 'secret-value', 'leaked-value']) assert.equal(contents.includes(secret), false)
    assert.equal(redactHubLog('https://user:password@example.invalid/?api_key=secret').includes('password'), false)
    const stderr = Readable.from([`${token}\n`, ...Array.from({ length: 40 }, (_, index) => `line ${index}\n`)])
    const completed = once(stderr, 'close')
    captureHubStderr(stderr, log, 'fixture')
    await completed
    const beforeRotate = await readFile(logPath, 'utf8')
    assert.equal(beforeRotate.includes(token), false)
    assert.equal((beforeRotate.match(/fixture stderr line/g) ?? []).length <= 20, true)
    await writeFile(logPath, 'x'.repeat(HUB_LOG_MAX_BYTES - 16))
    log('tail-entry')
    const current = await readFile(logPath, 'utf8')
    assert.equal(current.includes('tail-entry'), true)
    assert.equal((await readdir(root)).some(name => name === 'mcp-hub.log.1'), true)
    assert.equal(Buffer.byteLength(current) <= HUB_LOG_MAX_BYTES + 9000, true)
    assert.equal(redactHubLog(`Bearer ${token}`).includes(token), false)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('public health is minimal and preserves origin and preflight rejection', async () => {
  const { createMcpHubServer } = await import('../mcp/omtc-mcp-hub.mjs')
  const hub = createMcpHubServer({ port: 0, token, adminToken: 'admin-secret' })
  try {
    const { port } = await hub.start()
    const base = `http://127.0.0.1:${port}`
    const response = await fetch(base + '/health')
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type') ?? '', /application\/json/i)
    assert.deepEqual(await response.json(), { ok: true, pid: process.pid, port })
    assert.equal((await fetch(base + '/health', { headers: { Origin: 'https://example.invalid' } })).status, 403)
    assert.equal((await fetch(base + '/health', { method: 'OPTIONS' })).status, 403)
    assert.equal((await fetch(base + '/internal/health')).status, 401)
  } finally { await hub.close() }
})

test('closed logger ignores late stderr and never recreates its removed directory', async () => {
  const root = await mkdtemp(join(tmpdir(), 'omtc-hub-log-close-'))
  const logPath = join(root, 'canonical', 'mcp-hub.log')
  const stderr = new PassThrough()
  const log = createHubLogger(logPath)
  try {
    log('before close')
    captureHubStderr(stderr, log, 'fixture')
    stderr.write('buffered before close')
    log.close()
    log.close()
    await rm(join(root, 'canonical'), { recursive: true })
    // A closed logger must return before even coercing its argument.
    log({ toString() { throw new Error('closed logger evaluated a message') } })
    const ended = once(stderr, 'end')
    stderr.end(' and flushed after close\nlast partial line')
    await ended
    await delay(20)
    assert.equal(existsSync(join(root, 'canonical')), false)
  } finally {
    log.close()
    stderr.destroy()
    await rm(root, { recursive: true, force: true })
  }
  assert.equal(existsSync(root), false)
})

test('a client URL remains valid across a clean Hub restart', async () => {
  const { createMcpHubServer } = await import('../mcp/omtc-mcp-hub.mjs')
  const root = await mkdtemp(join(tmpdir(), 'omtc-hub-restart-'))
  const dataDir = join(root, 'canonical')
  const script = join(root, 'mock-server.mjs')
  const scriptBody = [
    "import { createInterface } from 'node:readline'",
    "setInterval(() => process.stderr.write('fixture active' + String.fromCharCode(10)), 5)",
    "createInterface({ input: process.stdin }).on('line', line => {",
    "  const message = JSON.parse(line)",
    "  if (message.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-11-25', capabilities: {}, serverInfo: { name: 'mock', version: '1' } } }) + String.fromCharCode(10))",
    "})",
    ''
  ].join('\n')
  await writeFile(script, scriptBody)
  try {
    const stable = loadHubToken(dataDir)
    const portHub = createMcpHubServer({ port: 0, token: stable, adminToken: 'c'.repeat(48), servers: [{ id: 'remote', command: process.execPath, args: [script], enabled: true }], idleCheckIntervalMs: 600000 })
    const port = (await portHub.start()).port
    const savedUrl = `http://127.0.0.1:${port}/mcp/${stable}/remote`
    await portHub.close()
    const makeHub = () => createMcpHubServer({ port, dataDir, adminToken: 'c'.repeat(48), servers: [{ id: 'remote', command: process.execPath, args: [script], enabled: true }], idleCheckIntervalMs: 600000 })
    for (let run = 0; run < 2; run++) {
      const hub = makeHub()
      let childPid
      try {
        await hub.start()
        const get = await fetch(savedUrl)
        assert.equal(get.status, 200)
        await get.body?.cancel()
        const post = await fetch(savedUrl, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: run + 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } } })
        })
        assert.equal(post.status, 200)
        childPid = hub.getSnapshot().servers[0].pid
        assert.ok(childPid > 0)
        // Removal detaches a child from the pool before its asynchronous exit.
        if (run === 1) hub.syncPool([])
      } finally { await hub.close() }
      assert.throws(() => process.kill(childPid, 0), { code: 'ESRCH' })
    }
    assert.equal(loadHubToken(dataDir), stable)
  } finally { await rm(root, { recursive: true, force: true }) }
  await delay(50)
  assert.equal(existsSync(root), false)
})
