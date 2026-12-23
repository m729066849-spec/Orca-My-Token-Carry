import { isRecord } from './bot-share-crypto.ts'

export type ShareCursor = { epoch: string; sequence: number }
export function isShareCursor(value: unknown): value is ShareCursor {
  return isRecord(value) && Object.keys(value).length === 2 && typeof value.epoch === 'string' &&
    value.epoch.length > 0 && Number.isSafeInteger(value.sequence) && Number(value.sequence) >= 0
}

function textSlot(item: Record<string, unknown>) {
  const body = item.body
  if (!isRecord(body)) return undefined
  if (body.kind === 'message' && ['assistant', 'reasoning'].includes(String(body.role)) &&
      Array.isArray(body.blocks) && body.blocks.length === 1 && isRecord(body.blocks[0]) && body.blocks[0].type === 'text') {
    return { target: body.blocks[0], key: 'text', active: body.completedAt === undefined }
  }
  if (body.kind === 'tool-call' && isRecord(body.output)) {
    return { target: body.output, key: 'head', active: body.state === 'running' }
  }
  return undefined
}

export class BotShareStream {
  cursor?: ShareCursor
  epoch?: string
  readonly fullMap = new Map<string, string>()
  readonly items = new Map<string, Record<string, unknown>>()

  merge(value: unknown): { event?: Record<string, unknown>; needsSnapshot: boolean } {
    if (!isRecord(value)) return { needsSnapshot: false }
    const event = structuredClone(value)
    const rebuild = event.type === 'snapshot' || event.type === 'reset'
    const page = rebuild ? event.page : event.batch
    if (!isRecord(page)) return { event, needsSnapshot: false }
    if (rebuild) {
      this.fullMap.clear()
      this.items.clear()
      this.cursor = undefined
      this.epoch = typeof page.epoch === 'string' ? page.epoch : undefined
    }
    const window = isRecord(page.window) ? page.window : {}
    const cursor = rebuild ? (page.liveCursor ?? window.nextCursor) : page.cursor
    if (isShareCursor(cursor) && this.epoch && cursor.epoch !== this.epoch) {
      return { needsSnapshot: true }
    }
    if (!rebuild && isShareCursor(cursor) && this.cursor && cursor.epoch === this.cursor.epoch && cursor.sequence < this.cursor.sequence) return { needsSnapshot: false }
    for (const id of Array.isArray(page.removedItemIds) ? page.removedItemIds : []) {
      if (typeof id === 'string') { this.fullMap.delete(id); this.items.delete(id) }
    }
    const merged: Record<string, unknown>[] = []
    const completedTurns = new Set<string>()
    let needsSnapshot = false
    for (const raw of Array.isArray(page.items) ? page.items : []) {
      if (!isRecord(raw) || typeof raw.itemId !== 'string') continue
      const previous = this.items.get(raw.itemId)
      if (previous && typeof previous.revision === 'number' && typeof raw.revision === 'number' && raw.revision <= previous.revision) continue
      const slot = textSlot(raw)
      if (raw.textAppend !== undefined) {
        const append = raw.textAppend
        const base = this.fullMap.get(raw.itemId)
        if (!slot || !isRecord(append) || typeof append.text !== 'string' || base === undefined || append.from !== base.length) {
          needsSnapshot = true
          continue
        }
        slot.target[slot.key] = base + append.text
        delete raw.textAppend
      }
      if (slot && typeof slot.target[slot.key] === 'string' && slot.active && raw.shortened !== true) {
        this.fullMap.set(raw.itemId, slot.target[slot.key] as string)
      } else this.fullMap.delete(raw.itemId)
      this.items.set(raw.itemId, raw)
      merged.push(raw)
      if (isRecord(raw.body) && raw.body.kind === 'turn') {
        const turn = isRecord(raw.body.turn) ? raw.body.turn : raw.body
        if (turn.state !== 'running' && typeof turn.turnId === 'string') completedTurns.add(turn.turnId)
      }
    }
    if (completedTurns.size) for (const [id, item] of this.items) {
      if (isRecord(item.turnScope) && typeof item.turnScope.turnId === 'string' && completedTurns.has(item.turnScope.turnId)) this.fullMap.delete(id)
    }
    if (rebuild && (page.working === false || (isRecord(page.latestTurn) && isRecord(page.latestTurn.turn) && page.latestTurn.turn.state !== 'running'))) this.fullMap.clear()
    page.items = merged
    if (isShareCursor(cursor) && !needsSnapshot) { this.cursor = cursor; this.epoch = cursor.epoch }
    return { event, needsSnapshot }
  }
}
