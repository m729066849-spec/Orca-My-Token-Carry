const API = '/share/api'
const utf8 = new TextEncoder()
const one = id => document.getElementById(id)
const list = value => Array.isArray(value) ? value : []
const string = value => typeof value === 'string' ? value : ''
const hide = (node, hidden) => { node.hidden = hidden }
const display = value => string(value).replace(/(?:\b[A-Z]:[\\/]Users[\\/]|\/(?:home|Users)\/)[^\\/\s"'<>]+|\/root(?=\/)/gi, '~')
const date = value => Number.isFinite(value) ? new Date(value).toLocaleString('zh-CN') : ''
const icons = {
  shield: 'M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11',
  bot: 'M12 8V4H8 M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2 M2 14h2m16 0h2m-7-1v2m-6-2v2',
  'arrow-right': 'M5 12h14m-7-7 7 7-7 7',
  menu: 'M4 6h16M4 12h16M4 18h16',
  refresh: 'M3 12a9 9 0 0 1 15-6.7L21 8m0-5v5h-5m5 4a9 9 0 0 1-15 6.7L3 16m0 5v-5h5',
  panel: 'M3 5h18v14H3zM15 5v14',
  logout: 'M10 17l5-5-5-5m5 5H3m11-8h5a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-5',
  plus: 'M12 5v14M5 12h14',
  up: 'm6 15 6-6 6 6',
  paperclip: 'm21 11-8.5 8.5a5 5 0 0 1-7-7l9-9a3 3 0 0 1 4.2 4.2l-9 9a1 1 0 0 1-1.4-1.4l8.5-8.5',
  square: 'M5 5h14v14H5z',
  send: 'm22 2-7 20-4-9-9-4 20-7ZM22 2 11 13',
  x: 'm18 6-12 12M6 6l12 12',
  message: 'M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z',
  image: 'M3 3h18v18H3zM3 17l6-6 4 4 3-3 5 5M8 8h.01',
  terminal: 'm4 7 5 5-5 5m8 0h8',
  check: 'm5 12 4 4L19 6',
  alert: 'M12 8v4m0 4h.01M3 20h18L12 4Z'
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value)
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', icons[name])
  svg.append(path)
  return svg
}

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = display(text)
  return node
}

function button(label, symbol, action, compact = false) {
  const node = element('button', compact ? 'button icon-button' : 'button')
  node.type = 'button'
  node.append(icon(symbol))
  if (compact) {
    node.setAttribute('aria-label', label)
    node.title = label
  } else node.append(label)
  if (action) node.addEventListener('click', action)
  return node
}

const state = { signedIn: false, auth: 0, sessions: [], current: null, listing: false, drawer: false, sidebar: false }
let toastTimer
function toast(text, failed = true) {
  const node = one('toast')
  node.replaceChildren(icon(failed ? 'alert' : 'check'), display(text))
  hide(node, false)
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => hide(node, true), 3800)
}

const errorLabels = {
  session_conflict: '会话分配冲突，请重试。', session_limit: '已达到访客会话数量上限。',
  forbidden: '当前操作不可用。', rate_limited: '操作过于频繁，请稍后再试。',
  not_found: '当前内容已不可用，请刷新。', unauthorized: '登录已失效，请重新登录。'
}

async function request(path, { body, signal, anonymous = false } = {}) {
  const auth = state.auth
  const response = await fetch(API + path, {
    credentials: 'same-origin', signal,
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  })
  if (response.status === 401 && !anonymous && auth === state.auth) showLogin(errorLabels.unauthorized)
  const result = response.status === 204 ? {} : await response.json()
  if (!response.ok) throw Object.assign(new Error('Share request failed'), { code: result?.error, status: response.status })
  return result
}

const current = session => state.current === session && state.signedIn
const sessionPath = session => '/sessions/' + encodeURIComponent(session.id)
const sessionRequest = (session, path, body, signal = session.abort.signal) => request(sessionPath(session) + path, { signal, body })
const fail = (error, fallback, session) => {
  if (error?.name !== 'AbortError' && (session ? current(session) : state.signedIn)) toast(errorLabels[error?.code] || fallback)
}

function connection(status) {
  const label = one('connection')
  label.dataset.state = status
  label.textContent = ({ opening: '连接中', online: '已连接', reconnecting: '已断开，重连中', ended: '实时流已结束' })[status]
}

function closeSession() {
  const session = state.current
  if (!session) return
  state.current = null
  session.source?.close()
  session.abort.abort()
  clearTimeout(session.itemsTimer)
  clearTimeout(session.workersTimer)
  for (const attachment of session.attachments) URL.revokeObjectURL(attachment.preview)
}

function showLogin(status = '请输入访客 Token 以访问共享会话。') {
  closeSession()
  state.auth++
  state.signedIn = false
  state.sessions = []
  state.listing = false
  one('bot-name').textContent = 'Bot 外部共享'
  one('token').value = ''
  one('message').value = ''
  one('queue').checked = false
  for (const id of ['sessions', 'messages', 'attachments', 'items', 'item-detail', 'workers', 'model', 'effort']) one(id).replaceChildren()
  hide(one('toast'), true)
  hide(one('workspace'), true)
  hide(one('login'), false)
  one('login-status').textContent = status
}

async function login(token) {
  one('login-submit').disabled = true
  try {
    await request('/login', { body: { token }, anonymous: true })
  } catch {
    showLogin('登录失败，请检查访客 Token 后重试。')
    return
  } finally {
    one('token').value = ''
    one('login-submit').disabled = false
  }
  showWorkspace()
}

function showWorkspace() {
  state.auth++
  state.signedIn = true
  hide(one('login'), true)
  hide(one('workspace'), false)
  const auth = state.auth
  void refreshWorkspace().then(() => {
    if (state.auth === auth && !state.current) openSession(state.sessions[0] || null)
  })
}

