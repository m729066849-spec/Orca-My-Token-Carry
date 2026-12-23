import {
  createCipheriv, createDecipheriv, createHash, createPublicKey, diffieHellman,
  generateKeyPairSync, hkdfSync, randomBytes, timingSafeEqual, type KeyObject
} from 'node:crypto'

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + Array.from(value, item => canonicalJson(item ?? null)).join(',') + ']'
  if (isRecord(value)) {
    return '{' + Object.keys(value).sort().filter(key => value[key] !== undefined)
      .map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}'
  }
  const encoded = JSON.stringify(value)
  if (encoded === undefined) throw new TypeError('Expected a JSON value')
  return encoded
}

export const payloadFingerprint = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex')
export const agentSessionPayloadFingerprint = (method: string, sessionId: string, fields: unknown) => payloadFingerprint({ method, sessionId, fields })

export function decodeBase64(value: unknown, length?: number): Buffer {
  if (typeof value !== 'string') throw new Error('Invalid base64')
  const bytes = Buffer.from(value, 'base64')
  if (bytes.toString('base64') !== value || (length !== undefined && bytes.length !== length)) {
    throw new Error('Invalid base64')
  }
  return bytes
}

// NaCl crypto_box_beforenm uses HSalsa20 with the zero nonce after X25519.
export function hsalsa20(key: Buffer, nonce = Buffer.alloc(16)): Buffer {
  if (key.length !== 32 || nonce.length !== 16) throw new Error('Invalid HSalsa20 input length')
  const sigma = Buffer.from('expand 32-byte k')
  const x = Uint32Array.of(
    sigma.readUInt32LE(0), key.readUInt32LE(0), key.readUInt32LE(4), key.readUInt32LE(8),
    key.readUInt32LE(12), sigma.readUInt32LE(4), nonce.readUInt32LE(0), nonce.readUInt32LE(4),
    nonce.readUInt32LE(8), nonce.readUInt32LE(12), sigma.readUInt32LE(8), key.readUInt32LE(16),
    key.readUInt32LE(20), key.readUInt32LE(24), key.readUInt32LE(28), sigma.readUInt32LE(12)
  )
  const rotl = (word: number, bits: number) => (word << bits) | (word >>> (32 - bits))
  function quarter(a: number, b: number, c: number, d: number) {
    x[b]! ^= rotl((x[a]! + x[d]!) >>> 0, 7)
    x[c]! ^= rotl((x[b]! + x[a]!) >>> 0, 9)
    x[d]! ^= rotl((x[c]! + x[b]!) >>> 0, 13)
    x[a]! ^= rotl((x[d]! + x[c]!) >>> 0, 18)
  }
  for (let round = 0; round < 10; round++) {
    quarter(0, 4, 8, 12)
    quarter(5, 9, 13, 1)
    quarter(10, 14, 2, 6)
    quarter(15, 3, 7, 11)
    quarter(0, 1, 2, 3)
    quarter(5, 6, 7, 4)
    quarter(10, 11, 8, 9)
    quarter(15, 12, 13, 14)
  }
  const output = Buffer.alloc(32)
  ;[0, 5, 10, 15, 6, 7, 8, 9].forEach((index, offset) => output.writeUInt32LE(x[index]!, offset * 4))
  return output
}

const context = { protocol: 'orca-mobile-e2ee', initiator: 'mobile', responder: 'desktop', transport: 'direct' }
const payloadKinds = ['text', 'binary']
const cipherName = 'aes-256-gcm'

export function createHello() {
  const { privateKey, publicKey } = generateKeyPairSync('x25519')
  return {
    privateKey,
    hello: {
      type: 'e2ee_hello', v: 2,
      clientPublicKeyB64: Buffer.from(publicKey.export({ format: 'jwk' }).x!, 'base64url').toString('base64'),
      clientNonceB64: randomBytes(32).toString('base64'),
      capabilities: { framing: [2], payloadKinds: [...payloadKinds], ciphers: [cipherName] }, context: { ...context }
    }
  }
}

type Hello = ReturnType<typeof createHello>['hello']

export function validateReady(hello: Hello, ready: unknown, hostPublicKeyB64: string) {
  if (!isRecord(ready) || Object.keys(ready).sort().join(',') !==
      'clientNonceB64,context,desktopNonceB64,desktopPublicKeyB64,selection,type,v' ||
      ready.type !== 'e2ee_ready' || ready.v !== 2 || ready.clientNonceB64 !== hello.clientNonceB64 ||
      canonicalJson(ready.context) !== canonicalJson(context) ||
      canonicalJson(ready.selection) !== canonicalJson({ framing: 2, payloadKinds, cipher: cipherName })) {
    throw new Error('Invalid E2EE negotiation')
  }
  const desktopKey = decodeBase64(ready.desktopPublicKeyB64, 32)
  if (!timingSafeEqual(desktopKey, decodeBase64(hostPublicKeyB64, 32))) throw new Error('Host public key changed')
  return {
    desktopKey, desktopNonce: decodeBase64(ready.desktopNonceB64, 32),
    clientKey: decodeBase64(hello.clientPublicKeyB64, 32), clientNonce: decodeBase64(hello.clientNonceB64, 32)
  }
}

