import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { get, request } from 'node:http'
import { EventEmitter } from 'node:events'
import { canonicalJson, createHello, deriveChannel, payloadFingerprint, validateReady, hsalsa20, encodeTranscript, agentSessionPayloadFingerprint } from './bot-share-crypto.ts'
import { BotShareStore } from './bot-share-store.ts'
import { BotShareServer, type BotShareServerOptions } from './bot-share-server.ts'
import { BotShareStream } from './bot-share-stream.ts'
import { messageBody, ownerCommentFields, questionFirstLinePlain } from './bot-share-input.ts'
import { botShareSettingKeys, botShareSettingOverrides, createBotShareController, pickBotShareSettings } from './bot-share-controller.ts'
import { projectBotList } from './bot-share-host.ts'
import { BotShareWs } from './bot-share-ws.ts'

test('HSalsa20 matches the fixed NaCl shared key and public X25519 vector', () => {
  const raw = Buffer.from('4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742', 'hex')
  const expected = '1b27556473e985d462cd51197a9a46c76009549eac6474f206c4ee0844f68389'
  assert.equal(hsalsa20(raw).toString('hex'), expected)
  const privateKey = createPrivateKey({ key: Buffer.from('302e020100300506032b656e0422042077076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a', 'hex'), type: 'pkcs8', format: 'der' })
  const publicKey = createPublicKey({ key: Buffer.from('302a300506032b656e032100de9edb7d7b7dc1b4d35b61c2ece435373f8343c85b78674dadfc7e146f882b4f', 'hex'), type: 'spki', format: 'der' })
  const shared = diffieHellman({ privateKey, publicKey })
  assert.deepEqual(shared, raw)
  assert.equal(hsalsa20(shared).toString('hex'), expected)
  assert.throws(() => hsalsa20(Buffer.alloc(31)))
})

test('agent session canonical JSON fingerprint matches its independent fixed vector', () => {
  assert.equal(agentSessionPayloadFingerprint('agentSession.send', 'sid', { body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'hi' }] } }),
    'd82682107cb9d60416c77a045bcd6629d352efba76cb78713435104a68887fa5')
})

function channelPair() {
  const client = createHello()
  const host = generateKeyPairSync('x25519')
  const ready = {
    type: 'e2ee_ready', v: 2,
    desktopPublicKeyB64: Buffer.from(host.publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64'),
    clientNonceB64: client.hello.clientNonceB64, desktopNonceB64: Buffer.alloc(32, 19).toString('base64'),
    selection: { framing: 2, payloadKinds: ['text', 'binary'], cipher: 'aes-256-gcm' },
    context: { protocol: 'orca-mobile-e2ee', initiator: 'mobile', responder: 'desktop', transport: 'direct' }
  }
  const bytes = validateReady(client.hello, ready, ready.desktopPublicKeyB64)
  return { client, ready, bytes, outgoing: deriveChannel(client.privateKey, bytes), incoming: deriveChannel(host.privateKey, bytes, 'host') }
}

test('AES-256-GCM rejects modified payload, tag, IV, reordered counters and replay', () => {
  const { client, ready, outgoing, incoming } = channelPair()
  assert.throws(() => validateReady(client.hello, ready, Buffer.alloc(32).toString('base64')), /Host public key changed/)
  const good = outgoing.sealText('message')
  for (const offset of [28, 12, 0, 11]) {
    const modified = Buffer.from(good, 'base64')
    modified[offset] = modified[offset]! ^ 1
    assert.throws(() => incoming.openText(modified.toString('base64')))
  }
  const next = outgoing.sealText('second')
  assert.throws(() => incoming.openText(next), /counter/)
  assert.equal(incoming.openText(good), 'message')
  assert.throws(() => incoming.openText(good), /counter/)
  assert.equal(incoming.openText(next), 'second')
  assert.equal(outgoing.openText(incoming.sealText('response')), 'response')
})

test('transcript encodes the specified 26 fields in byte order including empty relay ids', () => {
  const bytes = { clientKey: Buffer.alloc(32, 1), clientNonce: Buffer.alloc(32, 2), desktopKey: Buffer.alloc(32, 3), desktopNonce: Buffer.alloc(32, 4) }
  const transcript = encodeTranscript(bytes)
  let offset = 0
  const read = () => {
    const length = transcript.readUInt32BE(offset)
    offset += 4
    const value = transcript.subarray(offset, offset + length)
    offset += length
    return value
  }
  const fields: Array<[string, Buffer]> = []
  while (offset < transcript.length) fields.push([read().toString(), read()])
  assert.deepEqual(fields.map(([name]) => name), [
    'domain', 'mobile-to-desktop.type', 'mobile-to-desktop.version', 'mobile-to-desktop.client-public-key',
    'mobile-to-desktop.client-nonce', 'mobile-to-desktop.capabilities.framing', 'mobile-to-desktop.capabilities.payload-kinds',
    'mobile-to-desktop.capabilities.ciphers', 'mobile-to-desktop.context.protocol', 'mobile-to-desktop.context.initiator',
    'mobile-to-desktop.context.responder', 'mobile-to-desktop.context.transport', 'mobile-to-desktop.context.relay-host-id',
    'desktop-to-mobile.type', 'desktop-to-mobile.version', 'desktop-to-mobile.desktop-public-key', 'desktop-to-mobile.client-nonce-echo',
    'desktop-to-mobile.desktop-nonce', 'desktop-to-mobile.selection.framing', 'desktop-to-mobile.selection.payload-kinds',
    'desktop-to-mobile.selection.cipher', 'desktop-to-mobile.context.protocol', 'desktop-to-mobile.context.initiator',
    'desktop-to-mobile.context.responder', 'desktop-to-mobile.context.transport', 'desktop-to-mobile.context.relay-host-id'
  ])
  assert.equal(fields[12]![1].length, 0)
  assert.equal(fields[25]![1].length, 0)
  assert.deepEqual(fields[3]![1], bytes.clientKey)
  assert.deepEqual(fields[15]![1], bytes.desktopKey)
  assert.deepEqual(fields[16]![1], bytes.clientNonce)
  assert.equal(fields[5]![1].toString('hex'), '0000000100000002')
  assert.equal(fields[6]![1].toString('hex'), '0000000200000004746578740000000662696e617279')
  assert.equal(fields[7]![1].toString('hex'), '000000010000000b6165732d3235362d67636d')
  assert.equal(fields[18]![1].toString('hex'), '00000002')
  assert.equal(fields[20]![1].toString(), 'aes-256-gcm')
})

type RpcCall = { method: string; params: Record<string, unknown>; signal?: AbortSignal; stream?: (value: unknown) => void }
class MockConnection extends EventEmitter {
  ready = true
  calls: RpcCall[] = []
  allocations = 0
  uploads = 0
  bots: Array<Record<string, unknown>> = [{ id: 'bot-one', name: 'Mock Bot', agent: 'codex', paused: false, secret: 'hidden' }]
  item: Record<string, unknown> = { chat: { id: 'chat-one' } }
  modelsFail = false
  optionsModels: unknown = ['fallback']
  async connect() {}
  close() { this.ready = false }
  async request(method: string, params: Record<string, unknown> = {}, options: { signal?: AbortSignal; stream?: (value: unknown) => void } = {}): Promise<unknown> {
    this.calls.push({ method, params, ...options })
    if (method === 'bots.list') {
      if (this.modelsFail) throw new Error('Offline mock')
      return { bots: this.bots }
    }
    if (method === 'bots.session.start') return { sessionId: ++this.allocations === 1 ? 'chat-one' : 'chat-' + this.allocations }
    if (method === 'agentSession.history') return { page: { fence: 7, items: [] } }
    if (method === 'agentSession.options') return { models: this.optionsModels }
    if (method === 'agentSession.modelCatalog') return { models: ['model-one'] }
    if (method === 'bots.items.owner.show') return { item: this.item }
    if (method === 'agentSessionAttachment.uploadStart') return { uploadId: ++this.uploads === 1 ? 'upload-one' : 'upload-' + this.uploads }
    if (method === 'agentSessionAttachment.uploadCommit') return { path: '/mock/committed.png', name: 'image.png', byteLength: 1 }
    if (method === 'agentSession.subscribe') {
      const frame = { type: 'snapshot', sessionId: params.sessionId, page: { epoch: 'epoch-one', liveCursor: { epoch: 'epoch-one', sequence: 1 }, items: [] } }
      options.stream?.(frame)
      return frame
    }
    if (method === 'runtime.clientEvents.subscribe') {
      options.stream?.({ type: 'ready', subscriptionId: 'mock-events' })
      return { type: 'ready' }
    }
    return { ok: true }
  }
}

async function httpFixture(t: TestContext, overrides: Partial<BotShareServerOptions> = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-share-test-'))
  const store = new BotShareStore(dir)
  const created = await store.createVisitor('bot-one', 'test')
  const connection = new MockConnection()
  const server = new BotShareServer({ port: 0, lan: false, origin: '', store, connection: connection as never, botId: 'bot-one', ...overrides })
  t.after(async () => { await server.close(); await rm(dir, { force: true, recursive: true }) })
  await server.listen()
  const port = (server.address() as { port: number }).port
  const base = 'http://127.0.0.1:' + port
  const login = async (token: string) => {
    const response = await fetch(base + '/share/api/login', { method: 'POST', body: JSON.stringify({ token }) })
    assert.equal(response.status, 200)
    return response.headers.get('set-cookie')!.split(';', 1)[0]!
  }
  const cookie = await login(created.token)
  const api = (path: string, body?: unknown, sessionCookie = cookie) => fetch(base + '/share/api' + path, {
    headers: { Cookie: sessionCookie, 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })
  })
  assert.equal((await api('/sessions', {})).status, 201)
  return { dir, store, created, connection, server, base, port, cookie, login, api }
}

