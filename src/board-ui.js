(() => {
  const canvas = document.querySelector('.board-canvas')
  const nodes = document.querySelector('.board-nodes')
  const hubLayer = document.querySelector('.board-hub-layer')
  const edges = document.querySelector('.board-edges')
  const empty = document.querySelector('.board-empty')
  const notice = document.querySelector('.board-notice')
  const readout = document.querySelector('[data-board-zoom-readout]')
  const plugin = window.orca.plugin
  const cards = new Map(), pool = [], clocks = new Map(), expandedLimits = Object.create(null)
  let selected, focusBranch, queryRevision = 0, hoveredWorktreeIds, hoverTone
  const storedScope = (() => { try { const value = localStorage.getItem('omtc.board.scope'); return value === 'all' || value === 'active' ? value : 'active' } catch { return 'active' } })()
  const storedCardMode = (() => { try { const value = localStorage.getItem('omtc.board.cardMode'); return value === 'full' || value === 'telemetry' ? 'full' : value === 'compact' ? 'compact' : 'lod' } catch { return 'lod' } })()
  let snapshot, layout, hubCard, scope = storedScope, cardMode = storedCardMode, dockMode = 'horizontal'
  let layoutSnapshot, layoutDirection, repaintTimer
  let directionByMode = { horizontal: 'lr', vertical: 'lr' }
  let direction = 'lr'
  let panX = 0, panY = 0, scale = 1, userViewportDirty = false, fitPending = true
  const compactAt = scale => cardMode === 'compact' || (cardMode === 'lod' && scale < 0.75)
  const clamp = value => Math.max(0.42, Math.min(1.65, value))
  const pct = value => Math.max(0, Math.min(100, Number(value) || 0)) + '%'
  const orcaLogo = cls => '<svg class="' + cls + '" viewBox="0 0 318.60232 202.66667" xmlns="http://www.w3.org/2000/svg"><g transform="translate(-6.6666669,-70.666669)"><path fill="currentColor" d="m 177.81311,248.33334 c 23.82304,-41.29793 40.54045,-66.84626 49.51207,-75.66667 6.81685,-6.70196 10.07373,-8.7374 20.07265,-12.54475 34.57822,-13.16655 61.04674,-26.78733 72.37222,-37.24295 9.62924,-8.88966 9.34286,-9.01142 -23.43671,-9.964 -35.71756,-1.03796 -43.72989,0.42119 -62.17546,11.323 -16.72118,9.88265 -34.20103,30.11225 -42.74704,49.47157 -2.57353,5.82985 -14.81294,44.3056 -27.96399,87.90747 -2.86036,9.48343 -3.02466,11.71633 -0.86213,11.71633 0.44382,0 7.29659,-11.25 15.22839,-25 z m -65.14644,-8.32267 C 120,239.3326 130.5,237.50979 136,235.95998 c 5.5,-1.5498 12.25,-3.13783 15,-3.52895 2.75,-0.39111 5,-0.95485 5,-1.25275 0,-0.29789 2.15135,-7.58487 4.78078,-16.19328 8.49209,-27.80201 12.21334,-40.41629 21.13747,-71.65166 4.81891,-16.86667 11.23502,-39.185 14.25802,-49.596301 5.12803,-17.66103 5.74763,-23.07037 2.64253,-23.07037 -1.84887,0 -4.07048,6.908293 -16.72243,52.000001 -21.78975,77.65896 -20.80806,74.74393 -26.84794,79.72251 -7.5925,6.25838 -25.03916,14.82524 -36.10856,17.73044 -17.0947,4.48656 -33.410599,3.86724 -53.116765,-2.01622 -18.569242,-5.54403 -23.142662,-5.80284 -33.639754,-1.9037 -5.875424,2.18242 -9.864152,5.04363 -16.716684,11.99127 -4.95,5.0187 -9.0000001,10.02884 -9.0000001,11.13364 0,1.75174 5.9276921,2.00299 46.3333351,1.96383 25.483334,-0.0247 52.333338,-0.59969 59.666668,-1.27777 z M 252.69513,104.63708 c 12.18267,-3.48651 15.77304,-7.895503 9.63821,-11.835773 -10.19296,-6.546726 -36.19849,-1.77301 -41.19436,7.561863 -1.2556,2.3461 -0.98698,3.2037 1.68353,5.375 2.69471,2.19098 4.59991,2.47691 12.53928,1.88189 5.14899,-0.3859 12.94899,-1.72824 17.33334,-2.98298 z"/></g></svg>'
  let rhythmTimer, rhythmBeat = 0
  const sonarGraphicHtml = () =>
    '<span class="hub-logo sonar-disc" ><i class="sn-sweep" aria-hidden="true"></i>' +
    '<svg class="sn-reticle" viewBox="0 0 58 58" aria-hidden="true">' +
    '<circle cx="29" cy="29" r="11" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="0.8"/>' +
    '<circle cx="29" cy="29" r="20" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="0.8"/>' +
    '<line x1="29" y1="3" x2="29" y2="55" stroke="rgba(255,255,255,0.06)" stroke-width="0.8"/>' +
    '<line x1="3" y1="29" x2="55" y2="29" stroke="rgba(255,255,255,0.06)" stroke-width="0.8"/>' +
    '</svg><span class="sn-orca">' + orcaLogo('') + '</span></span>'
  const tokens = value => !Number.isFinite(value) ? '—' : value >= 1e6 ? +(value / 1e6).toFixed(1) + 'm' : value >= 1000 ? +(value / 1000).toFixed(1) + 'k' : String(value)
  const rate = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : '—') + ' tok/s'
  const text = (node, value) => { if (node.textContent !== String(value)) node.textContent = value }
  const attr = (node, name, value) => { if (node.getAttribute(name) !== String(value)) node.setAttribute(name, value) }
  // Bot inline worktree math
  const expandedBotWs = Object.create(null)
  const BOT_WIDTH = 276, BOT_HEAD_H = 68, WS_LIST_PAD_Y = 12, WS_ROW_H = 28, WS_ROW_GAP = 4, WS_COLLAPSE_LIMIT = 6, WS_TOGGLE_H = 24
  const compareBoardText = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true, sensitivity: 'base' })
  const worktreeTotals = tree => (Number(tree?.runningCount) || 0) + (Number(tree?.waitingCount) || 0) + (Number(tree?.idleCount) || 0) + (Number(tree?.foldedIdleCount) || 0)
  // homeWorktreeId is a bare workspace id while tree.id is prefixed; tree.worktreeId carries the bare id.
  const isBotHomeTree = (tree, bot) => tree.isMainWorktree === true || (bot?.homeWorktreeId != null && (tree.id === bot.homeWorktreeId || tree.worktreeId === bot.homeWorktreeId))
  // Five-level deterministic jump target inside a merged repo group.
  function resolvePrimaryWorktree(group, bot) {
    const list = group.worktrees.slice()
    const tier = tree => {
      const running = Number(tree.runningCount) || 0
      if (running > 0) return 0
      if (isBotHomeTree(tree, bot)) return 1
      if ((Number(tree.waitingCount) || 0) > 0) return 2
      return 3
    }
    list.sort((a, b) => tier(a) - tier(b) ||
      (Number(b.totalActiveTps) || 0) - (Number(a.totalActiveTps) || 0) ||
      (Number(b.runningCount) || 0) - (Number(a.runningCount) || 0) ||
      (Number(b.waitingCount) || 0) - (Number(a.waitingCount) || 0) ||
      worktreeTotals(b) - worktreeTotals(a) ||
      compareBoardText(a.branchLabel, b.branchLabel) || compareBoardText(a.id, b.id))
    return list[0]?.id
  }
  // Merge managed worktrees of one Bot by repoName; absent trees are never synthesized.
  function groupBotWorktrees(bot, managedWorktrees) {
    const map = new Map(), groups = []
    for (const tree of managedWorktrees || []) {
      if (tree.parentBotId !== bot.id) continue
      const repoName = String(tree.repoName ?? '').trim() || tree.branchLabel || tree.id
      let group = map.get(repoName)
      if (!group) {
        group = { groupKey: bot.id + '::repo::' + repoName, repoName, botId: bot.id, matchWorktreeIds: [], worktrees: [],
          isHome: false, hasRedlineAlert: false, runningCount: 0, waitingCount: 0, idleCount: 0, foldedIdleCount: 0, totalActiveTps: 0 }
        map.set(repoName, group); groups.push(group)
      }
      group.matchWorktreeIds.push(tree.id)
      group.worktrees.push(tree)
      if (isBotHomeTree(tree, bot)) group.isHome = true
      if (tree.hasRedlineAlert === true) group.hasRedlineAlert = true
      group.runningCount += Number(tree.runningCount) || 0
      group.waitingCount += Number(tree.waitingCount) || 0
      group.idleCount += Number(tree.idleCount) || 0
      group.foldedIdleCount += Number(tree.foldedIdleCount) || 0
      group.totalActiveTps += Number(tree.totalActiveTps) || 0
    }
    for (const group of groups) {
      group.worktreeCount = group.worktrees.length
      group.totalSessions = group.runningCount + group.waitingCount + group.idleCount + group.foldedIdleCount
      group.primaryWorktreeId = resolvePrimaryWorktree(group, bot)
    }
    groups.sort((a, b) => (b.runningCount > 0 ? 1 : 0) - (a.runningCount > 0 ? 1 : 0) ||
      b.runningCount - a.runningCount || (b.waitingCount > 0 ? 1 : 0) - (a.waitingCount > 0 ? 1 : 0) ||
      b.waitingCount - a.waitingCount || (b.isHome ? 1 : 0) - (a.isHome ? 1 : 0) ||
      b.totalSessions - a.totalSessions || compareBoardText(a.repoName, b.repoName))
    return groups
  }
  // Pure-math Bot panel height: no DOM reads, deterministic across LR/TB refreshes.
  function botPanelHeight(botId, groupCount) {
    if (!groupCount) return BOT_HEAD_H
    const hasToggle = groupCount > WS_COLLAPSE_LIMIT
    const visibleRows = (expandedBotWs[botId] || !hasToggle) ? groupCount : WS_COLLAPSE_LIMIT
    return BOT_HEAD_H + WS_LIST_PAD_Y + visibleRows * WS_ROW_H + Math.max(0, visibleRows - 1) * WS_ROW_GAP + (hasToggle ? WS_ROW_GAP + WS_TOGGLE_H : 0)
  }
  function buildHorizontalLayout(data, compact) {
    const gap = 24, levelGap = 46, cardHeight = compact ? 64 : 136, sessionWidth = 296
    const boardRank = value => value === 'running' ? 0 : value === 'waiting_idle' ? 1 : 2
    const compareSessions = (a, b) => boardRank(a.boardStatus) - boardRank(b.boardStatus) ||
      compareBoardText(a.botName, b.botName) || compareBoardText(a.worktreeNodeId, b.worktreeNodeId) ||
      compareBoardText(a.title, b.title) ||
      compareBoardText(a.key, b.key) || compareBoardText(a.sessionId, b.sessionId)
    const compareRoots = (a, b) => boardRank(a.status) - boardRank(b.status) ||
      compareBoardText(a.row?.botName || a.row?.repoName || a.row?.worktreeId || a.row?.id || a.key,
        b.row?.botName || b.row?.repoName || b.row?.worktreeId || b.row?.id || b.key) ||
      compareBoardText(a.key, b.key)
    const branchStatus = (row, children, sessions) => {
      const running = Number(row?.runningCount) || 0
      const waiting = Number(row?.waitingCount) || 0
      const hasRunning = running > 0 || (sessions || []).some(item => item.boardStatus === 'running') || children.some(child => child.status === 'running')
      const hasWaiting = waiting > 0 || (sessions || []).some(item => item.boardStatus === 'waiting_idle') || children.some(child => child.status === 'waiting_idle')
      return hasRunning ? 'running' : hasWaiting ? 'waiting_idle' : 'idle'
    }
    const branch = (row, kind, width, height, key) => ({ row, kind, width, height, displayWidth: width, displayHeight: height, key, children: [], sessions: [] })
    const bots = new Map(), trees = new Map()
    const hub = { row: data.orcaHub, kind: 'hub', key: 'hub:orca', width: 536, height: 100, x: 12, y: 10 }
    // Managed worktrees are inlined into their Bot panel; only standalone worktrees keep a root node.
    for (const row of data.bots || []) bots.set(row.id, branch(row, 'bot', BOT_WIDTH, BOT_HEAD_H, row.id))
    for (const row of data.standaloneWorktrees || []) trees.set(row.id, branch(row, 'worktree', 236, 78, row.id))
    const ownerByTree = new Map((data.managedWorktrees || []).map(tree => [tree.id, tree.parentBotId]))
    const sessionBuffer = new Map()
    for (const row of data.sessions || []) {
      const bot = bots.get(row.rootId || ownerByTree.get(row.worktreeNodeId))
      if (bot) {
        if (!sessionBuffer.has(bot.key)) sessionBuffer.set(bot.key, [])
        sessionBuffer.get(bot.key).push(row)
      } else trees.get(row.worktreeNodeId)?.sessions.push(row)
    }
    for (const bot of bots.values()) bot.sessions = sessionBuffer.get(bot.key) || []
    for (const node of [...bots.values(), ...trees.values()]) {
      node.sessions.sort(compareSessions)
      node.status = branchStatus(node.row, node.children, node.sessions)
      if (node.kind === 'bot') {
        node.groups = groupBotWorktrees(node.row, data.managedWorktrees)
        node.height = node.displayHeight = botPanelHeight(node.key, node.groups.length)
      }
    }
    const roots = [...bots.values(), ...trees.values()].sort(compareRoots)
    const output = [], edges = [], byKey = new Map()
    let width = 0, height = 0
    const place = (node, x, y, parent) => {
      node.x = x; node.y = y; output.push(node); byKey.set(node.key, node)
      width = Math.max(width, x + node.width); height = Math.max(height, y + node.height)
      if (parent) edges.push({ parent, node })
    }
    let rootY = 0
    for (const root of roots) {
      if (root.kind === 'bot') {
        // Plan B: one Bot edge, all visible sessions packed into 2 rows with Bot-level +N pagination.
        place(root, 0, rootY, undefined)
        const rows = root.sessions
        const sessionStartX = root.width + levelGap
        const rowCount = rows.length ? Math.min(2, rows.length) : 1
        let previousByRow = [null, null]
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i], line = i % 2, col = Math.floor(i / 2)
          const session = { kind: 'session', row, key: 'session:' + row.key, width: sessionWidth, height: cardHeight,
            displayWidth: sessionWidth, displayHeight: cardHeight, status: row.boardStatus }
          place(session, sessionStartX + col * (sessionWidth + gap), rootY + line * (cardHeight + gap), previousByRow[line] || root)
          previousByRow[line] = session
        }
        if (root.row.hiddenIdleCount) {
          const col = Math.ceil(rows.length / 2)
          place({ kind: 'more', key: 'more:' + root.row.id, row: root.row, width: 34, height: cardHeight,
            displayWidth: 34, displayHeight: cardHeight }, sessionStartX + col * (sessionWidth + gap), rootY)
        }
        width = Math.max(width, sessionStartX + Math.max(0, Math.ceil(rows.length / 2)) * (sessionWidth + gap) - (rows.length ? gap : 0))
        const blockHeight = Math.max(root.height, rowCount * (cardHeight + gap) - gap)
        rootY += blockHeight + gap
        continue
      }
      const rows = root.sessions
      const rowCount = rows.length ? Math.min(2, rows.length) : 1
      const treeHeight = Math.max(root.height, rowCount * (cardHeight + gap) - gap)
      place(root, 0, rootY, undefined)
      const startX = root.width + levelGap
      let previousByRow = [null, null]
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i], line = i % 2, col = Math.floor(i / 2)
        const session = { kind: 'session', row, key: 'session:' + row.key, width: sessionWidth, height: cardHeight,
          displayWidth: sessionWidth, displayHeight: cardHeight, status: row.boardStatus }
        place(session, startX + col * (sessionWidth + gap), rootY + line * (cardHeight + gap), previousByRow[line] || root)
        previousByRow[line] = session
      }
      if (root.row.hiddenIdleCount) {
        const col = Math.ceil(rows.length / 2)
        place({ kind: 'more', key: 'more:' + root.row.id, row: root.row, width: 34, height: cardHeight,
          displayWidth: 34, displayHeight: cardHeight }, startX + col * (sessionWidth + gap), rootY)
      }
      width = Math.max(width, startX + Math.max(0, Math.ceil(rows.length / 2)) * (sessionWidth + gap) - (rows.length ? gap : 0))
      rootY += treeHeight + gap
    }
    return { output, edges, width, height: Math.max(0, rootY - gap), compact, byKey, hub }
  }
  // Measure disjoint subtree spans bottom-up, then position each layer in one pass.
  function buildLayout(data, compact, layoutDirection = 'lr') {
    if (layoutDirection === 'lr') return buildHorizontalLayout(data, compact)
    const gap = 24, cardHeight = compact ? 64 : 136
    const boardRank = value => value === 'running' ? 0 : value === 'waiting_idle' ? 1 : 2
    const compareSessions = (a, b) => boardRank(a.boardStatus) - boardRank(b.boardStatus) ||
      compareBoardText(a.botName, b.botName) || compareBoardText(a.worktreeNodeId, b.worktreeNodeId) ||
      compareBoardText(a.title, b.title) ||
      compareBoardText(a.key, b.key) || compareBoardText(a.sessionId, b.sessionId)
    const compareRoots = (a, b) => boardRank(a.status) - boardRank(b.status) ||
      compareBoardText(a.row?.botName || a.row?.repoName || a.row?.worktreeId || a.row?.id || a.key,
        b.row?.botName || b.row?.repoName || b.row?.worktreeId || b.row?.id || b.key) ||
      compareBoardText(a.key, b.key)
    const branchStatus = (row, children, sessions) => {
      const running = Number(row?.runningCount) || 0
      const waiting = Number(row?.waitingCount) || 0
      const hasRunning = running > 0 || (sessions || []).some(item => item.boardStatus === 'running') || children.some(child => child.status === 'running')
      const hasWaiting = waiting > 0 || (sessions || []).some(item => item.boardStatus === 'waiting_idle') || children.some(child => child.status === 'waiting_idle')
      return hasRunning ? 'running' : hasWaiting ? 'waiting_idle' : 'idle'
    }
    const branch = (row, kind, width, height, key) => ({ row, kind, width, height, displayWidth: width, displayHeight: height, key, children: [], sessions: [] })
    const bots = new Map(), trees = new Map()
    const hub = { row: data.orcaHub, kind: 'hub', key: 'hub:orca', width: 536, height: 100, x: 12, y: 10 }
    for (const row of data.bots || []) bots.set(row.id, branch(row, 'bot', BOT_WIDTH, BOT_HEAD_H, row.id))
    for (const row of data.standaloneWorktrees || []) trees.set(row.id, branch(row, 'worktree', 236, 78, row.id))
    const ownerByTree = new Map((data.managedWorktrees || []).map(tree => [tree.id, tree.parentBotId]))
    const sessionBuffer = new Map()
    for (const row of data.sessions || []) {
      const bot = bots.get(row.rootId || ownerByTree.get(row.worktreeNodeId))
      if (bot) {
        if (!sessionBuffer.has(bot.key)) sessionBuffer.set(bot.key, [])
        sessionBuffer.get(bot.key).push(row)
      } else trees.get(row.worktreeNodeId)?.sessions.push(row)
    }
    for (const bot of bots.values()) bot.sessions = sessionBuffer.get(bot.key) || []
    for (const node of [...bots.values(), ...trees.values()]) {
      node.sessions.sort(compareSessions)
      if (node.kind === 'bot') {
        node.groups = groupBotWorktrees(node.row, data.managedWorktrees)
        node.height = node.displayHeight = botPanelHeight(node.key, node.groups.length)
      }
      const cols = Math.min(2, node.sessions.length)
      node.columns = cols
      node.sessionWidth = cols * (296 + gap) - gap
      node.span = Math.max(node.width, node.sessionWidth)
      node.status = branchStatus(node.row, node.children, node.sessions)
    }
    const forest = [...bots.values(), ...trees.values()]
    forest.sort(compareRoots)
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
    for (const node of forest) {
      const top = node.y + node.height + 46
      const startX = node.kind === 'bot' ? node.x + (node.width - node.sessionWidth) / 2 : node.x
      node.sessions.forEach((row, i) => {
        const col = startX + i % node.columns * (296 + gap), line = Math.floor(i / node.columns)
        const session = { kind: 'session', row, key: 'session:' + row.key, width: 296, height: cardHeight,
          displayWidth: 296, displayHeight: cardHeight, status: row.boardStatus }
        place(session, col, top + line * (cardHeight + gap), node, line ? col + 296 + gap : null)
        if (!node.firstSession) node.firstSession = session
      })
      if (node.columns && node.row.hiddenIdleCount) {
        const cols = Math.min(2, node.sessions.length), spanW = Math.max(node.width, cols * (296 + gap) - gap)
        const leftX = node.kind === 'bot' ? node.x + (node.width - spanW) / 2 : node.x
        place({ kind: 'more', key: 'more:' + node.row.id, row: node.row, width: 244, height: 34,
          displayWidth: 244, displayHeight: 34 },
          leftX + (spanW - 244) / 2, top + Math.ceil(node.sessions.length / node.columns) * (cardHeight + gap))
      }
    }
    const width = Math.max(0, left - gap)
    return { output, edges, width, height, compact, byKey, hub }
  }

  const MAX_CARDS = 80
  function visibleCards(output, box, selected) {
    const priority = [], regular = []
    for (const item of output) {
      if (item.kind === 'hub') continue
      if (item.key === selected) { priority.unshift(item); continue }
      const dx = Math.max(box.left - item.x - item.width, item.x - box.right)
      const dy = Math.max(box.top - item.y - item.height, item.y - box.bottom)
      if (dx > 0 || dy > 0) continue
      regular.push(item)
    }
    return priority.concat(regular).slice(0, MAX_CARDS)
  }

  // Local spine coordinates, from melon to flukes. P writes into shared scratch registers.
  const cv=document.querySelector('.board-ocean'),g=cv.getContext('2d')
  const {sin,cos,PI,min,max,sqrt,atan2}=Math,T=2*PI
  const sat=x=>min(1,max(0,x)),mod=(x,n)=>(x%n+n)%n
  const ramp=(a,b,x)=>{x=sat((x-a)/(b-a));return x*x*(3-2*x)}
  const seeds=Float32Array.from({length:816},(_,i)=>mod(sin(i*317.381+1.7)*43758.544,1))
  const grey=Array.from({length:128},(_,i)=>'rgba(220,220,220,'+i/127+')')
  let W,H,ink,boost,skin,free,idle,dx,dy,t=0,age=1.71,cycle=0,activeFiberCenterX=0,oceanFiberCenterX=0
  const color=a=>grey[Math.round(sat(a*boost)*127)]
  function line(a,w=1){g.strokeStyle=color(a);g.lineWidth=w;g.stroke()}
  function fill(c){g.fillStyle=c;g.fill()}
  function dot(x,y,r,c){g.beginPath();g.arc(x,y,r,0,T);fill(c)}
  const spine=new Float32Array(39),points=new Float32Array(64)
  const hull=[0,4,8,-19,25,-43,59,-69,110,-92,180,-108,270,-120,360,-123,450,-119,540,-108,620,-91,700,-71,790,-49,870,-32,940,-21,994,-16,994,14,930,18,850,27,770,40,680,57,590,81,500,105,400,118,310,120,210,106,140,86,78,64,37,51,12,35,0,18,0,4]
  let X,Y,w
  function P(s,v=0){
    const j=spine,i=min(11,max(0,s*12|0)),k=s*12-i,a=j[i]+k*(j[i+1]-j[i])
    X=j[i+13]+k*(j[i+14]-j[i+13])-sin(a)*v
    Y=j[i+26]+k*(j[i+27]-j[i+26])+cos(a)*v
  }
  function M(s,v){P(s,v);g.beginPath();g.moveTo(X,Y)}
  function C(a,b,c,d,e,f){
    P(a,b);const x=X,y=Y;P(c,d);const u=X,v=Y;P(e,f);g.bezierCurveTo(x,y,u,v,X,Y)
  }
  function paint(c,a=.23){g.closePath();fill(ink?'#161616':c);line(a,w)}
  function mark(a){g.closePath();if(ink)line(a,w);else fill(color(a))}
  function orca(x,y,L,d,pitch,arch,phase,beat,roll,water,anchor=.4,spread=0){
    const j=spine,p=points
    for(let i=0;i<=12;i++){
      const s=i/12
      j[i]=arch*(s-.38)+beat*(.035+.78*s**2.8)*sin(phase-5.15*s)
      if(i){const a=(j[i]+j[i-1])/2;j[i+13]=j[i+12]+cos(a)/12;j[i+26]=j[i+25]+sin(a)/12}
    }
    w=max(.55,L/300)/L
    g.save()
    if(water!=null){
      g.beginPath();g.ellipse(x,water,L*.51,L*.033,0,0,T);line(.19*sat(1-Math.abs(y-water)/L))
      g.beginPath();g.rect(0,0,W,water);g.clip()
    }
    P(anchor);const ox=X,oy=Y
    g.translate(x,y);g.scale(-d*L,L);g.rotate(-pitch);g.translate(-ox,-oy)
    const turn=sin(phase*.78),h=.282-.052*roll+.015*cos(phase*.45),r=.058*roll
    M(.26,.072);C(.28,.135,.27-.078*roll,.22,.326-.083*roll,.225);C(.39,.23,.4,.154,.383,.08);paint('#242424',.14)
    M(.365,-.111);C(.44,-.125,.448,-h+.024,.555,-h);C(.58,-h,.54,-h+.026,.543,-.176+.042*roll);C(.543,-.132,.563,-.114,.603,-.09);paint('#292929',.34)
    P(.982);g.save();g.translate(X,Y);g.rotate(j[12]-.18*cos(phase-5))
    const b=.32+.52*roll+.12*sin(phase-4.6)+.65*spread
    g.beginPath();g.moveTo(-.065,-.016);g.bezierCurveTo(.01,-.019,.005,-.145*b,.13,-.187*b)
    g.bezierCurveTo(.116,-.128*b,.108,-.096*b,.112,-.055*b);g.quadraticCurveTo(.112,-.016*b,.078,0)
    g.bezierCurveTo(.14,.042*b,.09,.106*b,.136,.199*b);g.bezierCurveTo(.024,.16*b,.009,.038,-.068,.014)
    paint(skin,.34);g.restore()
    for(let i=0;i<64;i+=2){P(hull[i]/1000,hull[i+1]/1000);p[i]=X;p[i+1]=Y}
    M(0,.004)
    for(let i=2;i<64;i+=2){
      const a=max(0,i-4),b=min(62,i+2)
      g.bezierCurveTo(p[i-2]+(p[i]-p[a])/6,p[i-1]+(p[i+1]-p[a+1])/6,p[i]-(p[b]-p[i-2])/6,p[i+1]-(p[b+1]-p[i-1])/6,p[i],p[i+1])
    }
    paint(skin,ink?.42:.43);g.save();g.clip()
    M(.52,-.111);C(.559,-.062,.6,-.024,.647,-.019);C(.617,-.05,.616,-.096,.712,-.082);mark(.21)
    M(-.01,.018);C(.053,.031,.093,.018,.153,.039-r*.35);C(.234,.079-r,.282,.055-r,.385,.087-r)
    C(.473,.115-r,.532,.08-r,.593,.046-r);C(.635,.023-r,.668,.006-r,.768,.002-r*.4)
    C(.69,.018-r*.45,.683,.044-r*.45,.668,.066-r*.3);C(.623,.126,.318,.165,.111,.094);C(.049,.073,-.012,.048,-.01,.018);mark(.53)
    M(.148,-.005-r/2);C(.154,-.032-r/2,.199,-.054-r/2,.254,-.044-r/2);C(.254,-.02-r/2,.198,.002-r/2,.148,-.005-r/2);mark(.68)
    M(.001,.016);C(.041,.03,.09,.014,.135,.038-r*.34);g.strokeStyle='#111';g.stroke()
    P(.128,.003-r*.42);dot(X,Y,.008,'#111');dot(X,Y,.003,'#ddd')
    M(.074,-.068);C(.17,-.115,.293,-.117,.394,-.112);line(.16,w)
    if(boost>1)for(let i=0;i<24;i++){const f=.26+.018*i;M(f,-.08+.036*i/24);C(f+.008,-.052,f+.015,-.048,f+.031,-.033);line(.07,w*.6)}
    g.restore()
    const reach=.464+.045*turn+.036*roll,z=.217+.052*roll-.029*turn
    M(.262,.046-r*.6);C(.269,.118,.308,z-.015,reach-.056,z);C(reach+.034,z+.014,reach+.022,z-.051,reach-.016,z-.088)
    C(.375,.073-r*.4,.329,.021-r*.4,.262,.046-r*.6);paint('#292929');g.restore()
    if(water==null){
      P(1.06)
      for(let i=-1;i<=1;i++){
        g.beginPath();g.moveTo(X,Y+i*.02)
        g.bezierCurveTo(X+.19,Y+i*.08,X+.46,oy+i*.07+.05*sin(t+phase),X+.77,oy+i*.1);line(.16,w)
      }
    }else if(cycle%4===3&&!anchor||cycle%4===0&&roll>.29){
      for(let i=0;i<264;i+=6){
        const s=.17+.81*seeds[i],f=age-(.48+s*.56+seeds[i+2]*.54)
        if(anchor&&(f<0||f>1.28))continue
        const k=mod(age*.78+seeds[i],1)
        P(anchor?s:.086+k*k*.52,(seeds[i+1]-(anchor?0:.5))*(anchor?.09:.183))
        const u=X-ox,v=Y-oy
        const px=x-d*(L*(u*cos(pitch)+v*sin(pitch))+(anchor?f*(27+24*seeds[i+3]):0))
        const py=y+L*(v*cos(pitch)-u*sin(pitch))+(anchor?146*f*f:0)
        if(py>water)continue
        const end=anchor?py:min(water,py+L*.063*k)
        if(!anchor){g.beginPath();g.moveTo(px,py);g.lineTo(px,end);line(.15*seeds[i+2])}
        dot(px,end,.42+.79*seeds[i+2],color(anchor?.3*(1-f*.72):.2))
      }
    }
    P(.18,-.1);const u=X-ox,v=Y-oy
    X=x-d*L*(u*cos(pitch)+v*sin(pitch));Y=y+L*(v*cos(pitch)-u*sin(pitch))
  }
  function ring(x,y,a,r){
    if(a<=0||a>=2.9)return
    const u=a/2.9,b=r*(.16+.86*sqrt(u))
    for(let i=0;i<3;i++){
      const d=b*(1-i*.157)
      g.beginPath();g.ellipse(x,y,d,d*.105,0,.05+i*.48,PI*1.92+i*.53)
      line((.31-.08*i)*(1-u)**1.7*ramp(0,.11,a),i?.8:1.15)
    }
  }
  function impact(x,y,a,s,f=1){
    if(a<0||a>3.6)return
    ring(x,y,a,188*s*f);ring(x,y,a-.31,142*s*f)
    if(a>1.95)return
    g.save();g.translate(x,y);g.scale(s,s)
    const p=sat(a/.98),h=264*p*(1-p)/f,span=(17+77*sqrt(p))*f
    if(p<1)for(let k=-1;k<=1;k+=2){
      g.beginPath();g.moveTo(0,1)
      for(let i=0;i<11;i++){
        const u=(i+.5)/11,j=i*6+32+29*k,b=k*u*span,m=h*(.25+sin(PI*u)*.6+.24*seeds[j])
        g.quadraticCurveTo(b,-m*.32,b+k*m*(.08+.47*u)*f,-m*(.42+seeds[j+2]*.71))
        g.quadraticCurveTo(b+k*m*.18,-m*.41,b+k*span/22,-m*.13)
      }
      if(!ink)fill(color(.09));line(.28*(1-p))
    }
    for(let i=0;i<816;i+=6){
      const z=a-seeds[i+5]*.17,u=seeds[i],vx=(i%12?-1:1)*(17+137*u)*f,vy=(62+184*seeds[i+1])*(1-.21*u)/sqrt(f)
      const y=z*(153*z-vy),k=seeds[i+2],x=vx*(z+.13*k)
      if(y>=0)continue
      g.beginPath();g.moveTo(x,y);g.lineTo(x-vx*.018*k,y+(vy-306*z)*.018*k)
      line((.18+.34*seeds[i+3])*sat(-y/7)*(1-.42*z),.5+1.45*seeds[i+4])
    }
    g.restore()
  }
  function mist(a,s){
    if(a<0||a>1.6)return
    for(let i=0;i<252;i+=6){
      const z=a-.21*seeds[i+2],f=z/1.2
      if(f>0&&f<1)dot(X+(30*seeds[i]-25)*s*z,Y-(32+56*seeds[i+1]-22*z)*s*z,(.6+3*f+seeds[i+3])*s,color(.32*(1-f)**2))
    }
  }
  function horizon(y,amp){
    if(free)return
    for(let j=0;j<7;j++){
      const k=j*.38+t*.37
      g.beginPath()
      for(let x=-10;x<W+15;x+=9){const z=x-dx*.12
        g.lineTo(x,y+j*j*.84+amp*(sin(z*.016-k)+.37*cos(z*.034+k*1.62)+.3*sin(z*.048-k*.76)))}
      line(.033*amp/(1+j*.61),j?.76:1.1)
    }
    for(let i=0;i<420;i+=6){
      const x=mod(seeds[i]*(W+100)+sin(t*.26+i)*11+dx*.1,W+100)-50,z=y+6+seeds[i+1]**2*98
      g.beginPath();g.moveTo(x,z);g.quadraticCurveTo(x+13,z+sin(i+t*.58)*2,x+5+34*seeds[i+2],z-.6);line(.05+.03*sin(t*.7+i),.87)
    }
  }
  function glide(i,y,L,d,s,x,a){
    g.globalAlpha=a
    orca(mod(W*x+L+t*d*s+dx*.058,W+2*L)-L,y+sin(t*.52+i)*8+dy*.054,L,d,.073*cos(t*.52+i),.14+.12*sin(t*.69),i+t*1.91,.42,.19)
    g.globalAlpha=1
  }
  function pod(x,y,L,d,q,small=false){
    const gap=small?3.45:2.94,n=small?2:3,r=small?min(W*.175,L*1.35):W*.317
    g.save()
    const alpha=g.globalAlpha
    for(let i=1;i>=0;i--)for(let j=0;j<n;j++){
      const z=q-i*.92,a=z-j*gap,u=(a-.49)/(gap*.64)
      if(a<0||a>gap+2.1)continue
      const l=L*(1-.24*i),b=y-i*L*.335,start=x+d*((j-n/2)*r-i*l*.42)
      if(a<gap){
        g.globalAlpha=alpha*(small?.66:.89)*ramp(0,.26,a)
        orca(start+d*r*a/gap,b-1.336*u*(1-u)*l,l,d,Math.atan((u-.5)*2.15),.35+.81*sin(PI*sat(u)),4*z,.61,.29,b)
        mist((u-.2)*2.31,l/176);g.globalAlpha=alpha
      }
      impact(start+d*.22*r,b,a-.45,l/560);impact(start+d*.84*r,b,a-gap*.704,l/481)
    }
    g.restore()
  }
  const durations=[6.48,10.75,5.88,6.66]
  function scene(){
    g.clearRect(0,0,W,H)
    dx=W*.6*Math.tanh(panX/W);dy=H*.6*Math.tanh(panY/H)
    const far=H*.528+dy*.075,near=H*.735+dy*.164
    glide(5,H*.81,min(174,W*.225),1,19,.73,.34)
    glide(2,H*.91,min(119,W*.183),-1,14,.26,.24)
    const d=cycle&4?-1:1,L=min(324,max(153,W*.324)),side=W<600?.277:.225
    let x=W*(free?.18+seeds[(cycle+3)%816]*.64:d>0?side:1-side)+dx*.164
    if (cfg?.boardOceanTempo === 'linked' && snapshot?.orcaHub?.runningCount) {
      const bias = Math.min(.24, .08 + snapshot.orcaHub.totalActiveTps / 5000)
      x += (oceanFiberCenterX - x) * bias
    }
    const y=free?H*(.46+seeds[(cycle+11)%816]*.36)+dy*.164:near,q=age,a=cycle%4
    if(idle||a===1)glide(3,far+45,L*.44,-1,17,.84,.23)
    else{
      g.globalAlpha=ramp(0,.78,q)*(1-ramp(durations[a]-.84,durations[a],q))
      pod(W*(d>0?.784:.216)+dx*.075,free?H*.39:far,L*.464,-d,mod(t+1.46,8.28),true)
      g.globalAlpha=1
    }
    horizon(far,2.4)
    if (snapshot?.orcaHub?.runningCount && typeof hubCard !== 'undefined' && hubCard?.el.isConnected) {
      const surfaceRect = cv.getBoundingClientRect(), hubRect = hubCard.el.getBoundingClientRect()
      const sonarX = hubRect.left - surfaceRect.left + hubRect.width * .5
      const sonarY = hubRect.bottom - surfaceRect.top + 12
      ring(sonarX, sonarY, mod(t, 2.9), Math.min(188, W * .24))
      ring(sonarX, sonarY, mod(t + 1.28, 2.9), Math.min(148, W * .19))
    }
    if(!idle || a === 0){
      if(!a){ // Breach
        const breachX=W*(d>0?.68:.32)+dx*.08
        const u=(q-.62)/2.86,r=min(W*.256,L*1.13),h=min(201,y*.51,L*.81),turn=sin(PI*sat(u))
        if(q<4.2)orca(breachX+d*(u-.5)*r,y-4*u*(1-u)*h,L,d,atan2((2*u-1)*h*2.06,r),.34+.95*turn,4.12*q,.66,.88*turn,y)
        impact(breachX-d*r*.59,y,q-.34,L/435);impact(breachX+d*r*.53,y,q-3.13,L/285)
      }else if(a===1)pod(W*.5+dx*.16,y,L*.648,d,q)
      else if(a===2){ // Tail slap
        const hit=sat((q-2.21)/.63)**2.28,u=ramp(.09,1.84,q)*(1-hit)
        orca(x+d*L*(.13-.36*hit),y+L*(.21-.74*u),L,d,.6+.52*u,-.66*u,q*2.65,.26,.25*u,y,.985,u)
        ring(x,y,q-.49,L*.48);impact(x-.15*d*L,y,q-2.74,L/275,1.6)
      }else{ // Spyhop
        const h=ramp(.08,1.74,q)*(1-ramp(3.87,5.61,q))
        orca(x,y+24-h*(.51*L+5*sin(3*q)),L,d,-1.49+.085*sin(1.4*q),.12,1.96*q,.21,.3,y,0)
        ring(x,y,q-.38,.52*L);ring(x,y,q-2.26,.41*L);ring(x,y,q-4.39,.47*L);mist(q-2.07,.57)
      }
    }
    horizon(near,4.4)
  }
  let raf=0,last=0,due=0,speed=1,goal,period,gradient
  function tick(now){
    raf=requestAnimationFrame(tick)
    if(now+.5<due)return
    due=(due&&now-due<period?due:now)+period
    const dt=last?min(.1,(now-last)/1000):0
    last=now
    if (!oceanFiberCenterX) oceanFiberCenterX = activeFiberCenterX || W * .56
    oceanFiberCenterX += (activeFiberCenterX - oceanFiberCenterX) * min(1, dt * 1.7)
    speed+=(goal-speed)*dt*2
    t+=dt*speed
    if(!idle){
      age+=dt*speed
      if(age>=durations[cycle%4])age-=durations[cycle++%4]
    }
    scene()
  }
  let cfg={boardOceanEnabled:true,boardOceanLayout:'horizon',boardOceanTempo:'linked',boardOceanTone:'subtle',boardOceanFps:30,lowPowerRender:false},revision=-1,boardHiddenByHost=false
  let epoch = null
  function presentation(data, fromState = false) {
    if (!data || typeof data !== 'object') return false
    const nextHidden = data.boardPresentation ? data.boardPresentation.visible === false : data.windowState?.visible === false
    if (data.epoch && epoch && data.epoch !== epoch) {
      revision = -1
      layoutSnapshot = undefined
      if (!fromState) { queryRevision++; void load() }
    }
    if (data.epoch) epoch = data.epoch
    if (data.revision < revision) {
      if (!fromState && nextHidden !== boardHiddenByHost) void load()
      return false
    }
    revision = data.revision ?? revision
    cfg=data.oceanSettings||data.globalSettings||cfg
    boardHiddenByHost = nextHidden
    if (boardHiddenByHost) cancelRepaint()
    canvas.classList.toggle('paused',boardHiddenByHost||document.hidden)
    return true
  }
  let wakeFlight
  function wakeBoard(){
    if (!boardHiddenByHost || document.hidden || window.innerWidth <= 64 || window.innerHeight <= 64) return
    if (wakeFlight) return wakeFlight
    const requested = queryRevision
    wakeFlight = plugin.request('board.getState', { scope, idleLimit: 6, expandedLimits: { ...expandedLimits } }).then(next => {
      if (requested !== queryRevision || !presentation(next, true)) return
      applySnapshotMeta(next)
      ensureLayout()
      syncTimer()
      if (!boardHiddenByHost && !canvasReady()) scheduleRepaint()
    }).catch(() => {}).finally(() => { wakeFlight = undefined })
    return wakeFlight
  }
  function ocean(){
    const explicitlyDisabled=cfg?.boardOceanEnabled===false
    if(explicitlyDisabled||boardHiddenByHost||document.hidden||!W||!H){
      cancelAnimationFrame(raf);raf=last=due=0
      if(explicitlyDisabled&&(cv.width!==1||cv.height!==1)){cv.width=1;cv.height=1}
      return
    }
    const hub=snapshot.orcaHub,linked=cfg.boardOceanTempo==='linked'
    idle=linked&&!hub.runningCount&&!hub.waitingCount
    goal=idle?.32:linked?.43+1.18*sat(hub.runningCount*.06+hub.totalActiveTps/240):1
    period=1000/(idle?24:min(Math.max(24,cfg.boardOceanFps || 30),60))
    ink=cfg.boardOceanTone==='wireframe';boost=cfg.boardOceanTone==='crisp'?1.25:1
    free=cfg.boardOceanLayout==='free'
    const r=min(1.25,devicePixelRatio||1,sqrt(1600000/max(1,W*H)))
    const w=max(1,W*r|0),h=max(1,H*r|0)
    if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h}
    g.setTransform(r,0,0,r,0,0);g.lineJoin=g.lineCap='round'
    if(!ink&&!gradient){
      gradient=g.createLinearGradient(0,-.14,0,.14)
      gradient.addColorStop(0,'#3a3a3a');gradient.addColorStop(.6,'#292929');gradient.addColorStop(1,'#353535')
    }
    skin=ink?'#f0f0f0':gradient
    if(!raf)raf=requestAnimationFrame(tick)
  }
  const ctx = edges.getContext('2d')
  let edgeFrame, flows = [], edgeClock = 0, edgeStamp = 0
  // Accumulate only active flow time so pause/resume keeps dot phase continuous.
  function edgeFreeze(now = performance.now()) {
    if (edgeStamp) { edgeClock += now - edgeStamp; edgeStamp = 0 }
    return edgeClock
  }
  function edgeTime(now = performance.now()) {
    if (boardHiddenByHost || document.hidden) return edgeFreeze(now)
    if (!edgeStamp) edgeStamp = now
    else { edgeClock += now - edgeStamp; edgeStamp = now }
    return edgeClock
  }
  function traceEdge({ parent, node, lane }) {
    if (direction === 'lr') {
      const x = parent.x + parent.width, y = parent.y + parent.height / 2
      const end = node.x, targetY = node.y + node.height / 2, bend = Math.max(24, (end - x) * .48)
      ctx.moveTo(x, y)
      ctx.bezierCurveTo(x + bend, y, end - bend, targetY, end, targetY)
      return
    }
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
    for (const edge of flows) {
      const hit = hoveredWorktreeIds?.has(edge.node.row?.worktreeNodeId)
      ctx.beginPath()
      ctx.strokeStyle = hit ? (hoverTone === 'wait' ? '#eab664' : hoverTone === 'idle' ? '#a6a6a6' : '#78c2b4') : '#333333'
      ctx.lineWidth = hit ? 2 / scale : 1 / scale
      ctx.setLineDash([])
      traceEdge(edge)
      ctx.stroke()
    }
    const active = (layout?.output || []).filter(item => item.kind === 'session' && item.status === 'running' && cards.has(item.key))
    if (hubCard?.el.isConnected && active.length) {
      const surfaceRect = canvas.getBoundingClientRect()
      const port = hubCard.el.querySelector('.hub-fiber-port')
      const portRect = (port || hubCard.el).getBoundingClientRect()
      const source = { x: (portRect.left + portRect.width / 2 - surfaceRect.left - panX) / scale,
        y: (portRect.top + portRect.height / 2 - surfaceRect.top - panY) / scale }
      const point = (a, b, c, d, t) => {
        const q = 1 - t
        return { x: q*q*q*a.x + 3*q*q*t*b.x + 3*q*t*t*c.x + t*t*t*d.x,
          y: q*q*q*a.y + 3*q*q*t*b.y + 3*q*t*t*c.y + t*t*t*d.y }
      }
      for (let index = 0; index < active.length; index++) {
        const node = active[index]
        const target = direction === 'lr' ? { x: node.x, y: node.y + node.height * .5 } : { x: node.x + node.width * .5, y: node.y }
        const bend = direction === 'lr' ? Math.max(30, (target.x - source.x) * .48) : Math.max(30, (target.y - source.y) * .48)
        const c1 = direction === 'lr' ? { x: source.x + bend, y: source.y } : { x: source.x, y: source.y + bend }
        const c2 = direction === 'lr' ? { x: target.x - bend, y: target.y } : { x: target.x, y: target.y - bend }
        ctx.beginPath(); ctx.moveTo(source.x, source.y); ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, target.x, target.y)
        ctx.strokeStyle = 'rgba(120,194,180,0.09)'; ctx.lineWidth = 3 / scale; ctx.stroke()
        ctx.beginPath(); ctx.moveTo(source.x, source.y); ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, target.x, target.y)
        ctx.strokeStyle = 'rgba(120,194,180,0.28)'; ctx.lineWidth = 1.1 / scale; ctx.stroke()
        const tps = Math.max(0, node.row?.effectiveTps || 0)
        const progress = (time * (.00008 + Math.min(.00024, tps * .00000008)) + index * .173) % 1
        const warm = index % 3 === 0
        for (let tail = 5; tail >= 0; tail--) {
          const at = Math.max(0, progress - tail * .012)
          const pos = point(source, c1, c2, target, at), radius = (tail ? 2.25 * (1 - tail / 7) : 2.5) / scale
          ctx.beginPath(); ctx.arc(pos.x, pos.y, radius, 0, Math.PI * 2)
          ctx.fillStyle = tail === 0 ? (warm ? '#fae8c0' : '#d9f4ee')
            : warm ? 'rgba(250,232,192,' + ((1 - tail / 6.5) * .62) + ')' : 'rgba(120,194,180,' + ((1 - tail / 6.5) * .68) + ')'
          ctx.fill()
        }
        const waterY = (canvas.clientHeight * .77 - panY) / scale
        let previous = point(source, c1, c2, target, 0)
        for (let step = 1; step <= 24; step++) {
          const next = point(source, c1, c2, target, step / 24)
          if ((previous.y - waterY) * (next.y - waterY) <= 0) {
            ctx.beginPath(); ctx.arc(next.x, waterY, 2 / scale, 0, Math.PI * 2)
            ctx.fillStyle = 'rgba(232,232,232,.85)'; ctx.fill()
            ctx.beginPath(); ctx.ellipse(next.x, waterY, 5 / scale, 1.4 / scale, 0, 0, Math.PI * 2)
            ctx.strokeStyle = 'rgba(220,220,220,.34)'; ctx.lineWidth = .8 / scale; ctx.stroke()
          }
          previous = next
        }
      }
    }
    if (active.length && !boardHiddenByHost && !document.hidden) edgeFrame = setTimeout(() => paintEdges(edgeTime()), 50)
  }

  const icon = kind => kind === 'bot' ? '<svg viewBox="0 0 24 24"><path d="M12 8V4H8"/><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M2 14h2m16 0h2m-13-1v2m6-2v2"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 9h18"/></svg>'
  const mascot = (id, color, outfit) => {
    const hue = color || '#8c8c8c'
    const name = /^(H1|Q1|B1|R3|J1)$/i.test(id || '') ? id.toUpperCase() : 'H1'
    const heads = {
      H1: '<path fill="currentColor" d="M4 10c0-4 3-7 8-7s8 3 8 7v6c0 3-3 5-8 5s-8-2-8-5z"/>',
      Q1: '<path fill="currentColor" d="M3 9 6 5l3 2h6l3-2 3 4v8c-3 4-15 4-18 0z"/><path fill="#101010" d="m4 9 2-2 2 2zm16 0-2-2-2 2z"/>',
      B1: '<path fill="currentColor" d="M11 3h2v3h-2zM4 9c0-2 2-3 4-3h8c2 0 4 1 4 3v8c0 3-3 4-8 4s-8-1-8-4z"/><path fill="#101010" d="M3 11h2v5H3zm16 0h2v5h-2z"/>',
      R3: '<path fill="currentColor" d="M4 8c2-4 5-6 8-6s6 2 8 6v8c0 4-4 6-8 6s-8-2-8-6z"/><path fill="#101010" d="M6 8c2-2 4-3 6-3s4 1 6 3z"/>',
      J1: '<path fill="currentColor" d="m3 8 2-6 5 4h4l5-4 2 6v8c0 4-4 6-9 6s-9-2-9-6z"/><path fill="#101010" d="m4 8 2-3 3 3zm16 0-3-3-3 3z"/>'
    }
    const eyes = name === 'Q1' ? '<path d="M7 11h3m4 0h3" stroke="#101010" stroke-width="1.7"/>'
      : name === 'B1' ? '<circle cx="9" cy="12" r="1.35" fill="#101010"/><circle cx="15" cy="12" r="1.35" fill="#101010"/>'
        : name === 'R3' ? '<path d="m8 12 2-1 2 1 2-1 2 1" stroke="#101010" stroke-width="1.3"/>'
          : name === 'J1' ? '<path d="M8 11h2m4 0h2" stroke="#101010" stroke-width="1.7"/>'
            : '<circle cx="9" cy="11" r="1.2" fill="#101010"/><circle cx="15" cy="11" r="1.2" fill="#101010"/>'
    const scarf = outfit ? '<path d="M5 17c3 2 7 2 10 0l4 2-1 3H7z" fill="#101010" stroke="currentColor"/><path d="m15 19 3 3" stroke="currentColor"/>' : ''
    return '<svg viewBox="0 0 24 24" data-mascot="' + name + '" style="color:' + hue + '">' + heads[name] + '<path fill="#101010" d="M5 14h14v3c-3 2-11 2-14 0z"/>' + eyes + '<path d="M9 17h6" stroke="currentColor" fill="none"/>' + scarf + '</svg>'
  }
  // Codex and Claude match panel-ui.js. Antigravity outline from @lobehub/icons-static-svg.
  const AGENT_BRAND_ICONS = {
    claude: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#D97757" fill-rule="nonzero" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>',
    codex: '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>',
    antigravity: '<svg viewBox="0 0 24 24"><path fill="url(#agy-spectrum)" d="M21.751 22.607c1.34 1.005 3.35.335 1.508-1.508C17.73 15.74 18.904 1 12.037 1 5.17 1 6.342 15.74.815 21.1c-2.01 2.009.167 2.511 1.507 1.506 5.192-3.517 4.857-9.714 9.715-9.714 4.857 0 4.522 6.197 9.714 9.715z"/></svg>'
  }
  const templates = {
    hub: '<span class="hub-dial"><svg class="hub-arc" viewBox="0 0 78 78" aria-hidden="true"><path class="hub-track" d="M 11.3 55 A 32 32 0 1 1 66.7 55"/><path class="hub-rate-arc" d="M 11.3 55 A 32 32 0 1 1 66.7 55"/><defs><linearGradient id="hub-arc-gradient" x1="0%" y1="100%" x2="100%" y2="0%"><stop stop-color="#78c2b4"/><stop offset=".4" stop-color="#d9bd8c"/><stop offset=".72" stop-color="#eab664"/><stop offset="1" stop-color="#fae8c0"/></linearGradient></defs></svg><span class="hub-logo"></span><span class="hub-dial-rate"></span></span><span class="hub-main"><span class="hub-head"><strong class="node-title">Orca 运行中枢</strong><span class="hub-state"></span><span class="hub-mini"></span></span><span class="hub-kpis"><span><small>运行</small><b class="hub-run"></b></span><span><small>静默</small><b class="hub-wait"></b></span><span><small>空闲</small><b class="hub-idle"></b></span><span><small>吞吐</small><b class="hub-tps"></b></span></span><span class="rhythm-well" aria-hidden="true"></span></span><i class="hub-fiber-port" aria-hidden="true"></i>',
    bot: '<div class="node-bot-head" role="button" tabindex="0" data-board-open-bot=""><span class="node-head"><span class="bot-avatar"></span><strong class="node-title"></strong><span class="node-kind">BOT</span></span><span class="node-subline"><span class="node-count"></span><span class="root-rate"></span></span></div><div class="node-ws-list" role="group"></div>',
    worktree: '<span class="node-head"><span class="node-icon"></span><strong class="node-title"></strong><span class="node-kind"></span><span class="node-count"></span></span><span class="node-subline branch"></span>',
    session: `<i class="run-bar"></i><span class="node-head"><span class="agent-mark" aria-hidden="true"></span><strong class="node-title"></strong><span class="node-gear cockpit-gear"><i></i><span class="gear-label"></span><span data-board-elapsed></span></span></span>
      <span class="node-subline"><span class="model"></span><span class="precision"></span><span class="warning"></span></span>
      <span class="node-context"></span>
      <span class="node-telemetry">
        <span class="telemetry-line"><span class="telemetry-label">TPS</span><span class="telemetry-value speed"></span><span class="meter"><span class="meter-fill tps"></span><i class="meter-mark average"></i></span></span>
        <span class="telemetry-line"><span class="telemetry-label">CTX</span><span class="telemetry-value context"></span><span class="meter"><span class="meter-fill ctx"></span><i class="meter-mark redline"></i><i class="meter-mark peak"></i></span></span>
      </span>
      <span class="node-compact-data"><span class="short-speed"></span><span class="short-context"></span></span>
      <span class="cockpit-odo-bar"><i></i><i></i><i></i></span><span class="node-foot"><span class="turns"></span><span class="odo"></span><span class="refetch"></span></span><i class="ctx-waterline"></i>`,
    idle: ''
  }

  function createCard(item) {
    const el = document.createElement(item.kind === 'hub' ? 'article' : item.kind === 'bot' ? 'div' : 'button')
    if (item.kind !== 'hub' && item.kind !== 'bot') el.type = 'button'
    el.className = templates[item.kind] ? 'board-node board-node-' + item.kind : 'board-idle-toggle'
    if (item.kind === 'bot') el.setAttribute('role', 'group')
    el.innerHTML = templates[item.kind] || ''
    const fields = Object.create(null)
    for (const node of el.querySelectorAll('[class]')) for (const name of node.classList) fields[name] = node
    return { el, kind: item.kind, fields, elapsed: el.querySelector('[data-board-elapsed]') }
  }

  const wsIcon = kind => kind === 'folder'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><line x1="6" y1="3" x2="6" y2="15"/><circle cx="18" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M18 9a9 9 0 0 1-9 9"/></svg>'
  function wsRowHtml(group, bot) {
    const total = group.totalSessions
    const tone = group.hasRedlineAlert ? 'err' : group.runningCount > 0 ? 'run' : group.waitingCount > 0 ? 'wait' : 'idle'
    const state = group.runningCount > 0 ? group.runningCount + ' 运行' : group.waitingCount > 0 ? group.waitingCount + ' 静默' : '空闲'
    const stateCls = group.runningCount > 0 ? 'run' : group.waitingCount > 0 ? 'wait' : 'idle'
    const detail = group.worktrees.map(tree => {
      const status = tree.hasRedlineAlert ? '告警' : tree.runningCount > 0 ? tree.runningCount + ' 运行' : tree.waitingCount > 0 ? tree.waitingCount + ' 静默' : '空闲'
      const host = tree.hostId && tree.hostId !== 'local' ? tree.hostId + ' · ' : ''
      return tree.branchLabel + ' · ' + worktreeTotals(tree) + ' 会话 · ' + status + ' · ' + host + (tree.workspacePath || tree.worktreeId || tree.id)
    }).join('\n')
    const tooltip = group.repoName + (group.worktreeCount > 1 ? ' ×' + group.worktreeCount : '') + '\n' + detail
    return '<div class="node-ws-item" role="button" tabindex="0" data-board-open-worktree="' + group.primaryWorktreeId +
      '" data-worktree-ids="' + group.matchWorktreeIds.join(',') + '" data-ws-tone="' + tone + '" title="' + tooltip.replace(/"/g, '&quot;') + '">' +
      '<i class="ws-dot ' + tone + '"></i><span class="ws-icon">' + wsIcon(group.isHome ? 'folder' : 'branch') + '</span>' +
      '<span class="ws-name">' + group.repoName + '</span>' +
      (group.worktreeCount >= 2 ? '<span class="ws-mult">×' + group.worktreeCount + '</span>' : '') +
      '<span class="ws-state ' + stateCls + '">' + state + '</span><span class="ws-count">' + total + '</span></div>'
  }
  function renderBotWorktrees(card, row) {
    const { fields } = card
    const list = fields['node-ws-list']
    if (!list) return
    const groups = groupBotWorktrees(row, snapshot.managedWorktrees)
    const expanded = Boolean(expandedBotWs[row.id])
    const hasToggle = groups.length > WS_COLLAPSE_LIMIT
    const visible = expanded || !hasToggle ? groups : groups.slice(0, WS_COLLAPSE_LIMIT)
    const key = row.id + '|' + expanded + '|' + visible.map(group => group.groupKey + ':' + group.matchWorktreeIds.join(',') + ':' + group.runningCount + ':' + group.waitingCount + ':' + group.totalSessions + ':' + (group.hasRedlineAlert ? 1 : 0)).join(';')
    if (card.wsKey !== key) {
      list.innerHTML = visible.map(group => wsRowHtml(group, row)).join('') +
        (hasToggle ? '<div class="node-ws-toggle" role="button" tabindex="0" data-board-toggle-bot-ws="' + row.id + '">' +
          (expanded ? '收起至前 ' + WS_COLLAPSE_LIMIT + ' 个' : '展开其余 ' + (groups.length - WS_COLLAPSE_LIMIT) + ' 个工作区') + '</div>' : '')
      card.wsKey = key
    }
    applyHoverHighlight()
  }
  function applyHoverHighlight() {
    const hovered = hoveredWorktreeIds
    const sessionCards = [...cards.values()].filter(card => card.item?.kind === 'session' && card.el?.classList)
    // When no visible session matches (folded/off-viewport), keep only the row hover and dim nothing.
    const anyHit = Boolean(hovered) && sessionCards.some(card => hovered.has(card.item.row?.worktreeNodeId))
    for (const card of sessionCards) {
      const hit = Boolean(hovered && hovered.has(card.item.row?.worktreeNodeId))
      card.el.classList.toggle('is-ws-highlight', hit)
      card.el.classList.toggle('is-ws-dim', anyHit && !hit)
    }
  }

  function updateCard(card, item) {
    const { el, fields, elapsed } = card
    const { row, kind } = item
    const field = name => fields[name]
    el.dataset.boardKey = item.key
    if (kind !== 'hub') {
      el.style.width = item.width + 'px'
      el.style.height = item.height + 'px'
    }
    if (kind === 'session') {
      el.dataset.boardOpenSession = row.key
      el.dataset.boardKey = item.key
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
    if (kind === 'collapse') {
      el.dataset.boardCollapse = row.id
      text(el, '收起本区空闲')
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
    const title = kind === 'bot' ? row.botName : row.repoName || row.title || row.sessionId
    text(field('node-title'), title)
    attr(el, 'title', kind === 'worktree' ? title + ' · ' + row.branchLabel : title)
    if (kind === 'hub') {
      if (!card.segments) {
        field('hub-logo').innerHTML = sonarGraphicHtml()
        field('rhythm-well').innerHTML = '<i class="r-seg"></i>'.repeat(28)
        card.segments = field('rhythm-well').children
      }
      const sonar = row.hasRedlineAlert ? 'is-err' : row.runningCount > 0 && row.totalActiveTps >= 300 ? 'is-over' : row.runningCount > 0 ? '' : row.waitingCount > 0 ? 'is-wait' : 'is-idle'
      el.classList.remove('is-over', 'is-wait', 'is-err', 'is-idle')
      if (sonar) el.classList.add(sonar)
      text(field('hub-mini'), row.botCount + ' BOT · ' + row.standaloneWorktreeCount + ' 独立区')
      text(field('hub-state'), row.runningCount ? 'D · RUN' : row.waitingCount ? 'N · WAIT' : 'P · IDLE')
      text(field('hub-run'), row.runningCount)
      text(field('hub-wait'), row.waitingCount)
      text(field('hub-idle'), row.idleCount + row.foldedIdleCount)
      text(field('hub-tps'), rate(row.totalActiveTps))
      text(field('hub-dial-rate'), rate(row.totalActiveTps, 0))
      field('hub-rate-arc').style.visibility = row.loadRatio > 0 ? 'visible' : 'hidden'
      field('hub-rate-arc').style.strokeDasharray = '134'
      field('hub-rate-arc').style.strokeDashoffset = String(134 * (1 - row.loadRatio))
      return
    }
    if (kind === 'bot') {
      const avatar = row.avatarUrl
        ? '<img src="' + row.avatarUrl + '" alt="" loading="lazy" onerror="this.replaceWith(this.parentNode.__fallback())">'
        : mascot(row.mascotId, row.avatarColor, row.avatarOutfit)
      if (card.avatarKey !== (row.avatarUrl || row.mascotId + ':' + row.avatarColor + ':' + row.avatarOutfit)) {
        const slot = field('bot-avatar')
        slot.innerHTML = avatar
        slot.__fallback = () => { const node = document.createElement('span'); node.innerHTML = mascot(row.mascotId, row.avatarColor, row.avatarOutfit); return node.firstElementChild }
        card.avatarKey = row.avatarUrl || row.mascotId + ':' + row.avatarColor + ':' + row.avatarOutfit
      }
      if (field('node-bot-head')) field('node-bot-head').dataset.boardOpenBot = row.id
      attr(el, 'title', row.botName + (row.botFolder ? ' · ' + row.botFolder : ''))
      text(field('node-count'), row.managedWorktreeCount + ' 工作区 · ' + row.runningCount + ' 运行 / ' + (row.idleCount + row.foldedIdleCount) + ' 空闲')
      text(field('root-rate'), rate(row.totalActiveTps))
      renderBotWorktrees(card, row)
      return
    }
    if (kind === 'worktree') {
      if (card.icon !== 'branch') { field('node-icon').innerHTML = icon('branch'); card.icon = 'branch' }
      text(field('node-kind'), row.isStandalone ? '独立工作区' : '托管工作区')
      text(field('branch'), row.repoName + ' / ' + row.branchLabel)
      text(field('node-count'), row.runningCount + row.waitingCount + row.idleCount + row.foldedIdleCount)
      return
    }
    const status = row.boardStatus === 'running' ? 'is-run' : row.boardStatus === 'waiting_idle' ? 'is-wait' : 'is-idle'
    el.className = 'board-node board-node-session cockpit-card ' + status
    field('node-gear').className = 'node-gear cockpit-gear ' + status
    const parts = [row.cachedInputTokens, row.freshInputTokens, row.totalOutputTokens]
    const total = parts.reduce((sum, n) => sum + n, 0)
    Array.from(field('cockpit-odo-bar').children).forEach((bar, i) => { bar.style.flex = total ? String(parts[i]) : '1' })
    field('cockpit-odo-bar').classList.toggle('unknown', !total)
    const brand = field('agent-mark')
    if (brand.dataset.brandAgent !== row.agent) {
      brand.dataset.brandAgent = row.agent
      brand.innerHTML = AGENT_BRAND_ICONS[row.agent] || AGENT_BRAND_ICONS.codex
    }
    attr(el, 'data-status', row.liveState === 'blocked' ? 'blocked' : row.boardStatus)
    attr(el, 'data-zone', row.tpsZone)
    text(field('gear-label'), row.boardStatus === 'running' ? 'D · RUN' : row.gearLabel)
    text(field('model'), row.agent + ' · ' + (row.model?.split('/').at(-1) || '未知模型'))
    const host = row.hostId && row.hostId !== 'local' ? row.hostId : 'local'
    const sessionId = String(row.orcaSessionId || row.sessionId || row.key || '')
    const sessionKind = row.liveKind === 'terminal' ? 'terminal' : row.liveKind === 'chat' ? 'chat' : 'history'
    text(field('node-context'), [host !== 'local' ? host : '', row.workspace, sessionId.slice(0, 8), sessionKind].filter(Boolean).join(' · '))
    attr(el, 'title', [row.title, host, row.workspace, row.agent, sessionId, sessionKind, row.boardStatus].filter(Boolean).join(' · '))
    text(field('precision'), row.tpsPrecision === 'estimated' ? '~EST' : 'MS')
    text(field('warning'), row.liveState === 'blocked' ? '待确认' : row.needsCompact ? '待压缩' : '')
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

  function syncRhythm() {
    if (!snapshot?.orcaHub) return
    const segments = hubCard?.segments
    const active = segments && !document.hidden && !boardHiddenByHost
    if (!active) {
      clearInterval(rhythmTimer)
      rhythmTimer = undefined
      if (segments) for (const segment of segments) segment.className = 'r-seg'
      return
    }
    if (rhythmTimer != null) return
    const beat = () => {
      rhythmBeat = (rhythmBeat + 1) % 28
      for (let i = 0; i < 28; i++) {
        const distance = (rhythmBeat - i + 28) % 28
        segments[i].className = 'r-seg ' + (distance < 2 ? 'peak' : distance < 5 ? 'wave' : i < snapshot.orcaHub.loadRatio * 28 ? 'lit' : '')
      }
    }
    beat()
    rhythmTimer = setInterval(beat, snapshot.orcaHub.runningCount > 0 ? 160 : 900)
  }

  function tickElapsed() {
    if (!snapshot || document.hidden || boardHiddenByHost) return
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

  function mountHub(item) {
    if (!hubCard) {
      hubCard = createCard(item)
      hubLayer.appendChild(hubCard.el)
    }
    if (hubCard.item !== item) {
      updateCard(hubCard, item)
      hubCard.item = item
    }
    hubCard.el.classList.toggle('paused', boardHiddenByHost || document.hidden)
  }

  let inFlight, reloadQueued = false
  function rebuildLayout(compact = compactAt(scale)) {
    layout = buildLayout(snapshot, compact, direction)
    layoutSnapshot = snapshot
    layoutDirection = direction
  }

  function ensureLayout() {
    if (!snapshot) return false
    if (!layout || layoutSnapshot !== snapshot || layoutDirection !== direction) rebuildLayout()
    return true
  }

  function canvasReady() {
    return !document.hidden && canvas.clientWidth >= 64 && canvas.clientHeight >= 64
  }

  function cancelRepaint() {
    clearTimeout(repaintTimer)
    repaintTimer = undefined
  }

  function scheduleRepaint(attempt = 0) {
    if (boardHiddenByHost) return cancelRepaint()
    if (repaintTimer != null || attempt >= 12) return
    repaintTimer = setTimeout(() => {
      repaintTimer = undefined
      if (boardHiddenByHost) return
      if (!canvasReady()) return scheduleRepaint(attempt + 1)
      if (!ensureLayout()) return
      if (fitPending && !userViewportDirty) fitToView()
      else syncTimer()
    }, 50)
  }

  let savedViewport, viewportTimer
  function saveViewport() {
    if (!window.__OMTC_FLOATING__ || !snapshot || fitPending) return
    const next = { scale, panX, panY }
    if (savedViewport && savedViewport.scale === scale && savedViewport.panX === panX && savedViewport.panY === panY) return
    savedViewport = next
    clearTimeout(viewportTimer)
    viewportTimer = setTimeout(() => {
      void plugin.request('board.saveViewport', next).catch(() => { if (savedViewport === next) savedViewport = undefined })
    }, 100)
  }

  function viewport() {
    if (!layout && snapshot) ensureLayout()
    if (!layout || boardHiddenByHost || document.hidden) return
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = window.devicePixelRatio || 1
    if (w < 64 || h < 64) { scheduleRepaint(); return }
    W=w; H=h
    const activeRows = layout.output.filter(item => item.kind === 'session' && item.status === 'running')
    activeFiberCenterX = activeRows.length
      ? activeRows.reduce((sum, item) => sum + panX + (item.x + item.width / 2) * scale, 0) / activeRows.length
      : W * .56
    mountHub(layout.hub)
    ocean()
    const box = { left: -panX / scale, top: -panY / scale, right: (w - panX) / scale, bottom: (h - panY) / scale }
    canvas.classList.toggle('is-lod-compact', layout.compact)
    mount(visibleCards(layout.output, box, selected).slice(0, MAX_CARDS - 1))
    syncRhythm()
    if (!clocks.size || document.hidden) { clearInterval(timer); timer = undefined }
    else if (timer == null) timer = setInterval(tickElapsed, 1000)
    if (edges.width !== Math.round(w * ratio)) edges.width = Math.round(w * ratio)
    if (edges.height !== Math.round(h * ratio)) edges.height = Math.round(h * ratio)
    flows = layout.edges.filter(({ parent, node }) => {
      const left = Math.min(parent.x, node.x) - 120, right = Math.max(parent.x + parent.width, node.x + node.width) + 120
      const top = Math.min(parent.y, node.y) - 120, bottom = Math.max(parent.y + parent.height, node.y + node.height) + 120
      return right >= box.left && left <= box.right && bottom >= box.top && top <= box.bottom
    })
    paintEdges(edgeTime())
    readout.value = Math.round(scale * 100) + '%'
    canvas.style.backgroundPosition = panX + 'px ' + panY + 'px'
    saveViewport()
    applyHoverHighlight()
  }

  function safeInsets() {
    const height = hubCard?.el.offsetHeight || 94
    return { left: 12, top: Math.max(116, height + 22) }
  }

  function focusComfortView(inset, availableWidth, availableHeight, overview = false) {
    if (direction === 'lr' && !overview) {
      panX = inset.left + 12
      panY = inset.top + 8
      return
    }
    panX = inset.left + Math.max(0, (availableWidth - layout.width * scale) / 2)
    panY = inset.top + Math.max(0, (availableHeight - layout.height * scale) / 2)
  }

  function fitToView(overview = false) {
    fitPending = true
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!snapshot?.orcaHub || boardHiddenByHost || !canvasReady()) return
    rebuildLayout(compactAt(1))
    mountHub(layout.hub)
    const inset = safeInsets(), availableWidth = Math.max(1, w - inset.left - 24), availableHeight = Math.max(1, h - inset.top - 24)
    const available = () => Math.min(availableWidth / Math.max(1, layout.width), availableHeight / Math.max(1, layout.height))
    const comfortMin = 0.88
    const fitScale = () => !overview && direction === 'lr'
      ? Math.max(comfortMin, Math.min(1, availableWidth / Math.max(1, layout.width)))
      : Math.max(overview ? 0.42 : comfortMin, Math.min(1, available()))
    scale = fitScale()
    if (layout.compact !== compactAt(scale)) {
      rebuildLayout()
      const refinedScale = fitScale()
      // Keep the first safe fit if the smaller layout would cross back over the LOD threshold.
      if (layout.compact === compactAt(refinedScale)) scale = refinedScale
    }
    focusComfortView(inset, availableWidth, availableHeight, overview)
    fitPending = false
    userViewportDirty = false
    viewport()
  }

  function focusCard(key) {
    scale = Math.max(0.9, scale)
    rebuildLayout()
    const item = layout.byKey.get(key)
    if (!item) return fitToView()
    selected = key
    panX = canvas.clientWidth / 2 - (item.x + item.width / 2) * scale
    panY = canvas.clientHeight / 2 - (item.y + item.height / 2) * scale
    fitPending = false
    userViewportDirty = true
    viewport()
  }

  function applySnapshotMeta(next) {
    snapshot = next
    dockMode = next.windowState?.dockMode === 'vertical' ? 'vertical' : 'horizontal'
    directionByMode = next.windowState?.directionByMode || { horizontal: 'lr', vertical: 'lr' }
    direction = directionByMode[dockMode] === 'tb' ? 'tb' : 'lr'
    canvas.classList.toggle('is-vertical', dockMode === 'vertical')
    canvas.classList.toggle('is-horizontal', dockMode === 'horizontal')
    for (const button of document.querySelectorAll('[data-board-dock]')) attr(button, 'aria-pressed', button.dataset.boardDock === dockMode)
    for (const button of document.querySelectorAll('[data-board-direction]')) attr(button, 'aria-pressed', button.dataset.boardDirection === direction)
    notice.hidden = true
    const c = next.counts
    for (const [name, value] of Object.entries({ running: c.running, waiting: c.waiting, idle: c.idle + c.foldedIdle, tps: rate(c.totalActiveTps) })) {
      text(document.querySelector('[data-count="' + name + '"]'), value)
    }
    syncControls()
    empty.hidden = next.sessions.length > 0
    empty.querySelector('[data-board-toggle-idle]').hidden = true
  }

  function render(next) {
    const view = next.windowState?.boardViewport
    if (!snapshot && view && [view.scale, view.panX, view.panY].every(Number.isFinite)) {
      scale = clamp(view.scale)
      panX = view.panX
      panY = view.panY
      savedViewport = view
      fitPending = false
      userViewportDirty = true
    }
    presentation(next, true)
    applySnapshotMeta(next)
    if (boardHiddenByHost || !canvasReady()) {
      ensureLayout()
      if (boardHiddenByHost || document.hidden) syncTimer()
      scheduleRepaint()
      return
    }
    if (focusBranch) {
      const { id, offset } = focusBranch
      focusBranch = null
      const rows = next.sessions.filter(row => (row.rootId === id || row.worktreeNodeId === id) && row.boardStatus === 'idle')
      focusCard('session:' + rows[offset]?.key)
    } else if (fitPending && !userViewportDirty && next.orcaHub) fitToView()
    else {
      ensureLayout()
      viewport()
    }
  }

  function syncControls(){
    for (const button of document.querySelectorAll('[data-board-scope]')) attr(button, 'aria-pressed', button.dataset.boardScope === scope)
    for (const button of document.querySelectorAll('[data-board-card-mode]')) attr(button, 'aria-pressed', button.dataset.boardCardMode === cardMode)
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
      rebuildLayout()
      if (anchor) {
        const nextItem = layout.byKey.get(anchor.key)
        panX = px - (nextItem.x + (wx - anchor.x) * nextItem.width / anchor.width) * scale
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
    if (event.ctrlKey || event.metaKey) setZoom(scale * Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY)
    else if (direction === 'lr') {
      panY -= event.deltaY
      panX -= event.deltaX
      userViewportDirty = true
      viewport()
    } else {
      panX -= Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY
      userViewportDirty = true
      viewport()
    }
  }, { passive: false })
  canvas.addEventListener('dblclick', event => { if (!event.target.closest('button,.board-node')) fitToView() })
  let jumping = false
  const hoverTarget = target => {
    const row = target.closest?.('.node-ws-item')
    const ids = row?.dataset.worktreeIds?.split(',').filter(Boolean)
    return ids?.length ? { ids, tone: row.dataset.wsTone } : null
  }
  nodes.addEventListener('pointerover', event => {
    const hover = hoverTarget(event.target)
    if (!hover) return
    hoveredWorktreeIds = new Set(hover.ids)
    hoverTone = hover.tone
    applyHoverHighlight()
    if (layout) paintEdges(edgeTime())
  })
  nodes.addEventListener('pointerout', event => {
    if (!hoveredWorktreeIds) return
    const from = hoverTarget(event.target)
    if (!from) return
    if (hoverTarget(event.relatedTarget)) return
    hoveredWorktreeIds = undefined
    hoverTone = undefined
    applyHoverHighlight()
    if (layout) paintEdges(edgeTime())
  })
  document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const toggle = event.target.closest?.('[data-board-toggle-bot-ws]')
    if (toggle) { event.preventDefault(); toggle.click(); return }
    const item = event.target.closest?.('[data-board-open-worktree],[data-board-open-bot]')
    if (item) { event.preventDefault(); item.click() }
  })
  document.addEventListener('click', async event => {
    const toggle = event.target.closest?.('[data-board-toggle-bot-ws]')
    if (toggle) {
      const id = toggle.dataset.boardToggleBotWs
      expandedBotWs[id] = !expandedBotWs[id]
      if (snapshot) { rebuildLayout(); viewport() }
      return
    }
    const wsItem = event.target.closest?.('[data-board-open-worktree]')
    if (wsItem) {
      if (jumping) return
      selected = event.target.closest('.board-node')?.dataset.boardKey
      jumping = true
      try {
        const result = await plugin.request('board.openNode', { kind: 'worktree', id: wsItem.dataset.boardOpenWorktree })
        if (!result.ok) throw new Error(result.hint)
      } catch (error) {
        notice.hidden = false
        text(notice, error.message || '暂时无法打开目标')
      } finally { jumping = false }
      return
    }
    const button = event.target.closest('button,.node-bot-head,[data-board-open-session]')
    if (!button) return
    const data = button.dataset
    if (data.boardDock) {
      dockMode = data.boardDock === 'vertical' ? 'vertical' : 'horizontal'
      direction = directionByMode[dockMode] || 'lr'
      await plugin.request('board.setDockMode', { mode: dockMode })
      render({ ...snapshot, windowState: { ...snapshot.windowState, dockMode, directionByMode } })
      fitToView()
      return
    }
    if (data.boardDirection) {
      direction = data.boardDirection === 'tb' ? 'tb' : 'lr'
      directionByMode = { ...directionByMode, [dockMode]: direction }
      await plugin.request('board.setDirection', { direction })
      render({ ...snapshot, windowState: { ...snapshot.windowState, directionByMode } })
      fitToView()
      return
    }
    if (data.boardFocus) return focusCard(data.boardFocus)
    if (data.boardCollapse) {
      delete expandedLimits[data.boardCollapse]
      focusBranch = { id: data.boardCollapse, offset: 0 }
      queryRevision++
      return load()
    }
    if (data.boardMore) {
      const id = data.boardMore, offset = expandedLimits[id] || 6
      focusBranch = { id, offset }
      expandedLimits[id] = offset + 6
      queryRevision++
      return load()
    }
    if (data.boardScope || data.boardToggleIdle != null) {
      scope = data.boardScope || (scope === 'all' ? 'active' : 'all')
      try { localStorage.setItem('omtc.board.scope', scope) } catch {}
      syncControls()
      fitPending = true
      userViewportDirty = false
      focusBranch = selected = null
      queryRevision++
      void load()
    } else if (data.boardCardMode) {
      cardMode = data.boardCardMode === 'telemetry' ? 'full' : data.boardCardMode === 'compact' ? 'compact' : 'lod'
      try { localStorage.setItem('omtc.board.cardMode', cardMode) } catch {}
      syncControls()
      if (snapshot) fitToView()
    } else if (data.boardZoom === 'fit') fitToView(true)
    else if (data.boardZoom === 'comfort') fitToView()
    else if (data.boardZoom) {
      const rect = canvas.getBoundingClientRect()
      setZoom(scale * (data.boardZoom === 'in' ? 1.15 : 1 / 1.15), rect.left + rect.width / 2, rect.top + rect.height / 2)
    } else if (!jumping && (data.boardOpenBot || data.boardOpenSession)) {
      selected = data.boardKey ?? event.target.closest('.board-node')?.dataset.boardKey
      jumping = true
      try {
        const target = data.boardOpenBot ? { kind: 'bot', id: data.boardOpenBot } : data.boardOpenSession ? { kind: 'session', key: data.boardOpenSession } : { kind: 'worktree', id: data.boardOpenWorktree }
        const result = await plugin.request('board.openNode', target)
        if (!result.ok) throw new Error(result.hint)
      } catch (error) {
        notice.hidden = false
        text(notice, error.message || '暂时无法打开目标')
      } finally { jumping = false }
    }
  })
  new ResizeObserver(() => {
    if (boardHiddenByHost || !canvasReady()) return
    if (fitPending && !userViewportDirty) fitToView()
    else if (ensureLayout()) viewport()
  }).observe(canvas)
  plugin.on('ready', load)
  plugin.on('board.presentation', data => {
    const wasHidden = boardHiddenByHost
    if (!presentation(data)) return
    if (boardHiddenByHost) return syncTimer()
    if (!ensureLayout()) { if (!inFlight) void load(); return }
    if (fitPending && !userViewportDirty && canvasReady()) fitToView()
    else if (wasHidden || !canvasReady()) scheduleRepaint()
    else viewport()
  })
  plugin.on('board.changed', load)
  plugin.on('board.fit', fitToView)
  plugin.on('ui', event => {
    if (event?.event === 'fit') fitToView()
    if (event?.event === 'refresh') void load()
  })
  let timer
  function syncTimer() {
    clearInterval(timer)
    timer = undefined
    clearTimeout(edgeFrame)
    edgeFrame = undefined
    if (boardHiddenByHost || document.hidden) edgeFreeze()
    canvas.classList.toggle('paused', boardHiddenByHost || document.hidden)
    hubCard?.el.classList.toggle('paused', boardHiddenByHost || document.hidden)
    syncRhythm()
    ocean()
    viewport()
  }
  document.addEventListener('visibilitychange', () => {
    syncTimer()
    if (!document.hidden && !boardHiddenByHost) scheduleRepaint()
  })
  window.addEventListener('focus', wakeBoard)
  syncControls()
  syncTimer()
  void load()
})()
