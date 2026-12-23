import { resolvePluginDataPaths } from './plugin-data-paths.mjs'
import { BotShareStore, type BotShareDevice } from './bot-share-store.ts'
import { BotShareServer } from './bot-share-server.ts'
import { BotShareWs } from './bot-share-ws.ts'
import { pairRuntime, revokeRuntimeDevice } from './bot-share-host.ts'

export type BotShareSettings = {
  botShareEnabled: boolean; botShareBotId: string; botSharePort: number
  botShareLanEnabled: boolean; botSharePublicOrigin: string
}
export type BotShareStatus = {
  enabled: boolean; running: boolean; connected: boolean; paired: boolean; botId: string
  address: string | null; error: string | null
  visitors: Array<{ id: string; label: string; botId: string; createdAt: number; revokedAt: number | null; sessionCount: number }>
}
export type BotShareControllerOptions = { dataDir?: string; settings: () => BotShareSettings; onChanged?: (state: BotShareStatus) => void; WebSocketImpl?: typeof WebSocket }

export function createBotShareController(options: BotShareControllerOptions) {
  const paths = resolvePluginDataPaths({ dataDir: options.dataDir, pluginId: 'token-dispatch-console' })
  const store = new BotShareStore(paths.dataDir)
  let settings = options.settings()
  let connection: BotShareWs | undefined
  let server: BotShareServer | undefined
  let device: BotShareDevice | null = null
  let error: string | null = null
  let events = new Set<{ visitorId: string; listener: (event: unknown) => void }>()
  let queue = Promise.resolve()
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = queue.then(operation)
    queue = pending.then(() => {}, () => {})
    return pending
  }
  const emit = () => {
    void getStatus().then(status => {
      options.onChanged?.(status)
      for (const entry of events) entry.listener({ type: 'status', status: { connected: status.connected } })
    })
  }
  async function stop() {
    const oldServer = server
    server = undefined
    await oldServer?.close()
    connection?.close()
    connection = undefined
  }
  async function start() {
    await stop()
    if (!settings.botShareEnabled) return
    if (!settings.botShareBotId) throw new Error('Select a Bot before enabling sharing')
    if (!Number.isInteger(settings.botSharePort) || settings.botSharePort < 0 || settings.botSharePort > 65535) throw new Error('Invalid sharing port')
    device = await store.readDevice()
    if (!device) throw new Error('Pair this runtime before enabling sharing')
    const nextConnection = new BotShareWs(device, options.WebSocketImpl)
    connection = nextConnection
    nextConnection.on('unauthorized', () => { error = 'Device authorization required'; emit() })
    nextConnection.on('disconnected', emit)
    nextConnection.on('ready', () => { error = null; emit() })
    nextConnection.on('protocolError', value => { error = value; emit() })
    await nextConnection.connect()
    const nextServer = new BotShareServer({
      port: settings.botSharePort, lan: settings.botShareLanEnabled, origin: settings.botSharePublicOrigin,
      store, connection: nextConnection, botId: settings.botShareBotId,
      onEvent: event => {
        if (!event || typeof event !== 'object' || !('visitorId' in event)) return
        for (const entry of events) if (entry.visitorId === event.visitorId) entry.listener(event)
      },
      subscribeEvents: (visitorId, listener) => {
        const entry = { visitorId, listener }
        events.add(entry)
        return () => events.delete(entry)
      }
    })
    try { await nextServer.listen(); server = nextServer } catch (cause) { await nextServer.close(); throw cause }
  }
  async function getStatus(): Promise<BotShareStatus> {
    const address = server?.address() as { port: number } | null | undefined
    return {
      enabled: settings.botShareEnabled, running: Boolean(address), connected: connection?.ready === true,
      paired: device !== null, botId: settings.botShareBotId,
      address: address ? 'http://' + (settings.botShareLanEnabled ? '0.0.0.0' : '127.0.0.1') + ':' + address.port + '/share' : null,
      error, visitors: await store.listVisitors()
    }
  }
  async function sync(next: BotShareSettings) {
    const previous = settings
    settings = { ...next, botShareBotId: next.botShareBotId.trim(), botSharePublicOrigin: next.botSharePublicOrigin.trim() }
    const changed = Object.keys(settings).some(key => settings[key as keyof BotShareSettings] !== previous[key as keyof BotShareSettings])
    if (changed) {
      try { await start(); error = null } catch (cause) {
        error = cause instanceof Error ? cause.message : 'Sharing service could not start'
        await stop()
      }
      emit()
    }
    return getStatus()
  }
  return {
    async hydrate() {
      device = await store.readDevice()
      if (settings.botShareEnabled) await serialize(start).catch(cause => { error = cause instanceof Error ? cause.message : 'Sharing service could not start' })
      emit()
    },
    getStatus,
    onSettingsChanged: (next: BotShareSettings) => serialize(() => sync(next)),
    pair: () => serialize(async () => {
      const paired = await pairRuntime()
      await store.saveDevice(paired)
      device = paired
      await start()
      error = null
      emit()
      return getStatus()
    }),
    revokeDevice: () => serialize(async () => {
      if (device) await revokeRuntimeDevice(device.deviceId)
      await store.clearDevice()
      device = null
      await stop()
      emit()
      return getStatus()
    }),
    createVisitor: (label: string) => serialize(async () => {
      if (!settings.botShareEnabled || !settings.botShareBotId) throw new Error('Sharing is disabled')
      return store.createVisitor(settings.botShareBotId, label.slice(0, 128))
    }),
    revokeVisitor: (id: string) => serialize(() => store.revokeVisitor(id)),
    listVisitors: () => store.listVisitors(),
    async dispose() { await stop(); events.clear() }
  }
}