function lastCall(connection: MockConnection, method: string) {
  return connection.calls.filter(call => call.method === method).at(-1)!
}

test('visitor Bot list exposes only the configured Bot and public fields', async t => {
  const f = await httpFixture(t)
  f.connection.bots.push({ id: 'another-bot', name: 'Unshared' })
  const listed = await f.api('/bots')
  assert.equal(listed.status, 200)
  assert.deepEqual(await listed.json(), { bots: [{ id: 'bot-one', name: 'Mock Bot', agent: 'codex', paused: false }] })

  f.connection.bots[0] = { id: 'bot-one', agent: '', chatAgent: 'claude', paused: true, options: { private: true } }
  assert.deepEqual(await (await f.api('/bots')).json(), { bots: [{ id: 'bot-one', name: 'bot-one', agent: 'claude', paused: true }] })
  f.connection.bots[0] = { id: 'bot-one', paused: 'true' }
  assert.deepEqual(await (await f.api('/bots')).json(), { bots: [{ id: 'bot-one', name: 'bot-one', agent: '', paused: false }] })
  f.connection.bots.shift()
  assert.deepEqual(await (await f.api('/bots')).json(), { bots: [] })
})

test('history, model catalog, send, cancel and options use strict wire parameters', async t => {
  const f = await httpFixture(t)
  assert.equal((await f.api('/sessions/chat-one/history')).status, 200)
  assert.deepEqual(lastCall(f.connection, 'agentSession.history').params, { sessionId: 'chat-one', direction: 'tail', limit: 50 })
  const cursor = { epoch: 'epoch-one', sequence: 4 }
  assert.equal((await f.api('/sessions/chat-one/history?cursor=' + encodeURIComponent(JSON.stringify(cursor)) + '&limit=13')).status, 200)
  assert.deepEqual(lastCall(f.connection, 'agentSession.history').params, { sessionId: 'chat-one', direction: 'before', limit: 13, cursor })
  for (const query of ['cursor=bad', 'cursor=null', 'cursor=%7B%7D', 'limit=0', 'limit=201', 'limit=1.5']) assert.equal((await f.api('/sessions/chat-one/history?' + query)).status, 400)
  assert.equal((await f.api('/sessions/chat-one/models')).status, 200)
  assert.deepEqual(lastCall(f.connection, 'agentSession.modelCatalog').params, { agent: 'codex', sessionId: 'chat-one' })
  await f.api('/sessions/chat-one/models')
  assert.equal(f.connection.calls.filter(call => call.method === 'bots.list').length, 1)
  for (const queue of [undefined, true]) {
    assert.equal((await f.api('/sessions/chat-one/send', { text: 'hi', ...(queue ? { queue } : {}) })).status, 200)
    const sent = lastCall(f.connection, 'agentSession.send').params
    const envelope = sent.envelope as Record<string, unknown>
    const fields = { body: sent.body, ...(queue ? { delivery: 'queue-if-active' } : {}) }
    assert.deepEqual(sent, { envelope, ...fields })
    assert.equal(envelope.payloadFingerprint, agentSessionPayloadFingerprint('agentSession.send', 'chat-one', fields))
    assert.equal(envelope.expectedRuntimeFence, 7)
    assert.deepEqual(lastCall(f.connection, 'agentSession.history').params, { sessionId: 'chat-one', direction: 'tail', limit: 1 })
  }
  assert.equal((await f.api('/sessions/chat-one/cancel', {})).status, 200)
  assert.deepEqual(lastCall(f.connection, 'agentSession.history').params, { sessionId: 'chat-one', direction: 'tail', limit: 1 })
  assert.equal((await f.api('/sessions/chat-one/options', { options: { model: 'm', effort: 'high', fastMode: true } })).status, 200)
  assert.deepEqual(f.connection.calls.filter(call => call.method === 'agentSession.setOption').map(call => [call.params.key, call.params.value]), [['model', 'm'], ['effort', 'high'], ['fastMode', 'true']])
  const before = f.connection.calls.length
  for (const key of ['permissionMode', 'unknown']) assert.equal((await f.api('/sessions/chat-one/options', { options: { [key]: 'full-access' } })).status, 400)
  assert.equal(f.connection.calls.length, before)
})

