import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import type { HostResult } from 'orca/host'
import type { BotChatInfo } from './kernel'
import type { SessionLink } from './session-links'
import { compactAgent, getRuleForAgent, waterlineTone, type CompactRulesByAgent } from './compact-rules'
import {
  depthTiers,
  limits,
  occupancyCategories,
  taskCategories,
  type DepthTier,
  type DispatchConfig,
  type OccupancyCategory,
  type OccupancyItem,
  type SessionRow,
  type Summary,
  type TaskCategory,
  type TopConsumer
} from './protocol'

export type SourceAgent = 'claude' | 'codex' | 'antigravity'
export type HistorySession = HostResult<'agent.listSessions'>['sessions'][number]
export type Workspace = HostResult<'workspace.list'>['workspaces'][number]

export type LiveAgentInfo = {
  liveSource?: 'host' | 'remote_known'
  orcaSessionId: string | null
  nativeId?: string
  hostId?: string | null
  workspaceId?: string | null
  placementCount?: number
  kind: 'chat' | 'terminal'
  agent: string
  state: 'working' | 'blocked' | 'waiting' | 'done' | 'offline'
  worktreeId: string | null
  workspace: string | null
  workspacePath?: string
  paneKey: string | null
  terminalId: string | null
  title: string | null
  updatedAt: number
}

export type ConsumerRecord = {
  id: string
  category: OccupancyCategory
  label: string
  bytes: number
  tokens: number
  turn: number
}

export type TpsHop = { startedAt: number; endedAt: number; outputTokens: number }

type TpsMetrics = Pick<SessionRow, 'effectiveTps' | 'tpsHopCount' | 'lastHopTps' | 'lastHopAt' |
  'hopP50Tps' | 'hopP90Tps' | 'netLlmDurationMs' | 'tpsOutputTokens' | 'strippedToolDurationMs' |
  'tpsPrecision' | 'activeHopStartedAt' | 'activeHopIndex'>

export type Measurement = TpsMetrics & {
  agent: SourceAgent
  id: string
  title?: string
  model?: string
  cwd?: string
  workspaceId?: string
  workspaceLabel?: string
  createdAt?: number
  updatedAt: number
  lastAgentReplyAt: number
  pendingToolCalls: number
  awaitingAgentReply: boolean
  safePoint: boolean
  fileMtimeMs?: number
  turns?: number
  toolSteps?: number
  totalInputTokens?: number
  totalTokens?: number
  cachedInputTokens?: number
  freshInputTokens?: number
  totalOutputTokens?: number
  hasTokenBreakdown?: boolean
  hasRecordedTokenUsage?: boolean
  rolloutStart?: string
  claudeMessageUsage?: ReadonlyMap<string, TokenSample>
  claudeMessagePrefix?: readonly string[]
  tpsHops?: TpsHop[]
  currentContext?: number
  peakContext?: number
  toolOutputBytes: number
  toolCalls: number
  readCalls: number
  writeCalls: number
  occupancyBytes: Record<OccupancyCategory, number>
  occupancyTokens: Record<OccupancyCategory, number>
  topConsumers: TopConsumer[]
  firstUserPrompt?: string
  touchedPaths: string[]
  task?: TaskCategory
}

export type LedgerSession = Omit<SessionRow, 'compactCapability' | 'compactStatus' | 'compactStatusDetail'> & {
  liveSource: 'host' | 'remote_known' | 'bot' | null
  liveActivityAt: number
  transcriptActivityAt: number
  hostId: string | null
  workspaceId: string | null
  workspacePath: string | null
  targetable: boolean
  targetReason: string | null
  paneKey: string | null
  durationMs: number | null
  toolCalls: number | null
  lastAgentReplyAt: number
  pendingToolCalls: number
  awaitingAgentReply: boolean
  safePoint: boolean
  fileMtimeMs?: number
  claudeMessageUsage?: { cwd: string; samples: ReadonlyMap<string, TokenSample>; prefix?: readonly string[] }
}

type Entry = Record<string, unknown>

export function object(value: unknown): Entry {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Entry : {}
}

function records(value: unknown): Entry[] {
  return Array.isArray(value) ? value.map(object) : []
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
}

function timestamp(value: unknown): number {
  return count(value) || Date.parse(str(value)) || 0
}

function emptyCategoryMap(): Record<OccupancyCategory, number> {
  return {
    file_read: 0,
    search_grep: 0,
    shell_logs: 0,
    large_payload: 0,
    code_edit: 0,
    reasoning_reply: 0,
    prompt_system: 0
  }
}

function estimateTokens(bytes: number, sample = ''): number {
  if (bytes <= 0) return 0
  let nonAscii = 0
  const inspectLen = Math.min(sample.length, 256)
  for (let i = 0; i < inspectLen; i++) {
    if (sample.charCodeAt(i) > 127) nonAscii++
  }
  const cjkRatio = inspectLen > 0 ? nonAscii / inspectLen : 0
  const bytesPerToken = cjkRatio > 0.2 ? 2.8 : 3.8
  return Math.max(1, Math.round(bytes / bytesPerToken))
}

function textInfo(value: unknown): { bytes: number; sample: string } {
  if (typeof value === 'string') {
    return { bytes: Buffer.byteLength(value), sample: value.slice(0, 512) }
  }
  if (Array.isArray(value)) {
    let bytes = 0
    let sample = ''
    for (const part of value) {
      const partObj = object(part)
      const info = textInfo(partObj.text ?? partObj.content ?? part)
      bytes += info.bytes
      if (sample.length < 512 && info.sample) sample += info.sample.slice(0, 512 - sample.length)
    }
    return { bytes, sample }
  }
  if (value && typeof value === 'object') {
    const serialized = JSON.stringify(value)
    return { bytes: Buffer.byteLength(serialized), sample: serialized.slice(0, 512) }
  }
  return { bytes: 0, sample: '' }
}

function shortPath(raw: string): string {
  const cleaned = raw.trim().replaceAll('\\', '/').replace(/\/+$/, '')
  if (!cleaned) return ''
  const parts = cleaned.split('/').filter(Boolean)
  if (parts.length <= 2) return parts.join('/')
  return parts.slice(-2).join('/')
}

function compactText(raw: string, maxLen = 54): string {
  const flat = raw.replace(/\s+/g, ' ').trim()
  return flat.length > maxLen ? `${flat.slice(0, maxLen - 1)}…` : flat
}

const LARGE_PAYLOAD_BYTES = 32 * 1024

