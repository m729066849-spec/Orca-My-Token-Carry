import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canonicalJson, createHello, deriveChannel, payloadFingerprint, validateReady } from './bot-share-crypto.ts'
import { BotShareStore } from './bot-share-store.ts'

test('canonical JSON preserves arrays and null while sorting object keys', () => {
  const value = { z: [2, null, { y: 1, x: undefined }], a: 'text', skip: undefined }
  assert.equal(canonicalJson(value), '{"a":"text","z":[2,null,{"y":1}]}')
  assert.equal(payloadFingerprint(value), createHash('sha256').update(canonicalJson(value)).digest('hex'))
})

test('E2EE v2 host and client derive matching authenticated channels', () => {
  const client = createHello()
  const host = generateKeyPairSync('x25519')
  const ready = {
    type: 'e2ee_ready', v: 2,
    desktopPublicKeyB64: Buffer.from(host.publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64'),
    clientNonceB64: client.hello.clientNonceB64,
    desktopNonceB64: Buffer.alloc(32, 19).toString('base64'),
    selection: { framing: 2, payloadKinds: ['text', 'binary'], cipher: 'aes-256-gcm' },
    context: { protocol: 'orca-mobile-e2ee', initiator: 'mobile', responder: 'desktop', transport: 'direct' }
  }
  const bytes = validateReady(client.hello, ready, ready.desktopPublicKeyB64)
  const clientChannel = deriveChannel(client.privateKey, bytes)
  const hostChannel = deriveChannel(host.privateKey, bytes, 'host')
  assert.equal(clientChannel.transcriptHashB64, hostChannel.transcriptHashB64)
  const authReply = JSON.parse(hostChannel.openText(clientChannel.sealText(JSON.stringify({ type: 'e2ee_auth', v: 2 }))))
  const authenticated = { type: 'e2ee_authenticated', v: 2, transcriptHashB64: clientChannel.transcriptHashB64 }
  assert.equal(clientChannel.authenticated(authenticated), true)
  assert.equal(JSON.parse(clientChannel.openText(hostChannel.sealText(JSON.stringify(authenticated)))).type, 'e2ee_authenticated')
  assert.deepEqual(authReply, { type: 'e2ee_auth', v: 2 })
})

test('visitors persist token hashes and allocate isolated sessions in sequence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-bot-share-'))
  try {
    const store = new BotShareStore(dir)
    const { visitor, token } = await store.createVisitor('bot-one', 'test')
    assert.notEqual((JSON.parse(await readFile(join(dir, 'bot-share-state.json'), 'utf8'))).visitors[0].tokenHash, token)
    assert.equal((await store.authenticate(token, 'bot-one'))?.id, visitor.id)
    let allocations = 0
    const [first, second] = await Promise.all([
      store.allocateSession(visitor.id, 'bot-one', async () => { allocations++; await Promise.resolve(); return 'session-one' }),
      store.allocateSession(visitor.id, 'bot-one', async () => { allocations++; return 'session-two' })
    ])
    assert.equal(allocations, 2)
    assert.equal(first.session?.sessionId, 'session-one')
    assert.equal(second.session?.sessionId, 'session-two')
    assert.equal((await store.findSession(visitor.id, 'session-one'))?.botId, 'bot-one')
    assert.equal(await store.revokeVisitor(visitor.id), true)
    assert.equal(await store.authenticate(token, 'bot-one'), undefined)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('share HTTP session cookies and chat allocation stay visitor scoped', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-bot-share-http-'))
  const store = new BotShareStore(dir)
  const created = await store.createVisitor('bot-one', 'http-test')
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const connection = {
    ready: true,
    request: async (method: string, params: Record<string, unknown> = {}) => {
      calls.push({ method, params })
      if (method === 'bots.session.start') return { sessionId: 'chat-one' }
      if (method === 'agentSession.history') return { page: { fence: 1 }, items: [] }
      return { ok: true }
    }
  }
  const { BotShareServer } = await import('./bot-share-server.ts')
  const server = new BotShareServer({ port: 0, lan: false, origin: '', store, connection: connection as never, botId: 'bot-one' })
  try {
    await server.listen()
    const address = server.address() as { port: number }
    const base = 'http://127.0.0.1:' + address.port + '/share/api'
    const wrongOrigin = await fetch(base + '/login', { method: 'POST', headers: { Origin: 'https://outside.invalid', 'Content-Type': 'application/json' }, body: JSON.stringify({ token: created.token }) })
    assert.equal(wrongOrigin.status, 403)
    const login = await fetch(base + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: created.token }) })
    assert.equal(login.status, 200)
    const cookie = login.headers.get('set-cookie')!.split(';', 1)[0]!
    assert.match(login.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict; Path=\/share/)
    const allocated = await fetch(base + '/sessions', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' })
    assert.equal(allocated.status, 201)
    const denied = await fetch(base + '/sessions/other/send', { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'hello' }) })
    assert.equal(denied.status, 404)
    assert.equal(calls.some(call => call.method === 'bots.session.start' && call.params.botId === 'bot-one'), true)
  } finally {
    await server.close()
    await rm(dir, { recursive: true, force: true })
  }
})
