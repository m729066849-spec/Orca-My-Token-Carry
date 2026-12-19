(() => {
  const canvas = document.querySelector('.board-canvas')
  const world = document.querySelector('.board-world')
  const nodes = document.querySelector('.board-nodes')
  const links = document.querySelector('.board-links')
  const empty = document.querySelector('.board-empty')
  const notice = document.querySelector('.board-notice')
  const readout = document.querySelector('[data-board-zoom-readout]')
  const plugin = window.orca.plugin
  const cards = new Map(), paths = new Map()
  let snapshot, layout, scope = 'active', cardMode = 'lod'
  let panX = 0, panY = 0, scale = 1, userViewportDirty = false, fitPending = true
  const compactAt = scale => cardMode === 'compact' || (cardMode === 'lod' && scale < 0.78)
  const clamp = value => Math.max(0.40, Math.min(1.65, value))
  const pct = value => Math.max(0, Math.min(100, Number(value) || 0)) + '%'
  const tokens = value => !Number.isFinite(value) ? '—' : value >= 1e6 ? +(value / 1e6).toFixed(1) + 'm' : value >= 1000 ? +(value / 1000).toFixed(1) + 'k' : String(value)
  const rate = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : '—') + ' tok/s'
  const text = (node, value) => { if (node.textContent !== String(value)) node.textContent = value }
  const attr = (node, name, value) => { if (node.getAttribute(name) !== String(value)) node.setAttribute(name, value) }

  // Allocate sibling envelopes bottom-up. Each session column has a side lane for links to lower rows.
  function buildLayout(data, compact) {
    const visibleSessions = data.sessions
    const gap = 24, cardHeight = compact ? 64 : 136
    const roots = new Map(), trees = new Map()
    const branch = (row, kind, width, height) => ({ row, kind, width, height, key: kind + ':' + row.id, children: [], sessions: [] })
    for (const row of data.roots) roots.set(row.id, branch(row, 'root', 252, 82))
    for (const row of data.worktrees) trees.set(row.id, branch(row, 'worktree', 220, 62))
    for (const tree of trees.values()) {
      const parent = trees.get(tree.row.parentWorktreeId)
      const seen = new Set([tree])
      let cursor = parent
      while (cursor && !seen.has(cursor)) {
        seen.add(cursor)
        cursor = trees.get(cursor.row.parentWorktreeId)
      }
      const owner = parent?.row.rootId === tree.row.rootId && !cursor ? parent : roots.get(tree.row.rootId)
      owner?.children.push(tree)
    }
    for (const row of visibleSessions) trees.get(row.worktreeNodeId)?.sessions.push(row)
    const byKey = (a, b) => a.key.localeCompare(b.key)
    const span = children => children.reduce((sum, child) => sum + child.span, 0) + gap * Math.max(0, children.length - 1)
    function measure(node) {
      node.children.sort(byKey)
      node.children.forEach(measure)
      const columns = Math.min(2, node.sessions.length)
      const sessionColumns = Array.from({ length: columns }, () => ({ kind: 'column', span: 296, children: [] }))
      node.children.push(...sessionColumns)
      node.sessions.sort(byKey).forEach((row, i) => sessionColumns[i % columns].children.push({ kind: 'session', row, key: 'session:' + row.key, width: 296, height: cardHeight, status: row.boardStatus }))
      node.span = Math.max(node.width, span(node.children))
      const statuses = node.children.flatMap(child => child.kind === 'column' ? child.children.map(card => card.status) : [child.status])
      node.status = statuses.includes('running') ? 'running' : statuses.includes('waiting_idle') ? 'waiting_idle' : 'idle'
    }
    const output = [], edges = []
    let height = 0
    function place(node, center, y, parent, lane) {
      node.x = center - node.width / 2
      node.y = y
      output.push(node)
      height = Math.max(height, y + node.height)
      if (parent) edges.push({ parent, node, lane })
      if (!node.children) return
      let x = center - span(node.children) / 2
      const top = y + node.height + 46
      for (const child of node.children) {
        const cx = x + child.span / 2
        if (child.kind === 'column') {
          child.children.forEach((card, i) => place(card, cx, top + i * (cardHeight + gap), node, i ? x + child.span + 10 : null))
        } else place(child, cx, top, node)
        x += child.span + gap
      }
    }
    const forest = [...roots.values()].sort(byKey)
    forest.forEach(measure)
    const width = span(forest)
    let x = 0
    for (const root of forest) {
      place(root, x + root.span / 2, 0)
      x += root.span + gap
    }
    const idle = data.counts.idle + data.counts.foldedIdle
    if (idle && output.length) {
      output.push({ kind: 'idle', key: 'idle', row: { idle }, x: width / 2 - 122, y: height + gap, width: 244, height: 34 })
      height += gap + 34
    }
    return { output, edges, width, height, compact }
  }

  function connector({ parent, node, lane }) {
    const x = parent.x + parent.width / 2, y = parent.y + parent.height
    const end = node.x + node.width / 2, mid = y + 22, turn = lane ?? end
    const r = Math.min(8, Math.abs(turn - x) / 2), dx = Math.sign(turn - x) * r
    let path = `M ${x} ${y} V ${mid - r} Q ${x} ${mid} ${x + dx} ${mid} H ${turn - dx} Q ${turn} ${mid} ${turn} ${mid + r}`
    if (lane != null) {
      const bottom = node.y - 12
      path += ` V ${bottom - 6} Q ${lane} ${bottom} ${lane - 6} ${bottom} H ${end + 6} Q ${end} ${bottom} ${end} ${bottom + 6}`
    }
    return path + ' V ' + node.y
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
    el.className = item.kind === 'idle' ? 'board-idle-toggle' : 'board-node board-node-' + item.kind
    el.dataset.boardKey = item.key
    el.innerHTML = templates[item.kind]
    if (item.kind === 'session') el.dataset.boardOpenSession = item.row.key
    if (item.kind === 'worktree') el.dataset.boardOpenWorktree = item.row.id
    if (item.kind === 'idle') el.dataset.boardToggleIdle = ''
    nodes.appendChild(el)
    return el
  }

  function updateCard(el, item) {
    const { row, kind } = item
    const field = name => el.querySelector('.' + name)
    for (const [name, value] of Object.entries({ left: item.x, top: item.y, width: item.width, height: item.height })) {
      if (el.style[name] !== value + 'px') el.style[name] = value + 'px'
    }
    if (kind === 'idle') {
      text(el, scope === 'active' ? `+${row.idle} 空闲在线 · 点击展开` : `收起 ${row.idle} 个空闲会话`)
      return
    }
    const title = row.label || row.repoName || row.title || row.sessionId
    text(field('node-title'), title)
    attr(el, 'title', kind === 'worktree' ? title + ' · ' + row.branchLabel : title)
    if (kind === 'root') {
      if (!field('node-icon').firstChild) field('node-icon').innerHTML = icon(row.kind)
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
    for (const row of snapshot.sessions) {
      const card = cards.get('session:' + row.key)
      const node = card?.querySelector('[data-board-elapsed]')
      if (!node) continue
      let seconds
      if (row.boardStatus === 'running' && row.activeHopStartedAt != null) seconds = Math.floor((now - row.activeHopStartedAt) / 1000)
      if (row.boardStatus === 'waiting_idle') seconds = Math.ceil((row.idleRequiredMs - row.idleMs - (now - snapshot.generatedAt)) / 1000)
      text(node, seconds == null ? '' : ' · ' + Math.max(0, seconds) + 's')
    }
  }

  function reconcile(map, items, keyOf, create, update) {
    const obsolete = new Set(map.keys())
    for (const item of items) {
      const key = keyOf(item)
      obsolete.delete(key)
      if (!map.has(key)) map.set(key, create(item))
      update(map.get(key), item)
    }
    for (const key of obsolete) {
      map.get(key).remove()
      map.delete(key)
    }
  }

  function draw(next) {
    layout = next
    canvas.classList.toggle('is-lod-compact', layout.compact)
    world.style.width = (layout.width + 32) + 'px'
    world.style.height = (layout.height + 32) + 'px'
    links.setAttribute('width', String(layout.width + 32))
    links.setAttribute('height', String(layout.height + 32))
    reconcile(cards, layout.output, item => item.key, createCard, updateCard)
    reconcile(paths, layout.edges, edge => edge.node.key, () => {
      const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
      for (const name of ['board-link', 'board-pulse']) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        path.setAttribute('class', name)
        group.appendChild(path)
      }
      links.appendChild(group)
      return group
    }, (group, edge) => {
      const d = connector(edge)
      attr(group, 'data-flow', edge.node.status)
      for (const path of group.children) {
        attr(path, 'd', d)
        if (path.classList.contains('board-pulse')) {
          path.classList.toggle('is-running', edge.node.status === 'running')
          path.classList.toggle('is-waiting', edge.node.status === 'waiting_idle')
        }
      }
    })
    tickElapsed()
  }

  let inFlight, reloadQueued = false
  function viewport() {
    world.style.transform = 'translate3d(' + panX + 'px,' + panY + 'px,0) scale(' + scale + ')'
    readout.value = Math.round(scale * 100) + '%'
    canvas.style.backgroundPosition = panX + 'px ' + panY + 'px'
    canvas.style.backgroundSize = 22 * scale + 'px ' + 22 * scale + 'px'
  }

  function fitToView() {
    fitPending = true
    if (!snapshot?.sessions.length || !canvas.clientWidth || !canvas.clientHeight) return
    const available = box => clamp(Math.min((canvas.clientWidth - 56) / box.width, (canvas.clientHeight - 56) / box.height))
    let box = buildLayout(snapshot, cardMode === 'compact')
    scale = available(box)
    if (cardMode === 'lod' && scale < 0.78) {
      box = buildLayout(snapshot, true)
      scale = Math.min(0.77, available(box))
    }
    draw(box)
    panX = (canvas.clientWidth - box.width * scale) / 2
    panY = (canvas.clientHeight - box.height * scale) / 2
    fitPending = false
    userViewportDirty = false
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
    if (fitPending && !userViewportDirty && next.sessions.length && canvas.clientWidth && canvas.clientHeight) fitToView()
    else draw(buildLayout(next, compactAt(scale)))
  }

  function load() {
    if (inFlight) { reloadQueued = true; return inFlight }
    const requested = scope
    inFlight = plugin.request('board.getState', { scope: requested }).then(next => {
      if (requested === scope) render(next)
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
    if (beforeCompact !== compactAt(scale) && snapshot) draw(buildLayout(snapshot, compactAt(scale)))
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
    if (data.boardScope || data.boardToggleIdle != null) {
      scope = data.boardScope || (scope === 'all' ? 'active' : 'all')
      void load()
    } else if (data.boardCardMode) {
      cardMode = data.boardCardMode
      for (const mode of document.querySelectorAll('[data-board-card-mode]')) attr(mode, 'aria-pressed', button === mode)
      if (snapshot) draw(buildLayout(snapshot, compactAt(scale)))
    } else if (data.boardZoom === 'fit') fitToView()
    else if (data.boardZoom) {
      const rect = canvas.getBoundingClientRect()
      setZoom(scale * (data.boardZoom === 'in' ? 1.15 : 1 / 1.15), rect.left + rect.width / 2, rect.top + rect.height / 2)
    } else if (!jumping && (data.boardOpenSession || data.boardOpenWorktree)) {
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
  new ResizeObserver(() => { if (fitPending && !userViewportDirty) fitToView() }).observe(canvas)
  for (const event of ['board.changed', 'dispatch.changed', 'guard.changed']) plugin.on(event, load)
  plugin.on('board.fit', fitToView)
  plugin.on('ui', event => {
    if (event?.event === 'fit') fitToView()
    if (event?.event === 'refresh') void load()
  })
  let timer
  function syncTimer() {
    clearInterval(timer)
    if (!document.hidden) {
      tickElapsed()
      timer = setInterval(tickElapsed, 1000)
    }
  }
  document.addEventListener('visibilitychange', syncTimer)
  syncTimer()
  void load()
})()
