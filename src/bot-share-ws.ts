import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { createHello, deriveChannel, validateReady } from './bot-share-crypto.ts'
import type { BotShareDevice } from './bot-share-store.ts'

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; stream?: (value: unknown) => void; settled: boolean; cleanup?: () => void }
export type BotShareRpcError = Error & { code?: string }

export class BotShareWs extends EventEmitter {
  private socket?: WebSocket
  private channel?: ReturnType<typeof deriveChannel>
  private pending = new Map<string, Pending>()
  private stopping = false
  private authenticated = false
  private attempt = 0
  private timer?: ReturnType<typeof setTimeout>
  private connectPromise?: Promise<void>
  private device: BotShareDevice
  private readonly WebSocketImpl: typeof WebSocket

  constructor(device: BotShareDevice, WebSocketImpl: typeof WebSocket = WebSocket) {
    super()
    this.device = device
    this.WebSocketImpl = WebSocketImpl
  }

  get ready() { return this.authenticated }

  connect() {
    if (this.authenticated) return Promise.resolve()
    if (this.connectPromise) return this.connectPromise
    this.stopping = false
    const connecting = new Promise<void>((resolve, reject) => {
      const socket = new this.WebSocketImpl(this.device.endpoint.replace('0.0.0.0', '127.0.0.1'))
      this.socket = socket
      const handshake = createHello()
      let stage: 'hello' | 'auth' | 'ready' | 'failed' = 'hello'
      const fail = (error: Error, closeReason?: string) => {
        if (stage === 'ready' || stage === 'failed') return
        stage = 'failed'
        clearTimeout(deadline)
        reject(error)
        if (closeReason) socket.close(4002, closeReason)
      }
      const deadline = setTimeout(() => fail(new Error('E2EE handshake timeout'), 'E2EE handshake timeout'), 9000)
      socket.addEventListener('open', () => {
        if (stage === 'hello') socket.send(JSON.stringify(handshake.hello))
      }, { once: true })
      socket.addEventListener('message', event => {
        if (stage === 'failed') return
        try {
          if (typeof event.data !== 'string') throw new Error('Unexpected binary handshake frame')
          if (stage === 'hello') {
            const ready = JSON.parse(event.data)
            const bytes = validateReady(handshake.hello, ready, this.device.hostPublicKeyB64)
            this.channel = deriveChannel(handshake.privateKey, bytes)
            const auth = {
              type: 'e2ee_auth', v: 2, transcriptHashB64: this.channel.transcriptHashB64,
              deviceToken: this.device.deviceToken,
              clientCapabilities: [
                'agent-session.structured.v1', 'agent-session.structured.claude.v1',
                'agent-session.text-append.v1', 'agent-session.tool-output-append.v1',
                'agent-session.attachments.v1', 'agent-session.snapshot-catch-up.v1',
                'agent-session.accepted-send.v1',
                'bots.items.v1', 'bots.item-waiting.v1', 'bots.persistent-needs-you.v1',
                'bots.item-comment-request-id.v1', 'bots.item-comment-question-id.v1',
                'bots.item-comment-plain.v1', 'bots.item-comment-skipped.v1', 'items.wait-ended.v1'
              ]
            }
            stage = 'auth'
            socket.send(this.channel.sealText(JSON.stringify(auth)))
            return
          }
          if (stage === 'auth') {
            const reply = JSON.parse(this.channel!.openText(event.data))
            if (!this.channel!.authenticated(reply)) throw new Error('E2EE authentication rejected')
            stage = 'ready'
            this.authenticated = true
            this.attempt = 0
            clearTimeout(deadline)
            resolve()
            this.emit('ready')
            return
          }
          const message = JSON.parse(this.channel!.openText(event.data))
          if (message?._keepalive === true) return
          const pending = typeof message?.id === 'string' ? this.pending.get(message.id) : undefined
          if (!pending) return
          if (message.ok !== true) {
            const error = Object.assign(new Error(message.error?.message || 'Orca request failed'), { code: message.error?.code })
            pending.reject(error)
            this.pending.delete(message.id)
            pending.cleanup?.()
            return
          }
          if (message.streaming) {
            if (!pending.settled) { pending.settled = true; pending.resolve(message.result) }
            pending.stream?.(message.result)
            if (message.result?.type === 'end') { this.pending.delete(message.id); pending.cleanup?.() }
          }
          else {
            pending.resolve(message.result)
            this.pending.delete(message.id)
            pending.cleanup?.()
          }
        } catch (error) {
          if (stage !== 'ready') fail(error instanceof Error ? error : new Error(String(error)), 'E2EE handshake failed')
          else this.emit('protocolError', error instanceof Error ? error.message : 'Invalid encrypted reply')
        }
      })
      socket.addEventListener('close', event => {
        clearTimeout(deadline)
        fail(Object.assign(new Error('E2EE authentication failed'), { code: String(event.code) }))
        if (this.socket !== socket) return
        this.socket = undefined
        this.authenticated = false
        this.channel = undefined
        for (const pending of this.pending.values()) { pending.cleanup?.(); pending.reject(new Error('Orca connection closed')) }
        this.pending.clear()
        this.connectPromise = undefined
        if (this.stopping) return
        this.emit('disconnected', event.code)
        if (event.code === 4001) {
          this.stopping = true
          this.emit('unauthorized')
        } else this.scheduleReconnect()
      })
      socket.addEventListener('error', () => fail(new Error('Orca WebSocket connection failed'), 'E2EE handshake failed'))
    }).finally(() => { if (this.connectPromise === connecting && !this.authenticated) this.connectPromise = undefined })
    this.connectPromise = connecting
    return connecting
  }

