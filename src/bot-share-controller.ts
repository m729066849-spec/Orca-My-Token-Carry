import { resolvePluginDataPaths } from './plugin-data-paths.mjs'
import { BotShareStore, type BotShareDevice } from './bot-share-store.ts'
import { BotShareServer, type BotShareServerOptions } from './bot-share-server.ts'
import { BotShareWs } from './bot-share-ws.ts'
import { pairRuntime, revokeRuntimeDevice } from './bot-share-host.ts'
import { isRecord } from './bot-share-crypto.ts'

export type BotShareSettings = {
  botShareEnabled: boolean; botShareBotId: string; botSharePort: number
  botShareLanEnabled: boolean; botSharePublicOrigin: string
}
export const botShareSettingKeys = ['botShareEnabled', 'botShareBotId', 'botSharePort', 'botShareLanEnabled', 'botSharePublicOrigin'] as const
export function pickBotShareSettings(next: BotShareSettings): BotShareSettings {
  return {
    botShareEnabled: next.botShareEnabled, botShareBotId: next.botShareBotId.trim(),
    botSharePort: next.botSharePort, botShareLanEnabled: next.botShareLanEnabled,
    botSharePublicOrigin: next.botSharePublicOrigin.trim()
  }
}
export function botShareSettingOverrides(value: unknown): Partial<BotShareSettings> {
  if (!isRecord(value)) return {}
  const result: Partial<BotShareSettings> = {}
  if (typeof value.botShareEnabled === 'boolean') result.botShareEnabled = value.botShareEnabled
  if (typeof value.botShareLanEnabled === 'boolean') result.botShareLanEnabled = value.botShareLanEnabled
  if (typeof value.botShareBotId === 'string' && value.botShareBotId.trim().length <= 128) result.botShareBotId = value.botShareBotId.trim()
  if (typeof value.botSharePublicOrigin === 'string' && value.botSharePublicOrigin.trim().length <= 500) result.botSharePublicOrigin = value.botSharePublicOrigin.trim()
  if (Number.isInteger(value.botSharePort) && Number(value.botSharePort) >= 0 && Number(value.botSharePort) <= 65535) result.botSharePort = Number(value.botSharePort)
  return result
}
export type BotShareBot = { id: string; name: string; agent: string; paused: boolean }
export type BotShareStatus = {
  enabled: boolean; running: boolean; connected: boolean; paired: boolean; botId: string
  address: string | null; bind: string | null; port: number | null; error: string | null; bots: BotShareBot[]
  visitors: Array<{ id: string; label: string; botId: string; createdAt: number; revokedAt: number | null; sessionCount: number }>
}
export type BotShareControllerOptions = {
  dataDir?: string; settings: () => BotShareSettings; onChanged?: (state: BotShareStatus) => void
  WebSocketImpl?: typeof WebSocket; pairRuntime?: typeof pairRuntime
  createConnection?: (device: BotShareDevice) => BotShareWs
  createServer?: (options: BotShareServerOptions) => BotShareServer
}