async function refreshWorkspace() {
  const auth = state.auth
  await Promise.all([
    request('/bots').then(result => {
      if (state.auth === auth) one('bot-name').textContent = display(list(result.bots)[0]?.name) || 'Bot 外部共享'
    }).catch(error => fail(error, '暂时无法读取 Bot 信息。')),
    request('/sessions').then(result => {
      if (state.auth !== auth) return
      state.sessions = list(result.sessions).filter(row => string(row.id))
      renderSessions()
      if (state.current && !state.sessions.some(row => row.id === state.current.id)) openSession(state.sessions[0] || null)
    }).catch(error => fail(error, '暂时无法读取会话列表，请刷新。'))
  ])
}

const sessionTitle = row => display(row.title) || '会话 ' + display(row.id.slice(-8))
function renderSessions() {
  const rows = state.sessions.map(row => {
    const node = button(sessionTitle(row), 'message', () => openSession(row))
    node.className = 'row'
    node.lastChild.remove()
    const copy = element('span', 'row-copy')
    copy.append(element('span', '', sessionTitle(row)), element('small', '', date(row.createdAt)))
    node.append(copy)
    node.setAttribute('aria-current', String(state.current?.id === row.id))
    return node
  })
  one('sessions').replaceChildren(...(rows.length ? rows : [element('p', 'empty', '暂无会话')]))
}

async function createSession() {
  if (state.listing) return
  state.listing = true
  const auth = state.auth
  one('new-session').disabled = true
  try {
    const { session } = await request('/sessions', { body: {} })
    if (state.auth !== auth) return
    const id = string(session?.id) || string(session?.sessionId)
    if (!id) throw new Error('Missing session')
    const row = { id, createdAt: session.createdAt }
    state.sessions = [row, ...state.sessions.filter(existing => existing.id !== id)]
    openSession(row)
  } catch (error) { fail(error, '新建会话失败。') }
  finally {
    if (state.auth === auth) state.listing = false
    one('new-session').disabled = false
  }
}

const overlay = matchMedia('(max-width: 980px)')
function renderSidebars() {
  one('layout').classList.toggle('drawer-open', state.drawer)
  one('layout').classList.toggle('sessions-open', state.sidebar)
  hide(one('drawer'), !state.drawer)
  hide(one('backdrop'), !state.sidebar && !(state.drawer && overlay.matches))
  one('drawer-toggle').setAttribute('aria-expanded', String(state.drawer))
  one('sessions-toggle').setAttribute('aria-expanded', String(state.sidebar))
}

function openSession(row) {
  state.sidebar = false
  renderSidebars()
  if (row && state.current?.id === row.id) return
  closeSession()
  const session = row && {
    id: row.id, abort: new AbortController(), items: new Map(), fullText: new Map(), removed: new Set(), rows: new Map(),
    media: new Map(), attachments: [], uploaded: new Set(), historyVersion: 0, working: false, loading: true, pinned: true,
    itemListSeq: 0, itemDetailSeq: 0, workersSeq: 0, optionsSeq: 0, streamGeneration: 0
  }
  state.current = session
  one('session-title').textContent = row ? sessionTitle(row) : '访客会话'
  one('message').value = ''
  one('file-picker').value = ''
  for (const id of ['messages', 'attachments', 'items', 'item-detail', 'workers']) one(id).replaceChildren()
  hide(one('options'), true)
  hide(one('options-hint'), true)
  hide(one('attachments'), true)
  hide(one('composer'), !session)
  hide(one('older'), true)
  hide(one('chat-empty'), false)
  one('chat-empty').textContent = session ? '正在加载消息…' : '新建会话后即可发送消息。'
  renderSessions()
  if (!session) return connection('opening')
  connection('opening')
  renderComposer(session)
  void loadOptions(session)
  void refreshItems(session)
  void refreshWorkers(session)
  void readTail(session).finally(() => { if (current(session) && !session.source) openEvents(session) })
}

const validCursor = cursor => typeof cursor?.epoch === 'string' && Number.isSafeInteger(cursor.sequence) && cursor.sequence >= 0
const newerThan = (next, previous) => !previous || typeof previous.revision !== 'number' || typeof next.revision !== 'number' || next.revision > previous.revision
const turnOf = value => value?.turn || value

function textSlot(item) {
  const body = item.body
  if (body?.kind === 'message' && ['assistant', 'reasoning'].includes(body.role) && body.blocks?.length === 1 && body.blocks[0]?.type === 'text') {
    return { target: body.blocks[0], key: 'text', active: body.completedAt === undefined }
  }
  if (body?.kind === 'tool-call' && body.output) return { target: body.output, key: 'head', active: body.state === 'running' && body.completedAt === undefined }
  return null
}

