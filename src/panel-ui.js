const DEPTH_META = {
  short_light: { label: '短平快 · ≤10轮/<40k', short: '短平快', tone: 'neutral' },
  medium_normal: { label: '常规会话 · 11-25轮/40k-100k', short: '常规会话', tone: 'info' },
  deep_long: { label: '深度长程 · 26-40轮/100k-150k', short: '深度长程', tone: 'accent' },
  over_threshold: { label: '超限待压缩 · 达压缩红线', short: '超限待压缩', tone: 'warning' },
  mega_snowball: { label: '巨型重刷雪球 · >80轮或峰值≥250k', short: '巨型雪球', tone: 'danger' },
  burst_heavy: { label: '短轮巨载 · ≤15轮但峰值≥150k', short: '短轮巨载', tone: 'purple' }
}

const OCC_ORDER = [
  'file_read',
  'search_grep',
  'shell_logs',
  'large_payload',
  'code_edit',
  'reasoning_reply',
  'prompt_system'
]

const OCC_META = {
  file_read: { icon: '📄', label: '代码与文件读取', short: '文件读取', color: 'var(--occ-file_read)' },
  search_grep: { icon: '🔎', label: '搜索与目录扫描', short: '搜索扫描', color: 'var(--occ-search_grep)' },
  shell_logs: { icon: '💻', label: '终端命令与运行日志', short: '终端日志', color: 'var(--occ-shell_logs)' },
  large_payload: { icon: '🌐', label: '抓包/JSON/网页大载荷', short: '大载荷', color: 'var(--occ-large_payload)' },
  code_edit: { icon: '✏️', label: '代码修改与补丁', short: '代码修改', color: 'var(--occ-code_edit)' },
  reasoning_reply: { icon: '🧠', label: '模型思考与回复正文', short: '思考回复', color: 'var(--occ-reasoning_reply)' },
  prompt_system: { icon: '⚙️', label: '系统基座与用户输入', short: '系统输入', color: 'var(--occ-prompt_system)' }
}

const TASK_META = {
  code_research: { icon: '🔍', label: '代码检索与架构调研' },
  bug_log_diag: { icon: '🐛', label: '线上排障与日志诊断' },
  frontend_ui: { icon: '🎨', label: '前端界面与交互开发' },
  backend_api: { icon: '⚙️', label: '后端接口与核心业务' },
  database_sql: { icon: '🗄️', label: '数据库与迁移脚本' },
  protocol_crawl: { icon: '🕸️', label: '协议对接与逆向采集' },
  devops_deploy: { icon: '🚀', label: '部署运维与容器发版' },
  testing_bench: { icon: '🧪', label: '测试验证与压测基准' },
  plugin_infra: { icon: '🔌', label: '插件工具与工程基建' },
  planning_coord: { icon: '🧭', label: '需求拆解与编排调度' }
}

const RULE_MARKER = '【Orca 编排模型路由矩阵】'

const DEFAULT_INJECTION_SCOPE = 'bot_only'

function normalizeInjectionScope(raw) {
  return raw === 'all' ? 'all' : DEFAULT_INJECTION_SCOPE
}

const PROMPT_BOX_MAX = 16000

const DEFAULT_RELAY_PROMPT = [
  '【协调层 · 长程四棒拆单铁律】',
  '① 免费层只读探路，核对事实、边界与行号，交付可执行的手术单。',
  '② 主力按手术单纯编码，完成获准的自检后停手，交付改动和验证入口。',
  '③ 免费层独立运行测试或压测，过滤和汇总日志，报告失败与复现入口。',
  '④ 构建、发布和上线由独立阶段承接，取得明确授权后执行。'
].join('\n')

const DEFAULT_WORKER_FENCE_PROMPT = [
  '【执行层 · Worker 单棒职责围栏】',
  '只执行明确分派的阶段和文件范围，完成本棒即停手，报告改动、证据与接棒点。',
  '编码棒自检（static_only）只许跑 tsc --noEmit、node --check、git diff --check 等秒级静态检查。严禁运行测试套件、压测、启动常驻服务或打包。',
  '重型测试、全量测试套件和压测由独立验证棒承接。',
  '严禁自行发布、部署或 SSH 上线。',
  '未经用户明确要求，严禁推送分支或提交。'
].join('\n')

const DEFAULT_PROMPTS = {
  relayPrompt: { enabled: true, text: DEFAULT_RELAY_PROMPT },
  workerFencePrompt: { enabled: true, text: DEFAULT_WORKER_FENCE_PROMPT }
}

const DEFAULT_EXTRA_NOTES = '大体积日志、抓包与 JSON 输出（≥32KB）优先过滤摘要后再回传主上下文，避免重复全量读取大文件。'

const DEFAULT_STAGE_FENCE = {
  playbookEnabled: true,
  workerFenceEnabled: true,
  selfCheckBoundary: 'static_only',
  banHeavyTests: true,
  banDeploy: true,
  banUnaskedPush: true,
  customRule: ''
}

const SELF_CHECK_DESC = {
  static_only: '只许跑 tsc --noEmit、node --check、git diff --check 等秒级静态检查。严禁运行测试套件、压测、启动常驻服务或打包。',
  unit_15s: '除秒级静态检查外，只许跑总时长不超过 15 秒的目标单测。严禁运行测试套件、压测、启动常驻服务或打包。',
  code_only: '只提交本棒代码改动，所有检查交给验证阶段。严禁自行运行检查、测试、启动服务或打包。'
}