type HandshakeBytes = ReturnType<typeof validateReady>
const utf8 = (value: string) => Buffer.from(value, 'utf8')
function uint32(value: number) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}
const sized = (value: Buffer) => Buffer.concat([uint32(value.length), value])
const strings = (values: string[]) => Buffer.concat([uint32(values.length), ...values.map(value => sized(utf8(value)))])

export function encodeTranscript({ clientKey, clientNonce, desktopKey, desktopNonce }: HandshakeBytes) {
  const fields: Buffer[] = []
  function field(name: string, value: string | Buffer) {
    fields.push(sized(utf8(name)), sized(typeof value === 'string' ? utf8(value) : value))
  }
  function writeContext(direction: string) {
    field(direction + '.context.protocol', context.protocol)
    field(direction + '.context.initiator', context.initiator)
    field(direction + '.context.responder', context.responder)
    field(direction + '.context.transport', context.transport)
    field(direction + '.context.relay-host-id', '')
  }
  field('domain', 'orca-mobile-e2ee/v2/transcript')
  field('mobile-to-desktop.type', 'e2ee_hello')
  field('mobile-to-desktop.version', uint32(2))
  field('mobile-to-desktop.client-public-key', clientKey)
  field('mobile-to-desktop.client-nonce', clientNonce)
  field('mobile-to-desktop.capabilities.framing', Buffer.concat([uint32(1), uint32(2)]))
  field('mobile-to-desktop.capabilities.payload-kinds', strings(payloadKinds))
  field('mobile-to-desktop.capabilities.ciphers', strings([cipherName]))
  writeContext('mobile-to-desktop')
  field('desktop-to-mobile.type', 'e2ee_ready')
  field('desktop-to-mobile.version', uint32(2))
  field('desktop-to-mobile.desktop-public-key', desktopKey)
  field('desktop-to-mobile.client-nonce-echo', clientNonce)
  field('desktop-to-mobile.desktop-nonce', desktopNonce)
  field('desktop-to-mobile.selection.framing', uint32(2))
  field('desktop-to-mobile.selection.payload-kinds', strings(payloadKinds))
  field('desktop-to-mobile.selection.cipher', cipherName)
  writeContext('desktop-to-mobile')
  return Buffer.concat(fields)
}

export function deriveChannel(privateKey: KeyObject, bytes: HandshakeBytes, side: 'client' | 'host' = 'client') {
  const peerKey = side === 'client' ? bytes.desktopKey : bytes.clientKey
  const publicKey = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b656e032100', 'hex'), peerKey]), format: 'der', type: 'spki' })
  const transcriptHash = createHash('sha256').update(encodeTranscript(bytes)).digest()
  const salt = createHash('sha256').update('orca-mobile-e2ee/v2/salt\0').update(bytes.clientNonce).update(bytes.desktopNonce).digest()
  const raw = diffieHellman({ privateKey, publicKey })
  const shared = hsalsa20(raw)
  raw.fill(0)
  const info = Buffer.concat([utf8('orca-mobile-e2ee/v2/session\0'), transcriptHash])
  const keys = Buffer.from(hkdfSync('sha256', shared, salt, info, 96))
  shared.fill(0)
  const sessionId = keys.subarray(64)
  const outbound = side === 'client' ? 0 : 1
  const inbound = 1 - outbound
  let sent = 0n
  let received = 0n
  const key = (direction: number) => keys.subarray(direction * 32, (direction + 1) * 32)
  function frameParts(direction: number, counter: bigint) {
    const iv = Buffer.alloc(12)
    const aad = Buffer.alloc(42)
    sessionId.copy(iv, 0, 0, 2)
    sessionId.copy(aad)
    iv[2] = 2
    iv[3] = direction << 1
    iv.writeBigUInt64BE(counter, 4)
    aad[32] = direction
    aad.writeBigUInt64BE(counter, 34)
    return { iv, aad }
  }
  const transcriptHashB64 = transcriptHash.toString('base64')
  return {
    transcriptHashB64,
    authenticated(reply: unknown) {
      return isRecord(reply) && Object.keys(reply).sort().join(',') === 'transcriptHashB64,type,v' &&
        reply.type === 'e2ee_authenticated' && reply.v === 2 && reply.transcriptHashB64 === transcriptHashB64
    },
    sealText(text: string) {
      const { iv, aad } = frameParts(outbound, sent)
      const cipher = createCipheriv(cipherName, key(outbound), iv)
      cipher.setAAD(aad)
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      sent++
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
    },
    openText(text: string) {
      const frame = decodeBase64(text)
      const { iv, aad } = frameParts(inbound, received)
      if (frame.length < 28 || !timingSafeEqual(frame.subarray(0, 12), iv)) throw new Error('Invalid frame counter')
      const decipher = createDecipheriv(cipherName, key(inbound), iv)
      decipher.setAAD(aad)
      decipher.setAuthTag(frame.subarray(12, 28))
      const plaintext = Buffer.concat([decipher.update(frame.subarray(28)), decipher.final()])
      const decoded = new TextDecoder('utf-8', { fatal: true }).decode(plaintext)
      received++
      return decoded
    }
  }
}