function mergePage(session, page, mode, meta = page) {
  const rebuild = mode === 'tail'
  const older = mode === 'older'
  const cursor = rebuild ? page.liveCursor ?? page.window?.nextCursor : page.cursor
  if (!rebuild && !older && validCursor(cursor) && validCursor(session.cursor)) {
    if (cursor.epoch !== session.cursor.epoch) return false
    if (cursor.sequence < session.cursor.sequence) return true
  }
  const deleted = new Set(list(page.removedItemIds))
  const changes = new Map()
  for (const raw of list(page.items)) {
    const id = raw?.itemId
    if (typeof id !== 'string' || (older && (session.removed.has(id) || deleted.has(id)))) continue
    const before = changes.get(id) || (!rebuild && !deleted.has(id) ? session.items.get(id) : undefined)
    if (!newerThan(raw, before)) continue
    let item = raw
    const append = item.textAppend ?? item.toolOutputAppend
    if (append !== undefined) {
      item = structuredClone(raw)
      const slot = textSlot(item)
      const staged = changes.get(id)
      const priorSlot = staged && textSlot(staged)
      const base = staged ? (priorSlot?.active && !staged.shortened ? priorSlot.target[priorSlot.key] : undefined)
        : (!rebuild && !deleted.has(id) ? session.fullText.get(id) : undefined)
      if (!slot || typeof base !== 'string' || append?.from !== base.length || typeof append.text !== 'string') return false
      slot.target[slot.key] = base + append.text
      delete item.textAppend
      delete item.toolOutputAppend
    }
    changes.set(id, item)
  }

  if (rebuild) {
    session.historyVersion++
    session.items.clear()
    session.fullText.clear()
    session.removed.clear()
    session.cursor = undefined
    session.epoch = page.epoch
  }
  for (const id of deleted) {
    if (older && session.items.has(id)) continue
    session.items.delete(id)
    session.fullText.delete(id)
    session.removed.add(id)
  }
  const endedTurns = new Set()
  for (const [id, item] of changes) {
    session.items.set(id, item)
    session.removed.delete(id)
    if (!older) {
      const slot = textSlot(item)
      if (slot?.active && !item.shortened && typeof slot.target[slot.key] === 'string') session.fullText.set(id, slot.target[slot.key])
      else session.fullText.delete(id)
    }
    const turn = turnOf(item.body)
    if (item.body?.kind === 'turn' && typeof turn.turnId === 'string' && turn.state !== 'running') endedTurns.add(turn.turnId)
  }
  if (!older) {
    const latest = turnOf(meta.latestTurn ?? page.latestTurn)
    const working = meta.working ?? page.working
    if (rebuild || latest || typeof working === 'boolean') session.working = working === true || latest?.state === 'running'
    else if (endedTurns.size) session.working = false
    else if (list(page.items).some(item => item?.body?.kind === 'turn' && turnOf(item.body).state === 'running')) session.working = true
    for (const [id] of session.fullText) if (endedTurns.has(session.items.get(id)?.turnScope?.turnId)) session.fullText.delete(id)
    if (rebuild && (working === false || (latest?.state && latest.state !== 'running'))) session.fullText.clear()
    if (validCursor(cursor)) session.cursor = cursor
  }
  if (rebuild || older) session.olderCursor = page.hasOlder && validCursor(page.window?.nextCursor) ? page.window.nextCursor : null
  session.loading = false
  session.loadFailed = false
  renderHistory(session, older)
  renderComposer(session)
  return true
}

async function historyPage(session, cursor) {
  const query = '?limit=50' + (cursor ? '&cursor=' + encodeURIComponent(JSON.stringify(cursor)) : '')
  const { history } = await sessionRequest(session, '/history' + query)
  if (!history?.page || history.ok === false) throw new Error('History unavailable')
  return history.page
}

async function readTail(session) {
  const version = session.historyVersion
  try {
    const page = await historyPage(session)
    if (current(session) && version === session.historyVersion && !mergePage(session, page, 'tail')) throw new Error('Invalid history')
  } catch (error) {
    if (current(session)) {
      session.loading = false
      session.loadFailed = true
      renderHistory(session)
      fail(error, '消息加载失败，请刷新。', session)
    }
  }
}

async function loadOlder() {
  const session = state.current
  if (!session?.olderCursor || session.loadingOlder || session.recovering) return
  const version = session.historyVersion
  session.loadingOlder = true
  one('older').disabled = true
  try {
    const page = await historyPage(session, session.olderCursor)
    if (current(session) && session.historyVersion === version && (!page.epoch || !session.epoch || page.epoch === session.epoch)) mergePage(session, page, 'older')
  } catch (error) { fail(error, '更早消息加载失败，请重试。', session) }
  finally {
    session.loadingOlder = false
    if (current(session)) one('older').disabled = false
  }
}

function subscribe(session, cursor) {
  if (!current(session) || session.source?.readyState !== EventSource.OPEN) return
  session.subscription?.abort()
  const subscription = new AbortController()
  session.subscription = subscription
  const signal = AbortSignal.any([subscription.signal, session.abort.signal])
  void sessionRequest(session, '/subscribe', validCursor(cursor) ? { cursor } : {}, signal).then(result => {
    if (result.subscription?.ok === false) throw new Error('Subscription refused')
  }).catch(error => {
    if (signal.aborted || !current(session)) return
    connection('reconnecting')
    fail(error, '实时订阅暂不可用，请刷新。', session)
  })
}

async function recoverStream(session) {
  if (session.recovering || session.recoveryAttempted) return
  session.recoveryAttempted = true
  session.recovering = true
  connection('reconnecting')
  await readTail(session)
  session.recovering = false
  subscribe(session)
}

function openEvents(session) {
  session.source?.close()
  session.subscription?.abort()
  const source = new EventSource(API + '/events', { withCredentials: true })
  session.source = source
  const active = () => current(session) && session.source === source
  let seenOpen = false
  let checkingAuth = false
  source.onopen = () => {
    if (!active()) return
    connection('online')
    if (!session.recovering) subscribe(session, seenOpen ? session.cursor : undefined)
    if (seenOpen) {
      void refreshItems(session)
      void refreshWorkers(session)
    }
    seenOpen = true
  }
  source.onerror = () => {
    if (!active()) return
    session.subscription?.abort()
    connection('reconnecting')
    if (!checkingAuth) {
      checkingAuth = true
      void request('/sessions', { signal: session.abort.signal }).catch(() => {}).finally(() => { checkingAuth = false })
    }
  }
  source.onmessage = message => {
    if (!active()) return
    let data
    try { data = JSON.parse(message.data) } catch { return }
    if (data?.type === 'status') {
      connection(data.connected ? 'online' : 'reconnecting')
      return
    }
    if (data?.type === 'items-changed') {
      clearTimeout(session.itemsTimer)
      session.itemsTimer = setTimeout(() => { void refreshItems(session) }, 180)
      return
    }
    if (data?.sessionId !== session.id) return
    if (data.type === 'workers-changed') {
      clearTimeout(session.workersTimer)
      session.workersTimer = setTimeout(() => { void refreshWorkers(session) }, 180)
      return
    }
    const event = data.event
    if (!event || session.recovering) return
    if (event.type === 'end') return connection('ended')
    const rebuild = event.type === 'reset' || event.type === 'snapshot'
    const page = rebuild ? event.page : event.type === 'batch' ? event.batch : null
    if (!page) return
    const merged = mergePage(session, page, rebuild ? 'tail' : 'batch', event)
    if (merged) {
      if (rebuild) session.recoveryAttempted = false
      connection('online')
    } else if (session.recoveryAttempted) {
      connection('reconnecting')
      toast('实时内容无法同步，请刷新会话。')
    } else void recoverStream(session)
  }
}

