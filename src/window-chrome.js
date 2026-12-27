// Loaded only by the authenticated loopback pages. No renderer Node bridge.
;(() => {
  const board = location.pathname === '/board'
  const target = board ? 'board' : 'panel'
  const plugin = window.orca.plugin
  const style = document.createElement('style')
  style.textContent = [
    'body > #board-root, body > .app-shell {height:calc(100% - 36px)}',
    '.omtc-title {box-sizing:border-box;height:36px;background:#222222;border-bottom:1px solid #303030;color:#f0f0f0;display:flex;align-items:center;gap:0;padding-left:12px;-webkit-app-region:drag;user-select:none;font:600 14px system-ui}',
    '.omtc-title small {font:11px system-ui;color:#acacac;background:#2d2d2d;border:1px solid #3d3d3d;border-radius:6px;padding:1px 6px;margin:0 auto 0 8px}',
    '.omtc-title button {-webkit-app-region:no-drag;width:36px;height:34px;display:grid;place-items:center;color:#acacac;background:transparent;border:none;padding:0;cursor:pointer}',
    '.omtc-title button:hover,.omtc-title [aria-pressed=true] {color:#f0f0f0;background:#373737}',
    '.omtc-title button:active {background:#404040}'
  ].join('\n')
  document.head.append(style)
  const bar = document.createElement('header')
  bar.className = 'omtc-title'
  bar.textContent = board ? 'omtc 全局看板' : 'omtc'
  const badge = document.createElement('small')
  badge.textContent = 'v0.9.12'
  bar.append(badge)
  function button(label, path, action) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.title = label
    btn.setAttribute('aria-label', label)
    btn.innerHTML = path.startsWith('<') ? path : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="' + path + '"/></svg>'
    btn.addEventListener('click', () => Promise.resolve(action()).catch(error => console.error(error.message)))
    bar.append(btn)
    return btn
  }
  const chrome = action => plugin.request('window.chrome', { window: target, action })
  const settings = board ? null : button('设置', '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/></svg>', () => document.querySelector('.nav-settings-btn')?.click())
  button('刷新', 'M3 12a9 9 0 0 1 15.6-6.1L21 8m0-5v5h-5M21 12a9 9 0 0 1-15.6 6.1L3 16m0 5v-5h5', () => chrome('refresh'))
  let pinned = !board
  const pin = button('置顶', 'M12 17v5M5 17h14v-1l-3-4V5l2-2H6l2 2v7l-3 4z', () => board
    ? plugin.request('board.setPinned', { pinned: !pinned }) : plugin.request('window.setTopmost', { value: !pinned }))
  button('最小化', 'M5 12h14', () => chrome('minimize'))
  button('最大化或还原', 'M4 4h16v16H4z', () => chrome('maximize'))
  button('关闭', 'M18 6 6 18M6 6l12 12', () => plugin.request(board ? 'board.closeWindow' : 'window.close'))
  document.body.prepend(bar)
  function sync(value) {
    pinned = board ? Boolean(value.windowState?.pinned) : value.topmost !== false
    pin.setAttribute('aria-pressed', String(pinned))
    settings?.setAttribute('aria-pressed', String(Boolean(value.settingsOpen)))
  }
  plugin.on(board ? 'board.presentation' : 'window.state.changed', sync)
  if (board) void chrome('sync').catch(() => {})
  else void plugin.request('window.getState').then(sync).catch(() => {})
})()
