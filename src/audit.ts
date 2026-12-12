import { Buffer } from 'node:buffer'
import type { HostResult } from 'orca/host'
import type { DispatchConfig, SessionRow, Summary, TaskCategory } from './protocol'

export type SourceAgent = 'claude' | 'codex' | 'antigravity'
export type HistorySession = HostResult<'agent.listSessions'>['sessions'][number]
export type Workspace = HostResult<'workspace.list'>['workspaces'][number]

export type Measurement = {
  agent: SourceAgent
  id: string
  model?: string
  cwd?: string
  workspaceId?: string
  workspaceLabel?: string
  updatedAt: number
  turns?: number
  totalTokens?: number
  subscriptionTokens?: number
  currentContext?: number
  peakContext?: number
  toolOutputBytes: number
  toolCalls: number
  readCalls: number
  writeCalls: number
  task?: TaskCategory
}

export type LedgerSession = SessionRow & {
  sessionId: string
  workspaceId: string | null
  running: boolean
  subscriptionTokens: number
}

type Entry = Record<string, unknown>

export function object(value: unknown): Entry {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Entry : {}
}

function records(value: unknown): Entry[] {
  return Array.isArray(value) ? value.map(object) : []
}

function string(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

function timestamp(value: unknown): number {
  return count(value) || Date.parse(string(value)) || 0
}

function textBytes(value: unknown): number {
  if (typeof value === 'string') return Buffer.byteLength(value)
  if (Array.isArray(value)) return value.reduce((bytes: number, part) => bytes + textBytes(object(part).text ?? part), 0)
  return value && typeof value === 'object' ? Buffer.byteLength(JSON.stringify(value)) : 0
}

function classifyTask(value: string): TaskCategory | undefined {
  if (/主脑|总控|调度|编排|orchestrat|coordinat|\.orca[\\/]bots/i.test(value)) return '主脑调度'
  if (/前端|界面|样式|\bui\b|frontend|react|vue|tsx|css/i.test(value)) return '前端/UI'
  if (/后端|协议|接口|数据库|backend|graphql|\bapi\b|schema|postgres|server/i.test(value)) return '后端/协议'
  if (/运维|杂活|部署|日志|deploy|docker|nginx|\bci\b|日志轮转/i.test(value)) return '运维/杂活'
  if (/调研|探路|定位|审计|核查|排查|research|investigat|audit|look around/i.test(value)) return '调研探路'
}

export function billing(model?: string | null): SessionRow['billing'] {
  if (/deepseek|hy4flash-free/i.test(model ?? '')) return 'free'
  if (/gpt-[56]|\bastra\b|\bpro\b|claude|opus|sonnet|ergo|gemini|antigravity/i.test(model ?? '')) return 'subscription'
  return 'unknown'
}

function modelName(value: unknown): string | undefined {
  const name = string(value).trim().replace(/:(?:max|high|medium|low|minimal)$/i, '')
  return /^[a-z\d][a-z\d_.:/-]{0,127}$/i.test(name) ? name : undefined
}

function emptyMeasurement(agent: SourceAgent, id: string): Measurement {
  return { agent, id, updatedAt: 0, toolOutputBytes: 0, toolCalls: 0, readCalls: 0, writeCalls: 0 }
}

type Usage = { input: number; total: number; paid: number | undefined }

function usage(input: number, total: number, model?: string): Usage {
  const pool = billing(model)
  return { input, total, paid: pool === 'unknown' ? undefined : pool === 'subscription' ? total : 0 }
}

function applyUsage(result: Measurement, sample: Usage): void {
  result.totalTokens = (result.totalTokens ?? 0) + sample.total
  result.currentContext = sample.input
  result.peakContext = Math.max(result.peakContext ?? 0, sample.input)
  if (sample.paid !== undefined) result.subscriptionTokens = (result.subscriptionTokens ?? 0) + sample.paid
}

function toolType(name: string, input: unknown): 'read' | 'write' | 'other' {
  const tool = name.toLowerCase().split('__').at(-1) ?? ''
  if (/^(?:read|glob|grep|list|find|search|rg|view|fetch|websearch|webfetch)(?:$|[_-])/.test(tool) ||
    /^(?:readfile|listdir|fileread|listfiles|searchfiles)$/.test(tool)) return 'read'
  if (/^(?:apply_patch|edit|write|replace|create|delete|move|multiedit)(?:$|[_-])/.test(tool)) return 'write'

  const args = object(input)
  const raw = args.cmd ?? args.command ?? args.CommandLine ?? input
  const cmd = Array.isArray(raw) ? raw.filter(part => typeof part === 'string').slice(0, 4).join(' ') : string(raw)
  // Chained shell commands and redirects can change files even when the first program only reads.
  if (/[;&|><\r\n]/.test(cmd)) return 'other'
  if (/^\s*(?:rg|ls|cat|head|tail|pwd|grep|wc|Get-Content|Get-ChildItem|Select-String)\b|^\s*git\s+(?:status|log|diff|show|ls-files)\b/i.test(cmd)) return 'read'
  if (/^\s*(?:mkdir|touch|cp|mv|rm|Copy-Item|Move-Item|Remove-Item|Set-Content)\b|^\s*git\s+(?:add|commit|apply)\b/i.test(cmd)) return 'write'
  return 'other'
}

export function transcriptParser(agent: SourceAgent, fallbackId: string) {
  const result = emptyMeasurement(agent, fallbackId)
  const calls = new Set<string>()
  const outputs = new Map<string, number>()
  const steps = new Set<number>()
  const turns = new Set<string>()
  const claudeUsage = new Map<string, Usage>()
  let claudeLatest: Usage | undefined
  let codexTotal: number | undefined
  let codexTotalsKey = ''
  let userTurns = 0
  let firstUserSeen = false
  let event = 0

  function noteUser(text: string): void {
    const excerpt = text.trimStart().slice(0, 500)
    if (firstUserSeen || !excerpt ||
      /^(?:# AGENTS\.md|# Orca:|<(?:system-reminder|environment_context|user_instructions|permissions|INSTRUCTIONS)\b)/i.test(excerpt)) return
    firstUserSeen = true
    result.task = classifyTask(excerpt)
  }

  function recordTool(id: string, name: string, input: unknown): void {
    if (!name || calls.has(id)) return
    calls.add(id)
    result.toolCalls++
    const type = toolType(name, input)
    if (type === 'read') result.readCalls++
    if (type === 'write') result.writeCalls++
  }

  function recordOutput(id: string, bytes: number): void {
    const previous = outputs.get(id) ?? 0
    if (bytes <= previous) return
    outputs.set(id, bytes)
    result.toolOutputBytes += bytes - previous
  }

  function claude(row: Entry): void {
    if (row.type !== 'user' && row.type !== 'assistant') return
    result.id = string(row.sessionId) || result.id
    result.cwd = string(row.cwd) || result.cwd
    const message = object(row.message)
    const blocks = records(message.content)
    const rowId = string(row.uuid) || String(event)
    if (row.type === 'user') {
      const text = string(message.content) || blocks.filter(block => block.type === 'text').map(block => string(block.text)).join('\n')
      if (!row.isMeta && !row.isCompactSummary && (text.trim() || blocks.some(block => block.type === 'image')) &&
        !blocks.some(block => block.type === 'tool_result') && !/^\s*<system-reminder>/i.test(text)) {
        turns.add(rowId)
        noteUser(text)
      }
      blocks.forEach((block, i) => {
        if (block.type === 'tool_result') recordOutput(string(block.tool_use_id) || `${rowId}:${i}`, textBytes(block.content))
      })
      return
    }
    const model = modelName(message.model)
    if (model && !model.startsWith('synthetic')) result.model = model
    const id = string(message.id) || rowId
    const tokens = object(message.usage)
    if (Object.keys(tokens).length) {
      const input = count(tokens.input_tokens) + count(tokens.cache_read_input_tokens) + count(tokens.cache_creation_input_tokens)
      claudeLatest = usage(input, input + count(tokens.output_tokens), result.model)
      claudeUsage.set(id, claudeLatest)
    }
    blocks.forEach((block, i) => {
      if (block.type === 'tool_use') recordTool(string(block.id) || `${id}:${i}`, string(block.name), block.input)
    })
  }

  function codex(row: Entry): void {
    const payload = object(row.payload)
    const type = payload.type
    if (row.type === 'session_meta') {
      result.id = string(payload.id) || string(payload.session_id) || result.id
      result.cwd = string(payload.cwd) || result.cwd
      result.model = modelName(object(object(payload.base_instructions).provenance).model) ?? result.model
    } else if (row.type === 'turn_context') {
      result.model = modelName(payload.model) ?? result.model
      result.cwd = string(payload.cwd) || result.cwd
    } else if (row.type === 'event_msg') {
      if (type === 'thread_settings_applied') result.model = modelName(object(payload.thread_settings).model) ?? result.model
      if (type === 'task_started' && payload.turn_id) turns.add(string(payload.turn_id))
      if (type === 'user_message') {
        userTurns++
        noteUser(string(payload.message))
      }
      if (type !== 'token_count') return
      const info = object(payload.info)
      const total = object(info.total_token_usage)
      const last = object(info.last_token_usage)
      const hasTotal = Object.keys(total).length > 0
      const totalKey = JSON.stringify(total)
      if (Object.keys(last).length) {
        // Codex input includes cached input, and output includes reasoning.
        const input = count(last.input_tokens)
        if (!hasTotal || totalKey !== codexTotalsKey) {
          applyUsage(result, usage(input, input + count(last.output_tokens), result.model))
        } else {
          result.currentContext = input
          result.peakContext = Math.max(result.peakContext ?? 0, input)
        }
      }
      if (hasTotal) {
        codexTotal = count(total.input_tokens) + count(total.output_tokens) || count(total.total_tokens)
        codexTotalsKey = totalKey
      }
    } else if (row.type === 'response_item') {
      const id = string(payload.call_id) || String(event)
      if (type === 'function_call' || type === 'custom_tool_call') {
        const input = string(payload.arguments).slice(0, 4096)
        let parsed: unknown = payload.input
        try { parsed = JSON.parse(input) } catch { /* plain custom-tool input */ }
        recordTool(id, string(payload.name), parsed)
      }
      if (type === 'function_call_output' || type === 'custom_tool_call_output') recordOutput(id, textBytes(payload.output))
      if (type === 'message' && payload.role === 'user' && !firstUserSeen) {
        noteUser(records(payload.content).map(block => string(block.text)).join('\n'))
      }
    }
  }

  function antigravity(row: Entry): void {
    if (typeof row.step_index === 'number') {
      if (steps.has(row.step_index)) return
      steps.add(row.step_index)
    }
    result.id = string(row.session_id) || result.id
    result.cwd = string(row.cwd) || result.cwd
    result.workspaceId = string(row.workspace_id) || result.workspaceId
    if (row.type === 'USER_INPUT' && (row.source === 'USER_EXPLICIT' || !row.source)) {
      userTurns++
      noteUser(string(row.content))
    }
    const model = modelName(row.model)
    if (model) result.model = model
    if (typeof row.input_tokens === 'number' || typeof row.output_tokens === 'number') {
      const input = count(row.input_tokens) + count(row.cache_read_tokens)
      applyUsage(result, usage(input, input + count(row.output_tokens), result.model))
    }
    records(row.tool_calls).forEach((tool, i) => {
      const fn = object(tool.function)
      recordTool(string(tool.id) || `${event}:${i}`, string(tool.name || fn.name), tool.input ?? tool.args)
      recordOutput(string(tool.id) || `${event}:${i}`, textBytes(tool.result ?? tool.output))
    })
    if (/TOOL.*(?:RESULT|OUTPUT)/.test(string(row.type))) {
      recordOutput(string(row.call_id) || String(event), textBytes(row.content ?? row.output))
    }
  }

  return {
    add(line: string) {
      let row: Entry
      try { row = object(JSON.parse(line)) } catch { return }
      event++
      result.updatedAt = Math.max(result.updatedAt, timestamp(row.timestamp ?? row.created_at))
      if (agent === 'claude') claude(row)
      if (agent === 'codex') codex(row)
      if (agent === 'antigravity') antigravity(row)
    },
    addOversizedOutput(prefix: string, bytes: number) {
      // Avoid parsing a multi-megabyte tool result on the hook worker's event loop.
      if (/"type"\s*:\s*"(?:tool_result|function_call_output|custom_tool_call_output|TOOL_RESULT|TOOL_OUTPUT)"/.test(prefix)) {
        const id = /"(?:tool_use_id|call_id)"\s*:\s*"([^"]+)"/.exec(prefix)?.[1]
        recordOutput(id || `large:${++event}`, bytes)
      }
    },
    finish(): Measurement | undefined {
      if (!event) return
      const snapshot = { ...result, turns: turns.size || userTurns }
      if (agent === 'claude') {
        for (const sample of claudeUsage.values()) applyUsage(snapshot, sample)
        snapshot.currentContext = claudeLatest?.input
      }
      if (agent === 'codex' && codexTotal !== undefined) {
        const measuredTotal = snapshot.totalTokens ?? 0
        const measuredPaid = snapshot.subscriptionTokens
        snapshot.totalTokens = codexTotal
        if (measuredPaid !== undefined) {
          const remainder = Math.max(0, codexTotal - measuredTotal)
          snapshot.subscriptionTokens = Math.min(codexTotal, measuredPaid + (billing(snapshot.model) === 'subscription' ? remainder : 0))
        }
      }
      return snapshot
    }
  }
}

export function readUsageIndex(agent: 'claude' | 'codex', json: unknown): Measurement[] {
  return records(object(json).sessions).flatMap(row => {
    const id = string(row.sessionId)
    if (!id) return []
    const result = emptyMeasurement(agent, id)
    const locations = records(row.locationBreakdown).sort((a, b) =>
      count(b.inputTokens) + count(b.outputTokens) - count(a.inputTokens) - count(a.outputTokens))
    const location = locations[0] ?? {}
    result.workspaceId = string(row.primaryWorktreeId || location.worktreeId) || undefined
    result.workspaceLabel = string(row.primaryProjectLabel || location.projectLabel) || undefined
    result.updatedAt = timestamp(row.lastTimestamp)
    result.model = modelName(row.model ?? row.primaryModel)
    result.cwd = string(row.lastCwd) || undefined
    if (typeof row.turnCount === 'number') result.turns = count(row.turnCount)
    const io = count(row.totalInputTokens) + count(row.totalOutputTokens)
    result.totalTokens = agent === 'claude'
      ? io + count(row.totalCacheReadTokens) + count(row.totalCacheWriteTokens)
      : io || count(row.totalTokens)
    const modelBreakdown = records(row.modelBreakdown)
    if (modelBreakdown.length) {
      result.subscriptionTokens = modelBreakdown.reduce((total, item) => billing(modelName(item.modelKey)) === 'subscription'
        ? total + (count(item.inputTokens) + count(item.outputTokens) || count(item.totalTokens)) : total, 0)
    }
    return [result]
  })
}

export function sessionKey(agent: string, id: string): string {
  return `${agent}:${id.toLowerCase()}`
}

export function localWorkspace(workspace: Workspace): boolean {
  const path = workspace.path.replaceAll('\\', '/')
  return (workspace.hostId === null || workspace.hostId === 'local') &&
    /^(?:[a-z]:\/|\/(?!\/))/i.test(path) &&
    !/^(?:ssh|runtime):|^\/{2}(?:wsl\.localhost|wsl\$)(?:\/|$)/i.test(path)
}

export function workspacePath(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '')
  return /^[a-z]:/i.test(normalized) ? normalized.toLowerCase() : normalized
}