function inlineMarkdown(node, text) {
  const syntax = /\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\[([^\]\n]+)\]\(([^\s)]+)\)/g
  let offset = 0
  for (const match of text.matchAll(syntax)) {
    node.append(text.slice(offset, match.index))
    if (match[1] !== undefined) node.append(element('code', '', match[1]))
    else if (match[2] !== undefined) node.append(element('strong', '', match[2]))
    else {
      let link
      try { link = new URL(match[4]) } catch {}
      if (link && ['http:', 'https:'].includes(link.protocol) && !link.username && !link.password) {
        const anchor = element('a', '', match[3])
        anchor.href = link.href
        anchor.target = '_blank'
        anchor.rel = 'noopener noreferrer'
        node.append(anchor)
      } else node.append(match[3])
    }
    offset = match.index + match[0].length
  }
  node.append(text.slice(offset))
}

function markdown(node, text) {
  const source = display(text)
  const fence = /(?:^|(?<=\n))\x60{3}[^\n]*\n([\s\S]*?)(?:\n?\x60{3}(?=\r?\n|$)|$)/g
  let offset = 0
  for (const match of source.matchAll(fence)) {
    inlineMarkdown(node, source.slice(offset, match.index))
    const pre = element('pre')
    pre.append(element('code', '', match[1]))
    node.append(pre)
    offset = match.index + match[0].length
  }
  inlineMarkdown(node, source.slice(offset))
}

function visualNode(result) {
  const preview = result?.attachment ?? result?.visual ?? result
  const value = preview?.preview ?? preview
  if (!value || value.ok === false) return null
  const mime = string(value.mimeType || value.mime || preview.mimeType || preview.mime).toLowerCase().split(';')[0].trim()
  const base64 = string(value.base64 || value.contentBase64)
  if (/^image\/[a-z0-9.+-]+$/.test(mime) && base64 && /^[a-z0-9+/]+={0,2}$/i.test(base64)) {
    const image = element('img')
    image.alt = '会话图片'
    image.src = 'data:' + mime + ';base64,' + base64
    return image
  }
  let html = string(value.html || value.srcdoc)
  if (!html && mime === 'text/html') {
    html = string(value.text || value.content)
    if (!html && base64) {
      try { html = new TextDecoder().decode(Uint8Array.from(atob(base64), ch => ch.charCodeAt(0))) } catch {}
    }
  }
  if (!html) return null
  const frame = element('iframe')
  frame.title = 'HTML 视觉预览'
  frame.setAttribute('sandbox', '')
  frame.srcdoc = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; form-action \'none\'; base-uri \'none\'">' + display(html)
  return frame
}

function mediaBlock(session, block) {
  const node = element('figure', 'media', '附件不可预览')
  const managed = block.path?.match?.(/(?:^|[\\/])agent-session-attachments[\\/]([a-z0-9_-]+)[\\/]/i)?.[1]
  const uploadId = string(block.uploadId) || (managed && (session.uploaded.has(managed) || /^[a-f0-9-]{36}$/i.test(managed)) ? managed : '')
  if (!uploadId) return node
  node.textContent = '正在读取附件…'
  if (!session.media.has(uploadId)) {
    const preview = sessionRequest(session, '/attachments/read?uploadId=' + encodeURIComponent(uploadId)).catch(error => {
      if (error.status === 401 || error.name === 'AbortError') return null
      return sessionRequest(session, '/visuals/read', { uploadId }).catch(() => null)
    })
    session.media.set(uploadId, preview)
  }
  void session.media.get(uploadId).then(result => {
    if (!current(session) || !node.isConnected) return
    const view = visualNode(result)
    if (view) {
      node.replaceChildren(view)
      view.addEventListener('load', () => { if (current(session) && session.pinned) scrollBottom() }, { once: true })
      if (session.pinned) scrollBottom()
    } else node.textContent = '附件不可预览'
  })
  return node
}

const roleNames = { assistant: 'Bot', user: '你', reasoning: '思考过程', system: '系统' }
const kindNames = { turn: '运行', status: '状态', approval: '审批', question: '提问', diff: '变更' }
const stateNames = { running: '运行中', working: '处理中', completed: '已完成', failed: '失败', canceled: '已取消', done: '已完成', stopped: '已停止', needs_you: '待你回答', planned: '待处理', waiting: '等待中', idle: '空闲' }
const stateLabel = value => Object.hasOwn(stateNames, value) ? stateNames[value] : display(value)

function messageBody(session, body) {
  const node = element('div', 'bubble')
  for (const block of list(body.blocks)) {
    if (block?.type === 'text') {
      const text = element('div', 'message-text')
      if (body.role === 'assistant' || body.role === 'reasoning') markdown(text, block.text)
      else text.textContent = display(block.text)
      node.append(text)
    } else if (['image-ref', 'visual', 'visual-ref'].includes(block?.type)) node.append(mediaBlock(session, block))
    else node.append(element('div', 'summary-card', display(block?.title || block?.toolName || block?.type) || '会话内容'))
  }
  return node
}