test('model catalog resolves chatAgent and falls back without an incomplete RPC', async t => {
  const f = await httpFixture(t)
  f.connection.bots = []
  const response = await f.api('/sessions/chat-one/models')
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { models: ['fallback'] })
  assert.equal(f.connection.calls.some(call => call.method === 'agentSession.modelCatalog'), false)
  f.connection.optionsModels = undefined
  assert.equal((await f.api('/sessions/chat-one/models')).status, 502)
  f.connection.modelsFail = true
  f.server.onReady()
  assert.equal((await f.api('/sessions/chat-one/models')).status, 502)
  f.connection.modelsFail = false
  f.server.onReady()
  f.connection.bots = [{ id: 'bot-one', name: 'Bot', chatAgent: 'claude' }]
  await f.api('/sessions/chat-one/models')
  assert.deepEqual(lastCall(f.connection, 'agentSession.modelCatalog').params, { sessionId: 'chat-one', agent: 'claude' })
})

test('message body enforces UTF-8 total size, block count and committed visitor uploads', async t => {
  assert.throws(() => messageBody({ text: 'a'.repeat(262144) }, new Map()), /large/)
  assert.throws(() => messageBody({ text: '字'.repeat(90000) }, new Map()), /large/)
  assert.throws(() => messageBody({ body: { kind: 'message', role: 'user', blocks: Array.from({ length: 65 }, () => ({ type: 'text', text: 'a' })) } }, new Map()))
  const f = await httpFixture(t)
  assert.equal((await f.api('/sessions/chat-one/send', { text: 'hello', images: ['upload-one'] })).status, 403)
  assert.equal((await f.api('/sessions/chat-one/uploads/start', { name: 'image.png', byteLength: 1 })).status, 201)
  assert.equal((await f.api('/sessions/chat-one/send', { text: 'hello', images: ['upload-one'] })).status, 403)
  await f.api('/sessions/chat-one/uploads/upload-one/append', { contentBase64: 'YQ==', offset: 0 })
  assert.equal((await f.api('/sessions/chat-one/uploads/upload-one/commit', {})).status, 200)
  assert.equal((await f.api('/sessions/chat-one/send', { text: 'hello', images: ['upload-one'] })).status, 200)
  assert.deepEqual((lastCall(f.connection, 'agentSession.send').params.body as { blocks: unknown[] }).blocks[1], { type: 'image-ref', path: '/mock/committed.png' })
  const second = await f.store.createVisitor('bot-one', 'other')
  const cookie = await f.login(second.token)
  await f.api('/sessions', {}, cookie)
  assert.equal((await f.api('/sessions/chat-2/send', { text: 'hello', images: ['upload-one'] }, cookie)).status, 403)
  assert.equal((await f.api('/sessions/chat-one/send', { body: { kind: 'message', role: 'user', blocks: [{ type: 'image-ref', path: '/mock/committed.png' }] } })).status, 400)
})

test('starting an upload expires only buffers older than 30 minutes', async t => {
  const f = await httpFixture(t)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const base = '/sessions/chat-one/uploads/'
  const input = { name: 'image.png', byteLength: 1 }
  assert.equal((await f.api(base + 'start', input)).status, 201)
  t.mock.timers.tick(1)
  assert.equal((await f.api(base + 'start', input)).status, 201)
  t.mock.timers.tick(30 * 60 * 1000)
  assert.equal((await f.api(base + 'start', input)).status, 201)

  const chunk = { contentBase64: 'YQ==', offset: 0 }
  assert.equal((await f.api(base + 'upload-one/append', chunk)).status, 400)
  assert.equal((await f.api(base + 'upload-2/append', chunk)).status, 200)
  assert.equal((await f.api(base + 'upload-3/append', chunk)).status, 200)
})

test('owner decision comments format single and multiple questions and enforce chat ownership', async t => {
  assert.equal(questionFirstLinePlain('## - **[Choose](https://example.test)** _one_ and ' + String.fromCharCode(96) + 'code' + String.fromCharCode(96) + '\nsecond'), 'Choose one and code')
  assert.equal(questionFirstLinePlain('1. __Title__\nignored'), 'Title')
  const first = { question: '# **First**\nextra', replies: [{ label: 'A' }, { label: 'B' }], multi: true }
  const second = { question: '- [Second](https://example.test)', replies: [{ label: 'C' }] }
  const single = { question: { eventId: 'e-one', decisions: [first] } }
  assert.deepEqual(ownerCommentFields({ answers: [{ questionIndex: 0, labels: ['A', 'B'], other: 'custom' }] }, single), { text: 'A, B, custom', questionId: 'e-one' })
  assert.deepEqual(ownerCommentFields({ answers: [{ questionIndex: 0, other: 'custom' }] }, single), { text: 'custom', questionId: 'e-one' })
  const multiple = { question: { eventId: 'e-many', decisions: [first, second] } }
  assert.deepEqual(ownerCommentFields({ answers: [{ questionIndex: 1, labels: ['C'] }, { questionIndex: 0, labels: ['B'] }] }, multiple), { text: 'First → B\nSecond → C', questionId: 'e-many' })
  assert.deepEqual(ownerCommentFields({ answers: [{ questionIndex: 1, labels: ['C'] }], skipped: [0] }, multiple), { text: 'Second → C', questionId: 'e-many', skipped: [0] })
  assert.deepEqual(ownerCommentFields({ text: 'comment' }, multiple), { text: 'comment', plain: true })
  assert.deepEqual(ownerCommentFields({ text: 'answer', questionId: 'e-many', skipped: [0] }, multiple), { text: 'answer', questionId: 'e-many', skipped: [0] })
  for (const input of [
    { text: 'x'.repeat(8001) }, { text: 'text', questionId: 'stale' },
    { answers: [{ questionIndex: -1, labels: ['A'] }] }, { answers: [{ questionIndex: 0, labels: ['unknown'] }] },
    { answers: [{ questionIndex: 0, labels: ['A'] }], skipped: [1, 1] }
  ]) assert.throws(() => ownerCommentFields(input, multiple))
  const f = await httpFixture(t)
  f.connection.item = { chat: { id: 'chat-one' }, ...multiple }
  assert.equal((await f.api('/sessions/chat-one/items/450/comment', { answers: [{ questionIndex: 1, labels: ['C'] }] })).status, 200)
  const call = lastCall(f.connection, 'bots.items.owner.comment')
  assert.equal(call.params.item, '450')
  assert.equal(call.params.text, 'Second → C')
  assert.equal(call.params.questionId, 'e-many')
  assert.deepEqual(call.params.skipped, [0])
  assert.equal(lastCall(f.connection, 'bots.items.owner.show').params.item, '450')
  f.connection.item = { chat: { id: 'other-chat' }, ...multiple }
  const count = f.connection.calls.filter(call => call.method === 'bots.items.owner.comment').length
  assert.equal((await f.api('/sessions/chat-one/items/450/comment', { text: 'denied' })).status, 404)
  assert.equal(f.connection.calls.filter(call => call.method === 'bots.items.owner.comment').length, count)
})

