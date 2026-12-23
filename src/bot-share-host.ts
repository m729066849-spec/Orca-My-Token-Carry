import { randomBytes, randomUUID } from 'node:crypto'
import { connect as connectPipe } from 'node:net'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { isRecord } from './bot-share-crypto.ts'
import { BotShareWs } from './bot-share-ws.ts'
import { deviceTokenPattern, type BotShareDevice } from './bot-share-store.ts'

type RuntimeInfo = { runtimeId: string; authToken: string; transports: Array<{ kind: string; endpoint: string }> }
type PairOffer = { pairingUrl: string; endpoint: string; deviceId: string }
export type BotShareBot = { id: string; name: string; agent: string; paused: boolean }

export async function readRuntimeInfo(env: NodeJS.ProcessEnv = process.env): Promise<RuntimeInfo> {
  const userDataDir = env.ORCA_USER_DATA_PATH?.trim() || join(env.APPDATA || join(process.env.USERPROFILE || '', 'AppData', 'Roaming'), 'orca')
  const runtime = JSON.parse(await readFile(env.ORCA_RUNTIME_FILE || join(userDataDir, 'orca-runtime.json'), 'utf8')) as RuntimeInfo
  if (typeof runtime.runtimeId !== 'string' || !/^[a-f0-9]{48,128}$/i.test(runtime.authToken) || !Array.isArray(runtime.transports)) {
    throw new Error('Orca runtime information is invalid')
  }
  return runtime
}

export function pipeRequest(endpoint: string, authToken: string, method: string, params: Record<string, unknown> = {}, signal?: AbortSignal) {
  return new Promise<unknown>((resolve, reject) => {
    const socket = connectPipe(endpoint)
    let buffer = ''
    const id = randomUUID()
    const timeout = setTimeout(() => socket.destroy(new Error('Orca pipe request timed out')), 10000)
    const cleanup = () => { clearTimeout(timeout); signal?.removeEventListener('abort', abort); socket.destroy() }
    const abort = () => socket.destroy(new Error('Orca pipe request cancelled'))
    socket.on('connect', () => socket.write(JSON.stringify({ id, authToken, method, params }) + '\n'))
    socket.on('data', chunk => {
      buffer += chunk.toString('utf8')
      if (Buffer.byteLength(buffer) > 1048576) { cleanup(); reject(new Error('Orca pipe reply exceeded limit')); return }
      const lineEnd = buffer.indexOf('\n')
      if (lineEnd < 0) return
      for (const line of buffer.slice(0, lineEnd).split('\n')) {
        if (!line) continue
        let reply: Record<string, unknown>
        try { reply = JSON.parse(line) } catch { continue }
        if (reply._keepalive === true) continue
        if (reply.id !== id) continue
        cleanup()
        if (reply.ok === true) resolve(reply.result)
        else reject(Object.assign(new Error(String((reply.error as { message?: unknown } | undefined)?.message || 'Orca pipe request failed')), { code: (reply.error as { code?: string } | undefined)?.code }))
        return
      }
    })
    socket.once('error', error => { cleanup(); reject(error) })
    socket.once('close', () => { if (buffer) reject(new Error('Orca pipe closed before reply')) })
    signal?.addEventListener('abort', abort, { once: true })
  })
}

function decodeOffer(pairingUrl: string, expectedHost: string) {
  let encoded: string
  try { encoded = new URL(pairingUrl).searchParams.get('code') || '' } catch { throw new Error('Pairing offer is invalid') }
  const bytes = Buffer.from(encoded, 'base64url')
  if (!encoded || bytes.toString('base64url') !== encoded) throw new Error('Pairing offer is invalid')
  const offer = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>
  if (offer.v !== 2 || offer.scope !== 'runtime' || typeof offer.deviceToken !== 'string' ||
      typeof offer.publicKeyB64 !== 'string' || typeof offer.endpoint !== 'string' ||
      !deviceTokenPattern.test(offer.deviceToken) || typeof offer.pairedDeviceId !== 'string' ||
      new URL(offer.endpoint).hostname !== expectedHost) throw new Error('Pairing offer cannot be used by this runtime')
  return { offer, token: offer.deviceToken, endpoint: offer.endpoint, hostPublicKeyB64: offer.publicKeyB64, deviceId: offer.pairedDeviceId }
}

export async function pairRuntime(signal?: AbortSignal): Promise<BotShareDevice> {
  const runtime = await readRuntimeInfo()
  const pipe = runtime.transports.find(transport => transport.kind === 'named-pipe')
  if (!pipe) throw new Error('Orca named pipe is unavailable')
  const result = await pipeRequest(pipe.endpoint, runtime.authToken, 'pairing.createOffer', {
    scope: 'runtime', address: '127.0.0.1', rotate: true, grantDesktopControl: false
  }, signal) as PairOffer & { available?: boolean }
  if (!result || result.available === false || typeof result.pairingUrl !== 'string') throw new Error('Orca could not create a device pairing offer')
  const parsed = decodeOffer(result.pairingUrl, new URL(result.endpoint).hostname)
  const temporary: BotShareDevice = {
    runtimeId: runtime.runtimeId, deviceId: parsed.deviceId, deviceToken: parsed.token, endpoint: parsed.endpoint,
    hostPublicKeyB64: parsed.hostPublicKeyB64, scope: 'runtime', pairedAt: Date.now(), lastVerifiedAt: Date.now()
  }
  const exchange = new BotShareWs(temporary)
  try {
    await exchange.connect()
    const deviceToken = randomBytes(24).toString('hex')
    await exchange.request('pairing.exchangeTicket', { deviceToken })
    exchange.close()
    const device = { ...temporary, deviceToken, lastVerifiedAt: Date.now() }
    const verification = new BotShareWs(device)
    try { await verification.connect(); await verification.request('status.get') } finally { verification.close() }
    return device
  } finally { exchange.close() }
}

export function projectBotList(result: unknown): BotShareBot[] {
  if (!isRecord(result) || !Array.isArray(result.bots)) return []
  const bots: BotShareBot[] = []
  for (const bot of result.bots) {
    if (!isRecord(bot) || typeof bot.id !== 'string') continue
    const agent = bot.agent || bot.chatAgent
    bots.push({
      id: bot.id, name: typeof bot.name === 'string' ? bot.name : bot.id,
      agent: typeof agent === 'string' ? agent : '', paused: bot.paused === true
    })
  }
  return bots
}

export async function listRuntimeBots(): Promise<BotShareBot[]> {
  const runtime = await readRuntimeInfo()
  const pipe = runtime.transports.find(transport => transport.kind === 'named-pipe')
  if (!pipe) throw new Error('Orca named pipe is unavailable')
  return projectBotList(await pipeRequest(pipe.endpoint, runtime.authToken, 'bots.list', {}))
}

export async function inspectRuntimeDevices() {
  const runtime = await readRuntimeInfo()
  const pipe = runtime.transports.find(transport => transport.kind === 'named-pipe')
  if (!pipe) throw new Error('Orca named pipe is unavailable')
  return pipeRequest(pipe.endpoint, runtime.authToken, 'pairing.listDevices')
}

export async function revokeRuntimeDevice(deviceId: string) {
  const runtime = await readRuntimeInfo()
  const pipe = runtime.transports.find(transport => transport.kind === 'named-pipe')
  if (!pipe) throw new Error('Orca named pipe is unavailable')
  return pipeRequest(pipe.endpoint, runtime.authToken, 'pairing.revokeDevice', { deviceId })
}