function disclosure(label, symbol, running = false) {
  const details = element('details', 'fold')
  const summary = element('summary')
  const line = element('span', 'summary-line')
  line.append(icon(symbol), element('span', '', label))
  if (running) line.append(element('span', 'pulse'))
  summary.append(line)
  details.append(summary)
  return details
}

function messageRow(session, item) {
  const body = item.body || {}
  const row = element('article', body.role === 'user' ? 'message user' : 'message')
  if (body.kind === 'message') {
    const content = messageBody(session, body)
    if (body.role === 'reasoning') {
      const fold = disclosure('思考过程', 'message')
      fold.append(content)
      row.append(fold)
    } else row.append(element('span', 'message-label', roleNames[body.role] || '消息'), content)
  } else if (body.kind === 'tool-call') {
    const name = string(body.title || body.toolName) || '工具调用'
    const fold = disclosure([name, stateLabel(body.state)].filter(Boolean).join(' · '), 'terminal', body.state === 'running')
    if (string(body.output?.head)) fold.append(element('pre', '', body.output.head))
    for (const block of list(body.output?.blocks)) if (['image-ref', 'visual', 'visual-ref'].includes(block?.type)) fold.append(mediaBlock(session, block))
    row.append(fold)
  } else if (['image-ref', 'visual', 'visual-ref'].includes(body.kind)) row.append(mediaBlock(session, body))
  else {
    const summary = element('div', 'summary-card')
    summary.append(element('strong', '', kindNames[body.kind] || '会话事件'))
    const detail = string(body.title || body.summary || body.message || body.text) || stateLabel(turnOf(body).state)
    if (detail) summary.append(element('div', 'detail-text', detail))
    row.append(summary)
  }
  return row
}

function scrollBottom() {
  const scroller = one('scroller')
  scroller.scrollTop = scroller.scrollHeight
}

function renderHistory(session, older = false) {
  const host = one('messages')
  const scroller = one('scroller')
  const top = scroller.getBoundingClientRect().top
  const anchor = older || !session.pinned ? [...session.rows.entries()].find(([, row]) => row.node.getBoundingClientRect().bottom > top && session.items.has(row.item.itemId)) : null
  const offset = anchor?.[1].node.getBoundingClientRect().top
  for (const [id, row] of session.rows) {
    if (!session.items.has(id)) {
      row.node.remove()
      session.rows.delete(id)
    }
  }
  const bySequence = (a, b) => (a.sequence ?? a.observedAt ?? 0) - (b.sequence ?? b.observedAt ?? 0)
  let next = host.firstChild
  for (const item of [...session.items.values()].sort(bySequence)) {
    let row = session.rows.get(item.itemId)
    if (row?.item !== item) {
      const node = messageRow(session, item)
      if (row?.node === next) next = node
      const details = node.querySelector('details')
      if (details) details.open = row?.node.querySelector('details')?.open || false
      if (row) row.node.replaceWith(node)
      row = { node, item }
      session.rows.set(item.itemId, row)
    }
    if (row.node !== next) host.insertBefore(row.node, next)
    next = row.node.nextSibling
  }
  hide(one('older'), !session.olderCursor)
  one('older').disabled = Boolean(session.loadingOlder)
  const empty = one('chat-empty')
  hide(empty, session.items.size > 0)
  empty.textContent = session.loading ? '正在加载消息…' : session.loadFailed ? '消息暂不可用。' : '暂无消息，发送一条消息开始聊天。'
  if (anchor) scroller.scrollTop += session.rows.get(anchor[0]).node.getBoundingClientRect().top - offset
  else if (session.pinned && !older) scrollBottom()
}

function renderComposer(session) {
  const attachmentsReady = session.attachments.every(entry => entry.uploadId)
  const running = session.working || session.sending
  one('send').disabled = Boolean(session.sending || !attachmentsReady)
  one('message').readOnly = Boolean(session.sending)
  one('attach').disabled = Boolean(session.sending || session.attachments.length >= 20)
  one('cancel').disabled = Boolean(session.cancelling)
  hide(one('cancel'), !running)
}

function operationSucceeded(result) {
  const status = result?.status
  const refusal = result?.refusal
  if (result?.ok === false || refusal || ['error', 'failed', 'refused', 'rejected', 'stale', 'conflict'].includes(status)) throw new Error('Operation failed')
}

async function sendMessage(event) {
  event.preventDefault()
  const session = state.current
  if (!session || session.sending || session.attachments.some(entry => !entry.uploadId)) return
  const input = one('message')
  const text = input.value
  if (!text.trim()) return toast('请输入消息。')
  if (utf8.encode(text).length > 262144) return toast('消息超过 262144 字节，请缩短后发送。')
  const images = session.attachments.map(entry => entry.uploadId)
  session.sending = true
  renderComposer(session)
  try {
    const { result } = await sessionRequest(session, '/send', { text, ...(images.length ? { images } : {}), ...(one('queue').checked ? { queue: true } : {}) })
    operationSucceeded(result)
    if (!current(session)) return
    input.value = ''
    for (const attachment of session.attachments) URL.revokeObjectURL(attachment.preview)
    session.attachments = []
    renderAttachments(session)
  } catch (error) { fail(error, '消息发送失败，请重试。', session) }
  finally {
    session.sending = false
    if (current(session)) renderComposer(session)
  }
}

async function cancelRun() {
  const session = state.current
  if (!session || session.cancelling) return
  session.cancelling = true
  renderComposer(session)
  try {
    const { result } = await sessionRequest(session, '/cancel', {})
    operationSucceeded(result)
  } catch (error) { fail(error, '打断请求失败，请重试。', session) }
  finally {
    session.cancelling = false
    if (current(session)) renderComposer(session)
  }
}