const DEFAULT_RULES = [
  { id: 'code-research', icon: '🔍', taskName: '检索调研', taskDesc: '代码检索、架构探路与文件定位', primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }, fallbacks: [{ agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' }], enabled: true },
  { id: 'log-diag', icon: '🐛', taskName: '日志排障', taskDesc: '线上排障、日志分析与根因定位', primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }, fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }], enabled: true },
  { id: 'script-chores', icon: '🛠️', taskName: '脚本杂活', taskDesc: '轻脚本处理、格式转换与批处理杂活', primary: { agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' }, fallbacks: [{ agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }], enabled: true },
  { id: 'frontend-ui', icon: '🎨', taskName: '前端交互', taskDesc: '前端界面、视觉精修与交互组件开发', primary: { agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }, fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'backend-api', icon: '⚙️', taskName: '后端业务', taskDesc: '后端接口、核心业务与并发状态机', primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'protocol-db', icon: '🗄️', taskName: '协议与数据库', taskDesc: '协议对接、采集逆向与数据库迁移', primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'deep-arch', icon: '🧠', taskName: '疑难架构攻坚', taskDesc: '高难度缺陷攻坚与核心架构演进', primary: { agent: 'codex', model: 'gpt-6.3-astra', effort: 'xhigh' }, fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'multimodal-review', icon: '👁️', taskName: '多模态与全局审校', taskDesc: '视觉审校、多模态核查与全局把关', primary: { agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high' }, fallbacks: [{ agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }], enabled: true }
]

const state = {
  activeTab: 'anatomy',
  query: { search: '', depthTier: '', taskCategory: '', dominantOccupancy: '', page: 0 },
  ledger: null,
  overviewPool: [],
  config: createDefaultConfig(),
  draftConfig: createDefaultConfig(),
  routingDirty: false,
  promptsDirty: false,
  catalog: null,
  guard: null,
  guardEditorAgent: 'antigravity',
  guardDraftByAgent: {},
  guardDirtyFieldsByAgent: {},
  guardPendingByAgent: {},
  guardSavingByAgent: {},
  guardLocalSeqByAgent: {},
  guardErrorsByAgent: {},
  guardConfigRevision: 0,
  expandedKey: null,
  sendingCompactKey: null,
  syncingKernel: false,
  activeDrawer: null, // 'export' | 'import' | 'analysis' | null
  cachedExportJson: '',
  exportLoading: false,
  analysisLoading: false,
  analysisResult: null,
  pendingAgentRoutes: null,
  lastRoutesNoticeSig: '',
  lastRoutesNoticeAt: 0,
  floating: { connected: false, topmost: true },
  floatingBusy: false
}

let toastTimer = null
let searchTimer = null
let reloadTimer = null

const $ = (sel) => document.querySelector(sel)

function esc(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function fmtTokens(n) {
  if (n === null || n === undefined) return '—'
  const num = Number(n)
  if (!Number.isFinite(num)) return '—'
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`
  return String(Math.round(num))
}

function fmtRelTime(ts) {
  if (!ts) return '未知'
  const diff = Math.max(0, Date.now() - ts)
  const s = Math.floor(diff / 1000)
  if (s < 45) return '刚刚'
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m前`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h前`
  const d = Math.floor(h / 24)
  return `${d}d前`
}

function fmtClock(ts) {
  if (!ts) return ''
  try {
    const d = new Date(ts)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
  } catch {
    return ''
  }
}

function showToast(msg, tone = 'ok') {
  const el = $('#toast')
  el.textContent = msg
  el.className = `toast ${tone}`
  clearTimeout(toastTimer)
  const duration = String(msg ?? '').length > 28 ? 4200 : 3000
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration)
}

async function copyTextToClipboard(text) {
  const payload = String(text ?? '')
  if (!payload) return { ok: false, method: 'none' }
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(payload)
      return { ok: true, method: 'clipboard' }
    } catch {
      // Fall through to hidden textarea execCommand fallback
    }
  }
  const ta = document.createElement('textarea')
  ta.value = payload
  ta.setAttribute('readonly', '')
  ta.style.position = 'fixed'
  ta.style.left = '-9999px'
  ta.style.top = '0'
  ta.style.opacity = '0'
  document.body.appendChild(ta)
  ta.focus()
  ta.select()
  let copied = false
  try {
    copied = document.execCommand('copy')
  } catch {
    copied = false
  } finally {
    ta.remove()
  }
  return { ok: copied, method: copied ? 'execCommand' : 'none' }
}

function ensureTargetShape(target) {
  if (!target || typeof target !== 'object') return { agent: '', model: '', effort: '' }
  return {
    agent: typeof target.agent === 'string' ? target.agent : '',
    model: typeof target.model === 'string' ? target.model : '',
    effort: typeof target.effort === 'string' ? target.effort : '',
    ...(typeof target.unmatchedAgent === 'string' ? { unmatchedAgent: target.unmatchedAgent } : {}),
    ...(typeof target.unmatchedModel === 'string' ? { unmatchedModel: target.unmatchedModel } : {})
  }
}

function isAgentUnmatched(target) {
  if (!target) return true
  return !String(target.agent || '').trim() || Boolean(target.unmatchedAgent)
}

function isModelUnmatched(target) {
  if (!target) return true
  return !String(target.model || '').trim() || Boolean(target.unmatchedModel)
}

function isTargetUnmatched(target) {
  return isAgentUnmatched(target) || isModelUnmatched(target)
}

function isRuleUnmatched(rule) {
  if (!rule) return false
  if (isTargetUnmatched(rule.primary)) return true
  return (rule.fallbacks || []).some(isTargetUnmatched)
}

function countUnmatchedTargets(rules) {
  let count = 0
  for (const rule of rules || []) {
    if (isTargetUnmatched(rule.primary)) count += 1
    for (const fb of rule.fallbacks || []) {
      if (isTargetUnmatched(fb)) count += 1
    }
  }
  return count
}

function normalizeStageFence(raw) {
  const cfg = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const boolOrDefault = (key) => typeof cfg[key] === 'boolean' ? cfg[key] : DEFAULT_STAGE_FENCE[key]
  const boundary = cfg.selfCheckBoundary
  return {
    playbookEnabled: boolOrDefault('playbookEnabled'),
    workerFenceEnabled: boolOrDefault('workerFenceEnabled'),
    selfCheckBoundary: boundary === 'code_only' || boundary === 'unit_15s' ? boundary : 'static_only',
    banHeavyTests: boolOrDefault('banHeavyTests'),
    banDeploy: boolOrDefault('banDeploy'),
    banUnaskedPush: boolOrDefault('banUnaskedPush'),
    customRule: typeof cfg.customRule === 'string' ? cfg.customRule.trim().slice(0, 4000) : ''
  }
}

function compileStagePlaybook(fence) {
  if (!fence.playbookEnabled) return ''
  return [
    '【协调层 · 长程四棒拆单铁律】',
    '① 免费层只读探路，核对事实、边界与行号，交付可执行的手术单。',
    '② 主力按手术单纯编码，完成获准的自检后停手，交付改动和验证入口。',
    '③ 免费层独立运行测试或压测，过滤和汇总日志，报告失败与复现入口。',
    '④ 构建、发布和上线由独立阶段承接，取得明确授权后执行。'
  ].join('\n')
}

function compileWorkerFence(fence) {
  if (!fence.workerFenceEnabled) return ''
  return [
    '【执行层 · Worker 单棒职责围栏】',
    '只执行明确分派的阶段和文件范围，完成本棒即停手，报告改动、证据与接棒点。',
    '编码棒自检（' + fence.selfCheckBoundary + '）' + SELF_CHECK_DESC[fence.selfCheckBoundary],
    fence.banHeavyTests && '重型测试、全量测试套件和压测由独立验证棒承接。',
    fence.banDeploy && '严禁自行发布、部署或 SSH 上线。',
    fence.banUnaskedPush && '未经用户明确要求，严禁推送分支或提交。',
    fence.customRule
  ].filter(Boolean).join('\n')
}

function normalizePromptBox(node, defaultText) {
  return {
    enabled: typeof node?.enabled === 'boolean' ? node.enabled : true,
    text: typeof node?.text === 'string' ? node.text.trim().slice(0, PROMPT_BOX_MAX) : defaultText
  }
}

function normalizePrompts(raw, legacyFence, legacyNotes, defaultLegacyNotes = '') {
  const boxes = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  const prototype = boxes && Object.getPrototypeOf(boxes)
  if (boxes && (prototype === Object.prototype || prototype === null) &&
      (Object.hasOwn(boxes, 'relayPrompt') || Object.hasOwn(boxes, 'workerFencePrompt'))) {
    return {
      relayPrompt: normalizePromptBox(boxes.relayPrompt, DEFAULT_RELAY_PROMPT),
      workerFencePrompt: normalizePromptBox(boxes.workerFencePrompt, DEFAULT_WORKER_FENCE_PROMPT)
    }
  }

  const fence = normalizeStageFence(legacyFence)
  const trimmedNotes = typeof legacyNotes === 'string' ? legacyNotes.trim() : ''
  const notes = trimmedNotes === String(defaultLegacyNotes ?? '').trim() ? '' : trimmedNotes
  const relay = [compileStagePlaybook(fence), notes].filter(Boolean).join('\n\n')
  const workerFence = compileWorkerFence({ ...fence, workerFenceEnabled: true })
  return {
    relayPrompt: { enabled: Boolean(relay), text: (relay || DEFAULT_RELAY_PROMPT).slice(0, PROMPT_BOX_MAX) },
    workerFencePrompt: {
      enabled: fence.workerFenceEnabled !== false,
      text: (workerFence || DEFAULT_WORKER_FENCE_PROMPT).slice(0, PROMPT_BOX_MAX)
    }
  }
}

function clonePrompts(prompts) {
  const normalized = normalizePrompts(prompts)
  return {
    relayPrompt: { enabled: normalized.relayPrompt.enabled, text: normalized.relayPrompt.text },
    workerFencePrompt: { enabled: normalized.workerFencePrompt.enabled, text: normalized.workerFencePrompt.text }
  }
}

function createDefaultConfig() {
  return {
    enablePromptInjection: true,
    injectionScope: DEFAULT_INJECTION_SCOPE,
    autoCompactEnabled: true,
    syncCodexAutoCompactLimit: true,
    guardShowWaiting: false,
    maxContextTokens: 150000,
    maxTurnsInterval: 40,
    compactCommand: '/compact',
    extraOrchestrationNotes: DEFAULT_EXTRA_NOTES,
    agentRoutesIngestMode: 'auto',
    routingRules: structuredClone(DEFAULT_RULES),
    stageFenceConfig: { ...DEFAULT_STAGE_FENCE },
    prompts: clonePrompts(DEFAULT_PROMPTS)
  }
}

function isPromptBoxFocused() {
  const active = document.activeElement
  return Boolean(active) && (active === $('#cfg-relay-prompt') || active === $('#cfg-worker-fence-prompt'))
}

function readDraftPromptsFromDom() {
  const fallback = normalizePrompts(
    state.draftConfig?.prompts ?? state.config?.prompts,
    state.draftConfig?.stageFenceConfig ?? state.config?.stageFenceConfig,
    state.draftConfig?.extraOrchestrationNotes ?? state.config?.extraOrchestrationNotes,
    DEFAULT_EXTRA_NOTES
  )
  const relayEnabledEl = $('#cfg-relay-enabled')
  const relayPromptEl = $('#cfg-relay-prompt')
  const workerEnabledEl = $('#cfg-worker-fence-enabled')
  const workerPromptEl = $('#cfg-worker-fence-prompt')
  return normalizePrompts({
    relayPrompt: {
      enabled: relayEnabledEl ? Boolean(relayEnabledEl.checked) : fallback.relayPrompt.enabled,
      text: relayPromptEl ? relayPromptEl.value : fallback.relayPrompt.text
    },
    workerFencePrompt: {
      enabled: workerEnabledEl ? Boolean(workerEnabledEl.checked) : fallback.workerFencePrompt.enabled,
      text: workerPromptEl ? workerPromptEl.value : fallback.workerFencePrompt.text
    }
  })
}

function initFilterOptions() {
  const depthSel = $('#filter-depth')
  depthSel.innerHTML = `<option value="">全部深度档位</option>` + Object.entries(DEPTH_META)
    .map(([k, v]) => `<option value="${k}">${esc(v.short)}</option>`).join('')

  const taskSel = $('#filter-task')
  taskSel.innerHTML = `<option value="">全部 10 类场景</option>` + Object.entries(TASK_META)
    .map(([k, v]) => `<option value="${k}">${v.icon} ${esc(v.label)}</option>`).join('')

  const occSel = $('#filter-occupancy')
  occSel.innerHTML = `<option value="">全部占用元凶</option>` + OCC_ORDER
    .map(k => `<option value="${k}">${OCC_META[k].icon} ${esc(OCC_META[k].short)}</option>`).join('')
}

function renderSessionMorphBadges(row, opts = {}) {
  if (!row) return ''
  const cls = opts.compact ? 'pill-compact' : ''
  if (row.botName) {
    const archived = row.botChatClosed
      ? `<span class="pill pill-archived ${cls}" title="该 Bot 对话已归档">已归档</span>`
      : ''
    return `
      <span class="morph-badges">
        <span class="pill pill-purple ${cls}" title="Bot 对话：${esc(row.botName)}">🤖 ${esc(row.botName)}</span>
        ${archived}
      </span>
    `
  }
  if (row.liveKind === 'chat') {
    return `<span class="morph-badges"><span class="pill pill-info ${cls}" title="结构化 Chat 对话">💬 Chat</span></span>`
  }
  if (row.liveKind === 'terminal') {
    return `<span class="morph-badges"><span class="pill pill-neutral ${cls}" title="TUI 终端 CLI 会话">⌨️ CLI</span></span>`
  }
  return `<span class="morph-badges"><span class="pill pill-muted ${cls}" title="CLI 历史会话">⌨️ CLI</span></span>`
}

function getOpenSessionLabel(row) {
  if (row?.botName && !row.botChatClosed) return '↗ 打开 Bot 对话'
  if (!row?.botName && row?.liveKind === 'terminal' && row?.running && row?.terminalId) return '↗ 聚焦终端'
  return '↗ 打开所属窗口'
}

function canCompactSession(row) {
  if (!row || row.botChatClosed) return false
  return Boolean(row.terminalId || row.orcaSessionId || row.botName)
}

function getCompactActionMeta(row, opts = {}) {
  if (!canCompactSession(row)) return null
  const isEngineNative = row.compactCapability === 'engine_native_auto'
  const isAutoSupported = row.compactCapability
    ? (row.compactCapability === 'auto_supported' || isEngineNative)
    : (Boolean(row.terminalId && !row.botName && row.liveKind !== 'chat') ||
       Boolean((row.agent === 'claude' || row.agent === 'antigravity') && row.orcaSessionId))
  if (isEngineNative) {
    return {
      mode: 'direct',
      label: '⚡ 引擎自动压缩（手动兜底）',
      busyLabel: '提交中…',
      title: 'Codex 已同步 ~/.codex/config.toml 原生自动压缩；点击可手动兜底触发 /compact',
      btnClass: 'btn-accent-soft'
    }
  }
  if (isAutoSupported) {
    return {
      mode: 'direct',
      label: '🗜️ 立即压缩',
      busyLabel: '提交中…',
      title: '运行中自动排队在本轮结束后压缩（CLI 终端 / Antigravity & Claude Chat），手动无视冷却锁',
      btnClass: 'btn-danger-soft'
    }
  }
  const isManualCta = Boolean(opts.emphasizeManual || row.compactStatus === 'manual_required')
  return {
    mode: 'assist',
    label: isManualCta ? '📋 复制 /compact 并打开窗口' : '📋 复制 /compact 并开窗',
    busyLabel: '处理中…',
    title: '当前未启用自动压缩通道（Codex 可开启 config.toml 同步），点击将复制 /compact 并打开所属窗口',
    btnClass: isManualCta ? 'btn-warn-cta' : 'btn-warn-soft'
  }
}

function renderCompactBtnHtml(row, opts = {}) {
  const meta = getCompactActionMeta(row, opts)
  if (!meta) return ''
  const isSending = state.sendingCompactKey === row.key
  return `
    <button type="button" class="btn ${meta.btnClass} btn-xs" data-send-compact="${esc(row.key)}" title="${esc(meta.title)}" ${isSending ? 'disabled' : ''}>
      ${isSending ? meta.busyLabel : meta.label}
    </button>
  `
}

function renderSessionLinkHtml(key, title, opts = {}) {
  const smCls = opts.sm ? 'sm' : ''
  const label = title || key || '未命名会话'
  const tip = opts.title || '点击在 Orca 打开此会话'
  return `
    <button type="button" class="session-link ${smCls}" data-open-session="${esc(key)}" title="${esc(tip)}">
      <span class="session-link-text">${esc(label)}</span>
      <span class="session-link-icon" aria-hidden="true">↗</span>
    </button>
  `
}

function renderTopHeader() {
  const dot = $('#scan-dot')
  const refreshBtn = $('#btn-refresh')
  const badge = $('#top-summary-badge')
  const guardBadge = $('#guard-alert-count')
  const unmatchedTabBadge = $('#routing-unmatched-tab-badge')
  const scanning = Boolean(state.ledger?.scanning || state.guard?.scanning)

  dot.classList.toggle('scanning', scanning)
  refreshBtn.classList.toggle('spinning', scanning)

  if (state.ledger?.summary) {
    const s = state.ledger.summary
    badge.textContent = `${s.sessionCount} 会话 · ${s.overThresholdCount} 待压缩`
    if (s.overThresholdCount > 0) {
      guardBadge.textContent = String(s.overThresholdCount)
      guardBadge.classList.remove('hidden')
    } else {
      guardBadge.classList.add('hidden')
    }
  }

  const unmatched = countUnmatchedTargets(state.draftConfig?.routingRules || state.config?.routingRules || [])
  if (unmatched > 0) {
    unmatchedTabBadge.textContent = String(unmatched)
    unmatchedTabBadge.classList.remove('hidden')
  } else {
    unmatchedTabBadge.classList.add('hidden')
  }
}

function renderIngestModePref() {
  const mode = state.draftConfig?.agentRoutesIngestMode || state.config?.agentRoutesIngestMode || 'auto'
  document.querySelectorAll('[data-ingest-mode]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.ingestMode === mode)
  })
}

function renderAgentRoutesBanner() {
  const banner = $('#agent-routes-banner')
  const meta = $('#agent-banner-meta')
  const pending = state.pendingAgentRoutes
  if (!pending || !pending.found) {
    banner.classList.add('hidden')
    return
  }
  const ruleCount = Array.isArray(pending.rules) ? pending.rules.length : 0
  const matched = pending.matchedTargets ?? 0
  const unmatched = pending.unmatchedTargets ?? 0
  meta.textContent = unmatched > 0
    ? `${ruleCount} 条规则 · 可自动匹配 ${matched} 项 · ⚠ ${unmatched} 项待补全`
    : `${ruleCount} 条规则 · ${matched} 项全部匹配本机模型`
  banner.classList.remove('hidden')
}

function renderOccBarHtml(items, small = false) {
  const active = (items || []).filter(i => i.share > 0)
  if (!active.length) {
    return `<div class="occ-bar ${small ? 'sm' : ''}"><div class="occ-seg" style="width:100%;background:var(--border)"></div></div>`
  }
  const segs = active.map(i => {
    const meta = OCC_META[i.category]
    return `<div class="occ-seg" style="width:${i.share}%;background:${meta.color}" title="${esc(meta.icon + ' ' + meta.label + ' · ' + i.share + '% (' + fmtTokens(i.tokens) + ')')}"></div>`
  }).join('')
  return `<div class="occ-bar ${small ? 'sm' : ''}">${segs}</div>`
}

function getOverviewFocusSessions() {
  const source = state.overviewPool.length ? state.overviewPool : (state.ledger?.sessions || [])
  return [...source]
    .filter(r => r.refetchMultiplier > 0 || r.totalTokens > 0 || r.needsCompact)
    .sort((a, b) =>
      (b.needsCompact ? 1 : 0) - (a.needsCompact ? 1 : 0) ||
      (b.refetchMultiplier || 0) - (a.refetchMultiplier || 0) ||
      (b.totalTokens || 0) - (a.totalTokens || 0)
    )
    .slice(0, 3)
}

function renderOverview() {
  const el = $('#global-overview')
  const s = state.ledger?.summary
  if (!s) {
    el.innerHTML = `<div class="muted-text">正在扫描本机 Claude / Codex / Antigravity 会话日志…</div>`
    return
  }

  const activeOcc = state.query.dominantOccupancy
  const legendHtml = (s.globalOccupancy || []).map(item => {
    const meta = OCC_META[item.category]
    const isSel = activeOcc === item.category
    return `
      <button type="button" class="legend-item ${isSel ? 'active' : ''}" data-occ="${item.category}" title="${esc(meta.label)} · 约 ${fmtTokens(item.tokens)} tokens（点击筛选）">
        <span class="legend-left">
          <span class="legend-dot" style="background:${meta.color}"></span>
          <span class="legend-name">${meta.icon} ${esc(meta.short)}</span>
        </span>
        <span class="legend-pct">${item.share}%</span>
      </button>
    `
  }).join('')

  const focusRows = getOverviewFocusSessions()
  const focusHtml = focusRows.length
    ? `
      <div class="overview-top-list">
        <div class="overview-top-head">
          <span>🔥 Top 高占 / 高重刷会话（点击直达）</span>
          <span class="mono">重刷 · 总量</span>
        </div>
        ${focusRows.map(row => {
          const liveCls = row.running ? (row.liveState || 'done') : ''
          const domMeta = OCC_META[row.dominantOccupancy] || OCC_META.prompt_system
          const multText = row.refetchMultiplier > 0 ? `×${row.refetchMultiplier.toFixed(1)}` : '—'
          return `
            <div class="overview-top-row">
              <div class="overview-top-left">
                <span class="live-dot ${liveCls}" title="${row.running ? '在线会话' : '历史会话'}"></span>
                ${renderSessionMorphBadges(row, { compact: true })}
                ${renderSessionLinkHtml(row.key, row.title, { sm: true, title: getOpenSessionLabel(row) })}
              </div>
              <div class="overview-top-metrics">
                <span title="${esc(domMeta.label)}">${domMeta.icon}</span>
                <span class="${row.refetchMultiplier >= 12 ? 'metric-v hot' : row.refetchMultiplier >= 6 ? 'metric-v warm' : ''}">${multText}</span>
                <span>${fmtTokens(row.totalTokens)}</span>
              </div>
            </div>
          `
        }).join('')}
      </div>
    `
    : ''

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-box" data-quick-depth="">
        <span class="kpi-label">会话总数</span>
        <span class="kpi-val">${s.sessionCount}</span>
      </div>
      <div class="kpi-box ${s.overThresholdCount > 0 ? 'alert' : ''}" data-quick-depth="over_threshold">
        <span class="kpi-label">超限待压缩</span>
        <span class="kpi-val ${s.overThresholdCount > 0 ? 'danger' : ''}">${s.overThresholdCount}</span>
      </div>
      <div class="kpi-box" data-quick-depth="mega_snowball">
        <span class="kpi-label">巨型雪球</span>
        <span class="kpi-val ${s.megaSnowballCount > 0 ? 'warn' : ''}">${s.megaSnowballCount}</span>
      </div>
      <div class="kpi-box" data-quick-depth="burst_heavy">
        <span class="kpi-label">总吞吐</span>
        <span class="kpi-val info">${fmtTokens(s.totalTokens)}</span>
      </div>
    </div>
    <div class="occ-bar-wrap">
      <div class="occ-bar-head">
        <span>全局 7 类内容占用构成</span>
        <span class="mono">${s.onlineCount} 在线</span>
      </div>
      ${renderOccBarHtml(s.globalOccupancy, false)}
      <div class="occ-legend">${legendHtml}</div>
    </div>
    ${focusHtml}
  `
}

function renderSessionDrawer(row) {
  const breakdownHtml = (row.occupancyBreakdown || []).map(item => {
    const meta = OCC_META[item.category]
    return `
      <div class="breakdown-cell">
        <div class="breakdown-top">
          <span class="breakdown-label">
            <span class="legend-dot" style="background:${meta.color}"></span>
            <span>${meta.icon} ${esc(meta.short)}</span>
          </span>
          <span class="mono">${item.share}%</span>
        </div>
        <div class="mini-track">
          <div class="mini-fill" style="width:${Math.min(100, item.share)}%;background:${meta.color}"></div>
        </div>
        <div class="breakdown-nums">
          <span>${fmtTokens(item.tokens)} tok</span>
          <span>${(item.bytes / 1024).toFixed(1)} KB</span>
        </div>
      </div>
    `
  }).join('')

  const consumersHtml = row.topConsumers && row.topConsumers.length
    ? row.topConsumers.map((item, idx) => {
        const meta = OCC_META[item.category] || OCC_META.prompt_system
        return `
          <div class="consumer-row">
            <div class="consumer-left">
              <span class="consumer-rank">#${idx + 1}</span>
              <span class="legend-dot" style="background:${meta.color}"></span>
              <span class="consumer-label" title="${esc(item.label)}">${meta.icon} ${esc(item.label)}</span>
            </div>
            <div class="consumer-right">
              <span>T${item.turn}</span>
              <span>${item.kb}KB</span>
              <span>~${fmtTokens(item.tokens)}</span>
            </div>
          </div>
        `
      }).join('')
    : `<div class="muted-text">暂无原始日志分块明细（仅含历史索引汇总）</div>`

  const compactBtn = renderCompactBtnHtml(row) ||
    `<span class="muted-text">${row.botChatClosed ? '已归档 Bot 对话' : '离线历史会话'}</span>`

  const openLabel = getOpenSessionLabel(row)
  const quickOpenBtns = `
    <div class="drawer-quick-links">
      <button type="button" class="btn btn-secondary btn-xs" data-open-session="${esc(row.key)}">${openLabel}</button>
    </div>
  `

  return `
    <div class="session-drawer">
      <div class="drawer-title-bar">
        <div class="session-title-wrap">
          ${renderSessionMorphBadges(row, { compact: true })}
          ${renderSessionLinkHtml(row.key, row.title, { sm: true, title: openLabel })}
        </div>
        ${quickOpenBtns}
      </div>
      <div>
        <div class="drawer-section-title">7 类内容占用精确剖析</div>
        <div class="breakdown-grid">${breakdownHtml}</div>
      </div>
      <div>
        <div class="drawer-section-title">Top 5 单次最高占用项排行榜</div>
        <div class="consumer-list">${consumersHtml}</div>
      </div>
      <div class="drawer-footer">
        <span class="muted-text mono" title="${esc(row.sessionId)}">ID: ${esc(row.sessionId.slice(0, 14))}</span>
        ${compactBtn}
      </div>
    </div>
  `
}

function renderSessions() {
  const list = $('#session-list')
  const pager = $('#pagination-bar')
  if (!state.ledger) {
    list.innerHTML = `<div class="empty-state">正在加载会话剖析数据…</div>`
    pager.classList.add('hidden')
    return
  }

  const rows = state.ledger.sessions || []
  if (!rows.length) {
    list.innerHTML = `<div class="empty-state">当前筛选条件下暂无匹配会话</div>`
    pager.classList.add('hidden')
    return
  }

  list.innerHTML = rows.map(row => {
    const expanded = state.expandedKey === row.key
    const depth = DEPTH_META[row.depthTier] || DEPTH_META.short_light
    const task = TASK_META[row.taskCategory] || TASK_META.code_research
    const domMeta = OCC_META[row.dominantOccupancy] || OCC_META.prompt_system
    const domItem = (row.occupancyBreakdown || []).find(i => i.category === row.dominantOccupancy)
    const topLabel = row.topConsumers?.[0]?.label ? ` · ${row.topConsumers[0].label}` : ''
    const modelShort = row.model ? row.model.split('/').at(-1) : '未知模型'
    const liveCls = row.running ? (row.liveState || 'done') : ''
    const ctxText = `${fmtTokens(row.currentContext)} / 峰 ${fmtTokens(row.peakContext)}`
    const multText = row.refetchMultiplier > 0 ? `×${row.refetchMultiplier.toFixed(1)}` : '—'
    const multCls = row.refetchMultiplier >= 12 ? 'hot' : row.refetchMultiplier >= 6 ? 'warm' : ''
    const ctxCls = row.needsCompact ? 'hot' : row.waterlineRatio >= 0.75 ? 'warm' : ''

    return `
      <article class="session-card ${expanded ? 'expanded' : ''} ${row.needsCompact ? 'needs-compact' : ''}">
        <div class="session-main" data-toggle-session="${esc(row.key)}">
          <div class="session-head">
            <div class="session-title-wrap">
              <span class="live-dot ${liveCls}" title="${row.running ? '在线会话' : '历史会话'}"></span>
              ${renderSessionLinkHtml(row.key, row.title, { title: getOpenSessionLabel(row) })}
            </div>
            <span class="session-time">${fmtRelTime(row.updatedAt)}</span>
          </div>

          <div class="session-tags">
            ${renderSessionMorphBadges(row)}
            <span class="pill pill-muted mono">${esc(row.agent)} · ${esc(modelShort)}</span>
            <span class="pill pill-muted" title="工作区">${esc(row.workspace)}</span>
            <span class="pill pill-neutral">${task.icon} ${esc(task.label)}</span>
            <span class="pill pill-${depth.tone}" title="${esc(depth.label)}">${esc(depth.short)}</span>
          </div>

          <div class="session-metrics">
            <div class="metric-cell">
              <span class="metric-k">轮次</span>
              <span class="metric-v">${row.estimatedTurns ? '约 ' : ''}${row.turns} 轮</span>
            </div>
            <div class="metric-cell">
              <span class="metric-k">当前 / 峰值上下文</span>
              <span class="metric-v ${ctxCls}">${ctxText}</span>
            </div>
            <div class="metric-cell">
              <span class="metric-k">重刷倍率</span>
              <span class="metric-v ${multCls}">${multText}</span>
            </div>
          </div>

          ${renderOccBarHtml(row.occupancyBreakdown, true)}

          <div class="dominant-hint">
            <span class="dominant-hint-text">头号占用: <strong>${domMeta.icon} ${esc(domMeta.short)} ${domItem ? domItem.share + '%' : ''}</strong>${esc(topLabel)}</span>
            <span>${expanded ? '收起 ▲' : '解剖 ▼'}</span>
          </div>
        </div>
        ${expanded ? renderSessionDrawer(row) : ''}
      </article>
    `
  }).join('')

  const totalPages = Math.max(1, Math.ceil(state.ledger.totalMatches / state.ledger.pageSize))
  if (totalPages > 1) {
    pager.classList.remove('hidden')
    pager.innerHTML = `
      <button type="button" class="btn btn-secondary btn-xs" id="btn-prev-page" ${state.ledger.page <= 0 ? 'disabled' : ''}>← 上一页</button>
      <span class="muted-text mono">第 ${state.ledger.page + 1} / ${totalPages} 页 · 共 ${state.ledger.totalMatches} 条</span>
      <button type="button" class="btn btn-secondary btn-xs" id="btn-next-page" ${state.ledger.page >= totalPages - 1 ? 'disabled' : ''}>下一页 →</button>
    `
  } else {
    pager.classList.add('hidden')
  }
}

function getCatalogAgents() {
  return state.catalog?.agents || []
}

function findAgentInCatalog(agentId) {
  if (!agentId) return null
  return getCatalogAgents().find(a => a.id === agentId) || null
}

function findModelInCatalog(agentId, modelId) {
  if (!agentId || !modelId) return null
  const agent = findAgentInCatalog(agentId)
  if (!agent) return null
  return agent.models.find(m => m.id === modelId) || null
}

function renderKernelStatus() {
  const sourceBadge = $('#kernel-source-badge')
  const label = $('#kernel-sync-label')
  const meta = $('#kernel-sync-meta')
  const btn = $('#btn-sync-kernel')
  const icon = $('#kernel-sync-icon')
  const btnText = $('#kernel-sync-btn-text')

  btn.classList.toggle('syncing', state.syncingKernel)
  btn.disabled = state.syncingKernel
  icon.textContent = state.syncingKernel ? '🔄' : '⚡'
  btnText.textContent = state.syncingKernel ? '同步中…' : '同步内核模型'

  if (!state.catalog) {
    sourceBadge.className = 'pill pill-muted'
    sourceBadge.textContent = '读取中'
    label.textContent = '正在同步 Orca 内核模型…'
    meta.textContent = ''
    return
  }

  const agents = state.catalog.agents || []
  const modelCount = agents.reduce((sum, a) => sum + (a.models?.length || 0), 0)
  if (state.catalog.source === 'live') {
    sourceBadge.className = 'pill pill-ok'
    sourceBadge.textContent = '实时 CLI 校准'
  } else if (state.catalog.source === 'cache') {
    sourceBadge.className = 'pill pill-info'
    sourceBadge.textContent = '本地直读缓存'
  } else {
    sourceBadge.className = 'pill pill-warning'
    sourceBadge.textContent = '默认回退'
  }
  label.textContent = `${agents.length} 客户端 · ${modelCount} 模型`
  meta.textContent = `${state.catalog.syncedAt ? '更新于 ' + fmtClock(state.catalog.syncedAt) : '待校准'}${state.catalog.error ? ' · ' + state.catalog.error : ''}`
}

function buildTargetSelectData(rawTarget) {
  const target = ensureTargetShape(rawTarget)
  const agents = getCatalogAgents()
  const agentUnmatched = isAgentUnmatched(target)
  const modelUnmatched = isModelUnmatched(target)

  const matchedAgent = agentUnmatched ? null : findAgentInCatalog(target.agent)
  const agentOptions = agentUnmatched
    ? [
        `<option value="" selected>未匹配客户端: ${esc(target.unmatchedAgent || '未指定')}（请手动选择）</option>`,
        ...agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}${a.default ? ' ★' : ''}</option>`)
      ].join('')
    : [
        ...agents.map(a => `<option value="${esc(a.id)}" ${a.id === target.agent ? 'selected' : ''}>${esc(a.name)}${a.default ? ' ★' : ''}</option>`),
        ...(!matchedAgent && target.agent ? [`<option value="${esc(target.agent)}" selected>${esc(target.agent)} (自定义)</option>`] : [])
      ].join('')

  const models = matchedAgent?.models || []
  const matchedModel = modelUnmatched ? null : models.find(m => m.id === target.model)
  const modelOptions = modelUnmatched
    ? [
        `<option value="" selected>未匹配模型: ${esc(target.unmatchedModel || '空')}（请手动选择）</option>`,
        ...models.map(m => `<option value="${esc(m.id)}">${esc(m.label)}${m.isDefault ? ' ★' : ''}</option>`)
      ].join('')
    : [
        ...models.map(m => `<option value="${esc(m.id)}" ${m.id === target.model ? 'selected' : ''}>${esc(m.label)}${m.isDefault ? ' ★' : ''}</option>`),
        ...(!matchedModel && target.model ? [`<option value="${esc(target.model)}" selected>${esc(target.model)}</option>`] : [])
      ].join('')

  const efforts = matchedModel?.efforts || []
  const hasCustomEffort = target.effort && !efforts.some(e => e.value === target.effort)
  const effortOptions = [
    `<option value="" ${!target.effort ? 'selected' : ''}>默认</option>`,
    ...efforts.map(e => `<option value="${esc(e.value)}" ${e.value === target.effort ? 'selected' : ''}>${esc(e.label)}</option>`),
    ...(hasCustomEffort ? [`<option value="${esc(target.effort)}" selected>${esc(target.effort)}</option>`] : [])
  ].join('')

  const effortDisabled = modelUnmatched || (efforts.length === 0 && !target.effort)
  const modelHintText = modelUnmatched
    ? `⚠ 未匹配模型: ${target.unmatchedModel || '空'}（请手动选择）`
    : (target.model || '未选择模型')

  return {
    agentUnmatched,
    modelUnmatched,
    agentOptions,
    modelOptions,
    effortOptions,
    effortDisabled,
    modelHintText
  }
}

function renderTargetRowHtml(target, ruleIdx, slot, fallbackIdx = -1) {
  const d = buildTargetSelectData(target)
  const isFallback = slot === 'fallback'
  const targetUnmatched = d.agentUnmatched || d.modelUnmatched
  const slotAttrs = isFallback
    ? `data-target-slot="fallback" data-fallback-idx="${fallbackIdx}"`
    : `data-target-slot="primary"`

  const headerRight = isFallback
    ? `<button type="button" class="rule-del-btn" data-del-fallback="${ruleIdx}:${fallbackIdx}" title="移除该次级备选">×</button>`
    : `<button type="button" class="btn btn-ghost btn-xs" data-add-fallback="${ruleIdx}" title="新增一条次级备选路由">+ 备选</button>`

  return `
    <div class="route-target-block ${isFallback ? 'is-fallback' : ''} ${targetUnmatched ? 'has-unmatched-target' : ''}" ${slotAttrs}>
      <div class="route-target-head">
        <span class="route-slot-tag ${isFallback ? 'fallback' : ''}">${isFallback ? `次级·备选 ${fallbackIdx + 1}` : '主路由'}</span>
        ${headerRight}
      </div>
      <div class="rule-selectors">
        <div class="sel-group">
          <span class="sel-label">客户端</span>
          <select class="select ${d.agentUnmatched ? 'is-unmatched' : ''}" data-target-field="agent" aria-label="客户端">${d.agentOptions}</select>
        </div>
        <div class="sel-group rule-sel-model">
          <span class="sel-label">模型</span>
          <select class="select ${d.modelUnmatched ? 'is-unmatched' : ''}" data-target-field="model" aria-label="模型">${d.modelOptions}</select>
          <div class="model-id-hint ${d.modelUnmatched ? 'unmatched' : ''}" title="${esc(d.modelHintText)}">${esc(d.modelHintText)}</div>
        </div>
        <div class="sel-group">
          <span class="sel-label">思考强度</span>
          <select class="select" data-target-field="effort" aria-label="思考强度" ${d.effortDisabled ? 'disabled' : ''}>${d.effortOptions}</select>
        </div>
      </div>
    </div>
  `
}

function updateUnmatchedIndicators() {
  const rules = state.draftConfig?.routingRules || []
  const count = countUnmatchedTargets(rules)
  const summaryPill = $('#routing-unmatched-summary')
  if (count > 0) {
    summaryPill.textContent = `⚠ ${count} 项未匹配`
    summaryPill.classList.remove('hidden')
  } else {
    summaryPill.classList.add('hidden')
  }
  renderTopHeader()
}

function refreshRoutingSelectsInPlace() {
  const cfg = state.draftConfig
  const list = $('#routing-list')
  if (!cfg || !list) return
  const cards = list.querySelectorAll('.rule-card[data-rule-idx]')
  if (cards.length !== (cfg.routingRules || []).length) {
    renderRoutingTab()
    return
  }
  cards.forEach(card => {
    const idx = Number(card.dataset.ruleIdx)
    const rule = cfg.routingRules[idx]
    if (!rule) return
    const blocks = card.querySelectorAll('.route-target-block')
    blocks.forEach(block => {
      const slot = block.dataset.targetSlot
      const fIdx = Number(block.dataset.fallbackIdx)
      const target = slot === 'fallback' ? rule.fallbacks?.[fIdx] : rule.primary
      if (!target) return
      const d = buildTargetSelectData(target)
      const agentSel = block.querySelector('select[data-target-field="agent"]')
      const modelSel = block.querySelector('select[data-target-field="model"]')
      const effortSel = block.querySelector('select[data-target-field="effort"]')
      const hint = block.querySelector('.model-id-hint')

      if (agentSel && document.activeElement !== agentSel) {
        agentSel.innerHTML = d.agentOptions
        agentSel.classList.toggle('is-unmatched', d.agentUnmatched)
        if (d.agentUnmatched) agentSel.value = ''
      }
      if (modelSel && document.activeElement !== modelSel) {
        modelSel.innerHTML = d.modelOptions
        modelSel.classList.toggle('is-unmatched', d.modelUnmatched)
        if (d.modelUnmatched) modelSel.value = ''
      }
      if (effortSel && document.activeElement !== effortSel) {
        effortSel.innerHTML = d.effortOptions
        effortSel.disabled = d.effortDisabled
      }
      if (hint) {
        hint.textContent = d.modelHintText
        hint.title = d.modelHintText
        hint.classList.toggle('unmatched', d.modelUnmatched)
      }
    })
  })
}

function renderDrawers() {
  $('#export-drawer').classList.toggle('hidden', state.activeDrawer !== 'export')
  $('#import-drawer').classList.toggle('hidden', state.activeDrawer !== 'import')
  $('#analysis-drawer').classList.toggle('hidden', state.activeDrawer !== 'analysis')

  if (state.activeDrawer === 'export') {
    const pre = $('#export-json-preview')
    const saveBtn = $('#btn-export-save')
    const copyBtn = $('#btn-export-copy')
    if (state.exportLoading) {
      pre.textContent = '正在导出并剥离模型路由组前缀…'
      saveBtn.disabled = true
      copyBtn.disabled = true
    } else {
      pre.textContent = state.cachedExportJson || '（暂无可导出的路由数据）'
      saveBtn.disabled = !state.cachedExportJson
      copyBtn.disabled = !state.cachedExportJson
    }
  }

  if (state.activeDrawer === 'analysis') {
    const statusBox = $('#analysis-status-text')
    const digestEl = $('#analysis-digest-path')
    const targetEl = $('#analysis-target-path')
    const promptPre = $('#analysis-prompt-preview')
    const copyBtn = $('#btn-copy-analysis-prompt')

    if (state.analysisLoading) {
      statusBox.className = 'analysis-status-box warn'
      statusBox.textContent = '正在汇总本机历史会话并生成深度分析提示词…'
      promptPre.textContent = '生成中…'
      copyBtn.disabled = true
    } else if (state.analysisResult) {
      const r = state.analysisResult
      statusBox.className = r.copied ? 'analysis-status-box' : 'analysis-status-box warn'
      statusBox.textContent = r.copied
        ? `✓ 提示词已生成并复制到剪贴板（基于 ${r.sessionCount} 场会话），直接粘贴给任意 Agent 运行即可`
        : `⚠ 提示词已生成（基于 ${r.sessionCount} 场会话），请点击下方按钮手动复制`
      digestEl.textContent = r.digestPath || '~/.orca/omcz-session-digest.json'
      digestEl.title = digestEl.textContent
      targetEl.textContent = r.routesTargetPath || '~/.orca/omcz-agent-routes.json'
      targetEl.title = targetEl.textContent
      promptPre.textContent = r.prompt || ''
      copyBtn.disabled = !r.prompt
    }
    renderIngestModePref()
  }
}

function renderPromptBoxes() {
  const cfg = state.draftConfig || state.config
  if (!cfg) return
  const prompts = normalizePrompts(cfg.prompts, cfg.stageFenceConfig, cfg.extraOrchestrationNotes, DEFAULT_EXTRA_NOTES)

  const relayEnabledEl = $('#cfg-relay-enabled')
  const relayPromptEl = $('#cfg-relay-prompt')
  const workerEnabledEl = $('#cfg-worker-fence-enabled')
  const workerPromptEl = $('#cfg-worker-fence-prompt')

  if (relayEnabledEl) relayEnabledEl.checked = prompts.relayPrompt.enabled
  if (relayPromptEl) {
    if (document.activeElement !== relayPromptEl) {
      relayPromptEl.value = prompts.relayPrompt.text
    }
    relayPromptEl.classList.toggle('is-disabled', !prompts.relayPrompt.enabled)
  }

  if (workerEnabledEl) workerEnabledEl.checked = prompts.workerFencePrompt.enabled
  if (workerPromptEl) {
    if (document.activeElement !== workerPromptEl) {
      workerPromptEl.value = prompts.workerFencePrompt.text
    }
    workerPromptEl.classList.toggle('is-disabled', !prompts.workerFencePrompt.enabled)
  }
}

const INJECTION_SCOPE_HINTS = {
  bot_only: '仅向 Bot 及 Bot 派出的 Worker 自动注入（PTY Hook + MCP instructions）；手开 Harness 零打扰且 MCP 工具仍可按需调用。切换后新会话/重连 MCP 生效。',
  all: 'Bot、Worker 及工作区手开 Harness 客户端均注入（PTY launch/orchestration + MCP instructions）。切换后新会话/重连 MCP 生效。',
  disabled: '运行时注入总开关已关闭，当前 PTY 会话均跳过 Hook 注入。'
}

function renderInjectionScopeControls() {
  const cfg = state.draftConfig || state.config
  if (!cfg) return
  const scope = normalizeInjectionScope(cfg.injectionScope)
  const masterEnabled = Boolean(cfg.enablePromptInjection)
  const rowEl = $('#injection-scope-row')
  const badgeEl = $('#injection-scope-badge')
  const hintEl = $('#injection-scope-hint')

  if (rowEl) rowEl.classList.toggle('is-disabled', !masterEnabled)

  document.querySelectorAll('[data-injection-scope]').forEach(btn => {
    const active = btn.dataset.injectionScope === scope
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-pressed', String(active))
    btn.disabled = !masterEnabled
  })

  if (badgeEl) {
    if (!masterEnabled) {
      badgeEl.className = 'pill pill-muted'
      badgeEl.textContent = '总开关已关闭'
    } else if (scope === 'all') {
      badgeEl.className = 'pill pill-info'
      badgeEl.textContent = 'Bot + Harness 全部'
    } else {
      badgeEl.className = 'pill pill-ok'
      badgeEl.textContent = '仅 Bot（默认）'
    }
  }

  if (hintEl) {
    hintEl.textContent = masterEnabled ? INJECTION_SCOPE_HINTS[scope] : INJECTION_SCOPE_HINTS.disabled
  }
}

function renderRoutingTab() {
  renderKernelStatus()
  renderDrawers()
  renderIngestModePref()
  renderPromptBoxes()
  const cfg = state.draftConfig
  if (!cfg) return

  $('#cfg-enable-injection').checked = Boolean(cfg.enablePromptInjection)
  renderInjectionScopeControls()
  $('#routing-dirty-dot').classList.toggle('hidden', !state.routingDirty)
  updateUnmatchedIndicators()

  const list = $('#routing-list')
  if (!cfg.routingRules.length) {
    list.innerHTML = `<div class="empty-state">暂无路由规则，点击上方「+ 新增路由」或「📥 导入路由」添加</div>`
    return
  }

  list.innerHTML = cfg.routingRules.map((rule, idx) => {
    const ruleUnmatched = isRuleUnmatched(rule)
    const fallbacksHtml = (rule.fallbacks || [])
      .map((fb, fIdx) => renderTargetRowHtml(fb, idx, 'fallback', fIdx))
      .join('')

    return `
      <div class="rule-card ${rule.enabled ? '' : 'disabled'} ${ruleUnmatched ? 'has-unmatched' : ''}" data-rule-idx="${idx}">
        <div class="rule-top">
          <label class="toggle sm" title="启用/停用该路由规则">
            <input type="checkbox" data-rule-field="enabled" ${rule.enabled ? 'checked' : ''} />
            <span class="toggle-track"></span>
          </label>
          <input type="text" class="input rule-icon-input" data-rule-field="icon" value="${esc(rule.icon || '')}" maxlength="8" aria-label="图标" />
          <input type="text" class="input rule-name-input" data-rule-field="taskName" value="${esc(rule.taskName)}" maxlength="48" placeholder="任务名字" />
          ${ruleUnmatched ? `<span class="pill pill-danger" title="该规则存在未匹配的客户端或模型，请手动选择">⚠ 含未匹配模型</span>` : ''}
          <button type="button" class="rule-del-btn" data-del-rule="${idx}" title="删除该规则">✕</button>
        </div>

        <input type="text" class="input rule-desc-input" data-rule-field="taskDesc" value="${esc(rule.taskDesc)}" maxlength="120" placeholder="任务描述（适用场景说明）" />

        ${renderTargetRowHtml(rule.primary, idx, 'primary')}
        ${fallbacksHtml}
      </div>
    `
  }).join('')
}

const GUARD_AGENTS = ['antigravity', 'codex', 'claude']
const GUARD_LABELS = { antigravity: 'Antigravity', codex: 'Codex', claude: 'Claude' }
const GUARD_DEFAULTS = {
  antigravity: { enabled: true, maxContextTokens: 160000, maxTurnsInterval: 35, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 },
  codex: { enabled: true, maxContextTokens: 200000, maxTurnsInterval: 50, syncNativeConfig: true, cooldownMs: 180000, cooldownTurns: 8 },
  claude: { enabled: true, maxContextTokens: 240000, maxTurnsInterval: 50, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 }
}
const guardSaveTimers = {}
let guardMutationSequence = 0

function mergeGuardRules(map, revision) {
  if (!map || (revision !== undefined && revision < state.guardConfigRevision)) return
  if (revision !== undefined) state.guardConfigRevision = revision
  for (const agent of GUARD_AGENTS) {
    state.guardDraftByAgent[agent] ||= { ...GUARD_DEFAULTS[agent] }
    state.guardDirtyFieldsByAgent[agent] ||= {}
    state.guardPendingByAgent[agent] ||= {}
    state.guardLocalSeqByAgent[agent] ||= {}
    for (const [field, value] of Object.entries(map[agent] || {})) {
      if (!state.guardDirtyFieldsByAgent[agent][field]) state.guardDraftByAgent[agent][field] = value
    }
  }
}
function renderGuardEditor() {
  mergeGuardRules(state.guard?.compactRulesByAgent, state.guard?.guardConfigRevision)
  const agent = state.guardEditorAgent
  const draft = state.guardDraftByAgent[agent] || GUARD_DEFAULTS[agent]
  for (const button of document.querySelectorAll('#guard-agent-tabs [data-guard-agent]')) {
    const key = button.dataset.guardAgent, rule = state.guardDraftByAgent[key] || GUARD_DEFAULTS[key]
    const selected = key === agent
    button.setAttribute('aria-selected', String(selected))
    button.tabIndex = selected ? 0 : -1
    button.classList.toggle('is-disabled', !rule.enabled)
    button.querySelector('small').textContent = rule.enabled ? `${rule.maxContextTokens / 1000}k · ${rule.maxTurnsInterval}轮` : '已关'
  }
  $('#guard-rule-title').textContent = GUARD_LABELS[agent]
  $('#guard-rule-location').textContent = !draft.enabled ? '已关闭' : agent === 'codex' ? '原生阈值' : draft.action === 'remind' ? '仅提醒' : '自动守卫'
  $('#guard-balanced-summary').textContent = `${GUARD_DEFAULTS[agent].maxContextTokens / 1000}k / ${GUARD_DEFAULTS[agent].maxTurnsInterval}轮`
  $('#guard-rule-action-row').classList.toggle('hidden', agent === 'codex')
  $('#guard-codex-controls').classList.toggle('hidden', agent !== 'codex')
  for (const element of document.querySelectorAll('#guard-rule-editor [data-rule-field]')) {
    const field = element.dataset.ruleField
    if (!(field in draft) || document.activeElement === element || element.dataset.invalid === 'true') continue
    const value = draft[field]
    if (element.type === 'checkbox') element.checked = value
    else element.value = String(element.dataset.unit === 'k' ? value / 1000 : element.dataset.unit === 'seconds' ? value / 1000 : value)
  }
  const error = state.guardErrorsByAgent[agent]
  const dirty = Object.keys(state.guardDirtyFieldsByAgent[agent] || {}).length
  $('#guard-rule-save-status').textContent = error ? `保存失败：${error}` : state.guardSavingByAgent[agent] ? '正在保存…' : dirty ? '待保存…' : '✓ 已保存 · 即改即存'
  $('#guard-rule-retry').classList.toggle('hidden', !error)
}
function queueGuardPatch(agent, patch, immediate = false) {
  mergeGuardRules({ [agent]: {} })
  for (const [field, value] of Object.entries(patch)) {
    state.guardDraftByAgent[agent][field] = value
    state.guardPendingByAgent[agent][field] = value
    state.guardDirtyFieldsByAgent[agent][field] = true
    state.guardLocalSeqByAgent[agent][field] = ++guardMutationSequence
  }
  delete state.guardErrorsByAgent[agent]
  clearTimeout(guardSaveTimers[agent])
  renderGuardEditor()
  if (immediate) void flushGuardRule(agent)
  else guardSaveTimers[agent] = setTimeout(() => { void flushGuardRule(agent) }, 250)
}
async function flushGuardRule(agent) {
  clearTimeout(guardSaveTimers[agent])
  if (state.guardSavingByAgent[agent]) return
  const pending = state.guardPendingByAgent[agent] || {}
  if (!Object.keys(pending).length) return
  const patch = { ...pending }, versions = { ...state.guardLocalSeqByAgent[agent] }
  state.guardPendingByAgent[agent] = {}
  state.guardSavingByAgent[agent] = true
  renderGuardEditor()
  let succeeded = false
  try {
    // Only send the changed fields; retries rebase these fields on the latest revision.
    const mutationId = `${agent}-${++guardMutationSequence}`
    let result
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        result = await orca.plugin.request('guard.rules.patch', { agent, patch, expectedRevision: state.guardConfigRevision, mutationId })
        break
      } catch (error) {
        if (error.code !== 'revision_conflict' || attempt === 2) throw error
        const latest = await orca.plugin.request('guard.getState')
        mergeGuardRules(latest.compactRulesByAgent, latest.guardConfigRevision)
      }
    }
    for (const field of Object.keys(patch)) {
      if (state.guardLocalSeqByAgent[agent][field] === versions[field]) delete state.guardDirtyFieldsByAgent[agent][field]
    }
    mergeGuardRules(result.compactRulesByAgent, result.guardConfigRevision)
    if (state.guard) {
      state.guard.compactRulesByAgent = result.compactRulesByAgent
      state.guard.guardConfigRevision = result.guardConfigRevision
      state.guard.codexEngineSync = result.codexEngineSync
    }
    delete state.guardErrorsByAgent[agent]
    succeeded = true
  } catch (error) {
    state.guardPendingByAgent[agent] = { ...patch, ...state.guardPendingByAgent[agent] }
    state.guardErrorsByAgent[agent] = error.message || String(error)
  } finally {
    state.guardSavingByAgent[agent] = false
    renderGuardTab()
    if (succeeded) {
      if (Object.keys(state.guardPendingByAgent[agent] || {}).length) void flushGuardRule(agent)
      else void fetchGuard()
    }
  }
}
function bindGuardEditor() {
  const tabs = $('#guard-agent-tabs'), editor = $('#guard-rule-editor')
  function selectAgent(agent, focus = false) {
    if (!GUARD_AGENTS.includes(agent)) return
    void flushGuardRule(state.guardEditorAgent)
    state.guardEditorAgent = agent
    for (const element of editor.querySelectorAll('[data-invalid]')) delete element.dataset.invalid
    renderGuardEditor()
    if (focus) tabs.querySelector(`[data-guard-agent="${agent}"]`).focus()
  }
  tabs.addEventListener('click', event => { const button = event.target.closest('[data-guard-agent]'); if (button) selectAgent(button.dataset.guardAgent) })
  tabs.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const at = GUARD_AGENTS.indexOf(state.guardEditorAgent)
    selectAgent(GUARD_AGENTS[(at + (event.key === 'ArrowRight' ? 1 : 2)) % 3], true)
  })
  function readInput(event, immediate = false) {
    const element = event.target.closest('[data-rule-field]')
    if (!element) return
    const field = element.dataset.ruleField, agent = state.guardEditorAgent
    let value = element.type === 'checkbox' ? element.checked : element.value
    if (!['enabled', 'action', 'syncNativeConfig'].includes(field)) {
      const ranges = { maxContextTokens: [20000, 1000000], maxTurnsInterval: [5, 500], cooldownMs: [0, 3600000], cooldownTurns: [0, 500] }
      const scale = ['k', 'seconds'].includes(element.dataset.unit) ? 1000 : 1
      const numeric = Number(value) * scale
      const range = ranges[field]
      const valid = value !== '' && Number.isFinite(numeric) && Math.abs(numeric - Math.round(numeric)) < 0.00001 && numeric >= range[0] && numeric <= range[1]
      element.dataset.invalid = String(!valid)
      if (!valid) return
      value = Math.round(numeric)
    }
    queueGuardPatch(agent, { [field]: value }, immediate || element.type === 'checkbox' || element.tagName === 'SELECT')
  }
  editor.addEventListener('input', event => { readInput(event) })
  editor.addEventListener('change', event => { readInput(event, true) })
  editor.addEventListener('focusout', event => { readInput(event, true) })
  editor.addEventListener('keydown', event => {
    if (event.target.id !== 'guard-rule-context-range' || !event.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const agent = state.guardEditorAgent, current = state.guardDraftByAgent[agent].maxContextTokens
    queueGuardPatch(agent, { maxContextTokens: Math.max(20000, Math.min(1000000, current + (event.key === 'ArrowRight' ? 10000 : -10000))) }, true)
  })
  editor.addEventListener('click', event => {
    const agent = state.guardEditorAgent, draft = state.guardDraftByAgent[agent] || GUARD_DEFAULTS[agent]
    const step = event.target.closest('[data-rule-step]'), preset = event.target.closest('[data-guard-preset]')
    if (step) {
      const field = step.dataset.ruleStep, range = field === 'maxContextTokens' ? [20000, 1000000] : [5, 500]
      queueGuardPatch(agent, { [field]: Math.max(range[0], Math.min(range[1], draft[field] + Number(step.dataset.delta))) }, true)
    }
    if (preset) {
      const values = preset.dataset.guardPreset === 'aggressive' ? [120000, 25] : preset.dataset.guardPreset === 'relaxed' ? [320000, 70] : [GUARD_DEFAULTS[agent].maxContextTokens, GUARD_DEFAULTS[agent].maxTurnsInterval]
      queueGuardPatch(agent, { maxContextTokens: values[0], maxTurnsInterval: values[1] }, true)
    }
  })
  $('#guard-rule-retry').addEventListener('click', () => { void flushGuardRule(state.guardEditorAgent) })
  $('#guard-rule-reset').addEventListener('click', async () => {
    const agent = state.guardEditorAgent
    if (state.guardSavingByAgent[agent]) return
    clearTimeout(guardSaveTimers[agent])
    const versions = { ...state.guardLocalSeqByAgent[agent] }
    state.guardSavingByAgent[agent] = true
    try {
      const result = await orca.plugin.request('guard.rules.reset', { agent, mutationId: `reset-${++guardMutationSequence}` })
      for (const field of Object.keys(state.guardDirtyFieldsByAgent[agent] || {})) {
        if (state.guardLocalSeqByAgent[agent][field] === versions[field]) {
          delete state.guardDirtyFieldsByAgent[agent][field]
          delete state.guardPendingByAgent[agent][field]
        }
      }
      mergeGuardRules(result.compactRulesByAgent, result.guardConfigRevision)
      if (state.guard) Object.assign(state.guard, { compactRulesByAgent: result.compactRulesByAgent, guardConfigRevision: result.guardConfigRevision, codexEngineSync: result.codexEngineSync })
      delete state.guardErrorsByAgent[agent]
    } catch (error) { state.guardErrorsByAgent[agent] = error.message }
    finally { state.guardSavingByAgent[agent] = false; renderGuardTab(); void flushGuardRule(agent); void fetchGuard() }
  })
}

function getGuardStatusMeta(row) {
  if (row?.effectiveGuardEnabled === false) return { status: 'waterline_ok', label: '⏸ 已暂停 · 仅监测', pillClass: 'pill-muted', detail: row.compactStatusDetail || '' }
  if (row?.effectiveRule?.action === 'remind') return { status: row.needsCompact ? 'manual_required' : 'waterline_ok', label: '🔔 仅提醒', pillClass: row.needsCompact ? 'pill-warning' : 'pill-muted', detail: '按该客户端规则监测，手动执行 /compact' }
  const status = row?.compactStatus || (row?.needsCompact ? 'pending_turn_end' : 'waterline_ok')
  if (status === 'dispatched') {
    return {
      status,
      label: '✅ 已自动下发 /compact',
      pillClass: 'pill-ok',
      detail: row?.compactStatusDetail || ''
    }
  }
  if (row?.compactCapability === 'engine_native_auto') {
    return {
      status: 'waterline_ok',
      label: '⚡ Codex 引擎原生自动压缩已托管',
      pillClass: 'pill-ok',
      detail: row?.compactStatusDetail || 'config.toml 已同步阈值，超限由 Codex 引擎自动压缩'
    }
  }
  if (status === 'manual_required') {
    return {
      status,
      label: '🔔 超限需手动 · 复制 /compact 并跳转',
      pillClass: 'pill-warning',
      detail: row?.compactStatusDetail || '请在原生 Chat 输入框粘贴 /compact 并回车执行压缩'
    }
  }
  if (status === 'pending_turn_end') {
    return {
      status,
      label: '⏳ 运行中超限 · 待本轮结束自动下发',
      pillClass: 'pill-warning',
      detail: row?.compactStatusDetail || '等待本轮结束后在安全点下发 /compact'
    }
  }
  return {
    status: 'waterline_ok',
    label: '🟢 水位正常',
    pillClass: 'pill-ok',
    detail: row?.compactStatusDetail || ''
  }
}

function renderCapabilityBadgeHtml(row) {
  const cap = row?.compactCapability
  if (cap === 'engine_native_auto') {
    return `<span class="pill pill-compact pill-cap-engine" title="Codex 引擎按 config.toml 原生自动压缩">⚡ 引擎原生自动压缩</span>`
  }
  if (cap === 'manual_slash_only') {
    return `<span class="pill pill-compact pill-cap-manual" title="当前未启用自动压缩通道（Codex 可开启 config.toml 同步），需在原生 Chat 输入框粘贴 /compact">需原生框粘贴 /compact</span>`
  }
  if (cap === 'auto_supported' && row?.agent === 'antigravity') {
    return `<span class="pill pill-compact pill-cap-auto" title="Antigravity 原生 /compact 通道，实测直接触发系统 CHECKPOINT">⚡ 原生 /compact 通道</span>`
  }
  return `<span class="pill pill-compact pill-cap-auto" title="支持由 omtc 在空闲安全点自动下发 /compact（CLI 终端 / Claude Chat 排队通道）">支持后台自动 /compact</span>`
}

function renderGuardTab() {
  const g = state.guard
  const enabled = (state.config?.autoCompactEnabled ?? g?.config?.autoCompactEnabled) !== false
  const toggle = $('#btn-guard-toggle')
  if (toggle) {
    const activeCount = GUARD_AGENTS.filter(agent => (state.guardDraftByAgent[agent] || GUARD_DEFAULTS[agent]).enabled).length
    toggle.textContent = `自动压缩：${enabled && activeCount ? '开启' : '已暂停'} (${activeCount}/3)`
    toggle.setAttribute('aria-checked', String(enabled))
  }
  const cfg = state.config || g?.config
  const showWaiting = Boolean(g?.config?.guardShowWaiting)
  const toggleShowWaiting = Boolean(cfg?.guardShowWaiting ?? g?.config?.guardShowWaiting)
  const hiddenIdleCount = g?.hiddenIdleCount ?? 0
  const waitingCount = g?.waitingCount ?? 0

  const showWaitingEl = $('#cfg-guard-show-waiting')
  if (showWaitingEl && document.activeElement !== showWaitingEl) showWaitingEl.checked = toggleShowWaiting
  const commandEl = $('#cfg-compact-cmd')
  if (commandEl && document.activeElement !== commandEl && !commandEl.dataset.dirty) commandEl.value = state.config?.compactCommand || '/compact'
  renderGuardEditor()
  const cs = g?.codexEngineSync
  const syncBadge = $('#codex-sync-badge')
  const syncLabel = $('#codex-sync-label')
  const syncMeta = $('#codex-sync-meta')
  if (cs && syncBadge && syncLabel && syncMeta) {
    if (cs.error) {
      syncBadge.className = 'pill pill-danger'
      syncBadge.textContent = '同步异常'
      syncLabel.textContent = 'Codex 原生配置未完成'
      syncMeta.textContent = `${cs.error} ? ${cs.configPath || ''}`
    } else if (!cs.enabled) {
      syncBadge.className = 'pill pill-muted'
      syncBadge.textContent = '已关闭'
      syncLabel.textContent = '未启用 Codex config.toml 自动同步'
      syncMeta.textContent = cs.configPath || '~/.codex/config.toml'
    } else if (cs.error) {
      syncBadge.className = 'pill pill-danger'
      syncBadge.textContent = '写入失败'
      syncLabel.textContent = '⚠ Codex config.toml 同步失败'
      syncMeta.textContent = `${cs.error} · ${cs.configPath || ''}`
    } else if (!enabled) {
      syncBadge.className = 'pill pill-muted'
      syncBadge.textContent = '守卫已关闭'
      syncLabel.textContent = '已撤销 omtc 阈值同步；Codex 自身上下文保护仍由引擎控制'
      syncMeta.textContent = cs.configPath || '~/.codex/config.toml'
    } else if (cs.synced) {
      const limit = Number(cs.configuredLimit ?? state.guardDraftByAgent.codex?.maxContextTokens ?? 200000)
      syncBadge.className = 'pill pill-ok'
      syncBadge.textContent = '已同步'
      syncLabel.textContent = `⚡ Codex config.toml 已同步 ${limit.toLocaleString()}`
      syncMeta.textContent = `model_auto_compact_token_limit = ${cs.configuredLimit} · ${cs.configPath}`
    } else {
      syncBadge.className = 'pill pill-muted'
      syncBadge.textContent = '待同步'
      syncLabel.textContent = '等待同步 Codex config.toml'
      syncMeta.textContent = cs.configPath || ''
    }
    syncMeta.title = syncMeta.textContent
  }

  const waitingHintEl = $('#guard-waiting-hint')
  if (waitingHintEl) {
    waitingHintEl.textContent = waitingCount > 0
      ? `当前有 ${waitingCount} 个等待输入会话（已隐藏 ${hiddenIdleCount} 个闲置/历史会话）`
      : `默认仅展示运行中会话，已自动隐藏 ${hiddenIdleCount} 个闲置/历史会话`
  }

  const online = (g?.onlineSessions || []).filter(row =>
    row.isActivelyRunning || (showWaiting && (row.liveState === 'waiting' || row.liveState === 'blocked'))
  )
  const shownWaitingCount = showWaiting
    ? online.filter(row => !row.isActivelyRunning && (row.liveState === 'waiting' || row.liveState === 'blocked')).length
    : 0
  $('#online-count-badge').textContent = shownWaitingCount > 0
    ? `运行中 ${online.length}（含 ${shownWaitingCount} 等待）· 已隐藏 ${hiddenIdleCount} 个闲置/历史会话`
    : `运行中 ${online.length} · 已隐藏 ${hiddenIdleCount} 个闲置/历史会话`

  const waterList = $('#online-waterline-list')
  if (!online.length) {
    const waitingExtra = !showWaiting && waitingCount > 0
      ? `（另有 ${waitingCount} 个等待输入会话未展开）`
      : ''
    waterList.innerHTML = `
      <div class="empty-state guard-empty-state">
        <div class="guard-empty-title">当前无运行中会话</div>
        <div class="muted-text">已隐藏 ${hiddenIdleCount} 个闲置/历史会话${waitingExtra}；历史会话账单可在「📊 内容占用剖析」查看</div>
      </div>
    `
  } else {
    waterList.innerHTML = online.map(row => {
      const pct = Math.min(100, Math.round((row.waterlineRatio || 0) * 100))
      const tone = row.waterlineTone === 'danger' ? 'over' : row.waterlineTone === 'warning' ? 'warn' : 'ok'
      const maxCtx = row.effectiveRule?.maxContextTokens ?? 0
      const maxTurns = row.effectiveRule?.maxTurnsInterval ?? 0
      const stateLabel = row.liveState === 'working' ? '运行中' : row.liveState === 'waiting' || row.liveState === 'blocked' ? '等待中' : '运行中'
      const stateTone = row.liveState === 'working' ? 'info' : 'ok'
      const openLabel = getOpenSessionLabel(row)
      const statusMeta = getGuardStatusMeta(row)
      const isManualRequired = statusMeta.status === 'manual_required'
      const compactBtn = renderCompactBtnHtml(row, { emphasizeManual: isManualRequired })
      const toolStepsSuffix = Number(row.toolSteps) > 0 ? ` · ${row.toolSteps} 工具步` : ''
      const cardCls = isManualRequired ? 'manual-required' : tone === 'over' ? 'over' : ''
      const detailHtml = statusMeta.detail
        ? `<div class="waterline-status-detail ${isManualRequired || statusMeta.status === 'pending_turn_end' ? 'is-warn' : ''}">${esc(statusMeta.detail)}</div>`
        : ''
      return `
        <div class="waterline-card ${cardCls}">
          <div class="waterline-head">
            <div class="session-title-wrap">
              <span class="live-dot ${row.liveState || 'working'}"></span>
              ${renderSessionLinkHtml(row.key, row.title, { title: openLabel })}
            </div>
            <div class="log-badges">
              ${renderSessionMorphBadges(row, { compact: true })}
              <span class="pill pill-${stateTone}">${stateLabel}</span>
            </div>
          </div>
          <div class="waterline-status-bar">
            <span class="pill ${statusMeta.pillClass}" title="${esc(statusMeta.detail || statusMeta.label)}">${esc(statusMeta.label)}</span>
            ${renderCapabilityBadgeHtml(row)}
          </div>
          ${detailHtml}
          <div class="waterline-meter">
            <div class="waterline-fill ${tone}" style="width:${Math.max(4, pct)}%"></div>
          </div>
          <div class="waterline-metrics">
            <div class="waterline-metric-line">
              <span class="waterline-metric-k">当前单次窗口</span>
              <span class="waterline-metric-v mono ${tone === 'over' ? 'hot' : tone === 'warn' ? 'warm' : ''}">${fmtTokens(row.currentContext)} / ${fmtTokens(maxCtx)} · ${row.turns} / ${maxTurns} 轮${toolStepsSuffix}</span>
            </div>
            <div class="waterline-metric-line">
              <span class="waterline-metric-k">累计工作量</span>
              <span class="waterline-metric-v mono">${fmtTokens(row.totalInputTokens)}<span class="waterline-metric-note">仅计账单/审计，不参与单轮水位超限</span></span>
            </div>
          </div>
          <div class="waterline-foot">
            <span class="mono muted-text">${esc(row.workspace)} · ${esc(row.agent)}</span>
            <div class="waterline-actions">
              <button type="button" class="btn btn-secondary btn-xs" data-open-session="${esc(row.key)}">${openLabel}</button>
              ${compactBtn}
            </div>
          </div>
        </div>
      `
    }).join('')
  }

  const logs = g?.compactLogs || []
  $('#log-count-badge').textContent = `${logs.length} 条`
  const dailyStat = g?.compactDailyStat
  const autoOk = typeof dailyStat?.autoOk === 'number'
    ? dailyStat.autoOk
    : logs.filter(item => item.ok && item.trigger === 'auto').length
  const dedupManualLogCount = new Set(
    logs.filter(item => !item.ok && item.action === 'copy_and_paste').map(item => item.sessionKey)
  ).size
  const dailyManualRemind = typeof dailyStat?.manualRemind === 'number' ? dailyStat.manualRemind : 0
  const manualCount = dedupManualLogCount > 0 ? dedupManualLogCount : dailyManualRemind

  const kpiHtml = `
    <div class="guard-kpi-strip" role="region" aria-label="守卫生效自检摘要">
      <span class="guard-kpi-pill ok" title="统计日期：${esc(dailyStat?.day || '今日')}（CLI 终端与 Antigravity / Claude Chat 渠道已接收的自动 /compact 下发次数；Codex 同步后由引擎原生处理）">✅ 今日自动下发: <strong>${autoOk}</strong> 次（CLI / Antigravity / Claude 渠道）</span>
      <span class="guard-kpi-pill warn" title="今日累计去重提醒 ${dailyManualRemind} 次 · 当前列表去重 ${dedupManualLogCount} 个会话">🔔 待手动压缩提醒: <strong>${manualCount}</strong> 个会话（冷却去重，零刷屏）</span>
    </div>
  `

  const logList = $('#compact-log-list')
  if (!logs.length) {
    logList.innerHTML = `${kpiHtml}<div class="empty-state">暂无 /compact 触发记录（超限空闲安全点将自动记录）</div>`
  } else {
    const rowsHtml = logs.map(item => {
      const isRemind = !item.ok && item.action === 'copy_and_paste'
      const statusCls = item.ok ? 'pill-ok' : isRemind ? 'pill-remind' : 'pill-danger'
      const statusLabel = item.ok
        ? '✅ 已自动下发'
        : isRemind
          ? '🔔 待手动 /compact（已去重）'
          : '✗ 下发失败'
      const copyCmd = item.copyText || '/compact'
      const quickCopyHtml = isRemind
        ? `<div class="log-quick-actions"><button type="button" class="btn btn-warn-soft btn-xs" data-copy-compact="${esc(copyCmd)}" title="复制 ${esc(copyCmd)}，随后点击左侧会话跳转粘贴执行">📋 复制 /compact</button></div>`
        : ''
      return `
        <div class="log-row ${isRemind ? 'is-remind' : ''}">
          <div class="log-head">
            <div class="log-badges">
              <span class="pill ${item.trigger === 'auto' ? 'pill-accent' : 'pill-info'}">${item.trigger === 'auto' ? '自动' : '手动'}</span>
              <span class="pill pill-muted">${item.channel === 'chat' ? '💬 Chat' : '⌨️ CLI'}</span>
              <span class="pill ${statusCls}">${statusLabel}</span>
            </div>
            <span class="muted-text mono">${fmtClock(item.timestamp)}</span>
          </div>
          <div class="log-session-row">
            <div class="session-title-wrap">
              ${renderSessionLinkHtml(item.sessionKey, item.sessionTitle, { sm: true })}
            </div>
            ${quickCopyHtml}
          </div>
          <div class="log-detail mono">${esc(item.workspace)} · ${item.turns}轮 · ${fmtTokens(item.contextTokens)} · ${esc(item.detail)}</div>
        </div>
      `
    }).join('')
    logList.innerHTML = `${kpiHtml}${rowsHtml}`
  }
}

async function fetchLedger() {
  try {
    state.ledger = await orca.plugin.request('dispatch.get', { ...state.query })
    const unfiltered = !state.query.search && !state.query.depthTier && !state.query.taskCategory &&
      !state.query.dominantOccupancy && state.query.page === 0
    if (unfiltered) {
      state.overviewPool = state.ledger.sessions || []
    }
    renderTopHeader()
    renderOverview()
    renderSessions()
    if (state.activeTab === 'guard') renderGuardTab()
  } catch (err) {
    showToast(`加载会话失败: ${err?.message || err}`, 'err')
  }
}

let guardFetchSequence = 0
async function fetchGuard() {
  try {
    const sequence = ++guardFetchSequence
    const snapshot = await orca.plugin.request('guard.getState')
    if (sequence !== guardFetchSequence || snapshot.guardConfigRevision < state.guardConfigRevision) return
    state.guard = snapshot
    mergeGuardRules(snapshot.compactRulesByAgent, snapshot.guardConfigRevision)
    renderTopHeader()
    renderGuardTab()
  } catch (err) {
    showToast(`加载守卫状态失败: ${err?.message || err}`, 'err')
  }
}

async function fetchConfigAndModels() {
  try {
    const [cfg, cat] = await Promise.all([
      orca.plugin.request('dispatch.config.get'),
      orca.plugin.request('kernel.getModels')
    ])
    const normalizedCfg = {
      ...cfg,
      injectionScope: normalizeInjectionScope(cfg.injectionScope),
      prompts: normalizePrompts(cfg.prompts, cfg.stageFenceConfig, cfg.extraOrchestrationNotes, DEFAULT_EXTRA_NOTES)
    }
    mergeGuardRules(normalizedCfg.compactRulesByAgent, normalizedCfg.guardConfigRevision)
    state.config = normalizedCfg
    if (!state.routingDirty && !state.promptsDirty) {
      state.draftConfig = structuredClone(normalizedCfg)
    } else if (state.draftConfig) {
      state.draftConfig.injectionScope = normalizedCfg.injectionScope
      if (!state.promptsDirty && !isPromptBoxFocused()) {
        state.draftConfig.prompts = clonePrompts(normalizedCfg.prompts)
      }
    }
    state.catalog = cat
    renderIngestModePref()
    renderRoutingTab()
    renderGuardTab()
  } catch (err) {
    showToast(`读取配置失败: ${err?.message || err}`, 'err')
  }
}

async function handleOpenSession(key) {
  if (!key) return
  try {
    const res = await orca.plugin.request('dispatch.openSession', { key })
    showToast(res?.hint || (res?.ok ? '已打开目标会话' : '未能打开目标会话'), res?.ok ? 'ok' : 'err')
  } catch (err) {
    showToast(`打开会话失败: ${err?.message || err}`, 'err')
  }
}

function renderFloatingControls() {
  const wrap = $('#float-window-controls')
  if (!window.__OMTC_FLOATING__) {
    wrap?.classList.add('hidden')
    return
  }
  if (!wrap) return
  wrap.classList.remove('hidden')
  document.body.classList.add('is-floating')

  const topmost = state.floating.topmost !== false
  const connected = Boolean(state.floating.connected)
  const busy = Boolean(state.floatingBusy)

  const topBtn = $('#btn-float-topmost')
  if (topBtn) {
    topBtn.setAttribute('aria-pressed', String(topmost))
    topBtn.title = topmost ? '取消置顶' : '置顶悬浮窗'
    topBtn.setAttribute('aria-label', topBtn.title)
    topBtn.disabled = busy
    topBtn.classList.toggle('is-busy', busy)
  }

  for (const id of ['btn-float-minimize', 'btn-float-close']) {
    const button = document.getElementById(id)
    if (button) button.disabled = busy
  }

  const dot = $('#float-sync-status')
  if (dot) {
    dot.textContent = connected ? '●' : '◌'
    dot.classList.toggle('is-connected', connected)
    dot.classList.toggle('is-disconnected', !connected)
    dot.title = connected ? '独立悬浮窗实时连接已建立' : '独立悬浮窗实时连接重连中…'
  }
}

function applyFloatingState(snapshot) {
  if (!window.__OMTC_FLOATING__ || !snapshot || typeof snapshot !== 'object') return
  state.floating = {
    ...state.floating,
    ...snapshot,
    connected: Boolean(snapshot.connected),
    topmost: snapshot.topmost !== false
  }
  renderFloatingControls()
}

async function refreshFloatingState() {
  if (!window.__OMTC_FLOATING__ || !window.orca?.plugin?.request) return
  renderFloatingControls()
  try {
    const snapshot = await orca.plugin.request('window.getState')
    applyFloatingState(snapshot)
  } catch {
    renderFloatingControls()
  }
}

async function handleToggleFloatingTopmost() {
  if (!window.__OMTC_FLOATING__ || state.floatingBusy) return
  const next = !state.floating.topmost
  state.floatingBusy = true
  renderFloatingControls()
  try {
    const snapshot = await orca.plugin.request('window.setTopmost', { value: next })
    applyFloatingState(snapshot)
    showToast(state.floating.topmost ? '📌 已开启置顶悬浮' : '📍 已取消置顶悬浮', 'ok')
  } catch (err) {
    showToast(`切换置顶失败: ${err?.message || err}`, 'err')
  } finally {
    state.floatingBusy = false
    renderFloatingControls()
  }
}

async function handleFloatingAction(method) {
  if (!window.__OMTC_FLOATING__ || state.floatingBusy) return
  state.floatingBusy = true
  renderFloatingControls()
  try {
    const snapshot = await orca.plugin.request(method)
    applyFloatingState(snapshot)
  } catch (err) {
    showToast(`窗口操作失败: ${err?.message || err}`, 'err')
  } finally {
    state.floatingBusy = false
    renderFloatingControls()
  }
}

function bindFloatingDrag() {
  const bar = $('.topbar')
  if (!bar || !window.__OMTC_FLOATING__) return
  let drag
  let pending
  let sending = false
  async function flush() {
    if (sending) return
    sending = true
    try {
      while (pending) {
        const position = pending
        pending = undefined
        applyFloatingState(await orca.plugin.request('window.move', position))
      }
    } catch (err) {
      pending = undefined
      showToast(`移动窗口失败: ${err?.message || err}`, 'err')
    } finally { sending = false }
  }
  bar.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button, input, select, a') || !state.floating.compactBounds) return
    drag = { id: event.pointerId, screenX: event.screenX, screenY: event.screenY, ...state.floating.compactBounds }
    bar.setPointerCapture(event.pointerId)
  })
  bar.addEventListener('pointermove', event => {
    if (!drag || drag.id !== event.pointerId) return
    const scale = window.devicePixelRatio || 1
    pending = { x: Math.round(drag.x + (event.screenX - drag.screenX) * scale), y: Math.round(drag.y + (event.screenY - drag.screenY) * scale) }
    void flush()
  })
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    bar.addEventListener(name, () => { drag = undefined })
  }
}

async function handleSendCompact(key) {
  if (!key || state.sendingCompactKey) return
  state.sendingCompactKey = key
  renderSessions()
  renderGuardTab()
  try {
    const res = await orca.plugin.request('session.sendCompact', { key })
    if (res?.action === 'copy_and_paste') {
      const copyText = res.copyText || '/compact'
      const copied = await copyTextToClipboard(copyText)
      const hint = res.hint || res.detail || `已复制 ${copyText} 并打开窗口，请在输入框粘贴回车执行原生压缩`
      showToast(
        copied.ok ? `📋 ${hint}` : `剪贴板复制失败，请在会话输入框手动输入 ${copyText} 并回车`,
        copied.ok ? 'info' : 'warn'
      )
    } else if (res?.ok) {
      const detail = res.hint || res.detail || res.entry?.detail || '已自动下发 /compact 指令（渠道已接收）'
      showToast(`✓ ${detail}`, 'ok')
    } else {
      const detail = res?.hint || res?.detail || res?.entry?.detail || '压缩提交失败'
      showToast(`✗ ${detail}`, 'err')
    }
    await fetchGuard()
  } catch (err) {
    showToast(`发送失败: ${err?.message || err}`, 'err')
  } finally {
    state.sendingCompactKey = null
    renderSessions()
    renderGuardTab()
  }
}

async function saveConfig(partial, successMsg, options = {}) {
  const preserveRoutingDraft = Boolean(options.preserveRoutingDraft && (state.routingDirty || state.promptsDirty))
  const base = preserveRoutingDraft ? (state.config || state.draftConfig) : (state.draftConfig || state.config)
  if (!base) return null
  const next = { ...structuredClone(base), ...partial }
  try {
    const saved = await orca.plugin.request('dispatch.config.save', { config: next })
    const normalizedSaved = {
      ...saved,
      injectionScope: normalizeInjectionScope(saved.injectionScope),
      prompts: normalizePrompts(saved.prompts, saved.stageFenceConfig, saved.extraOrchestrationNotes, DEFAULT_EXTRA_NOTES)
    }
    state.config = normalizedSaved
    if (preserveRoutingDraft && state.draftConfig) {
      for (const key of Object.keys(partial)) {
        state.draftConfig[key] = structuredClone(normalizedSaved[key])
      }
      if (JSON.stringify(state.draftConfig) === JSON.stringify(normalizedSaved)) {
        state.routingDirty = false
        state.promptsDirty = false
      }
    } else {
      state.draftConfig = structuredClone(normalizedSaved)
      state.routingDirty = false
      state.promptsDirty = false
    }
    renderIngestModePref()
    renderRoutingTab()
    renderGuardTab()
    if (successMsg) showToast(successMsg, 'ok')
    return normalizedSaved
  } catch (err) {
    showToast(`保存失败: ${err?.message || err}`, 'err')
    return null
  }
}

function applyRoutesImportResult(result, prefix = '已载入路由') {
  if (!result || !Array.isArray(result.rules)) return
  const base = state.config || state.draftConfig
  if (base) {
    const nextCfg = {
      ...structuredClone(base),
      routingRules: structuredClone(result.rules),
      ...(result.injectionScope !== undefined ? { injectionScope: normalizeInjectionScope(result.injectionScope) } : {}),
      ...(result.stageFenceConfig ? { stageFenceConfig: normalizeStageFence(result.stageFenceConfig) } : {}),
      ...(result.prompts ? { prompts: normalizePrompts(result.prompts) } : {})
    }
    state.config = nextCfg
    state.draftConfig = structuredClone(nextCfg)
  }
  state.routingDirty = false
  state.promptsDirty = false
  state.pendingAgentRoutes = null
  renderAgentRoutesBanner()
  renderRoutingTab()

  const sig = `${result.rules.length}:${result.matchedTargets}:${result.unmatchedTargets}`
  const now = Date.now()
  if (sig === state.lastRoutesNoticeSig && now - state.lastRoutesNoticeAt < 800) return
  state.lastRoutesNoticeSig = sig
  state.lastRoutesNoticeAt = now

  if (result.unmatchedTargets > 0) {
    showToast(`${prefix}（${result.rules.length} 条）：匹配 ${result.matchedTargets} 项，⚠ ${result.unmatchedTargets} 项未匹配已标红`, 'warn')
  } else {
    showToast(`✓ ${prefix}（${result.rules.length} 条，${result.matchedTargets} 项全部匹配）`, 'ok')
  }
}

async function openExportDrawer() {
  if (state.activeDrawer === 'export') {
    state.activeDrawer = null
    renderDrawers()
    return
  }
  state.activeDrawer = 'export'
  state.exportLoading = true
  state.cachedExportJson = ''
  renderDrawers()
  try {
    const payload = await orca.plugin.request('routes.export')
    state.cachedExportJson = JSON.stringify(payload, null, 2)
  } catch (err) {
    showToast(`导出准备失败: ${err?.message || err}`, 'err')
    state.activeDrawer = null
  } finally {
    state.exportLoading = false
    renderDrawers()
  }
}

function handleSyncSaveExportJson() {
  const data = state.cachedExportJson
  if (!data) {
    showToast('导出内容尚未就绪', 'warn')
    return
  }
  // Must call orca.files.saveAs synchronously inside user click gesture (no preceding await!)
  if (window.orca?.files && typeof window.orca.files.saveAs === 'function') {
    window.orca.files.saveAs({
      suggestedName: 'omcz-routes.json',
      mimeType: 'application/json',
      data
    }).then(res => {
      if (res?.status === 'saved') showToast('✓ 已保存 omcz-routes.json', 'ok')
      else if (res?.status === 'cancelled') showToast('已取消保存', 'info')
    }).catch(err => {
      showToast(`保存失败: ${err?.message || err}`, 'err')
    })
    return
  }
  try {
    const blob = new Blob([data], { type: 'application/json;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'omcz-routes.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    showToast('✓ 已触发浏览器下载 omcz-routes.json', 'ok')
  } catch (err) {
    showToast(`保存失败: ${err?.message || err}`, 'err')
  }
}

async function submitImportedJsonText(rawText) {
  const cleaned = String(rawText ?? '').replace(/^\uFEFF/, '').trim()
  if (!cleaned) {
    showToast('请先选择 JSON 文件或粘贴路由 JSON 内容', 'warn')
    return
  }
  let parsed
  try {
    parsed = JSON.parse(cleaned)
  } catch {
    showToast('JSON 格式解析失败，请检查语法是否完整', 'err')
    return
  }
  try {
    const res = await orca.plugin.request('routes.import', { json: parsed, persist: true })
    state.activeDrawer = null
    $('#import-json-input').value = ''
    renderDrawers()
    applyRoutesImportResult(res, '导入完成')
  } catch (err) {
    showToast(`导入失败: ${err?.message || err}`, 'err')
  }
}

async function handlePrepareAgentAnalysis() {
  state.activeDrawer = 'analysis'
  state.analysisLoading = true
  renderDrawers()
  try {
    const res = await orca.plugin.request('analysis.preparePrompt')
    const copyRes = await copyTextToClipboard(res.prompt)
    state.analysisResult = { ...res, copied: copyRes.ok }
    if (copyRes.ok) {
      showToast(`✓ 已生成并复制分析提示词（基于 ${res.sessionCount} 场会话）`, 'ok')
    } else {
      showToast('提示词已生成，剪贴板受限时请点击抽屉内复制按钮', 'warn')
    }
  } catch (err) {
    showToast(`生成分析提示词失败: ${err?.message || err}`, 'err')
    state.activeDrawer = null
  } finally {
    state.analysisLoading = false
    renderDrawers()
  }
}

async function handleLoadAgentRoutesFile(switchToRouting = false) {
  try {
    const res = await orca.plugin.request('analysis.loadRoutesFile', { apply: true })
    if (!res?.found) {
      showToast('尚未检测到 ~/.orca/omcz-agent-routes.json 文件', 'warn')
      return
    }
    if (switchToRouting && state.activeTab !== 'routing') {
      setActiveTab('routing')
    }
    if (res.saved && Array.isArray(res.rules)) {
      applyRoutesImportResult(res, '已载入 Agent 分析路由')
    } else {
      showToast('已读取 Agent 路由文件，暂无新增变更', 'info')
    }
  } catch (err) {
    showToast(`载入 Agent 路由失败: ${err?.message || err}`, 'err')
  }
}

function setActiveTab(tab) {
  if (state.activeTab === 'guard' && tab !== 'guard') for (const agent of GUARD_AGENTS) void flushGuardRule(agent)
  state.activeTab = tab
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const active = btn.dataset.tab === tab
    btn.classList.toggle('active', active)
    btn.setAttribute('aria-selected', String(active))
  })
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `tab-${tab}`)
  })
  if (tab === 'guard') void fetchGuard()
  if (tab === 'routing') renderRoutingTab()
}

function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.tab))
  })

  // Top Agent Routes Detected Banner
  $('#btn-apply-detected-routes').addEventListener('click', () => {
    void handleLoadAgentRoutesFile(true)
  })
  $('#btn-dismiss-detected-routes').addEventListener('click', () => {
    state.pendingAgentRoutes = null
    renderAgentRoutesBanner()
  })

  // Global deep-link & compact button delegation (stopPropagation prevents card drawer toggle)
  $('#app').addEventListener('click', (e) => {
    const link = e.target.closest('[data-open-session]')
    if (link) {
      e.stopPropagation()
      void handleOpenSession(link.dataset.openSession)
      return
    }
    const copyCompactBtn = e.target.closest('[data-copy-compact]')
    if (copyCompactBtn) {
      e.stopPropagation()
      const copyText = copyCompactBtn.dataset.copyCompact || '/compact'
      void copyTextToClipboard(copyText).then(res => {
        showToast(
          res.ok ? `📋 已复制 ${copyText}，点击会话标题跳转后粘贴回车即可执行压缩` : `剪贴板复制失败，请手动输入 ${copyText}`,
          res.ok ? 'info' : 'warn'
        )
      })
      return
    }
    const compactBtn = e.target.closest('[data-send-compact]')
    if (compactBtn) {
      e.stopPropagation()
      void handleSendCompact(compactBtn.dataset.sendCompact)
    }
  })

  // Agent routes ingest mode switch
  document.querySelectorAll('[data-ingest-mode]').forEach(btn => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.ingestMode
      if (!mode) return
      const label = mode === 'confirm' ? '顶部提示条确认后载入' : '监听到文件更新自动载入'
      void saveConfig({ agentRoutesIngestMode: mode }, `✓ Agent 路由写回监听已切换为「${label}」`, { preserveRoutingDraft: true })
    })
  })

  // Top refresh & floating window controls
  $('#btn-refresh').addEventListener('click', async () => {
    try {
      await orca.plugin.request('dispatch.refresh')
      await Promise.all([fetchLedger(), fetchGuard()])
      showToast('已触发增量扫描刷新', 'ok')
    } catch (err) {
      showToast(`刷新失败: ${err?.message || err}`, 'err')
    }
  })

  $('#btn-float-topmost')?.addEventListener('click', () => {
    void handleToggleFloatingTopmost()
  })

  $('#btn-float-minimize')?.addEventListener('click', () => {
    void handleFloatingAction('window.minimize')
  })
  $('#btn-float-close')?.addEventListener('click', () => {
    void handleFloatingAction('window.close')
  })
  bindFloatingDrag()

  // Search & filters
  $('#filter-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      state.query.search = e.target.value
      state.query.page = 0
      void fetchLedger()
    }, 180)
  })

  $('#filter-depth').addEventListener('change', (e) => {
    state.query.depthTier = e.target.value
    state.query.page = 0
    void fetchLedger()
  })

  $('#filter-task').addEventListener('change', (e) => {
    state.query.taskCategory = e.target.value
    state.query.page = 0
    void fetchLedger()
  })

  $('#filter-occupancy').addEventListener('change', (e) => {
    state.query.dominantOccupancy = e.target.value
    state.query.page = 0
    void fetchLedger()
  })

  // Overview clicks (KPI quick filter + legend filter)
  $('#global-overview').addEventListener('click', (e) => {
    if (e.target.closest('[data-open-session]')) return
    const kpi = e.target.closest('[data-quick-depth]')
    if (kpi) {
      const next = kpi.dataset.quickDepth
      state.query.depthTier = state.query.depthTier === next ? '' : next
      $('#filter-depth').value = state.query.depthTier
      state.query.page = 0
      void fetchLedger()
      return
    }
    const leg = e.target.closest('[data-occ]')
    if (leg) {
      const next = leg.dataset.occ
      state.query.dominantOccupancy = state.query.dominantOccupancy === next ? '' : next
      $('#filter-occupancy').value = state.query.dominantOccupancy
      state.query.page = 0
      void fetchLedger()
    }
  })

  // Session card expand toggle (deep-link & compact buttons handled globally with stopPropagation)
  $('#session-list').addEventListener('click', (e) => {
    if (e.target.closest('[data-open-session]') || e.target.closest('[data-send-compact]')) return
    const header = e.target.closest('[data-toggle-session]')
    if (header) {
      const key = header.dataset.toggleSession
      state.expandedKey = state.expandedKey === key ? null : key
      renderSessions()
    }
  })

  // Pagination
  $('#pagination-bar').addEventListener('click', (e) => {
    if (e.target.closest('#btn-prev-page') && state.query.page > 0) {
      state.query.page -= 1
      void fetchLedger()
    } else if (e.target.closest('#btn-next-page')) {
      state.query.page += 1
      void fetchLedger()
    }
  })

  // Dual editable prompt boxes (Coordination Relay + Execution Worker Fence)
  const setPromptStatus = (text) => {
    const statusEl = $('#stage-fence-status')
    if (statusEl) statusEl.textContent = text
  }

  const onPromptTextInput = () => {
    if (!state.draftConfig) return
    state.draftConfig.prompts = readDraftPromptsFromDom()
    state.routingDirty = true
    state.promptsDirty = true
    $('#routing-dirty-dot')?.classList.remove('hidden')
    setPromptStatus('有未保存修改，点击保存热生效')
  }

  const onPromptToggleChange = async () => {
    if (!state.draftConfig) return
    const prompts = readDraftPromptsFromDom()
    state.draftConfig.prompts = prompts
    renderPromptBoxes()
    setPromptStatus('保存中…')
    const saved = await saveConfig(
      { prompts },
      '✓ 提示词开关已保存并热生效',
      { preserveRoutingDraft: true }
    )
    if (saved) {
      state.promptsDirty = false
      setPromptStatus('✓ 提示词开关已保存并热生效')
    } else {
      setPromptStatus('保存失败，请重试')
    }
  }

  $('#cfg-relay-prompt')?.addEventListener('input', onPromptTextInput)
  $('#cfg-worker-fence-prompt')?.addEventListener('input', onPromptTextInput)
  $('#cfg-relay-enabled')?.addEventListener('change', () => { void onPromptToggleChange() })
  $('#cfg-worker-fence-enabled')?.addEventListener('change', () => { void onPromptToggleChange() })

  $('#btn-reset-relay-prompt')?.addEventListener('click', () => {
    const promptEl = $('#cfg-relay-prompt')
    const enabledEl = $('#cfg-relay-enabled')
    if (promptEl) promptEl.value = DEFAULT_RELAY_PROMPT
    if (enabledEl) enabledEl.checked = true
    if (state.draftConfig) state.draftConfig.prompts = readDraftPromptsFromDom()
    state.routingDirty = true
    state.promptsDirty = true
    renderPromptBoxes()
    $('#routing-dirty-dot')?.classList.remove('hidden')
    setPromptStatus('已恢复默认提示词，点击保存生效')
  })

  $('#btn-reset-worker-fence-prompt')?.addEventListener('click', () => {
    const promptEl = $('#cfg-worker-fence-prompt')
    const enabledEl = $('#cfg-worker-fence-enabled')
    if (promptEl) promptEl.value = DEFAULT_WORKER_FENCE_PROMPT
    if (enabledEl) enabledEl.checked = true
    if (state.draftConfig) state.draftConfig.prompts = readDraftPromptsFromDom()
    state.routingDirty = true
    state.promptsDirty = true
    renderPromptBoxes()
    $('#routing-dirty-dot')?.classList.remove('hidden')
    setPromptStatus('已恢复默认提示词，点击保存生效')
  })

  $('#btn-save-prompts')?.addEventListener('click', async () => {
    const prompts = readDraftPromptsFromDom()
    const injectionScope = normalizeInjectionScope(state.draftConfig?.injectionScope)
    if (state.draftConfig) {
      state.draftConfig.prompts = prompts
      state.draftConfig.injectionScope = injectionScope
    }
    setPromptStatus('保存中…')
    const saved = await saveConfig(
      { prompts, injectionScope },
      '✓ 提示词已保存并热生效',
      { preserveRoutingDraft: true }
    )
    if (saved) {
      state.promptsDirty = false
      setPromptStatus('✓ 提示词已保存并热生效')
    } else {
      setPromptStatus('保存失败，请重试')
    }
  })

  // Routing tab controls
  $('#cfg-enable-injection').addEventListener('change', (e) => {
    if (!state.draftConfig) return
    state.draftConfig.enablePromptInjection = e.target.checked
    state.routingDirty = true
    $('#routing-dirty-dot').classList.remove('hidden')
    renderInjectionScopeControls()
  })

  document.querySelectorAll('[data-injection-scope]').forEach(btn => {
    btn.addEventListener('click', async () => {
      if (btn.disabled || !state.draftConfig) return
      const nextScope = normalizeInjectionScope(btn.dataset.injectionScope)
      const prevScope = normalizeInjectionScope(state.draftConfig.injectionScope)
      if (nextScope === prevScope && nextScope === normalizeInjectionScope(state.config?.injectionScope)) {
        return
      }
      state.draftConfig.injectionScope = nextScope
      renderInjectionScopeControls()
      const saved = await saveConfig(
        { injectionScope: nextScope },
        '已保存运行时注入范围（新会话/重连 MCP 生效）',
        { preserveRoutingDraft: true }
      )
      if (!saved && state.draftConfig) {
        state.draftConfig.injectionScope = normalizeInjectionScope(state.config?.injectionScope ?? prevScope)
        renderInjectionScopeControls()
      }
    })
  })

  $('#btn-sync-kernel').addEventListener('click', async () => {
    if (state.syncingKernel) return
    state.syncingKernel = true
    renderKernelStatus()
    try {
      const nextCat = await orca.plugin.request('kernel.refreshModels', undefined, { timeoutMs: 50_000 })
      state.catalog = nextCat
      renderKernelStatus()
      refreshRoutingSelectsInPlace()
      const modelCount = (nextCat.agents || []).reduce((sum, a) => sum + (a.models?.length || 0), 0)
      if (nextCat.error) {
        showToast(`部分同步完成（${nextCat.agents.length} 客户端 · ${modelCount} 模型）：${nextCat.error}`, 'warn')
      } else {
        showToast(`✓ 已实时校准 ${nextCat.agents.length} 个客户端 · ${modelCount} 个模型`, 'ok')
      }
    } catch (err) {
      showToast(`内核模型同步失败: ${err?.message || err}`, 'err')
    } finally {
      state.syncingKernel = false
      renderKernelStatus()
    }
  })

  $('#btn-add-rule').addEventListener('click', () => {
    if (!state.draftConfig) return
    const firstAgent = getCatalogAgents()[0]
    const defaultModel = firstAgent?.models?.find(m => m.isDefault) || firstAgent?.models?.[0]
    state.draftConfig.routingRules.push({
      id: `custom-${Date.now().toString(36)}`,
      icon: '🎯',
      taskName: '新任务类型',
      taskDesc: '',
      primary: {
        agent: firstAgent?.id || 'codex',
        model: defaultModel?.id || 'gpt-6.2-sol',
        effort: defaultModel?.defaultEffort || ''
      },
      fallbacks: [],
      enabled: true
    })
    state.routingDirty = true
    renderRoutingTab()
  })

  // Export / Import / Analysis toolbar buttons
  $('#btn-export-routes').addEventListener('click', () => {
    void openExportDrawer()
  })

  $('#btn-export-save').addEventListener('click', () => {
    handleSyncSaveExportJson()
  })

  $('#btn-export-copy').addEventListener('click', async () => {
    const res = await copyTextToClipboard(state.cachedExportJson)
    showToast(res.ok ? '✓ 已复制路由 JSON 到剪贴板' : '复制失败，请手动选中文本框复制', res.ok ? 'ok' : 'err')
  })

  $('#btn-import-routes').addEventListener('click', () => {
    state.activeDrawer = state.activeDrawer === 'import' ? null : 'import'
    renderDrawers()
  })

  $('#btn-import-file').addEventListener('click', () => {
    const input = $('#import-file-input')
    input.value = ''
    input.click()
  })

  $('#import-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const text = await file.text()
      await submitImportedJsonText(text)
    } catch (err) {
      showToast(`读取文件失败: ${err?.message || err}`, 'err')
    } finally {
      e.target.value = ''
    }
  })

  $('#btn-import-paste').addEventListener('click', () => {
    void submitImportedJsonText($('#import-json-input').value)
  })

  $('#btn-agent-analysis').addEventListener('click', () => {
    void handlePrepareAgentAnalysis()
  })

  $('#btn-copy-analysis-prompt').addEventListener('click', async () => {
    if (!state.analysisResult?.prompt) return
    const res = await copyTextToClipboard(state.analysisResult.prompt)
    showToast(res.ok ? '✓ 已再次复制分析提示词' : '复制失败，请展开原文手动复制', res.ok ? 'ok' : 'err')
  })

  $('#btn-load-agent-routes').addEventListener('click', () => {
    void handleLoadAgentRoutesFile(false)
  })

  document.querySelectorAll('[data-close-drawer]').forEach(btn => {
    btn.addEventListener('click', () => {
      state.activeDrawer = null
      renderDrawers()
    })
  })

  $('#btn-reset-rules').addEventListener('click', () => {
    if (!state.draftConfig) return
    state.draftConfig.routingRules = structuredClone(DEFAULT_RULES)
    state.routingDirty = true
    renderRoutingTab()
    showToast('已恢复默认 8 条路由，点击保存生效', 'ok')
  })

  $('#btn-save-routing').addEventListener('click', async () => {
    const prompts = readDraftPromptsFromDom()
    const injectionScope = normalizeInjectionScope(state.draftConfig?.injectionScope)
    if (state.draftConfig) {
      state.draftConfig.prompts = prompts
      state.draftConfig.injectionScope = injectionScope
    }
    const saved = await saveConfig({ prompts, injectionScope }, '✓ 编排模型路由与双直编提示词已保存并热生效')
    if (saved) {
      state.promptsDirty = false
      setPromptStatus('✓ 提示词已保存并热生效')
    }
  })

  // Delegation on routing matrix inputs (primary + fallbacks)
  const onRuleEdit = (e) => {
    const card = e.target.closest('[data-rule-idx]')
    if (!card || !state.draftConfig) return
    const idx = Number(card.dataset.ruleIdx)
    const rule = state.draftConfig.routingRules[idx]
    if (!rule) return

    const targetField = e.target.dataset.targetField
    if (targetField) {
      if (e.type !== 'change') return
      const block = e.target.closest('[data-target-slot]')
      if (!block) return
      const slot = block.dataset.targetSlot
      const fIdx = Number(block.dataset.fallbackIdx)
      const target = slot === 'fallback' ? rule.fallbacks?.[fIdx] : rule.primary
      if (!target) return

      if (targetField === 'agent') {
        const nextAgent = e.target.value
        if (!nextAgent) return
        const wasUnmatched = isAgentUnmatched(target)
        const modelWasUnmatched = isModelUnmatched(target)
        target.agent = nextAgent
        delete target.unmatchedAgent
        if (wasUnmatched || modelWasUnmatched) {
          // Strict rule: do NOT auto-pick model #1 when resolving an unmatched target; keep empty until user selects
          target.model = ''
          target.effort = ''
        } else {
          delete target.unmatchedModel
          const agent = findAgentInCatalog(target.agent)
          const defModel = agent?.models?.find(m => m.isDefault) || agent?.models?.[0]
          if (defModel) {
            target.model = defModel.id
            target.effort = defModel.defaultEffort || ''
          } else {
            target.model = ''
            target.effort = ''
          }
        }
        if (wasUnmatched) {
          renderRoutingTab()
          void saveConfig({}, '✓ 已补全未匹配客户端并实时保存')
        } else {
          state.routingDirty = true
          renderRoutingTab()
        }
        return
      }

      if (targetField === 'model') {
        const nextModel = e.target.value
        if (!nextModel) return
        const wasUnmatched = isModelUnmatched(target)
        target.model = nextModel
        delete target.unmatchedModel
        const modelObj = findModelInCatalog(target.agent, target.model)
        if (modelObj && (!target.effort || !modelObj.efforts.some(ef => ef.value === target.effort))) {
          target.effort = modelObj.defaultEffort || ''
        }
        if (wasUnmatched) {
          renderRoutingTab()
          void saveConfig({}, '✓ 已补全未匹配模型并实时保存')
        } else {
          state.routingDirty = true
          renderRoutingTab()
        }
        return
      }

      if (targetField === 'effort') {
        target.effort = e.target.value
        state.routingDirty = true
        $('#routing-dirty-dot').classList.remove('hidden')
        return
      }
    }

    const field = e.target.dataset.ruleField
    if (!field) return
    if (field === 'enabled') {
      if (e.type !== 'change') return
      rule.enabled = e.target.checked
      card.classList.toggle('disabled', !rule.enabled)
    } else {
      if (e.type !== 'input') return
      rule[field] = e.target.value
    }

    state.routingDirty = true
    $('#routing-dirty-dot').classList.remove('hidden')
  }

  $('#routing-list').addEventListener('input', onRuleEdit)
  $('#routing-list').addEventListener('change', onRuleEdit)
  $('#routing-list').addEventListener('click', (e) => {
    if (!state.draftConfig) return
    const delRuleBtn = e.target.closest('[data-del-rule]')
    if (delRuleBtn) {
      const idx = Number(delRuleBtn.dataset.delRule)
      state.draftConfig.routingRules.splice(idx, 1)
      state.routingDirty = true
      renderRoutingTab()
      return
    }
    const addFbBtn = e.target.closest('[data-add-fallback]')
    if (addFbBtn) {
      const idx = Number(addFbBtn.dataset.addFallback)
      const rule = state.draftConfig.routingRules[idx]
      if (!rule) return
      const agents = getCatalogAgents()
      const altAgent = agents.find(a => a.id !== rule.primary?.agent) || agents[0]
      const defModel = altAgent?.models?.find(m => m.isDefault) || altAgent?.models?.[0]
      if (!Array.isArray(rule.fallbacks)) rule.fallbacks = []
      rule.fallbacks.push({
        agent: altAgent?.id || 'codex',
        model: defModel?.id || 'gpt-6.2-sol',
        effort: defModel?.defaultEffort || ''
      })
      state.routingDirty = true
      renderRoutingTab()
      return
    }
    const delFbBtn = e.target.closest('[data-del-fallback]')
    if (delFbBtn) {
      const [rIdxStr, fIdxStr] = delFbBtn.dataset.delFallback.split(':')
      const rule = state.draftConfig.routingRules[Number(rIdxStr)]
      if (!rule || !Array.isArray(rule.fallbacks)) return
      rule.fallbacks.splice(Number(fIdxStr), 1)
      state.routingDirty = true
      renderRoutingTab()
    }
  })

  // Guard tab events
  async function setGuardEnabled(enabled) {
    const button = $('#btn-guard-toggle')
    button.disabled = true
    try {
      const next = await orca.plugin.request('guard.setEnabled', { enabled })
      state.config = { ...state.config, autoCompactEnabled: next.autoCompactEnabled }
      if (state.draftConfig) state.draftConfig.autoCompactEnabled = next.autoCompactEnabled
      await fetchGuard()
    } catch (err) { showToast(`保存守卫开关失败: ${err?.message || err}`, 'err') }
    finally { button.disabled = false; renderGuardTab() }
  }
  $('#btn-guard-toggle').addEventListener('click', () => { void setGuardEnabled($('#btn-guard-toggle').getAttribute('aria-checked') !== 'true') })
  bindGuardEditor()
  $('#cfg-guard-show-waiting').addEventListener('change', async event => {
    const element = event.target
    element.disabled = true
    try {
      const saved = await orca.plugin.request('guard.preferences.patch', { guardShowWaiting: element.checked })
      state.config.guardShowWaiting = saved.guardShowWaiting
      state.draftConfig.guardShowWaiting = saved.guardShowWaiting
      await fetchGuard()
    } catch (error) { showToast(`保存展示偏好失败: ${error.message}`, 'err') }
    finally { element.disabled = false }
  })
  $('#cfg-compact-cmd').addEventListener('input', event => { event.target.dataset.dirty = 'true' })
  $('#cfg-compact-cmd').addEventListener('change', async event => {
    const element = event.target, value = element.value.trim()
    if (!value || value.length > 120) return
    const saved = await saveConfig({ compactCommand: value }, '', { preserveRoutingDraft: true })
    if (saved && element.value.trim() === value) delete element.dataset.dirty
  })
}

function subscribeWorker() {
  if (!window.orca) return

  const scheduleReload = () => {
    clearTimeout(reloadTimer)
    reloadTimer = setTimeout(() => {
      void fetchLedger()
      if (state.activeTab === 'guard') void fetchGuard()
    }, 150)
  }

  orca.plugin.on('dispatch.changed', scheduleReload)
  orca.plugin.on('guard.changed', scheduleReload)
  orca.plugin.on('dispatch.config.changed', (nextCfg) => {
    const normalizedCfg = {
      ...nextCfg,
      injectionScope: normalizeInjectionScope(nextCfg.injectionScope),
      prompts: normalizePrompts(nextCfg.prompts, nextCfg.stageFenceConfig, nextCfg.extraOrchestrationNotes, DEFAULT_EXTRA_NOTES)
    }
    mergeGuardRules(normalizedCfg.compactRulesByAgent, normalizedCfg.guardConfigRevision)
    state.config = normalizedCfg
    if (!state.routingDirty && !state.promptsDirty) {
      state.draftConfig = structuredClone(normalizedCfg)
      renderRoutingTab()
    } else if (state.draftConfig) {
      state.draftConfig.injectionScope = normalizedCfg.injectionScope
      state.draftConfig.stageFenceConfig = normalizeStageFence(normalizedCfg.stageFenceConfig)
      state.draftConfig.syncCodexAutoCompactLimit = normalizedCfg.syncCodexAutoCompactLimit
      state.draftConfig.autoCompactEnabled = normalizedCfg.autoCompactEnabled
      if (!state.promptsDirty && !isPromptBoxFocused()) {
        state.draftConfig.prompts = clonePrompts(normalizedCfg.prompts)
        renderPromptBoxes()
      }
      renderInjectionScopeControls()
    }
    renderIngestModePref()
    renderGuardTab()
  })
  orca.plugin.on('dispatch.routes.updated', (result) => {
    applyRoutesImportResult(result, '🤖 已更新编排路由')
  })
  orca.plugin.on('dispatch.agentRoutes.detected', (result) => {
    state.pendingAgentRoutes = result
    renderAgentRoutesBanner()
  })
  orca.plugin.on('kernel.models.changed', (nextCatalog) => {
    state.catalog = nextCatalog
    renderKernelStatus()
    refreshRoutingSelectsInPlace()
  })
  if (window.__OMTC_FLOATING__) {
    orca.plugin.on('window.state.changed', (snapshot) => {
      applyFloatingState(snapshot)
    })
  }
  orca.on('theme', ({ colorScheme }) => {
    document.documentElement.classList.toggle('light', colorScheme === 'light')
    document.documentElement.classList.toggle('dark', colorScheme === 'dark')
  })
}

async function boot() {
  initFilterOptions()
  renderPromptBoxes()
  renderInjectionScopeControls()
  renderFloatingControls()
  bindEvents()
  subscribeWorker()
  await Promise.all([fetchConfigAndModels(), fetchLedger(), fetchGuard(), refreshFloatingState()])
}

void boot()