function messageItem(text: string, revision = 1, extra: Record<string, unknown> = {}) {
  return { itemId: 'message-one', revision, body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] }, ...extra }
}
const streamCursor = (sequence: number) => ({ epoch: 'epoch-one', sequence })

test('textAppend and toolOutputAppend merge snapshots, reset, removals and completion with UTF-16 offsets', () => {
  const state = new BotShareStream()
  const text = 'A' + String.fromCodePoint(0x1D11E)
  state.merge({ type: 'snapshot', page: { epoch: 'epoch-one', liveCursor: streamCursor(1), items: [messageItem(text)] } })
  assert.equal(state.fullMap.get('message-one')?.length, 3)
  const delta = messageItem('', 2, { textAppend: { from: 3, text: 'B' } })
  const merged = state.merge({ type: 'batch', batch: { cursor: streamCursor(2), items: [delta] } })
  const item = (merged.event!.batch as { items: Array<ReturnType<typeof messageItem>> }).items[0]!
  assert.equal(item.body.blocks[0]!.text, text + 'B')
  assert.equal('textAppend' in item, false)
  assert.equal(delta.body.blocks[0]!.text, '')
  assert.deepEqual(state.cursor, streamCursor(2))
  state.merge({ type: 'batch', batch: { cursor: streamCursor(3), items: [messageItem('stale', 1)] } })
  assert.equal(state.fullMap.get('message-one'), text + 'B')
  const bad = state.merge({ type: 'batch', batch: { cursor: streamCursor(4), items: [messageItem('', 3, { textAppend: { from: 1, text: 'bad' } })] } })
  assert.equal(bad.needsSnapshot, true)
  assert.deepEqual((bad.event!.batch as { items: unknown[] }).items, [])
  assert.deepEqual(state.cursor, streamCursor(3))
  const done = messageItem(text + 'B', 4)
  Object.assign(done.body, { completedAt: 9 })
  state.merge({ type: 'batch', batch: { cursor: streamCursor(5), items: [done] } })
  assert.equal(state.fullMap.has('message-one'), false)
  assert.equal(state.items.has('message-one'), true)
  state.merge({ type: 'batch', batch: { cursor: streamCursor(6), removedItemIds: ['message-one'], items: [messageItem('recreated', 1)] } })
  assert.equal(state.fullMap.get('message-one'), 'recreated')
  state.merge({ type: 'batch', batch: { cursor: streamCursor(5), removedItemIds: ['message-one'], items: [] } })
  assert.equal(state.fullMap.get('message-one'), 'recreated')
  const tool = { itemId: 'tool-one', revision: 1, body: { kind: 'tool-call', state: 'running', output: { head: 'first' } } }
  state.merge({ type: 'batch', batch: { cursor: streamCursor(7), items: [tool] } })
  state.merge({ type: 'batch', batch: { cursor: streamCursor(8), items: [{ ...tool, revision: 2, body: { ...tool.body, output: { head: '' } }, textAppend: { from: 5, text: ' second' } }] } })
  assert.equal(state.fullMap.get('tool-one'), 'first second')
  state.merge({ type: 'batch', batch: { cursor: streamCursor(9), items: [{ ...tool, revision: 3, body: { ...tool.body, state: 'completed', output: { head: 'finished' } } }] } })
  assert.equal(state.fullMap.has('tool-one'), false)
  assert.equal(state.merge({ type: 'batch', batch: { cursor: { epoch: 'different', sequence: 1 }, items: [] } }).needsSnapshot, true)
  state.merge({ type: 'reset', page: { epoch: 'new-epoch', liveCursor: { epoch: 'new-epoch', sequence: 0 }, items: [messageItem('reset')] } })
  assert.deepEqual([...state.items.keys()], ['message-one'])
  assert.equal(state.fullMap.get('message-one'), 'reset')
  state.merge({ type: 'snapshot', page: { epoch: 'new-epoch', items: [messageItem('scoped', 1, { turnScope: { turnId: 'turn-one' } })] } })
  state.merge({ type: 'batch', batch: { items: [{ itemId: 'turn', body: { kind: 'turn', state: 'completed', turnId: 'turn-one' } }] } })
  assert.equal(state.fullMap.has('message-one'), false)
  state.merge({ type: 'snapshot', page: { epoch: 'new-epoch', working: false, items: [messageItem('idle')] } })
  assert.equal(state.fullMap.size, 0)
  state.merge({ type: 'batch', batch: { items: [{ itemId: 'turn-two', body: { kind: 'turn', turn: { state: 'completed', turnId: 'turn-two' } } }, messageItem('last', 1, { turnScope: { turnId: 'turn-two' } })] } })
  assert.equal(state.fullMap.size, 0)
})

test('shortened text replaces the append base until the item completes', () => {
  const state = new BotShareStream()
  state.merge({ type: 'snapshot', page: { epoch: 'epoch-one', liveCursor: streamCursor(1), items: [messageItem('original long text')] } })
  const shortened = 'A' + String.fromCodePoint(0x1D11E)
  const replacement = messageItem(shortened, 2, { shortened: true })
  state.merge({ type: 'batch', batch: { cursor: streamCursor(2), items: [replacement] } })
  assert.equal(state.fullMap.get('message-one'), shortened)

  const append = messageItem('', 3, { textAppend: { from: 3, text: 'B' } })
  const merged = state.merge({ type: 'batch', batch: { cursor: streamCursor(3), items: [append] } })
  assert.equal(merged.needsSnapshot, false)
  assert.deepEqual((merged.event!.batch as { items: unknown[] }).items, [messageItem(shortened + 'B', 3)])
  assert.deepEqual(state.cursor, streamCursor(3))

  const completed = messageItem('end', 4, { shortened: true })
  Object.assign(completed.body, { completedAt: 9 })
  state.merge({ type: 'batch', batch: { cursor: streamCursor(4), items: [completed] } })
  assert.equal(state.fullMap.has('message-one'), false)
})