  private scheduleReconnect() {
    if (this.timer || this.stopping) return
    const delay = Math.min(30000, 1000 * 2 ** Math.min(this.attempt++, 5)) * (0.75 + Math.random() * 0.5)
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.connect().catch(() => this.scheduleReconnect())
    }, delay)
    ;(this.timer as unknown as { unref?: () => void }).unref?.()
  }

  async request<T = unknown>(method: string, params: Record<string, unknown> = {}, options: { stream?: (event: unknown) => void; signal?: AbortSignal } = {}): Promise<T> {
    if (options.signal?.aborted) throw new Error('Request aborted')
    await this.connect()
    if (options.signal?.aborted) throw new Error('Request aborted')
    if (!this.socket || !this.channel || !this.authenticated) throw new Error('Orca connection unavailable')
    const id = randomUUID()
    const socket = this.socket
    let subscriptionId: string | undefined
    const abort = () => {
      const pending = this.pending.get(id)
      this.pending.delete(id)
      pending?.cleanup?.()
      pending?.reject(new Error('Request aborted'))
      if (!pending || !this.authenticated || socket !== this.socket || !this.channel) return
      const unsubscribe = method === 'agentSession.subscribe' ? { method: 'agentSession.unsubscribe', params: { sessionId: params.sessionId } } :
        method === 'runtime.clientEvents.subscribe' && subscriptionId ? { method: 'runtime.clientEvents.unsubscribe', params: { subscriptionId } } : undefined
      if (unsubscribe) try { socket.send(this.channel.sealText(JSON.stringify({ id: randomUUID(), ...unsubscribe }))) } catch {}
    }
    const promise = new Promise<T>((resolve, reject) => {
      const stream = options.stream ? (event: unknown) => {
        if (event && typeof event === 'object' && 'subscriptionId' in event && typeof event.subscriptionId === 'string') subscriptionId = event.subscriptionId
        options.stream?.(event)
      } : undefined
      this.pending.set(id, { resolve: value => resolve(value as T), reject, stream, settled: false, cleanup: () => options.signal?.removeEventListener('abort', abort) })
      try { socket.send(this.channel!.sealText(JSON.stringify({ id, method, params }))) } catch (error) { this.pending.delete(id); reject(error) }
    })
    options.signal?.addEventListener('abort', abort, { once: true })
    return promise.finally(() => { if (!options.stream) options.signal?.removeEventListener('abort', abort) })
  }

  updateDevice(device: BotShareDevice) { this.device = device }

  close() {
    this.stopping = true
    this.authenticated = false
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    this.socket?.close(1000, 'Bot sharing stopped')
    this.socket = undefined
    this.channel = undefined
    for (const pending of this.pending.values()) { pending.cleanup?.(); pending.reject(new Error('Orca connection closed')) }
    this.pending.clear()
  }
}