function modelChoices(select, choices, selected, placeholder) {
  const options = new Map()
  for (const choice of choices) if (choice.value && !options.has(choice.value)) options.set(choice.value, choice.label || choice.value)
  if (selected && !options.has(selected)) options.set(selected, selected)
  const option = (value, label) => {
    const node = element('option', '', label)
    node.value = value
    return node
  }
  select.replaceChildren(option('', placeholder), ...Array.from(options, ([value, label]) => option(value, label)))
  select.options[0].disabled = true
  select.value = selected
  return options.size
}

function renderOptions(session) {
  const options = session.options
  hide(one('options'), !options)
  hide(one('options-hint'), !session.optionsFailed)
  if (!options) return
  const model = string(options.current?.model)
  const effort = string(options.current?.effort)
  const models = list(options.models)
  const selected = models.find(entry => (entry?.id ?? entry?.value) === model)
  const efforts = [...list(selected?.efforts), ...list(selected?.chatEfforts)]
  const choice = (value, key) => typeof value === 'string' ? { value } : { value: string(value?.[key]), label: string(value?.label) }
  const modelCount = modelChoices(one('model'), models.map(entry => choice(entry, 'id')), model, '模型')
  const effortCount = modelChoices(one('effort'), efforts.map(entry => choice(entry, 'value')), effort, '推理强度')
  one('model').disabled = Boolean(session.changingOptions || !modelCount)
  one('effort').disabled = Boolean(session.changingOptions || !effortCount)
}

async function loadOptions(session) {
  const seq = ++session.optionsSeq
  try {
    const { options } = await sessionRequest(session, '/options')
    if (!current(session) || seq !== session.optionsSeq) return
    session.options = options && options.ok !== false ? options : null
  } catch {
    if (!current(session) || seq !== session.optionsSeq) return
    session.options = null
  }
  session.optionsFailed = !session.options
  renderOptions(session)
}

async function setOption(key, value) {
  const session = state.current
  if (!session || session.changingOptions || !value) return
  session.changingOptions = true
  one('model').disabled = one('effort').disabled = true
  try {
    const { results } = await sessionRequest(session, '/options', { options: { [key]: value } })
    list(results).forEach(operationSucceeded)
    if (current(session)) await loadOptions(session)
  } catch (error) {
    fail(error, '模型设置更新失败。', session)
    if (current(session)) await loadOptions(session)
  } finally {
    session.changingOptions = false
    if (current(session)) renderOptions(session)
  }
}

const chunkSize = 384 * 1024
function renderAttachments(session) {
  const host = one('attachments')
  host.replaceChildren(...session.attachments.map(entry => {
    const node = element('div', 'attachment')
    const preview = element('img')
    preview.alt = ''
    preview.src = entry.preview
    const copy = element('div')
    const progress = entry.uploadId ? '已上传' : entry.failed ? '上传失败' : '上传中 ' + entry.progress + '%'
    copy.append(element('div', 'attachment-name', entry.file.name), element('small', '', progress))
    node.append(preview, copy)
    if (entry.failed) node.append(button('重试上传', 'refresh', () => { void upload(session, entry) }, true))
    const remove = button('移除图片', 'x', () => {
      entry.abort?.abort()
      URL.revokeObjectURL(entry.preview)
      session.attachments = session.attachments.filter(item => item !== entry)
      renderAttachments(session)
    }, true)
    remove.disabled = Boolean(session.sending)
    node.append(remove)
    return node
  }))
  hide(host, !session.attachments.length)
  renderComposer(session)
}

function encodeChunk(chunk) {
  let binary = ''
  for (let start = 0; start < chunk.length; start += 8192) binary += String.fromCharCode(...chunk.subarray(start, start + 8192))
  return btoa(binary)
}

async function upload(session, entry) {
  if (entry.uploading || !current(session)) return
  const abort = new AbortController()
  entry.abort = abort
  entry.uploading = true
  entry.failed = false
  entry.progress = 0
  const signal = AbortSignal.any([abort.signal, session.abort.signal])
  const file = entry.file
  renderAttachments(session)
  try {
    const { uploadId } = await sessionRequest(session, '/uploads/start', { name: file.name, byteLength: file.size }, signal)
    if (!string(uploadId)) throw new Error('Missing upload ID')
    const path = '/uploads/' + encodeURIComponent(uploadId)
    let offset = 0
    do {
      const bytes = new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer())
      const result = await sessionRequest(session, path + '/append', { offset, contentBase64: encodeChunk(bytes) }, signal)
      operationSucceeded(result.result)
      offset += bytes.length
      entry.progress = file.size ? Math.floor(100 * offset / file.size) : 100
      if (current(session) && !signal.aborted) renderAttachments(session)
    } while (offset < file.size)
    const committed = await sessionRequest(session, path + '/commit', {}, signal)
    if (!string(committed.uploadId)) throw new Error('Missing committed upload ID')
    entry.uploadId = committed.uploadId
    session.uploaded.add(entry.uploadId)
  } catch (error) {
    if (signal.aborted) return
    entry.failed = true
    fail(error, '图片上传失败，可重试或移除。', session)
  } finally {
    entry.uploading = false
    if (current(session) && !signal.aborted) renderAttachments(session)
  }
}

function addFiles(files) {
  const session = state.current
  if (!session || session.sending) return
  const existing = session.attachments.length
  if (existing + files.length > 20) return toast('每条消息最多添加 20 张图片。')
  if (files.some(file => !file.type.startsWith('image/'))) return toast('请选择图片文件。')
  if (files.some(file => file.size > 50 * 1024 * 1024)) return toast('单张图片不能超过 50 MiB。')
  if (files.some(file => !file.name.trim() || file.name.length > 200)) return toast('图片文件名长度不能超过 200 个字符。')
  const entries = files.map(file => ({ file, preview: URL.createObjectURL(file), progress: 0 }))
  session.attachments.push(...entries)
  for (const entry of entries) void upload(session, entry)
}