export function createBotShareController(options: BotShareControllerOptions) {
  const paths = resolvePluginDataPaths({ dataDir: options.dataDir, pluginId: 'token-dispatch-console' })
  const store = new BotShareStore(paths.dataDir)
  let settings = pickBotShareSettings(options.settings())
  let connection: BotShareWs | undefined
  let server: BotShareServer | undefined
  let device: BotShareDevice | null = null
  let error: string | null = null
  let disposed = false
  let queue = Promise.resolve()
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = queue.then(operation)
    queue = pending.then(() => {}, () => {})
    return pending
  }
  const emit = () => {
    if (!disposed) void getStatus().then(status => { if (!disposed) options.onChanged?.(status) }).catch(() => {})
  }
  async function stop() {
    const oldServer = server
    const oldConnection = connection
    server = undefined
    connection = undefined
    try { await oldServer?.close() } finally { oldConnection?.close() }
  }
  async function start() {
    await stop()
    if (disposed || !settings.botShareEnabled) return
    if (!settings.botShareBotId) throw new Error('Select a Bot before enabling sharing')
    if (!Number.isInteger(settings.botSharePort) || settings.botSharePort < 0 || settings.botSharePort > 65535) throw new Error('Invalid sharing port')
    device = await store.readDevice()
    if (!device) throw new Error('Pair this runtime before enabling sharing')
    const nextConnection = options.createConnection?.(device) ?? new BotShareWs(device, options.WebSocketImpl)
    connection = nextConnection
    nextConnection.on('unauthorized', () => { if (connection === nextConnection && !disposed) { error = 'Device authorization required'; emit() } })
    nextConnection.on('disconnected', () => { if (connection === nextConnection && !disposed) { server?.onDisconnected(); emit() } })
    nextConnection.on('ready', () => { if (connection === nextConnection && !disposed) { error = null; server?.onReady(); emit() } })
    nextConnection.on('protocolError', value => { if (connection === nextConnection && !disposed) { error = value; emit() } })
    await nextConnection.connect()
    if (disposed) { await stop(); return }
    const serverOptions: BotShareServerOptions = {
      port: settings.botSharePort, lan: settings.botShareLanEnabled, origin: settings.botSharePublicOrigin,
      store, connection: nextConnection, botId: settings.botShareBotId
    }
    const nextServer = options.createServer?.(serverOptions) ?? new BotShareServer(serverOptions)
    try {
      await nextServer.listen()
      if (disposed) await nextServer.close()
      else server = nextServer
    } catch (cause) { await nextServer.close(); throw cause }
  }
  async function getStatus(): Promise<BotShareStatus> {
    const address = server?.address() as { port: number } | null | undefined
    let bots: BotShareBot[] = []
    if (connection?.ready) try {
      const result = await connection.request<{ bots?: Array<Record<string, unknown>> }>('bots.list')
      bots = (result?.bots || []).filter(bot => typeof bot.id === 'string').map(bot => ({
        id: String(bot.id), name: typeof bot.name === 'string' ? bot.name : String(bot.id),
        agent: typeof (bot.agent || bot.chatAgent) === 'string' ? String(bot.agent || bot.chatAgent) : '', paused: bot.paused === true
      }))
    } catch { bots = [] }
    return {
      enabled: settings.botShareEnabled, running: Boolean(address), connected: connection?.ready === true,
      paired: device !== null, botId: settings.botShareBotId,
      address: address ? (settings.botShareLanEnabled ? settings.botSharePublicOrigin.split(',')[0]!.trim() : 'http://127.0.0.1:' + address.port) : null,
      bind: address ? (settings.botShareLanEnabled ? '0.0.0.0' : '127.0.0.1') : null,
      port: address?.port ?? null, error, bots, visitors: await store.listVisitors()
    }
  }
  async function sync(next: BotShareSettings) {
    const previous = settings
    settings = pickBotShareSettings(next)
    const changed = botShareSettingKeys.some(key => settings[key] !== previous[key])
    if (changed && !disposed) {
      try { await start(); error = null } catch (cause) {
        error = cause instanceof Error ? cause.message : 'Sharing service could not start'
        await stop()
      }
      emit()
    }
    return getStatus()
  }
  return {
    hydrate: () => serialize(async () => {
      if (disposed) return
      settings = pickBotShareSettings(options.settings())
      try {
        device = await store.readDevice()
        if (settings.botShareEnabled) await start()
      } catch (cause) { error = cause instanceof Error ? cause.message : 'Sharing service could not start'; await stop() }
      emit()
    }),
    getStatus,
    onSettingsChanged: (next: BotShareSettings) => serialize(() => sync(next)),
    pair: () => serialize(async () => {
      if (disposed) throw new Error('Sharing controller disposed')
      const paired = await (options.pairRuntime ?? pairRuntime)()
      await store.saveDevice(paired)
      device = paired
      if (settings.botShareEnabled && settings.botShareBotId) await start()
      error = null
      emit()
      return getStatus()
    }),
    revokeDevice: () => serialize(async () => {
      await stop()
      if (device) await revokeRuntimeDevice(device.deviceId)
      await store.clearDevice()
      device = null
      emit()
      return getStatus()
    }),
    createVisitor: (label: string) => serialize(async () => {
      const status = await getStatus()
      if (!status.running || !settings.botShareBotId || !status.address) throw new Error('Sharing is disabled')
      const created = await store.createVisitor(settings.botShareBotId, label.slice(0, 128))
      return { ...created, url: status.address + '/share/?token=' + encodeURIComponent(created.token) }
    }),
    revokeVisitor: (id: string) => serialize(async () => {
      const revoked = await store.revokeVisitor(id)
      server?.revokeVisitor(id)
      return revoked
    }),
    listVisitors: () => store.listVisitors(),
    dispose() {
      disposed = true
      connection?.close()
      return serialize(stop)
    }
  }
}