async function openSse(base: string, cookie: string) {
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(base + '/share/api/events', { headers: { Cookie: cookie } }, resolve).once('error', reject)
  })
  let text = ''
  response.setEncoding('utf8')
  response.on('data', chunk => { text += chunk })
  response.on('error', () => {})
  const closed = new Promise<void>(resolve => response.once('close', resolve))
  const waitFor = (pattern: RegExp) => {
    if (pattern.test(text)) return Promise.resolve()
    return deadline(new Promise<void>(resolve => {
      const check = () => { if (pattern.test(text)) { response.off('data', check); resolve() } }
      response.on('data', check)
    }))
  }
  return { response, closed, text: () => text, waitFor }
}
async function deadline<T>(promise: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try { return await Promise.race([promise, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Test deadline exceeded')), 1000) })]) }
  finally { clearTimeout(timer) }
}
const nextIo = () => new Promise<void>(resolve => setImmediate(resolve))

test('subscription reconnect uses the last cursor and SSE keeps events scoped to each visitor', async t => {
  const f = await httpFixture(t)
  const other = await f.store.createVisitor('bot-one', 'second')
  const otherCookie = await f.login(other.token)
  await f.api('/sessions', {}, otherCookie)
  const first = await openSse(f.base, f.cookie)
  const second = await openSse(f.base, otherCookie)
  t.after(() => { first.response.destroy(); second.response.destroy() })
  await f.api('/sessions/chat-one/subscribe', {})
  await f.api('/sessions/chat-2/subscribe', {}, otherCookie)
  const stream = f.connection.calls.find(call => call.method === 'agentSession.subscribe' && call.params.sessionId === 'chat-one')!
  stream.stream?.({ type: 'snapshot', sessionId: 'chat-one', page: { epoch: 'epoch-one', liveCursor: streamCursor(1), items: [messageItem('start')] } })
  stream.stream?.({ type: 'batch', sessionId: 'chat-one', batch: { cursor: streamCursor(9), items: [messageItem('', 2, { textAppend: { from: 5, text: ' end' } })] } })
  const runtime = lastCall(f.connection, 'runtime.clientEvents.subscribe')
  runtime.stream?.({ type: 'botsChanged', botIds: ['bot-one'], private: 'discard' })
  runtime.stream?.({ type: 'orchestrationSessionWorkersChanged', sessionId: 'chat-one' })
  runtime.stream?.({ type: 'orchestrationSessionWorkersChanged', sessionId: 'unowned-session' })
  await first.waitFor(/workers-changed/)
  assert.match(first.text(), /start end/)
  assert.match(first.text(), /items-changed/)
  assert.match(first.text(), /workers-changed/)
  assert.doesNotMatch(second.text(), /chat-one|workers-changed|start end/)
  assert.doesNotMatch(first.text(), /chat-2|unowned-session|discard/)
  f.connection.ready = false
  f.server.onDisconnected()
  assert.equal(stream.signal?.aborted, true)
  f.connection.ready = true
  f.server.onReady()
  const reconnected = f.connection.calls.filter(call => call.method === 'agentSession.subscribe' && call.params.sessionId === 'chat-one').at(-1)!
  assert.deepEqual(reconnected.params.cursor, streamCursor(9))
  assert.equal(runtime.signal?.aborted, true)
  assert.equal(f.connection.calls.filter(call => call.method === 'runtime.clientEvents.subscribe').length, 2)
  reconnected.stream?.({ type: 'snapshot', sessionId: 'chat-one', page: { epoch: 'epoch-one', liveCursor: streamCursor(10), items: [messageItem('base')] } })
  reconnected.stream?.({ type: 'batch', sessionId: 'chat-one', batch: { cursor: streamCursor(11), items: [messageItem('', 2, { textAppend: { from: 99, text: 'bad' } })] } })
  await nextIo()
  assert.equal(lastCall(f.connection, 'agentSession.subscribe').params.sessionId, 'chat-one')
  assert.equal('cursor' in lastCall(f.connection, 'agentSession.subscribe').params, false)
})

test('visitor revocation ends SSE, aborts subscriptions and invalidates only its cookie', async t => {
  const f = await httpFixture(t)
  const other = await f.store.createVisitor('bot-one', 'second')
  const otherCookie = await f.login(other.token)
  const sse = await openSse(f.base, f.cookie)
  await f.api('/sessions/chat-one/subscribe', {})
  const stream = lastCall(f.connection, 'agentSession.subscribe')
  await f.store.revokeVisitor(f.created.visitor.id)
  f.server.revokeVisitor(f.created.visitor.id)
  await deadline(sse.closed)
  assert.equal(stream.signal?.aborted, true)
  const internals = f.server as unknown as { sessions: Map<string, string>; streamAborts: Map<string, AbortController>; sseClients: Map<unknown, unknown> }
  assert.deepEqual([...internals.sessions.values()], [other.visitor.id])
  assert.equal(internals.streamAborts.size, 0)
  assert.equal(internals.sseClients.size, 0)
  assert.equal((await f.api('/sessions')).status, 401)
  assert.equal((await f.api('/sessions', undefined, otherCookie)).status, 200)
  const active = await openSse(f.base, otherCookie)
  const started = Date.now()
  await deadline(f.server.close())
  await deadline(active.closed)
  assert.ok(Date.now() - started < 1000)
  assert.equal(lastCall(f.connection, 'runtime.clientEvents.subscribe').signal?.aborted, true)
})

test('SSE sends a 25 second heartbeat and closes its interval with the visitor', async t => {
  const f = await httpFixture(t)
  t.mock.timers.enable({ apis: ['setInterval'] })
  const sse = await openSse(f.base, f.cookie)
  await sse.waitFor(/: connected/)
  t.mock.timers.tick(25000)
  await sse.waitFor(/: ping/)
  assert.match(sse.text(), /: ping\n\n/)
  f.server.revokeVisitor(f.created.visitor.id)
  await deadline(sse.closed)
  const text = sse.text()
  t.mock.timers.tick(50000)
  assert.equal(sse.text(), text)
})

async function rawRequest(port: number, host?: string, origin?: string, method = 'GET', path = '/share/api/sessions') {
  return new Promise<{ status: number; cors?: string | string[] }>((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, setHost: false, agent: false,
      headers: { ...(host === undefined ? {} : { Host: host }), ...(origin ? { Origin: origin } : {}) } }, res => {
      res.resume()
      res.once('end', () => resolve({ status: res.statusCode!, cors: res.headers['access-control-allow-origin'] }))
    })
    req.once('error', reject)
    req.end()
  })
}

test('exact Host and Origin allowlists include actual ports and separate session cookies', async t => {
  const f = await httpFixture(t, { origin: 'https://share.example.test, http://share-two.example.test:8080' })
  const host = '127.0.0.1:' + f.port
  assert.equal((await rawRequest(f.port, host)).status, 401)
  assert.equal((await rawRequest(f.port, 'LOCALHOST:' + f.port, 'http://LOCALHOST:' + f.port)).status, 401)
  assert.equal((await rawRequest(f.port, host, 'http://' + host)).status, 401)
  assert.equal((await rawRequest(f.port, host, 'https://share.example.test')).status, 401)
  assert.equal((await rawRequest(f.port, 'share-two.example.test:8080', 'http://share-two.example.test:8080')).status, 401)
  for (const wrong of ['127.0.0.1', 'localhost', 'localhost:1', 'outside.test', 'share.example.test.evil']) assert.equal((await rawRequest(f.port, wrong)).status, 403)
  assert.equal((await rawRequest(f.port)).status, 403)
  for (const origin of ['https://' + host, 'http://localhost:' + f.port, 'null', 'https://outside.test']) assert.equal((await rawRequest(f.port, host, origin)).status, 403)
  const preflight = await rawRequest(f.port, host, 'http://' + host, 'OPTIONS')
  assert.equal(preflight.status, 405)
  assert.equal(preflight.cors, undefined)
  assert.equal((await f.api('/sessions', undefined, f.cookie.replace('omtc_share_session=', 'omtc_session='))).status, 401)
  assert.equal((await f.api('/sessions')).status, 200)
  const options = { port: 0, lan: false, origin: '', store: f.store, connection: f.connection as never, botId: 'bot-one' }
  for (const origin of ['https://share.test/', 'https://share.test/path', 'https://share.test?q=1', 'https://share.test#hash', 'https://user@share.test', 'https://*.test', 'ftp://share.test', 'https://share.test,', 'https://SHARE.test']) {
    assert.throws(() => new BotShareServer({ ...options, origin }).listen())
  }
  for (const port of [0, -1, 65536, 1.5]) assert.throws(() => new BotShareServer({ ...options, lan: true, port, origin: 'https://share.test' }).listen())
})

test('LAN sharing needs a fixed port and accepts local hosts without a configured Origin', async t => {
  const f = await httpFixture(t)
  const options = { lan: true, origin: '', store: f.store, connection: f.connection as never, botId: 'bot-one' }
  assert.throws(() => new BotShareServer({ ...options, port: 0 }).listen(), /LAN sharing requires a fixed port$/)
  await f.server.close()
  const lan = new BotShareServer({ ...options, port: f.port })
  t.after(() => lan.close())
  await lan.listen()
  const host = '127.0.0.1:' + f.port
  assert.equal((await rawRequest(f.port, host, undefined, 'GET', '/share')).status, 200)
  assert.equal((await rawRequest(f.port, host, 'http://' + host)).status, 401)
  assert.equal((await rawRequest(f.port, 'outside.test:' + f.port)).status, 403)
  assert.equal((await rawRequest(f.port)).status, 403)
  assert.equal((await rawRequest(f.port, host, 'https://outside.test')).status, 403)
  const preflight = await rawRequest(f.port, host, 'http://' + host, 'OPTIONS')
  assert.equal(preflight.status, 405)
  assert.equal(preflight.cors, undefined)
  for (const entries of Object.values(networkInterfaces())) for (const entry of entries || []) if (!entry.internal) {
    const address = entry.family === 'IPv6' ? '[' + entry.address + ']' : entry.address
    const lanHost = address + ':' + f.port
    assert.equal((await rawRequest(f.port, lanHost, 'http://' + lanHost)).status, 401)
    assert.equal((await rawRequest(f.port, lanHost, 'https://outside.test')).status, 403)
  }
})

test('static assets use the injected directory, MIME types and a fixed path whitelist', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-share-web-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await Promise.all([writeFile(join(dir, 'index.html'), '<main>test</main>'), writeFile(join(dir, 'app.js'), 'void 0'), writeFile(join(dir, 'app.css'), 'body {}')])
  const f = await httpFixture(t, { webDir: dir })
  for (const [path, mime, body] of [['/share', 'text/html', '<main>test</main>'], ['/share/', 'text/html', '<main>test</main>'], ['/share/app.js', 'text/javascript', 'void 0'], ['/share/app.css', 'text/css', 'body {}']]) {
    const response = await fetch(f.base + path)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), mime + '; charset=utf-8')
    assert.match(response.headers.get('content-security-policy')!, /frame-src 'self' blob: data:/)
    assert.equal(await response.text(), body)
  }
  for (const path of ['/share/%2e%2e/bot-share-state.json', '/share/..%2fbot-share-state.json', '/share/app.js/extra', '/share/unknown.js']) assert.equal((await fetch(f.base + path)).status, 404)
  await rm(join(dir, 'app.css'))
  assert.equal((await fetch(f.base + '/share/app.css')).status, 404)
})

