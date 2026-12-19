(() => {
  const canvas = document.querySelector('.board-canvas')
  const nodes = document.querySelector('.board-nodes')
  const edges = document.querySelector('.board-edges')
  const empty = document.querySelector('.board-empty')
  const notice = document.querySelector('.board-notice')
  const readout = document.querySelector('[data-board-zoom-readout]')
  const plugin = window.orca.plugin
  const cards = new Map(), pool = [], clocks = new Map(), expandedLimits = Object.create(null)
  let selected, focusBranch, queryRevision = 0
  let snapshot, layout, scope = 'active', cardMode = 'lod'
  let panX = 0, panY = 0, scale = 1, userViewportDirty = false, fitPending = true
  const compactAt = scale => cardMode === 'compact' || (cardMode === 'lod' && scale < 0.78)
  const clamp = value => Math.max(0.42, Math.min(1.65, value))
  const pct = value => Math.max(0, Math.min(100, Number(value) || 0)) + '%'
  const tokens = value => !Number.isFinite(value) ? '—' : value >= 1e6 ? +(value / 1e6).toFixed(1) + 'm' : value >= 1000 ? +(value / 1000).toFixed(1) + 'k' : String(value)
  const rate = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : '—') + ' tok/s'
  const text = (node, value) => { if (node.textContent !== String(value)) node.textContent = value }
  const attr = (node, name, value) => { if (node.getAttribute(name) !== String(value)) node.setAttribute(name, value) }
  // Resolve parent chains once, including cycles, then measure bottom-up without recursion.
  function buildLayout(data, compact) {
    const gap = 24, cardHeight = compact ? 64 : 136
    const roots = new Map(), trees = new Map()
    const branch = (row, kind, width, height) => ({ row, kind, width, height, key: kind + ':' + row.id, children: [], sessions: [] })
    for (const row of data.roots) roots.set(row.id, branch(row, 'root', 252, 82))
    for (const row of data.worktrees) trees.set(row.id, branch(row, 'worktree', 220, 62))
    for (const tree of trees.values()) {
      const parent = trees.get(tree.row.parentWorktreeId)
      if (parent?.row.rootId === tree.row.rootId) tree.parent = parent
    }
    for (const tree of trees.values()) {
      const path = []
      for (let node = tree; node && !node.visited; node = node.parent) {
        node.visited = true
        path.push(node)
        if (node.parent?.visited && !node.parent.linked) node.parent = null
      }
      for (const node of path) node.linked = true
      ;(tree.parent || roots.get(tree.row.rootId))?.children.push(tree)
    }
    for (const row of data.sessions) trees.get(row.worktreeNodeId)?.sessions.push(row)
    const forest = [...roots.values()], queue = [...forest]
    for (const node of queue) for (const child of node.children) queue.push(child)
    const span = children => children.reduce((sum, child) => sum + child.span + gap, -gap)
    for (let i = queue.length - 1; i >= 0; i--) {
      const node = queue[i]
      node.columns = Math.min(2, node.sessions.length)
      node.sessionWidth = node.columns ? node.columns * (296 + gap) - gap : 0
      node.span = Math.max(node.width, span(node.children) + (node.columns ? gap + node.sessionWidth : 0))
      node.status = node.row.runningCount || node.children.some(c => c.status === 'running') ? 'running'
        : node.row.waitingCount || node.children.some(c => c.status === 'waiting_idle') ? 'waiting_idle' : 'idle'
    }
    const output = [], edges = [], byKey = new Map()
    let height = 0, left = 0
    function place(node, x, y, parent, lane) {
      node.x = x
      node.y = y
      output.push(node)
      byKey.set(node.key, node)
      height = Math.max(height, y + node.height)
      if (parent) edges.push({ parent, node, lane })
    }
    for (const root of forest) {
      place(root, left + (root.span - root.width) / 2, 0)
      left += root.span + gap
    }
    for (const node of queue) {
      let x = node.x + (node.width - node.span) / 2
      const top = node.y + node.height + 46
      for (const child of node.children) {
        place(child, x + (child.span - child.width) / 2, top, node)
        x += child.span + gap
      }
      node.sessions.forEach((row, i) => {
        const col = x + i % node.columns * (296 + gap), line = Math.floor(i / node.columns)
        place({ kind: 'session', row, key: 'session:' + row.key, width: 296, height: cardHeight, status: row.boardStatus },
          col, top + line * (cardHeight + gap), node, line ? col + 306 : null)
      })
      if (node.row.hiddenIdleCount) {
        place({ kind: 'more', key: 'more:' + node.row.id, row: node.row, width: 244, height: 34 },
          x + (node.sessionWidth - 244) / 2, top + Math.ceil(node.sessions.length / node.columns) * (cardHeight + gap))
      }
    }
    const width = Math.max(0, left - gap)
    const idle = data.counts.idle + data.counts.foldedIdle
    if (idle && output.length) place({ kind: 'idle', key: 'idle', row: { idle }, width: 244, height: 34 }, width / 2 - 122, height + gap)
    return { output, edges, width, height, compact, byKey }
  }

  const MAX_CARDS = 70
  function visibleCards(output, box, selected) {
    const priority = [], branches = [], idle = new Map(), buffer = []
    for (const item of output) {
      const dx = Math.max(box.left - item.x - item.width, item.x - box.right)
      const dy = Math.max(box.top - item.y - item.height, item.y - box.bottom)
      if (dx > 96 || dy > 96) continue
      if (dx > 0 || dy > 0) buffer.push(item)
      else if (item.key === selected) priority.unshift(item)
      else if (item.kind !== 'session' || item.status !== 'idle') (item.kind === 'session' ? priority : branches).push(item)
      else {
        const id = item.row.worktreeNodeId
        if (!idle.has(id)) idle.set(id, [])
        idle.get(id).push(item)
      }
    }
    const result = priority.concat(branches).slice(0, MAX_CARDS)
    let remaining = idle.size
    for (const [id, group] of idle) {
      if (result.length >= MAX_CARDS) break
      const slots = Math.max(1, MAX_CARDS - result.length - --remaining)
      if (group.length <= slots) result.push(...group)
      else {
        const first = group[slots - 1]
        result.push(...group.slice(0, slots - 1), { ...first, kind: 'summary', key: 'summary:' + id, height: 34,
          row: { id, count: group.length - slots + 1, target: first.key } })
      }
    }
    return result.concat(buffer.slice(0, MAX_CARDS - result.length))
  }

  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const ctx = edges.getContext('2d')
  let edgeFrame, flows = []
  function traceEdge({ parent, node, lane }) {
    const x = parent.x + parent.width / 2, y = parent.y + parent.height
    const end = node.x + node.width / 2, mid = y + 22, turn = lane ?? end
    const r = Math.min(8, Math.abs(turn - x) / 2), dx = Math.sign(turn - x) * r
    ctx.moveTo(x, y)
    ctx.lineTo(x, mid - r)
    ctx.quadraticCurveTo(x, mid, x + dx, mid)
    ctx.lineTo(turn - dx, mid)
    ctx.quadraticCurveTo(turn, mid, turn, mid + r)
    if (lane != null) {
      const bottom = node.y - 12
      ctx.lineTo(lane, bottom - 6)
      ctx.quadraticCurveTo(lane, bottom, lane - 6, bottom)
      ctx.lineTo(end + 6, bottom)
      ctx.quadraticCurveTo(end, bottom, end, bottom + 6)
    }
    ctx.lineTo(end, node.y)
  }
  function paintEdges(time = 0) {
    clearTimeout(edgeFrame)
    const ratio = window.devicePixelRatio || 1
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, edges.width, edges.height)
    ctx.setTransform(scale * ratio, 0, 0, scale * ratio, panX * ratio, panY * ratio)
    let animated = false
    for (const edge of flows) {
      const status = edge.node.status, active = status !== 'idle'
      animated ||= active
      ctx.beginPath()
      ctx.strokeStyle = status === 'running' ? '#78c2b4' : status === 'waiting_idle' ? '#eab664' : status === 'blocked' ? '#e2725b' : '#343434'
      ctx.lineWidth = (active ? 1.7 : 1.2) / scale
      ctx.setLineDash(active ? [5, 7] : [])
      ctx.lineDashOffset = motion.matches ? 0 : -time / (status === 'running' ? 52 : 104)
      traceEdge(edge)
      ctx.stroke()
    }
    if (animated && !motion.matches && !document.hidden) edgeFrame = setTimeout(() => paintEdges(performance.now()), 50)
  }

  const icon = kind => kind === 'bot' ? '<svg viewBox="0 0 24 24"><path d="M12 8V4H8"/><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M2 14h2m16 0h2m-13-1v2m6-2v2"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 9h18"/></svg>'
  // Codex and Claude match panel-ui.js. Antigravity outline from @lobehub/icons-static-svg.
  const AGENT_BRAND_ICONS = {
    claude: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#D97757" fill-rule="nonzero" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>',
    codex: '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>',
    antigravity: '<svg viewBox="0 0 24 24"><path fill="url(#agy-spectrum)" d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"/></svg>'
  }
  const templates = {
    root: '<span class="node-head"><span class="node-icon"></span><strong class="node-title"></strong><span class="node-kind"></span></span><span class="node-subline"><span class="node-count"></span><span class="root-rate"></span><span class="warning"></span></span>',
    worktree: '<span class="node-head"><strong class="node-title"></strong><span class="node-count"></span></span><span class="node-subline branch"></span>',
    session: `<span class="node-head"><span class="agent-mark" aria-hidden="true"></span><strong class="node-title"></strong><span class="node-gear"><span class="gear-label"></span><span data-board-elapsed></span></span></span>
      <span class="node-subline"><span class="model"></span><span class="precision"></span><span class="warning"></span></span>
      <span class="node-telemetry">
        <span class="telemetry-line"><span class="telemetry-label">TPS</span><span class="telemetry-value speed"></span><span class="meter"><span class="meter-fill tps"></span><i class="meter-mark average"></i></span></span>
        <span class="telemetry-line"><span class="telemetry-label">CTX</span><span class="telemetry-value context"></span><span class="meter"><span class="meter-fill ctx"></span><i class="meter-mark redline"></i><i class="meter-mark peak"></i></span></span>
      </span>
      <span class="node-compact-data"><span class="short-speed"></span><span class="short-context"></span></span>
      <span class="node-foot"><span class="turns"></span><span class="odo"></span><span class="refetch"></span></span><i class="ctx-waterline"></i>`,
    idle: ''
  }

  function createCard(item) {
    const el = document.createElement(item.kind === 'root' ? 'article' : 'button')
    if (item.kind !== 'root') el.type = 'button'
    el.className = templates[item.kind] ? 'board-node board-node-' + item.kind : 'board-idle-toggle'
    el.innerHTML = templates[item.kind] || ''
    const fields = Object.create(null)
    for (const node of el.querySelectorAll('[class]')) for (const name of node.classList) fields[name] = node
    return { el, kind: item.kind, fields, elapsed: el.querySelector('[data-board-elapsed]') }
  }

  function updateCard(card, item) {
    const { el, fields, elapsed } = card
    const { row, kind } = item
    const field = name => fields[name]
    el.dataset.boardKey = item.key
    el.style.width = item.width + 'px'
    el.style.height = item.height + 'px'
    if (kind === 'session') {
      el.dataset.boardOpenSession = row.key
      if (row.boardStatus !== 'idle') clocks.set(elapsed, row)
      else { clocks.delete(elapsed); text(elapsed, '') }
    }
    if (kind === 'worktree') el.dataset.boardOpenWorktree = row.id
    if (kind === 'idle') el.dataset.boardToggleIdle = ''
    if (kind === 'more') {
      el.dataset.boardMore = row.id
      text(el, '+' + row.hiddenIdleCount + ' 更多空闲')
      return
    }
    if (kind === 'summary') {
      el.dataset.boardFocus = row.target
      text(el, '+' + row.count + ' 空闲 · 放大分支')
      return
    }
    if (kind === 'idle') {
      text(el, scope === 'active' ? `+${row.idle} 空闲在线 · 点击展开` : `收起 ${row.idle} 个空闲会话`)
      return
    }
    const title = row.label || row.repoName || row.title || row.sessionId
    text(field('node-title'), title)
    attr(el, 'title', kind === 'worktree' ? title + ' · ' + row.branchLabel : title)
    if (kind === 'root') {
      if (card.icon !== row.kind) {
        field('node-icon').innerHTML = icon(row.kind)
        card.icon = row.kind
      }
      text(field('node-kind'), row.kind.toUpperCase())
      text(field('node-count'), row.runningCount + ' 活跃')
      text(field('root-rate'), rate(row.totalActiveTps))
      text(field('warning'), row.hasRedlineAlert ? '水位告警' : '')
      return
    }
    if (kind === 'worktree') {
      text(field('branch'), row.branchLabel)
      text(field('node-count'), row.runningCount + row.waitingCount + row.idleCount)
      return
    }
    const brand = field('agent-mark')
    if (brand.dataset.brandAgent !== row.agent) {
      brand.dataset.brandAgent = row.agent
      brand.innerHTML = AGENT_BRAND_ICONS[row.agent] || AGENT_BRAND_ICONS.codex
    }
    attr(el, 'data-status', row.liveState === 'blocked' ? 'blocked' : row.boardStatus)
    attr(el, 'data-zone', row.tpsZone)
    text(field('gear-label'), row.gearLabel)
    text(field('model'), row.agent + ' · ' + (row.model?.split('/').at(-1) || '未知模型'))
    text(field('precision'), row.tpsPrecision === 'estimated' ? '~EST' : 'MS')
    text(field('warning'), row.needsCompact ? '待压缩' : '')
    const hop = ' · #' + (row.activeHopIndex ?? row.tpsHopCount)
    const tpsMax = snapshot.tpsGaugeMax || 480
    text(field('speed'), rate(row.primaryTps) + hop)
    text(field('short-speed'), rate(row.primaryTps, 0) + hop)
    field('tps').style.width = pct(row.primaryTps / tpsMax * 100)
    const average = field('average')
    average.hidden = row.boardStatus !== 'running' || row.effectiveTps == null
    average.style.left = pct(row.effectiveTps / tpsMax * 100)
    text(field('context'), `${tokens(row.currentContext)} / ${tokens(row.maxContextTokens)} · 峰 ${tokens(row.peakContext)}`)
    text(field('short-context'), 'CTX ' + (row.contextPct == null ? '—' : Math.round(row.contextPct) + '%'))
    el.classList.toggle('is-alert', row.contextPct >= row.redlinePct)
    field('ctx').style.width = field('ctx-waterline').style.width = pct(row.contextPct)
    field('peak').hidden = row.peakContextPct == null
    field('peak').style.left = pct(row.peakContextPct)
    field('redline').style.left = pct(row.redlinePct)
    text(field('turns'), '轮次 ' + row.turns)
    text(field('odo'), 'ODO ' + tokens(row.totalTokens))
    text(field('refetch'), '重刷 ×' + row.refetchMultiplier.toFixed(1))
    field('refetch').classList.toggle('is-hot', row.refetchMultiplier >= (snapshot.refetchHotMultiplier ?? 100))
  }

  function tickElapsed() {
    if (!snapshot || document.hidden) return
    const now = Date.now()
    for (const [node, row] of clocks) {
      let seconds
      if (row.boardStatus === 'running' && row.activeHopStartedAt != null) seconds = Math.floor((now - row.activeHopStartedAt) / 1000)
      if (row.boardStatus === 'waiting_idle') seconds = Math.ceil((row.idleRequiredMs - row.idleMs - (now - snapshot.generatedAt)) / 1000)
      text(node, seconds == null ? '' : ' · ' + Math.max(0, seconds) + 's')
    }
  }

  function mount(items) {
    const keep = new Set(items.map(item => item.key))
    for (const [key, card] of cards) {
      if (keep.has(key)) continue
      card.el.remove()
      clocks.delete(card.elapsed)
      card.item = null
      cards.delete(key)
      pool.push(card)
    }
    for (const item of items) {
      let card = cards.get(item.key)
      if (!card) {
        const index = pool.findIndex(entry => entry.kind === item.kind)
        if (index < 0 && cards.size + pool.length >= MAX_CARDS) pool.pop()
        card = index < 0 ? createCard(item) : pool.splice(index, 1)[0]
        cards.set(item.key, card)
        nodes.appendChild(card.el)
      }
      if (card.item !== item) {
        updateCard(card, item)
        card.item = item
      }
      card.el.style.transform = 'translate3d(' + (panX + item.x * scale) + 'px,' + (panY + item.y * scale) + 'px,0) scale(' + scale + ')'
    }
    tickElapsed()
  }

  let inFlight, reloadQueued = false
  function viewport() {
    if (!layout) return
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = window.devicePixelRatio || 1
    const box = { left: -panX / scale, top: -panY / scale, right: (w - panX) / scale, bottom: (h - panY) / scale }
    canvas.classList.toggle('is-lod-compact', layout.compact)
    mount(visibleCards(layout.output, box, selected))
    if (edges.width !== Math.round(w * ratio)) edges.width = Math.round(w * ratio)
    if (edges.height !== Math.round(h * ratio)) edges.height = Math.round(h * ratio)
    flows = layout.edges.filter(({ parent, node, lane }) => {
      const start = parent.x + parent.width / 2, end = node.x + node.width / 2
      if (node.y < box.top || parent.y + parent.height > box.bottom || Math.min(start, end) > box.right || Math.max(start, end, lane ?? end) < box.left) return false
      if (node.y >= box.top && node.x <= box.right && node.x + node.width >= box.left && !cards.has(node.key)) return false
      return lane == null || node.y - 12 <= box.bottom || parent.y + parent.height + 22 >= box.top || (lane >= box.left && lane <= box.right)
    })
    paintEdges(performance.now())
    readout.value = Math.round(scale * 100) + '%'
    canvas.style.backgroundPosition = panX + 'px ' + panY + 'px'
    canvas.style.backgroundSize = 22 * scale + 'px ' + 22 * scale + 'px'
  }

  function fitToView() {
    fitPending = true
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!snapshot?.sessions.length || !w || !h) return
    layout = buildLayout(snapshot, cardMode === 'compact')
    const available = () => Math.min((w - 56) / layout.width, (h - 56) / layout.height)
    scale = clamp(available())
    if (cardMode === 'lod' && scale < 0.78) {
      layout = buildLayout(snapshot, true)
      scale = clamp(Math.min(0.77, available()))
    }
    const target = layout.byKey.get('session:' + snapshot.sessions[0].key)
    panX = (w - layout.width * scale) / 2
    panY = (h - layout.height * scale) / 2
    if (target && panX < 0) panX = Math.min(24, Math.max(w - layout.width * scale - 24, w / 2 - (target.x + target.width / 2) * scale))
    if (target && panY < 0) panY = Math.min(24, h - (target.y + target.height) * scale - 24)
    fitPending = false
    userViewportDirty = false
    viewport()
  }

  function focusCard(key) {
    scale = Math.max(0.9, scale)
    layout = buildLayout(snapshot, compactAt(scale))
    const item = layout.byKey.get(key)
    if (!item) return fitToView()
    selected = key
    panX = canvas.clientWidth / 2 - (item.x + item.width / 2) * scale
    panY = canvas.clientHeight / 2 - (item.y + item.height / 2) * scale
    fitPending = false
    userViewportDirty = true
    viewport()
  }

  function render(next) {
    snapshot = next
    notice.hidden = true
    const c = next.counts
    for (const [name, value] of Object.entries({ running: c.running, waiting: c.waiting, idle: c.idle + c.foldedIdle, tps: rate(c.totalActiveTps) })) {
      text(document.querySelector('[data-count="' + name + '"]'), value)
    }
    for (const button of document.querySelectorAll('[data-board-scope]')) attr(button, 'aria-pressed', button.dataset.boardScope === scope)
    empty.hidden = next.sessions.length > 0 || scope === 'all'
    empty.querySelector('[data-board-toggle-idle]').hidden = !c.foldedIdle
    if (focusBranch) {
      const { id, offset } = focusBranch
      focusBranch = null
      const rows = next.sessions.filter(row => row.worktreeNodeId === id && row.boardStatus === 'idle')
      focusCard('session:' + rows[offset]?.key)
    } else if (fitPending && !userViewportDirty && next.sessions.length && canvas.clientWidth && canvas.clientHeight) fitToView()
    else {
      layout = buildLayout(next, compactAt(scale))
      viewport()
    }
  }

  function load() {
    if (inFlight) { reloadQueued = true; return inFlight }
    const requested = queryRevision
    inFlight = plugin.request('board.getState', { scope, idleLimit: 6, expandedLimits: { ...expandedLimits } }).then(next => {
      if (requested === queryRevision) render(next)
    }).catch(() => {
      notice.hidden = false
      text(notice, '看板暂时无法刷新')
    }).finally(() => {
      inFlight = null
      if (reloadQueued) { reloadQueued = false; void load() }
    })
    return inFlight
  }

  function setZoom(next, x, y) {
    const beforeCompact = compactAt(scale), rect = canvas.getBoundingClientRect()
    const px = x - rect.left, py = y - rect.top, wx = (px - panX) / scale, wy = (py - panY) / scale
    scale = clamp(next)
    panX = px - wx * scale
    panY = py - wy * scale
    userViewportDirty = true
    if (beforeCompact !== compactAt(scale) && snapshot) {
      const anchor = layout.output.find(item => wx >= item.x && wx <= item.x + item.width && wy >= item.y && wy <= item.y + item.height)
      layout = buildLayout(snapshot, compactAt(scale))
      if (anchor) {
        const nextItem = layout.byKey.get(anchor.key)
        panY = py - (nextItem.y + (wy - anchor.y) * nextItem.height / anchor.height) * scale
      }
    }
    viewport()
  }
  let drag = null
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button,.board-node')) return
    drag = { x: event.clientX, y: event.clientY, panX, panY, id: event.pointerId }
    canvas.setPointerCapture(event.pointerId)
    canvas.classList.add('is-panning')
  })
  canvas.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId) return
    panX = drag.panX + event.clientX - drag.x
    panY = drag.panY + event.clientY - drag.y
    userViewportDirty = true
    viewport()
  })
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(name, event => {
    if (drag?.id !== event.pointerId) return
    drag = null
    canvas.classList.remove('is-panning')
  })
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    setZoom(scale * Math.exp(-event.deltaY * 0.00125), event.clientX, event.clientY)
  }, { passive: false })
  canvas.addEventListener('dblclick', event => { if (!event.target.closest('button,.board-node')) fitToView() })
  let jumping = false
  document.addEventListener('click', async event => {
    const button = event.target.closest('button')
    if (!button) return
    const data = button.dataset
    if (data.boardFocus) return focusCard(data.boardFocus)
    if (data.boardMore) {
      const id = data.boardMore, offset = expandedLimits[id] || 6
      focusBranch = { id, offset }
      expandedLimits[id] = offset + 6
      queryRevision++
      return load()
    }
    if (data.boardScope || data.boardToggleIdle != null) {
      scope = data.boardScope || (scope === 'all' ? 'active' : 'all')
      fitPending = true
      userViewportDirty = false
      focusBranch = selected = null
      queryRevision++
      void load()
    } else if (data.boardCardMode) {
      cardMode = data.boardCardMode
      for (const mode of document.querySelectorAll('[data-board-card-mode]')) attr(mode, 'aria-pressed', button === mode)
      if (snapshot) fitToView()
    } else if (data.boardZoom === 'fit') fitToView()
    else if (data.boardZoom) {
      const rect = canvas.getBoundingClientRect()
      setZoom(scale * (data.boardZoom === 'in' ? 1.15 : 1 / 1.15), rect.left + rect.width / 2, rect.top + rect.height / 2)
    } else if (!jumping && (data.boardOpenSession || data.boardOpenWorktree)) {
      selected = data.boardKey
      jumping = true
      try {
        const target = data.boardOpenSession ? { kind: 'session', key: data.boardOpenSession } : { kind: 'worktree', id: data.boardOpenWorktree }
        const result = await plugin.request('board.openNode', target)
        if (!result.ok) throw new Error(result.hint)
      } catch (error) {
        notice.hidden = false
        text(notice, error.message || '暂时无法打开目标')
      } finally { jumping = false }
    }
  })
  new ResizeObserver(() => { if (fitPending && !userViewportDirty) fitToView(); else viewport() }).observe(canvas)
  motion.addEventListener('change', viewport)
  plugin.on('board.changed', load)
  plugin.on('board.fit', fitToView)
  plugin.on('ui', event => {
    if (event?.event === 'fit') fitToView()
    if (event?.event === 'refresh') void load()
  })
  let timer
  function syncTimer() {
    clearInterval(timer)
    if (!document.hidden) {
      viewport()
      timer = setInterval(tickElapsed, 1000)
    }
  }
  document.addEventListener('visibilitychange', syncTimer)
  syncTimer()
  void load()
})()