export function waterline(turns: number, context: number | null, config: DispatchConfig): number {
  return Math.max(turns / config.maxTurnsThreshold, (context ?? 0) / config.maxContextTokensThreshold)
}

export function assembleLedger(
  history: HistorySession[], workspaces: Workspace[], measured: Iterable<Measurement>, indexes: Iterable<Measurement>,
  config: DispatchConfig
): LedgerSession[] {
  const byId = new Map(workspaces.map(workspace => [workspace.id, workspace]))
  const byPath = new Map(workspaces.filter(localWorkspace).map(workspace => [workspacePath(workspace.path), workspace]))
  type Identity = { history?: HistorySession; raw?: Measurement; index?: Measurement }
  const sessions = new Map<string, Identity>()
  for (const row of history) sessions.set(sessionKey(row.agent, row.sessionId), { history: row })
  for (const [field, rows] of [['raw', measured], ['index', indexes]] as const) {
    for (const row of rows) {
      const key = sessionKey(row.agent, row.id)
      const match = sessions.get(key) ?? {}
      if ((match[field]?.updatedAt ?? -1) > row.updatedAt) continue
      match[field] = row
      sessions.set(key, match)
    }
  }
  const ledger: LedgerSession[] = []
  for (const [key, { history, raw, index }] of sessions) {
    const agent = (history?.agent ?? raw?.agent ?? index?.agent)!
    const sessionId = (history?.sessionId ?? raw?.id ?? index?.id)!
    // History can include WSL. Only associate native filesystem paths and usage indexes with local history.
    const nativeHistory = !history || history.hostId === 'local'
    const measurement = nativeHistory ? raw : undefined
    const aggregate = nativeHistory ? index : undefined
    const cwd = measurement?.cwd ?? aggregate?.cwd
    const workspaceId = history?.workspaceId ?? measurement?.workspaceId ?? aggregate?.workspaceId ??
      (cwd ? byPath.get(workspacePath(cwd))?.id : undefined) ?? null
    const workspace = workspaceId ? byId.get(workspaceId) : undefined
    const model = measurement?.model ?? aggregate?.model ?? null
    const pool = billing(model)
    const knownTurns = measurement?.turns ?? aggregate?.turns
    // History gives a message count, so estimate complete user/assistant pairs. Never use that estimate to block a hook.
    const turns = knownTurns ?? Math.ceil((history?.messageCount ?? 0) / 2)
    const currentContext = measurement?.currentContext ?? null
    const ratio = waterline(turns, currentContext, config)
    const totalTokens = measurement?.totalTokens ?? aggregate?.totalTokens ?? history?.totalTokens ?? 0
    const paid = measurement?.totalTokens === undefined
      ? aggregate?.subscriptionTokens
      : measurement.subscriptionTokens
    const subscriptionTokens = Math.min(totalTokens, paid ?? (pool === 'subscription' ? totalTokens : 0))
    const toolOutputBytes = measurement?.toolOutputBytes ?? 0
    const calls = measurement?.toolCalls || 1
    const taskCategory = measurement?.task ?? classifyTask((history?.title ?? '').slice(0, 500)) ??
      classifyTask(cwd ?? workspace?.path ?? '') ??
      ((measurement?.writeCalls ?? 0) > 0 ? '后端/协议' : '调研探路')
    let wasteCategory: SessionRow['wasteCategory'] = null
    if (ratio >= 1) wasteCategory = 'C_SNOWBALL'
    else if (toolOutputBytes >= 2 * 1024 * 1024) wasteCategory = 'B_LARGE_IO'
    else if (pool === 'free') wasteCategory = 'FREE_POOL'
    else if (pool === 'subscription') {
      wasteCategory = (measurement?.readCalls ?? 0) / calls >= 0.75 && (measurement?.writeCalls ?? 0) / calls < 0.15
        ? 'A_PAID_SCOUT' : 'E_EFFICIENT'
    }
    ledger.push({
      key, agent, sessionId, workspaceId, running: history?.running ?? false,
      workspace: (workspace?.name ?? aggregate?.workspaceLabel ?? cwd?.split(/[\\/]/).filter(Boolean).at(-1) ?? '未关联工作区').slice(0, 160),
      model, turns, estimatedTurns: knownTurns === undefined, currentContext, peakContext: measurement?.peakContext ?? null,
      totalTokens, subscriptionTokens, toolOutputBytes, billing: pool, taskCategory, wasteCategory,
      waterline: ratio >= 1 ? 'over' : ratio >= 0.75 ? 'near' : 'healthy',
      updatedAt: Math.max(history?.updatedAt ?? 0, measurement?.updatedAt ?? 0, aggregate?.updatedAt ?? 0)
    })
  }
  return ledger.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function summarize(sessions: LedgerSession[]): Summary {
  const summary: Summary = {
    sessionCount: sessions.length, totalTokens: 0, subscriptionTokens: 0, subscriptionShare: 0,
    conservativeSavingsTokens: 0, nearCount: 0, overCount: 0
  }
  for (const row of sessions) {
    summary.totalTokens += row.totalTokens
    summary.subscriptionTokens += row.subscriptionTokens
    // Use only the observed read-heavy subscription work that could be moved to a free model.
    if (row.wasteCategory === 'A_PAID_SCOUT') summary.conservativeSavingsTokens += Math.floor(row.subscriptionTokens * 0.25)
    if (row.waterline === 'near') summary.nearCount++
    if (row.waterline === 'over') summary.overCount++
  }
  summary.subscriptionShare = summary.totalTokens ? summary.subscriptionTokens / summary.totalTokens : 0
  return summary
}