const defaultShareSettings = { botShareEnabled: false, botShareBotId: '', botSharePort: 0, botShareLanEnabled: false, botSharePublicOrigin: '' }
const mockDevice = { runtimeId: 'mock-runtime', deviceId: 'mock-device', deviceToken: 'a'.repeat(48), endpoint: 'ws://mock.invalid', hostPublicKeyB64: Buffer.alloc(32).toString('base64'), scope: 'runtime' as const, pairedAt: 1, lastVerifiedAt: 1 }

test('mock encrypted WS uses method-specific unsubscribe and rejects aborted requests without reconnecting', async () => {
  const host = generateKeyPairSync('x25519')
  const hostPublicKeyB64 = Buffer.from(host.publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64')
  const calls: Array<{ id: string; method: string; params: Record<string, unknown> }> = []
  let constructions = 0
  class MockSocket extends EventTarget {
    channel?: ReturnType<typeof deriveChannel>
    constructor() { super(); constructions++; queueMicrotask(() => this.dispatchEvent(new Event('open'))) }
    send(data: string) {
      if (!this.channel) {
        const hello = JSON.parse(data)
        const ready = { type: 'e2ee_ready', v: 2, desktopPublicKeyB64: hostPublicKeyB64,
          clientNonceB64: hello.clientNonceB64, desktopNonceB64: Buffer.alloc(32, 10).toString('base64'),
          selection: { framing: 2, payloadKinds: ['text', 'binary'], cipher: 'aes-256-gcm' },
          context: { protocol: 'orca-mobile-e2ee', initiator: 'mobile', responder: 'desktop', transport: 'direct' } }
        this.channel = deriveChannel(host.privateKey, validateReady(hello, ready, hostPublicKeyB64), 'host')
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(ready) })))
        return
      }
      const message = JSON.parse(this.channel.openText(data))
      let response: unknown
      if (message.type === 'e2ee_auth') {
        assert.ok(message.clientCapabilities.includes('agent-session.accepted-send.v1'))
        response = { type: 'e2ee_authenticated', v: 2, transcriptHashB64: this.channel.transcriptHashB64 }
      } else {
        calls.push(message)
        const streaming = message.method.endsWith('.subscribe')
        response = { id: message.id, ok: true, result: streaming ? { type: 'ready', subscriptionId: 'mock-runtime-events' } : { ok: true }, ...(streaming ? { streaming: true } : {}) }
      }
      const frame = this.channel.sealText(JSON.stringify(response))
      queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: frame })))
    }
    close(code = 1000) { this.dispatchEvent(Object.assign(new Event('close'), { code })) }
  }
  const connection = new BotShareWs({ ...mockDevice, hostPublicKeyB64 }, MockSocket as never)
  try {
    const cancelled = new AbortController()
    cancelled.abort()
    await assert.rejects(connection.request('bots.list', {}, { signal: cancelled.signal }), /aborted/)
    assert.equal(constructions, 0)
    const runtime = new AbortController()
    await connection.request('runtime.clientEvents.subscribe', {}, { signal: runtime.signal, stream: () => {} })
    runtime.abort()
    await nextIo()
    assert.deepEqual(calls.at(-1)?.params, { subscriptionId: 'mock-runtime-events' })
    assert.equal(calls.at(-1)?.method, 'runtime.clientEvents.unsubscribe')
    const session = new AbortController()
    await connection.request('agentSession.subscribe', { sessionId: 'chat-one' }, { signal: session.signal, stream: () => {} })
    session.abort()
    await nextIo()
    assert.equal(calls.at(-1)?.method, 'agentSession.unsubscribe')
    assert.deepEqual(calls.at(-1)?.params, { sessionId: 'chat-one' })
    const late = new AbortController()
    await connection.request('runtime.clientEvents.subscribe', {}, { signal: late.signal, stream: () => {} })
    connection.close()
    const count = calls.length
    late.abort()
    await nextIo()
    assert.equal(calls.length, count)
    assert.equal(constructions, 1)
  } finally { connection.close() }
  class PendingSocket extends EventTarget {
    send() {}
    close(code = 1000) { this.dispatchEvent(Object.assign(new Event('close'), { code })) }
  }
  const pendingConnection = new BotShareWs(mockDevice, PendingSocket as never)
  const connecting = assert.rejects(pendingConnection.connect(), /authentication failed/)
  pendingConnection.close()
  await deadline(connecting)
})