const itemKey = item => item?.number != null ? String(item.number) : string(item?.uid || item?.id)
const itemTitle = item => [item?.number != null ? '#' + item.number : '', display(item?.title)].filter(Boolean).join(' ') || 'Item'
const itemRoute = id => '/items/' + encodeURIComponent(id)

function renderItems(session) {
  const rows = list(session.itemList).filter(item => itemKey(item)).map(item => {
    const id = itemKey(item)
    const node = element('button', 'row')
    node.type = 'button'
    node.setAttribute('aria-current', String(session.detailId === id))
    const copy = element('span', 'row-copy')
    copy.append(element('span', '', itemTitle(item)), element('small', '', [stateLabel(item.status), item.question && item.status !== 'needs_you' ? '有待回答问题' : ''].filter(Boolean).join(' · ')))
    node.append(icon('message'), copy)
    node.addEventListener('click', () => {
      if (session.detailId === id) return
      session.detailId = id
      session.detail = null
      one('item-detail').replaceChildren(element('p', 'empty', '正在加载详情…'))
      renderItems(session)
      void refreshDetail(session, id)
    })
    return node
  })
  one('items').replaceChildren(...(rows.length ? rows : [element('p', 'empty', session.itemError ? '暂时无法读取 Items。' : '暂无 Items。')]))
}

async function refreshItems(session) {
  if (!current(session)) return
  const seq = ++session.itemListSeq
  const detail = session.detailId ? refreshDetail(session, session.detailId) : null
  try {
    const { items } = await sessionRequest(session, '/items')
    if (!current(session) || seq !== session.itemListSeq) return
    session.itemList = list(items)
    session.itemError = false
  } catch {
    if (!current(session) || seq !== session.itemListSeq) return
    session.itemError = true
  }
  renderItems(session)
  await detail
}

async function refreshDetail(session, id) {
  const seq = ++session.itemDetailSeq
  try {
    const { item } = await sessionRequest(session, itemRoute(id))
    if (!current(session) || session.detailId !== id || seq !== session.itemDetailSeq) return
    renderDetail(session, id, item)
  } catch (error) {
    if (!current(session) || session.detailId !== id || seq !== session.itemDetailSeq) return
    if (error.status === 404 || !session.detail) {
      session.detail = null
      one('item-detail').replaceChildren(element('p', 'empty', 'Item 详情暂不可用。'))
    }
  }
}

function decisionForm(session, id, question) {
  const form = element('form')
  const decisions = list(question.decisions)
  if (question.text) form.append(element('p', 'detail-text', question.text))
  const controls = decisions.map((decision, questionIndex) => {
    const group = element('fieldset', 'decision')
    group.append(element('legend', '', decision?.question || '选择答复'))
    const replies = list(decision?.replies).filter(reply => typeof reply?.label === 'string').map(reply => {
      const label = element('label', 'reply')
      const input = element('input')
      input.type = decision.multi === true ? 'checkbox' : 'radio'
      input.name = 'decision-' + questionIndex
      input.value = reply.label
      const copy = element('span', '', reply.label)
      if (reply.recommended) copy.append(element('small', '', '推荐'))
      if (reply.detail) copy.append(element('small', '', reply.detail))
      label.append(input, copy)
      group.append(label)
      return input
    })
    const other = element('input')
    other.type = 'text'
    other.maxLength = 8000
    other.placeholder = '其他答复（可选）'
    other.setAttribute('aria-label', '其他答复')
    group.append(other)
    form.append(group)
    return { replies, other }
  })
  const freeText = element('textarea')
  if (!controls.length) {
    freeText.rows = 2
    freeText.required = true
    freeText.maxLength = 8000
    freeText.placeholder = '输入答复'
    freeText.setAttribute('aria-label', '答复')
    form.append(freeText)
  }
  const submit = button('提交回答', 'check')
  submit.type = 'submit'
  form.append(submit)
  form.addEventListener('submit', event => {
    event.preventDefault()
    if (!controls.length) {
      if (!freeText.value.trim()) return toast('请输入答复。')
      void postComment(session, id, { text: freeText.value.trim(), questionId: question.eventId }, form, submit)
      return
    }
    const answers = controls.map(({ replies, other }, questionIndex) => {
      const labels = replies.filter(input => input.checked).map(input => input.value)
      const value = other.value.trim()
      return { questionIndex, labels, ...(value ? { other: value } : {}) }
    }).filter(answer => answer.labels.length || answer.other)
    if (!answers.length) return toast('请选择选项或输入答复。')
    void postComment(session, id, { answers }, form, submit)
  })
  return form
}

function renderDetail(session, id, item) {
  if (!item) return
  const question = item.question
  const eventId = string(question?.eventId)
  const host = one('item-detail')
  const title = itemTitle(item)
  const status = stateLabel(item.status)
  const description = display(item.description)
  const previous = session.detail
  if (previous?.id === id && previous.eventId === eventId) {
    previous.heading.textContent = title
    previous.status.textContent = status
    previous.description.textContent = description
    hide(previous.description, !description)
    hide(previous.waiting, Boolean(question) || item.status !== 'needs_you')
    return
  }
  const card = element('div', 'detail-card')
  const heading = element('strong', '', title)
  const statusNode = element('span', 'muted', status)
  const desc = element('p', 'detail-text', description)
  const waiting = element('p', 'muted', '等待问题详情。')
  hide(desc, !description)
  hide(waiting, Boolean(question) || item.status !== 'needs_you')
  card.append(heading, statusNode, desc, waiting)
  if (question) card.append(eventId ? decisionForm(session, id, question) : element('p', 'detail-text', question.text || '等待问题详情。'))
  const form = element('form')
  const label = element('label', 'field', '普通评论')
  const input = element('textarea')
  input.rows = 2
  input.maxLength = 8000
  input.required = true
  label.append(input)
  const submit = button('发送评论', 'send')
  submit.type = 'submit'
  form.append(label, submit)
  form.addEventListener('submit', event => {
    event.preventDefault()
    const text = input.value.trim()
    if (!text) return toast('请输入评论。')
    void postComment(session, id, { text, plain: true }, form, submit)
  })
  card.append(form)
  host.replaceChildren(card)
  session.detail = { id, eventId, heading, status: statusNode, description: desc, waiting }
}

