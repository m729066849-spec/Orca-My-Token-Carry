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
  config: null,
  draftConfig: null,
  routingDirty: false,
  catalog: null,
  guard: null,
  expandedKey: null,
  sendingCompactKey: null,
  syncingKernel: false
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
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600)
}

function compilePreview(cfg) {
  if (!cfg) return ''
  const valid = target => target.agent.trim() && target.model.trim()
  const args = target => '--agent ' + target.agent.trim() + ' --model ' + target.model.trim() +
    (target.effort.trim() ? ' --effort ' + target.effort.trim() : '')
  const active = cfg.routingRules.filter(r => r.enabled === true && r.taskName.trim() && valid(r.primary))
  const notes = (cfg.extraOrchestrationNotes || '').trim()
  if (!active.length && !notes) return '（未启用任何路由规则，将跳过编排注入）'
  const lines = ['【Orca 编排模型路由矩阵】']
  if (active.length) {
    lines.push('请严格按以下任务类型路由分派子 Worker：')
    for (const r of active) {
      const desc = r.taskDesc.trim() ? '?' + r.taskDesc.trim() + '?' : ''
      const icon = r.icon?.trim() ? r.icon.trim() + ' ' : ''
      lines.push('- ' + icon + r.taskName.trim() + desc)
      lines.push('  ???: ' + args(r.primary))
      r.fallbacks.filter(valid).forEach((target, index) => {
        lines.push('  ???????' + (index + 1) + '?: ' + args(target))
      })
    }
  }
  if (notes) {
    lines.push('补充约定：')
    lines.push(notes)
  }
  return lines.join('\n')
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

function renderTopHeader() {
  const dot = $('#scan-dot')
  const refreshBtn = $('#btn-refresh')
  const badge = $('#top-summary-badge')
  const guardBadge = $('#guard-alert-count')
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

  const canCompact = Boolean(row.terminalId || row.orcaSessionId)
  const isSending = state.sendingCompactKey === row.key
  const compactBtn = canCompact
    ? `<button type="button" class="btn btn-danger-soft btn-xs" data-send-compact="${esc(row.key)}" ${isSending ? 'disabled' : ''}>${isSending ? '发送中…' : '⚡ 立即发送 /compact'}</button>`
    : `<span class="muted-text">离线历史会话</span>`

  return `
    <div class="session-drawer">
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
              <span class="session-title" title="${esc(row.title)}">${esc(row.title)}</span>
            </div>
            <span class="session-time">${fmtRelTime(row.updatedAt)}</span>
          </div>

          <div class="session-tags">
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
  return getCatalogAgents().find(a => a.id === agentId) || null
}

function findModelInCatalog(agentId, modelId) {
  const agent = findAgentInCatalog(agentId)
  if (!agent) return null
  return agent.models.find(m => m.id === modelId) || null
}

function renderKernelStatus() {
  const label = $('#kernel-sync-label')
  const meta = $('#kernel-sync-meta')
  const btn = $('#btn-sync-kernel')
  btn.classList.toggle('syncing', state.syncingKernel)
  btn.disabled = state.syncingKernel

  if (!state.catalog) {
    label.textContent = '正在同步 Orca 内核模型…'
    meta.textContent = ''
    return
  }
  const agents = state.catalog.agents || []
  const modelCount = agents.reduce((sum, a) => sum + (a.models?.length || 0), 0)
  const sourceLabel = state.catalog.source === 'live' ? '内核实时' : state.catalog.source === 'cache' ? '本地缓存' : '默认回退'
  label.textContent = `已同步 ${agents.length} 个客户端 · ${modelCount} 个模型`
  meta.textContent = `${sourceLabel}${state.catalog.syncedAt ? ' · ' + fmtClock(state.catalog.syncedAt) : ''}${state.catalog.error ? ' · ' + state.catalog.error : ''}`
}

function renderRoutingTab() {
  renderKernelStatus()
  const cfg = state.draftConfig
  if (!cfg) return

  $('#cfg-enable-injection').checked = Boolean(cfg.enablePromptInjection)
  $('#cfg-extra-notes').value = cfg.extraOrchestrationNotes || ''
  $('#routing-preview').textContent = compilePreview(cfg)
  $('#routing-dirty-dot').classList.toggle('hidden', !state.routingDirty)

  const agents = getCatalogAgents()
  const list = $('#routing-list')
  if (!cfg.routingRules.length) {
    list.innerHTML = `<div class="empty-state">暂无路由规则，点击右上角「➕ 新增路由」添加</div>`
    return
  }

  list.innerHTML = cfg.routingRules.map((rule, idx) => {
    const matchedAgent = findAgentInCatalog(rule.primary.agent)
    const agentOptions = [
      ...(!rule.primary.agent ? ['<option value="" selected disabled>未选择客户端</option>'] : []),
      ...agents.map(a => `<option value="${esc(a.id)}" ${a.id === rule.primary.agent ? 'selected' : ''}>${esc(a.name)}${a.default ? ' ★' : ''}</option>`),
      ...(!matchedAgent && rule.primary.agent ? [`<option value="${esc(rule.primary.agent)}" selected>${esc(rule.primary.agent)} (自定义)</option>`] : [])
    ].join('')

    const models = matchedAgent?.models || []
    const matchedModel = models.find(m => m.id === rule.primary.model)
    const modelOptions = [
      ...(!rule.primary.model ? ['<option value="" selected disabled>未选择模型</option>'] : []),
      ...models.map(m => `<option value="${esc(m.id)}" ${m.id === rule.primary.model ? 'selected' : ''}>${esc(m.label)}${m.isDefault ? ' ★' : ''}</option>`),
      ...(!matchedModel && rule.primary.model ? [`<option value="${esc(rule.primary.model)}" selected>${esc(rule.primary.model)}</option>`] : [])
    ].join('')

    const efforts = matchedModel?.efforts || []
    const hasCustomEffort = rule.primary.effort && !efforts.some(e => e.value === rule.primary.effort)
    const effortOptions = [
      `<option value="" ${!rule.primary.effort ? 'selected' : ''}>默认</option>`,
      ...efforts.map(e => `<option value="${esc(e.value)}" ${e.value === rule.primary.effort ? 'selected' : ''}>${esc(e.label)}</option>`),
      ...(hasCustomEffort ? [`<option value="${esc(rule.primary.effort)}" selected>${esc(rule.primary.effort)}</option>`] : [])
    ].join('')

    return `
      <div class="rule-card ${rule.enabled ? '' : 'disabled'}" data-rule-idx="${idx}">
        <div class="rule-top">
          <label class="toggle sm" title="启用/停用该路由行">
            <input type="checkbox" data-rule-field="enabled" ${rule.enabled ? 'checked' : ''} />
            <span class="toggle-track"></span>
          </label>
          <input type="text" class="input rule-icon-input" data-rule-field="icon" value="${esc(rule.icon)}" maxlength="8" aria-label="图标" />
          <input type="text" class="input rule-name-input" data-rule-field="taskName" value="${esc(rule.taskName)}" maxlength="48" placeholder="任务类型名称" />
          <button type="button" class="rule-del-btn" data-del-rule="${idx}" title="删除该行">✕</button>
        </div>

        <input type="text" class="input rule-desc-input" data-rule-field="taskDesc" value="${esc(rule.taskDesc)}" maxlength="120" placeholder="适用场景说明（可选）" />

        <div class="rule-selectors">
          <div class="sel-group">
            <span class="sel-label">客户端</span>
            <select class="select" data-rule-field="agent" aria-label="客户端">${agentOptions}</select>
          </div>
          <div class="sel-group rule-sel-model">
            <span class="sel-label">模型</span>
            <select class="select" data-rule-field="model" aria-label="模型">${modelOptions}</select>
            <div class="model-id-hint" title="${esc(rule.primary.model)}">${esc(rule.primary.model || '未选择模型')}</div>
          </div>
          <div class="sel-group">
            <span class="sel-label">思考强度</span>
            <select class="select" data-rule-field="effort" aria-label="思考强度" ${efforts.length === 0 && !rule.primary.effort ? 'disabled' : ''}>${effortOptions}</select>
          </div>
        </div>
      </div>
    `
  }).join('')
}

function renderGuardTab() {
  const g = state.guard
  const cfg = state.draftConfig || g?.config
  if (cfg) {
    $('#cfg-auto-compact').checked = Boolean(cfg.autoCompactEnabled)
    if (document.activeElement !== $('#cfg-max-context')) $('#cfg-max-context').value = String(cfg.maxContextTokens ?? 150000)
    if (document.activeElement !== $('#cfg-max-turns')) $('#cfg-max-turns').value = String(cfg.maxTurnsInterval ?? 40)
    if (document.activeElement !== $('#cfg-compact-cmd')) $('#cfg-compact-cmd').value = cfg.compactCommand || '/compact'
  }

  const online = g?.onlineSessions || []
  $('#online-count-badge').textContent = `${online.length} 在线`
  const waterList = $('#online-waterline-list')
  if (!online.length) {
    waterList.innerHTML = `<div class="empty-state">当前无在线活跃会话</div>`
  } else {
    const maxCtx = cfg?.maxContextTokens || 150000
    waterList.innerHTML = online.map(row => {
      const pct = Math.min(100, Math.round((row.waterlineRatio || 0) * 100))
      const tone = row.needsCompact || pct >= 100 ? 'over' : pct >= 70 ? 'warn' : 'ok'
      const stateLabel = row.liveState === 'working' ? '运行中' : row.liveState === 'waiting' || row.liveState === 'blocked' ? '等待中' : '空闲'
      const stateTone = row.liveState === 'working' ? 'info' : 'ok'
      const channelLabel = row.liveKind === 'chat' ? 'Chat 对话' : 'TUI 终端'
      const sending = state.sendingCompactKey === row.key
      return `
        <div class="waterline-card ${tone === 'over' ? 'over' : ''}">
          <div class="waterline-head">
            <div class="session-title-wrap">
              <span class="live-dot ${row.liveState || 'done'}"></span>
              <span class="session-title" title="${esc(row.title)}">${esc(row.title)}</span>
            </div>
            <div class="log-badges">
              <span class="pill pill-muted">${esc(channelLabel)}</span>
              <span class="pill pill-${stateTone}">${stateLabel}</span>
            </div>
          </div>
          <div class="waterline-meter">
            <div class="waterline-fill ${tone}" style="width:${Math.max(4, pct)}%"></div>
          </div>
          <div class="waterline-foot">
            <span class="mono muted-text">${esc(row.workspace)} · ${fmtTokens(row.currentContext)} / ${fmtTokens(maxCtx)} · ${row.turns}轮</span>
            <button type="button" class="btn btn-danger-soft btn-xs" data-send-compact="${esc(row.key)}" ${sending ? 'disabled' : ''}>
              ${sending ? '发送中…' : '⚡ 立即压缩'}
            </button>
          </div>
        </div>
      `
    }).join('')
  }

  const logs = g?.compactLogs || []
  $('#log-count-badge').textContent = `${logs.length} 条`
  const logList = $('#compact-log-list')
  if (!logs.length) {
    logList.innerHTML = `<div class="empty-state">暂无 /compact 触发记录（超限空闲时将自动记录）</div>`
  } else {
    logList.innerHTML = logs.map(item => `
      <div class="log-row">
        <div class="log-head">
          <div class="log-badges">
            <span class="pill ${item.trigger === 'auto' ? 'pill-accent' : 'pill-info'}">${item.trigger === 'auto' ? '自动' : '手动'}</span>
            <span class="pill pill-muted">${item.channel === 'chat' ? 'Chat' : '终端'}</span>
            <span class="pill ${item.ok ? 'pill-ok' : 'pill-danger'}">${item.ok ? '✓ 已发送' : '✗ 失败'}</span>
          </div>
          <span class="muted-text mono">${fmtClock(item.timestamp)}</span>
        </div>
        <div class="session-title">${esc(item.sessionTitle)}</div>
        <div class="log-detail mono">${esc(item.workspace)} · ${item.turns}轮 · ${fmtTokens(item.contextTokens)} · ${esc(item.detail)}</div>
      </div>
    `).join('')
  }
}

async function fetchLedger() {
  try {
    state.ledger = await orca.plugin.request('dispatch.get', { ...state.query })
    renderTopHeader()
    renderOverview()
    renderSessions()
  } catch (err) {
    showToast(`加载会话失败: ${err?.message || err}`, 'err')
  }
}

async function fetchGuard() {
  try {
    state.guard = await orca.plugin.request('guard.getState')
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
    state.config = cfg
    if (!state.routingDirty) {
      state.draftConfig = structuredClone(cfg)
    }
    state.catalog = cat
    renderRoutingTab()
    renderGuardTab()
  } catch (err) {
    showToast(`读取配置失败: ${err?.message || err}`, 'err')
  }
}

async function handleSendCompact(key) {
  if (!key || state.sendingCompactKey) return
  state.sendingCompactKey = key
  renderSessions()
  renderGuardTab()
  try {
    const res = await orca.plugin.request('session.sendCompact', { key })
    showToast(res.ok ? `✓ ${res.entry.detail}` : `✗ ${res.entry.detail}`, res.ok ? 'ok' : 'err')
    await fetchGuard()
  } catch (err) {
    showToast(`发送失败: ${err?.message || err}`, 'err')
  } finally {
    state.sendingCompactKey = null
    renderSessions()
    renderGuardTab()
  }
}

async function saveConfig(partial, successMsg) {
  const base = state.draftConfig || state.config
  if (!base) return
  const next = { ...structuredClone(base), ...partial }
  try {
    const saved = await orca.plugin.request('dispatch.config.save', { config: next })
    state.config = saved
    state.draftConfig = structuredClone(saved)
    state.routingDirty = false
    renderRoutingTab()
    renderGuardTab()
    showToast(successMsg, 'ok')
  } catch (err) {
    showToast(`保存失败: ${err?.message || err}`, 'err')
  }
}

function setActiveTab(tab) {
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

  // Top refresh
  $('#btn-refresh').addEventListener('click', async () => {
    try {
      await orca.plugin.request('dispatch.refresh')
      await Promise.all([fetchLedger(), fetchGuard()])
      showToast('已触发增量扫描刷新', 'ok')
    } catch (err) {
      showToast(`刷新失败: ${err?.message || err}`, 'err')
    }
  })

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

  // Session card expand & compact button
  $('#session-list').addEventListener('click', (e) => {
    const compactBtn = e.target.closest('[data-send-compact]')
    if (compactBtn) {
      e.stopPropagation()
      void handleSendCompact(compactBtn.dataset.sendCompact)
      return
    }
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

  // Routing tab events
  $('#cfg-enable-injection').addEventListener('change', (e) => {
    if (!state.draftConfig) return
    state.draftConfig.enablePromptInjection = e.target.checked
    state.routingDirty = true
    $('#routing-dirty-dot').classList.remove('hidden')
  })

  $('#cfg-extra-notes').addEventListener('input', (e) => {
    if (!state.draftConfig) return
    state.draftConfig.extraOrchestrationNotes = e.target.value
    state.routingDirty = true
    $('#routing-preview').textContent = compilePreview(state.draftConfig)
    $('#routing-dirty-dot').classList.remove('hidden')
  })

  $('#btn-sync-kernel').addEventListener('click', async () => {
    if (state.syncingKernel) return
    state.syncingKernel = true
    renderKernelStatus()
    try {
      state.catalog = await orca.plugin.request('kernel.refreshModels', undefined, { timeoutMs: 50_000 })
      renderRoutingTab()
      showToast(`已同步 ${state.catalog.agents.length} 个客户端模型`, 'ok')
    } catch (err) {
      showToast(`同步失败: ${err?.message || err}`, 'err')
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

  $('#btn-reset-rules').addEventListener('click', () => {
    if (!state.draftConfig) return
    state.draftConfig.routingRules = structuredClone(DEFAULT_RULES)
    state.routingDirty = true
    renderRoutingTab()
    showToast('已恢复默认 8 条路由，点击保存生效', 'ok')
  })

  $('#btn-save-routing').addEventListener('click', () => {
    void saveConfig({}, '✓ 编排模型路由已保存并内存热生效')
  })

  // Delegation on routing matrix inputs
  const onRuleEdit = (e) => {
    const card = e.target.closest('[data-rule-idx]')
    if (!card || !state.draftConfig) return
    const idx = Number(card.dataset.ruleIdx)
    const rule = state.draftConfig.routingRules[idx]
    if (!rule) return
    const field = e.target.dataset.ruleField
    if (!field) return

    if (field === 'enabled') {
      rule.enabled = e.target.checked
      card.classList.toggle('disabled', !rule.enabled)
    } else if (field === 'agent') {
      rule.primary.agent = e.target.value
      delete rule.primary.unmatchedAgent
      delete rule.primary.unmatchedModel
      const agent = findAgentInCatalog(rule.primary.agent)
      const defModel = agent?.models?.find(m => m.isDefault) || agent?.models?.[0]
      if (defModel) {
        rule.primary.model = defModel.id
        rule.primary.effort = defModel.defaultEffort || ''
      } else {
        rule.primary.model = ''
        rule.primary.effort = ''
      }
      state.routingDirty = true
      renderRoutingTab()
      return
    } else if (field === 'model') {
      rule.primary.model = e.target.value
      delete rule.primary.unmatchedModel
      const modelObj = findModelInCatalog(rule.primary.agent, rule.primary.model)
      if (modelObj && rule.primary.effort && !modelObj.efforts.some(ef => ef.value === rule.primary.effort)) {
        rule.primary.effort = modelObj.defaultEffort || ''
      }
      state.routingDirty = true
      renderRoutingTab()
      return
    } else if (field === 'effort') {
      rule.primary.effort = e.target.value
    } else {
      rule[field] = e.target.value
    }

    state.routingDirty = true
    $('#routing-preview').textContent = compilePreview(state.draftConfig)
    $('#routing-dirty-dot').classList.remove('hidden')
  }

  $('#routing-list').addEventListener('input', onRuleEdit)
  $('#routing-list').addEventListener('change', onRuleEdit)
  $('#routing-list').addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-del-rule]')
    if (!delBtn || !state.draftConfig) return
    const idx = Number(delBtn.dataset.delRule)
    state.draftConfig.routingRules.splice(idx, 1)
    state.routingDirty = true
    renderRoutingTab()
  })

  // Guard tab events
  document.querySelectorAll('[data-ctx]').forEach(btn => {
    btn.addEventListener('click', () => {
      $('#cfg-max-context').value = btn.dataset.ctx
    })
  })

  $('#btn-save-guard').addEventListener('click', () => {
    const maxContextTokens = Number.parseInt($('#cfg-max-context').value, 10)
    const maxTurnsInterval = Number.parseInt($('#cfg-max-turns').value, 10)
    const compactCommand = $('#cfg-compact-cmd').value.trim() || '/compact'
    const autoCompactEnabled = $('#cfg-auto-compact').checked
    void saveConfig(
      { autoCompactEnabled, maxContextTokens, maxTurnsInterval, compactCommand },
      '✓ 自动压缩守卫阈值已保存生效'
    )
  })

  $('#online-waterline-list').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-send-compact]')
    if (btn) void handleSendCompact(btn.dataset.sendCompact)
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
  orca.plugin.on('guard.changed', () => {
    void fetchGuard()
  })
  orca.plugin.on('dispatch.config.changed', (nextCfg) => {
    state.config = nextCfg
    if (!state.routingDirty) {
      state.draftConfig = structuredClone(nextCfg)
      renderRoutingTab()
    }
    renderGuardTab()
  })
  orca.plugin.on('kernel.models.changed', (nextCatalog) => {
    state.catalog = nextCatalog
    renderRoutingTab()
  })
  orca.on('theme', ({ colorScheme }) => {
    document.documentElement.classList.toggle('light', colorScheme === 'light')
    document.documentElement.classList.toggle('dark', colorScheme === 'dark')
  })
}

async function boot() {
  initFilterOptions()
  bindEvents()
  subscribeWorker()
  await Promise.all([fetchConfigAndModels(), fetchLedger(), fetchGuard()])
}

void boot()