test('failed and timed out handshakes close their sockets without disturbing a retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sockets: MockSocket[] = []
  class MockSocket extends EventTarget {
    closes: Array<{ code: number; reason: string }> = []
    constructor() { super(); sockets.push(this) }
    close(code: number, reason: string) { this.closes.push({ code, reason }) }
    finishClose() { this.dispatchEvent(Object.assign(new Event('close'), { code: this.closes.at(-1)?.code })) }
  }
  const connection = new BotShareWs(mockDevice, MockSocket as never)
  t.after(() => connection.close())
  const invalid = assert.rejects(connection.connect(), /Unexpected binary handshake frame/)
  const first = sockets[0]!
  first.dispatchEvent(new MessageEvent('message', { data: new ArrayBuffer(0) }))
  await invalid
  assert.deepEqual(first.closes, [{ code: 4002, reason: 'E2EE handshake failed' }])

  const retry = connection.connect()
  const timedOut = assert.rejects(retry, /E2EE handshake timeout/)
  first.finishClose()
  assert.equal(connection.connect(), retry)
  t.mock.timers.tick(9000)
  await timedOut
  const second = sockets[1]!
  assert.deepEqual(second.closes, [{ code: 4002, reason: 'E2EE handshake timeout' }])
  second.finishClose()
  assert.equal(connection.ready, false)
})

test('settings picking and manifest overrides retain only the five valid sharing values', () => {
  assert.deepEqual(pickBotShareSettings({ ...defaultShareSettings, unrelated: 1 } as typeof defaultShareSettings), defaultShareSettings)
  assert.deepEqual(botShareSettingOverrides({ botShareEnabled: true, botShareBotId: ' bot ', botSharePort: 4321, botShareLanEnabled: true, botSharePublicOrigin: ' https://share.test ', unrelated: 1 }), {
    botShareEnabled: true, botShareBotId: 'bot', botSharePort: 4321, botShareLanEnabled: true, botSharePublicOrigin: 'https://share.test'
  })
  assert.deepEqual(botShareSettingOverrides({ botShareEnabled: 'true', botSharePort: -1, botShareBotId: 1, botSharePublicOrigin: null, botShareLanEnabled: 1 }), {})
  assert.equal(botShareSettingKeys.length, 5)
})

test('runtime Bot list projects public fields and supplies defaults', () => {
  assert.deepEqual(projectBotList({ bots: [
    { id: 'one', name: 'First Bot', agent: 'codex', chatAgent: 'claude', paused: true, secret: 'hidden' },
    { id: 'two', agent: '', chatAgent: 'claude', paused: 'true' },
    { id: 'three', name: 123 },
    { name: 'Missing ID' },
    null
  ] }), [
    { id: 'one', name: 'First Bot', agent: 'codex', paused: true },
    { id: 'two', name: 'two', agent: 'claude', paused: false },
    { id: 'three', name: 'three', agent: '', paused: false }
  ])
  assert.deepEqual(projectBotList({ bots: null }), [])
})

test('enabled sharing lists Bots before a Bot is selected and sharing starts', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-share-controller-'))
  const settings = { ...defaultShareSettings, botShareEnabled: true }
  const bots = [
    { id: 'one', name: 'First Bot', agent: 'codex', paused: false },
    { id: 'two', name: 'Second Bot', agent: 'claude', paused: true }
  ]
  const createConnection = t.mock.fn(() => { throw new Error('Unexpected connection') })
  const controller = createBotShareController({ dataDir: dir, settings: () => settings, listBots: async () => bots, createConnection })
  t.after(async () => { await controller.dispose(); await rm(dir, { recursive: true, force: true }) })
  await new BotShareStore(dir).saveDevice(mockDevice)
  await controller.hydrate()
  const status = await controller.getStatus()
  assert.equal(status.enabled, true)
  assert.equal(status.paired, true)
  assert.equal(status.botId, '')
  assert.equal(status.running, false)
  assert.equal(status.connected, false)
  assert.deepEqual(status.bots, bots)
  assert.equal(createConnection.mock.callCount(), 0)
})