function looksStructuredPayload(sample: string): boolean {
  const trimmed = sample.trimStart()
  if (!trimmed) return false
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return true
  if (/^<!doctype\s+html|^<html\b|^<div\b|^<svg\b|^<\?xml\b/i.test(trimmed)) return true
  if (/(?:\bSELECT\b.+\bFROM\b|\bINSERT\s+INTO\b|\bCREATE\s+TABLE\b)/i.test(trimmed)) return true
  if (/"[a-zA-Z0-9_-]+"\s*:\s*(?:["{[\d]|true|false|null)/.test(trimmed)) return true
  return false
}

function extractCommandString(input: unknown): string {
  const args = object(input)
  const raw = args.cmd ?? args.command ?? args.CommandLine ?? (typeof input === 'string' ? input : '')
  if (Array.isArray(raw)) return raw.filter(p => typeof p === 'string').join(' ')
  return str(raw)
}

function extractPathFromInput(input: unknown): string {
  const args = object(input)
  const candidate = args.file_path ?? args.path ?? args.Path ?? args.TargetFile ?? args.AbsolutePath ??
    args.SearchPath ?? args.DirectoryPath ?? args.SearchDirectory ?? args.uri ?? args.url ?? ''
  return str(candidate)
}

function classifyTool(name: string, input: unknown): {
  category: OccupancyCategory
  label: string
  path?: string
  readLike: boolean
  writeLike: boolean
} {
  const rawTool = name.trim()
  const tool = rawTool.toLowerCase().split('__').at(-1) ?? ''
  const args = object(input)
  const filePath = extractPathFromInput(input)
  const cmd = extractCommandString(input)

  if (/^(?:edit|write|multiedit|notebookedit|apply_patch|replace_file_content|multi_replace_file_content|create_file|patch|write_to_file|edit_file|write_file)(?:$|[_-])/.test(tool)) {
    let target = shortPath(filePath)
    if (!target && typeof input === 'string') {
      const m = /\*\*\*\s+(?:Update|Add|Delete)\s+File:\s+([^\r\n]+)/.exec(input)
      if (m) target = shortPath(m[1])
    }
    return {
      category: 'code_edit',
      label: target ? `编辑 ${target}` : rawTool,
      path: filePath || target,
      readLike: false,
      writeLike: true
    }
  }

  if (/^(?:webfetch|web_fetch|fetch|read_url_content|browser|playwright|snapshot|http|curl|sql|query|db_query)/.test(tool) ||
    /(?:snapshot|dom|screenshot|fetch|crawl)/.test(tool)) {
    const url = str(args.url ?? args.Url ?? args.uri ?? args.query ?? '')
    return {
      category: 'large_payload',
      label: url ? compactText(url, 48) : `${rawTool} 载荷`,
      path: url || undefined,
      readLike: true,
      writeLike: false
    }
  }

  if (/^(?:grep|glob|find|list|search|rg|ls|find_by_name|grep_search|list_dir|list_resources|search_files|listfiles|listdir)(?:$|[_-])/.test(tool)) {
    const pattern = str(args.pattern ?? args.Query ?? args.query ?? args.Pattern ?? '')
    const scope = shortPath(filePath)
    const detail = [pattern ? `"${compactText(pattern, 24)}"` : '', scope].filter(Boolean).join(' ')
    return {
      category: 'search_grep',
      label: detail ? `${rawTool} ${detail}` : rawTool,
      path: filePath || undefined,
      readLike: true,
      writeLike: false
    }
  }

  if (/^(?:read|view|cat|open_file|read_file|view_file|view_file_outline|view_code_item|read_resource|fileread|readfile)(?:$|[_-])/.test(tool)) {
    const target = shortPath(filePath)
    return {
      category: 'file_read',
      label: target || rawTool,
      path: filePath || undefined,
      readLike: true,
      writeLike: false
    }
  }

  if (/^(?:bash|powershell|run_command|shell|exec_command|execute|terminal|cmd|command)/.test(tool) || cmd) {
    const trimmed = cmd.trim()
    const simpleCmd = !/[;&|><\r\n]/.test(trimmed)
    if (simpleCmd && /^\s*(?:cat|head|tail|Get-Content)\b/i.test(trimmed)) {
      return { category: 'file_read', label: compactText(trimmed, 48), readLike: true, writeLike: false }
    }
    if (simpleCmd && /^\s*(?:rg|grep|find|ls|tree|Get-ChildItem|Select-String)\b/i.test(trimmed)) {
      return { category: 'search_grep', label: compactText(trimmed, 48), readLike: true, writeLike: false }
    }
    if (/^\s*(?:curl|wget|Invoke-WebRequest|Invoke-RestMethod|psql|mysql|sqlite3)\b/i.test(trimmed)) {
      return { category: 'large_payload', label: compactText(trimmed, 48), readLike: true, writeLike: false }
    }
    const writeLike = /^\s*(?:mkdir|touch|cp|mv|rm|git\s+(?:add|commit|apply|checkout|merge)|Set-Content|Out-File)\b/i.test(trimmed)
    return {
      category: 'shell_logs',
      label: trimmed ? compactText(trimmed, 48) : rawTool,
      readLike: simpleCmd && /^\s*git\s+(?:status|log|diff|show|ls-files)\b/i.test(trimmed),
      writeLike
    }
  }

  if (/read|get|view|list/.test(tool)) {
    return { category: 'file_read', label: shortPath(filePath) || rawTool, path: filePath || undefined, readLike: true, writeLike: false }
  }
  return { category: 'shell_logs', label: shortPath(filePath) || rawTool, path: filePath || undefined, readLike: false, writeLike: false }
}

function modelName(value: unknown): string | undefined {
  const name = str(value).trim().replace(/:(?:max|high|medium|low|minimal)$/i, '')
  return /^[a-z\d][a-z\d_.:/-]{0,127}$/i.test(name) ? name : undefined
}

export function extractRealUserPrompt(raw: string): string {
  let text = raw.trim()
  if (!text) return ''
  // Strip Orca dispatched worker preamble if present so we classify the actual task.
  const taskMarker = text.indexOf('=== TASK ===')
  if (taskMarker >= 0) {
    text = text.slice(taskMarker + '=== TASK ==='.length).trim()
  }
  // Strip AGENTS.md / system wrappers at the start.
  text = text
    .replace(/^<USER_REQUEST>\s*/i, '')
    .replace(/<\/USER_REQUEST>\s*$/i, '')
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, '')
    .replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, '')
    .replace(/<user_instructions>[\s\S]*?<\/user_instructions>/gi, '')
    .replace(/<permissions[^>]*>[\s\S]*?<\/permissions>/gi, '')
    .trim()
  if (!text || /^(?:#\s*AGENTS\.md|#\s*Orca:|<INSTRUCTIONS\b)/i.test(text)) return ''
  return text.slice(0, 600)
}

const taskPatterns: Record<TaskCategory, RegExp> = {
  planning_coord: /主脑|总控|调度|编排|拆解|需求|规划|路线图|分片|并行|orchestrat|coordinat|roadmap|dispatch|sub-task|plan\b/gi,
  plugin_infra: /插件|脚手架|工程基建|构建配置|工具链|orca-plugin|plugin|tsconfig|eslint|vite|webpack|monorepo|harness|sdk|cli\b/gi,
  protocol_crawl: /协议|逆向|抓包|爬虫|采集|加密|签名|反编译|模拟|frida|mitm|har\b|crawl|scrape|reverse|proto|websocket|handshake|deobfuscat|hook/gi,
  database_sql: /数据库|迁移|建表|索引|慢查询|分库|分表|postgres|mysql|sqlite|redis|prisma|alembic|migration|schema|\bsql\b|orm\b/gi,
  devops_deploy: /部署|运维|容器|发版|流水线|服务器|网关|证书|systemd|docker|k8s|kubernetes|nginx|caddy|pm2|ci\/cd|deploy|release|ssh|vps|cron|backup/gi,
  testing_bench: /测试|压测|基准|单测|回归|验收|覆盖率|pytest|jest|vitest|playwright|benchmark|stress|e2e|unit\s*test|mock|fixture/gi,
  bug_log_diag: /排障|报错|崩溃|异常|日志|修复|诊断|根因|定位|排查|bug|fix|error|crash|stack|trace|debug|hotfix|incident|diagnos|timeout|50[0234]/gi,
  frontend_ui: /前端|界面|样式|组件|动画|布局|弹窗|页面|侧边栏|主题|视觉|交互|html|css|ui\b|ux\b|frontend|react|vue|svelte|tailwind|panel|canvas|dom\b/gi,
  backend_api: /后端|接口|服务|路由|鉴权|中间件|队列|业务|状态机|api\b|backend|endpoint|controller|service|grpc|graphql|rest|auth|server/gi,
  code_research: /调研|探路|检索|架构|分析|梳理|审计|核查|阅读|研究|总结|research|investigat|audit|explore|survey|review|understand|docs/gi
}

function matchHits(rx: RegExp, text: string): number {
  if (!text) return 0
  const matches = text.match(rx)
  return matches ? Math.min(4, matches.length) : 0
}

const extPatterns: Partial<Record<TaskCategory, RegExp>> = {
  frontend_ui: /\.(?:tsx|jsx|css|scss|less|html|vue|svelte)$/i,
  database_sql: /\.(?:sql|prisma)$|migrations?[\\/]/i,
  devops_deploy: /(?:dockerfile|docker-compose|nginx|caddy|systemd|\.github\/workflows|\.ya?ml$|\.sh$)/i,
  testing_bench: /(?:\.(?:test|spec)\.[a-z]+$|__tests__|pytest|bench)/i,
  plugin_infra: /(?:orca-plugin\.json|tsconfig\.json|package\.json|eslint|vite\.config)/i,
  protocol_crawl: /(?:proto|crawl|spider|har|mitm|frida|reverse|packet|decrypt)/i,
  backend_api: /\.(?:go|rs|py|java|kt|cs|php|rb|ts)$/i
}

export function classifyTaskCategory(input: {
  prompt?: string
  title?: string
  workspace?: string
  paths?: string[]
  readCalls?: number
  writeCalls?: number
  toolCalls?: number
  dominantOccupancy?: OccupancyCategory
}): TaskCategory {
  const scores = new Map<TaskCategory, number>()
  for (const cat of taskCategories) scores.set(cat, 0)

  const addScore = (cat: TaskCategory, weight: number) => {
    scores.set(cat, (scores.get(cat) ?? 0) + weight)
  }

  const promptText = input.prompt ?? ''
  const titleText = input.title ?? ''
  const wsText = input.workspace ?? ''

  for (const cat of taskCategories) {
    const rx = taskPatterns[cat]
    const pHits = matchHits(rx, promptText)
    const tHits = matchHits(rx, titleText)
    const wHits = matchHits(rx, wsText)
    if (pHits) addScore(cat, 4 + pHits)
    if (tHits) addScore(cat, 3 + tHits)
    if (wHits) addScore(cat, 1.5 + wHits * 0.5)
  }

  const paths = input.paths ?? []
  if (paths.length) {
    for (const [cat, rx] of Object.entries(extPatterns) as [TaskCategory, RegExp][]) {
      let hits = 0
      for (const p of paths) {
        if (rx.test(p)) hits++
      }
      if (hits > 0) {
        // Generic backend file extensions get lighter weight than specialized ones
        const unit = cat === 'backend_api' ? 1 : 2.5
        addScore(cat, Math.min(4, hits * unit))
      }
    }
  }

  if (input.dominantOccupancy === 'large_payload') addScore('protocol_crawl', 1.5)
  if (input.dominantOccupancy === 'shell_logs' && (input.writeCalls ?? 0) === 0) addScore('bug_log_diag', 1)

  let best: TaskCategory = 'code_research'
  let bestScore = 0
  for (const cat of taskCategories) {
    const s = scores.get(cat) ?? 0
    if (s > bestScore) {
      bestScore = s
      best = cat
    }
  }

  if (bestScore > 0) return best
  if ((input.writeCalls ?? 0) > 0) return 'backend_api'
  return 'code_research'
}

export function buildOccupancyBreakdown(
  bytesMap: Record<OccupancyCategory, number>,
  tokensMap: Record<OccupancyCategory, number>
): { items: OccupancyItem[]; dominant: OccupancyCategory } {
  let totalTokens = 0
  let dominant: OccupancyCategory = 'prompt_system'
  let maxTokens = -1

  for (const cat of occupancyCategories) {
    const t = Math.max(0, Math.round(tokensMap[cat] ?? 0))
    totalTokens += t
    if (t > maxTokens) {
      maxTokens = t
      dominant = cat
    }
  }

  if (totalTokens <= 0) {
    return {
      items: occupancyCategories.map(category => ({ category, tokens: 0, bytes: 0, share: 0 })),
      dominant: 'prompt_system'
    }
  }

  // Largest-remainder normalization to integer percentage summing to 100
  const raw = occupancyCategories.map(category => {
    const tokens = Math.max(0, Math.round(tokensMap[category] ?? 0))
    const bytes = Math.max(0, Math.round(bytesMap[category] ?? 0))
    const exact = (tokens / totalTokens) * 100
    const floor = Math.floor(exact)
    return { category, tokens, bytes, floor, frac: exact - floor }
  })

  let remainder = 100 - raw.reduce((acc, item) => acc + item.floor, 0)
  const byFrac = [...raw].sort((a, b) => b.frac - a.frac)
  for (let i = 0; i < byFrac.length && remainder > 0; i++) {
    if (byFrac[i].tokens > 0) {
      byFrac[i].floor += 1
      remainder -= 1
    }
  }

  const items: OccupancyItem[] = raw.map(item => ({
    category: item.category,
    tokens: item.tokens,
    bytes: item.bytes,
    share: item.floor
  }))

  return { items, dominant }
}

export const SMALL_WINDOW_MAX_RATIO = 0.8
export const SMALL_WINDOW_HARD_RATIO = 0.9
export const LARGE_WINDOW_BYPASS_TOKENS = 1_000_000

// Effective thresholds shrink only for known small windows; unknown or >=1M windows never amplify them.
export function effectiveCompactThresholds(
  maxContextTokens: number,
  hardCapTokens: number,
  windowTokens?: number | null
): { effectiveMaxContext: number; effectiveHardCap: number; windowTokens?: number } {
  const validWindow = typeof windowTokens === 'number' && Number.isFinite(windowTokens) && windowTokens > 0 &&
    windowTokens < LARGE_WINDOW_BYPASS_TOKENS
    ? Math.floor(windowTokens)
    : undefined
  if (validWindow === undefined) {
    const effectiveMaxContext = maxContextTokens
    const effectiveHardCap = Math.max(maxContextTokens, hardCapTokens)
    return { effectiveMaxContext, effectiveHardCap }
  }
  const effectiveMaxContext = Math.min(maxContextTokens, Math.floor(validWindow * SMALL_WINDOW_MAX_RATIO))
  const effectiveHardCap = Math.max(
    effectiveMaxContext,
    Math.min(hardCapTokens, Math.floor(validWindow * SMALL_WINDOW_HARD_RATIO))
  )
  return { effectiveMaxContext, effectiveHardCap, windowTokens: validWindow }
}

export function evaluateCompactNeed(
  turns: number,
  estimatedTurns: boolean,
  currentContext: number | null,
  config: Pick<DispatchConfig, 'maxContextTokens' | 'maxTurnsInterval'> & {
    minTurnsContextFloor?: number
    hardCapEnabled?: boolean
    hardCapTokens?: number
    windowTokens?: number | null
  }
): { needsCompact: boolean; reason: string | null; waterlineRatio: number; hardCapReached: boolean; effectiveMaxContext: number; effectiveHardCap: number; windowTokens?: number } {
  const floor = typeof config.minTurnsContextFloor === 'number' && Number.isFinite(config.minTurnsContextFloor) && config.minTurnsContextFloor > 0
    ? config.minTurnsContextFloor
    : limits.minTurnsContextFloor
  const hardCapRequested = config.hardCapEnabled !== false && typeof config.hardCapTokens === 'number' && Number.isFinite(config.hardCapTokens)
    ? config.hardCapTokens
    : config.maxContextTokens
  const thresholds = effectiveCompactThresholds(config.maxContextTokens, hardCapRequested, config.windowTokens)
  const { effectiveMaxContext, effectiveHardCap } = thresholds
  const ctxRatio = currentContext !== null && effectiveMaxContext > 0
    ? currentContext / effectiveMaxContext
    : 0
  const turnEligible = !estimatedTurns && (currentContext ?? 0) >= floor
  const turnRatio = turnEligible && config.maxTurnsInterval > 0
    ? turns / config.maxTurnsInterval
    : 0
  const displayTurnRatio = config.maxTurnsInterval > 0 ? (turns / config.maxTurnsInterval) * ((currentContext ?? 0) >= floor ? 1 : 0.65) : 0
  const waterlineRatio = Number(Math.max(ctxRatio, displayTurnRatio).toFixed(3))
  const hardCapReached = config.hardCapEnabled !== false && currentContext !== null && currentContext >= effectiveHardCap && effectiveHardCap >= effectiveMaxContext

  if (hardCapReached) {
    return {
      needsCompact: true,
      reason: `硬顶上下文 ${Math.round(currentContext! / 1000)}k ≥ ${Math.round(effectiveHardCap / 1000)}k（常规线 ${Math.round(effectiveMaxContext / 1000)}k）`,
      waterlineRatio: Math.max(1, waterlineRatio),
      hardCapReached: true,
      effectiveMaxContext,
      effectiveHardCap,
      ...(thresholds.windowTokens !== undefined ? { windowTokens: thresholds.windowTokens } : {})
    }
  }
  if (currentContext !== null && currentContext >= effectiveMaxContext) {
    return {
      needsCompact: true,
      reason: `单轮上下文 ${Math.round(currentContext / 1000)}k ≥ ${Math.round(effectiveMaxContext / 1000)}k`,
      waterlineRatio: Math.max(1, waterlineRatio),
      hardCapReached: false,
      effectiveMaxContext,
      effectiveHardCap,
      ...(thresholds.windowTokens !== undefined ? { windowTokens: thresholds.windowTokens } : {})
    }
  }
  if (turnEligible && turns >= config.maxTurnsInterval) {
    return {
      needsCompact: true,
      reason: `已连续 ${turns} 轮（且上下文 ${Math.round((currentContext ?? 0) / 1000)}k ≥ ${Math.round(floor / 1000)}k）`,
      waterlineRatio: Math.max(1, waterlineRatio),
      hardCapReached: false,
      effectiveMaxContext,
      effectiveHardCap,
      ...(thresholds.windowTokens !== undefined ? { windowTokens: thresholds.windowTokens } : {})
    }
  }
  return {
    needsCompact: false,
    reason: null,
    waterlineRatio,
    hardCapReached: false,
    effectiveMaxContext,
    effectiveHardCap,
    ...(thresholds.windowTokens !== undefined ? { windowTokens: thresholds.windowTokens } : {})
  }
}

export function classifyDepthTier(
  turns: number,
  currentContext: number | null,
  peakContext: number | null,
  needsCompact: boolean
): DepthTier {
  const peak = Math.max(peakContext ?? 0, currentContext ?? 0)
  if (turns > 80 || peak >= 250_000) return 'mega_snowball'
  if (turns <= 15 && peak >= 150_000) return 'burst_heavy'
  if (needsCompact) return 'over_threshold'
  if (turns >= 26 || peak >= 100_000) return 'deep_long'
  if (turns >= 11 || peak >= 40_000) return 'medium_normal'
  return 'short_light'
}

function emptyMeasurement(agent: SourceAgent, id: string): Measurement {
  return {
    agent,
    id,
    updatedAt: 0,
    lastAgentReplyAt: 0,
    pendingToolCalls: 0,
    awaitingAgentReply: false,
    safePoint: true,
    toolOutputBytes: 0,
    toolCalls: 0,
    readCalls: 0,
    writeCalls: 0,
    occupancyBytes: emptyCategoryMap(),
    occupancyTokens: emptyCategoryMap(),
    topConsumers: [],
    touchedPaths: []
  }
}

type TokenSample = { input: number; total: number; cached: number; fresh: number; output: number }

function tokenSample(input: number, total: number, cacheRead: number): TokenSample {
  const cached = Math.min(input, cacheRead)
  return { input, total, cached, fresh: input - cached, output: total - input }
}

function writeSample(target: Measurement, sample: TokenSample): void {
  target.totalInputTokens = sample.input
  target.totalTokens = sample.total
  target.cachedInputTokens = sample.cached
  target.freshInputTokens = sample.fresh
  target.totalOutputTokens = sample.output
  target.hasTokenBreakdown = true
}

function addSamples(left: TokenSample, right: TokenSample): TokenSample {
  return tokenSample(left.input + right.input, left.total + right.total, left.cached + right.cached)
}

function measurementSample(source: Measurement): TokenSample {
  const input = count(source.totalInputTokens)
  const total = Math.max(count(source.totalTokens), input + count(source.totalOutputTokens))
  return tokenSample(input, total, count(source.cachedInputTokens))
}

const MAX_TPS_HOPS = 4000
const MAX_TPS_DURATION_MS = 600_000

type ClaudeHop = {
  fallbackStart?: number
  requestRef?: string
  requestAt?: number
  lastTs: number
  maxOut: number
  tools?: Map<string, number | null>
}

type AgyStep = { type: string; ts: number; outputTokens: number; createdAt: number; completedAt: number }

function toolDuration(start: number, end: number): number {
  const duration = end - start
  return start > 0 && duration > 0 && duration <= MAX_TPS_DURATION_MS ? duration : 0
}

function validHop(startedAt: number | undefined, endedAt: number, outputTokens: number, minMs: number, minTokens: number): TpsHop | undefined {
  if (startedAt === undefined || outputTokens < minTokens) return
  const duration = endedAt - startedAt
  if (duration >= minMs && duration <= MAX_TPS_DURATION_MS) return { startedAt, endedAt, outputTokens }
}

function summarizeTps(hops: TpsHop[], strippedToolDurationMs: number): TpsMetrics & { tpsHops: TpsHop[]; tpsHopCount: number } {
  const tpsHops = hops.sort((left, right) => left.endedAt - right.endedAt).slice(-MAX_TPS_HOPS).map(hop => ({ ...hop }))
  const netLlmDurationMs = tpsHops.reduce((total, hop) => total + hop.endedAt - hop.startedAt, 0)
  const tpsOutputTokens = tpsHops.reduce((total, hop) => total + hop.outputTokens, 0)
  const rate = (out: number, ms: number) => out / (ms / 1000)
  const rounded = (value: number) => Number(value.toFixed(1))
  const rates = tpsHops.map(hop => rate(hop.outputTokens, hop.endedAt - hop.startedAt))
  const last = rates.at(-1)
  rates.sort((left, right) => left - right)
  const percentile = (fraction: number) => rates.length ? rounded(rates[Math.ceil(rates.length * fraction) - 1]) : null
  return {
    tpsHops, netLlmDurationMs, tpsOutputTokens, strippedToolDurationMs,
    effectiveTps: netLlmDurationMs ? rounded(rate(tpsOutputTokens, netLlmDurationMs)) : null,
    tpsHopCount: tpsHops.length,
    lastHopTps: last === undefined ? null : rounded(last),
    lastHopAt: tpsHops.at(-1)?.endedAt ?? null,
    hopP50Tps: percentile(0.5),
    hopP90Tps: percentile(0.9)
  }
}

function agyTiming(steps: Map<number, AgyStep>) {
  const hops: TpsHop[] = []
  let stripped = 0
  let open: AgyStep | undefined
  let batchStart = Infinity
  let batchCompleted = 0
  let last: AgyStep | undefined
  for (const [, step] of [...steps].sort(([left], [right]) => left - right)) {
    last = step
    const continuation = step.type === 'GENERIC' || step.type === 'SYSTEM_MESSAGE'
    if (open && (continuation || step.type === 'PLANNER_RESPONSE')) {
      const hop = validHop(open.ts || undefined, continuation ? step.createdAt : step.ts, open.outputTokens, 2000, 20)
      if (hop) hops.push(hop)
    }
    open = step.type === 'PLANNER_RESPONSE' && step.outputTokens ? step : undefined
    if (step.type === 'GENERIC' && step.createdAt) {
      batchStart = Math.min(batchStart, step.createdAt)
      batchCompleted = Math.max(batchCompleted, step.completedAt)
    } else if (step.type !== 'GENERIC') {
      stripped += toolDuration(batchStart, batchCompleted)
      batchStart = Infinity
      batchCompleted = 0
    }
  }
  stripped += toolDuration(batchStart, batchCompleted)
  const activeAt = last && !['CHECKPOINT', 'ERROR_MESSAGE'].includes(last.type) ? last.ts || null : null
  return { hops, stripped, activeAt }
}

export function transcriptParser(agent: SourceAgent, fallbackId: string) {
  const result = emptyMeasurement(agent, fallbackId)
  const pendingToolIds = new Set<string>()
  let lastAgentReplyAt = 0
  let awaitingAgentReply = false
  let missingLatestTimestamp = false
  const calls = new Set<string>()
  const toolMeta = new Map<string, { category: OccupancyCategory; label: string; turn: number }>()
  const outputs = new Map<string, number>()
  const consumers = new Map<string, ConsumerRecord>()
  const agySteps = new Map<number, AgyStep>()
  const turns = new Set<string>()
  const claudeUsage = new Map<string, TokenSample & { messageId?: string }>()
  const claudeHopsByMsg = new Map<string, ClaudeHop>()
  const claudePendingTools = new Map<string, ClaudeHop>()
  const apiReqAt = new Map<string, number>()
  let latestPendingApiReqAt: number | undefined
  let lastRealUserPromptTs: number | undefined
  let lastToolResultMaxTs: number | undefined
  const codexResponses = new Set<string>()
  const codexUsageKeys = new Set<string>()
  const codexHops = new Map<string, TpsHop>()
  const codexToolStarts = new Map<string, number>()
  const codexToolOutputs = new Map<string, number>()
  const codexCallIdsByItem = new Map<string, string>()
  const codexCompletedTools = new Map<string, { callId: string; duration: number }>()
  let hasTokenUsageRecord = false
  let llmHopStartTs: number | undefined
  let pendingToolOutputMaxTs: number | undefined
  let hopStartBeforeToolOut: number | undefined
  let lastAssistantItemTs: number | undefined
  const touchedPathSet = new Set<string>()
  let lastRequestTokens: number | undefined
  let peakRequestTokens = 0
  let codexBanked = tokenSample(0, 0, 0)
  let codexSegment: TokenSample | undefined
  let codexTotalsKey = ''
  let userTurns = 0
  let codexResponseUserTurns = 0
  let firstUserSeen = false
  let event = 0

  function currentTurnNumber(): number {
    return Math.max(1, turns.size || userTurns)
  }

  function notePath(p?: string): void {
    if (!p || touchedPathSet.size >= 40) return
    touchedPathSet.add(p.slice(0, 180))
  }

  function upsertConsumer(id: string, category: OccupancyCategory, label: string, bytes: number, sample = '', turn = currentTurnNumber()): void {
    if (bytes <= 0) return
    const tokens = estimateTokens(bytes, sample)
    const prev = consumers.get(id)
    if (prev) {
      if (bytes <= prev.bytes) return
      result.occupancyBytes[prev.category] -= prev.bytes
      result.occupancyTokens[prev.category] -= prev.tokens
    }
    const next: ConsumerRecord = { id, category, label: compactText(label || category, 56), bytes, tokens, turn }
    consumers.set(id, next)
    result.occupancyBytes[category] += bytes
    result.occupancyTokens[category] += tokens
    // Keep memory bounded while retaining top consumers accurately
    if (consumers.size > 400) {
      let smallestKey = ''
      let smallestBytes = Infinity
      for (const [k, item] of consumers) {
        if (item.bytes < smallestBytes) {
          smallestBytes = item.bytes
          smallestKey = k
        }
      }
      if (smallestKey && smallestKey !== id) {
        consumers.delete(smallestKey)
      }
    }
  }

  function noteUser(text: string, id: string): void {
    const info = textInfo(text)
    const isSystemLike = /^(?:#\s*AGENTS\.md|#\s*Orca:|<(?:system-reminder|environment_context|user_instructions|permissions|INSTRUCTIONS)\b)/i.test(text.trimStart())
    upsertConsumer(
      `prompt:${id}`,
      'prompt_system',
      isSystemLike ? '系统基座 / AGENTS.md' : `用户输入 (第${currentTurnNumber()}轮)`,
      info.bytes,
      info.sample
    )
    if (firstUserSeen) return
    const realPrompt = extractRealUserPrompt(text)
    if (!realPrompt) return
    firstUserSeen = true
    result.firstUserPrompt = realPrompt
    if (!result.title) result.title = compactText(realPrompt.split(/\r?\n/)[0] ?? realPrompt, 72)
  }

  function recordToolCall(id: string, name: string, input: unknown): void {
    if (!name || calls.has(id)) return
    calls.add(id)
    result.toolCalls++
    const meta = classifyTool(name, input)
    if (meta.readLike) result.readCalls++
    if (meta.writeLike) result.writeCalls++
    if (meta.path) notePath(meta.path)
    const turn = currentTurnNumber()
    toolMeta.set(id, { category: meta.category, label: meta.label, turn })
    const inputInfo = textInfo(input)
    if (inputInfo.bytes > 0) {
      // Especially important for code_edit (Write/Edit/apply_patch) whose payload lives in tool input
      upsertConsumer(`in:${id}`, meta.category, meta.label, inputInfo.bytes, inputInfo.sample, turn)
    }
  }

  function recordToolOutput(id: string, info: { bytes: number; sample: string }, fallbackCategory: OccupancyCategory = 'shell_logs', fallbackLabel?: string): void {
    if (info.bytes <= 0) return
    const previous = outputs.get(id) ?? 0
    if (info.bytes <= previous) return
    outputs.set(id, info.bytes)
    result.toolOutputBytes += info.bytes - previous

    const meta = toolMeta.get(id)
    let category: OccupancyCategory = meta?.category ?? fallbackCategory
    let label = meta?.label ?? fallbackLabel ?? '工具输出'
    const turn = meta?.turn ?? currentTurnNumber()

    if (info.bytes >= LARGE_PAYLOAD_BYTES && (category === 'large_payload' || looksStructuredPayload(info.sample))) {
      category = 'large_payload'
      if (!label.includes('大载荷')) label = `${compactText(label, 42)} (大载荷)`
    }

    upsertConsumer(`out:${id}`, category, label, info.bytes, info.sample, turn)
  }

  function applySample(target: Measurement, sample: TokenSample): void {
    writeSample(target, addSamples(measurementSample(target), sample))
  }

  function recordRequestWaterline(input: number): void {
    lastRequestTokens = input
    peakRequestTokens = Math.max(peakRequestTokens, input)
  }

  function startUserTurn(): void {
    pendingToolIds.clear()
    awaitingAgentReply = true
  }

  function finishAgentTurn(): void {
    pendingToolIds.clear()
    awaitingAgentReply = false
  }

  function claude(row: Entry, at: number): void {
    if (row.type === 'api-request') {
      if (!at) return
      const id = str(row.id)
      if (id && apiReqAt.has(id)) return
      if (id) {
        apiReqAt.set(id, at)
        if (apiReqAt.size > 512) apiReqAt.delete(apiReqAt.keys().next().value!)
      }
      latestPendingApiReqAt = at
      return
    }
    if (row.type === 'system' && row.subtype === 'compact_boundary') {
      result.id = str(row.sessionId) || result.id
      result.cwd = str(row.cwd) || result.cwd
      const meta = object(row.compactMetadata)
      const postTokens = count(meta.postTokens)
      lastRequestTokens = postTokens > 0 ? postTokens : 0
      latestPendingApiReqAt = lastToolResultMaxTs = lastRealUserPromptTs = undefined
      claudePendingTools.clear()
      finishAgentTurn()
      return
    }
    if (row.type !== 'user' && row.type !== 'assistant') return
    result.id = str(row.sessionId) || result.id
    result.cwd = str(row.cwd) || result.cwd
    const message = object(row.message)
    const blocks = records(message.content)
    const rowId = str(row.uuid) || String(event)

    if (row.type === 'user') {
      const text = str(message.content) || blocks.filter(block => block.type === 'text').map(block => str(block.text)).join('\n')
      const trimmed = text.trimStart()
      const isLocalCommandRecord = /^<(?:local-command-caveat|command-name|local-command-stdout|local-command-stderr)\b/i.test(trimmed)
      const isMetaOrCompactUser = Boolean(row.isMeta || row.isCompactSummary || isLocalCommandRecord)
      if (!isMetaOrCompactUser && (!blocks.length || blocks.some(block => block.type !== 'tool_result')) && !/^<system-reminder>/i.test(trimmed)) {
        startUserTurn()
        if (!blocks.some(block => block.type === 'tool_result') && (extractRealUserPrompt(text) || blocks.some(block => block.type === 'image'))) {
          lastRealUserPromptTs = at || undefined
          lastToolResultMaxTs = latestPendingApiReqAt = undefined
          claudePendingTools.clear()
        }
      }
      const promptId = str(row.promptId)
      if (!isMetaOrCompactUser && promptId.trim()) {
        turns.add(promptId)
      } else if (!isMetaOrCompactUser && (text.trim() || blocks.some(block => block.type === 'image')) &&
        !blocks.some(block => block.type === 'tool_result') && !/^<system-reminder>/i.test(trimmed)) {
        turns.add(rowId)
      }
      if (!isLocalCommandRecord && text.trim()) {
        noteUser(text, rowId)
      }
      blocks.forEach((block, i) => {
        if (block.type === 'tool_result') {
          const callId = str(block.tool_use_id) || `${rowId}:${i}`
          const batch = claudePendingTools.get(callId)?.tools
          if (!isMetaOrCompactUser && at) {
            lastToolResultMaxTs = Math.max(lastToolResultMaxTs ?? 0, at)
            if (batch) {
              batch.set(callId, at)
              claudePendingTools.delete(callId)
            }
          }
          pendingToolIds.delete(callId)
          awaitingAgentReply = true
          recordToolOutput(callId, textInfo(block.content))
        }
      })
      return
    }

    lastAgentReplyAt = Math.max(lastAgentReplyAt, at)
    const model = modelName(message.model)
    if (model && !model.startsWith('synthetic')) result.model = model
    const messageId = str(message.id)
    const id = messageId || rowId
    const tokens = object(message.usage)
    const cacheRead = count(tokens.cache_read_input_tokens)
    const input = count(tokens.input_tokens) + cacheRead + count(tokens.cache_creation_input_tokens)
    const output = count(tokens.output_tokens)
    const isTpsAssistant = !row.isMeta && !row.isCompactSummary && message.model !== '<synthetic>'
    let hop: ClaudeHop | undefined
    if (isTpsAssistant) {
      hop = claudeHopsByMsg.get(id)
      if (!hop) {
        const requestRef = str(row.requestRef) || undefined
        hop = {
          fallbackStart: lastToolResultMaxTs ?? lastRealUserPromptTs,
          requestRef, requestAt: requestRef ? apiReqAt.get(requestRef) : undefined,
          lastTs: at, maxOut: output
        }
        claudeHopsByMsg.set(id, hop)
        latestPendingApiReqAt = undefined
      }
      hop.lastTs = Math.max(hop.lastTs, at)
      hop.maxOut = Math.max(hop.maxOut, output)
    }
    if (String(message.model || '') !== '<synthetic>' && (input > 0 || output > 0)) {
      lastRequestTokens = input
      claudeUsage.set(id, { ...tokenSample(input, input + output, cacheRead), messageId })
    }

    let replyBytes = 0
    let replySample = ''
    let thinkBytes = 0
    let thinkSample = ''
    blocks.forEach((block, i) => {
      if (block.type === 'tool_use') {
        const callId = str(block.id) || `${id}:${i}`
        if (hop) {
          hop.tools ??= new Map()
          if (!hop.tools.has(callId)) {
            hop.tools.set(callId, null)
            claudePendingTools.set(callId, hop)
          }
        }
        pendingToolIds.add(callId)
        awaitingAgentReply = true
        recordToolCall(callId, str(block.name), block.input)
      } else if (block.type === 'thinking') {
        const info = textInfo(block.thinking ?? block.text)
        thinkBytes += info.bytes
        if (!thinkSample) thinkSample = info.sample
      } else if (block.type === 'text') {
        const info = textInfo(block.text)
        replyBytes += info.bytes
        if (!replySample) replySample = info.sample
      }
    })
    if (message.stop_reason === 'end_turn' || message.stop_reason === 'stop_sequence' ||
      (!blocks.some(block => block.type === 'tool_use') && (str(message.content) || blocks.some(block => block.type === 'text' || block.type === 'thinking')))) {
      finishAgentTurn()
    }
    if (thinkBytes > 0) upsertConsumer(`think:${id}`, 'reasoning_reply', `模型思考 (第${currentTurnNumber()}轮)`, thinkBytes, thinkSample)
    if (replyBytes > 0) upsertConsumer(`reply:${id}`, 'reasoning_reply', `助手回复 (第${currentTurnNumber()}轮)`, replyBytes, replySample)
  }

  function resetCodexHop(start?: number): void {
    llmHopStartTs = start || undefined
    pendingToolOutputMaxTs = hopStartBeforeToolOut = lastAssistantItemTs = undefined
  }

  function recordCodexHop(start: number | undefined, end: number, output: number, responseId?: string): void {
    const hop = validHop(start, end, output, 200, 10)
    if (hop) {
      const key = responseId ? JSON.stringify([responseId]) : JSON.stringify([hop.startedAt, hop.endedAt, hop.outputTokens])
      codexHops.set(key, hop)
    }
  }

  function recordLegacyCodexHop(at: number, last: Entry): void {
    if (hasTokenUsageRecord || !at || !Object.keys(last).length) return
    const output = count(last.output_tokens)
    if (count(last.input_tokens) === 0 && output === 0 && count(last.total_tokens) > 0) return
    if (pendingToolOutputMaxTs !== undefined && hopStartBeforeToolOut !== undefined &&
      lastAssistantItemTs !== undefined && lastAssistantItemTs >= hopStartBeforeToolOut) {
      recordCodexHop(hopStartBeforeToolOut, lastAssistantItemTs, output)
      resetCodexHop(pendingToolOutputMaxTs)
    } else {
      recordCodexHop(llmHopStartTs, at, output)
      resetCodexHop(at)
    }
  }

  function codexTiming(row: Entry, payload: Entry, at: number): void {
    const type = payload.type
    if (row.type === 'token_usage_record') {
      const responseId = str(row.response_id) || str(payload.response_id)
      if (responseId && codexResponses.has(responseId)) return
      if (responseId) codexResponses.add(responseId)
      if (!hasTokenUsageRecord) codexHops.clear()
      hasTokenUsageRecord = true
      const usage = object(row.usage ?? payload.usage)
      recordCodexHop(llmHopStartTs, at, count(usage.output_tokens), responseId)
      resetCodexHop(at)
    } else if (row.type === 'event_msg') {
      if (type === 'task_started') resetCodexHop(at)
      if (type === 'task_complete' || type === 'turn_complete' || type === 'compacted') resetCodexHop()
      if (type === 'item_completed') {
        const item = object(payload.item)
        if (item.type === 'UserMessage') {
          resetCodexHop(at)
          awaitingAgentReply = true
        }
        if (item.type === 'CommandExecution' || item.type === 'FileChange' || item.type === 'McpToolCall') {
          const id = str(item.id) || str(payload.item_id)
          const start = timestamp(item.started_at_ms ?? payload.started_at_ms)
          const end = timestamp(item.completed_at_ms ?? payload.completed_at_ms)
          const duration = toolDuration(start, end)
          if (id && duration && !codexCompletedTools.has(id)) {
            codexCompletedTools.set(id, { callId: str(item.call_id) || str(payload.call_id), duration })
          }
        }
      }
    } else if (row.type === 'compacted' || row.type === 'task_complete' || row.type === 'turn_complete') {
      resetCodexHop()
    } else if (row.type === 'response_item') {
      if (type === 'message' && payload.role === 'user') resetCodexHop(at)
      const isCall = type === 'function_call' || type === 'custom_tool_call'
      const callId = str(payload.call_id) || str(payload.id)
      if (at && callId && isCall) {
        if (!codexToolStarts.has(callId)) codexToolStarts.set(callId, at)
        const itemId = str(payload.id)
        if (itemId) codexCallIdsByItem.set(itemId, callId)
      }
      if (at && (type === 'function_call_output' || type === 'custom_tool_call_output')) {
        if (callId) codexToolOutputs.set(callId, Math.max(codexToolOutputs.get(callId) ?? 0, at))
        pendingToolOutputMaxTs = Math.max(pendingToolOutputMaxTs ?? 0, at)
        llmHopStartTs = pendingToolOutputMaxTs
      }
      if (at && (isCall || type === 'reasoning' || (type === 'message' && payload.role === 'assistant'))) {
        if (hasTokenUsageRecord || lastAssistantItemTs === undefined) pendingToolOutputMaxTs = undefined
        if (pendingToolOutputMaxTs === undefined) {
          hopStartBeforeToolOut ??= llmHopStartTs
          lastAssistantItemTs = Math.max(lastAssistantItemTs ?? 0, at)
        }
      }
    }
  }

  function codex(row: Entry, at: number): void {
    const payload = object(row.payload)
    const type = payload.type
    codexTiming(row, payload, at)
    if (row.type === 'session_meta') {
      result.id = str(payload.id) || str(payload.session_id) || result.id
      result.cwd = str(payload.cwd) || result.cwd
      result.model = modelName(object(object(payload.base_instructions).provenance).model) ?? result.model
      const baseText = str(object(payload.base_instructions).text ?? payload.base_instructions)
      if (baseText) {
        const info = textInfo(baseText)
        upsertConsumer('codex:base', 'prompt_system', '系统基座指令', info.bytes, info.sample, 1)
      }
    } else if (row.type === 'turn_context') {
      result.model = modelName(payload.model) ?? result.model
      result.cwd = str(payload.cwd) || result.cwd
    } else if (row.type === 'event_msg') {
      if (type === 'thread_settings_applied') result.model = modelName(object(payload.thread_settings).model) ?? result.model
      if (type === 'task_started') {
        if (payload.turn_id) turns.add(str(payload.turn_id))
        awaitingAgentReply = true
      }
      if (type === 'task_complete' || type === 'turn_complete') {
        lastAgentReplyAt = Math.max(lastAgentReplyAt, at)
        finishAgentTurn()
      }
      if (type === 'user_message') {
        startUserTurn()
        userTurns++
        noteUser(str(payload.message), `u:${event}`)
      }
      if (type !== 'token_count') return
      const info = object(payload.info)
      const total = object(info.total_token_usage)
      const last = object(info.last_token_usage)
      if (at && (Object.keys(last).length || Object.keys(total).length)) {
        const usageKey = JSON.stringify([at, total, last])
        if (codexUsageKeys.has(usageKey)) return
        codexUsageKeys.add(usageKey)
      }
      recordLegacyCodexHop(at, last)
      const hasTotal = [total.input_tokens, total.output_tokens, total.total_tokens].some(value => typeof value === 'number')
      const totalKey = JSON.stringify(total)
      const isNewTotal = !hasTotal || totalKey !== codexTotalsKey
      if (Object.keys(last).length && isNewTotal) {
        const input = count(last.input_tokens)
        if (!hasTotal) applySample(result, tokenSample(input, input + count(last.output_tokens), count(last.cached_input_tokens)))
        if (input > 0) recordRequestWaterline(input)
      }
      if (hasTotal && isNewTotal) {
        const input = count(total.input_tokens)
        const sample = tokenSample(input, input + count(total.output_tokens) || count(total.total_tokens), count(total.cached_input_tokens))
        if (codexSegment && sample.total < codexSegment.total) codexBanked = addSamples(codexBanked, codexSegment)
        codexSegment = sample
        codexTotalsKey = totalKey
      }
    } else if (row.type === 'response_item') {
      const id = str(payload.call_id) || str(payload.id) || String(event)
      if (type === 'function_call' || type === 'custom_tool_call') {
        pendingToolIds.add(id)
        lastAgentReplyAt = Math.max(lastAgentReplyAt, at)
        awaitingAgentReply = true
        const rawArgs = str(payload.arguments)
        let parsed: unknown = payload.input ?? rawArgs
        if (rawArgs) {
          try { parsed = JSON.parse(rawArgs) } catch { parsed = rawArgs }
        }
        recordToolCall(id, str(payload.name), parsed)
      } else if (type === 'function_call_output' || type === 'custom_tool_call_output') {
        pendingToolIds.delete(id)
        awaitingAgentReply = true
        recordToolOutput(id, textInfo(payload.output))
      } else if (type === 'reasoning') {
        lastAgentReplyAt = Math.max(lastAgentReplyAt, at)
        const info = textInfo(payload.summary ?? payload.content ?? payload.text)
        if (info.bytes > 0) upsertConsumer(`reason:${event}`, 'reasoning_reply', `模型思考 (第${currentTurnNumber()}轮)`, info.bytes, info.sample)
      } else if (type === 'message') {
        const contentText = records(payload.content).map(block => str(block.text)).join('\n') || str(payload.content)
        if (payload.role === 'user') {
          startUserTurn()
          codexResponseUserTurns++
          noteUser(contentText, `msg:${event}`)
        } else if (payload.role === 'assistant') {
          lastAgentReplyAt = Math.max(lastAgentReplyAt, at)
          awaitingAgentReply = false
          const info = textInfo(contentText)
          if (info.bytes > 0) upsertConsumer(`asst:${event}`, 'reasoning_reply', `助手回复 (第${currentTurnNumber()}轮)`, info.bytes, info.sample)
        } else if (payload.role === 'system' || payload.role === 'developer') {
          const info = textInfo(contentText)
          if (info.bytes > 0) upsertConsumer(`sys:${event}`, 'prompt_system', '系统基座与规则', info.bytes, info.sample)
        }
      }
    }
  }

  function finishAgyTool(id: string): string | undefined {
    const callId = id || pendingToolIds.values().next().value
    if (callId) pendingToolIds.delete(callId)
    awaitingAgentReply = true
    return callId
  }

  function antigravity(row: Entry, at: number): void {
    const rowType = str(row.type)
    if (typeof row.step_index === 'number') {
      const content = rowType === 'GENERIC' ? str(row.content) : ''
      agySteps.set(row.step_index, {
        type: rowType, ts: at,
        outputTokens: row.status === 'DONE' ? count(row.output_tokens) : 0,
        createdAt: timestamp(/Created At:[^\S\r\n]*([^\r\n]+)/i.exec(content)?.[1]?.trim()) || at,
        completedAt: timestamp(/Completed At:[^\S\r\n]*([^\r\n]+)/i.exec(content)?.[1]?.trim()) || at
      })
    }
    result.id = str(row.session_id) || result.id
    result.cwd = str(row.cwd) || result.cwd
    result.workspaceId = str(row.workspace_id) || result.workspaceId

    const toolCalls = records(row.tool_calls)
    if (rowType === 'USER_INPUT') startUserTurn()
    const compactBoundary = rowType === 'CHECKPOINT' || str(row.content).includes('Resuming from a compaction')
    if (compactBoundary) lastRequestTokens = 0
    if (rowType === 'USER_INPUT' && (row.source === 'USER_EXPLICIT' || !row.source)) {
      userTurns++
      noteUser(str(row.content), `agy-u:${row.step_index ?? event}`)
    } else if (rowType === 'USER_INPUT') {
      const info = textInfo(row.content)
      if (info.bytes > 0) upsertConsumer(`agy-sys:${row.step_index ?? event}`, 'prompt_system', '系统/工具回调输入', info.bytes, info.sample)
    }

    const model = modelName(row.model)
    if (model) result.model = model
    if (typeof row.input_tokens === 'number' || typeof row.output_tokens === 'number' || typeof row.cache_read_tokens === 'number') {
      const cacheRead = count(row.cache_read_tokens)
      const input = count(row.input_tokens) + cacheRead
      applySample(result, tokenSample(input, input + count(row.output_tokens), cacheRead))
      if (!compactBoundary) recordRequestWaterline(input)
    }

    if (rowType === 'PLANNER_RESPONSE' || row.thinking || row.response) {
      lastAgentReplyAt = Math.max(lastAgentReplyAt, at)
      const thinkInfo = textInfo(row.thinking)
      if (thinkInfo.bytes > 0) {
        upsertConsumer(`agy-think:${row.step_index ?? event}`, 'reasoning_reply', `模型思考 (第${currentTurnNumber()}轮)`, thinkInfo.bytes, thinkInfo.sample)
      }
      const replyInfo = textInfo(row.response ?? (rowType === 'PLANNER_RESPONSE' ? row.content : ''))
      if (!toolCalls.length && replyInfo.bytes > 0) finishAgentTurn()
      if (replyInfo.bytes > 0) {
        upsertConsumer(`agy-reply:${row.step_index ?? event}`, 'reasoning_reply', `助手回复 (第${currentTurnNumber()}轮)`, replyInfo.bytes, replyInfo.sample)
      }
    }

    toolCalls.forEach((tool, i) => {
      const fn = object(tool.function)
      const callId = str(tool.call_id) || str(tool.id) || `${row.step_index ?? event}:${i}`
      pendingToolIds.add(callId)
      lastAgentReplyAt = Math.max(lastAgentReplyAt, at)
      awaitingAgentReply = true
      recordToolCall(callId, str(tool.name || fn.name), tool.input ?? tool.args ?? fn.arguments)
      const inlineOutput = textInfo(tool.result ?? tool.output)
      if (tool.result != null || tool.output != null) {
        finishAgyTool(callId)
        recordToolOutput(callId, inlineOutput)
      }
    })

    if (/TOOL.*(?:RESULT|OUTPUT)/.test(rowType)) {
      const callId = finishAgyTool(str(row.call_id) || str(row.tool_use_id)) ?? String(event)
      recordToolOutput(callId, textInfo(row.content ?? row.output))
    } else if (rowType === 'GENERIC') {
      const info = textInfo(row.content ?? row.output)
      const callId = finishAgyTool(str(row.call_id) || str(row.tool_use_id)) ?? `agy-gen:${row.step_index ?? event}`
      if (info.bytes > 0) {
        const fallbackCat: OccupancyCategory = typeof row.exit_code === 'number' ? 'shell_logs' : 'file_read'
        recordToolOutput(callId, info, fallbackCat, typeof row.exit_code === 'number' ? '终端命令输出' : '工具返回内容')
      }
    }
  }

  function finishTps(): TpsMetrics & { tpsHops: TpsHop[] } {
    const active = awaitingAgentReply || pendingToolIds.size > 0
    let activeHopStartedAt: number | null = null
    let hops: TpsHop[] = []
    let stripped = 0
    if (agent === 'claude') {
      for (const hop of claudeHopsByMsg.values()) {
        const start = hop.requestAt ?? (hop.requestRef ? apiReqAt.get(hop.requestRef) : undefined) ?? hop.fallbackStart
        const valid = validHop(start, hop.lastTs, hop.maxOut, 200, 20)
        if (valid) hops.push(valid)
        if (hop.tools && [...hop.tools.values()].every(end => end !== null)) {
          const completed = [...hop.tools.values()].reduce<number>((latest, end) => Math.max(latest, end ?? 0), 0)
          stripped += toolDuration(hop.lastTs, completed)
        }
      }
      if (active) activeHopStartedAt = (latestPendingApiReqAt ?? lastToolResultMaxTs ?? lastRealUserPromptTs ?? lastAgentReplyAt) || null
    } else if (agent === 'codex') {
      hops = [...codexHops.values()]
      const measuredCalls = new Set<string>()
      for (const [id, tool] of codexCompletedTools) {
        const callId = tool.callId || codexCallIdsByItem.get(id) || id
        if (measuredCalls.has(callId)) continue
        measuredCalls.add(callId)
        stripped += tool.duration
      }
      for (const [id, end] of codexToolOutputs) {
        if (!measuredCalls.has(id)) stripped += toolDuration(codexToolStarts.get(id) ?? 0, end)
      }
      if (active) activeHopStartedAt = llmHopStartTs ?? null
    } else {
      const timing = agyTiming(agySteps)
      hops = timing.hops
      stripped = timing.stripped
      activeHopStartedAt = timing.activeAt
    }
    const timing = summarizeTps(hops, stripped)
    return {
      ...timing,
      tpsPrecision: agent === 'antigravity' ? 'estimated' : 'measured',
      activeHopStartedAt,
      activeHopIndex: activeHopStartedAt !== null ? timing.tpsHopCount + 1 : null
    }
  }

  return {
    add(line: string) {
      let row: Entry
      try { row = object(JSON.parse(line)) } catch { return }
      if (agent === 'claude' && Boolean(row.isSidechain)) return
      const at = timestamp(row.timestamp ?? row.created_at)
      if (agent === 'antigravity' && typeof row.step_index === 'number' && agySteps.has(row.step_index)) return
      if (agent === 'codex' && !result.rolloutStart) {
        result.rolloutStart = createHash('sha256').update(line.trim()).digest('hex')
      }
      event++
      missingLatestTimestamp = !at
      if (at) {
        result.createdAt = Math.min(result.createdAt ?? at, at)
        result.updatedAt = Math.max(result.updatedAt, at)
      }
      if (agent === 'claude') claude(row, at)
      if (agent === 'codex') codex(row, at)
      if (agent === 'antigravity') antigravity(row, at)
    },
    addOversizedOutput(prefix: string, bytes: number) {
      event++
      const toolId = /"(?:tool_use_id|call_id)"\s*:\s*"([^"]+)"/.exec(prefix)?.[1]
      const id = toolId || `large:${event}`
      const sample = prefix.slice(0, 1024)
      if (/"type"\s*:\s*"(?:tool_result|function_call_output|custom_tool_call_output|TOOL_RESULT|TOOL_OUTPUT|GENERIC)"/.test(prefix)) {
        const outputId = agent === 'antigravity' ? finishAgyTool(toolId ?? '') ?? id : id
        pendingToolIds.delete(outputId)
        awaitingAgentReply = true
        missingLatestTimestamp = true
        const fallbackCat: OccupancyCategory = looksStructuredPayload(sample) ? 'large_payload' : 'shell_logs'
        recordToolOutput(outputId, { bytes, sample }, fallbackCat, fallbackCat === 'large_payload' ? '超大结构化载荷' : '超大终端/工具输出')
      } else {
        upsertConsumer(`oversized:${id}`, looksStructuredPayload(sample) ? 'large_payload' : 'prompt_system', '超长单条载荷', bytes, sample)
      }
    },
    finish(fileMtimeMs = 0): Measurement | undefined {
      if (!event) return
      const snapshot: Measurement = {
        ...result,
        ...finishTps(),
        updatedAt: missingLatestTimestamp ? Math.max(result.updatedAt, fileMtimeMs) : result.updatedAt,
        lastAgentReplyAt,
        pendingToolCalls: pendingToolIds.size,
        awaitingAgentReply,
        safePoint: pendingToolIds.size === 0 && !awaitingAgentReply,
        occupancyBytes: { ...result.occupancyBytes },
        occupancyTokens: { ...result.occupancyTokens },
        turns: turns.size || userTurns || codexResponseUserTurns,
        toolSteps: calls.size,
        touchedPaths: [...touchedPathSet],
        topConsumers: [...consumers.values()]
          .sort((a, b) => b.bytes - a.bytes)
          .slice(0, 5)
          .map(item => ({
            category: item.category,
            label: item.label,
            kb: Number((item.bytes / 1024).toFixed(1)),
            tokens: item.tokens,
            turn: item.turn
          }))
      }
      if (agent === 'claude') {
        const messageUsage = new Map<string, TokenSample>()
        const prefix: string[] = []
        for (const sample of claudeUsage.values()) {
          applySample(snapshot, sample)
          snapshot.peakContext = Math.max(snapshot.peakContext ?? 0, sample.input)
          if (sample.messageId && sample.messageId.length >= 12) {
            messageUsage.set(sample.messageId, sample)
            if (prefix.length < 8) prefix.push(sample.messageId)
          }
        }
        if (messageUsage.size) {
          snapshot.claudeMessageUsage = messageUsage
          if (prefix.length) snapshot.claudeMessagePrefix = prefix
        }
      }
      snapshot.currentContext = lastRequestTokens
      if (lastRequestTokens !== undefined) snapshot.peakContext = Math.max(peakRequestTokens, snapshot.peakContext ?? 0)
      if (agent === 'codex' && codexSegment) writeSample(snapshot, addSamples(codexBanked, codexSegment))
      if (snapshot.totalTokens === undefined) {
        writeSample(snapshot, tokenSample(0, 0, 0))
        snapshot.hasRecordedTokenUsage = false
      }
      return snapshot
    }
  }
}

export function readUsageIndex(agent: 'claude' | 'codex', json: unknown): Measurement[] {
  return records(object(json).sessions).flatMap(row => {
    const id = str(row.sessionId)
    if (!id) return []
    const result = emptyMeasurement(agent, id)
    const locations = records(row.locationBreakdown).sort((a, b) =>
      count(b.inputTokens) + count(b.outputTokens) - count(a.inputTokens) - count(a.outputTokens))
    const location = locations[0] ?? {}
    result.workspaceId = str(row.primaryWorktreeId || location.worktreeId) || undefined
    result.workspaceLabel = str(row.primaryProjectLabel || location.projectLabel) || undefined
    result.createdAt = timestamp(row.firstTimestamp) || undefined
    result.updatedAt = timestamp(row.lastTimestamp)
    result.model = modelName(row.model ?? row.primaryModel)
    result.cwd = str(row.lastCwd) || undefined
    if (typeof row.turnCount === 'number') result.turns = count(row.turnCount)
    const cached = count(agent === 'claude' ? row.totalCacheReadTokens : row.totalCachedInputTokens)
    const input = count(row.totalInputTokens) + (agent === 'claude' ? cached + count(row.totalCacheWriteTokens) : 0)
    const total = input + count(row.totalOutputTokens) || count(row.totalTokens)
    writeSample(result, tokenSample(input, total, cached))
    return [result]
  })
}

export function sessionKey(agent: string, id: string): string {
  return `${agent}:${id.toLowerCase()}`
}

export function qualifiedSessionKey(agent: string, id: string, hostId?: string | null): string {
  const host = typeof hostId === 'string' && hostId.trim() && hostId !== 'local' ? hostId.trim().toLowerCase() : ''
  return host ? `${host}:${sessionKey(agent, id)}` : sessionKey(agent, id)
}

function hostKey(hostId?: string | null): string {
  return typeof hostId === 'string' && hostId.trim() ? hostId.trim().toLowerCase() : ''
}

export function hostSessionKey(id: string, hostId?: string | null): string {
  return `${hostKey(hostId) || 'local'}|${id.toLowerCase()}`
}

export function localWorkspace(workspace: Workspace): boolean {
  const path = workspace.path.replaceAll('\\', '/')
  return (workspace.hostId === null || workspace.hostId === 'local') &&
    /^(?:[a-z]:\/|\/(?!\/))/i.test(path) &&
    !/^(?:ssh|runtime):|^\/{2}(?:wsl\.localhost|wsl\$)(?:\/|$)/i.test(path)
}

export function workspacePath(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '') || '/'
  return normalized.replace(/(^|::)([a-z]:.*)$/i, (_, prefix: string, drivePath: string) => prefix + drivePath.toLowerCase())
}

export function workspaceLookup(workspaces: Workspace[]) {
  const exactIds = new Map<string, Workspace | null>()
  const windowsIds = new Map<string, Workspace | null>()
  const paths = new Map<string, Workspace | null>()
  const index = (map: Map<string, Workspace | null>, key: string, workspace: Workspace) => {
    map.set(key, map.has(key) ? null : workspace)
  }
  for (const workspace of workspaces) {
    const host = hostKey(workspace.hostId)
    const idKey = `${host}|${workspace.id}`
    exactIds.set(idKey, exactIds.has(idKey) ? null : workspace)
    if (/(?:^|::)[a-z]:[\\/]/i.test(workspace.id)) index(windowsIds, `${host}|${workspacePath(workspace.id)}`, workspace)
    if (workspace.path) index(paths, `${host}|${workspacePath(workspace.path)}`, workspace)
  }
  return (ids: (string | null | undefined)[], cwd?: string | null, hostId?: string | null): Workspace | undefined => {
    const requestedHost = hostKey(hostId)
    const findExact = (id: string, host: string): Workspace | undefined => {
      const value = exactIds.get(`${host}|${id}`)
      return value ?? undefined
    }
    for (const id of ids) {
      if (!id) continue
      const exact = findExact(id, requestedHost)
      if (exact) return exact
      if (!requestedHost) {
        const matches = workspaces.filter(workspace => workspace.id === id)
        if (matches.length === 1) return matches[0]
      }
      if (/(?:^|::)[a-z]:[\\/]/i.test(id)) {
        const normalized = workspacePath(id)
        const windows = windowsIds.has(`${requestedHost}|${normalized}`)
          ? windowsIds.get(`${requestedHost}|${normalized}`)
          : paths.get(`${requestedHost}|${normalized}`)
        if (windows) return windows
      }
    }
    if (!cwd) return undefined
    const normalized = `${requestedHost}|${workspacePath(cwd)}`
    const direct = paths.get(normalized)
    if (direct) return direct
    if (!requestedHost) {
      const matches = workspaces.filter(workspace => workspace.path && workspacePath(workspace.path) === workspacePath(cwd))
      if (matches.length === 1) return matches[0]
    }
    return undefined
  }
}

export function extractOrcaSessionIdFromPaneKey(paneKey?: string | null): string | null {
  if (!paneKey) return null
  const match = /structured-agent-session-([0-9a-f-]{8,})/i.exec(paneKey)
  return match?.[1] ?? null
}

function mergeCodexRollouts(rollouts: Measurement[]): Measurement {
  const unique = new Map<string, Measurement>()
  for (const row of rollouts) {
    const key = JSON.stringify([row.createdAt, row.rolloutStart])
    if ((unique.get(key)?.updatedAt ?? -1) <= row.updatedAt) unique.set(key, row)
  }
  const segments = [...unique.values()].sort((left, right) =>
    (left.createdAt ?? left.updatedAt) - (right.createdAt ?? right.updatedAt) || left.updatedAt - right.updatedAt)
  const latest = segments.at(-1)!
  if (segments.length === 1) return latest
  const merged = { ...latest, createdAt: segments[0].createdAt ?? latest.createdAt }
  let sample: TokenSample | undefined
  for (const segment of segments) {
    if (segment.peakContext !== undefined) merged.peakContext = Math.max(merged.peakContext ?? 0, segment.peakContext)
    if (segment.totalTokens === undefined || segment.hasRecordedTokenUsage === false) continue
    const usage = measurementSample(segment)
    sample = sample ? addSamples(sample, usage) : usage
  }
  if (sample) {
    writeSample(merged, sample)
    merged.hasRecordedTokenUsage = true
  }
  const timing = summarizeTps(segments.flatMap(segment => segment.tpsHops ?? []),
    segments.reduce((total, segment) => total + (segment.strippedToolDurationMs ?? 0), 0))
  Object.assign(merged, timing)
  merged.activeHopIndex = merged.activeHopStartedAt != null ? timing.tpsHopCount + 1 : null
  return merged
}

export function assembleLedger(
  history: HistorySession[],
  workspaces: Workspace[],
  measured: Iterable<Measurement>,
  indexes: Iterable<Measurement>,
  liveAgents: LiveAgentInfo[],
  config: Pick<DispatchConfig, 'maxContextTokens' | 'maxTurnsInterval'> & { compactRulesByAgent?: CompactRulesByAgent; minTurnsContextFloor?: number },
  links?: Map<string, SessionLink>,
  botChats?: Map<string, BotChatInfo>,
  remoteEnvironments?: Map<string, string>
): LedgerSession[] {
  const findWorkspace = workspaceLookup(workspaces)
  type Identity = {
    history?: HistorySession
    raw?: Measurement
    index?: Measurement
    live?: LiveAgentInfo
    link?: SessionLink
    bot?: { id: string; chat: BotChatInfo }
  }
  const sessions = new Map<string, Identity>()
  const linksByOrcaId = new Map<string, SessionLink>()
  for (const link of links?.values() ?? []) linksByOrcaId.set(hostSessionKey(link.orcaSessionId, link.hostId), link)
  const botsById = new Map(Array.from(botChats ?? [], ([id, chat]) => [id.toLowerCase(), { id, chat }] as const))

  for (const row of history) {
    sessions.set(qualifiedSessionKey(row.agent, row.sessionId, row.hostId), { history: row })
  }
  const codexRollouts = new Map<string, Measurement[]>()
  for (const [field, rows] of [['raw', measured], ['index', indexes]] as const) {
    for (const row of rows) {
      const key = qualifiedSessionKey(row.agent, row.id)
      if (field === 'raw' && row.agent === 'codex') {
        const rollouts = codexRollouts.get(key)
        if (rollouts) rollouts.push(row)
        else codexRollouts.set(key, [row])
        continue
      }
      const match = sessions.get(key) ?? {}
      if ((match[field]?.updatedAt ?? -1) > row.updatedAt) continue
      match[field] = row
      sessions.set(key, match)
    }
  }
  for (const [key, rollouts] of codexRollouts) {
    sessions.set(key, { ...sessions.get(key), raw: mergeCodexRollouts(rollouts) })
  }

  // Prefer the most recent measured native key when more than one handle refers to a conversation.
  const nativeKeys = new Map<string, string>()
  const measurementRank = (entry: Identity) => entry.raw ? 2 : entry.index ? 1 : 0
  const entryTime = (entry: Identity) => entry.raw?.updatedAt ?? entry.index?.updatedAt ?? entry.history?.updatedAt ?? 0
  for (const [key, entry] of sessions) {
    if (entry.history && entry.history.hostId !== 'local') continue
    const source = entry.raw ?? entry.index
    const id = source?.id ?? entry.history?.sessionId
    const agent = source?.agent ?? entry.history?.agent
    if (!id || !agent) continue
    const link = links?.get(id.toLowerCase()) ?? linksByOrcaId.get(hostSessionKey(id))
    if (!link) continue
    entry.link = link
    const orcaKey = qualifiedSessionKey(agent, link.orcaSessionId, link.hostId)
    const priorKey = nativeKeys.get(orcaKey)
    if (!priorKey) {
      nativeKeys.set(orcaKey, key)
      continue
    }
    const prior = sessions.get(priorKey)!
    const wins = measurementRank(entry) > measurementRank(prior) ||
      (measurementRank(entry) === measurementRank(prior) && entryTime(entry) > entryTime(prior))
    const [keep, drop] = wins ? [entry, prior] : [prior, entry]
    keep.history ??= drop.history
    keep.index ??= drop.index
    nativeKeys.set(orcaKey, wins ? key : priorKey)
    sessions.delete(wins ? priorKey : key)
  }

  for (const live of liveAgents) {
    const orcaId = live.orcaSessionId ?? extractOrcaSessionIdFromPaneKey(live.paneKey)
    const id = orcaId ?? live.nativeId ?? live.terminalId
    if (!id) continue
    const liveKey = qualifiedSessionKey(live.agent, id, live.hostId)
    const key = nativeKeys.get(liveKey) ?? liveKey
    const entry = sessions.get(key) ?? {}
    entry.live = live
    if (orcaId) entry.link ??= linksByOrcaId.get(hostSessionKey(orcaId, live.hostId))
    sessions.set(key, entry)
  }

  const botIds = new Set<string>()
  for (const entry of sessions.values()) {
    if (entry.history && entry.history.hostId !== 'local') continue
    if (entry.live?.hostId && entry.live.hostId !== 'local') continue
    const id = entry.link?.orcaSessionId ?? entry.live?.orcaSessionId ?? entry.history?.sessionId
    if (!id) continue
    entry.bot = botsById.get(id.toLowerCase())
    if (entry.bot) botIds.add(id.toLowerCase())
  }
  for (const [id, bot] of botsById) {
    if (!bot.chat.agent || botIds.has(id)) continue
    sessions.set(sessionKey(bot.chat.agent, bot.id), { bot, link: linksByOrcaId.get(hostSessionKey(id)) })
  }

  const ledger: LedgerSession[] = []
  for (const [key, { history: hist, raw, index, live, link, bot }] of sessions) {
    const agent = (hist?.agent ?? raw?.agent ?? index?.agent ?? live?.agent ?? bot?.chat.agent) ?? 'unknown'
    const sessionId = (raw?.id ?? index?.id ?? hist?.sessionId ?? live?.orcaSessionId ?? live?.nativeId ?? bot?.id ?? live?.terminalId) ?? key
    const nativeHistory = !hist || hist.hostId === 'local'
    const measurement = nativeHistory ? raw : undefined
    const aggregate = nativeHistory ? index : undefined
    const cwd = measurement?.cwd ?? aggregate?.cwd
    const hostId = link?.hostId ?? live?.hostId ?? hist?.hostId ?? null
    const workspaceIds = [link?.workspaceId, hist?.workspaceId, live?.workspaceId, live?.worktreeId, measurement?.workspaceId, aggregate?.workspaceId]
    const sessionWorkspacePath = bot?.chat.workspacePath ?? cwd ?? live?.workspacePath ?? live?.workspace ?? null
    const workspaceObj = findWorkspace([link?.workspaceId], bot?.chat.workspacePath, hostId) ?? findWorkspace(workspaceIds, sessionWorkspacePath, hostId)
    const workspaceId = workspaceObj?.id ?? workspaceIds.find(Boolean) ?? null
    const workspace = (workspaceObj?.name ?? live?.workspace ?? aggregate?.workspaceLabel ?? cwd?.split(/[\\/]/).filter(Boolean).at(-1) ?? '未关联工作区').slice(0, 120)

    const model = measurement?.model ?? aggregate?.model ?? null
    const knownTurns = measurement?.turns ?? aggregate?.turns
    const turns = knownTurns ?? Math.ceil((hist?.messageCount ?? 0) / 2)
    const estimatedTurns = knownTurns === undefined
    const remoteHost = workspaceObj?.hostId ?? hostId
    const isRemote = Boolean(remoteHost && remoteHost !== 'local') || Boolean(hist?.hostId && hist.hostId !== 'local') || Boolean(live?.hostId && live.hostId !== 'local')
    // Pure-CLI mode never reads remote sqlite/transcripts over SSH, so remote context tokens stay unknown (null),
    // and never borrow local measurements that happen to share a session/native id.
    const currentContext = isRemote ? null : measurement?.currentContext ?? null
    const windowTokens = null
    const peakContext = isRemote ? null : measurement?.peakContext ?? currentContext
    const measuredUsage = measurement?.totalTokens !== undefined && measurement.hasRecordedTokenUsage !== false
    const usage = measuredUsage ? measurement : aggregate?.totalTokens !== undefined ? aggregate : undefined
    const histUsage = object(hist)
    const historyTotal = count(hist?.totalTokens)
    const hasTokenBreakdown = Boolean(usage) || historyTotal === 0 || typeof histUsage.totalInputTokens === 'number'
    const sample = usage ? measurementSample(usage) : tokenSample(
      Math.min(historyTotal, count(histUsage.totalInputTokens)),
      hasTokenBreakdown ? historyTotal : 0,
      count(histUsage.cachedInputTokens)
    )
    const totalTokens = usage ? sample.total : historyTotal
    const totalInputTokens = sample.input
    const peakBase = Math.max(1, peakContext ?? currentContext ?? 0)
    const refetchMultiplier = totalInputTokens > 0 && peakContext && peakContext > 0
      ? Math.max(1, Number((totalInputTokens / peakBase).toFixed(1)))
      : 0

    const toolOutputBytes = measurement?.toolOutputBytes ?? 0
    const { items: occupancyBreakdown, dominant: dominantOccupancy } = measurement
      ? buildOccupancyBreakdown(measurement.occupancyBytes, measurement.occupancyTokens)
      : buildOccupancyBreakdown(emptyCategoryMap(), emptyCategoryMap())

    const topConsumers = measurement?.topConsumers ?? []

    const rawTitle = (link?.title || live?.title || bot?.chat.title || hist?.title || measurement?.title || '').trim()
    const title = compactText(rawTitle || `${workspace} · ${agent}`, 80)

    const taskCategory = measurement?.task ?? classifyTaskCategory({
      prompt: measurement?.firstUserPrompt,
      title: rawTitle,
      workspace: `${workspace} ${cwd ?? ''}`,
      paths: measurement?.touchedPaths,
      readCalls: measurement?.readCalls,
      writeCalls: measurement?.writeCalls,
      toolCalls: measurement?.toolCalls,
      dominantOccupancy
    })

    const effectiveRule = config.compactRulesByAgent ? getRuleForAgent(config.compactRulesByAgent, agent) : null
    // Remote sessions with unknown tokens never qualify for context-waterline or turn-count auto-compact.
    const compactEval = isRemote
      ? evaluateCompactNeed(0, true, null, { ...(effectiveRule ?? config), hardCapEnabled: false })
      : evaluateCompactNeed(turns, estimatedTurns, currentContext, {
        ...(effectiveRule ?? config),
        minTurnsContextFloor: config.minTurnsContextFloor,
        ...(windowTokens !== null ? { windowTokens } : {})
      })
    const depthTier = classifyDepthTier(turns, currentContext, peakContext, compactEval.needsCompact)

    const orcaSessionId = link?.orcaSessionId ?? bot?.id ?? live?.orcaSessionId ?? extractOrcaSessionIdFromPaneKey(live?.paneKey)
    const liveKind = link?.kind ?? (bot ? 'chat' : live?.kind ?? null)
    const running = live?.state === 'offline' ? false : bot ? !bot.chat.closed : Boolean(live || hist?.running)
    const liveState = !live && !bot ? 'offline' : live?.state ?? 'done'
    const isActivelyRunning = Boolean(live && (live.state === 'working' ||
      (live.kind === 'terminal' && live.terminalId && live.state !== 'done')))
    const pendingToolCalls = measurement?.pendingToolCalls ?? 0
    const awaitingAgentReply = measurement?.awaitingAgentReply ?? false
    const safePoint = pendingToolCalls === 0 && !awaitingAgentReply && liveState !== 'working' && liveState !== 'blocked' && !isActivelyRunning
    const startedAt = hist?.createdAt ?? measurement?.createdAt ?? aggregate?.createdAt
    const finishedAt = Math.max(hist?.updatedAt ?? 0, measurement?.updatedAt ?? 0, aggregate?.updatedAt ?? 0)
    const placementCount = live?.placementCount ?? link?.placementCount
    const targetable = liveKind === 'terminal'
      ? Boolean(live?.terminalId && (placementCount === undefined || placementCount > 0))
      : liveKind === 'chat'
        ? Boolean((live?.paneKey || link?.tabId) && (placementCount === undefined || placementCount > 0))
        : false
    const targetReason = targetable ? null : liveKind === 'chat' ? '当前 Chat 没有可用 placement' : liveKind === 'terminal' ? '当前终端没有可用窗格' : '当前会话没有可用定位目标'

    ledger.push({
      key,
      ruleAgent: compactAgent(agent),
      effectiveRule,
      waterlineTone: isRemote ? 'success' : waterlineTone(compactEval.waterlineRatio, compactEval.needsCompact),
      sessionId,
      orcaSessionId,
      hostId: workspaceObj?.hostId ?? hostId,
      terminalId: liveKind === 'terminal' ? live?.terminalId ?? null : null,
      ...(bot ? { botName: bot.chat.botName, botChatClosed: bot.chat.closed } : {}),
      ...(link ? { chatTabId: link.tabId } : {}),
      liveKind,
      liveState,
      liveSource: live ? live.liveSource ?? 'host' : bot ? 'bot' : null,
      liveActivityAt: live?.updatedAt ?? 0,
      transcriptActivityAt: isRemote ? (live?.updatedAt ?? 0) : Math.max(measurement?.lastAgentReplyAt ?? 0, measurement?.activeHopStartedAt ?? 0),
      isActivelyRunning,
      lastAgentReplyAt: measurement?.lastAgentReplyAt ?? 0,
      pendingToolCalls,
      awaitingAgentReply,
      safePoint,
      ...(measurement?.fileMtimeMs !== undefined ? { fileMtimeMs: measurement.fileMtimeMs } : {}),
      running,
      workspaceId,
      workspacePath: sessionWorkspacePath,
      targetable,
      targetReason,
      paneKey: live?.paneKey ?? null,
      durationMs: startedAt && finishedAt >= startedAt ? finishedAt - startedAt : null,
      toolCalls: measurement?.toolCalls ?? null,
      title,
      agent,
      workspace,
      model,
      turns,
      toolSteps: measurement?.toolSteps ?? 0,
      estimatedTurns,
      currentContext,
      peakContext,
      totalInputTokens,
      totalTokens,
      cachedInputTokens: sample.cached,
      freshInputTokens: sample.fresh,
      totalOutputTokens: sample.output,
      hasTokenBreakdown,
      effectiveTps: measurement?.effectiveTps ?? null,
      tpsHopCount: measurement?.tpsHopCount ?? 0,
      lastHopTps: measurement?.lastHopTps ?? null,
      lastHopAt: measurement?.lastHopAt ?? null,
      hopP50Tps: measurement?.hopP50Tps ?? null,
      hopP90Tps: measurement?.hopP90Tps ?? null,
      netLlmDurationMs: measurement?.netLlmDurationMs ?? 0,
      tpsOutputTokens: measurement?.tpsOutputTokens ?? 0,
      strippedToolDurationMs: measurement?.strippedToolDurationMs ?? 0,
      ...(measurement ? { tpsPrecision: agent === 'antigravity' ? 'estimated' as const : 'measured' as const } : {}),
      activeHopStartedAt: measurement?.activeHopStartedAt ?? null,
      activeHopIndex: measurement?.activeHopIndex ?? null,
      ...(measurement?.claudeMessageUsage
        ? {
          claudeMessageUsage: {
            cwd: measurement.cwd ? workspacePath(measurement.cwd) : '__missing_cwd__',
            samples: measurement.claudeMessageUsage,
            ...(measurement.claudeMessagePrefix ? { prefix: measurement.claudeMessagePrefix } : {})
          }
        }
        : {}),
      refetchMultiplier,
      toolOutputBytes,
      depthTier,
      taskCategory,
      dominantOccupancy,
      occupancyBreakdown,
      topConsumers,
      needsCompact: isRemote ? false : compactEval.needsCompact,
      compactReason: isRemote ? null : compactEval.reason,
      hardCapReached: compactEval.hardCapReached,
      effectiveMaxContext: compactEval.effectiveMaxContext,
      effectiveHardCap: compactEval.effectiveHardCap,
      ...(compactEval.windowTokens !== undefined ? { windowTokens: compactEval.windowTokens } : {}),
      // Unknown context must not present a numeric ratio as a waterline reading.
      waterlineRatio: isRemote ? 0 : compactEval.waterlineRatio,
      ...(isRemote ? { contextUnknown: true } : {}),
      ...(remoteEnvironments?.get(workspaceObj?.hostId ?? hostId ?? '') ? { environment: remoteEnvironments.get(workspaceObj?.hostId ?? hostId ?? '') } : {}),
      updatedAt: Math.max(hist?.updatedAt ?? 0, measurement?.updatedAt ?? 0, aggregate?.updatedAt ?? 0, live?.updatedAt ?? 0)
    })
  }

  return ledger.sort((a, b) => b.updatedAt - a.updatedAt)
}

const claudeCwdDedupeCache = new Map<string, { refs: readonly ReadonlyMap<string, TokenSample>[]; dup: TokenSample }>()

function computeClaudeCwdDuplicates(group: readonly ReadonlyMap<string, TokenSample>[]): TokenSample {
  let dupInput = 0
  let dupTotal = 0
  let dupCached = 0
  const base = group[0]
  if (group.length === 2) {
    for (const [messageId, sample] of group[1]) {
      const prior = base.get(messageId)
      if (!prior) continue
      const dup = sample.total > prior.total ? prior : sample
      dupInput += dup.input
      dupTotal += dup.total
      dupCached += dup.cached
    }
    return tokenSample(dupInput, dupTotal, dupCached)
  }

  const overrides = new Map<string, TokenSample>()
  for (let i = 1; i < group.length; i++) {
    for (const [messageId, sample] of group[i]) {
      const prior = overrides.get(messageId) ?? base.get(messageId)
      if (!prior) {
        overrides.set(messageId, sample)
      } else if (sample.total > prior.total) {
        overrides.set(messageId, sample)
        dupInput += prior.input
        dupTotal += prior.total
        dupCached += prior.cached
      } else {
        dupInput += sample.input
        dupTotal += sample.total
        dupCached += sample.cached
      }
    }
  }
  return tokenSample(dupInput, dupTotal, dupCached)
}

export function summarize(sessions: LedgerSession[]): Summary {
  const depthCounts: Record<DepthTier, number> = {
    short_light: 0,
    medium_normal: 0,
    deep_long: 0,
    over_threshold: 0,
    mega_snowball: 0,
    burst_heavy: 0
  }
  const globalBytes = emptyCategoryMap()
  const globalTokens = emptyCategoryMap()

  let onlineCount = 0
  let overThresholdCount = 0
  let megaSnowballCount = 0
  let burstHeavyCount = 0
  let totalTokens = 0
  let totalInputTokens = 0
  let cachedInputTokens = 0
  let freshInputTokens = 0
  let totalOutputTokens = 0
  let dupInput = 0
  let dupTotal = 0
  let dupCached = 0
  const claudeGroups = new Map<string, ReadonlyMap<string, TokenSample>[]>()

  for (const row of sessions) {
    depthCounts[row.depthTier]++
    totalTokens += row.totalTokens
    const cached = row.cachedInputTokens ?? 0
    totalInputTokens += row.totalInputTokens
    cachedInputTokens += cached
    freshInputTokens += row.freshInputTokens ?? row.totalInputTokens - cached
    totalOutputTokens += row.totalOutputTokens ?? (row.hasTokenBreakdown === false ? 0 : row.totalTokens - row.totalInputTokens)
    const usage = row.claudeMessageUsage
    if (usage) {
      let group = claudeGroups.get(usage.cwd)
      if (!group) {
        group = []
        claudeGroups.set(usage.cwd, group)
      }
      group.push(usage.samples)
    }
    if (row.running) onlineCount++
    if (row.needsCompact) overThresholdCount++
    if (row.depthTier === 'mega_snowball') megaSnowballCount++
    if (row.depthTier === 'burst_heavy') burstHeavyCount++

    for (const item of row.occupancyBreakdown) {
      globalBytes[item.category] += item.bytes
      globalTokens[item.category] += item.tokens
    }
  }

  for (const [cwd, group] of claudeGroups) {
    if (group.length <= 1) continue
    const cached = claudeCwdDedupeCache.get(cwd)
    let dup: TokenSample
    if (cached && cached.refs.length === group.length && cached.refs.every((ref, i) => ref === group[i])) {
      dup = cached.dup
    } else {
      dup = computeClaudeCwdDuplicates(group)
      if (claudeCwdDedupeCache.size >= 256 && !claudeCwdDedupeCache.has(cwd)) {
        const oldest = claudeCwdDedupeCache.keys().next().value
        if (oldest !== undefined) claudeCwdDedupeCache.delete(oldest)
      }
      claudeCwdDedupeCache.set(cwd, { refs: group, dup })
    }
    dupInput += dup.input
    dupTotal += dup.total
    dupCached += dup.cached
  }

  const duplicates = tokenSample(dupInput, dupTotal, dupCached)
  const { items: globalOccupancy } = buildOccupancyBreakdown(globalBytes, globalTokens)

  // Keep depthTiers referenced so order stays guaranteed
  void depthTiers

  return {
    sessionCount: sessions.length,
    onlineCount,
    overThresholdCount,
    megaSnowballCount,
    burstHeavyCount,
    totalTokens: totalTokens - duplicates.total,
    totalInputTokens: totalInputTokens - duplicates.input,
    cachedInputTokens: cachedInputTokens - duplicates.cached,
    freshInputTokens: freshInputTokens - duplicates.fresh,
    totalOutputTokens: totalOutputTokens - duplicates.output,
    globalOccupancy,
    depthCounts
  }
}