async function postComment(session, id, body, form, submit) {
  if (session.commenting || !current(session) || session.detailId !== id) return
  session.commenting = submit.disabled = true
  try {
    const { result } = await sessionRequest(session, itemRoute(id) + '/comment', body)
    operationSucceeded(result)
    if (!current(session)) return
    form.reset()
    toast(body.plain ? '评论已发送。' : '回答已提交。', false)
    await refreshItems(session)
  } catch (error) {
    fail(error, '提交失败，请核对最新 Item 详情。', session)
    await refreshItems(session)
  } finally { session.commenting = submit.disabled = false }
}

async function refreshWorkers(session) {
  if (!current(session)) return
  const seq = ++session.workersSeq
  try {
    const { workers } = await sessionRequest(session, '/workers')
    if (!current(session) || seq !== session.workersSeq) return
    const rows = list(workers?.workers).map(worker => {
      const node = element('article', 'worker')
      node.append(element('strong', '', worker?.title || 'Worker'), element('p', 'muted', [display(worker?.agent), stateLabel(worker?.state)].filter(Boolean).join(' · ')))
      if (typeof worker?.summary === 'string') node.append(element('p', 'detail-text', worker.summary))
      return node
    })
    one('workers').replaceChildren(...(rows.length ? rows : [element('p', 'empty', '暂无 Worker。')]))
  } catch {
    if (current(session) && seq === session.workersSeq) one('workers').replaceChildren(element('p', 'empty', '暂时无法读取 Workers。'))
  }
}

async function refresh() {
  const node = one('refresh')
  if (node.disabled) return
  node.disabled = true
  try {
    await refreshWorkspace()
    const session = state.current
    if (!state.signedIn || !session || session.recovering) return
    session.source?.close()
    session.source = null
    session.subscription?.abort()
    session.recoveryAttempted = false
    connection('opening')
    await Promise.all([readTail(session), loadOptions(session), refreshItems(session), refreshWorkers(session)])
    if (current(session)) openEvents(session)
  } finally { node.disabled = false }
}

async function logout() {
  const node = one('logout')
  if (node.disabled) return
  node.disabled = true
  try {
    await request('/logout', { body: {} })
    showLogin()
  } catch (error) { fail(error, '退出登录失败，请重试。') }
  finally { node.disabled = false }
}

for (const node of document.querySelectorAll('[data-icon]')) node.prepend(icon(node.dataset.icon))
for (const id of ['refresh', 'drawer-toggle', 'logout']) one(id).setAttribute('aria-label', one(id).textContent.trim())
one('login-form').addEventListener('submit', event => {
  event.preventDefault()
  const token = one('token').value.trim()
  if (token && !one('login-submit').disabled) void login(token)
})
one('new-session').addEventListener('click', createSession)
one('refresh').addEventListener('click', refresh)
one('logout').addEventListener('click', logout)
one('drawer-toggle').addEventListener('click', () => {
  state.drawer = !state.drawer
  state.sidebar = false
  renderSidebars()
})
one('sessions-toggle').addEventListener('click', () => {
  state.sidebar = !state.sidebar
  state.drawer = false
  renderSidebars()
})
function closeSidebars() {
  const trigger = state.sidebar ? one('sessions-toggle') : one('drawer-toggle')
  state.drawer = state.sidebar = false
  renderSidebars()
  trigger.focus()
}
one('drawer-close').addEventListener('click', closeSidebars)
one('backdrop').addEventListener('click', closeSidebars)
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && (state.drawer || state.sidebar)) closeSidebars()
})
overlay.addEventListener('change', renderSidebars)
matchMedia('(max-width: 640px)').addEventListener('change', event => {
  if (!event.matches) {
    state.sidebar = false
    renderSidebars()
  }
})
one('older').addEventListener('click', () => { void loadOlder() })
one('scroller').addEventListener('scroll', event => {
  const session = state.current
  if (!session) return
  const scroller = event.currentTarget
  session.pinned = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40
  if (!session.pinned && scroller.scrollTop < 40) void loadOlder()
})
one('composer').addEventListener('submit', sendMessage)
let composing = false
one('message').addEventListener('compositionstart', () => { composing = true })
one('message').addEventListener('compositionend', () => { composing = false })
one('message').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !composing && !event.isComposing && event.keyCode !== 229) {
    event.preventDefault()
    if (!event.repeat && !one('send').disabled) one('composer').requestSubmit()
  }
})
one('cancel').addEventListener('click', cancelRun)
one('model').addEventListener('change', event => { void setOption('model', event.target.value) })
one('effort').addEventListener('change', event => { void setOption('effort', event.target.value) })
one('attach').addEventListener('click', () => one('file-picker').click())
one('file-picker').addEventListener('change', event => {
  addFiles([...event.target.files])
  event.target.value = ''
})

async function start() {
  const query = new URLSearchParams(location.search)
  if (query.has('token')) {
    const tokens = query.getAll('token')
    history.replaceState(null, '', location.pathname + location.hash)
    if (tokens.length === 1 && tokens[0]) await login(tokens[0])
    else showLogin('登录失败，请检查访客 Token 后重试。')
    return
  }
  showWorkspace()
}

void start()