test('pairing while disabled saves the mock device without starting a listener', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-share-controller-'))
  let starts = 0
  const controller = createBotShareController({ dataDir: dir, settings: () => defaultShareSettings, pairRuntime: async () => mockDevice,
    listBots: async () => [], createConnection: () => { starts++; throw new Error('Unexpected connection') } })
  t.after(async () => { await controller.dispose(); await rm(dir, { recursive: true, force: true }) })
  const status = await controller.pair()
  assert.equal(status.enabled, false)
  assert.equal(status.paired, true)
  assert.equal(status.running, false)
  assert.deepEqual(status.bots, [])
  assert.equal(starts, 0)
  assert.deepEqual(await new BotShareStore(dir).readDevice(), mockDevice)
})

test('pairing saves the device and reports listener failures while pairing failures still reject', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-share-pair-'))
  const settings = { ...defaultShareSettings, botShareEnabled: true, botShareBotId: 'bot-one', botShareLanEnabled: true }
  const connection = new MockConnection()
  const pairRuntime = t.mock.fn(async (): Promise<typeof mockDevice> => { throw new Error('Pairing unavailable') })
  const changed: Array<{ paired: boolean; running: boolean; error: string | null }> = []
  const controller = createBotShareController({ dataDir: dir, settings: () => settings, pairRuntime,
    listBots: async () => [], createConnection: () => connection as never, onChanged: status => changed.push(status) })
  t.after(async () => { await controller.dispose(); await rm(dir, { recursive: true, force: true }) })
  const store = new BotShareStore(dir)
  await assert.rejects(controller.pair(), /Pairing unavailable/)
  assert.equal(await store.readDevice(), null)
  assert.equal((await controller.getStatus()).paired, false)
  pairRuntime.mock.mockImplementation(async () => mockDevice)
  const status = await controller.pair()
  assert.equal(status.paired, true)
  assert.equal(status.running, false)
  assert.equal(status.connected, false)
  assert.equal(status.error, 'LAN sharing requires a fixed port')
  assert.deepEqual(await store.readDevice(), mockDevice)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(changed.at(-1)?.paired, true)
  assert.equal(changed.at(-1)?.error, status.error)
})

test('LAN controller publishes a local IPv4 visitor URL without a configured Origin', async t => {
  const f = await httpFixture(t)
  await f.server.close()
  const settings = { ...defaultShareSettings, botShareEnabled: true, botShareBotId: 'bot-one', botShareLanEnabled: true, botSharePort: f.port }
  const controller = createBotShareController({ dataDir: f.dir, settings: () => settings, pairRuntime: async () => mockDevice,
    listBots: async () => [], createConnection: () => new MockConnection() as never })
  t.after(() => controller.dispose())
  const status = await controller.pair()
  const addresses = Object.values(networkInterfaces()).flatMap(entries => entries || [])
    .filter(entry => !entry.internal && entry.family === 'IPv4').map(entry => entry.address)
  const privateAddresses = addresses.filter(ip => /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(ip))
  const host = privateAddresses[0] ?? addresses[0] ?? '127.0.0.1'
  assert.equal(status.paired, true)
  assert.equal(status.running, true)
  assert.equal(status.error, null)
  assert.equal(status.address, 'http://' + host + ':' + f.port)
  assert.equal(status.bind, '0.0.0.0')
  const created = await controller.createVisitor('LAN visitor')
  assert.equal(created.url, status.address + '/share/?token=' + created.token)
  const response = await fetch(status.address + '/share')
  assert.equal(response.status, 200)
  const configured = await controller.onSettingsChanged({ ...settings, botSharePublicOrigin: 'https://share.test, http://share-two.test:8080' })
  assert.equal(configured.address, 'https://share.test')
  assert.equal(configured.bind, '0.0.0.0')
  const configuredVisitor = await controller.createVisitor('configured visitor')
  assert.equal(configuredVisitor.url, 'https://share.test/share/?token=' + configuredVisitor.token)
})

test('unrelated settings do not restart sharing and controller status, reconnect and revocation stay wired', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'omtc-share-settings-'))
  await new BotShareStore(dir).saveDevice(mockDevice)
  const settings = { ...defaultShareSettings, botShareEnabled: true, botShareBotId: 'bot-one' }
  const connection = new MockConnection()
  const localBots = [{ id: 'bot-local', name: 'Local Bot', agent: 'codex', paused: false }]
  const listBots = t.mock.fn(async () => localBots)
  const revoked: string[] = []
  let starts = 0
  let stops = 0
  let ready = 0
  let disconnected = 0
  const controller = createBotShareController({ dataDir: dir, settings: () => settings, listBots, createConnection: () => connection as never,
    createServer: () => ({ listen: async () => { starts++ }, close: async () => { stops++ }, address: () => ({ port: 43210 }),
      revokeVisitor: (id: string) => revoked.push(id), onReady: () => { ready++ }, onDisconnected: () => { disconnected++ } }) as never })
  t.after(async () => { await controller.dispose(); await rm(dir, { recursive: true, force: true }) })
  await controller.hydrate()
  const status = await controller.onSettingsChanged({ ...settings, unrelated: 'changed' } as typeof settings)
  assert.equal(starts, 1)
  assert.equal(stops, 0)
  assert.equal(status.bind, '127.0.0.1')
  assert.equal(status.port, 43210)
  assert.equal(status.address, 'http://127.0.0.1:43210')
  assert.deepEqual(status.bots, [{ id: 'bot-one', name: 'Mock Bot', agent: 'codex', paused: false }])
  assert.equal(listBots.mock.callCount(), 0)
  connection.emit('disconnected')
  connection.emit('ready')
  assert.equal(ready, 1)
  assert.equal(disconnected, 1)
  const created = await controller.createVisitor('link')
  assert.equal(created.url, 'http://127.0.0.1:43210/share/?token=' + created.token)
  assert.equal(await controller.revokeVisitor(created.visitor.id), true)
  assert.deepEqual(revoked, [created.visitor.id])
  connection.bots = []
  assert.deepEqual((await controller.getStatus()).bots, localBots)
  connection.modelsFail = true
  assert.deepEqual((await controller.getStatus()).bots, localBots)
  connection.ready = false
  listBots.mock.mockImplementation(async () => { throw new Error('Offline mock') })
  assert.deepEqual((await controller.getStatus()).bots, [])
  await controller.dispose()
  assert.equal(stops, 1)
  await controller.onSettingsChanged({ ...settings, botSharePort: 43211 })
  assert.equal(starts, 1)
})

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
