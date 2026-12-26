const ICONS = {
  search: '<path d="m21 21-4.34-4.34"/><circle cx="11" cy="11" r="8"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" x2="20" y1="19" y2="19"/>',
  'alert-octagon': '<path d="M12 16h.01"/><path d="M12 8v4"/><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"/>',
  code: '<polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/><path d="M20 3v4"/><path d="M22 5h-4"/>',
  sliders: '<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>',
  bug: '<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3.003 3.003 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/><path d="M6.53 9C4.6 8.8 3 7.1 3 5"/><path d="M6 13H2"/><path d="M3 21c0-2.1 1.7-3.9 3.8-4"/><path d="M20.97 5c0 2.1-1.6 3.8-3.5 4"/><path d="M22 13h-4"/><path d="M17.2 17c2.1.1 3.8 1.9 3.8 4"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/>',
  settings: '<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/>',
  brain: '<path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z"/><path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z"/><path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4"/><path d="M17.599 6.5a3 3 0 0 0 .399-1.375"/><path d="M6.003 5.125A3 3 0 0 0 6.401 6.5"/><path d="M3.477 10.896a4 4 0 0 1 .585-.396"/><path d="M19.938 10.5a4 4 0 0 1 .585.396"/><path d="M6 18a4 4 0 0 1-1.967-.516"/><path d="M19.967 17.484A4 4 0 0 1 18 18"/>',
  eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
  cpu: '<path d="M12 20v2"/><path d="M12 2v2"/><path d="M17 20v2"/><path d="M17 2v2"/><path d="M2 12h2"/><path d="M2 17h2"/><path d="M2 7h2"/><path d="M20 12h2"/><path d="M20 17h2"/><path d="M20 7h2"/><path d="M7 20v2"/><path d="M7 2v2"/><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  network: '<rect x="16" y="16" width="6" height="6" rx="1"/><rect x="2" y="16" width="6" height="6" rx="1"/><rect x="9" y="2" width="6" height="6" rx="1"/><path d="M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3"/><path d="M12 12V8"/>',
  rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
  flask: '<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
  plug: '<path d="M12 22v-5"/><path d="M15 8V2"/><path d="M17 8a1 1 0 0 1 1 1v4a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1z"/><path d="M9 8V2"/>',
  compass: '<path d="m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z"/><circle cx="12" cy="12" r="10"/>',
  target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
  bot: '<path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  route: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  layers: '<path d="m12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z"/><path d="m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65"/><path d="m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65"/>',
  columns: '<rect x="3" y="3" width="7" height="18" rx="1"/><rect x="14" y="3" width="7" height="18" rx="1"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'alert-triangle': '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-up': '<path d="m18 15-6-6-6 6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'arrow-up-right': '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  feather: '<path d="M12.67 19a2 2 0 0 0 1.416-.588l6.154-6.172a6 6 0 0 0-8.49-8.49L5.586 9.914A2 2 0 0 0 5 11.328V18a1 1 0 0 0 1 1z"/><path d="M16 8 2 22"/><path d="M17.5 15H9"/>',
  'message-square': '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  keyboard: '<path d="M10 8h.01"/><path d="M12 12h.01"/><path d="M14 8h.01"/><path d="M16 12h.01"/><path d="M18 8h.01"/><path d="M6 8h.01"/><path d="M7 16h10"/><path d="M8 12h.01"/><rect width="20" height="16" x="2" y="4" rx="2"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  memory: '<path d="M6 19v-3"/><path d="M10 19v-3"/><path d="M14 19v-3"/><path d="M18 19v-3"/><path d="M8 11V9"/><path d="M16 11V9"/><path d="M12 11V9"/><path d="M2 15h20"/><path d="M2 7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v1.1a2 2 0 0 0 0 3.837V17a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-5.1a2 2 0 0 0 0-3.837Z"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  unlock: '<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  diff: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M9 10h6"/><path d="M12 13V7"/><path d="M9 17h6"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  globe: '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>'
}

const ROUTE_ICON_OPTIONS = [
  ['search', '搜索 · 探路调研'],
  ['bug', '虫子 · 排障修错'],
  ['wrench', '扳手 · 工具与杂活'],
  ['palette', '画板 · 前端界面'],
  ['settings', '齿轮 · 系统与通用'],
  ['database', '数据库 · 存储与协议'],
  ['brain', '大脑 · 架构与攻坚'],
  ['eye', '眼睛 · 审校与视觉'],
  ['flask', '烧瓶 · 测试验证'],
  ['rocket', '火箭 · 构建发布'],
  ['compass', '指南针 · 规划拆解'],
  ['target', '靶心 · 专项攻坚'],
  ['cpu', '芯片 · 算力计算'],
  ['network', '拓扑 · 网络与协议'],
  ['plug', '插头 · 插件与扩展'],
  ['code', '代码 · 核心编码'],
  ['terminal', '终端 · 脚本与运维'],
  ['sparkles', '星芒 · 深度推理'],
  ['sliders', '滑杆 · 参数配置'],
  ['route', '路径 · 通用路由'],
  ['layers', '图层 · 分层治理'],
  ['shield', '盾牌 · 守卫与风控'],
  ['bot', '机器人 · 智能体编排']
]

const EMOJI_STRIP_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0E\uFE0F\u200D]/gu
const LEGACY_EMOJI_MAP = {
  '\u{1F50D}': 'search',
  '\u{1F50E}': 'search',
  '\u{1F4C4}': 'file-text',
  '\u{1F4DD}': 'file-text',
  '\u{1F4BB}': 'terminal',
  '\u{1F5A5}': 'cpu',
  '\u{1F310}': 'network',
  '\u{1F578}': 'network',
  '\u270F': 'code',
  '\u{1F9E0}': 'brain',
  '\u2699': 'settings',
  '\u{1F41B}': 'bug',
  '\u{1F6E0}': 'wrench',
  '\u{1F527}': 'wrench',
  '\u{1F3A8}': 'palette',
  '\u{1F5C4}': 'database',
  '\u{1F441}': 'eye',
  '\u{1F680}': 'rocket',
  '\u{1F9EA}': 'flask',
  '\u{1F50C}': 'plug',
  '\u{1F9ED}': 'compass',
  '\u{1F3AF}': 'target',
  '\u{1F3AE}': 'target',
  '\u{1F916}': 'bot',
  '\u{1F6E1}': 'shield',
  '\u{1F512}': 'shield',
  '\u26A1': 'zap',
  '\u{1F525}': 'flame',
  '\u2728': 'sparkles',
  '\u{1F4CA}': 'layers',
  '\u{1F9F1}': 'layers',
  '\u{1F4AC}': 'message-square',
  '\u2328': 'keyboard',
  '\u{1F4C1}': 'folder',
  '\u{1F5C2}': 'folder',
  '\u{1F514}': 'bell',
  '\u{1F4CB}': 'copy',
  '\u{1F4BE}': 'save',
  '\u{1F504}': 'refresh',
  '\u{1F4E4}': 'upload',
  '\u{1F4E5}': 'download',
  '\u26A0': 'alert-triangle',
  '\u2705': 'check'
}

function iconSvg(key, cls = '') {
  const body = ICONS[key] || ICONS.route
  const className = cls ? `ui-icon ${cls}` : 'ui-icon'
  return `<svg class="${className}" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
}

const AGENT_BRAND_ANTIGRAVITY_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAMAAACdt4HsAAABYlBMVEVHcEw5iPw2i/IziPztaDo3ifeJwGA6iPhkhug3ifjtVEg6ivgujO00h/8wivRztHQ0iftrgdLrhy41ifA0iPs+mMJNrp7rWEgwifjgryrcVmJ4wXDiUlmPeMCGxWK3w0FhprPZVmJato0pktxVjflCqKqjbqeLxWKQeL/opSZBp6z1Uj3Xuy01ifwwiPg1h/87if8wh/wvivRCiv4vi+8zktxNjPsvjek1ltEwj+Q5nMTwV0BDpK9Rg+hZifJ5e8tMq6C7ZHk+h/k2h/nOW2lXsJBAn7mGdrx1vG9dgd1Jh/SebZ3lU07meDlitoKuZo1kfszdWlOgvlBWk69wgttBhe/Ia14/iOTaZ01Cj87gpSxzfbOHdqeVcaxMh9O7uz90loxwiKFah77GelWfrVdToKGSe4uud2+kcIXlky6Sm22+qENyp37Mh0iHq2pfpo6tmVeuh2LSszGJhonJlkKWi3VeO12PAAAALXRSTlMARBro/o/8f/1lxVMt8q79vAf6/cv6i23YVBo4QcePmg6TzuC5S3QaM6re4bufpM1dAAADxklEQVRYhZ2X+T9iURTAXz2VVIQYxowxY4wxM7wShWwVSrIvlchStopR+P/n3O0t3tqcH933/d5zzj339sFxBjE40dOz3dbxwegbI/z09AEE221tsf9STJyC4IEIYh2t83+aTVEAht+t8l+aRPC4TVJoNYfBi4tms3b6+voIhjw2fG1JcAFRq9WwoJxv2wdB7GMrBcgE5e18Pr8fy7ZSxPgBRKVSe35+fmyUy2VsiMU+WU8A85UKCBpIcAKCbDZrOYURkkDlqfpcbSDDyUl+HxmspjB84HQ6nyCq1epbo3F3d0INVlNwyniIO2RYW0OGbkv8kNOZTnd1ddXr9cvLt5e3WzDEicHanRjGfB3zl5cvL7e39/fxeBwMFmvA/E79LwQIrmSGtX0rwzSUTqd3dtYBv7k5PLyCOEOGXWywUEP3MObXAUcCMBSvzs62qMFKDV0if4ji+rpYLIJhaxcbzPlxzK+uLi5ubBz2AS8z7MbXzGepX+L7+gqFAjLsIcM5TsL8Un9T8oVSqbS3t7dSTFGDqYDxCwtzc8DnmCGVOscGs4MckvjC3OzsbC6XWyqVNsFAFLs/zFog7Y/w+RwyLG1Khs9mLZDx8/PRaDSHFZugoAZjvlvOR6Mzvb29x8fHS0s4CWRInf80FIwp+RlqOMaGoxWkMG5Cv5Kfnp5KJpMJ0QCKlHETfsl5wKeQIJkARYYYQGHEj0j8DOGxAAyZDBja25HAqAlj8v0RHgqFiAAZlrHhyGXUAjUPIYiG5XZQGDWhT1F/iPKCMCk3tOs/rXbF/qGQz+9wu12dvDAZDCbCCSRACpuuwE3nj/C8h/3dFhCCwWA4HIlEkMGhK+iU56/4zI0F4Qwx6AogAbw/4t3KJRsxkBzsOrxXxqvOSm5wa9EQDjpAwHeqV11YgAyR7zqCUfEAfFrLAZZCJKJ9kHapgZoHZReLiHi01jmX2AC/doYu0aBdwyi7QSG9LvvENmiterUnQB50GsLaNTjEG6A/6zwzaBXJTlA9AlLYBGYYUa15WAJJfZ7jBphBvcsAK0BvzHB4BWRACtUKK4A34jnOzwzv9/GzBPQvOw67QA3vNvIyPmDMw2ERQTCsPMkA8NPoDdObISl8NAdFCh46gkZHyMImCEQh/7aX8gPmPLxbzCBl20l+RKwUwIpACrFfbsZr31JVeAVqoJfGy34E9F/bd+GhBgEPg53xGs+YXriYAU0NT/PXeUW0w8EM3Zyr9f3lOTg4fqq1+lm4icDHEd7kBmiFF58mz9n40IDL2r8yqiQCvN/+D+aPcPZ+RgT3AAAAAElFTkSuQmCC'

const AGENT_BRAND_ICONS = {
  claude: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#D97757" fill-rule="nonzero" d="M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z"/></svg>',
  codex: '<svg viewBox="0 0 24 24" fill="currentColor" fill-rule="evenodd" aria-hidden="true"><path d="M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z"/></svg>',
  antigravity: `<img class="agent-brand-img" src="${AGENT_BRAND_ANTIGRAVITY_URI}" alt="" aria-hidden="true" draggable="false" />`
}

function normalizeBrandAgent(agent) {
  const clean = String(agent ?? '').trim().toLowerCase()
  if (clean === 'claude' || clean === 'claude-code') return 'claude'
  if (clean === 'codex') return 'codex'
  if (clean === 'antigravity' || clean === 'agy') return 'antigravity'
  return ''
}

function renderAgentBrandBadge(agent, size = 14, extraCls = '') {
  const key = normalizeBrandAgent(agent)
  if (!key || !Object.hasOwn(AGENT_BRAND_ICONS, key)) return ''
  const dim = Math.max(10, Math.round(Number(size) || 14))
  const label = key === 'antigravity' ? 'Antigravity' : key === 'codex' ? 'Codex' : 'Claude'
  const cls = `agent-brand-icon agent-brand-${key}${extraCls ? ` ${extraCls}` : ''}`
  return `<span class="${cls}" data-brand-agent="${key}" style="width:${dim}px;height:${dim}px" title="${label}" aria-hidden="true">${AGENT_BRAND_ICONS[key]}</span>`
}

function stripEmojiText(text) {
  return String(text ?? '')
    .replace(EMOJI_STRIP_RE, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

function legacyIconKey(rawIcon, ruleId = '', taskName = '') {
  const trimmed = String(rawIcon ?? '').trim()
  if (trimmed && Object.hasOwn(ICONS, trimmed)) return trimmed
  const cleaned = trimmed.replace(/[\uFE0E\uFE0F\u200D]/g, '')
  if (cleaned && Object.hasOwn(LEGACY_EMOJI_MAP, cleaned)) return LEGACY_EMOJI_MAP[cleaned]
  for (const ch of cleaned) {
    if (Object.hasOwn(LEGACY_EMOJI_MAP, ch)) return LEGACY_EMOJI_MAP[ch]
  }
  const hint = `${ruleId} ${taskName}`.toLowerCase()
  if (/(?:research|probe|search|探路|调研|检索)/.test(hint)) return 'search'
  if (/(?:diag|bug|排障|日志)/.test(hint)) return 'bug'
  if (/(?:script|chore|杂活|脚本)/.test(hint)) return 'wrench'
  if (/(?:frontend|ui|前端|界面|交互)/.test(hint)) return 'palette'
  if (/(?:backend|api|后端|业务|接口)/.test(hint)) return 'settings'
  if (/(?:db|sql|database|protocol|协议|数据库)/.test(hint)) return 'database'
  if (/(?:arch|deep|疑难|架构|攻坚)/.test(hint)) return 'brain'
  if (/(?:review|multimodal|多模态|审校|视觉)/.test(hint)) return 'eye'
  if (/(?:test|bench|测试|验证|压测)/.test(hint)) return 'flask'
  if (/(?:deploy|devops|release|发布|上线|部署)/.test(hint)) return 'rocket'
  if (/(?:plan|coord|需求|拆解|编排)/.test(hint)) return 'compass'
  if (/(?:game|游戏|target|custom)/.test(hint)) return 'target'
  if (/(?:plug|infra|插件)/.test(hint)) return 'plug'
  if (/(?:bot)/.test(hint)) return 'bot'
  if (/(?:shield|guard|守卫)/.test(hint)) return 'shield'
  return 'route'
}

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
  file_read: { icon: 'file-text', label: '代码与文件读取', short: '文件读取', color: 'var(--occ-file_read)' },
  search_grep: { icon: 'search', label: '搜索与目录扫描', short: '搜索扫描', color: 'var(--occ-search_grep)' },
  shell_logs: { icon: 'terminal', label: '终端命令与运行日志', short: '终端日志', color: 'var(--occ-shell_logs)' },
  large_payload: { icon: 'alert-octagon', label: '抓包/JSON/网页大载荷', short: '大载荷', color: 'var(--occ-large_payload)' },
  code_edit: { icon: 'code', label: '代码修改与补丁', short: '代码修改', color: 'var(--occ-code_edit)' },
  reasoning_reply: { icon: 'sparkles', label: '模型思考与回复正文', short: '思考回复', color: 'var(--occ-reasoning_reply)' },
  prompt_system: { icon: 'sliders', label: '系统基座与用户输入', short: '系统输入', color: 'var(--occ-prompt_system)' }
}

const TASK_META = {
  code_research: { icon: 'search', label: '代码检索与架构调研' },
  bug_log_diag: { icon: 'bug', label: '线上排障与日志诊断' },
  frontend_ui: { icon: 'palette', label: '前端界面与交互开发' },
  backend_api: { icon: 'cpu', label: '后端接口与核心业务' },
  database_sql: { icon: 'database', label: '数据库与迁移脚本' },
  protocol_crawl: { icon: 'network', label: '协议对接与逆向采集' },
  devops_deploy: { icon: 'rocket', label: '部署运维与容器发版' },
  testing_bench: { icon: 'flask', label: '测试验证与压测基准' },
  plugin_infra: { icon: 'plug', label: '插件工具与工程基建' },
  planning_coord: { icon: 'compass', label: '需求拆解与编排调度' }
}

const DEFAULT_RULES = [
  { id: 'code-research', icon: 'search', taskName: '检索调研', taskDesc: '代码检索、架构探路与文件定位', primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }, fallbacks: [{ agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' }], enabled: true },
  { id: 'log-diag', icon: 'bug', taskName: '日志排障', taskDesc: '线上排障、日志分析与根因定位', primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }, fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }], enabled: true },
  { id: 'script-chores', icon: 'wrench', taskName: '脚本杂活', taskDesc: '轻脚本处理、格式转换与批处理杂活', primary: { agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' }, fallbacks: [{ agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }], enabled: true },
  { id: 'frontend-ui', icon: 'palette', taskName: '前端交互', taskDesc: '前端界面、视觉精修与交互组件开发', primary: { agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }, fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'backend-api', icon: 'settings', taskName: '后端业务', taskDesc: '后端接口、核心业务与并发状态机', primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'protocol-db', icon: 'database', taskName: '协议与数据库', taskDesc: '协议对接、采集逆向与数据库迁移', primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }, fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'deep-arch', icon: 'brain', taskName: '疑难架构攻坚', taskDesc: '高难度缺陷攻坚与核心架构演进', primary: { agent: 'codex', model: 'gpt-6.3-astra', effort: 'xhigh' }, fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }], enabled: true },
  { id: 'multimodal-review', icon: 'eye', taskName: '多模态与全局审校', taskDesc: '视觉审校、多模态核查与全局把关', primary: { agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high' }, fallbacks: [{ agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }], enabled: true }
]

const DEFAULT_GLOBAL_SETTINGS = {
  tpsYellowMin: 40,
  tpsGreenMin: 90,
  tpsBlueMin: 150,
  tpsRainbowMin: 300,
  tpsGaugeMax: 480,
  contextRedlinePct: 85,
  refetchHotMultiplier: 100,
  activePollSec: 5,
  idlePollSec: 30,
  historyWindowDays: 30,
  overviewPageSize: 10,
  freezeWhenHidden: true,
  lowPowerRender: true,
  boardOceanEnabled: true,
  boardOceanLayout: 'horizon',
  boardOceanTempo: 'linked',
  boardOceanTone: 'subtle',
  boardOceanFps: 30,
  compactCooldownMinutes: 3,
  compactCooldownTurns: 8,
  minTurnsContextFloorK: 50,
  bootDormantSkipHours: 2,
  guardShowWaiting: false,
  boardShortcut: 'Alt+B',
  agyAutoRetryOnZeroSecFail: true,
  memoryAutoT0Enabled: true,
  memoryAutoT1Enabled: true,
  memoryAutoT1ThresholdPct: 85,
  memoryScanIntervalSec: 90,
  mcpHubEnabled: true,
  mcpHubAutoTakeover: true,
  mcpHubPort: 18971,
  mcpHubIdleMinutes: 15,
  botShareEnabled: false,
  botShareBotId: "",
  botSharePort: 0,
  botShareLanEnabled: false,
  botSharePublicOrigin: ""
}

const TPS_PRESETS = {
  standard: {
    label: '标准默认 (40/90/150/300/480)',
    values: { tpsYellowMin: 40, tpsGreenMin: 90, tpsBlueMin: 150, tpsRainbowMin: 300, tpsGaugeMax: 480 }
  },
  fast: {
    label: '高速中转 (80/180/280/450/680)',
    values: { tpsYellowMin: 80, tpsGreenMin: 180, tpsBlueMin: 280, tpsRainbowMin: 450, tpsGaugeMax: 680 }
  },
  reasoning: {
    label: '重推理模型 (25/60/105/180/300)',
    values: { tpsYellowMin: 25, tpsGreenMin: 60, tpsBlueMin: 105, tpsRainbowMin: 180, tpsGaugeMax: 300 }
  }
}

const SETTINGS_NUMERIC_RANGES = {
  tpsYellowMin: [5, 1500],
  tpsGreenMin: [10, 2980],
  tpsBlueMin: [15, 2985],
  tpsRainbowMin: [20, 2990],
  tpsGaugeMax: [30, 3000],
  contextRedlinePct: [50, 98],
  refetchHotMultiplier: [6, 500],
  activePollSec: [2, 30],
  idlePollSec: [10, 180],
  historyWindowDays: [0, 365],
  overviewPageSize: [5, 50],
  compactCooldownMinutes: [1, 60],
  compactCooldownTurns: [1, 100],
  minTurnsContextFloorK: [10, 500],
  bootDormantSkipHours: [1, 48],
  memoryAutoT1ThresholdPct: [70, 96],
  memoryScanIntervalSec: [45, 300],
  mcpHubPort: [10240, 65500],
  mcpHubIdleMinutes: [1, 240],
  botSharePort: [0, 65535]
}

const TPS_THRESHOLD_FIELDS = ['tpsYellowMin', 'tpsGreenMin', 'tpsBlueMin', 'tpsRainbowMin', 'tpsGaugeMax']
const COCKPIT_SETTING_KEYS = [
  'tpsYellowMin', 'tpsGreenMin', 'tpsBlueMin', 'tpsRainbowMin', 'tpsGaugeMax',
  'contextRedlinePct', 'refetchHotMultiplier', 'lowPowerRender'
]

function clampGlobalInt(value, fallback, min, max) {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : Math.round(fallback)
  return Math.min(max, Math.max(min, num))
}

function normalizeGlobalSettings(raw, fallback = DEFAULT_GLOBAL_SETTINGS) {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const fb = fallback && typeof fallback === 'object' ? fallback : DEFAULT_GLOBAL_SETTINGS
  const baseInt = (key) => {
    const val = fb[key]
    return typeof val === 'number' && Number.isFinite(val) ? val : DEFAULT_GLOBAL_SETTINGS[key]
  }
  const baseBool = (key) => (typeof fb[key] === 'boolean' ? fb[key] : DEFAULT_GLOBAL_SETTINGS[key])
  const pickBool = (key) => (typeof source[key] === 'boolean' ? source[key] : baseBool(key))
  const pick = (key, options) => options.find(v => v === source[key]) ?? options.find(v => v === fb[key]) ?? DEFAULT_GLOBAL_SETTINGS[key]

  const tpsYellowMin = clampGlobalInt(source.tpsYellowMin, baseInt('tpsYellowMin'), 5, 1500)
  const tpsGreenMin = clampGlobalInt(source.tpsGreenMin, baseInt('tpsGreenMin'), tpsYellowMin + 5, 2980)
  const tpsBlueMin = clampGlobalInt(source.tpsBlueMin, baseInt('tpsBlueMin'), tpsGreenMin + 5, 2985)
  const tpsRainbowMin = clampGlobalInt(source.tpsRainbowMin, baseInt('tpsRainbowMin'), tpsBlueMin + 5, 2990)
  const tpsGaugeMax = clampGlobalInt(source.tpsGaugeMax, baseInt('tpsGaugeMax'), tpsRainbowMin + 10, 3000)

  return {
    tpsYellowMin,
    tpsGreenMin,
    tpsBlueMin,
    tpsRainbowMin,
    tpsGaugeMax,
    contextRedlinePct: clampGlobalInt(source.contextRedlinePct, baseInt('contextRedlinePct'), 50, 98),
    refetchHotMultiplier: clampGlobalInt(source.refetchHotMultiplier, baseInt('refetchHotMultiplier'), 6, 500),
    activePollSec: clampGlobalInt(source.activePollSec, baseInt('activePollSec'), 2, 30),
    idlePollSec: clampGlobalInt(source.idlePollSec, baseInt('idlePollSec'), 10, 180),
    historyWindowDays: clampGlobalInt(source.historyWindowDays, baseInt('historyWindowDays'), 0, 365),
    overviewPageSize: clampGlobalInt(source.overviewPageSize, baseInt('overviewPageSize'), 5, 50),
    freezeWhenHidden: pickBool('freezeWhenHidden'),
    lowPowerRender: pickBool('lowPowerRender'),
    boardOceanEnabled: pickBool('boardOceanEnabled'),
    boardOceanLayout: pick('boardOceanLayout', ['horizon', 'free']),
    boardOceanTempo: pick('boardOceanTempo', ['linked', 'cruise']),
    boardOceanTone: pick('boardOceanTone', ['subtle', 'crisp', 'wireframe']),
    boardOceanFps: pick('boardOceanFps', [24, 30, 60]),
    compactCooldownMinutes: clampGlobalInt(source.compactCooldownMinutes, baseInt('compactCooldownMinutes'), 1, 60),
    compactCooldownTurns: clampGlobalInt(source.compactCooldownTurns, baseInt('compactCooldownTurns'), 1, 100),
    minTurnsContextFloorK: clampGlobalInt(source.minTurnsContextFloorK, baseInt('minTurnsContextFloorK'), 10, 500),
    bootDormantSkipHours: clampGlobalInt(source.bootDormantSkipHours, baseInt('bootDormantSkipHours'), 1, 48),
    guardShowWaiting: pickBool('guardShowWaiting'),
    boardShortcut: typeof source.boardShortcut === 'string' ? source.boardShortcut : fb.boardShortcut ?? 'Alt+B',
    agyAutoRetryOnZeroSecFail: pickBool('agyAutoRetryOnZeroSecFail'),
    memoryAutoT0Enabled: pickBool('memoryAutoT0Enabled'),
    memoryAutoT1Enabled: pickBool('memoryAutoT1Enabled'),
    memoryAutoT1ThresholdPct: clampGlobalInt(source.memoryAutoT1ThresholdPct, baseInt('memoryAutoT1ThresholdPct'), 70, 96),
    memoryScanIntervalSec: clampGlobalInt(source.memoryScanIntervalSec, baseInt('memoryScanIntervalSec'), 45, 300),
    mcpHubEnabled: pickBool('mcpHubEnabled'),
    mcpHubAutoTakeover: pickBool('mcpHubAutoTakeover'),
    mcpHubPort: clampGlobalInt(source.mcpHubPort, baseInt('mcpHubPort'), 10240, 65500),
    mcpHubIdleMinutes: clampGlobalInt(source.mcpHubIdleMinutes, baseInt('mcpHubIdleMinutes'), 1, 240),
    botShareEnabled: pickBool('botShareEnabled'),
    botShareBotId: typeof source.botShareBotId === 'string' ? source.botShareBotId.trim().slice(0, 128) : (typeof fb.botShareBotId === 'string' ? fb.botShareBotId : ''),
    botSharePort: clampGlobalInt(source.botSharePort, baseInt('botSharePort'), 0, 65535),
    botShareLanEnabled: pickBool('botShareLanEnabled'),
    botSharePublicOrigin: typeof source.botSharePublicOrigin === 'string' ? source.botSharePublicOrigin.trim().slice(0, 500) : (typeof fb.botSharePublicOrigin === 'string' ? fb.botSharePublicOrigin : '')
  }
}

const normalizeGlobalSettingsClient = normalizeGlobalSettings

const state = {
  activeTab: 'anatomy',
  lastNonSettingsTab: 'anatomy',
  query: { search: '', depthTier: '', taskCategory: '', dominantOccupancy: '', page: 0, sortBy: 'recent' },
  ledger: null,
  overviewPool: [],
  config: createDefaultConfig(),
  draftConfig: createDefaultConfig(),
  globalSettings: { ...DEFAULT_GLOBAL_SETTINGS },
  globalSettingsRevision: 0,
  settingsOpen: false,
  settingsDraft: { ...DEFAULT_GLOBAL_SETTINGS },
  settingsDirtyFields: {},
  settingsPending: {},
  settingsSaving: false,
  settingsLocalSeq: {},
  settingsError: '',
  settingsPreviewTps: 185,
  windowVisible: true,
  routingDirty: false,
  configHydrated: false,
  expandedRouteIds: new Set(),
  knownRouteIds: new Set(),
  botSync: null,
  injectionEdits: { bot: { draft: null, pending: null, feedback: '', composing: false }, harness: { draft: null, pending: null, feedback: '', composing: false } },
  catalog: null,
  guard: null,
  guardFetchedAt: 0,
  guardSelectedAgent: null,
  get guardEditorAgent() {
    return this.guardSelectedAgent
  },
  set guardEditorAgent(val) {
    this.guardSelectedAgent = ['antigravity', 'codex', 'claude'].includes(val) ? val : null
  },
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
  memoryState: null,
  memorySummary: null,
  memoryCategory: 'all',
  memoryFilter: 'all',
  memorySort: 'memory_desc',
  memoryBusyAction: '',
  mcpHubState: null,
  mcpHubSummary: null,
  mcpHubFilter: 'all',
  mcpHubExpandedDiffIds: new Set(),
  mcpHubBusyAction: '',
  botShare: { status: null, link: null, busy: '', label: '' }
}
let botShareStatusSeq = 0

let toastTimer = null
let searchTimer = null
let reloadTimer = null
let settingsSaveTimer = null
let settingsMutationSeq = 0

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

function getSessionTokenBreakdown(row) {
  const tokenCount = value => Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
  const total = tokenCount(row.totalTokens)
  if (row.hasTokenBreakdown === false && total > 0) return { total, breakdownKnown: false }
  const input = Math.min(total, tokenCount(row.totalInputTokens))
  const cached = Math.min(input, tokenCount(row.cachedInputTokens))
  const fresh = row.freshInputTokens ?? input - cached
  const output = row.totalOutputTokens ?? total - input
  const percent = value => total > 0 ? value / total * 100 : 0
  return { total, cached, fresh, output, cachePct: percent(cached), freshPct: percent(fresh), outputPct: percent(output), breakdownKnown: true }
}

const UNKNOWN_TOKEN_BREAKDOWN = '历史记录未含输入/缓存/输出明细'

function renderTokenSummary(breakdown) {
  if (!breakdown.breakdownKnown) return UNKNOWN_TOKEN_BREAKDOWN
  const { cached, fresh, output, cachePct } = breakdown
  return `<span>缓存 ${fmtTokens(cached)} (${Number(cachePct.toFixed(1))}%)</span><span>· 新输入 ${fmtTokens(fresh)}</span><span>· 输出 ${fmtTokens(output)}</span>`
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
  if (!el) return
  const cleanMsg = stripEmojiText(msg)
  const iconKey = tone === 'err' ? 'x' : tone === 'warn' ? 'alert-triangle' : tone === 'info' ? 'bell' : 'check'
  el.innerHTML = `${iconSvg(iconKey)}<span>${esc(cleanMsg)}</span>`
  el.className = `toast ${tone}`
  clearTimeout(toastTimer)
  const duration = cleanMsg.length > 28 ? 4200 : 3000
  toastTimer = setTimeout(() => el.classList.add('hidden'), duration)
}

async function copyTextToClipboard(text) {
  const payload = String(text ?? '')
  if (!payload) return { ok: false, method: 'none' }
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(payload)
      return { ok: true, method: 'clipboard' }
    } catch {
      // Fall through to hidden textarea execCommand fallback
    }
  }
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function' || !document.body) return { ok: false, method: 'none' }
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
    ta.parentNode?.removeChild?.(ta)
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

function effortValues(model) {
  return (model?.efforts || []).map(item => typeof item === 'string' ? item : item?.value).filter(Boolean)
}

function isEffortUnmatched(target) {
  if (!target || isModelUnmatched(target) || !target.effort) return false
  const model = findModelInCatalog(target.agent, target.model)
  return Boolean(model && !effortValues(model).includes(target.effort))
}

function isTargetUnmatched(target) {
  return isAgentUnmatched(target) || isModelUnmatched(target) || isEffortUnmatched(target)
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

function createDefaultConfig() {
  return {
    autoCompactEnabled: true,
    syncCodexAutoCompactLimit: true,
    guardShowWaiting: false,
    maxContextTokens: 150000,
    maxTurnsInterval: 40,
    compactCommand: '/compact',
    agentRoutesIngestMode: 'auto',
    routingRules: structuredClone(DEFAULT_RULES),
    botInjection: { enabled: true, includeRouting: true, text: '' },
    harnessInjection: { enabled: true, text: '' }
  }
}

function normalizeConfigForClient(raw) {
  const base = createDefaultConfig()
  const cfg = raw && typeof raw === 'object' ? raw : {}
  return {
    ...base,
    ...cfg,
    routingRules: Array.isArray(cfg.routingRules) ? cfg.routingRules : base.routingRules,
    botInjection: { ...base.botInjection, ...(cfg.botInjection && typeof cfg.botInjection === 'object' ? cfg.botInjection : {}) },
    harnessInjection: { ...base.harnessInjection, ...(cfg.harnessInjection && typeof cfg.harnessInjection === 'object' ? cfg.harnessInjection : {}) }
  }
}

function initFilterOptions() {
  const depthSel = $('#filter-depth')
  depthSel.innerHTML = `<option value="">全部深度档位</option>` + Object.entries(DEPTH_META)
    .map(([k, v]) => `<option value="${k}">${esc(v.short)}</option>`).join('')

  const taskSel = $('#filter-task')
  taskSel.innerHTML = `<option value="">全部 10 类场景</option>` + Object.entries(TASK_META)
    .map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')

  const occSel = $('#filter-occupancy')
  occSel.innerHTML = `<option value="">全部占用元凶</option>` + OCC_ORDER
    .map(k => `<option value="${k}">${esc(OCC_META[k].short)}</option>`).join('')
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
        <span class="pill pill-purple ${cls}" title="Bot 对话：${esc(row.botName)}">${iconSvg('bot')}<span>${esc(row.botName)}</span></span>
        ${archived}
      </span>
    `
  }
  if (row.liveKind === 'chat') {
    return `<span class="morph-badges"><span class="pill pill-info ${cls}" title="结构化 Chat 对话">${iconSvg('message-square')}<span>Chat</span></span></span>`
  }
  if (row.liveKind === 'terminal') {
    return `<span class="morph-badges"><span class="pill pill-neutral ${cls}" title="TUI 终端 CLI 会话">${iconSvg('terminal')}<span>CLI</span></span></span>`
  }
  return `<span class="morph-badges"><span class="pill pill-muted ${cls}" title="CLI 历史会话">${iconSvg('keyboard')}<span>CLI</span></span></span>`
}

function getOpenSessionLabel(row) {
  if (row?.hostId && row.hostId !== 'local' && row?.liveKind === 'chat' && row.targetable === false) return '无法定位'
  if (row?.botName && !row.botChatClosed) return '打开 Bot 对话'
  if (!row?.botName && row?.liveKind === 'terminal' && row?.running && row?.terminalId) return '聚焦终端'
  return '打开所属窗口'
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
      iconKey: 'zap',
      label: '引擎自动压缩（手动兜底）',
      busyLabel: '提交中…',
      title: 'Codex 已同步 ~/.codex/config.toml 原生自动压缩；点击可手动兜底触发 /compact',
      btnClass: 'btn-accent-soft'
    }
  }
  if (isAutoSupported) {
    return {
      mode: 'direct',
      iconKey: 'layers',
      label: '立即压缩',
      busyLabel: '提交中…',
      title: 'CLI 终端与 Antigravity、Claude Chat 直发 /compact，运行中的会话排队至本轮结束，手动操作不受冷却限制',
      btnClass: 'btn-danger-soft'
    }
  }
  const isManualCta = Boolean(opts.emphasizeManual || row.compactStatus === 'manual_required')
  return {
    mode: 'assist',
    iconKey: 'copy',
    label: isManualCta ? '复制 /compact 并打开窗口' : '复制 /compact 并开窗',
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
      ${isSending ? '' : iconSvg(meta.iconKey)}<span>${esc(isSending ? meta.busyLabel : meta.label)}</span>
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
      <span class="session-link-icon" aria-hidden="true">${iconSvg('arrow-up-right')}</span>
    </button>
  `
}

function fmtBytes(bytes) {
  const num = Number(bytes)
  if (!Number.isFinite(num) || num <= 0) return '0 B'
  const gb = 1024 * 1024 * 1024
  const mb = 1024 * 1024
  if (num >= gb) return `${(num / gb).toFixed(2)} GB`
  if (num >= mb) return num >= 100 * mb ? `${Math.round(num / mb)} MB` : `${(num / mb).toFixed(1)} MB`
  if (num >= 1024) return `${Math.round(num / 1024)} KB`
  return `${Math.round(num)} B`
}

function getEffectiveMemorySummary() {
  return state.memoryState?.summary || state.memorySummary || state.ledger?.memorySummary || null
}

function renderOverviewMemoryCapsuleHtml() {
  const ms = getEffectiveMemorySummary()
  if (!ms) {
    return `
      <button type="button" class="overview-memory-capsule" data-overview-memory-capsule="1" title="点击进入内存管家">
        <span class="memory-capsule-left">
          <span class="memory-capsule-icon">${iconSvg('memory')}</span>
          <span class="memory-capsule-main">
            <span class="memory-capsule-headline">Orca 内存管家</span>
            <span class="memory-capsule-sub muted-text">正在等待主机内存采集…</span>
          </span>
        </span>
        <span class="memory-capsule-cta"><span>进入内存管家</span>${iconSvg('chevron-right')}</span>
      </button>
    `
  }
  const hostPct = Number.isFinite(Number(ms.hostUsagePct)) ? Math.round(Number(ms.hostUsagePct)) : 0
  const threshold = Number.isFinite(Number(ms.autoT1ThresholdPct))
    ? Math.max(70, Math.min(96, Math.round(Number(ms.autoT1ThresholdPct))))
    : (state.globalSettings?.memoryAutoT1ThresholdPct ?? 85)
  const isDanger = Number(ms.hostUsagePct) >= threshold
  const isWarn = !isDanger && hostPct >= 78
  const toneCls = isDanger ? 'is-danger' : isWarn ? 'is-warn' : 'is-normal'
  const reclaimCount = (Number(ms.t0Count) || 0) + (Number(ms.t1Count) || 0)
  const reclaimableBytes = Number(ms.reclaimableBytes) || 0
  const totalFreedBytes = Number(ms.totalFreedBytes) || 0
  const subText = (reclaimableBytes > 0 || reclaimCount > 0)
    ? `可省 ${fmtBytes(reclaimableBytes)} · ${reclaimCount} 项`
    : `已最优 · 累计已省 ${fmtBytes(totalFreedBytes)}`
  return `
    <button type="button" class="overview-memory-capsule ${toneCls}" data-overview-memory-capsule="1" title="点击进入内存管家视图">
      <span class="memory-capsule-left">
        <span class="memory-capsule-icon">${iconSvg('memory')}</span>
        <span class="memory-capsule-main">
          <span class="memory-capsule-headline">
            <span class="memory-capsule-orca mono">Orca ${esc(fmtBytes(ms.orcaTotalBytes))}</span>
            <span class="memory-capsule-pct mono ${toneCls}">整机 ${hostPct}%</span>
          </span>
          <span class="memory-capsule-sub">${esc(subText)}</span>
        </span>
      </span>
      <span class="memory-capsule-cta"><span>进入内存管家</span>${iconSvg('chevron-right')}</span>
    </button>
  `
}

function refreshOverviewMemoryCapsule() {
  const overview = $('#global-overview')
  if (!overview) return
  const existing = overview.querySelector?.('[data-overview-memory-capsule]')
  if (existing && typeof existing.outerHTML === 'string') {
    existing.outerHTML = renderOverviewMemoryCapsuleHtml()
    return
  }
  if (state.ledger) renderOverview()
}

function renderTabBadges() {
  const guardBadge = $('#guard-alert-count')
  const alerts = state.guard?.activeNeedsCompactCount ?? state.ledger?.activeNeedsCompactCount ?? 0
  if (guardBadge) {
    guardBadge.textContent = String(alerts)
    guardBadge.classList.toggle('hidden', !alerts)
  }
  const routingBadge = $('#routing-unmatched-tab-badge')
  const unmatched = countUnmatchedTargets(state.draftConfig?.routingRules || [])
  if (routingBadge) {
    routingBadge.textContent = String(unmatched)
    routingBadge.classList.toggle('hidden', !unmatched)
  }
  const memoryBadge = $('[data-memory-tab-badge]')
  const ms = getEffectiveMemorySummary()
  const memReclaimCount = (Number(ms?.t0Count) || 0) + (Number(ms?.t1Count) || 0)
  if (memoryBadge) {
    memoryBadge.textContent = String(memReclaimCount)
    memoryBadge.classList?.toggle?.('hidden', !(memReclaimCount > 0))
  }
  const mcpBadge = $('[data-mcp-tab-badge]')
  const mcpSum = getEffectiveMcpHubSummary()
  const mcpCount = Number(mcpSum?.activeChildCount) > 0
    ? Number(mcpSum.activeChildCount)
    : (Number(mcpSum?.poolableCount) || 0)
  if (mcpBadge) {
    mcpBadge.textContent = String(mcpCount)
    mcpBadge.classList?.toggle?.('hidden', !(mcpCount > 0))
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
  if (!banner || !meta) return
  if (!pending || !pending.found) {
    banner.classList.add('hidden')
    return
  }
  const ruleCount = Array.isArray(pending.rules) ? pending.rules.length : 0
  const matched = pending.matchedTargets ?? 0
  const unmatched = pending.unmatchedTargets ?? 0
  meta.textContent = unmatched > 0
    ? `${ruleCount} 条规则 · 可自动匹配 ${matched} 项 · ${unmatched} 项待补全`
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
    return `<div class="occ-seg" style="width:${i.share}%;background:${meta.color}" title="${esc(meta.label + ' · ' + i.share + '% (' + fmtTokens(i.tokens) + ')')}"></div>`
  }).join('')
  return `<div class="occ-bar ${small ? 'sm' : ''}">${segs}</div>`
}

function getOverviewFocusSessions() {
  return [...state.overviewPool]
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
  if (!el) return
  const s = state.ledger?.summary
  if (!s) {
    if (state.ledger || el.querySelector?.('.overview-header-actions')) return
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
          <span class="legend-name">${esc(meta.short)}</span>
        </span>
        <span class="legend-pct">${item.share}%</span>
      </button>
    `
  }).join('')

  const focusRows = getOverviewFocusSessions()
  const overviewBoardCount = state.overviewPool.filter(row => row.isActivelyRunning).length
  const overviewBoardBadge = overviewBoardCount > 0 ? '<span class="overview-board-count">' + Math.min(99, overviewBoardCount) + '</span>' : ''
  const focusHtml = focusRows.length
    ? `
      <div class="overview-top-list">
        <div class="overview-top-head">
          <span class="inline-icon-text">${iconSvg('flame')}<span>Top 高占 / 高重刷会话（点击直达）</span></span>
          <span class="mono">重刷 · 总量</span>
        </div>
        ${focusRows.map(row => {
          const liveCls = row.running ? (row.liveState || 'done') : ''
          const domMeta = OCC_META[row.dominantOccupancy] || OCC_META.prompt_system
          const multText = row.refetchMultiplier > 0 ? `×${row.refetchMultiplier.toFixed(1)}` : '—'
          const hotMult = Number(state.globalSettings?.refetchHotMultiplier) || DEFAULT_GLOBAL_SETTINGS.refetchHotMultiplier
          const warmMult = Math.max(6, Math.round(hotMult * 0.5))
          return `
            <div class="overview-top-row">
              <div class="overview-top-left">
                <span class="live-dot ${liveCls}" title="${row.running ? '在线会话' : '历史会话'}"></span>
                ${renderSessionMorphBadges(row, { compact: true })}
                ${renderSessionLinkHtml(row.key, row.title, { sm: true, title: getOpenSessionLabel(row) })}
              </div>
              <div class="overview-top-metrics">
                <span class="overview-dom-icon" title="${esc(domMeta.label)}">${iconSvg(domMeta.icon)}</span>
                <span class="${row.refetchMultiplier >= hotMult ? 'metric-v hot' : row.refetchMultiplier >= warmMult ? 'metric-v warm' : ''}">${multText}</span>
                <span>${fmtTokens(row.totalTokens)}</span>
              </div>
            </div>
          `
        }).join('')}
      </div>
    `
    : ''

  el.innerHTML = `
    <div class="overview-header-actions">${renderOverviewMemoryCapsuleHtml()}<button type="button" class="overview-board-btn" data-action="open-board" title="进入全局看板">${iconSvg('columns')}<span>进入全局看板</span>${overviewBoardBadge}</button></div>
    <div class="kpi-grid">
      <div class="kpi-box" data-quick-depth="">
        <span class="kpi-label">会话总数</span>
        <span class="kpi-val">${s.sessionCount}</span>
      </div>
      <div class="kpi-box ${s.overThresholdCount > 0 ? 'alert' : ''}" data-quick-depth="over_threshold">
        <span class="kpi-label">历史高水位</span>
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

let tpsTicker

function hasActiveTpsHop(row) {
  return row.liveState === 'working' && Number.isFinite(row.activeHopStartedAt)
}

function formatTps(value, precision) {
  return Number.isFinite(value) ? `${precision === 'estimated' ? '约 ' : ''}${value.toFixed(1)} tok/s` : '—'
}

function tpsPrecisionBadge(precision) {
  if (precision === 'estimated') return '<span class="tps-precision estimated">秒级估算</span>'
  return precision === 'measured' ? '<span class="tps-precision">毫秒级</span>' : ''
}

function tpsElapsed(startedAt) {
  return `${(Math.max(0, Date.now() - startedAt) / 1000).toFixed(1)}s`
}

function renderTpsLine(row, waterline = false) {
  const active = hasActiveTpsHop(row)
  if (!Number.isFinite(row.effectiveTps) && !active) return ''
  const hopLabel = row.liveState === 'working' ? '最新跳' : '末跳'
  const lastHop = !waterline && Number.isFinite(row.lastHopTps)
    ? `<span>${hopLabel} <strong class="mono">${formatTps(row.lastHopTps, row.tpsPrecision)}</strong></span>` : ''
  const index = Number.isFinite(row.activeHopIndex) ? row.activeHopIndex : (row.tpsHopCount ?? 0) + 1
  const elapsed = active
    ? `<span>第 ${index} 跳生成中 <span class="mono" data-tps-elapsed="${row.activeHopStartedAt}">${tpsElapsed(row.activeHopStartedAt)}</span></span>` : ''
  return `<div class="session-tps-line${waterline ? ' waterline-metric-line' : ''}">
    <span>有效 TPS <strong class="mono">${formatTps(row.effectiveTps, row.tpsPrecision)}</strong></span>
    ${lastHop}${tpsPrecisionBadge(row.tpsPrecision)}${elapsed}
  </div>`
}

function renderTpsDrawer(row) {
  if (!row.tpsPrecision && !Number.isFinite(row.effectiveTps) && !hasActiveTpsHop(row)) return ''
  const precision = row.tpsPrecision
  const duration = value => `${((value ?? 0) / 1000).toFixed(1)}s`
  return `<div>
    <div class="drawer-section-title">输出速度</div>
    <div class="tps-drawer-grid">
      <div class="tps-kpi"><span>加权有效输出 TPS（含 TTFT）</span><strong class="mono">${formatTps(row.effectiveTps, precision)}</strong>${tpsPrecisionBadge(precision)}</div>
      <div class="tps-kpi"><span>${row.liveState === 'working' ? '最新跳' : '末跳'}</span><strong class="mono">${formatTps(row.lastHopTps, precision)}</strong></div>
      <div class="tps-kpi"><span>单步 P50 / P90</span><strong class="mono">${formatTps(row.hopP50Tps, precision)} / ${formatTps(row.hopP90Tps, precision)}</strong></div>
      <div class="tps-kpi"><span>模型净推理累计耗时（有效 ${row.tpsHopCount ?? 0} 跳）</span><strong class="mono">${duration(row.netLlmDurationMs)}</strong></div>
      <div class="tps-kpi"><span>已剥离工具执行耗时</span><strong class="mono">${duration(row.strippedToolDurationMs)}</strong></div>
    </div>
    <p class="tps-note">有效 TPS 按输出 Token 总数除以有效跳的净推理耗时计算，剥离工具执行与跨轮闲置。Antigravity 按秒级工具步时间估算。</p>
  </div>`
}

function isPanelFrozen() {
  if (state.globalSettings?.freezeWhenHidden === false) return false
  if (state.windowVisible === false) return true
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return true
  return false
}

function clearTpsTicker() {
  if (tpsTicker !== undefined && typeof clearInterval === 'function') clearInterval(tpsTicker)
  tpsTicker = undefined
}

function syncTpsTicker() {
  clearTpsTicker()
  if (state.settingsOpen || isPanelFrozen() || (state.activeTab !== 'anatomy' && state.activeTab !== 'guard') || typeof setInterval !== 'function') return
  const list = $(state.activeTab === 'anatomy' ? '#session-list' : '#online-waterline-list')
  const readNodes = () => list?.querySelectorAll?.('[data-tps-elapsed]')
  const initial = readNodes()
  if (!initial?.length) return
  const tick = () => {
    const nodes = readNodes()
    if (!nodes?.length) return
    for (const node of nodes) node.textContent = tpsElapsed(Number(node.dataset.tpsElapsed))
  }
  tick()
  tpsTicker = setInterval(tick, 500)
  tpsTicker?.unref?.()
}

const COCKPIT_START_DEG = -210
const COCKPIT_SPAN_DEG = 240
const COCKPIT_CX = 74
const COCKPIT_CY = 62

const TPS_ZONES = [
  { id: 'red', label: '低速', min: 0, max: 40, color: '#918a80', arc: [-210, -163.5], idx: 0, isRainbow: false },
  { id: 'yellow', label: '标准', min: 40, max: 90, color: '#baa98e', arc: [-160.5, -115.5], idx: 1, isRainbow: false },
  { id: 'green', label: '流畅', min: 90, max: 150, color: '#d9bd8c', arc: [-112.5, -67.5], idx: 2, isRainbow: false },
  { id: 'blue', label: '极速', min: 150, max: 300, color: '#eeb863', arc: [-64.5, -19.5], idx: 3, isRainbow: false },
  { id: 'rainbow', label: '狂暴', min: 300, max: 480, color: '#fae8c0', arc: [-16.5, 30], idx: 4, isRainbow: true }
]

const TPS_IDLE_ZONE = { id: 'idle', label: '待机', color: '#737373', idx: -1, isRainbow: false }

const CTX_CROWN_ZONES = [
  { id: 'cruise', color: '#b0a89c', arc: [-210, -43.5], idx: 0 },
  { id: 'amber', color: '#eab664', arc: [-40.5, -7.5], idx: 1 },
  { id: 'redline', color: '#e2725b', arc: [-4.5, 30], idx: 2 }
]

function finitePositive(value) {
  if (value === null || value === undefined || value === '') return null
  const num = Number(value)
  return Number.isFinite(num) && num > 0 ? num : null
}

function getActiveCockpitSettings(settings) {
  return normalizeGlobalSettings(settings || state.globalSettings, DEFAULT_GLOBAL_SETTINGS)
}

function classifyTpsZone(tps, settings) {
  const v = finitePositive(tps)
  if (v === null) return TPS_IDLE_ZONE
  const cfg = getActiveCockpitSettings(settings)
  if (v < cfg.tpsYellowMin) return TPS_ZONES[0]
  if (v < cfg.tpsGreenMin) return TPS_ZONES[1]
  if (v < cfg.tpsBlueMin) return TPS_ZONES[2]
  if (v < cfg.tpsRainbowMin) return TPS_ZONES[3]
  return TPS_ZONES[4]
}

function mapTpsToRatio(tps, settings) {
  const v = finitePositive(tps)
  if (v === null) return 0
  const cfg = getActiveCockpitSettings(settings)
  const t1 = cfg.tpsYellowMin
  const t2 = cfg.tpsGreenMin
  const t3 = cfg.tpsBlueMin
  const t4 = cfg.tpsRainbowMin
  const t5 = cfg.tpsGaugeMax
  if (v < t1) return (v / t1) * 0.2
  if (v < t2) return 0.2 + ((v - t1) / (t2 - t1)) * 0.2
  if (v < t3) return 0.4 + ((v - t2) / (t3 - t2)) * 0.2
  if (v < t4) return 0.6 + ((v - t3) / (t4 - t3)) * 0.2
  return Math.min(1, 0.8 + ((v - t4) / (t5 - t4)) * 0.2)
}

function mapTpsToDeg(tps, settings) {
  return COCKPIT_START_DEG + mapTpsToRatio(tps, settings) * COCKPIT_SPAN_DEG
}

function polarXY(cx, cy, r, deg) {
  const rad = (deg * Math.PI) / 180
  return {
    x: +(cx + r * Math.cos(rad)).toFixed(2),
    y: +(cy + r * Math.sin(rad)).toFixed(2)
  }
}

function describeArc(cx, cy, r, startDeg, endDeg) {
  if (Math.abs(endDeg - startDeg) < 0.05) return ''
  const start = polarXY(cx, cy, r, startDeg)
  const end = polarXY(cx, cy, r, endDeg)
  const largeArc = Math.abs(endDeg - startDeg) > 180 ? 1 : 0
  const sweep = endDeg >= startDeg ? 1 : 0
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArc} ${sweep} ${end.x} ${end.y}`
}

function describeAnnularSector(cx, cy, rIn, rOut, startDeg, endDeg) {
  if (endDeg - startDeg < 0.5) return ''
  const oStart = polarXY(cx, cy, rOut, startDeg)
  const oEnd = polarXY(cx, cy, rOut, endDeg)
  const iEnd = polarXY(cx, cy, rIn, endDeg)
  const iStart = polarXY(cx, cy, rIn, startDeg)
  const largeArc = (endDeg - startDeg) > 180 ? 1 : 0
  return `M ${oStart.x} ${oStart.y} A ${rOut} ${rOut} 0 ${largeArc} 1 ${oEnd.x} ${oEnd.y} L ${iEnd.x} ${iEnd.y} A ${rIn} ${rIn} 0 ${largeArc} 0 ${iStart.x} ${iStart.y} Z`
}

function describeFloatingNeedle(cx, cy, rBase, rTip, halfWidth, deg) {
  const rad = (deg * Math.PI) / 180
  const perp = rad + Math.PI / 2
  const tip = polarXY(cx, cy, rTip, deg)
  const bx = cx + rBase * Math.cos(rad)
  const by = cy + rBase * Math.sin(rad)
  const leftX = +(bx + halfWidth * Math.cos(perp)).toFixed(2)
  const leftY = +(by + halfWidth * Math.sin(perp)).toFixed(2)
  const rightX = +(bx - halfWidth * Math.cos(perp)).toFixed(2)
  const rightY = +(by - halfWidth * Math.sin(perp)).toFixed(2)
  return `${leftX},${leftY} ${tip.x},${tip.y} ${rightX},${rightY}`
}

function describeDiamondMarker(cx, cy, r, deg, size = 2.5) {
  const rad = (deg * Math.PI) / 180
  const perp = rad + Math.PI / 2
  const outer = polarXY(cx, cy, r + size, deg)
  const inner = polarXY(cx, cy, r - size, deg)
  const px = cx + r * Math.cos(rad)
  const py = cy + r * Math.sin(rad)
  const side = size * 0.72
  const leftX = +(px + side * Math.cos(perp)).toFixed(2)
  const leftY = +(py + side * Math.sin(perp)).toFixed(2)
  const rightX = +(px - side * Math.cos(perp)).toFixed(2)
  const rightY = +(py - side * Math.sin(perp)).toFixed(2)
  return `${outer.x},${outer.y} ${leftX},${leftY} ${inner.x},${inner.y} ${rightX},${rightY}`
}

function sanitizeSvgUid(mode, key, idx) {
  const safeMode = String(mode || 'cockpit').replace(/[^a-zA-Z0-9_-]/g, '') || 'cockpit'
  const safeKey = String(key ?? 'row').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 44) || 'row'
  const safeIdx = Number.isFinite(idx) ? Math.max(0, Math.trunc(idx)) : 0
  return `ck-${safeMode}-${safeKey}-${safeIdx}`
}

function formatGaugeTpsValue(value) {
  const v = finitePositive(value)
  if (v === null) return '--'
  return v >= 100 ? String(Math.round(v)) : v.toFixed(1)
}

function renderTpsGaugeSvg(row, uid, settings, isIdle = false) {
  const cfg = getActiveCockpitSettings(settings)
  const isWorking = row?.liveState === 'working'
  const effTps = finitePositive(row?.effectiveTps)
  const lastTps = finitePositive(row?.lastHopTps)
  const primaryTps = isWorking ? (lastTps ?? effTps) : (effTps ?? lastTps)
  const dialTps = isIdle ? null : primaryTps
  const zone = classifyTpsZone(dialTps, cfg)
  const ratio = mapTpsToRatio(dialTps, cfg)
  const needleDeg = mapTpsToDeg(dialTps, cfg)
  const activeStroke = zone.isRainbow ? `url(#${uid}-tps-rainbow)` : zone.color
  const sweepFill = zone.isRainbow ? `url(#${uid}-tps-rainbow)` : `url(#${uid}-tps-sweep)`

  const crownPaths = TPS_ZONES.map(seg => {
    const stroke = isIdle ? TPS_IDLE_ZONE.color : seg.isRainbow ? `url(#${uid}-tps-rainbow)` : seg.color
    const opacity = zone.idx >= seg.idx ? '0.98' : '0.46'
    return `<path d="${describeArc(COCKPIT_CX, COCKPIT_CY, 50, seg.arc[0], seg.arc[1])}" fill="none" stroke="${stroke}" stroke-width="3.6" stroke-linecap="butt" opacity="${opacity}"/>`
  }).join('')

  const sweepPath = ratio > 0.005
    ? `<path d="${describeAnnularSector(COCKPIT_CX, COCKPIT_CY, 27, 44, COCKPIT_START_DEG, needleDeg)}" fill="${sweepFill}" opacity="${zone.isRainbow ? '0.22' : '1'}"/>`
    : ''
  const powerArcPath = ratio > 0.005
    ? `<path d="${describeArc(COCKPIT_CX, COCKPIT_CY, 44, COCKPIT_START_DEG, needleDeg)}" fill="none" stroke="${activeStroke}" stroke-width="4.6" stroke-linecap="round"/>`
    : ''

  let ticksHtml = ''
  for (let i = 0; i <= 30; i++) {
    const deg = COCKPIT_START_DEG + i * 8
    const major = i % 6 === 0
    const p1 = polarXY(COCKPIT_CX, COCKPIT_CY, major ? 36.8 : 38.2, deg)
    const p2 = polarXY(COCKPIT_CX, COCKPIT_CY, major ? 41.2 : 40.6, deg)
    const lit = ratio > 0 && deg <= needleDeg + 0.1
    const stroke = lit ? 'rgba(240,240,240,0.82)' : 'rgba(255,255,255,0.16)'
    ticksHtml += `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${stroke}" stroke-width="${major ? '1.15' : '0.65'}" stroke-linecap="round"/>`
  }

  const scaleLabels = [
    '0',
    String(cfg.tpsYellowMin),
    String(cfg.tpsGreenMin),
    String(cfg.tpsBlueMin),
    String(cfg.tpsRainbowMin),
    String(cfg.tpsGaugeMax)
  ]
  const labelsHtml = scaleLabels.map((lbl, idx) => {
    const deg = COCKPIT_START_DEG + idx * 48
    const pt = polarXY(COCKPIT_CX, COCKPIT_CY, 32.3, deg)
    return `<text x="${pt.x}" y="${pt.y}" class="cockpit-tick-label" text-anchor="middle" dominant-baseline="central">${lbl}</text>`
  }).join('')

  const avgDiamondHtml = isWorking && effTps !== null
    ? `<polygon class="cockpit-avg-diamond" points="${describeDiamondMarker(COCKPIT_CX, COCKPIT_CY, 47.6, mapTpsToDeg(effTps, cfg), 2.5)}" fill="#f0f0f0" stroke="#101010" stroke-width="0.6"/>`
    : ''

  const precTag = row?.tpsPrecision === 'estimated' ? '~EST' : row?.tpsPrecision === 'measured' ? 'MS' : '--'
  const bayText = isWorking
    ? `均 ${formatGaugeTpsValue(effTps)} · ${precTag}`
    : `末 ${formatGaugeTpsValue(lastTps)} · ${precTag}`
  const oledBorder = dialTps !== null ? activeStroke : 'rgba(255,255,255,0.1)'

  return `
    <svg class="cockpit-svg cockpit-tps-svg" viewBox="0 0 148 106" role="img" aria-label="TPS 转速码表 ${esc(formatGaugeTpsValue(primaryTps))} tok/s ${esc(zone.label)}" data-tps-zone="${zone.id}">
      <defs>
        <radialGradient id="${uid}-tps-bg" cx="50%" cy="42%" r="58%">
          <stop offset="0%" stop-color="#1a1a1a"/>
          <stop offset="62%" stop-color="#121212"/>
          <stop offset="100%" stop-color="#0c0c0c"/>
        </radialGradient>
        ${isIdle ? '' : `<linearGradient id="${uid}-tps-rainbow" x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#e6be72"/>
          <stop offset="52%" stop-color="#fae8c0"/>
          <stop offset="100%" stop-color="#fffaf0"/>
        </linearGradient>`}
        <radialGradient id="${uid}-tps-sweep" cx="74" cy="62" r="46" gradientUnits="userSpaceOnUse">
          <stop offset="56%" stop-color="${zone.color}" stop-opacity="0.05"/>
          <stop offset="100%" stop-color="${zone.color}" stop-opacity="0.28"/>
        </radialGradient>
      </defs>
      <circle cx="74" cy="62" r="53.5" fill="url(#${uid}-tps-bg)" stroke="rgba(255,255,255,0.08)" stroke-width="0.8"/>
      <circle cx="74" cy="62" r="52.3" fill="none" stroke="rgba(255,255,255,0.03)" stroke-width="0.6"/>
      ${crownPaths}
      <path d="${describeArc(COCKPIT_CX, COCKPIT_CY, 44, COCKPIT_START_DEG, 30)}" fill="none" stroke="#1e1e1e" stroke-width="4.6" stroke-linecap="round"/>
      ${sweepPath}
      ${powerArcPath}
      ${ticksHtml}
      ${labelsHtml}
      ${avgDiamondHtml}
      <polygon class="cockpit-needle" points="${describeFloatingNeedle(COCKPIT_CX, COCKPIT_CY, 27.2, 49.5, 1.9, needleDeg)}" fill="${dialTps !== null ? '#faf8f5' : '#555555'}" stroke="${dialTps !== null ? zone.color : '#404040'}" stroke-width="0.65" stroke-linejoin="round"/>
      <circle cx="74" cy="62" r="26.5" fill="#0e0e0e" stroke="${oledBorder}" stroke-opacity="${dialTps !== null ? '0.48' : '1'}" stroke-width="0.9"/>
      <text x="74" y="47.5" class="cockpit-oled-tag" text-anchor="middle">${isWorking && lastTps !== null ? 'LIVE' : 'AVG'}</text>
      <text x="74" y="63.5" class="cockpit-oled-val" text-anchor="middle" fill="${dialTps !== null ? '#faf8f5' : '#737373'}">${esc(formatGaugeTpsValue(primaryTps))}</text>
      <text x="74" y="74.5" class="cockpit-oled-sub" text-anchor="middle" fill="${dialTps !== null ? zone.color : '#737373'}">tok/s · ${esc(zone.label)}</text>
      <text x="74" y="98" class="cockpit-bay-text" text-anchor="middle">${esc(bayText)}</text>
    </svg>
  `
}

function renderContextGaugeSvg(row, uid, settings, isIdle = false) {
  const cfg = getActiveCockpitSettings(settings)
  const redlinePct = cfg.contextRedlinePct
  const redlineRatio = redlinePct / 100
  const warnRatio = Math.max(0.35, (redlinePct - 15) / 100)
  const warnDeg = COCKPIT_START_DEG + warnRatio * COCKPIT_SPAN_DEG
  const redDeg = COCKPIT_START_DEG + redlineRatio * COCKPIT_SPAN_DEG
  const dynamicCrownZones = [
    { id: 'cruise', color: CTX_CROWN_ZONES[0].color, arc: [COCKPIT_START_DEG, warnDeg - 1.5], idx: 0 },
    { id: 'amber', color: CTX_CROWN_ZONES[1].color, arc: [warnDeg + 1.5, redDeg - 1.5], idx: 1 },
    { id: 'redline', color: CTX_CROWN_ZONES[2].color, arc: [redDeg + 1.5, 30], idx: 2 }
  ]

  const maxCtx = Number(row?.effectiveRule?.maxContextTokens) || 0
  const currentCtx = Number.isFinite(row?.currentContext) ? Math.max(0, row.currentContext) : 0
  const peakCtx = Number.isFinite(row?.peakContext) ? Math.max(0, row.peakContext) : 0
  const rawRatio = maxCtx > 0
    ? currentCtx / maxCtx
    : (Number.isFinite(row?.waterlineRatio) ? Math.max(0, row.waterlineRatio) : 0)
  const clampedRatio = Math.max(0, Math.min(1, rawRatio))
  const needleDeg = COCKPIT_START_DEG + clampedRatio * COCKPIT_SPAN_DEG
  const peakRatio = maxCtx > 0
    ? Math.max(0, Math.min(1, peakCtx / maxCtx))
    : (currentCtx > 0 && peakCtx > 0 ? Math.min(1, clampedRatio * (peakCtx / currentCtx)) : 0)
  const peakDeg = COCKPIT_START_DEG + peakRatio * COCKPIT_SPAN_DEG
  const tone = row?.waterlineTone
  const activeIdx = isIdle ? -1 : (tone === 'danger' || rawRatio >= redlineRatio || row?.needsCompact)
    ? 2
    : (tone === 'warning' || rawRatio >= warnRatio)
      ? 1
      : (clampedRatio > 0 ? 0 : -1)
  const activeColor = activeIdx >= 0 ? dynamicCrownZones[activeIdx].color : '#555555'

  const crownPaths = dynamicCrownZones.map(seg => {
    const opacity = activeIdx >= seg.idx ? '0.98' : '0.46'
    return `<path d="${describeArc(COCKPIT_CX, COCKPIT_CY, 50, seg.arc[0], seg.arc[1])}" fill="none" stroke="${isIdle ? TPS_IDLE_ZONE.color : seg.color}" stroke-width="3.6" stroke-linecap="butt" opacity="${opacity}"/>`
  }).join('')

  const sweepPath = clampedRatio > 0.005
    ? `<path d="${describeAnnularSector(COCKPIT_CX, COCKPIT_CY, 27, 44, COCKPIT_START_DEG, needleDeg)}" fill="url(#${uid}-ctx-sweep)"/>`
    : ''
  const powerArcPath = clampedRatio > 0.005
    ? `<path d="${describeArc(COCKPIT_CX, COCKPIT_CY, 44, COCKPIT_START_DEG, needleDeg)}" fill="none" stroke="${activeColor}" stroke-width="4.6" stroke-linecap="round"/>`
    : ''

  let ticksHtml = ''
  const redTickIdx = Math.round(redlineRatio * 20)
  for (let i = 0; i <= 20; i++) {
    const deg = COCKPIT_START_DEG + i * 12
    const major = i === 0 || i === 10 || i === redTickIdx || i === 20
    const p1 = polarXY(COCKPIT_CX, COCKPIT_CY, major ? 36.8 : 38.2, deg)
    const p2 = polarXY(COCKPIT_CX, COCKPIT_CY, major ? 41.2 : 40.6, deg)
    const lit = clampedRatio > 0 && deg <= needleDeg + 0.1
    const stroke = lit ? 'rgba(240,240,240,0.82)' : 'rgba(255,255,255,0.16)'
    ticksHtml += `<line x1="${p1.x}" y1="${p1.y}" x2="${p2.x}" y2="${p2.y}" stroke="${stroke}" stroke-width="${major ? '1.15' : '0.65'}" stroke-linecap="round"/>`
  }

  const midMark = Math.abs(redDeg - (-90)) < 22 ? { deg: -150, text: '25%' } : { deg: -90, text: '50%' }
  const ctxMarks = [
    { deg: -210, text: '0' },
    midMark,
    { deg: redDeg, text: `${redlinePct}%` },
    { deg: 30, text: '限' }
  ]
  const labelsHtml = ctxMarks.map(m => {
    const pt = polarXY(COCKPIT_CX, COCKPIT_CY, 32.3, m.deg)
    return `<text x="${pt.x}" y="${pt.y}" class="cockpit-tick-label" text-anchor="middle" dominant-baseline="central">${m.text}</text>`
  }).join('')

  let peakCursorHtml = ''
  if (peakCtx > 0) {
    const pk1 = polarXY(COCKPIT_CX, COCKPIT_CY, 45.2, peakDeg)
    const pk2 = polarXY(COCKPIT_CX, COCKPIT_CY, 52.2, peakDeg)
    peakCursorHtml = `<line class="cockpit-peak-cursor" x1="${pk1.x}" y1="${pk1.y}" x2="${pk2.x}" y2="${pk2.y}" stroke="#f0f0f0" stroke-width="1.65" stroke-linecap="round"/>`
  }

  const currentLabel = fmtTokens(currentCtx)
  const limitLabel = maxCtx > 0 ? `限 ${fmtTokens(maxCtx)}` : '限 —'
  const peakLabel = `峰 ${fmtTokens(peakCtx)}`
  const oledBorder = activeIdx >= 0 ? activeColor : 'rgba(255,255,255,0.1)'

  return `
    <svg class="cockpit-svg cockpit-ctx-svg" viewBox="0 0 148 106" role="img" aria-label="上下文红线水位表 ${esc(currentLabel)} ${esc(limitLabel)} ${esc(peakLabel)}" data-ctx-redline="${redlinePct}">
      <defs>
        <radialGradient id="${uid}-ctx-bg" cx="50%" cy="42%" r="58%">
          <stop offset="0%" stop-color="#1a1a1a"/>
          <stop offset="62%" stop-color="#121212"/>
          <stop offset="100%" stop-color="#0c0c0c"/>
        </radialGradient>
        <radialGradient id="${uid}-ctx-sweep" cx="74" cy="62" r="46" gradientUnits="userSpaceOnUse">
          <stop offset="56%" stop-color="${activeColor}" stop-opacity="0.05"/>
          <stop offset="100%" stop-color="${activeColor}" stop-opacity="0.28"/>
        </radialGradient>
      </defs>
      <circle cx="74" cy="62" r="53.5" fill="url(#${uid}-ctx-bg)" stroke="rgba(255,255,255,0.08)" stroke-width="0.8"/>
      <circle cx="74" cy="62" r="52.3" fill="none" stroke="rgba(255,255,255,0.03)" stroke-width="0.6"/>
      ${crownPaths}
      <path d="${describeArc(COCKPIT_CX, COCKPIT_CY, 44, COCKPIT_START_DEG, 30)}" fill="none" stroke="#1e1e1e" stroke-width="4.6" stroke-linecap="round"/>
      ${sweepPath}
      ${powerArcPath}
      ${ticksHtml}
      ${labelsHtml}
      ${peakCursorHtml}
      <polygon class="cockpit-needle" points="${describeFloatingNeedle(COCKPIT_CX, COCKPIT_CY, 27.2, 49.5, 1.9, needleDeg)}" fill="${!isIdle && clampedRatio > 0 ? '#faf8f5' : '#555555'}" stroke="${!isIdle && clampedRatio > 0 ? activeColor : '#404040'}" stroke-width="0.65" stroke-linejoin="round"/>
      <circle cx="74" cy="62" r="26.5" fill="#0e0e0e" stroke="${oledBorder}" stroke-opacity="${activeIdx >= 0 ? '0.48' : '1'}" stroke-width="0.9"/>
      <text x="74" y="47.5" class="cockpit-oled-tag" text-anchor="middle">${rawRatio >= 1 ? 'REDLINE' : 'CTX'}</text>
      <text x="74" y="63.5" class="cockpit-oled-val cockpit-oled-ctx-val" text-anchor="middle" fill="${!isIdle && clampedRatio > 0 ? '#faf8f5' : '#737373'}">${esc(currentLabel)}</text>
      <text x="74" y="74.5" class="cockpit-oled-sub" text-anchor="middle" fill="${activeIdx >= 0 ? activeColor : '#737373'}">${esc(limitLabel)}</text>
      <text x="74" y="98" class="cockpit-bay-text cockpit-peak-bay" text-anchor="middle">${esc(peakLabel)}</text>
    </svg>
  `
}

function getCockpitGearMeta(row) {
  if (row?.liveState === 'working') {
    const active = hasActiveTpsHop(row)
    return {
      cls: 'gear-run',
      label: 'D · RUN',
      subHtml: active
        ? `<span class="cockpit-gear-sub mono" data-tps-elapsed="${row.activeHopStartedAt}">${tpsElapsed(row.activeHopStartedAt)}</span>`
        : ''
    }
  }
  if (row?.compactStatus === 'waiting_idle') {
    return {
      cls: 'gear-warn',
      label: 'W · 静默',
      subHtml: `<span class="cockpit-gear-sub mono" data-guard-idle-short="${esc(row.key)}">${esc(guardIdleShortRemaining(row))}</span>`
    }
  }
  if (row?.liveState === 'blocked' || row?.idleBlockedReason === 'pending_tool') {
    return { cls: 'gear-block', label: 'B · BLOCK', subHtml: '' }
  }
  return { cls: 'gear-idle', label: 'P · IDLE', subHtml: '' }
}

function computeCockpitBodySig(row, mode, idx) {
  const gs = getActiveCockpitSettings(state.globalSettings)
  const maxCtx = Number(row?.effectiveRule?.maxContextTokens) || 0
  const maxTurns = Number(row?.effectiveRule?.maxTurnsInterval) || 0
  const relTime = mode === 'overview' ? fmtRelTime(row?.updatedAt) : ''
  const domItem = (row?.occupancyBreakdown || []).find(i => i.category === row?.dominantOccupancy)
  const occSig = (row?.occupancyBreakdown || []).map(i => `${i.category}:${i.share}`).join(',')
  const isWaitingIdle = row?.compactStatus === 'waiting_idle'
  const stableStatusDetail = isWaitingIdle ? '' : (row?.compactStatusDetail ?? '')
  return JSON.stringify([
    mode, idx, row?.key, row?.title, row?.agent, row?.model, row?.workspace, row?.hostId, row?.targetable, row?.targetReason,
    row?.botName, row?.botChatClosed, row?.liveKind, row?.liveState, row?.running, row?.isActivelyRunning,
    row?.depthTier, row?.taskCategory, row?.dominantOccupancy, domItem?.share ?? '', row?.topConsumers?.[0]?.label ?? '', occSig,
    row?.effectiveTps, row?.lastHopTps, row?.tpsPrecision, row?.tpsHopCount, row?.activeHopStartedAt, row?.activeHopIndex,
    row?.currentContext, row?.peakContext, maxCtx, maxTurns, row?.waterlineRatio, row?.waterlineTone,
    row?.turns, row?.estimatedTurns, row?.toolSteps, row?.refetchMultiplier,
    row?.totalTokens, row?.totalInputTokens, row?.cachedInputTokens, row?.freshInputTokens, row?.totalOutputTokens, row?.hasTokenBreakdown,
    row?.needsCompact, row?.compactStatus, stableStatusDetail, row?.compactCapability,
    row?.hardCapReached, row?.effectiveHardCap, row?.effectiveMaxContext, row?.windowTokens, row?.highWatermarkReusePending,
    row?.effectiveGuardEnabled, row?.effectiveRule?.action, row?.idleGateEnabled, row?.idleRequiredMs, row?.idleBlockedReason,
    state.sendingCompactKey === row?.key, relTime,
    gs.tpsYellowMin, gs.tpsGreenMin, gs.tpsBlueMin, gs.tpsRainbowMin, gs.tpsGaugeMax,
    gs.contextRedlinePct, gs.refetchHotMultiplier, gs.lowPowerRender
  ])
}

function computeCockpitDrawerSig(row) {
  return JSON.stringify([
    row?.key, row?.title, row?.totalTokens, row?.cachedInputTokens, row?.freshInputTokens, row?.totalOutputTokens, row?.hasTokenBreakdown,
    row?.effectiveTps, row?.lastHopTps, row?.hopP50Tps, row?.hopP90Tps, row?.tpsHopCount, row?.netLlmDurationMs, row?.strippedToolDurationMs, row?.tpsPrecision,
    row?.occupancyBreakdown, row?.topConsumers, row?.compactCapability, row?.compactStatus, state.sendingCompactKey === row?.key
  ])
}

function renderCockpitCardParts(row, mode = 'overview', idx = 0) {
  const isGuard = mode === 'guard'
  const expanded = !isGuard && state.expandedKey === row.key
  const uid = sanitizeSvgUid(mode, row.key, idx)
  const isIdle = !row.running && !row.isActivelyRunning && row.liveState !== 'working' && row.compactStatus !== 'waiting_idle'
  const tokenBreakdown = getSessionTokenBreakdown(row)
  const maxCtx = Number(row.effectiveRule?.maxContextTokens) || 0
  const maxTurns = Number(row.effectiveRule?.maxTurnsInterval) || 0
  const turns = Number.isFinite(row.turns) ? row.turns : 0
  const turnPct = maxTurns > 0 ? Math.min(100, Math.round((turns / maxTurns) * 100)) : 0
  const turnCls = turnPct >= 85 ? 'is-hot' : turnPct >= 65 ? 'is-warm' : ''
  const activeHop = hasActiveTpsHop(row)
  const hopNum = activeHop
    ? (Number.isFinite(row.activeHopIndex) ? row.activeHopIndex : (row.tpsHopCount ?? 0) + 1)
    : (row.tpsHopCount ?? 0)
  const gear = getCockpitGearMeta(row)
  const modelShort = row.model ? String(row.model).split('/').at(-1) : '未知模型'
  const openLabel = getOpenSessionLabel(row)
  const gs = getActiveCockpitSettings(state.globalSettings)
  const multVal = Number(row.refetchMultiplier)
  const multText = Number.isFinite(multVal) && multVal > 0 ? `×${multVal.toFixed(1)}` : '×0'
  const hotMult = gs.refetchHotMultiplier
  const warmMult = Math.max(6, Math.round(hotMult * 0.5))
  const multCls = multVal >= hotMult ? 'hot' : multVal >= warmMult ? 'warm' : ''

  let cardAlertCls = ''
  let headerHtml = ''
  let footerHtml = ''
  let toggleHtml = ''

  if (!isGuard) {
    const depth = DEPTH_META[row.depthTier] || DEPTH_META.short_light
    const task = TASK_META[row.taskCategory] || TASK_META.code_research
    const domMeta = OCC_META[row.dominantOccupancy] || OCC_META.prompt_system
    const domItem = (row.occupancyBreakdown || []).find(i => i.category === row.dominantOccupancy)
    const topLabel = row.topConsumers?.[0]?.label ? ` · ${row.topConsumers[0].label}` : ''
    const liveCls = row.running ? (row.liveState || 'done') : ''
    if (row.needsCompact) cardAlertCls = 'needs-compact'
    toggleHtml = `${expanded ? '收起' : '解剖'}${iconSvg(expanded ? 'chevron-up' : 'chevron-down')}`

    headerHtml = `
      <div class="session-head">
        <div class="session-title-wrap">
          <span class="live-dot ${liveCls}" title="${row.running ? '在线会话' : '历史会话'}"></span>
          ${renderSessionLinkHtml(row.key, row.title, { title: openLabel })}
        </div>
        <span class="session-time">${fmtRelTime(row.updatedAt)}</span>
      </div>
      <div class="session-tags">
        ${renderSessionMorphBadges(row, { compact: true })}
        <span class="pill pill-compact pill-muted mono">${esc(row.agent || 'unknown')} · ${esc(modelShort)}</span>
        <span class="pill pill-compact pill-muted" title="主机 · 工作区">${esc(row.hostId || 'local')} · ${esc(row.workspace || '—')}</span>
        <span class="pill pill-compact pill-neutral">${iconSvg(task.icon)}<span>${esc(task.label)}</span></span>
        <span class="pill pill-compact pill-${depth.tone}" title="${esc(depth.label)}">${esc(depth.short)}</span>
        ${row.needsCompact ? '<span class="pill pill-compact pill-danger">待压缩</span>' : ''}
      </div>
    `
    footerHtml = `
      ${renderOccBarHtml(row.occupancyBreakdown, true)}
      <div class="dominant-hint">
        <span class="dominant-hint-text">头号占用: <strong>${iconSvg(domMeta.icon)}<span>${esc(domMeta.short)} ${domItem ? domItem.share + '%' : ''}</span></strong>${esc(topLabel)}</span>
        <span class="dominant-toggle-label" data-cockpit-toggle-label="${esc(row.key)}">${toggleHtml}</span>
      </div>
    `
  } else {
    const tone = row.waterlineTone === 'danger' ? 'over' : row.waterlineTone === 'warning' ? 'warn' : 'ok'
    const stateLabel = row.liveState === 'done' ? '已收口' : row.liveState === 'waiting' || row.liveState === 'blocked' ? '等待中' : '运行中'
    const stateTone = row.liveState === 'working' ? 'info' : 'ok'
    const statusMeta = getGuardStatusMeta(row)
    const isManualRequired = statusMeta.status === 'manual_required'
    const compactBtn = renderCompactBtnHtml(row, { emphasizeManual: isManualRequired })
    const toolStepsSuffix = Number(row.toolSteps) > 0 ? ` · ${row.toolSteps} 工具步` : ''
    cardAlertCls = isManualRequired ? 'manual-required' : tone === 'over' ? 'over' : ''
    const detailHtml = statusMeta.detail
      ? `<div class="waterline-status-detail ${isManualRequired || statusMeta.status === 'pending_turn_end' ? 'is-warn' : ''}">${esc(statusMeta.detail)}</div>`
      : ''

    headerHtml = `
      <div class="waterline-head">
        <div class="session-title-wrap">
          <span class="live-dot ${row.liveState || 'working'}"></span>
          ${renderSessionLinkHtml(row.key, row.title, { title: openLabel })}
        </div>
        <div class="log-badges">
          ${renderSessionMorphBadges(row, { compact: true })}
          <span class="pill pill-compact pill-${stateTone}">${stateLabel}</span>
        </div>
      </div>
      <div class="session-tags">
        <span class="pill pill-compact pill-muted mono">${esc(row.agent || 'unknown')} · ${esc(modelShort)}</span>
        <span class="pill pill-compact pill-muted" title="主机 · 工作区">${esc(row.hostId || 'local')} · ${esc(row.workspace || '—')}</span>
      </div>
    `
    footerHtml = `
      <div class="waterline-status-bar">
        <span class="pill ${statusMeta.pillClass}" title="${esc(statusMeta.detail || statusMeta.label)}"><span class="status-dot ${statusMeta.dotClass}"></span><span${statusMeta.status === 'waiting_idle' ? ` data-guard-idle-label="${esc(row.key)}"` : ''}>${esc(statusMeta.label)}</span></span>
        ${renderCapabilityBadgeHtml(row)}
      </div>
      ${detailHtml}
      <div class="cockpit-guard-strip">
        <div class="waterline-metric-line">
          <span class="waterline-metric-k">当前单次窗口</span>
          <span class="waterline-metric-v mono ${tone === 'over' ? 'hot' : tone === 'warn' ? 'warm' : ''}">${fmtTokens(row.currentContext)} / ${fmtTokens(maxCtx)} · ${turns} / ${maxTurns} 轮${toolStepsSuffix}</span>
        </div>
        ${row.idleGateEnabled ? `<div class="waterline-metric-line"><span class="waterline-metric-k">空闲静默</span><span class="waterline-metric-v mono" data-guard-idle-elapsed="${esc(row.key)}">${guardIdleMetric(row)}</span></div>` : ''}
      </div>
      <div class="waterline-foot">
        <span class="mono muted-text">${esc(row.workspace || '—')} · ${esc(row.agent || 'unknown')}</span>
        <div class="waterline-actions">
          <button type="button" class="btn btn-secondary btn-xs" data-open-session="${esc(row.key)}">${iconSvg('arrow-up-right')}<span>${esc(openLabel)}</span></button>
          ${compactBtn}
        </div>
      </div>
    `
  }

  const odoEnergyBar = tokenBreakdown.breakdownKnown && tokenBreakdown.total > 0
    ? `
      <div class="cockpit-odo-bar" aria-hidden="true">
        <span class="token-part cached" style="width:${tokenBreakdown.cachePct}%"></span>
        <span class="token-part fresh" style="width:${tokenBreakdown.freshPct}%"></span>
        <span class="token-part output" style="width:${tokenBreakdown.outputPct}%"></span>
      </div>
    `
    : '<div class="cockpit-odo-bar is-empty" aria-hidden="true"></div>'

  const brandKey = normalizeBrandAgent(row?.agent)
  const clientEmblemHtml = brandKey
    ? `<span class="cockpit-client-emblem" data-cockpit-client="${brandKey}" title="${esc(GUARD_LABELS[brandKey] || brandKey)}" aria-hidden="true">${renderAgentBrandBadge(brandKey, 14)}</span>`
    : ''

  const bodyHtml = `
    ${headerHtml}
    <div class="cockpit-cluster">
      ${clientEmblemHtml}
      <div class="cockpit-dial cockpit-dial-tps">${renderTpsGaugeSvg(row, uid, gs, isIdle)}</div>
      <div class="cockpit-center">
        <div class="cockpit-gear ${gear.cls}">
          <span class="cockpit-gear-dot"></span>
          <span class="cockpit-gear-label mono">${gear.label}</span>
          ${gear.subHtml}
        </div>
        <div class="cockpit-trip-list">
          <div class="cockpit-trip-row cockpit-trip-turns">
            <div class="cockpit-trip-head">
              <span class="cockpit-trip-k">轮次</span>
              <span class="cockpit-trip-v mono">${row.estimatedTurns ? '约' : ''}${turns}/${maxTurns || '—'}</span>
            </div>
            <div class="cockpit-turn-bar"><span class="cockpit-turn-fill ${turnCls}" style="width:${turnPct}%"></span></div>
          </div>
          <div class="cockpit-trip-row">
            <span class="cockpit-trip-k">工具步</span>
            <span class="cockpit-trip-v mono">${row.toolSteps ?? 0} 步</span>
          </div>
          <div class="cockpit-trip-row">
            <span class="cockpit-trip-k">推理跳</span>
            <span class="cockpit-trip-v mono">#${hopNum}</span>
          </div>
        </div>
      </div>
      <div class="cockpit-dial cockpit-dial-ctx">${renderContextGaugeSvg(row, uid, gs, isIdle)}</div>
    </div>
    <div class="cockpit-odo">
      <div class="cockpit-odo-top">
        <div class="cockpit-odo-left">
          <span class="cockpit-odo-label">累计总用量</span>
          <strong class="cockpit-odo-val mono">ODO ${fmtTokens(tokenBreakdown.total)}</strong>
        </div>
        <span class="cockpit-refetch-badge mono ${multCls}">重刷 ${multText}</span>
      </div>
      <div class="cockpit-odo-breakdown token-summary">${renderTokenSummary(tokenBreakdown)}${isGuard ? '<span>（仅计累计审计，不触发单轮超限）</span>' : ''}</div>
      ${odoEnergyBar}
    </div>
    ${footerHtml}
  `

  const cardClass = [
    'cockpit-card',
    isGuard ? 'cockpit-mode-guard' : 'cockpit-mode-overview',
    expanded ? 'expanded' : '',
    isIdle ? 'is-idle' : '',
    cardAlertCls
  ].filter(Boolean).join(' ')

  const bodySig = computeCockpitBodySig(row, mode, idx)
  const drawerSig = expanded ? computeCockpitDrawerSig(row) : ''
  const drawerHtml = expanded ? renderSessionDrawer(row) : ''

  return { cardClass, bodySig, drawerSig, expanded, bodyHtml, drawerHtml, toggleHtml }
}

function renderCockpitCard(row, mode = 'overview', idx = 0) {
  const isGuard = mode === 'guard'
  const parts = renderCockpitCardParts(row, mode, idx)
  const toggleAttr = !isGuard ? ` data-toggle-session="${esc(row.key)}"` : ''
  const drawerSlot = !isGuard
    ? `<div class="cockpit-drawer-slot" data-cockpit-drawer="${esc(row.key)}" data-drawer-sig="${esc(parts.drawerSig)}">${parts.drawerHtml}</div>`
    : ''
  return `
    <article class="${parts.cardClass}" data-session-key="${esc(row.key)}" data-cockpit-mode="${mode}" data-cockpit-sig="${esc(parts.bodySig)}">
      <div class="cockpit-body" data-cockpit-body="1"${toggleAttr}>${parts.bodyHtml}</div>
      ${drawerSlot}
    </article>
  `
}

function canPatchDomList(list) {
  return typeof Element !== 'undefined' &&
    list instanceof Element &&
    typeof document !== 'undefined' &&
    typeof document.createElement === 'function'
}

function patchCockpitList(list, rows, mode) {
  if (!canPatchDomList(list)) {
    list.innerHTML = rows.map((row, idx) => renderCockpitCard(row, mode, idx)).join('')
    return
  }

  const isGuard = mode === 'guard'
  const existingMap = new Map()
  const staleNodes = []
  for (const child of Array.from(list.children || [])) {
    const key = child.dataset?.sessionKey
    if (key && child.classList?.contains('cockpit-card') && child.dataset?.cockpitMode === mode) {
      existingMap.set(key, child)
    } else {
      staleNodes.push(child)
    }
  }
  for (const node of staleNodes) node.remove()

  const keepKeys = new Set(rows.map(row => row.key))
  for (const [key, node] of existingMap.entries()) {
    if (!keepKeys.has(key)) {
      node.remove()
      existingMap.delete(key)
    }
  }

  rows.forEach((row, idx) => {
    const parts = renderCockpitCardParts(row, mode, idx)
    let card = existingMap.get(row.key)
    if (!card) {
      card = document.createElement('article')
      card.className = parts.cardClass
      card.dataset.sessionKey = row.key
      card.dataset.cockpitMode = mode
      card.dataset.cockpitSig = parts.bodySig

      const bodyEl = document.createElement('div')
      bodyEl.className = 'cockpit-body'
      bodyEl.dataset.cockpitBody = '1'
      if (!isGuard) bodyEl.dataset.toggleSession = row.key
      bodyEl.innerHTML = parts.bodyHtml
      card.appendChild(bodyEl)

      if (!isGuard) {
        const drawerEl = document.createElement('div')
        drawerEl.className = 'cockpit-drawer-slot'
        drawerEl.dataset.cockpitDrawer = row.key
        drawerEl.dataset.drawerSig = parts.drawerSig
        drawerEl.innerHTML = parts.drawerHtml
        card.appendChild(drawerEl)
      }
    } else {
      if (card.className !== parts.cardClass) card.className = parts.cardClass
      const bodyEl = card.querySelector('[data-cockpit-body]')
      if (card.dataset.cockpitSig !== parts.bodySig) {
        card.dataset.cockpitSig = parts.bodySig
        if (bodyEl) bodyEl.innerHTML = parts.bodyHtml
      } else {
        if (!isGuard) {
          const toggleEl = card.querySelector('[data-cockpit-toggle-label]')
          if (toggleEl && toggleEl.innerHTML !== parts.toggleHtml) toggleEl.innerHTML = parts.toggleHtml
        }
        if (row.compactStatus === 'waiting_idle') {
          const idleLabel = card.querySelector('[data-guard-idle-label]')
          if (idleLabel) {
            const text = guardIdleCountdown(row)
            idleLabel.textContent = text
            if (idleLabel.parentElement) idleLabel.parentElement.title = text
          }
          const idleElapsed = card.querySelector('[data-guard-idle-elapsed]')
          if (idleElapsed) idleElapsed.textContent = guardIdleMetric(row)
          const idleShort = card.querySelector('[data-guard-idle-short]')
          if (idleShort) idleShort.textContent = guardIdleShortRemaining(row)
        }
        if (hasActiveTpsHop(row)) {
          const tpsEl = card.querySelector('[data-tps-elapsed]')
          if (tpsEl) tpsEl.textContent = tpsElapsed(row.activeHopStartedAt)
        }
      }

      if (!isGuard) {
        const drawerEl = card.querySelector('[data-cockpit-drawer]')
        if (drawerEl && drawerEl.dataset.drawerSig !== parts.drawerSig) {
          drawerEl.dataset.drawerSig = parts.drawerSig
          drawerEl.innerHTML = parts.drawerHtml
        }
      }
    }

    const currentAt = list.children[idx]
    if (currentAt !== card) {
      list.insertBefore(card, currentAt || null)
    }
  })
}

function renderSessionDrawer(row) {
  const tokens = getSessionTokenBreakdown(row)
  const sessionId = String(row.sessionId ?? '')
  const tokenParts = [
    { label: '缓存命中', count: tokens.cached, percent: tokens.cachePct, kind: 'cached' },
    { label: '新输入', count: tokens.fresh, percent: tokens.freshPct, kind: 'fresh' },
    { label: '输出', count: tokens.output, percent: tokens.outputPct, kind: 'output' }
  ]
  const tokenChart = tokens.breakdownKnown ? `
    <div class="token-breakdown-track" aria-hidden="true">
      ${tokenParts.map(part => `<span class="token-part ${part.kind}" style="width:${part.percent}%"></span>`).join('')}
    </div>
    <div class="token-breakdown-legend">
      ${tokenParts.map(part => `<div><span class="token-part ${part.kind}" aria-hidden="true"></span>${part.label}<strong class="mono">${fmtTokens(part.count)}</strong></div>`).join('')}
    </div>` : `<div class="token-summary">${UNKNOWN_TOKEN_BREAKDOWN}</div>`
  const occupancy = Array.isArray(row.occupancyBreakdown) ? row.occupancyBreakdown : []
  const breakdownHtml = occupancy.map(item => {
    const meta = OCC_META[item.category] || OCC_META.prompt_system
    return `
      <div class="breakdown-cell">
        <div class="breakdown-top">
          <span class="breakdown-label">
            <span class="legend-dot" style="background:${meta.color}"></span>
            <span>${esc(meta.short)}</span>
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

  const consumersHtml = Array.isArray(row.topConsumers) && row.topConsumers.length
    ? row.topConsumers.map((item, idx) => {
        const meta = OCC_META[item.category] || OCC_META.prompt_system
        return `
          <div class="consumer-row">
            <div class="consumer-left">
              <span class="consumer-rank">#${idx + 1}</span>
              <span class="legend-dot" style="background:${meta.color}"></span>
              <span class="consumer-label" title="${esc(item.label)}">${iconSvg(meta.icon)}<span>${esc(item.label)}</span></span>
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
      <button type="button" class="btn btn-secondary btn-xs" data-open-session="${esc(row.key)}">${iconSvg('arrow-up-right')}<span>${esc(openLabel)}</span></button>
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
      <div class="drawer-token-breakdown">
        <div class="drawer-section-title">全生命周期 Token 构成</div>
        <div class="drawer-token-total"><span>累计总用量</span><strong class="mono">${fmtTokens(tokens.total)}</strong></div>
        ${tokenChart}
        <div class="token-summary">/compact 仅回落当前单次窗口，累计总耗持续保留</div>
      </div>
      ${renderTpsDrawer(row)}
      <div>
        <div class="drawer-section-title">7 类内容占用精确剖析</div>
        <div class="breakdown-grid">${breakdownHtml}</div>
      </div>
      <div>
        <div class="drawer-section-title">Top 5 单次最高占用项排行榜</div>
        <div class="consumer-list">${consumersHtml}</div>
      </div>
      <div class="drawer-footer">
        <span class="muted-text mono" title="${esc(sessionId)}">ID: ${esc(sessionId.slice(0, 14) || '—')}</span>
        ${compactBtn}
      </div>
    </div>
  `
}

function renderSessions() {
  if (state.activeTab === 'anatomy') clearTpsTicker()
  const list = $('#session-list')
  const pager = $('#pagination-bar')
  if (!list || !pager) return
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

  patchCockpitList(list, rows, 'overview')

  const totalPages = Math.max(1, Math.ceil(state.ledger.totalMatches / state.ledger.pageSize))
  if (state.activeTab === 'anatomy') syncTpsTicker()
  if (totalPages > 1) {
    pager.classList.remove('hidden')
    pager.innerHTML = `
      <button type="button" class="btn btn-secondary btn-xs" id="btn-prev-page" ${state.ledger.page <= 0 ? 'disabled' : ''}>${iconSvg('arrow-left')}<span>上一页</span></button>
      <span class="muted-text mono">第 ${state.ledger.page + 1} / ${totalPages} 页 · 共 ${state.ledger.totalMatches} 条</span>
      <button type="button" class="btn btn-secondary btn-xs" id="btn-next-page" ${state.ledger.page >= totalPages - 1 ? 'disabled' : ''}><span>下一页</span>${iconSvg('arrow-right')}</button>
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
  if (!sourceBadge || !label || !meta || !btn || !icon || !btnText) return

  btn.classList.toggle('syncing', state.syncingKernel)
  btn.disabled = state.syncingKernel
  icon.innerHTML = iconSvg(state.syncingKernel ? 'refresh' : 'zap')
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
        ...agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}${a.default ? ' (默认)' : ''}</option>`)
      ].join('')
    : [
        ...agents.map(a => `<option value="${esc(a.id)}" ${a.id === target.agent ? 'selected' : ''}>${esc(a.name)}${a.default ? ' (默认)' : ''}</option>`),
        ...(!matchedAgent && target.agent ? [`<option value="${esc(target.agent)}" selected>${esc(target.agent)} (自定义)</option>`] : [])
      ].join('')

  const models = matchedAgent?.models || []
  const matchedModel = modelUnmatched ? null : models.find(m => m.id === target.model)
  const modelOptions = modelUnmatched
    ? [
        `<option value="" selected>未匹配模型: ${esc(target.unmatchedModel || '空')}（请手动选择）</option>`,
        ...models.map(m => `<option value="${esc(m.id)}">${esc(m.label)}${m.isDefault ? ' (默认)' : ''}</option>`)
      ].join('')
    : [
        ...models.map(m => `<option value="${esc(m.id)}" ${m.id === target.model ? 'selected' : ''}>${esc(m.label)}${m.isDefault ? ' (默认)' : ''}</option>`),
        ...(!matchedModel && target.model ? [`<option value="${esc(target.model)}" selected>${esc(target.model)}</option>`] : [])
      ].join('')

  const efforts = matchedModel?.efforts || []
  const effortItems = efforts.map(e => typeof e === 'string' ? { value: e, label: e } : e).filter(e => e?.value)
  const effortUnmatched = isEffortUnmatched(target)
  const hasCustomEffort = target.effort && !effortItems.some(e => e.value === target.effort)
  const effortOptions = [
    `<option value="" ${!target.effort ? 'selected' : ''}>${efforts.length ? '默认' : '无档位'}</option>`,
    ...effortItems.map(e => `<option value="${esc(e.value)}" ${e.value === target.effort ? 'selected' : ''}>${esc(e.label || e.value)}</option>`),
    ...(hasCustomEffort ? [`<option value="${esc(target.effort)}" selected>${esc(target.effort)}</option>`] : [])
  ].join('')

  const effortDisabled = modelUnmatched || (efforts.length === 0 && !target.effort)
  const modelHintText = modelUnmatched
    ? `未匹配模型: ${target.unmatchedModel || '空'}（请手动选择）`
    : (target.model || '未选择模型')

  return {
    agentUnmatched,
    modelUnmatched,
    agentOptions,
    modelOptions,
    effortOptions,
    effortDisabled,
    effortUnmatched,
    modelHintText
  }
}

function renderTargetRowHtml(target, ruleIdx, slot, fallbackIdx = -1) {
  const d = buildTargetSelectData(target)
  const isFallback = slot === 'fallback'
  const targetUnmatched = d.agentUnmatched || d.modelUnmatched || d.effortUnmatched
  const slotAttrs = isFallback
    ? `data-target-slot="fallback" data-fallback-idx="${fallbackIdx}"`
    : `data-target-slot="primary"`

  const headerRight = isFallback
    ? `<button type="button" class="rule-del-btn" data-del-fallback="${ruleIdx}:${fallbackIdx}" title="移除该次级备选" aria-label="移除该次级备选">${iconSvg('x')}</button>`
    : `<button type="button" class="btn btn-ghost btn-xs" data-add-fallback="${ruleIdx}" title="新增一条次级备选路由">${iconSvg('plus')}<span>备选</span></button>`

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
          <div class="model-id-hint ${d.modelUnmatched ? 'unmatched' : ''}" title="${esc(d.modelHintText)}">${d.modelUnmatched ? iconSvg('alert-triangle') : ''}<span>${esc(d.modelHintText)}</span></div>
        </div>
        <div class="sel-group">
          <span class="sel-label">思考强度</span>
          <select class="select ${d.effortUnmatched ? 'is-unmatched' : ''}" data-target-field="effort" aria-label="思考强度" ${d.effortDisabled ? 'disabled' : ''}>${d.effortOptions}</select>
        </div>
      </div>
    </div>
  `
}

function updateUnmatchedIndicators() {
  const rules = state.draftConfig?.routingRules || []
  const count = countUnmatchedTargets(rules)
  const summaryPill = $('#routing-unmatched-summary')
  if (summaryPill) {
    if (count > 0) {
      summaryPill.innerHTML = `${iconSvg('alert-triangle')}<span>${count} 项未匹配</span>`
      summaryPill.classList.remove('hidden')
    } else {
      summaryPill.classList.add('hidden')
    }
  }
  renderTabBadges()
}

function shortModelName(modelId) {
  let id = String(modelId ?? '').trim()
  if (!id) return ''
  if (id.startsWith('[')) {
    try {
      const tuple = JSON.parse(id)
      if (Array.isArray(tuple) && tuple.length === 2 && typeof tuple[1] === 'string') {
        id = tuple[1].trim()
      }
    } catch {}
  }
  const slash = id.lastIndexOf('/')
  return slash >= 0 ? id.slice(slash + 1) : id
}

function formatRouteTargetSummary(target) {
  const unmatched = isTargetUnmatched(target)
  if (unmatched) {
    return { summary: '未匹配 · 请补全', isFree: false, unmatched: true }
  }
  const agent = String(target.agent || '').trim()
  const model = shortModelName(target.model)
  const effort = String(target.effort || '').trim()
  const summary = [agent, model, effort].filter(Boolean).join(' · ') || '未配置'
  const isFree = /(?:free|flash)/i.test(model)
  return { summary, isFree, unmatched: false }
}

function buildRuleIconOptionsHtml(selectedKey) {
  const hasOption = ROUTE_ICON_OPTIONS.some(([key]) => key === selectedKey)
  const items = hasOption ? ROUTE_ICON_OPTIONS : [[selectedKey, `自定义 · ${selectedKey || '默认'}`], ...ROUTE_ICON_OPTIONS]
  return items
    .map(([key, label]) => `<option value="${esc(key)}"${key === selectedKey ? ' selected' : ''}>${esc(label)}</option>`)
    .join('')
}

function updateBlockSelectsInPlace(block, target, fieldHint) {
  if (!block || !target) return
  const d = buildTargetSelectData(target)
  const agentSel = block.querySelector('select[data-target-field="agent"]')
  const modelSel = block.querySelector('select[data-target-field="model"]')
  const effortSel = block.querySelector('select[data-target-field="effort"]')
  const hint = block.querySelector('.model-id-hint')

  block.classList.toggle('has-unmatched-target', d.agentUnmatched || d.modelUnmatched || d.effortUnmatched)
  if (agentSel && (!fieldHint || fieldHint !== 'agent') && document.activeElement !== agentSel) {
    agentSel.innerHTML = d.agentOptions
    agentSel.classList.toggle('is-unmatched', d.agentUnmatched)
    if (d.agentUnmatched) agentSel.value = ''
  } else if (agentSel) {
    agentSel.classList.toggle('is-unmatched', d.agentUnmatched)
  }
  if (modelSel && (!fieldHint || fieldHint !== 'model') && document.activeElement !== modelSel) {
    modelSel.innerHTML = d.modelOptions
    modelSel.classList.toggle('is-unmatched', d.modelUnmatched)
    if (d.modelUnmatched) modelSel.value = ''
  } else if (modelSel) {
    modelSel.classList.toggle('is-unmatched', d.modelUnmatched)
  }
  if (effortSel && (!fieldHint || fieldHint !== 'effort') && document.activeElement !== effortSel) {
    effortSel.innerHTML = d.effortOptions
    effortSel.disabled = d.effortDisabled
  }
  if (effortSel) effortSel.classList.toggle('is-unmatched', d.effortUnmatched)
  if (hint) {
    hint.innerHTML = `${d.modelUnmatched ? iconSvg('alert-triangle') : ''}<span>${esc(d.modelHintText)}</span>`
    hint.title = d.modelHintText
    hint.classList.toggle('unmatched', d.modelUnmatched)
  }
}

function updateRuleCardSummaryInPlace(card, rule) {
  if (!card || !rule) return
  const disabled = rule.enabled === false
  const unmatched = isRuleUnmatched(rule)
  card.classList.toggle('is-disabled', disabled)
  card.classList.toggle('disabled', disabled)
  card.classList.toggle('has-unmatched', unmatched)

  const iconKey = legacyIconKey(rule.icon, rule.id, rule.taskName)
  const summaryIcon = card.querySelector('.rule-summary-icon')
  if (summaryIcon && summaryIcon.outerHTML) {
    summaryIcon.outerHTML = iconSvg(iconKey, 'rule-summary-icon')
  }
  const preview = card.querySelector('.rule-icon-preview')
  if (preview) preview.innerHTML = iconSvg(iconKey)

  const nameEl = card.querySelector('.rule-summary-name')
  if (nameEl) nameEl.textContent = stripEmojiText(rule.taskName) || '未命名任务'

  const primaryMeta = formatRouteTargetSummary(rule.primary)
  const tagEl = card.querySelector('.rule-summary-tag')
  if (tagEl) {
    tagEl.classList.toggle('is-unmatched', primaryMeta.unmatched)
    tagEl.innerHTML = `${primaryMeta.isFree && !primaryMeta.unmatched ? '<span class="status-dot ok"></span>' : ''}${esc(primaryMeta.summary)}`
  }

  const fbCount = Array.isArray(rule.fallbacks) ? rule.fallbacks.length : 0
  const badgeEl = card.querySelector('.rule-fallback-badge')
  if (fbCount > 0) {
    if (badgeEl) {
      badgeEl.textContent = `+${fbCount}`
      badgeEl.classList.remove('hidden')
    } else if (tagEl && typeof tagEl.insertAdjacentHTML === 'function') {
      tagEl.insertAdjacentHTML('afterend', `<span class="rule-fallback-badge mono">+${fbCount}</span>`)
    }
  } else if (badgeEl) {
    badgeEl.classList.add('hidden')
  }

  const unmatchedPill = card.querySelector('[data-rule-unmatched-pill]')
  if (unmatchedPill) unmatchedPill.classList.toggle('hidden', !unmatched)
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
      updateBlockSelectsInPlace(block, target)
    })
    updateRuleCardSummaryInPlace(card, rule)
  })
}

function renderDrawers() {
  const exportDrawer = $('#export-drawer')
  const importDrawer = $('#import-drawer')
  const analysisDrawer = $('#analysis-drawer')
  if (!exportDrawer || !importDrawer || !analysisDrawer) return

  exportDrawer.classList.toggle('hidden', state.activeDrawer !== 'export')
  importDrawer.classList.toggle('hidden', state.activeDrawer !== 'import')
  analysisDrawer.classList.toggle('hidden', state.activeDrawer !== 'analysis')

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
      statusBox.innerHTML = r.copied
        ? `${iconSvg('check')}<span>提示词已生成并复制到剪贴板（基于 ${r.sessionCount} 场会话），直接粘贴给任意 Agent 运行即可</span>`
        : `${iconSvg('alert-triangle')}<span>提示词已生成（基于 ${r.sessionCount} 场会话），请点击下方按钮手动复制</span>`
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

const injectionCards = [
  { name: 'bot', key: 'botInjection' },
  { name: 'harness', key: 'harnessInjection' }
]

function renderInjections() {
  for (const { name, key } of injectionCards) {
    const value = state.config?.[key]
    const edit = state.injectionEdits[name]
    const enabled = document.getElementById('cfg-' + name + '-enabled')
    const text = document.getElementById('cfg-' + name + '-text')
    const save = document.getElementById('btn-save-' + name)
    if (!enabled || !text || !save) continue
    enabled.checked = edit.pending?.enabled ?? value?.enabled ?? false
    enabled.disabled = !state.configHydrated || !value || Boolean(edit.pending)
    if (name === 'bot') {
      const routing = $('#cfg-bot-routing')
      if (routing) {
        routing.checked = edit.pending?.includeRouting ?? value?.includeRouting ?? false
        routing.disabled = !state.configHydrated || !value || Boolean(edit.pending)
      }
    }
    const nextText = edit.draft ?? value?.text ?? ''
    if (!edit.composing && document.activeElement !== text && text.value !== nextText) text.value = nextText
    text.disabled = !state.configHydrated || Boolean(edit.pending)
    save.disabled = !state.configHydrated || !value || Boolean(edit.pending) || edit.draft === null || edit.draft === value.text
    const statusEl = document.getElementById(name + '-save-status')
    if (statusEl) {
      statusEl.textContent = edit.pending ? '正在保存…' :
        edit.feedback || (edit.draft !== null && edit.draft !== value?.text ? '有未保存修改' : '')
    }
  }
  const badge = $('#bot-sync-badge')
  if (!badge) return
  const status = state.botSync
  const enabled = state.config.botInjection?.enabled === true
  const synced = Boolean(enabled && status?.watching && !status.syncing && !status.lastError && status.syncedBots === status.totalBots)
  badge.classList.toggle('pill-ok', synced)
  badge.classList.toggle('pill-muted', !synced)
  badge.textContent = !status ? '正在读取同步状态' : status.lastError ? '同步异常 · ' + status.lastError :
    !enabled ? '已关闭' : status.syncing ? '正在同步 Bot' : synced ? '已实时同步全部 ' + status.syncedBots + ' 个 Bot（下一轮生效）' :
    '已同步 ' + status.syncedBots + '/' + status.totalBots + ' 个 Bot · ' + (status.watching ? '监听中' : '监听未就绪')
}

async function saveInjection(name, key, patch) {
  const edit = state.injectionEdits[name]
  if (edit.pending) return
  edit.pending = patch
  edit.feedback = ''
  renderInjections()
  try {
    const saved = await orca.plugin.request('dispatch.injections.patch', { [key]: patch })
    state.config[key] = saved[key]
    if (patch.text !== undefined && edit.draft === patch.text) edit.draft = null
    edit.feedback = edit.draft === null ? (patch.text === undefined ? '开关已自动保存' : '提示词已保存') : ''
  } catch (error) {
    edit.feedback = '保存失败 · ' + (error?.message || error)
  } finally {
    edit.pending = null
    renderInjections()
  }
}

function bindInjections() {
  for (const { name, key } of injectionCards) {
    const text = document.getElementById('cfg-' + name + '-text')
    text.addEventListener('input', () => {
      state.injectionEdits[name].draft = text.value
      state.injectionEdits[name].feedback = ''
      renderInjections()
    })
    text.addEventListener('compositionstart', () => {
      state.injectionEdits[name].composing = true
    })
    text.addEventListener('compositionend', () => {
      state.injectionEdits[name].composing = false
      state.injectionEdits[name].draft = text.value
      renderInjections()
    })
    document.getElementById('cfg-' + name + '-enabled').addEventListener('change', event => {
      void saveInjection(name, key, { enabled: event.target.checked })
    })
    document.getElementById('btn-save-' + name).addEventListener('click', () => {
      void saveInjection(name, key, { text: text.value })
    })
  }
  $('#cfg-bot-routing').addEventListener('change', event => {
    void saveInjection('bot', 'botInjection', { includeRouting: event.target.checked })
  })
}

function captureRoutingFocus(list) {
  const active = document.activeElement
  if (!active || !list) return null
  const inside = typeof list.contains === 'function' ? list.contains(active) : active.closest?.('#routing-list') === list
  if (!inside) return null
  const card = active.closest?.('[data-rule-idx]')
  if (!card) return null
  const block = active.closest?.('[data-target-slot]')
  return {
    ruleId: card.dataset?.ruleId || '',
    ruleIdx: card.dataset?.ruleIdx || '',
    ruleField: active.dataset?.ruleField || '',
    targetField: active.dataset?.targetField || '',
    targetSlot: block?.dataset?.targetSlot || '',
    fallbackIdx: block?.dataset?.fallbackIdx || '',
    selStart: typeof active.selectionStart === 'number' ? active.selectionStart : null,
    selEnd: typeof active.selectionEnd === 'number' ? active.selectionEnd : null
  }
}

function restoreRoutingFocus(list, snap) {
  if (!list || !snap) return
  const cards = Array.from(list.querySelectorAll?.('.rule-card[data-rule-idx]') || [])
  const card = (snap.ruleId && cards.find(c => c.dataset?.ruleId === snap.ruleId)) ||
    cards.find(c => c.dataset?.ruleIdx === snap.ruleIdx)
  if (!card) return
  let targetEl = null
  if (snap.ruleField) {
    const candidates = Array.from(card.querySelectorAll?.('[data-rule-field]') || [])
    targetEl = candidates.find(el => el.dataset?.ruleField === snap.ruleField) || null
  } else if (snap.targetField) {
    const blocks = Array.from(card.querySelectorAll?.('[data-target-slot]') || [])
    const block = blocks.find(b => b.dataset?.targetSlot === snap.targetSlot &&
      (snap.targetSlot !== 'fallback' || b.dataset?.fallbackIdx === snap.fallbackIdx))
    if (block) {
      const fields = Array.from(block.querySelectorAll?.('[data-target-field]') || [])
      targetEl = fields.find(el => el.dataset?.targetField === snap.targetField) || null
    }
  }
  if (!targetEl || typeof targetEl.focus !== 'function') return
  try { targetEl.focus({ preventScroll: true }) } catch { targetEl.focus() }
  if (snap.selStart !== null && typeof targetEl.setSelectionRange === 'function') {
    try { targetEl.setSelectionRange(snap.selStart, snap.selEnd ?? snap.selStart) } catch {}
  }
}

function toggleRuleAccordion(summaryEl) {
  if (!summaryEl) return
  const ruleKey = summaryEl.dataset?.toggleRule ?? summaryEl.getAttribute?.('data-toggle-rule')
  if (!ruleKey) return
  const card = summaryEl.closest?.('.rule-card')
  const body = card?.querySelector?.('.rule-body')
  const expanded = !state.expandedRouteIds.has(ruleKey)
  if (expanded) state.expandedRouteIds.add(ruleKey)
  else state.expandedRouteIds.delete(ruleKey)
  summaryEl.setAttribute('aria-expanded', String(expanded))
  if (body) body.hidden = !expanded
}

function suggestLiveRouteTargetClient(target) {
  const original = ensureTargetShape(target)
  const agent = findAgentInCatalog(original.agent)
  if (!agent) return { ...original, changed: false }
  const alignEffort = model => {
    const allowed = effortValues(model)
    if (!allowed.length) return ''
    return !original.effort || allowed.includes(original.effort)
      ? original.effort
      : model.defaultEffort || (allowed.includes('high') ? 'high' : allowed[0])
  }
  const exact = agent.models.find(model => model.id === original.model)
  if (exact) {
    const effort = alignEffort(exact)
    return { agent: agent.id, model: exact.id, effort, changed: effort !== original.effort }
  }
  let id = original.model.trim()
  const prefixes = ['kk-gpt/', 'group/auto-', 'group/', 'croli/', 'codex/', 'claude/', 'auto/']
  let prefix = prefixes.find(value => id.startsWith(value))
  while (prefix) {
    id = id.slice(prefix.length)
    prefix = prefixes.find(value => id.startsWith(value))
  }
  id = id.replace(/\bv4-1\b/gi, 'v4.1')
  let mapped = agent.models.find(model => model.id === 'auto/' + id)
  if (!mapped) {
    const base = value => value.replace(/(?:\[1m\]|:max)$/i, '').toLowerCase()
    mapped = agent.models.find(model => base(model.id) === base(id))
  }
  mapped ||= agent.models.find(model => model.isDefault) || agent.models[0]
  if (!mapped) return { ...original, changed: false }
  return { agent: agent.id, model: mapped.id, effort: alignEffort(mapped), changed: true }
}

function renderLiveRouteAlignBanner() {
  const tab = $('#tab-routing')
  if (!tab) return
  let banner = typeof tab.querySelector === 'function'
    ? tab.querySelector('[data-routing-align-banner="1"]')
    : Array.isArray(tab.children)
      ? tab.children.find(child => child?.dataset?.routingAlignBanner === '1') || null
      : null
  const count = countUnmatchedTargets(state.draftConfig?.routingRules || [])
  if (!banner) {
    banner = document.createElement('div')
    if (banner.dataset) banner.dataset.routingAlignBanner = '1'
    else if (typeof banner.setAttribute === 'function') banner.setAttribute('data-routing-align-banner', '1')
    banner.className = 'routing-align-banner hidden'
    if (typeof tab.insertBefore === 'function') {
      tab.insertBefore(banner, tab.firstElementChild ?? tab.children?.[0] ?? null)
    } else if (Array.isArray(tab.children)) {
      tab.children.unshift(banner)
      banner.parentNode = tab
    } else if (typeof tab.appendChild === 'function') {
      tab.appendChild(banner)
    }
  }
  if (!count) {
    if (typeof banner.classList?.add === 'function') banner.classList.add('hidden')
    banner.innerHTML = ''
    return
  }
  if (typeof banner.classList?.remove === 'function') banner.classList.remove('hidden')
  banner.innerHTML = `<span class="muted-text">${count} 个路由目标与实时模型目录不匹配</span><button type="button" class="btn btn-secondary btn-xs" data-action="align-live-routes">一键对齐实时模型 (${count})</button>`
}

function alignLiveRoutes() {
  if (!state.draftConfig) return
  for (const rule of state.draftConfig.routingRules || []) {
    for (const target of [rule.primary, ...(rule.fallbacks || [])]) {
      const next = suggestLiveRouteTargetClient(target)
      if (next.changed) {
        target.agent = next.agent
        target.model = next.model
        target.effort = next.effort
        delete target.unmatchedAgent
        delete target.unmatchedModel
      }
    }
  }
  state.routingDirty = true
  renderRoutingTab()
  showToast('路由已按实时模型目录对齐，请保存后生效', 'info')
}

function renderRoutingTab() {
  renderKernelStatus()
  renderDrawers()
  renderIngestModePref()
  const cfg = state.draftConfig
  if (!cfg) return
  renderLiveRouteAlignBanner()
  const dirtyDot = $('#routing-dirty-dot')
  if (dirtyDot) dirtyDot.classList.toggle('hidden', !state.routingDirty)
  updateUnmatchedIndicators()

  const list = $('#routing-list')
  if (!list) return
  const focusSnap = captureRoutingFocus(list)

  if (!cfg.routingRules.length) {
    list.innerHTML = `<div class="empty-state">暂无路由规则，点击上方「新增路由」或「导入路由」添加</div>`
    return
  }

  for (const rule of cfg.routingRules) {
    if (rule.id) state.knownRouteIds.add(rule.id)
  }

  list.innerHTML = cfg.routingRules.map((rule, idx) => {
    const ruleKey = rule.id || String(idx)
    const expanded = state.expandedRouteIds.has(ruleKey)
    const ruleUnmatched = isRuleUnmatched(rule)
    const iconKey = legacyIconKey(rule.icon, rule.id, rule.taskName)
    const cleanName = stripEmojiText(rule.taskName)
    const primaryMeta = formatRouteTargetSummary(rule.primary)
    const fallbacks = rule.fallbacks || []
    const fallbacksHtml = fallbacks
      .map((fb, fIdx) => renderTargetRowHtml(fb, idx, 'fallback', fIdx))
      .join('')
    const enabled = rule.enabled !== false

    return `
      <div class="rule-card ${enabled ? '' : 'is-disabled disabled'} ${ruleUnmatched ? 'has-unmatched' : ''}" data-rule-idx="${idx}" data-rule-id="${esc(ruleKey)}">
        <div class="rule-summary" role="button" tabindex="0" data-toggle-rule="${esc(ruleKey)}" aria-expanded="${expanded ? 'true' : 'false'}" aria-controls="rule-body-${idx}">
          ${iconSvg(iconKey, 'rule-summary-icon')}
          <span class="rule-summary-name">${esc(cleanName || '未命名任务')}</span>
          <span class="rule-summary-tag mono ${primaryMeta.unmatched ? 'is-unmatched' : ''}">${primaryMeta.isFree && !primaryMeta.unmatched ? '<span class="status-dot ok"></span>' : ''}${esc(primaryMeta.summary)}</span>
          ${fallbacks.length > 0 ? `<span class="rule-fallback-badge mono">+${fallbacks.length}</span>` : ''}
          <label class="toggle sm" title="启用/停用该路由规则">
            <input type="checkbox" data-rule-field="enabled" ${enabled ? 'checked' : ''} aria-label="启用/停用该路由规则" />
            <span class="toggle-track"></span>
          </label>
          ${iconSvg('chevron-down', 'rule-chevron')}
        </div>
        <div class="rule-body" id="rule-body-${idx}" ${expanded ? '' : 'hidden'}>
          <div class="rule-top">
            <div class="rule-icon-picker" title="选择规则图标">
              <span class="rule-icon-preview" aria-hidden="true">${iconSvg(iconKey)}</span>
              ${iconSvg('chevron-down', 'rule-icon-caret')}
              <select class="select rule-icon-select" data-rule-field="icon" aria-label="图标" title="选择规则图标">${buildRuleIconOptionsHtml(iconKey)}</select>
            </div>
            <input type="text" class="input rule-name-input" data-rule-field="taskName" value="${esc(cleanName)}" maxlength="48" placeholder="任务名字" />
            <span class="pill pill-danger ${ruleUnmatched ? '' : 'hidden'}" data-rule-unmatched-pill title="该规则存在未匹配的客户端或模型，请手动选择">${iconSvg('alert-triangle')}<span>含未匹配模型</span></span>
            <button type="button" class="rule-del-btn" data-del-rule="${idx}" title="删除该规则" aria-label="删除该规则">${iconSvg('x')}</button>
          </div>

          <input type="text" class="input rule-desc-input" data-rule-field="taskDesc" value="${esc(rule.taskDesc)}" maxlength="120" placeholder="任务描述（适用场景说明）" />

          ${renderTargetRowHtml(rule.primary, idx, 'primary')}
          ${fallbacksHtml}
        </div>
      </div>
    `
  }).join('')

  restoreRoutingFocus(list, focusSnap)
}

const GUARD_AGENTS = ['antigravity', 'codex', 'claude']
const GUARD_LABELS = { antigravity: 'Antigravity', codex: 'Codex', claude: 'Claude' }
const GUARD_DEFAULTS = {
  antigravity: { enabled: true, idleGateEnabled: true, idleGateMinutes: 3, maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 35, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 },
  codex: { enabled: true, idleGateEnabled: true, idleGateMinutes: 5, maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 50, syncNativeConfig: true, cooldownMs: 180000, cooldownTurns: 8 },
  claude: { enabled: true, idleGateEnabled: true, idleGateMinutes: 3, maxContextTokens: 150000, hardCapEnabled: true, hardCapTokens: 240000, maxTurnsInterval: 50, action: 'auto', cooldownMs: 180000, cooldownTurns: 8 }
}
const GUARD_RANGES = { maxContextTokens: [20000, 1000000], hardCapTokens: [40000, 1000000], maxTurnsInterval: [5, 500], cooldownMs: [0, 3600000], cooldownTurns: [0, 500], idleGateMinutes: [1, 60] }
const guardSaveTimers = {}
let guardMutationSequence = 0
let guardTicker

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
function getSelectedGuardAgent() {
  if (GUARD_AGENTS.includes(state.guardSelectedAgent)) return state.guardSelectedAgent
  if (state.guardSelectedAgent === undefined && GUARD_AGENTS.includes(state.guardEditorAgent)) return state.guardEditorAgent
  return null
}

function ensureGuardTabBrandIcons() {
  for (const button of document.querySelectorAll('#guard-agent-tabs [data-guard-agent]')) {
    const key = normalizeBrandAgent(button.dataset?.guardAgent)
    if (!key) continue
    if (button.querySelector?.('[data-guard-brand]')) continue
    if (typeof document.createElement !== 'function') continue
    const brandWrap = document.createElement('span')
    brandWrap.className = 'guard-agent-brand'
    if (brandWrap.dataset) brandWrap.dataset.guardBrand = key
    brandWrap.innerHTML = renderAgentBrandBadge(key, 14)
    const strong = button.querySelector?.('strong')
    if (strong && typeof button.insertBefore === 'function' && strong.parentNode === button) {
      button.insertBefore(brandWrap, strong)
    } else if (typeof button.appendChild === 'function') {
      button.appendChild(brandWrap)
    }
  }
}

function ensureGuardCollapsedHint() {
  const existing = $('[data-guard-collapsed-hint="1"]') || $('[data-guard-collapsed-hint]')
  if (existing) return existing
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const tabs = $('#guard-agent-tabs')
  const editor = $('#guard-rule-editor')
  const parent = tabs?.parentNode || editor?.parentNode
  if (!parent || typeof parent.insertBefore !== 'function') return null
  const hint = document.createElement('div')
  hint.className = 'guard-collapsed-hint'
  if (hint.dataset) hint.dataset.guardCollapsedHint = '1'
  hint.textContent = '点击上方任意客户端展开压缩设置，并仅显示该端会话 · 当前显示全部会话'
  if (editor && editor.parentNode === parent) {
    parent.insertBefore(hint, editor)
  } else if (typeof parent.appendChild === 'function') {
    parent.appendChild(hint)
  }
  return hint
}

function ensureGuardCollapseButton() {
  const editor = $('#guard-rule-editor')
  if (!editor || typeof editor.querySelector !== 'function') return null
  const existing = editor.querySelector('[data-guard-collapse]')
  if (existing) return existing
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const head = editor.querySelector('.guard-editor-head')
  if (!head || typeof head.appendChild !== 'function') return null
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'btn btn-ghost btn-xs guard-collapse-btn'
  if (btn.dataset) btn.dataset.guardCollapse = '1'
  btn.setAttribute?.('aria-label', '收起设置')
  btn.innerHTML = `${iconSvg('chevron-up')}<span>收起设置</span>`
  const toggleLabel = head.querySelector?.('label.toggle')
  if (toggleLabel && typeof head.insertBefore === 'function' && toggleLabel.parentNode === head) {
    head.insertBefore(btn, toggleLabel)
  } else {
    head.appendChild(btn)
  }
  return btn
}

function selectGuardAgent(agent, options = {}) {
  const target = agent === null ? null : (GUARD_AGENTS.includes(agent) ? agent : null)
  if (agent !== null && !target) return
  const prev = getSelectedGuardAgent()
  if (prev) void flushGuardRule(prev)
  const shouldToggle = options.toggle !== false
  const next = shouldToggle && target !== null && target === prev ? null : target
  state.guardSelectedAgent = next
  const editor = $('#guard-rule-editor')
  if (editor && typeof editor.querySelectorAll === 'function') {
    for (const element of editor.querySelectorAll('[data-invalid]')) delete element.dataset.invalid
  }
  renderGuardTab()
  if (options.focus && next) {
    const tabs = $('#guard-agent-tabs')
    tabs?.querySelector?.(`[data-guard-agent="${next}"]`)?.focus?.()
  }
}

function renderGuardEditor() {
  mergeGuardRules(state.guard?.compactRulesByAgent, state.guard?.guardConfigRevision)
  ensureGuardTabBrandIcons()
  const collapsedHint = ensureGuardCollapsedHint()
  ensureGuardCollapseButton()
  const agent = getSelectedGuardAgent()
  const tabButtons = Array.from(document.querySelectorAll('#guard-agent-tabs [data-guard-agent]'))
  tabButtons.forEach((button, idx) => {
    const key = button.dataset.guardAgent, rule = state.guardDraftByAgent[key] || GUARD_DEFAULTS[key]
    const selected = agent !== null && key === agent
    button.setAttribute('aria-selected', String(selected))
    button.classList?.toggle?.('active', selected)
    button.tabIndex = selected || (agent === null && idx === 0) ? 0 : -1
    button.classList?.toggle?.('is-disabled', !rule.enabled)
    const small = button.querySelector?.('small')
    if (small) {
      small.textContent = rule.enabled
        ? `${rule.idleGateEnabled ? `静默 ${rule.idleGateMinutes}m` : '即时'} · ${rule.maxContextTokens / 1000}k / ${rule.maxTurnsInterval}轮`
        : '已关'
    }
  })

  const editor = $('#guard-rule-editor')
  if (!agent) {
    editor?.classList?.add?.('hidden')
    collapsedHint?.classList?.remove?.('hidden')
    return
  }
  editor?.classList?.remove?.('hidden')
  collapsedHint?.classList?.add?.('hidden')

  const draft = state.guardDraftByAgent[agent] || GUARD_DEFAULTS[agent]
  $('#guard-rule-title').textContent = GUARD_LABELS[agent]
  $('#guard-rule-location').textContent = !draft.enabled ? '已关闭' : agent === 'codex' && draft.syncNativeConfig && !draft.idleGateEnabled ? '原生阈值' : draft.action === 'remind' ? '仅提醒' : '自动压缩'
  $('#guard-balanced-summary').textContent = `${GUARD_DEFAULTS[agent].maxContextTokens / 1000}k / ${GUARD_DEFAULTS[agent].maxTurnsInterval}轮`
  $('#guard-rule-action-row').classList.toggle('hidden', agent === 'codex')
  $('#guard-codex-controls').classList.toggle('hidden', agent !== 'codex')
  $('#guard-idle-card').classList.toggle('is-off', !draft.idleGateEnabled)
  for (const button of document.querySelectorAll('#guard-idle-card button')) {
    button.disabled = !draft.idleGateEnabled
    if (button.dataset.idlePreset) button.setAttribute('aria-pressed', String(Number(button.dataset.idlePreset) === draft.idleGateMinutes))
  }
  ensureGuardHardCapField(agent, draft)
  for (const element of document.querySelectorAll('#guard-rule-editor [data-rule-field]')) {
    const field = element.dataset.ruleField
    if (field === 'idleGateMinutes') element.disabled = !draft.idleGateEnabled
    if (field === 'hardCapTokens') element.disabled = draft.hardCapEnabled === false
    if (!(field in draft) || document.activeElement === element || element.dataset.invalid === 'true') continue
    const value = draft[field]
    if (element.type === 'checkbox') element.checked = value
    else element.value = String(element.dataset.unit === 'k' ? value / 1000 : element.dataset.unit === 'seconds' ? value / 1000 : value)
  }
  const error = state.guardErrorsByAgent[agent]
  const dirty = Object.keys(state.guardDirtyFieldsByAgent[agent] || {}).length
  $('#guard-rule-save-status').textContent = error ? `保存失败：${error}` : state.guardSavingByAgent[agent] ? '正在保存…' : dirty ? '待保存…' : '已保存 · 即改即存'
  $('#guard-rule-retry').classList.toggle('hidden', !error)
}
function ensureGuardHardCapField(agent, draft) {
  const editor = $('#guard-rule-editor')
  if (!editor || typeof editor.querySelector !== 'function') return
  if (editor.querySelector('[data-guard-hardcap-field]')) return
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return
  const field = document.createElement('div')
  field.className = 'guard-field guard-hardcap-field'
  if (field.dataset) field.dataset.guardHardcapField = '1'
  field.innerHTML = `
    <label class="guard-waiting-toggle"><input type="checkbox" data-rule-field="hardCapEnabled" aria-label="硬顶强破门禁" /> 硬顶强破门禁（安全点越线即压）</label>
    <div class="guard-slider-group">
      <input aria-label="硬顶阈值滑杆 K" type="range" min="40" max="1000" step="1" data-rule-field="hardCapTokens" data-unit="k" />
      <div class="guard-stepper"><button type="button" data-rule-step="hardCapTokens" data-delta="-10000" aria-label="硬顶减少 10K">−</button><input aria-label="硬顶阈值 K" type="number" min="40" max="1000" step="1" data-rule-field="hardCapTokens" data-unit="k" /><span>K</span><button type="button" data-rule-step="hardCapTokens" data-delta="10000" aria-label="硬顶增加 10K">+</button></div>
    </div>
  `
  const anchor = editor.querySelector('#guard-idle-card') || editor.querySelector('.guard-field')
  if (anchor?.parentNode && typeof anchor.parentNode.insertBefore === 'function') anchor.parentNode.insertBefore(field, anchor.nextSibling)
  else if (typeof editor.appendChild === 'function') editor.appendChild(field)
}

function renderExternalConfigWarnings() {
  const host = $('#tab-guard')
  const existing = $('#external-config-warnings')
  const warnings = state.guard?.externalConfigWarnings || []
  if (!warnings.length) {
    existing?.classList?.add?.('hidden')
    return
  }
  if (!host || typeof document === 'undefined' || typeof document.createElement !== 'function') return
  const box = existing || document.createElement('details')
  box.id = 'external-config-warnings'
  box.className = 'external-config-warnings'
  box.innerHTML = `
    <summary>${iconSvg('alert-triangle')}<span>外部 1M 配置只读巡检：${warnings.length} 项（点击展开）</span></summary>
    <div class="external-config-warnings-note">OMTC 已按 150k 绝对阈值独立兜底，未修改外部配置。</div>
    <ul class="external-config-warnings-list">${warnings.map(item => `<li><span class="pill pill-compact pill-muted">${esc(item.scope === 'remote' ? '远端' : '本机')}</span><span class="mono">${esc(item.source)}</span> · ${esc(item.detail)}</li>`).join('')}</ul>
  `
  if (!existing) {
    const anchor = $('#guard-agent-tabs')
    if (anchor?.parentNode && typeof anchor.parentNode.insertBefore === 'function') anchor.parentNode.insertBefore(box, anchor)
    else if (typeof host.insertBefore === 'function') host.insertBefore(box, host.firstChild)
  }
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
  ensureGuardTabBrandIcons()
  ensureGuardCollapsedHint()
  ensureGuardCollapseButton()
  tabs.addEventListener('click', event => {
    const button = event.target?.closest?.('[data-guard-agent]')
    if (button) selectGuardAgent(button.dataset.guardAgent, { toggle: true })
  })
  tabs.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const current = getSelectedGuardAgent()
    if (!current) {
      selectGuardAgent(event.key === 'ArrowRight' ? GUARD_AGENTS[0] : GUARD_AGENTS[GUARD_AGENTS.length - 1], { toggle: false, focus: true })
      return
    }
    const at = GUARD_AGENTS.indexOf(current)
    selectGuardAgent(GUARD_AGENTS[(at + (event.key === 'ArrowRight' ? 1 : 2)) % 3], { toggle: false, focus: true })
  })
  function readInput(event, immediate = false) {
    const agent = getSelectedGuardAgent()
    if (!agent) return
    const element = event.target?.closest?.('[data-rule-field]')
    if (!element || element.disabled) return
    const field = element.dataset.ruleField
    let value = element.type === 'checkbox' ? element.checked : element.value
    if (field in GUARD_RANGES) {
      const scale = ['k', 'seconds'].includes(element.dataset.unit) ? 1000 : 1
      const numeric = Number(value) * scale
      const range = GUARD_RANGES[field]
      const valid = value !== '' && Number.isFinite(numeric) && Math.abs(numeric - Math.round(numeric)) < 0.00001 && numeric >= range[0] && numeric <= range[1]
      element.dataset.invalid = String(!valid)
      if (!valid) return
      value = Math.round(numeric)
    }
    if (field.startsWith('idleGate') && (state.guardDraftByAgent[agent] || GUARD_DEFAULTS[agent])[field] === value) {
      if (immediate) void flushGuardRule(agent)
      return
    }
    queueGuardPatch(agent, { [field]: value }, immediate || element.type === 'checkbox' || element.tagName === 'SELECT')
  }
  editor.addEventListener('input', event => { readInput(event) })
  editor.addEventListener('change', event => { readInput(event, true) })
  editor.addEventListener('focusout', event => { readInput(event, true) })
  editor.addEventListener('keydown', event => {
    const agent = getSelectedGuardAgent()
    if (!agent) return
    if (event.target.id !== 'guard-rule-context-range' || !event.shiftKey || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    const current = state.guardDraftByAgent[agent].maxContextTokens
    queueGuardPatch(agent, { maxContextTokens: Math.max(20000, Math.min(1000000, current + (event.key === 'ArrowRight' ? 10000 : -10000))) }, true)
  })
  editor.addEventListener('click', event => {
    if (event.target?.closest?.('[data-guard-collapse]')) {
      selectGuardAgent(null, { toggle: false })
      return
    }
    const agent = getSelectedGuardAgent()
    if (!agent) return
    const draft = state.guardDraftByAgent[agent] || GUARD_DEFAULTS[agent]
    const step = event.target?.closest?.('[data-rule-step]'), preset = event.target?.closest?.('[data-guard-preset]')
    const idlePreset = event.target?.closest?.('[data-idle-preset]')
    if (idlePreset && !idlePreset.disabled) {
      delete $('#guard-rule-idle-minutes').dataset.invalid
      queueGuardPatch(agent, { idleGateMinutes: Number(idlePreset.dataset.idlePreset) }, true)
    }
    if (step && !step.disabled) {
      const field = step.dataset.ruleStep, range = GUARD_RANGES[field]
      if (field === 'idleGateMinutes') delete $('#guard-rule-idle-minutes').dataset.invalid
      queueGuardPatch(agent, { [field]: Math.max(range[0], Math.min(range[1], draft[field] + Number(step.dataset.delta))) }, true)
    }
    if (preset) {
      const values = preset.dataset.guardPreset === 'aggressive' ? [120000, 25] : preset.dataset.guardPreset === 'relaxed' ? [320000, 70] : [GUARD_DEFAULTS[agent].maxContextTokens, GUARD_DEFAULTS[agent].maxTurnsInterval]
      queueGuardPatch(agent, { maxContextTokens: values[0], maxTurnsInterval: values[1] }, true)
    }
  })
  $('#guard-rule-retry').addEventListener('click', () => {
    const agent = getSelectedGuardAgent()
    if (agent) void flushGuardRule(agent)
  })
  $('#guard-rule-reset').addEventListener('click', async () => {
    const agent = getSelectedGuardAgent()
    if (!agent || state.guardSavingByAgent[agent]) return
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

function guardIdleElapsed(row) {
  const ticking = row.compactStatus === 'waiting_idle' && state.guardFetchedAt
  return Math.max(0, Number(row.idleMs || 0) + (ticking ? Math.max(0, Date.now() - state.guardFetchedAt) : 0))
}

function guardIdleTime(seconds) {
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

function guardIdleShortRemaining(row) {
  const remaining = Math.max(0, Number(row.idleRequiredMs || 0) - guardIdleElapsed(row))
  return guardIdleTime(Math.ceil(remaining / 1000))
}

function guardIdleCountdown(row) {
  return `超限 · 等静默 ${guardIdleShortRemaining(row)}`
}

function guardIdleMetric(row) {
  const requiredMin = row.idleRequiredMs ? row.idleRequiredMs / 60_000 : 0
  return `已静默 ${guardIdleTime(Math.floor(guardIdleElapsed(row) / 1000))} / ${requiredMin}m`
}

function clearGuardTicker() {
  if (guardTicker !== undefined) clearInterval(guardTicker)
  guardTicker = undefined
}

function syncGuardTicker(rows) {
  clearGuardTicker()
  if (state.settingsOpen || isPanelFrozen() || state.activeTab !== 'guard') return
  const waiting = new Map(rows.filter(row => row.compactStatus === 'waiting_idle').map(row => [row.key, row]))
  if (!waiting.size) return
  guardTicker = setInterval(() => {
    for (const label of document.querySelectorAll('[data-guard-idle-label]')) {
      const row = waiting.get(label.dataset.guardIdleLabel)
      if (row && label.parentElement) label.parentElement.title = label.textContent = guardIdleCountdown(row)
    }
    for (const metric of document.querySelectorAll('[data-guard-idle-elapsed]')) {
      const row = waiting.get(metric.dataset.guardIdleElapsed)
      if (row) metric.textContent = guardIdleMetric(row)
    }
    for (const shortNode of document.querySelectorAll('[data-guard-idle-short]')) {
      const row = waiting.get(shortNode.dataset.guardIdleShort)
      if (row) shortNode.textContent = guardIdleShortRemaining(row)
    }
  }, 1000)
  guardTicker?.unref?.()
}

function getGuardStatusMeta(row) {
  if (row?.effectiveGuardEnabled === false) return { status: 'waterline_ok', label: '已暂停 · 仅监测', dotClass: '', pillClass: 'pill-muted', detail: row.compactStatusDetail || '' }
  if (row?.compactStatus === 'suppressed_no_progress' || row?.compactStatus === 'suppressed_terminal' || row?.compactStatus === 'awaiting_progress') {
    const status = row.compactStatus
    const label = status === 'suppressed_no_progress' ? '水位未降，已熔断暂停重试'
      : status === 'suppressed_terminal' ? '会话已离线或结束，已暂停自动重试' : '已下发，等待压缩进展'
    return { status, label, dotClass: '', pillClass: 'pill-muted', detail: row.compactStatusDetail || '' }
  }
  if (row?.hardCapReached) {
    const hardCooling = /硬顶.*冷却中/.test(String(row.compactStatusDetail || ''))
    return {
      status: row.compactStatus === 'dispatched' ? 'dispatched' : row.compactStatus === 'manual_required' ? 'manual_required' : 'pending_turn_end',
      label: hardCooling ? '硬顶冷却中' : row.compactStatus === 'dispatched' ? '硬顶 · 已自动下发 /compact' : row.compactStatus === 'manual_required' ? '硬顶 · 需手动压缩' : '硬顶触发 · 安全点立即压缩',
      dotClass: !hardCooling && row.compactStatus === 'dispatched' ? 'ok' : 'warn',
      pillClass: !hardCooling && row.compactStatus === 'dispatched' ? 'pill-ok' : 'pill-warning',
      detail: row.compactStatusDetail || ''
    }
  }
  if (row?.highWatermarkReusePending) return { status: row.compactStatus === 'dispatched' ? 'dispatched' : 'pending_turn_end', label: row.compactStatus === 'dispatched' ? '高水位复用 · 已补压' : '高水位复用 · 待安全点补压', dotClass: row.compactStatus === 'dispatched' ? 'ok' : 'warn', pillClass: row.compactStatus === 'dispatched' ? 'pill-ok' : 'pill-warning', detail: row.compactStatusDetail || '' }
  if (row?.compactStatus === 'waiting_idle') return { status: 'waiting_idle', label: guardIdleCountdown(row), dotClass: 'warn', pillClass: 'pill-warning', detail: '' }
  if (row?.idleBlockedReason === 'pending_tool' || row?.idleBlockedReason === 'working') return { status: 'pending_turn_end', label: '超限 · 等待安全点', dotClass: 'warn', pillClass: 'pill-warning', detail: row.compactStatusDetail || '' }
  if (row?.effectiveRule?.action === 'remind') return { status: row.needsCompact ? 'manual_required' : 'waterline_ok', label: '仅提醒', dotClass: row.needsCompact ? 'warn' : '', pillClass: row.needsCompact ? 'pill-warning' : 'pill-muted', detail: '按该客户端规则监测，手动执行 /compact' }
  const status = row?.compactStatus || (row?.needsCompact ? 'pending_turn_end' : 'waterline_ok')
  if (status === 'dispatched') {
    return {
      status,
      label: '已自动下发 /compact',
      dotClass: 'ok',
      pillClass: 'pill-ok',
      detail: row?.compactStatusDetail || ''
    }
  }
  if (row?.compactCapability === 'engine_native_auto') {
    return {
      status: 'waterline_ok',
      label: 'Codex 引擎原生自动压缩已托管',
      dotClass: 'ok',
      pillClass: 'pill-ok',
      detail: row?.compactStatusDetail || 'config.toml 已同步阈值，超限由 Codex 引擎自动压缩'
    }
  }
  if (status === 'manual_required') {
    return {
      status,
      label: '超限需手动 · 复制 /compact 并跳转',
      dotClass: 'warn',
      pillClass: 'pill-warning',
      detail: row?.compactStatusDetail || '请在原生 Chat 输入框粘贴 /compact 并回车执行压缩'
    }
  }
  if (status === 'pending_turn_end') {
    return {
      status,
      label: '运行中超限 · 待本轮结束自动下发',
      dotClass: 'warn',
      pillClass: 'pill-warning',
      detail: row?.compactStatusDetail || '等待本轮结束后在安全点下发 /compact'
    }
  }
  return {
    status: 'waterline_ok',
    label: '水位正常',
    dotClass: 'ok',
    pillClass: 'pill-ok',
    detail: row?.compactStatusDetail || ''
  }
}

function renderCapabilityBadgeHtml(row) {
  const cap = row?.compactCapability
  if (cap === 'engine_native_auto') {
    return `<span class="pill pill-compact pill-cap-engine" title="Codex 引擎按 config.toml 原生自动压缩">${iconSvg('zap')}<span>引擎原生自动压缩</span></span>`
  }
  if (cap === 'manual_slash_only') {
    return `<span class="pill pill-compact pill-cap-manual" title="当前未启用自动压缩通道（Codex 可开启 config.toml 同步），需在原生 Chat 输入框粘贴 /compact">需原生框粘贴 /compact</span>`
  }
  if (cap === 'auto_supported' && row?.agent === 'antigravity') {
    return `<span class="pill pill-compact pill-cap-auto" title="Antigravity 原生 /compact 通道，实测直接触发系统 CHECKPOINT">${iconSvg('zap')}<span>原生 /compact 通道</span></span>`
  }
  return `<span class="pill pill-compact pill-cap-auto" title="omtc 在空闲安全点向 CLI 终端或 Claude Chat 直发 /compact">支持后台自动 /compact</span>`
}

function renderGuardTab() {
  if (state.activeTab === 'guard') clearTpsTicker()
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
  renderExternalConfigWarnings()
  const cs = g?.codexEngineSync
  const syncBadge = $('#codex-sync-badge')
  const syncLabel = $('#codex-sync-label')
  const syncMeta = $('#codex-sync-meta')
  if (cs && syncBadge && syncLabel && syncMeta) {
    if (cs.error) {
      syncBadge.className = 'pill pill-danger'
      syncBadge.textContent = '同步异常'
      syncLabel.textContent = 'Codex 原生配置未完成'
      syncMeta.textContent = `${cs.error} · ${cs.configPath || ''}`
    } else if (cs.yielded) {
      syncBadge.className = 'pill pill-warning'
      syncBadge.textContent = '智能让位（等静默）'
      syncLabel.textContent = '智能让位已开启：暂停低阈值写入 config.toml，防内核不等静默抢跑自压'
      syncMeta.textContent = cs.configPath || '~/.codex/config.toml'
    } else if (!cs.enabled) {
      syncBadge.className = 'pill pill-muted'
      syncBadge.textContent = '已关闭'
      syncLabel.textContent = '未启用 Codex config.toml 自动同步'
      syncMeta.textContent = cs.configPath || '~/.codex/config.toml'
    } else if (!enabled) {
      syncBadge.className = 'pill pill-muted'
      syncBadge.textContent = '自动压缩已关闭'
      syncLabel.textContent = '已撤销 omtc 阈值同步；Codex 自身上下文保护仍由引擎控制'
      syncMeta.textContent = cs.configPath || '~/.codex/config.toml'
    } else if (cs.synced) {
      const limit = Number(cs.configuredLimit ?? state.guardDraftByAgent.codex?.maxContextTokens ?? 200000)
      syncBadge.className = 'pill pill-ok'
      syncBadge.textContent = '已同步'
      syncLabel.innerHTML = `${iconSvg('zap')}<span>Codex config.toml 已同步 ${limit.toLocaleString()}</span>`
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
      : `展示运行中与等静默会话，已隐藏 ${hiddenIdleCount} 个闲置/历史会话`
  }

  const isHardCapCoolingRow = row => Boolean(
    row?.hardCapReached && row?.needsCompact && row?.compactStatus === 'pending_turn_end' &&
    /硬顶.*冷却中/.test(String(row?.compactStatusDetail || ''))
  )
  const allOnline = (g?.onlineSessions || []).filter(row =>
    row.isActivelyRunning || row.compactStatus === 'waiting_idle' || Boolean(row.idleBlockedReason) ||
    row.compactStatus === 'awaiting_progress' || row.compactStatus === 'suppressed_no_progress' || row.compactStatus === 'suppressed_terminal' ||
    isHardCapCoolingRow(row) ||
    (showWaiting && (row.liveState === 'waiting' || row.liveState === 'blocked'))
  )
  const selectedAgent = getSelectedGuardAgent()
  const online = selectedAgent
    ? allOnline.filter(row => normalizeBrandAgent(row.agent) === selectedAgent)
    : allOnline
  syncGuardTicker(online)
  const shownWaitingCount = showWaiting
    ? online.filter(row => !row.isActivelyRunning && (row.liveState === 'waiting' || row.liveState === 'blocked')).length
    : 0
  const activePendingLabel = `活跃待压缩 ${g?.activeNeedsCompactCount ?? state.ledger?.activeNeedsCompactCount ?? 0}`
  if (selectedAgent) {
    const selectedLabel = GUARD_LABELS[selectedAgent] || selectedAgent
    $('#online-count-badge').textContent = `仅显示 ${selectedLabel} · ${online.length} 条（全部活跃 ${allOnline.length} · 已隐藏 ${hiddenIdleCount} 个闲置/历史）· ${activePendingLabel}`
  } else {
    $('#online-count-badge').textContent = shownWaitingCount > 0
      ? `活跃 ${online.length}（含 ${shownWaitingCount} 等待）· ${activePendingLabel} · 已隐藏 ${hiddenIdleCount} 个闲置/历史会话`
      : `活跃 ${online.length} · ${activePendingLabel} · 已隐藏 ${hiddenIdleCount} 个闲置/历史会话`
  }

  const waterList = $('#online-waterline-list')
  if (!online.length) {
    if (selectedAgent) {
      const selectedLabel = GUARD_LABELS[selectedAgent] || selectedAgent
      waterList.innerHTML = `
        <div class="empty-state guard-empty-state" data-guard-filtered-empty="${esc(selectedAgent)}">
          <div class="guard-empty-title">当前无在线 ${esc(selectedLabel)} 会话</div>
          <div class="muted-text">全部活跃 ${allOnline.length} 条 · 再次点击「${esc(selectedLabel)}」或点击「收起设置」可恢复查看全部 3 端会话</div>
        </div>
      `
    } else {
      const waitingExtra = !showWaiting && waitingCount > 0
        ? `（另有 ${waitingCount} 个等待输入会话未展开）`
        : ''
      waterList.innerHTML = `
        <div class="empty-state guard-empty-state">
          <div class="guard-empty-title">当前无运行中会话</div>
          <div class="muted-text">已隐藏 ${hiddenIdleCount} 个闲置/历史会话${waitingExtra}；历史会话账单可在「总览」页签查看</div>
        </div>
      `
    }
  } else {
    patchCockpitList(waterList, online, 'guard')
  }

  const logs = g?.compactLogs || []
  if (state.activeTab === 'guard') syncTpsTicker()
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
    <div class="guard-kpi-strip" role="region" aria-label="自动压缩状态摘要">
      <span class="guard-kpi-pill ok" title="统计日期：${esc(dailyStat?.day || '今日')}（CLI 终端与 Antigravity / Claude Chat 渠道已接收的自动 /compact 下发次数；Codex 同步后由引擎原生处理）">${iconSvg('check')}<span>今日自动下发: <strong>${autoOk}</strong> 次（CLI / Antigravity / Claude 渠道）</span></span>
      <span class="guard-kpi-pill warn" title="今日累计去重提醒 ${dailyManualRemind} 次 · 当前列表去重 ${dedupManualLogCount} 个会话">${iconSvg('bell')}<span>待手动压缩提醒: <strong>${manualCount}</strong> 个会话（冷却去重，零刷屏）</span></span>
    </div>
  `

  const logList = $('#compact-log-list')
  if (!logs.length) {
    logList.innerHTML = `${kpiHtml}<div class="empty-state">暂无 /compact 触发记录（超限空闲安全点将自动记录）</div>`
  } else {
    const rowsHtml = logs.map(item => {
      const isRemind = !item.ok && item.action === 'copy_and_paste'
      const statusCls = item.ok ? 'pill-ok' : isRemind ? 'pill-remind' : 'pill-danger'
      const statusIcon = item.ok ? 'check' : isRemind ? 'bell' : 'x'
      const statusLabel = item.ok
        ? '已自动下发'
        : isRemind
          ? '待手动 /compact（已去重）'
          : '下发失败'
      const copyCmd = item.copyText || '/compact'
      const quickCopyHtml = isRemind
        ? `<div class="log-quick-actions"><button type="button" class="btn btn-warn-soft btn-xs" data-copy-compact="${esc(copyCmd)}" title="复制 ${esc(copyCmd)}，随后点击左侧会话跳转粘贴执行">${iconSvg('copy')}<span>复制 /compact</span></button></div>`
        : ''
      const channelHtml = item.channel === 'chat'
        ? `${iconSvg('message-square')}<span>Chat</span>`
        : `${iconSvg('terminal')}<span>CLI</span>`
      return `
        <div class="log-row ${isRemind ? 'is-remind' : ''}">
          <div class="log-head">
            <div class="log-badges">
              <span class="pill ${item.trigger === 'auto' ? 'pill-accent' : 'pill-info'}">${item.trigger === 'auto' ? '自动' : '手动'}</span>
              <span class="pill pill-muted">${channelHtml}</span>
              <span class="pill ${statusCls}">${iconSvg(statusIcon)}<span>${statusLabel}</span></span>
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

let ledgerFetchSequence = 0
async function fetchLedger() {
  const sequence = ++ledgerFetchSequence
  const query = { ...state.query }
  try {
    const ledger = await orca.plugin.request('dispatch.get', query)
    const defaultOverview = query.sortBy === 'recent' && !query.search && !query.depthTier &&
      !query.taskCategory && !query.dominantOccupancy && query.page === 0
    if (sequence !== ledgerFetchSequence) return
    if (!ledger?.summary && state.ledger?.summary) return
    state.ledger = ledger
    if (ledger?.globalSettings) {
      mergeGlobalSettings(ledger.globalSettings, ledger.globalSettingsRevision, { skipRefetch: true, skipRenderCockpit: true })
    }
    if (ledger?.memorySummary) {
      state.memorySummary = ledger.memorySummary
      if (state.memoryState) {
        state.memoryState = { ...state.memoryState, summary: ledger.memorySummary }
      }
    }
    if (ledger?.mcpHubSummary) {
      state.mcpHubSummary = ledger.mcpHubSummary
      if (state.mcpHubState) {
        state.mcpHubState = { ...state.mcpHubState, summary: ledger.mcpHubSummary }
      }
    }
    if (defaultOverview) state.overviewPool = ledger.sessions || []
    renderTabBadges()
    renderOverview()
    renderSessions()
    if (state.activeTab === 'guard') renderGuardTab()
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  } catch (err) {
    if (sequence === ledgerFetchSequence) showToast(`加载会话失败: ${err?.message || err}`, 'err')
  }
}

let guardFetchSequence = 0
async function fetchGuard() {
  try {
    const sequence = ++guardFetchSequence
    const snapshot = await orca.plugin.request('guard.getState')
    if (sequence !== guardFetchSequence || snapshot.guardConfigRevision < state.guardConfigRevision) return
    state.guard = snapshot
    state.guardFetchedAt = Date.now()
    if (snapshot?.globalSettings) {
      mergeGlobalSettings(snapshot.globalSettings, snapshot.globalSettingsRevision, { skipRefetch: true, skipRenderCockpit: true })
    }
    mergeGuardRules(snapshot.compactRulesByAgent, snapshot.guardConfigRevision)
    renderTabBadges()
    renderGuardTab()
  } catch (err) {
    showToast(`加载压缩状态失败: ${err?.message || err}`, 'err')
  }
}

async function fetchConfigAndModels() {
  try {
    const cfg = normalizeConfigForClient(await orca.plugin.request('dispatch.config.get'))
    mergeGuardRules(cfg.compactRulesByAgent, cfg.guardConfigRevision)
    state.config = cfg
    if (!state.routingDirty) state.draftConfig = structuredClone(cfg)
    state.configHydrated = true
    renderInjections()
    renderIngestModePref()
    renderRoutingTab()
    renderGuardTab()
    void orca.plugin.request('kernel.getModels').then(cat => {
      state.catalog = cat
      renderKernelStatus()
      refreshRoutingSelectsInPlace()
      renderRoutingTab()
    }).catch(err => {
      showToast(`璇诲彇妯″瀷鐩綍澶辫触: ${err?.message || err}`, 'warn')
    })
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
        copied.ok ? hint : `剪贴板复制失败，请在会话输入框手动输入 ${copyText} 并回车`,
        copied.ok ? 'info' : 'warn'
      )
    } else if (res?.ok) {
      const detail = res.hint || res.detail || res.entry?.detail || '已自动下发 /compact 指令（渠道已接收）'
      showToast(detail, 'ok')
    } else {
      const detail = res?.hint || res?.detail || res?.entry?.detail || '压缩提交失败'
      showToast(detail, 'err')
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
  const preserveRoutingDraft = Boolean(options.preserveRoutingDraft && state.routingDirty)
  const base = preserveRoutingDraft ? state.config : state.draftConfig
  if (!base) return null
  const next = { ...structuredClone(base), ...partial }
  delete next.botInjection
  delete next.harnessInjection
  try {
    const saved = await orca.plugin.request('dispatch.config.save', { config: next })
    state.config = saved
    if (preserveRoutingDraft && state.draftConfig) {
      for (const key of Object.keys(partial)) state.draftConfig[key] = structuredClone(saved[key])
    } else {
      state.draftConfig = structuredClone(saved)
      state.routingDirty = false
    }
    renderInjections()
    renderIngestModePref()
    renderRoutingTab()
    renderGuardTab()
    if (successMsg) showToast(successMsg, 'ok')
    return saved
  } catch (err) {
    showToast(`保存失败: ${err?.message || err}`, 'err')
    return null
  }
}

function applyRoutesImportResult(result, prefix = '已载入路由') {
  if (!result || !Array.isArray(result.rules)) return
  const base = state.config || state.draftConfig
  if (base) {
    const nextCfg = { ...structuredClone(base), routingRules: structuredClone(result.rules) }
    state.config = nextCfg
    state.draftConfig = structuredClone(nextCfg)
  }
  state.routingDirty = false
  state.pendingAgentRoutes = null
  renderAgentRoutesBanner()
  renderRoutingTab()

  const sig = `${result.rules.length}:${result.matchedTargets}:${result.unmatchedTargets}`
  const now = Date.now()
  if (sig === state.lastRoutesNoticeSig && now - state.lastRoutesNoticeAt < 800) return
  state.lastRoutesNoticeSig = sig
  state.lastRoutesNoticeAt = now

  if (result.unmatchedTargets > 0) {
    showToast(`${prefix}（${result.rules.length} 条）：匹配 ${result.matchedTargets} 项，${result.unmatchedTargets} 项未匹配已标红`, 'warn')
  } else {
    showToast(`${prefix}（${result.rules.length} 条，${result.matchedTargets} 项全部匹配）`, 'ok')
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
      if (res?.status === 'saved') showToast('已保存 omcz-routes.json', 'ok')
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
    showToast('已触发浏览器下载 omcz-routes.json', 'ok')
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
      showToast(`已生成并复制分析提示词（基于 ${res.sessionCount} 场会话）`, 'ok')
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

function applyLowPowerClass() {
  const lowPower = state.globalSettings?.lowPowerRender !== false
  if (typeof document !== 'undefined') {
    document.documentElement?.classList?.toggle?.('low-power-render', lowPower)
  }
  const app = $('#app')
  app?.classList?.toggle?.('low-power-render', lowPower)
}

let reloadFlight
function scheduleReload() {
  clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => {
    if (isPanelFrozen()) return
    if (reloadFlight) {
      void reloadFlight.then(scheduleReload)
      return
    }
    reloadFlight = Promise.all([fetchLedger(), state.activeTab === 'guard' && fetchGuard()])
      .finally(() => { reloadFlight = undefined })
  }, 100)
}

function setWindowVisible(visible) {
  const next = Boolean(visible)
  const prev = state.windowVisible
  state.windowVisible = next
  if (isPanelFrozen()) {
    clearTpsTicker()
    clearGuardTicker()
    return
  }
  if (next && !state.settingsOpen && typeof orca !== 'undefined' && orca?.plugin?.request) scheduleReload()
  if (!prev && next && !state.settingsOpen) {
    if (state.activeTab === 'guard') {
      if (state.guard) renderGuardTab()
    } else if (state.activeTab === 'memory') {
      renderMemoryTab()
      if (typeof orca !== 'undefined' && orca?.plugin?.request) void fetchMemoryState(false)
    } else if (state.activeTab === 'mcp') {
      renderMcpHubTab()
      if (typeof orca !== 'undefined' && orca?.plugin?.request) void fetchMcpHubState(false)
    } else {
      syncTpsTicker()
    }
  }
}

function getActiveTpsPresetKey(draft) {
  const cfg = normalizeGlobalSettings(draft)
  for (const [key, preset] of Object.entries(TPS_PRESETS)) {
    if (TPS_THRESHOLD_FIELDS.every(field => cfg[field] === preset.values[field])) return key
  }
  return ''
}

function renderSettingsBandBarHtml(draft) {
  const cfg = normalizeGlobalSettings(draft)
  const total = Math.max(1, cfg.tpsGaugeMax)
  const segs = [
    { cls: 'band-red', label: '低速', span: cfg.tpsYellowMin, range: `0-${cfg.tpsYellowMin}` },
    { cls: 'band-yellow', label: '标准', span: cfg.tpsGreenMin - cfg.tpsYellowMin, range: `${cfg.tpsYellowMin}-${cfg.tpsGreenMin}` },
    { cls: 'band-green', label: '流畅', span: cfg.tpsBlueMin - cfg.tpsGreenMin, range: `${cfg.tpsGreenMin}-${cfg.tpsBlueMin}` },
    { cls: 'band-blue', label: '极速', span: cfg.tpsRainbowMin - cfg.tpsBlueMin, range: `${cfg.tpsBlueMin}-${cfg.tpsRainbowMin}` },
    { cls: 'band-rainbow', label: '狂暴', span: cfg.tpsGaugeMax - cfg.tpsRainbowMin, range: `${cfg.tpsRainbowMin}-${cfg.tpsGaugeMax}` }
  ]
  const bars = segs.map(seg => {
    const pct = Math.max(8, Number(((seg.span / total) * 100).toFixed(1)))
    return `<span class="settings-band-seg ${seg.cls}" style="flex:${pct} 1 0%" title="${esc(seg.label)} ${esc(seg.range)} tok/s"></span>`
  }).join('')
  const ticks = [0, cfg.tpsYellowMin, cfg.tpsGreenMin, cfg.tpsBlueMin, cfg.tpsRainbowMin, cfg.tpsGaugeMax]
    .map(v => `<span>${v}</span>`).join('')
  return `
    <div class="settings-band-track">${bars}</div>
    <div class="settings-band-ticks mono">${ticks}</div>
  `
}

function renderSettingsPreviewGaugeHtml(draft, previewTps = state.settingsPreviewTps) {
  const cfg = normalizeGlobalSettings(draft)
  const tps = Number.isFinite(Number(previewTps)) ? Math.max(0, Number(previewTps)) : 0
  const previewRow = {
    liveState: tps > 0 ? 'working' : 'done',
    effectiveTps: tps > 0 ? Math.max(1, Math.round(tps * 0.85)) : null,
    lastHopTps: tps > 0 ? tps : null,
    tpsPrecision: 'measured'
  }
  return renderTpsGaugeSvg(previewRow, 'ck-settings-preview', cfg)
}

function renderSettingsViewHtml(draft = state.settingsDraft) {
  const cfg = normalizeGlobalSettings(draft)
  const activePreset = getActiveTpsPresetKey(cfg)
  const previewTps = Number.isFinite(Number(state.settingsPreviewTps)) ? Math.max(0, Math.min(600, Math.round(Number(state.settingsPreviewTps)))) : 185
  const previewZone = classifyTpsZone(previewTps, cfg)
  const dirtyCount = Object.keys(state.settingsDirtyFields || {}).length
  const statusText = state.settingsError
    ? `保存失败：${state.settingsError}`
    : state.settingsSaving
      ? '正在保存…'
      : dirtyCount > 0
        ? '待保存…'
        : '已保存 · 即改即存'

  const presetBtns = Object.entries(TPS_PRESETS).map(([key, item]) => `
    <button type="button" class="chip-btn settings-preset-btn" data-settings-preset="${key}" aria-pressed="${activePreset === key ? 'true' : 'false'}">${esc(item.label)}</button>
  `).join('')

  const segGroup = (field, options) => `
    <div class="settings-seg-group" role="group" data-settings-seg-group="${field}">
      ${options.map(([val, label]) => `
        <button type="button" class="chip-btn settings-seg-btn" data-settings-seg="${field}" data-value="${val}" aria-pressed="${cfg[field] === val ? 'true' : 'false'}">${esc(label)}</button>
      `).join('')}
    </div>
  `

  const toggle = (field, title, hint) => `
    <div class="switch-row settings-switch-row">
      <span class="settings-switch-text"><strong>${title}</strong><small class="muted-text">${hint}</small></span>
      <label class="toggle sm"><input type="checkbox" data-settings-field="${field}" ${cfg[field] ? 'checked' : ''} aria-label="${title}" /><span class="toggle-track"></span></label>
    </div>`
  const ocean = (field, label, choices) => `
    <label>${label}<select class="select" data-settings-field="${field}" ${cfg.boardOceanEnabled ? '' : 'disabled'}>
      ${Object.entries(choices).map(([v, name]) => `<option value="${v}" ${String(cfg[field]) === v ? 'selected' : ''}>${name}</option>`).join('')}
    </select></label>`

  const numField = (field, label, unit, min, max, extraCls = '') => `
    <label class="settings-num-field ${extraCls}">
      <span class="settings-num-label">${esc(label)}</span>
      <span class="settings-num-input-wrap">
        <input type="number" class="input mono settings-num-input" data-settings-field="${field}" min="${min}" max="${max}" step="1" value="${cfg[field]}" />
        <span class="settings-num-unit mono">${esc(unit)}</span>
      </span>
    </label>
  `

  return `
    <div class="settings-header-bar">
      <div class="settings-header-left">
        <button type="button" class="btn btn-secondary btn-xs settings-back-btn" data-settings-back="1" aria-label="返回原页签">${iconSvg('arrow-left')}<span>返回</span></button>
        <span class="settings-title">全局设置</span>
      </div>
      <div class="settings-header-right">
        <span class="muted-text settings-save-status" data-settings-save-status="1" role="status" aria-live="polite">${esc(statusText)}</span>
        <button type="button" class="btn btn-ghost btn-xs" data-settings-reset="1">${iconSvg('refresh')}<span>恢复默认</span></button>
      </div>
    </div>

    <div class="card settings-card" data-settings-card="cockpit">
      <div class="settings-card-head">
        <span class="card-title inline-icon-text">${iconSvg('gauge')}<span>座舱码表与 TPS 五色段分级</span></span>
      </div>
      <div class="settings-presets" role="group" aria-label="TPS 五色段快捷预设">${presetBtns}</div>
      <div class="settings-band-wrap" data-settings-band-bar="1">${renderSettingsBandBarHtml(cfg)}</div>
      <div class="settings-preview-box">
        <div class="settings-preview-gauge" data-settings-preview-gauge="1">${renderSettingsPreviewGaugeHtml(cfg, previewTps)}</div>
        <div class="settings-preview-ctrl">
          <div class="settings-preview-head">
            <span class="muted-text">试拨速度预览</span>
            <strong class="mono settings-preview-readout" data-settings-preview-readout="1">${previewTps} tok/s · ${esc(previewZone.label)}</strong>
          </div>
          <input type="range" class="settings-preview-slider" min="0" max="600" step="1" value="${previewTps}" data-settings-preview-slider="1" aria-label="试拨速度码表预览滑杆" />
          <div class="settings-preview-scale mono muted-text"><span>0</span><span>150</span><span>300</span><span>450</span><span>600 tok/s</span></div>
        </div>
      </div>
      <div class="settings-num-grid">
        ${numField('tpsYellowMin', '常规黄起点', 'tok/s', 5, 1500)}
        ${numField('tpsGreenMin', '流畅绿起点', 'tok/s', 10, 2980)}
        ${numField('tpsBlueMin', '高速蓝起点', 'tok/s', 15, 2985)}
        ${numField('tpsRainbowMin', '极速彩虹起点', 'tok/s', 20, 2990, 'is-rainbow-field')}
        ${numField('tpsGaugeMax', '满表刻度上限', 'tok/s', 30, 3000)}
        ${numField('contextRedlinePct', '上下文红线', '%', 50, 98)}
        ${numField('refetchHotMultiplier', '重刷倍率警戒', '×', 6, 500)}
      </div>
    </div>

    <div class="card settings-card" data-settings-card="perf">
      <div class="settings-card-head">
        <span class="card-title inline-icon-text">${iconSvg('cpu')}<span>性能采样与内存减负</span></span>
      </div>
      <div class="settings-seg-list">
        <div class="settings-row">
          <span class="settings-row-label">活跃轮询间隔</span>
          ${segGroup('activePollSec', [[2, '2s'], [5, '5s'], [10, '10s']])}
        </div>
        <div class="settings-row">
          <span class="settings-row-label">空闲轮询间隔</span>
          ${segGroup('idlePollSec', [[30, '30s'], [60, '60s']])}
        </div>
        <div class="settings-row">
          <span class="settings-row-label">历史日志时间窗</span>
          ${segGroup('historyWindowDays', [[7, '近 7 天'], [30, '近 30 天'], [0, '全部历史']])}
        </div>
        <div class="settings-row">
          <span class="settings-row-label">总览每页条数</span>
          ${segGroup('overviewPageSize', [[10, '10'], [20, '20'], [50, '50']])}
        </div>
      </div>
      <div class="settings-toggle-list">
        ${toggle('freezeWhenHidden', '隐藏态冻结推送与定时器', '悬浮窗隐藏后暂停 SSE 与前端高频刷新，唤起时立即补齐')}
        ${toggle('lowPowerRender', '低功耗渲染', '剥离高开销 SVG 高斯光晕合成，保留清晰 1px 描边与色段对比')}
        <div class="settings-row board-shortcut">
          <strong class="settings-row-label">全局看板快捷键</strong>
          <kbd data-board-shortcut-value>${esc(cfg.boardShortcut || '已禁用')}</kbd>
          <button type="button" class="chip-btn" data-board-shortcut="record" aria-pressed="false" title="Esc 取消录制">录制</button>
          <button type="button" class="chip-btn" data-board-shortcut="reset">重置</button>
          <button type="button" class="chip-btn" data-board-shortcut="clear">清空</button>
        </div>
      </div>
    </div>

    <div class="card settings-card" data-settings-card="ocean">
      ${toggle('boardOceanEnabled', '全局看板虎鲸海景', '低功耗上限 20 fps，联动空闲时 15 fps')}
      <div class="ocean-options">
        ${ocean('boardOceanLayout', '构图', { horizon: '双层海平线巡游', free: '全画布自由破水' })}
        ${ocean('boardOceanTempo', '节拍', { linked: '随负载联动', cruise: '固定巡演' })}
        ${ocean('boardOceanTone', '明度', { subtle: '克制银灰', crisp: '清晰版画高光', wireframe: '极简流线线稿' })}
        ${ocean('boardOceanFps', '帧率上限', { 24: '24 fps', 30: '30 fps', 60: '60 fps' })}
      </div>
    </div>

    <div class="card settings-card" data-settings-card="guard">
      <div class="settings-card-head">
        <span class="card-title inline-icon-text">${iconSvg('shield')}<span>压缩全局护栏、AGY 自愈与窗口重置</span></span>
      </div>
      <div class="settings-num-grid">
        ${numField('compactCooldownMinutes', '压缩冷却时长', '分钟', 1, 60)}
        ${numField('compactCooldownTurns', '压缩冷却轮数', '轮', 1, 100)}
        ${numField('minTurnsContextFloorK', '轮数触发下限', 'K', 10, 500)}
        ${numField('bootDormantSkipHours', '冷启闲置豁免', '小时', 1, 48)}
      </div>
      <div class="settings-toggle-list">
        ${toggle('agyAutoRetryOnZeroSecFail', 'Antigravity 0s 失败自愈', '压缩下发 10 秒后仍空闲且上下文未降时自动补发 1 次')}
        ${toggle('guardShowWaiting', '包含等待输入会话', '与压缩页「包含等待输入会话」开关双向实时同步')}
      </div>
      <div class="settings-layout-actions">
        <button type="button" class="btn btn-secondary btn-xs" data-settings-layout="size">${iconSvg('sliders')}<span>重置默认尺寸 480×820</span></button>
        <button type="button" class="btn btn-secondary btn-xs" data-settings-layout="position">${iconSvg('compass')}<span>重新贴齐右下角胶囊</span></button>
      </div>
    </div>

    <div class="card settings-card" data-settings-card="memory">
      <div class="settings-card-head">
        <span class="card-title inline-icon-text">${iconSvg('memory')}<span>内存管家与弹性休眠</span></span>
      </div>
      <div class="settings-toggle-list">
        ${toggle('memoryAutoT0Enabled', 'T0 自动无损清理', '定时回收已退出死终端、旧预览页、已结算 Worker 与已完结巡检残影')}
        ${toggle('memoryAutoT1Enabled', 'T1 高压自动弹性休眠', '内存达到阈值时，仅自动休眠已显式完结且静默 ≥5 分钟的支线会话，单轮最多 1 个。活跃、待响应、所属工作区有活跃 Worker 或状态未知的会话永不自动回收。')}
      </div>
      <div class="settings-range-list">
        <div class="settings-range-field">
          <div class="settings-range-head">
            <span class="settings-num-label">整机物理内存弹性阈值</span>
            <span class="muted-text mono">70–96%</span>
          </div>
          <div class="settings-range-ctrl">
            <input type="range" class="settings-range-slider" min="70" max="96" step="1" value="${cfg.memoryAutoT1ThresholdPct}" data-settings-field="memoryAutoT1ThresholdPct" aria-label="整机物理内存弹性阈值滑杆" />
            <span class="settings-num-input-wrap">
              <input type="number" class="input mono settings-num-input" data-settings-field="memoryAutoT1ThresholdPct" min="70" max="96" step="1" value="${cfg.memoryAutoT1ThresholdPct}" aria-label="整机物理内存弹性阈值" />
              <span class="settings-num-unit mono">%</span>
            </span>
          </div>
        </div>
        <div class="settings-range-field">
          <div class="settings-range-head">
            <span class="settings-num-label">后台定时扫描间隔</span>
            <span class="muted-text mono">45–300s</span>
          </div>
          <div class="settings-range-ctrl">
            <input type="range" class="settings-range-slider" min="45" max="300" step="5" value="${cfg.memoryScanIntervalSec}" data-settings-field="memoryScanIntervalSec" aria-label="后台定时扫描间隔滑杆" />
            <span class="settings-num-input-wrap">
              <input type="number" class="input mono settings-num-input" data-settings-field="memoryScanIntervalSec" min="45" max="300" step="1" value="${cfg.memoryScanIntervalSec}" aria-label="后台定时扫描间隔" />
              <span class="settings-num-unit mono">s</span>
            </span>
          </div>
        </div>
      </div>
    </div>

    <div class="card settings-card" data-settings-card="mcpHub">
      <div class="settings-card-head">
        <span class="card-title inline-icon-text">${iconSvg('plug')}<span>MCP 共享中枢与防死锁哨兵</span></span>
      </div>
      <div class="settings-toggle-list">
        ${toggle('mcpHubEnabled', '启用三端 MCP 共享中枢', '跨 Claude / Codex / AGY 复用本地 stdio MCP 子进程；关闭时立即按 WAL 账本还原原生配置')}
        ${toggle('mcpHubAutoTakeover', '新装全局 stdio 自动智能接管', '扫描到新增可复用全局 stdio MCP 时自动接管共享，自动跳过豁免隔离服务')}
      </div>
      <div class="settings-num-grid">
        ${numField('mcpHubPort', '回环监听端口', 'TCP', 10240, 65500)}
        ${numField('mcpHubIdleMinutes', '空闲自动休眠', '分钟', 1, 240)}
      </div>
    </div>

    <div class="card settings-card" data-settings-card="botShare">
      <div class="settings-card-head">
        <span class="card-title inline-icon-text">${iconSvg('shield')}<span>Bot 外部共享</span></span>
      </div>
      <div class="settings-toggle-list">
        ${toggle('botShareEnabled', '启用 Bot 外部共享', '默认关闭；默认仅监听 127.0.0.1，外部网页凭访客链接访问选定 Bot')}
        ${toggle('botShareLanEnabled', '允许局域网访问 (0.0.0.0)', '需固定非 0 端口，Origin 白名单可选，勿直接暴露公网')}
      </div>
      <div class="settings-num-grid">${numField('botSharePort', '回环监听端口', 'TCP', 0, 65535)}</div>
      <label class="bot-share-field">
        <strong>目标 Bot</strong>
        <select class="input" data-settings-field="botShareBotId">${renderBotShareOptions(cfg.botShareBotId)}</select>
        <small class="muted-text">共享任意现有 Bot 时访客消息将以本机 owner 权限执行，请谨慎选择并配合强 Token</small>
      </label>
      <label class="bot-share-field">
        <strong>Origin 白名单</strong>
        <input type="text" class="input" data-settings-field="botSharePublicOrigin" maxlength="500" placeholder="https://example.com,http://192.168.1.10:18972" value="${esc(cfg.botSharePublicOrigin)}" />
        <small class="muted-text">逗号分隔的规范 Origin，仅用于 Host/Origin 白名单</small>
      </label>
      <div class="bot-share-actions">
        ${botShareButton('refresh', 'refresh', '刷新')}
        ${botShareButton('pair', 'plug', '自动配对')}
        ${botShareButton('revoke', 'x', '撤销设备', { disabled: !state.botShare.status?.paired })}
      </div>
      <div class="bot-share-actions">
        <input type="text" class="input" data-bot-share-label="1" maxlength="128" aria-label="访客名称" placeholder="访客名称（可选）" value="${esc(state.botShare.label)}" />
        ${botShareButton('addVisitor', 'plus', '生成访客链接', { disabled: !state.botShare.status?.running })}
      </div>
      <div class="bot-share-status" data-bot-share-status="1">${renderBotShareStatusHtml()}</div>
    </div>
  `
}

function renderBotShareOptions(selected) {
  const bots = Array.isArray(state.botShare.status?.bots) ? state.botShare.status.bots : []
  const choices = new Map()
  for (const bot of bots) {
    if (typeof bot?.id !== 'string' || !bot.id) continue
    choices.set(bot.id, [bot.name || bot.id, bot.agent, bot.paused ? '已暂停' : ''].filter(Boolean).join(' · '))
  }
  if (selected && !choices.has(selected)) choices.set(selected, selected)
  return '<option value="">未选择 Bot</option>' + Array.from(choices, ([id, label]) =>
    `<option value="${esc(id)}" ${id === selected ? 'selected' : ''}>${esc(label)}</option>`).join('')
}

function botShareButton(action, icon, label, { disabled = false, id } = {}) {
  return `<button type="button" class="btn btn-secondary btn-xs inline-icon-text" data-bot-share-action="${esc(action)}" ${id ? `data-bot-share-id="${esc(id)}"` : ''} ${disabled || state.botShare.busy ? 'disabled' : ''}>
    ${iconSvg(icon)}<span>${esc(label)}</span></button>`
}

function renderBotShareStatusHtml() {
  const { status, link, busy } = state.botShare
  const visitors = Array.isArray(status?.visitors) ? status.visitors : []
  const binding = status?.bind && Number.isInteger(status.port) ? `${status.bind}:${status.port}` : '—'
  return `
    <p role="status">${busy === 'pair' ? '正在配对，可能需要几秒…' : status ? (status.running ? '运行中' : '已停止') : '尚未获取运行状态'}</p>
    ${status ? `<dl>
      <dt>访问地址</dt><dd>${esc(status.address || '—')}</dd>
      <dt>绑定地址</dt><dd>${esc(binding)}</dd>
      <dt>本机设备</dt><dd>${status.paired ? '已配对' : '未配对'}</dd>
      <dt>WS 连接</dt><dd>${status.connected ? '已连接' : '未连接'}</dd>
    </dl>` : ''}
    ${status?.error ? `<p class="bot-share-error" role="alert">${esc(status.error)}</p>` : ''}
    ${link ? `<div class="bot-share-link">
      <label class="bot-share-field"><strong>访客链接（仅本次显示）</strong><input type="text" class="input mono" readonly value="${esc(link.url)}" /></label>
      ${botShareButton('copy', 'copy', '复制链接')}
    </div>` : ''}
    ${status ? (visitors.length ? `
      <table class="bot-share-visitors">
        <thead><tr><th scope="col">访客</th><th scope="col">创建时间</th><th scope="col">会话数</th><th scope="col">操作</th></tr></thead>
        <tbody>${visitors.map(visitor => `<tr>
          <td>${esc(visitor.label)}</td>
          <td>${esc(Number.isFinite(visitor.createdAt) ? new Date(visitor.createdAt).toLocaleString('zh-CN') : '—')}</td>
          <td>${esc(visitor.sessionCount ?? 0)}</td>
          <td>${visitor.revokedAt != null ? '已撤销' : botShareButton('revokeVisitor', 'x', '撤销', { id: visitor.id })}</td>
        </tr>`).join('')}</tbody>
      </table>` : '<p class="muted-text">暂无访客</p>') : ''}`
}

function renderBotShareStatusInto(view = $('[data-settings-view]')) {
  const status = view?.querySelector('[data-bot-share-status]')
  if (!status) return
  status.innerHTML = renderBotShareStatusHtml()
  const selected = state.settingsDraft.botShareBotId
  const select = view.querySelector('[data-settings-field="botShareBotId"]')
  const options = renderBotShareOptions(selected)
  if (select && select.getAttribute('data-bot-share-options') !== options) {
    select.innerHTML = options
    select.value = selected
    select.setAttribute('data-bot-share-options', options)
  }
  for (const action of ['refresh', 'pair', 'revoke', 'addVisitor']) {
    const button = view.querySelector(`[data-bot-share-action="${action}"]`)
    if (button) button.disabled = Boolean(state.botShare.busy || (action === 'revoke' && !state.botShare.status?.paired) ||
      (action === 'addVisitor' && !state.botShare.status?.running))
  }
}

async function fetchBotShareStatus() {
  if (typeof orca === 'undefined' || !orca?.plugin?.request) return
  const seq = ++botShareStatusSeq
  try {
    const status = await orca.plugin.request('botShare.status')
    if (seq === botShareStatusSeq && status && typeof status === 'object') {
      state.botShare.status = status
      renderBotShareStatusInto()
    }
  } catch {
    if (seq === botShareStatusSeq && state.settingsOpen) showToast('无法读取 Bot 共享状态', 'err')
  }
}

async function runBotShareAction(view, action, id) {
  const share = state.botShare
  if (share.busy || typeof orca === 'undefined' || !orca?.plugin?.request) return
  const methods = { pair: 'botShare.pairStart', revoke: 'botShare.revokeDevice', addVisitor: 'botShare.visitor.create', revokeVisitor: 'botShare.visitor.revoke' }
  if (!Object.hasOwn(methods, action) && action !== 'copy' && action !== 'refresh') return
  const link = share.link
  share.busy = action
  if (['refresh', 'revoke', 'addVisitor'].includes(action) || (action === 'revokeVisitor' && link?.id === id)) share.link = null
  renderBotShareStatusInto(view)
  try {
    if (action === 'copy') {
      if (!link?.url) return
      const copied = await copyTextToClipboard(link.url)
      showToast(copied.ok ? '访客链接已复制' : '复制失败，可手动复制链接', copied.ok ? 'ok' : 'err')
      return
    }
    if (action === 'refresh') return await fetchBotShareStatus()
    const input = action === 'addVisitor' ? { label: share.label.trim() || '访客' } : action === 'revokeVisitor' ? { id } : undefined
    const result = await orca.plugin.request(methods[action], input)
    if (action === 'addVisitor') {
      if (typeof result?.url !== 'string' || !result.url) throw new Error('Missing visitor URL')
      if (state.settingsOpen) share.link = { url: result.url, id: result.visitor?.id }
    } else if (action === 'revokeVisitor' && result !== true) throw new Error('Visitor was not revoked')
    if (action === 'pair' && result?.error) showToast(`已配对，但服务未启动：${result.error}`, 'err')
    else showToast({ pair: '本机设备已配对', revoke: '共享设备已撤销', addVisitor: '访客链接已生成', revokeVisitor: '访客链接已撤销' }[action])
    await fetchBotShareStatus()
  } catch (cause) {
    const msg = cause?.message || String(cause)
    const label = { pair: '自动配对失败', revoke: '设备撤销失败', addVisitor: '访客链接生成失败', revokeVisitor: '访客撤销失败', copy: '复制访客链接失败' }[action] || '共享操作失败'
    showToast(`${label}：${msg}`, 'err')
    await fetchBotShareStatus()
  } finally {
    share.busy = ''
    renderBotShareStatusInto(view)
  }
}

const MEMORY_KIND_META = {
  chat: { label: '对话会话', icon: 'message-square' },
  terminal: { label: '终端进程', icon: 'terminal' },
  browser_tab: { label: '网页页签', icon: 'globe' },
  worker: { label: '后台 Worker', icon: 'bot' },
  look_around: { label: '巡检会话', icon: 'eye' },
  worktree_holdout: { label: '改码工作树', icon: 'folder' }
}

const MEMORY_CATEGORY_DEFS = [
  { key: 'all', label: '全部' },
  { key: 'chat', label: '对话会话' },
  { key: 'worker', label: '后台 Worker' },
  { key: 'terminal', label: '终端进程' },
  { key: 'browser_tab', label: '网页页签' },
  { key: 'worktree_holdout', label: '改码工作树' }
]

const MEMORY_SORT_DEFS = [
  { key: 'memory_desc', label: '按占用度' },
  { key: 'cpu_desc', label: 'CPU 活跃' },
  { key: 'reclaim_first', label: '可清理优先' }
]

const MEMORY_TIER_META = {
  T0: { label: 'T0 即焚', cls: 'pill-ok' },
  T1: { label: 'T1 完结支线', cls: 'pill-accent' },
  T2: { label: 'T2 改码钉子户', cls: 'pill-warning' },
  PROTECTED: { label: '免死保护', cls: 'pill-purple' }
}

const MEMORY_TRIGGER_LABELS = {
  manual_one: '手动单项',
  manual_smart: '一键减负',
  auto_t0: '自动 T0',
  auto_t1_pressure: '高压 T1'
}

function getBtnTabKey(btn) {
  return btn?.dataset?.tab || btn?.dataset?.navTab || ''
}

function ensureMemoryNavButton() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const tabbar = $('.tabbar')
  if (!tabbar) return null
  const existing = tabbar.querySelector?.('[data-nav-tab="memory"]') || $('[data-nav-tab="memory"]')
  if (existing) return existing
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'tab-btn'
  if (btn.dataset) btn.dataset.navTab = 'memory'
  btn.setAttribute?.('role', 'tab')
  btn.setAttribute?.('aria-selected', String(state.activeTab === 'memory' && !state.settingsOpen))
  btn.innerHTML = `${iconSvg('memory', 'tab-btn-icon')}<span class="tab-btn-label">内存</span><span class="tab-badge hidden" data-memory-tab-badge="1">0</span>`
  const routingBtn = $('#nav-routing')
  if (routingBtn && typeof tabbar.insertBefore === 'function' && routingBtn.parentNode === tabbar) {
    tabbar.insertBefore(btn, routingBtn)
  } else if (routingBtn && typeof tabbar.insertBefore === 'function') {
    try {
      tabbar.insertBefore(btn, routingBtn)
    } catch {
      tabbar.appendChild?.(btn)
    }
  } else {
    tabbar.appendChild?.(btn)
  }
  return btn
}

function ensureMemoryViewContainer() {
  const existing = $('[data-memory-view="1"]') || $('[data-memory-view]')
  if (existing) return existing
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const mainScroll = $('.main-scroll')
  if (!mainScroll || typeof mainScroll.appendChild !== 'function') return null
  const section = document.createElement('section')
  section.className = state.activeTab === 'memory' && !state.settingsOpen ? 'tab-panel memory-view active' : 'tab-panel memory-view hidden'
  if (section.dataset) section.dataset.memoryView = '1'
  section.setAttribute?.('role', 'tabpanel')
  section.setAttribute?.('aria-label', '内存管家')
  const settingsView = $('[data-settings-view]')
  if (settingsView && typeof mainScroll.insertBefore === 'function' && settingsView.parentNode === mainScroll) {
    mainScroll.insertBefore(section, settingsView)
  } else {
    mainScroll.appendChild(section)
  }
  bindMemoryView(section)
  return section
}

function matchesMemoryCategory(item, category) {
  if (!category || category === 'all') return true
  if (category === 'chat') return item?.kind === 'chat' || item?.kind === 'look_around'
  return item?.kind === category
}

function filterMemoryItems(items, filter) {
  const list = Array.isArray(items) ? items : []
  if (filter === 'reclaimable') return list.filter(item => item?.canReclaim === true)
  if (filter === 'shielded') return list.filter(item => item?.tier === 'PROTECTED' || (Array.isArray(item?.shields) && item.shields.length > 0))
  if (filter === 'holdout') return list.filter(item => item?.tier === 'T2' || item?.kind === 'worktree_holdout')
  return list
}

function sortMemoryItems(items, sortBy = 'memory_desc') {
  const list = [...(Array.isArray(items) ? items : [])]
  const reclaimRank = (item) => {
    if (item?.canReclaim) return item.tier === 'T0' ? 3 : 2
    return item?.tier === 'T2' ? 1 : 0
  }
  list.sort((a, b) => {
    const aMem = Number(a?.memoryBytes) || 0
    const bMem = Number(b?.memoryBytes) || 0
    const aCpu = Number(a?.cpuPct) || 0
    const bCpu = Number(b?.cpuPct) || 0
    const aRec = a?.canReclaim ? 1 : 0
    const bRec = b?.canReclaim ? 1 : 0
    if (sortBy === 'cpu_desc') {
      return (bCpu - aCpu) || (bMem - aMem) || (bRec - aRec)
    }
    if (sortBy === 'reclaim_first') {
      return (reclaimRank(b) - reclaimRank(a)) || (bMem - aMem) || (bCpu - aCpu)
    }
    return (bMem - aMem) || (bCpu - aCpu) || (bRec - aRec)
  })
  return list
}

function renderOrcaMemorySplitHtml(summary) {
  const agentBytes = Math.max(0, Number(summary?.orcaAgentBytes) || 0)
  const rawMain = Math.max(0, Number(summary?.orcaAppMainBytes) || 0)
  const rawRenderer = Math.max(0, Number(summary?.orcaAppRendererBytes) || 0)
  const rawOther = Math.max(0, Number(summary?.orcaAppOtherBytes) || 0)
  const rawTerminal = Math.max(0, Number(summary?.orcaTerminalBytes) || 0)
  const hasAppSplit = (rawMain + rawRenderer + rawOther) > 0
  const rendererBytes = hasAppSplit ? rawRenderer : Math.max(0, Number(summary?.orcaAppBytes) || 0)
  const mainBytes = hasAppSplit ? rawMain : 0
  const otherTermBytes = rawOther + rawTerminal
  const segments = [
    { key: 'agent', label: 'Agent 会话', bytes: agentBytes, color: '#d9bd8c', tip: `Agent 进程树实占 ${fmtBytes(agentBytes)}` },
    { key: 'renderer', label: '界面与网页渲染', bytes: rendererBytes, color: '#9e9589', tip: `Orca UI 与浏览器渲染进程 ${fmtBytes(rendererBytes)}` },
    { key: 'main', label: '主进程', bytes: mainBytes, color: '#6e6a64', tip: `Orca 主进程 ${fmtBytes(mainBytes)}` },
    {
      key: 'other_terminal',
      label: '终端与辅助服务',
      bytes: otherTermBytes,
      color: '#78c2b4',
      tip: `GPU/网络/辅助 ${fmtBytes(rawOther)} · 托管终端 ${fmtBytes(rawTerminal)}`
    }
  ]
  const segTotal = segments.reduce((sum, seg) => sum + seg.bytes, 0)
  const pctDenom = Math.max(Number(summary?.orcaTotalBytes) || 0, segTotal, 1)
  const barHtml = segTotal > 0
    ? segments.filter(seg => seg.bytes > 0).map(seg => {
        const widthPct = (seg.bytes / segTotal) * 100
        return `<span class="memory-split-seg" data-memory-seg="${seg.key}" style="width:${widthPct.toFixed(2)}%;background:${seg.color}" title="${esc(seg.tip)}"></span>`
      }).join('')
    : `<span class="memory-split-seg" style="width:100%;background:var(--border)"></span>`

  const legendHtml = segments.map(seg => {
    const sharePct = segTotal > 0 ? Math.round((seg.bytes / pctDenom) * 100) : 0
    return `
      <div class="memory-split-cell" data-memory-legend="${seg.key}" title="${esc(seg.tip)}">
        <div class="memory-split-cell-top">
          <span class="memory-split-dot" style="background:${seg.color}"></span>
          <span class="memory-split-name">${esc(seg.label)}</span>
        </div>
        <div class="memory-split-cell-val mono">
          <strong>${esc(fmtBytes(seg.bytes))}</strong>
          <span>${sharePct}%</span>
        </div>
      </div>
    `
  }).join('')

  return `
    <div class="memory-orca-split" data-memory-breakdown="1">
      <div class="memory-split-head">
        <span>Orca 总占用四段构成</span>
        <strong class="mono">${esc(fmtBytes(summary?.orcaTotalBytes || segTotal))}</strong>
      </div>
      <div class="memory-split-bar" aria-label="Orca 总占用四段比例条">${barHtml}</div>
      <div class="memory-split-legend">${legendHtml}</div>
    </div>
  `
}

function renderMemoryItemCardHtml(item) {
  const tierMeta = MEMORY_TIER_META[item.tier] || MEMORY_TIER_META.PROTECTED
  const kindMeta = MEMORY_KIND_META[item.kind] || { label: String(item.kind || '资源'), icon: 'memory' }
  const shields = Array.isArray(item.shields) ? item.shields : []
  const isHoldout = item.kind === 'worktree_holdout' || item.tier === 'T2'
  const isBusy = Boolean(state.memoryBusyAction)
  const isSharedBrowser = item.kind === 'browser_tab' && !(Number(item.memoryBytes) > 0)
  const memText = Number(item.memoryBytes) > 0 ? fmtBytes(item.memoryBytes) : (isSharedBrowser ? '共享渲染进程' : '—')
  const cpuText = `${Number(item.cpuPct || 0).toFixed(1)}%`
  const canOpen = item.canOpenWindow === true || isHoldout
  const openLabel = item.openLabel || (isHoldout ? '跳转工作区' : '跳转窗口')

  const shieldsHtml = shields.length
    ? `<div class="memory-shield-list">${shields.map(badge => `
        <span class="pill pill-compact pill-purple memory-shield-badge" data-shield-kind="${esc(badge.kind)}" title="${esc(badge.detail || badge.label)}">
          ${iconSvg('shield')}<span>${esc(badge.label)}${badge.detail ? ` · ${esc(badge.detail)}` : ''}</span>
        </span>
      `).join('')}</div>`
    : ''

  const ambiguousHtml = item.attributionAmbiguous
    ? `<div class="memory-ambiguous-row"><span class="pill pill-compact pill-danger memory-ambiguous-lock" title="进程归因未通过安全门禁，禁止终止进程">${iconSvg('lock')}<span>进程归因模糊·安全锁定</span></span></div>`
    : ''

  const t1NoteHtml = item.tier === 'T1'
    ? `<div class="memory-t1-note">保留 100% 聊天记录，发消息自动唤醒</div>`
    : ''

  const titleHtml = canOpen
    ? `<button type="button" class="memory-item-title-btn" data-memory-open="${esc(item.id)}" data-open-mode="default" title="${esc(openLabel)}: ${esc(item.title)}"><span class="memory-item-title-text">${esc(item.title)}</span><span class="memory-item-open-icon" aria-hidden="true">${iconSvg('arrow-up-right')}</span></button>`
    : `<div class="memory-item-title" title="${esc(item.title)}">${esc(item.title)}</div>`

  let actionsHtml = ''
  if (isHoldout) {
    actionsHtml = `
      <div class="memory-item-actions">
        <button type="button" class="btn btn-secondary btn-xs" data-memory-open="${esc(item.id)}" data-open-mode="default" ${isBusy ? 'disabled' : ''}>${iconSvg('folder')}<span>${esc(openLabel)}</span></button>
        <button type="button" class="btn btn-accent-soft btn-xs" data-memory-open="${esc(item.id)}" data-open-mode="diff" ${isBusy ? 'disabled' : ''}>${iconSvg('diff')}<span>查看未提交 Diff</span></button>
      </div>
    `
  } else {
    const disabledReason = item.attributionAmbiguous
      ? '进程归因模糊，安全锁定不可回收'
      : (shields.length ? shields.map(s => s.detail || s.label).join('；') : '当前受保护，不可回收')
    const reclaimTitle = item.canReclaim
      ? (item.tier === 'T1' ? '保留 100% 聊天记录，发消息自动唤醒' : (item.reason || item.actionLabel || '执行回收'))
      : disabledReason
    const reclaimCls = !item.canReclaim
      ? 'btn-secondary'
      : item.tier === 'T1'
        ? 'btn-warn-soft'
        : 'btn-primary'
    const reclaimBusy = state.memoryBusyAction === item.id
    const pinLabel = item.pinned ? '解锁' : '锁定'
    const actionLabel = reclaimBusy ? '处理中…' : (item.actionLabel || (item.tier === 'T1' ? '安全休眠' : '释放'))
    const openBtnHtml = canOpen
      ? `<button type="button" class="btn btn-secondary btn-xs memory-open-btn" data-memory-open="${esc(item.id)}" data-open-mode="default" ${isBusy ? 'disabled' : ''}>${iconSvg('arrow-up-right')}<span>${esc(openLabel)}</span></button>`
      : ''
    actionsHtml = `
      <div class="memory-item-actions">
        ${openBtnHtml}
        <button type="button" class="btn btn-ghost btn-xs memory-pin-btn ${item.pinned ? 'is-pinned' : ''}" data-memory-pin="${esc(item.id)}" aria-pressed="${item.pinned ? 'true' : 'false'}" title="${item.pinned ? '解除锁定，允许参与回收' : '锁定对象，挂入免死金牌'}" ${isBusy ? 'disabled' : ''}>${iconSvg(item.pinned ? 'unlock' : 'lock')}<span>${pinLabel}</span></button>
        <button type="button" class="btn ${reclaimCls} btn-xs" data-memory-reclaim="${esc(item.id)}" title="${esc(reclaimTitle)}" ${(!item.canReclaim || isBusy) ? 'disabled' : ''}>${item.tier === 'T1' && item.canReclaim ? iconSvg('moon') : ''}<span>${esc(actionLabel)}</span></button>
      </div>
    `
  }

  return `
    <article class="card memory-item-card tier-${esc(String(item.tier || 'PROTECTED').toLowerCase())}" data-memory-item-id="${esc(item.id)}" data-memory-tier="${esc(item.tier)}" data-memory-kind="${esc(item.kind)}">
      <div class="memory-item-head">
        <div class="memory-item-badges">
          <span class="pill pill-compact ${tierMeta.cls}">${esc(tierMeta.label)}</span>
          <span class="pill pill-compact pill-muted">${iconSvg(kindMeta.icon)}<span>${esc(kindMeta.label)}</span></span>
          ${item.agent ? `<span class="pill pill-compact pill-info mono memory-agent-pill">${renderAgentBrandBadge(item.agent, 12)}<span>${esc(item.agent)}</span></span>` : ''}
        </div>
        <div class="memory-item-stats mono">
          <span class="memory-stat-mem ${isSharedBrowser ? 'is-shared' : ''}">${esc(memText)}</span>
          <span class="memory-stat-cpu">CPU ${esc(cpuText)}</span>
        </div>
      </div>
      ${titleHtml}
      ${item.subtitle ? `<div class="memory-item-subtitle mono" title="${esc(item.subtitle)}">${esc(item.subtitle)}</div>` : ''}
      ${item.reason ? `<div class="memory-item-reason">${esc(item.reason)}</div>` : ''}
      ${t1NoteHtml}
      ${shieldsHtml}
      ${ambiguousHtml}
      ${actionsHtml}
    </article>
  `
}

function renderMemoryViewHtml() {
  const memState = state.memoryState
  const summary = getEffectiveMemorySummary() || {
    hostTotalBytes: 0,
    hostUsedBytes: 0,
    hostUsagePct: 0,
    orcaTotalBytes: 0,
    orcaAppBytes: 0,
    orcaAppMainBytes: 0,
    orcaAppRendererBytes: 0,
    orcaAppOtherBytes: 0,
    orcaTerminalBytes: 0,
    orcaAgentBytes: 0,
    reclaimableBytes: 0,
    t0Count: 0,
    t0Bytes: 0,
    t1Count: 0,
    t1Bytes: 0,
    t2Count: 0,
    shieldedCount: 0,
    totalFreedBytes: 0,
    lastScanAt: null,
    scanning: false,
    autoT1ThresholdPct: state.globalSettings?.memoryAutoT1ThresholdPct ?? 85,
    pressureActive: false
  }
  const items = Array.isArray(memState?.items) ? memState.items : []
  const history = Array.isArray(memState?.history) ? memState.history : []
  const hostPctRaw = Number.isFinite(Number(summary.hostUsagePct)) ? Math.max(0, Math.min(100, Number(summary.hostUsagePct))) : 0
  const hostPctText = hostPctRaw.toFixed(0)
  const thresholdPct = Number.isFinite(Number(summary.autoT1ThresholdPct))
    ? Math.max(70, Math.min(96, Math.round(Number(summary.autoT1ThresholdPct))))
    : (state.globalSettings?.memoryAutoT1ThresholdPct ?? 85)
  const isDanger = hostPctRaw >= thresholdPct
  const isWarn = !isDanger && hostPctRaw >= 78
  const meterTone = isDanger ? 'is-danger' : isWarn ? 'is-warn' : 'is-normal'
  const statusPill = summary.scanning
    ? `<span class="pill pill-info">${iconSvg('refresh')}<span>扫描中…</span></span>`
    : isDanger
      ? `<span class="pill pill-danger">${iconSvg('alert-triangle')}<span>高压弹性回收中</span></span>`
      : `<span class="pill pill-ok">${iconSvg('check')}<span>正常巡航</span></span>`

  const activeCategory = state.memoryCategory || 'all'
  const activeFilter = state.memoryFilter || 'all'
  const activeSort = state.memorySort || 'memory_desc'

  const categoryItems = items.filter(item => matchesMemoryCategory(item, activeCategory))
  const reclaimableAll = filterMemoryItems(items, 'reclaimable')
  const reclaimableInCat = filterMemoryItems(categoryItems, 'reclaimable')
  const shieldedInCat = filterMemoryItems(categoryItems, 'shielded')
  const filteredItems = sortMemoryItems(filterMemoryItems(categoryItems, activeFilter), activeSort)
  const smartCount = Array.isArray(memState?.items)
    ? reclaimableAll.length
    : ((Number(summary.t0Count) || 0) + (Number(summary.t1Count) || 0))
  const isBusy = Boolean(state.memoryBusyAction) || Boolean(summary.scanning)

  const categoryPillsHtml = MEMORY_CATEGORY_DEFS.map(cat => {
    const matched = items.filter(item => matchesMemoryCategory(item, cat.key))
    const sumBytes = matched.reduce((sum, item) => sum + (Number(item?.memoryBytes) || 0), 0)
    const active = activeCategory === cat.key
    return `
      <button type="button" class="memory-cat-pill ${active ? 'active' : ''}" data-memory-category="${cat.key}" aria-pressed="${active ? 'true' : 'false'}">
        <span>${esc(cat.label)}</span>
        <span class="memory-cat-count mono">${matched.length}</span>
        ${sumBytes > 0 ? `<span class="memory-cat-mem mono">${esc(fmtBytes(sumBytes))}</span>` : ''}
      </button>
    `
  }).join('')

  const statusDefs = [
    ['all', '全部', categoryItems.length],
    ['reclaimable', '可清理', reclaimableInCat.length],
    ['shielded', '免死保护', shieldedInCat.length]
  ]
  const statusFiltersHtml = statusDefs.map(([key, label, count]) => {
    const active = activeFilter === key
    return `
      <button type="button" class="chip-btn memory-filter-btn ${active ? 'active' : ''}" data-memory-status="${key}" data-memory-filter="${key}" aria-pressed="${active ? 'true' : 'false'}">
        <span class="memory-filter-label">${esc(label)}</span>
        <span class="memory-filter-count mono">${count}</span>
      </button>
    `
  }).join('')

  const sortButtonsHtml = MEMORY_SORT_DEFS.map(opt => {
    const active = activeSort === opt.key
    return `
      <button type="button" class="chip-btn memory-sort-btn ${active ? 'active' : ''}" data-memory-sort="${opt.key}" aria-pressed="${active ? 'true' : 'false'}">
        <span>${esc(opt.label)}</span>
      </button>
    `
  }).join('')

  const itemsHtml = filteredItems.length
    ? filteredItems.map(renderMemoryItemCardHtml).join('')
    : `<div class="empty-state memory-empty-state">${summary.lastScanAt === null && !items.length ? '正在扫描 Orca 窗口与驻留进程…' : '当前分类下暂无条目'}</div>`

  const recentHistory = [...history].reverse().slice(0, 12)
  const historyHtml = recentHistory.length
    ? recentHistory.map(entry => {
        const triggerLabel = MEMORY_TRIGGER_LABELS[entry.trigger] || entry.trigger || '回收'
        return `
          <div class="memory-history-row ${entry.ok ? '' : 'is-failed'}">
            <div class="memory-history-top">
              <div class="memory-history-badges">
                <span class="pill pill-compact ${entry.tier === 'T0' ? 'pill-ok' : 'pill-accent'}">${esc(entry.tier)}</span>
                <span class="pill pill-compact pill-muted">${esc(triggerLabel)}</span>
                <span class="pill pill-compact ${entry.ok ? 'pill-ok' : 'pill-danger'}">${entry.ok ? '成功' : '跳过'}</span>
              </div>
              <span class="muted-text mono">${esc(fmtClock(entry.at))}</span>
            </div>
            <div class="memory-history-title">${esc(entry.title)}</div>
            <div class="memory-history-detail mono">${entry.freedBytes > 0 ? `释放 ${esc(fmtBytes(entry.freedBytes))} · ` : ''}${esc(entry.detail)}</div>
          </div>
        `
      }).join('')
    : `<div class="empty-state memory-history-empty">暂无内存回收流水记录</div>`

  return `
    <div class="card memory-cockpit-card" data-memory-cockpit="1">
      <div class="memory-cockpit-head">
        <span class="card-title inline-icon-text">${iconSvg('memory')}<span>Orca 内存驾驶舱</span></span>
        ${statusPill}
      </div>
      <div class="memory-cockpit-grid">
        <div class="memory-metric-panel">
          <div class="memory-panel-k">主机物理内存</div>
          <div class="memory-panel-big mono ${meterTone}">${hostPctText}%</div>
          <div class="memory-panel-sub mono">${esc(fmtBytes(summary.hostUsedBytes))} / ${esc(fmtBytes(summary.hostTotalBytes))}</div>
          <div class="memory-meter-wrap">
            <div class="memory-meter-track">
              <span class="memory-meter-fill ${meterTone}" style="width:${hostPctRaw.toFixed(1)}%"></span>
              <span class="memory-meter-threshold" style="left:${thresholdPct}%" title="弹性休眠红线 ${thresholdPct}%"></span>
            </div>
            <div class="memory-meter-foot mono">
              <span>0%</span>
              <span class="memory-threshold-label">红线 ${thresholdPct}%</span>
              <span>100%</span>
            </div>
          </div>
        </div>
        <div class="memory-metric-panel">
          <div class="memory-panel-k">Orca 总体占用</div>
          <div class="memory-panel-big mono">${esc(fmtBytes(summary.orcaTotalBytes))}</div>
          <div class="memory-breakdown-list">
            <div class="memory-breakdown-row"><span>宿主/渲染</span><strong class="mono">${esc(fmtBytes(summary.orcaAppBytes))}</strong></div>
            <div class="memory-breakdown-row"><span>驻留 Agent</span><strong class="mono">${esc(fmtBytes(summary.orcaAgentBytes))}</strong></div>
            <div class="memory-breakdown-row is-reclaimable"><span>可无损释放</span><strong class="mono">${esc(fmtBytes(summary.reclaimableBytes))}</strong></div>
            <div class="memory-breakdown-row"><span>累计已释放</span><strong class="mono">${esc(fmtBytes(summary.totalFreedBytes))}</strong></div>
            <div class="memory-breakdown-row"><span>最近扫描</span><strong class="mono">${esc(summary.lastScanAt ? fmtClock(summary.lastScanAt) : '未扫描')}</strong></div>
          </div>
        </div>
      </div>
      ${renderOrcaMemorySplitHtml(summary)}
      <div class="memory-action-bar">
        <button type="button" class="btn btn-primary btn-xs" data-memory-action="reclaim-smart" ${(isBusy || smartCount <= 0) ? 'disabled' : ''}>${iconSvg('zap')}<span>${state.memoryBusyAction === 'smart' ? '减负中…' : '一键智能减负'}</span></button>
        <button type="button" class="btn btn-secondary btn-xs" data-memory-action="refresh" ${isBusy ? 'disabled' : ''}>${iconSvg('refresh')}<span>${state.memoryBusyAction === 'refresh' || summary.scanning ? '扫描中…' : '立即重扫'}</span></button>
        <button type="button" class="btn btn-ghost btn-xs" data-memory-action="open-settings">${iconSvg('settings')}<span>策略设置</span></button>
      </div>
    </div>

    <div class="memory-controls-stack">
      <div class="memory-category-bar" role="group" aria-label="内存对象类型筛选">
        ${categoryPillsHtml}
      </div>
      <div class="memory-subbar">
        <div class="memory-status-bar memory-filter-bar" role="group" aria-label="内存对象状态筛选">
          ${statusFiltersHtml}
        </div>
        <div class="memory-sort-bar" role="group" aria-label="内存对象排序">
          ${sortButtonsHtml}
        </div>
      </div>
    </div>

    <div class="memory-item-list" data-memory-item-list="1">
      ${itemsHtml}
    </div>

    <div class="card memory-history-card" data-memory-history="1">
      <div class="section-header">
        <span class="section-title">最近回收流水</span>
        <span class="pill pill-muted">${history.length} 条</span>
      </div>
      <div class="memory-history-list">
        ${historyHtml}
      </div>
    </div>
  `
}

function renderMemoryTab() {
  const view = ensureMemoryViewContainer()
  if (!view) return
  const mainScroll = $('.main-scroll')
  const prevScroll = mainScroll ? mainScroll.scrollTop : 0
  view.innerHTML = renderMemoryViewHtml()
  if (mainScroll) mainScroll.scrollTop = prevScroll
}

let memoryFetchSeq = 0
async function fetchMemoryState(force = false) {
  if (typeof orca === 'undefined' || !orca?.plugin?.request) return null
  const seq = ++memoryFetchSeq
  if (force) {
    state.memoryBusyAction = 'refresh'
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
  }
  try {
    const next = force
      ? await orca.plugin.request('memory.refresh', { force: true })
      : await orca.plugin.request('memory.getState')
    if (seq !== memoryFetchSeq || !next || typeof next !== 'object') return next
    state.memoryState = next
    if (next.summary) state.memorySummary = next.summary
    renderTabBadges()
    refreshOverviewMemoryCapsule()
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
    return next
  } catch (err) {
    if (seq === memoryFetchSeq) showToast(`加载内存状态失败: ${err?.message || err}`, 'err')
    return null
  } finally {
    if (force && state.memoryBusyAction === 'refresh') {
      state.memoryBusyAction = ''
      if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
    }
  }
}

async function handleMemorySmartReclaim() {
  if (state.memoryBusyAction || typeof orca === 'undefined' || !orca?.plugin?.request) return
  state.memoryBusyAction = 'smart'
  renderMemoryTab()
  try {
    const res = await orca.plugin.request('memory.reclaimSmart', { includeT1: true })
    if (res?.state) {
      state.memoryState = res.state
      if (res.state.summary) state.memorySummary = res.state.summary
    }
    renderTabBadges()
    refreshOverviewMemoryCapsule()
    const count = Number(res?.reclaimedCount) || 0
    const freed = Number(res?.freedBytes) || 0
    showToast(
      count > 0 ? `智能减负完成：回收 ${count} 项，释放 ${fmtBytes(freed)}` : '当前无可安全回收条目',
      count > 0 ? 'ok' : 'info'
    )
  } catch (err) {
    showToast(`一键智能减负失败: ${err?.message || err}`, 'err')
  } finally {
    state.memoryBusyAction = ''
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
  }
}

async function handleMemoryReclaimOne(id) {
  if (!id || state.memoryBusyAction || typeof orca === 'undefined' || !orca?.plugin?.request) return
  state.memoryBusyAction = id
  renderMemoryTab()
  try {
    const res = await orca.plugin.request('memory.reclaimOne', { id })
    if (res?.state) {
      state.memoryState = res.state
      if (res.state.summary) state.memorySummary = res.state.summary
    }
    renderTabBadges()
    refreshOverviewMemoryCapsule()
    const entry = res?.entries?.[0]
    showToast(
      res?.ok
        ? (entry?.detail || `已回收，释放 ${fmtBytes(res.freedBytes)}`)
        : (entry?.detail || '目标条目受保护或已跳过'),
      res?.ok ? 'ok' : 'warn'
    )
  } catch (err) {
    showToast(`回收失败: ${err?.message || err}`, 'err')
  } finally {
    state.memoryBusyAction = ''
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
  }
}

async function handleMemorySetPin(id) {
  if (!id || state.memoryBusyAction || typeof orca === 'undefined' || !orca?.plugin?.request) return
  const current = (state.memoryState?.items || []).find(item => item.id === id)
  const nextPinned = !Boolean(current?.pinned)
  state.memoryBusyAction = id
  renderMemoryTab()
  try {
    const next = await orca.plugin.request('memory.setPin', { id, pinned: nextPinned })
    if (next && typeof next === 'object') {
      state.memoryState = next
      if (next.summary) state.memorySummary = next.summary
    }
    renderTabBadges()
    refreshOverviewMemoryCapsule()
    showToast(nextPinned ? '已锁定并挂入免死金牌' : '已解除锁定', 'ok')
  } catch (err) {
    showToast(`锁定状态更新失败: ${err?.message || err}`, 'err')
  } finally {
    state.memoryBusyAction = ''
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
  }
}

async function handleMemoryOpenHoldout(id, mode) {
  if (!id || typeof orca === 'undefined' || !orca?.plugin?.request) return
  const safeMode = mode === 'diff' ? 'diff' : 'workspace'
  try {
    const res = await orca.plugin.request('memory.openHoldout', { id, mode: safeMode })
    showToast(res?.detail || (safeMode === 'diff' ? '已打开未提交 Diff' : '已跳转工作区'), res?.ok ? 'ok' : 'warn')
  } catch (err) {
    showToast(`打开受保护工作树失败: ${err?.message || err}`, 'err')
  }
}

async function handleMemoryOpenItem(id, mode = 'default') {
  if (!id || typeof orca === 'undefined' || !orca?.plugin?.request) return
  const safeMode = mode === 'diff' ? 'diff' : 'default'
  try {
    const res = await orca.plugin.request('memory.openItem', { id, mode: safeMode })
    showToast(res?.detail || (safeMode === 'diff' ? '已打开未提交 Diff' : '已跳转至目标窗口'), res?.ok ? 'ok' : 'warn')
  } catch (err) {
    showToast(`跳转窗口失败: ${err?.message || err}`, 'err')
  }
}

function bindMemoryView(view) {
  if (!view || typeof view.addEventListener !== 'function' || view.dataset?.memoryBound === '1') return
  if (view.dataset) view.dataset.memoryBound = '1'
  view.addEventListener('click', (e) => {
    const actionBtn = e.target?.closest?.('[data-memory-action]')
    if (actionBtn) {
      const action = actionBtn.dataset?.memoryAction
      if (action === 'reclaim-smart') void handleMemorySmartReclaim()
      else if (action === 'refresh') void fetchMemoryState(true)
      else if (action === 'open-settings') setSettingsOpen(true)
      return
    }
    const catBtn = e.target?.closest?.('[data-memory-category]')
    if (catBtn) {
      const nextCat = catBtn.dataset?.memoryCategory || 'all'
      if (state.memoryCategory !== nextCat) {
        state.memoryCategory = nextCat
        renderMemoryTab()
      }
      return
    }
    const statusBtn = e.target?.closest?.('[data-memory-status], [data-memory-filter]')
    if (statusBtn) {
      const nextFilter = statusBtn.dataset?.memoryStatus || statusBtn.dataset?.memoryFilter || 'all'
      if (state.memoryFilter !== nextFilter) {
        state.memoryFilter = nextFilter
        renderMemoryTab()
      }
      return
    }
    const sortBtn = e.target?.closest?.('[data-memory-sort]')
    if (sortBtn) {
      const nextSort = sortBtn.dataset?.memorySort || 'memory_desc'
      if (state.memorySort !== nextSort) {
        state.memorySort = nextSort
        renderMemoryTab()
      }
      return
    }
    const openBtn = e.target?.closest?.('[data-memory-open]')
    if (openBtn) {
      void handleMemoryOpenItem(openBtn.dataset?.memoryOpen, openBtn.dataset?.openMode)
      return
    }
    const pinBtn = e.target?.closest?.('[data-memory-pin]')
    if (pinBtn) {
      void handleMemorySetPin(pinBtn.dataset?.memoryPin)
      return
    }
    const reclaimBtn = e.target?.closest?.('[data-memory-reclaim]')
    if (reclaimBtn && !reclaimBtn.disabled) {
      void handleMemoryReclaimOne(reclaimBtn.dataset?.memoryReclaim)
      return
    }
    const holdoutBtn = e.target?.closest?.('[data-memory-holdout]')
    if (holdoutBtn) {
      void handleMemoryOpenHoldout(holdoutBtn.dataset?.memoryHoldout, holdoutBtn.dataset?.holdoutMode)
    }
  })
}

function detachFromStubParent(node, nextParent) {
  const oldParent = node?.parentNode
  if (oldParent && oldParent !== nextParent && Array.isArray(oldParent.children)) {
    const idx = oldParent.children.indexOf(node)
    if (idx >= 0) oldParent.children.splice(idx, 1)
  }
}

function ensureGuardTogglePlacement() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const tabGuard = $('#tab-guard')
  const toggle = $('#btn-guard-toggle')
  if (!tabGuard || !toggle || typeof tabGuard.insertBefore !== 'function') return null
  let row = tabGuard.querySelector?.('[data-guard-master-row="1"]') || $('[data-guard-master-row="1"]')
  if (!row) {
    row = document.createElement('div')
    row.className = 'guard-master-row'
    if (row.dataset) row.dataset.guardMasterRow = '1'
    const label = document.createElement('span')
    label.className = 'guard-master-label'
    label.innerHTML = `${iconSvg('shield')}<span>自动压缩总控</span>`
    row.appendChild?.(label)
    const first = tabGuard.firstChild ?? tabGuard.children?.[0] ?? null
    tabGuard.insertBefore(row, first)
  }
  if (toggle.parentNode !== row && typeof row.appendChild === 'function') {
    detachFromStubParent(toggle, row)
    row.appendChild(toggle)
  }
  return row
}

function getEffectiveMcpHubSummary() {
  return state.mcpHubState?.summary || state.mcpHubSummary || state.ledger?.mcpHubSummary || null
}

function ensureMcpNavButton() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const tabbar = $('.tabbar')
  if (!tabbar) return null
  const existing = tabbar.querySelector?.('[data-nav-tab="mcp"]') || $('[data-nav-tab="mcp"]')
  if (existing) return existing
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'tab-btn'
  if (btn.dataset) btn.dataset.navTab = 'mcp'
  btn.setAttribute?.('role', 'tab')
  btn.setAttribute?.('aria-selected', String(state.activeTab === 'mcp' && !state.settingsOpen))
  btn.innerHTML = `${iconSvg('plug', 'tab-btn-icon')}<span class="tab-btn-label">MCP</span><span class="tab-badge hidden" data-mcp-tab-badge="1">0</span>`
  const routingBtn = $('#nav-routing')
  if (routingBtn && typeof tabbar.insertBefore === 'function' && routingBtn.parentNode === tabbar) {
    tabbar.insertBefore(btn, routingBtn)
  } else if (routingBtn && typeof tabbar.insertBefore === 'function') {
    try {
      tabbar.insertBefore(btn, routingBtn)
    } catch {
      tabbar.appendChild?.(btn)
    }
  } else {
    tabbar.appendChild?.(btn)
  }
  return btn
}

function ensureSettingsNavButton() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const tabbar = $('.tabbar')
  const host = tabbar || $('.panel-nav')
  if (!host) return null
  const existing = host.querySelector?.('[data-nav-tab="settings"]') ||
    host.querySelector?.('[data-action="toggle-settings"]') ||
    $('[data-nav-tab="settings"]') ||
    $('[data-action="toggle-settings"]')
  if (existing) {
    if (existing.dataset) {
      existing.dataset.navTab = 'settings'
      existing.dataset.navSettings = '1'
      existing.dataset.action = 'toggle-settings'
    }
    if (tabbar && existing.parentNode !== tabbar && typeof tabbar.appendChild === 'function') {
      detachFromStubParent(existing, tabbar)
      tabbar.appendChild(existing)
    }
    return existing
  }
  if (typeof host.appendChild !== 'function') return null
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'tab-btn nav-settings-btn'
  if (btn.dataset) {
    btn.dataset.navTab = 'settings'
    btn.dataset.navSettings = '1'
    btn.dataset.action = 'toggle-settings'
  }
  btn.setAttribute?.('role', 'tab')
  btn.setAttribute?.('aria-label', '全局设置')
  btn.setAttribute?.('aria-selected', String(state.settingsOpen))
  btn.setAttribute?.('aria-pressed', String(state.settingsOpen))
  btn.title = '全局设置'
  btn.innerHTML = `${iconSvg('settings', 'tab-btn-icon')}<span class="tab-btn-label">设置</span>`
  host.appendChild(btn)
  return btn
}

function ensurePrimaryNavTabs() {
  const memBtn = ensureMemoryNavButton()
  const mcpBtn = ensureMcpNavButton()
  const settingsBtn = ensureSettingsNavButton()
  return { memBtn, mcpBtn, settingsBtn }
}

const MCP_FILTER_DEFS = [
  { key: 'all', label: '全部' },
  { key: 'shared', label: '已接管复用' },
  { key: 'standby', label: '待命/原生' },
  { key: 'exempt', label: '智能豁免隔离' }
]

const MCP_RUNTIME_META = {
  shared_running: { label: '共享运行中', cls: 'pill-ok' },
  shared_hibernated: { label: '0 MB 休眠待命', cls: 'pill-info' },
  native_stdio: { label: '原生 stdio', cls: 'pill-muted' },
  exempt_isolated: { label: '豁免隔离', cls: 'pill-purple' },
  crashed_backoff: { label: '崩溃退避自愈', cls: 'pill-danger' }
}

const MCP_CLIENT_LABELS = {
  claude: { label: 'Claude', brand: 'claude' },
  codex: { label: 'Codex', brand: 'codex' },
  agy: { label: 'AGY', brand: 'antigravity' }
}

const MCP_LEDGER_LABELS = {
  native: '原生未接管',
  applying: '接管写入中',
  applied: '已接管 (WAL 已备份)',
  rolling_back: '回滚还原中'
}

function matchesMcpFilter(server, filter) {
  if (!filter || filter === 'all') return true
  if (filter === 'shared') {
    return server?.classification === 'poolable' &&
      (server?.runtimeState === 'shared_running' || server?.runtimeState === 'shared_hibernated')
  }
  if (filter === 'standby') {
    return server?.runtimeState === 'shared_hibernated' ||
      server?.runtimeState === 'native_stdio' ||
      server?.runtimeState === 'crashed_backoff'
  }
  if (filter === 'exempt') {
    return server?.classification === 'exempt' || server?.runtimeState === 'exempt_isolated'
  }
  return true
}

function ensureMcpViewContainer() {
  const existing = $('[data-mcp-view="1"]') || $('[data-mcp-view]')
  if (existing) return existing
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const mainScroll = $('.main-scroll')
  if (!mainScroll || typeof mainScroll.appendChild !== 'function') return null
  const section = document.createElement('section')
  section.className = state.activeTab === 'mcp' && !state.settingsOpen ? 'tab-panel mcp-view active' : 'tab-panel mcp-view hidden'
  if (section.dataset) section.dataset.mcpView = '1'
  section.setAttribute?.('role', 'tabpanel')
  section.setAttribute?.('aria-label', 'MCP 共享中枢')
  const settingsView = $('[data-settings-view]')
  if (settingsView && typeof mainScroll.insertBefore === 'function' && settingsView.parentNode === mainScroll) {
    mainScroll.insertBefore(section, settingsView)
  } else {
    mainScroll.appendChild(section)
  }
  bindMcpView(section)
  return section
}

function renderMcpServerCardHtml(item) {
  const rtMeta = MCP_RUNTIME_META[item.runtimeState] || MCP_RUNTIME_META.native_stdio
  const isPoolable = item.classification === 'poolable'
  const isBusy = Boolean(state.mcpHubBusyAction)
  const diffOpen = state.mcpHubExpandedDiffIds.has(item.id)
  const clientsHtml = (Array.isArray(item.clients) ? item.clients : []).map(client => {
    const meta = MCP_CLIENT_LABELS[client] || { label: String(client), brand: '' }
    return `<span class="mcp-client-chip" data-mcp-client="${esc(client)}">${meta.brand ? renderAgentBrandBadge(meta.brand, 12) : ''}<span>${esc(meta.label)}</span></span>`
  }).join('')

  const toggleHtml = isPoolable
    ? `
      <label class="toggle sm" title="${item.enabled ? '停用该服务共享池化并恢复原生 stdio' : '启用该服务加入共享中枢'}">
        <input type="checkbox" data-mcp-toggle-enabled="${esc(item.id)}" ${item.enabled ? 'checked' : ''} ${isBusy ? 'disabled' : ''} aria-label="托管开关 ${esc(item.displayName)}" />
        <span class="toggle-track"></span>
      </label>
    `
    : `<span class="pill pill-compact pill-purple">${iconSvg('shield')}<span>自动豁免</span></span>`

  const exemptHtml = item.exemptReason
    ? `<div class="mcp-exempt-note">${iconSvg('lock')} <span>${esc(item.exemptReason)}</span></div>`
    : ''

  const sourcesHtml = (Array.isArray(item.sources) ? item.sources : []).map(src => {
    const clientMeta = MCP_CLIENT_LABELS[src.client] || { label: String(src.client) }
    const patchTag = src.currentlyPatched ? '已接管' : '原生'
    return `${clientMeta.label} [${src.scope} · ${patchTag}] ${src.configPath}`
  }).join('\n')

  const diffPanelHtml = diffOpen
    ? `
      <div class="mcp-diff-panel" data-mcp-diff-panel="${esc(item.id)}">
        <div class="mcp-diff-row">
          <span class="mcp-diff-k">原生 stdio 命令（已脱敏）</span>
          <pre class="mcp-diff-code">${esc(item.commandPreview || '—')}</pre>
        </div>
        <div class="mcp-diff-row">
          <span class="mcp-diff-k">本地共享复用端点（已脱敏）</span>
          <pre class="mcp-diff-code is-shared">${esc(item.sharedEndpointPreview || '未接管（保持原生 stdio）')}</pre>
        </div>
        ${sourcesHtml ? `<div class="mcp-diff-row"><span class="mcp-diff-k">来源配置文件 (${item.sources.length})</span><pre class="mcp-diff-code">${esc(sourcesHtml)}</pre></div>` : ''}
      </div>
    `
    : ''

  const hibernateBtnHtml = item.runtimeState === 'shared_running'
    ? `<button type="button" class="btn btn-warn-soft btn-xs" data-mcp-hibernate="${esc(item.id)}" ${isBusy ? 'disabled' : ''}>${iconSvg('moon')}<span>${state.mcpHubBusyAction === `hibernate:${item.id}` ? '休眠中…' : '立即休眠'}</span></button>`
    : ''

  const rpcParts = [
    `路由 ${Number(item.totalRoutedRequests) || 0} 次`,
    `在途 ${Number(item.inFlightRequests) || 0}`
  ]
  if (item.sharedPid) rpcParts.push(`PID ${item.sharedPid}`)
  if (item.lastRpcAt) rpcParts.push(`最近 ${fmtClock(item.lastRpcAt)}`)

  return `
    <article class="card mcp-server-card state-${esc(item.runtimeState || 'native_stdio')}" data-mcp-server-id="${esc(item.id)}" data-mcp-classification="${esc(item.classification || 'exempt')}" data-mcp-runtime-state="${esc(item.runtimeState || 'native_stdio')}">
      <div class="mcp-server-head">
        <div class="mcp-server-title-group">
          <div class="mcp-server-name" title="${esc(item.displayName)}">${esc(item.displayName)}</div>
          <div class="mcp-server-badges">
            <span class="pill pill-compact ${rtMeta.cls}">${esc(rtMeta.label)}</span>
            <span class="pill pill-compact ${isPoolable ? 'pill-accent' : 'pill-muted'}">${isPoolable ? '可池化复用' : '智能豁免隔离'}</span>
          </div>
        </div>
        ${toggleHtml}
      </div>
      ${clientsHtml ? `<div class="mcp-client-tags">${clientsHtml}</div>` : ''}
      <div class="mcp-compare-strip">
        <div class="mcp-compare-cell">
          <span class="mcp-compare-k">原生进程 / 估算</span>
          <span class="mcp-compare-v mono">${Number(item.rawProcessCount) || 0} 进程 · ${esc(fmtBytes(item.rawMemoryBytes))}</span>
        </div>
        <div class="mcp-compare-cell">
          <span class="mcp-compare-k">共享实占</span>
          <span class="mcp-compare-v mono">${Number(item.sharedProcessCount) || 0} 进程 · ${esc(fmtBytes(item.sharedMemoryBytes))}</span>
        </div>
        <div class="mcp-compare-cell">
          <span class="mcp-compare-k">净省内存</span>
          <span class="mcp-compare-v mono is-saved">${Number(item.savedMemoryBytes) > 0 ? `+${esc(fmtBytes(item.savedMemoryBytes))}` : '0 B'}</span>
        </div>
      </div>
      ${exemptHtml}
      <button type="button" class="btn btn-ghost btn-xs mcp-diff-toggle" data-mcp-toggle-diff="${esc(item.id)}" aria-expanded="${diffOpen ? 'true' : 'false'}">
        ${iconSvg(diffOpen ? 'chevron-up' : 'chevron-down')}
        <span>${diffOpen ? '收起脱敏命令与端点对比' : '展开脱敏命令与端点对比'}</span>
      </button>
      ${diffPanelHtml}
      <div class="mcp-server-actions">
        <span class="mcp-server-rpc-meta mono">${esc(rpcParts.join(' · '))}</span>
        <div class="mcp-server-action-btns">
          ${hibernateBtnHtml}
        </div>
      </div>
    </article>
  `
}

function renderMcpHubViewHtml() {
  const hubState = state.mcpHubState
  const gs = state.globalSettings || DEFAULT_GLOBAL_SETTINGS
  const summary = getEffectiveMcpHubSummary() || {
    enabled: gs.mcpHubEnabled !== false,
    autoTakeover: gs.mcpHubAutoTakeover !== false,
    daemonOnline: false,
    port: gs.mcpHubPort || 18971,
    managedCount: 0,
    poolableCount: 0,
    exemptCount: 0,
    activeChildCount: 0,
    hibernatedChildCount: 0,
    savedMemoryBytes: 0,
    ledgerBackedUpCount: 0,
    sentinelHealthy: false
  }
  const servers = Array.isArray(hubState?.servers) ? hubState.servers : []
  const activeFilter = state.mcpHubFilter || 'all'
  const filteredServers = servers.filter(item => matchesMcpFilter(item, activeFilter))
  const isBusy = Boolean(state.mcpHubBusyAction)
  const port = summary.port || gs.mcpHubPort || 18971
  const onlinePill = summary.daemonOnline
    ? `<span class="pill pill-ok">${iconSvg('check')}<span>:${port} 在线</span></span>`
    : `<span class="pill pill-muted"><span>已还原原生 stdio</span></span>`
  const ledgerState = hubState?.ledgerState || 'native'
  const ledgerLabel = MCP_LEDGER_LABELS[ledgerState] || ledgerState
  const isTakenOver = ledgerState === 'applied' || (Number(summary.ledgerBackedUpCount) || 0) > 0
  const autoTakeoverChecked = state.settingsDraft?.mcpHubAutoTakeover ?? summary.autoTakeover ?? gs.mcpHubAutoTakeover

  const filtersHtml = MCP_FILTER_DEFS.map(def => {
    const count = servers.filter(item => matchesMcpFilter(item, def.key)).length
    const active = activeFilter === def.key
    return `
      <button type="button" class="mcp-filter-btn ${active ? 'active' : ''}" data-mcp-filter="${def.key}" aria-pressed="${active ? 'true' : 'false'}">
        <span>${esc(def.label)}</span>
        <span class="mcp-filter-count mono">${count}</span>
      </button>
    `
  }).join('')

  const serversHtml = filteredServers.length
    ? filteredServers.map(renderMcpServerCardHtml).join('')
    : `<div class="empty-state mcp-empty-state">${!hubState ? '正在扫描 Claude / Codex / AGY 全局 MCP 配置…' : '当前筛选条件下暂无 MCP 服务条目'}</div>`

  return `
    <div class="card mcp-hero-card" data-mcp-hero="1">
      <div class="mcp-hero-head">
        <span class="card-title inline-icon-text">${iconSvg('plug')}<span>三端 MCP 实时共享中枢</span></span>
        ${onlinePill}
      </div>
      <div class="mcp-hero-metrics">
        <div class="mcp-metric-box">
          <span class="mcp-metric-k">净省内存</span>
          <span class="mcp-metric-v mono is-ok">${esc(fmtBytes(summary.savedMemoryBytes))}</span>
          <span class="mcp-metric-sub mono">活跃 ${summary.activeChildCount} · 休眠 ${summary.hibernatedChildCount}</span>
        </div>
        <div class="mcp-metric-box">
          <span class="mcp-metric-k">中枢端口</span>
          <span class="mcp-metric-v mono ${summary.daemonOnline ? 'is-info' : 'is-warn'}">:${port}</span>
          <span class="mcp-metric-sub">${summary.daemonOnline ? '本地回环复用中' : '已还原原生 stdio'}</span>
        </div>
        <div class="mcp-metric-box">
          <span class="mcp-metric-k">WAL 备份账本</span>
          <span class="mcp-metric-v mono">${Number(summary.ledgerBackedUpCount) || 0} 条</span>
          <span class="mcp-metric-sub mono">池化 ${summary.poolableCount} · 豁免 ${summary.exemptCount}</span>
        </div>
      </div>
      <div class="mcp-hero-switch">
        <div class="mcp-hero-switch-text">
          <strong>新装全局 stdio 自动智能接管</strong>
          <small>自动识别 Claude / Codex / AGY 新增可复用服务并共享，豁免隔离项永不改写</small>
        </div>
        <label class="toggle sm">
          <input type="checkbox" data-mcp-auto-takeover="1" ${autoTakeoverChecked ? 'checked' : ''} aria-label="新装全局 stdio 自动智能接管" />
          <span class="toggle-track"></span>
        </label>
      </div>
      <div class="mcp-hero-actions">
        <button type="button" class="btn btn-secondary btn-xs" data-mcp-action="rescan" ${isBusy ? 'disabled' : ''}>${iconSvg('refresh')}<span>${state.mcpHubBusyAction === 'rescan' ? '扫描中…' : '重新扫描'}</span></button>
        <button type="button" class="btn ${isTakenOver ? 'btn-warn-soft' : 'btn-ghost'} btn-xs" data-mcp-action="restore-native" ${isBusy ? 'disabled' : ''}>${iconSvg('arrow-left')}<span>${state.mcpHubBusyAction === 'restore' ? '还原中…' : '一键还原原生 stdio'}</span></button>
        <button type="button" class="btn ${isTakenOver ? 'btn-secondary' : 'btn-primary'} btn-xs" data-mcp-action="apply-takeover" ${isBusy ? 'disabled' : ''}>${iconSvg('zap')}<span>${state.mcpHubBusyAction === 'takeover' ? '接管中…' : '一键恢复智能接管'}</span></button>
      </div>
    </div>

    <div class="mcp-filter-bar" role="group" aria-label="MCP 服务分类筛选">
      ${filtersHtml}
    </div>

    <div class="mcp-server-list" data-mcp-server-list="1">
      ${serversHtml}
    </div>

    <div class="card mcp-sentinel-bar" data-mcp-sentinel="1">
      <div class="section-header">
        <span class="section-title inline-icon-text">${iconSvg('shield')}<span>防死锁哨兵与账本状态</span></span>
        <span class="pill pill-compact ${summary.sentinelHealthy ? 'pill-ok' : 'pill-muted'}">${summary.sentinelHealthy ? '哨兵守护正常' : '哨兵待机'}</span>
      </div>
      <div class="mcp-sentinel-grid mono">
        <span>守护 PID: <strong>${hubState?.daemonPid ?? '—'}</strong></span>
        <span>Orca PID: <strong>${hubState?.orcaPid ?? '—'}</strong></span>
        <span>监听配置: <strong>${Number(hubState?.watchedConfigCount) || 0} 份</strong></span>
        <span>账本态: <strong>${esc(ledgerLabel)}</strong></span>
      </div>
      <div class="mcp-sentinel-note">${esc(hubState?.lastEventNote || 'Orca 退出或崩溃时，哨兵将在秒级自动按 WAL 备份账本无损还原全部原生 stdio 配置。')}</div>
    </div>
  `
}

function renderMcpHubTab() {
  const view = ensureMcpViewContainer()
  if (!view) return
  const mainScroll = $('.main-scroll')
  const prevScroll = mainScroll ? mainScroll.scrollTop : 0
  view.innerHTML = renderMcpHubViewHtml()
  if (mainScroll) mainScroll.scrollTop = prevScroll
}

let mcpHubFetchSeq = 0
async function fetchMcpHubState(rescan = false) {
  if (typeof orca === 'undefined' || !orca?.plugin?.request) return null
  const seq = ++mcpHubFetchSeq
  if (rescan) {
    state.mcpHubBusyAction = 'rescan'
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  }
  try {
    const next = rescan
      ? await orca.plugin.request('mcpHub.rescan', { applyTakeover: false })
      : await orca.plugin.request('mcpHub.getState')
    if (seq !== mcpHubFetchSeq || !next || typeof next !== 'object') return next
    state.mcpHubState = next
    if (next.summary) state.mcpHubSummary = next.summary
    renderTabBadges()
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
    return next
  } catch (err) {
    if (rescan && seq === mcpHubFetchSeq) showToast(`扫描 MCP 配置失败: ${err?.message || err}`, 'err')
    return null
  } finally {
    if (rescan && state.mcpHubBusyAction === 'rescan') {
      state.mcpHubBusyAction = ''
      if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
    }
  }
}

async function handleMcpSetServerEnabled(id, enabled) {
  if (!id || state.mcpHubBusyAction || typeof orca === 'undefined' || !orca?.plugin?.request) return
  state.mcpHubBusyAction = `toggle:${id}`
  renderMcpHubTab()
  try {
    const res = await orca.plugin.request('mcpHub.setServerEnabled', { id, enabled: Boolean(enabled) })
    if (res?.state) {
      state.mcpHubState = res.state
      if (res.state.summary) state.mcpHubSummary = res.state.summary
    }
    renderTabBadges()
    showToast(res?.message || (enabled ? `已启用 ${id} 共享复用` : `已停用 ${id} 并还原原生 stdio`), res?.ok === false ? 'warn' : 'ok')
  } catch (err) {
    showToast(`更新 MCP 托管状态失败: ${err?.message || err}`, 'err')
  } finally {
    state.mcpHubBusyAction = ''
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  }
}

async function handleMcpHibernateServer(id) {
  if (!id || state.mcpHubBusyAction || typeof orca === 'undefined' || !orca?.plugin?.request) return
  state.mcpHubBusyAction = `hibernate:${id}`
  renderMcpHubTab()
  try {
    const res = await orca.plugin.request('mcpHub.hibernateServer', { id })
    if (res?.state) {
      state.mcpHubState = res.state
      if (res.state.summary) state.mcpHubSummary = res.state.summary
    }
    renderTabBadges()
    showToast(res?.message || `已休眠 ${id}`, res?.ok === false ? 'warn' : 'ok')
  } catch (err) {
    showToast(`休眠 MCP 服务失败: ${err?.message || err}`, 'err')
  } finally {
    state.mcpHubBusyAction = ''
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  }
}

async function handleMcpRestoreNative() {
  if (state.mcpHubBusyAction || typeof orca === 'undefined' || !orca?.plugin?.request) return
  state.mcpHubBusyAction = 'restore'
  renderMcpHubTab()
  try {
    const res = await orca.plugin.request('mcpHub.restoreNative')
    if (res?.state) {
      state.mcpHubState = res.state
      if (res.state.summary) state.mcpHubSummary = res.state.summary
    }
    renderTabBadges()
    showToast(res?.message || '已按备份账本恢复三端原生 stdio', res?.ok === false ? 'warn' : 'ok')
  } catch (err) {
    showToast(`还原原生 stdio 失败: ${err?.message || err}`, 'err')
  } finally {
    state.mcpHubBusyAction = ''
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  }
}

async function handleMcpApplyTakeover() {
  if (state.mcpHubBusyAction || typeof orca === 'undefined' || !orca?.plugin?.request) return
  state.mcpHubBusyAction = 'takeover'
  renderMcpHubTab()
  try {
    const res = await orca.plugin.request('mcpHub.applyTakeover')
    if (res?.state) {
      state.mcpHubState = res.state
      if (res.state.summary) state.mcpHubSummary = res.state.summary
    }
    renderTabBadges()
    showToast(res?.message || '已完成可池化 MCP 共享接管', res?.ok === false ? 'warn' : 'ok')
  } catch (err) {
    showToast(`恢复智能接管失败: ${err?.message || err}`, 'err')
  } finally {
    state.mcpHubBusyAction = ''
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  }
}

function bindMcpView(view) {
  if (!view || typeof view.addEventListener !== 'function' || view.dataset?.mcpBound === '1') return
  if (view.dataset) view.dataset.mcpBound = '1'
  view.addEventListener('click', (e) => {
    const actionBtn = e.target?.closest?.('[data-mcp-action]')
    if (actionBtn) {
      const action = actionBtn.dataset?.mcpAction
      if (action === 'rescan') void fetchMcpHubState(true)
      else if (action === 'restore-native') void handleMcpRestoreNative()
      else if (action === 'apply-takeover') void handleMcpApplyTakeover()
      return
    }
    const filterBtn = e.target?.closest?.('[data-mcp-filter]')
    if (filterBtn) {
      const nextFilter = filterBtn.dataset?.mcpFilter || 'all'
      if (state.mcpHubFilter !== nextFilter) {
        state.mcpHubFilter = nextFilter
        renderMcpHubTab()
      }
      return
    }
    const diffBtn = e.target?.closest?.('[data-mcp-toggle-diff]')
    if (diffBtn) {
      const id = diffBtn.dataset?.mcpToggleDiff
      if (id) {
        if (state.mcpHubExpandedDiffIds.has(id)) state.mcpHubExpandedDiffIds.delete(id)
        else state.mcpHubExpandedDiffIds.add(id)
        renderMcpHubTab()
      }
      return
    }
    const hibBtn = e.target?.closest?.('[data-mcp-hibernate]')
    if (hibBtn && !hibBtn.disabled) {
      void handleMcpHibernateServer(hibBtn.dataset?.mcpHibernate)
    }
  })
  view.addEventListener('change', (e) => {
    const autoToggle = e.target?.closest?.('[data-mcp-auto-takeover]')
    if (autoToggle) {
      queueGlobalSettingsPatch({ mcpHubAutoTakeover: Boolean(autoToggle.checked) }, true)
      return
    }
    const serverToggle = e.target?.closest?.('[data-mcp-toggle-enabled]')
    if (serverToggle) {
      const id = serverToggle.dataset?.mcpToggleEnabled
      if (id) void handleMcpSetServerEnabled(id, Boolean(serverToggle.checked))
    }
  })
}

function ensureSettingsViewContainer() {
  const existing = $('[data-settings-view]')
  if (existing) return existing
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null
  const mainScroll = $('.main-scroll')
  if (!mainScroll || typeof mainScroll.appendChild !== 'function') return null
  const section = document.createElement('section')
  section.className = 'settings-view hidden'
  section.id = 'tab-settings'
  section.dataset.settingsView = '1'
  section.setAttribute('role', 'region')
  section.setAttribute('aria-label', '全局设置')
  mainScroll.appendChild(section)
  bindSettingsView(section)
  return section
}

function syncSettingsDomInPlace(forceAll = false) {
  const view = $('[data-settings-view]')
  if (!view || !view.dataset?.settingsMounted) return false
  const cfg = normalizeGlobalSettings(state.settingsDraft)
  const activePreset = getActiveTpsPresetKey(cfg)
  const activeEl = typeof document !== 'undefined' ? document.activeElement : null

  const badge = view.querySelector?.('[data-board-shortcut-value]')
  if (badge) badge.textContent = cfg.boardShortcut || '已禁用'
  const statusEl = view.querySelector?.('[data-settings-save-status]')
  if (statusEl) {
    const dirtyCount = Object.keys(state.settingsDirtyFields || {}).length
    statusEl.textContent = state.settingsError
      ? `保存失败：${state.settingsError}`
      : state.settingsSaving
        ? '正在保存…'
        : dirtyCount > 0
          ? '待保存…'
          : '已保存 · 即改即存'
  }

  for (const btn of Array.from(view.querySelectorAll?.('[data-settings-preset]') || [])) {
    btn.setAttribute('aria-pressed', String(btn.dataset.settingsPreset === activePreset))
  }
  for (const btn of Array.from(view.querySelectorAll?.('[data-settings-seg]') || [])) {
    const field = btn.dataset.settingsSeg
    const val = Number(btn.dataset.value)
    btn.setAttribute('aria-pressed', String(cfg[field] === val))
  }
  for (const el of Array.from(view.querySelectorAll?.('[data-settings-field]') || [])) {
    const field = el.dataset.settingsField
    if (!(field in cfg)) continue
    if (el.type === 'select-one' && ['boardOceanLayout', 'boardOceanTempo', 'boardOceanTone', 'boardOceanFps'].includes(field)) el.disabled = !cfg.boardOceanEnabled
    else if (!forceAll && activeEl === el) continue
    if (el.type === 'checkbox') {
      el.checked = Boolean(cfg[field])
    } else {
      const nextVal = String(cfg[field])
      if (el.value !== nextVal) el.value = nextVal
    }
  }

  const bandBar = view.querySelector?.('[data-settings-band-bar]')
  if (bandBar) bandBar.innerHTML = renderSettingsBandBarHtml(cfg)
  const previewWrap = view.querySelector?.('[data-settings-preview-gauge]')
  if (previewWrap) previewWrap.innerHTML = renderSettingsPreviewGaugeHtml(cfg, state.settingsPreviewTps)
  const previewReadout = view.querySelector?.('[data-settings-preview-readout]')
  if (previewReadout) {
    const previewTps = Math.max(0, Math.min(600, Math.round(Number(state.settingsPreviewTps) || 0)))
    const zone = classifyTpsZone(previewTps, cfg)
    previewReadout.textContent = `${previewTps} tok/s · ${zone.label}`
  }
  return true
}

function renderSettingsView(forceRebuild = false) {
  const view = ensureSettingsViewContainer()
  if (!view) return
  if (!forceRebuild && view.dataset?.settingsMounted && typeof view.querySelector === 'function') {
    if (syncSettingsDomInPlace(false)) return
  }
  view.innerHTML = renderSettingsViewHtml(state.settingsDraft)
  if (view.dataset) view.dataset.settingsMounted = '1'
}

function mergeGlobalSettings(nextSettings, revision, options = {}) {
  if (!nextSettings || typeof nextSettings !== 'object') return
  if (!options.force && typeof revision === 'number' && revision < state.globalSettingsRevision) return
  const prev = state.globalSettings || DEFAULT_GLOBAL_SETTINGS
  const normalized = normalizeGlobalSettings(nextSettings, prev)
  const cockpitChanged = COCKPIT_SETTING_KEYS.some(key => prev[key] !== normalized[key])
  const pageSizeChanged = prev.overviewPageSize !== normalized.overviewPageSize
  const guardWaitingChanged = prev.guardShowWaiting !== normalized.guardShowWaiting

  state.globalSettings = normalized
  if (typeof revision === 'number' && Number.isFinite(revision)) {
    state.globalSettingsRevision = revision
  }

  const activeEl = typeof document !== 'undefined' ? document.activeElement : null
  const activeField = activeEl?.dataset?.settingsField || ''
  for (const [key, value] of Object.entries(normalized)) {
    if (options.forceReset || (!state.settingsDirtyFields[key] && activeField !== key)) {
      state.settingsDraft[key] = value
    }
  }

  applyLowPowerClass()

  if (guardWaitingChanged) {
    if (state.config) state.config.guardShowWaiting = normalized.guardShowWaiting
    if (state.draftConfig) state.draftConfig.guardShowWaiting = normalized.guardShowWaiting
    const waitingEl = $('#cfg-guard-show-waiting')
    if (waitingEl && activeEl !== waitingEl) waitingEl.checked = normalized.guardShowWaiting
  }

  if (prev.memoryAutoT1ThresholdPct !== normalized.memoryAutoT1ThresholdPct) {
    if (state.memorySummary) {
      state.memorySummary = {
        ...state.memorySummary,
        autoT1ThresholdPct: normalized.memoryAutoT1ThresholdPct,
        pressureActive: Number(state.memorySummary.hostUsagePct) >= normalized.memoryAutoT1ThresholdPct
      }
    }
    if (state.memoryState?.summary) {
      state.memoryState = {
        ...state.memoryState,
        summary: {
          ...state.memoryState.summary,
          autoT1ThresholdPct: normalized.memoryAutoT1ThresholdPct,
          pressureActive: Number(state.memoryState.summary.hostUsagePct) >= normalized.memoryAutoT1ThresholdPct
        }
      }
    }
    refreshOverviewMemoryCapsule()
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
  }

  if (
    prev.mcpHubEnabled !== normalized.mcpHubEnabled ||
    prev.mcpHubAutoTakeover !== normalized.mcpHubAutoTakeover ||
    prev.mcpHubPort !== normalized.mcpHubPort
  ) {
    if (state.mcpHubSummary) {
      state.mcpHubSummary = {
        ...state.mcpHubSummary,
        enabled: normalized.mcpHubEnabled,
        autoTakeover: normalized.mcpHubAutoTakeover,
        port: state.mcpHubSummary.daemonOnline ? state.mcpHubSummary.port : normalized.mcpHubPort
      }
    }
    if (state.mcpHubState?.summary) {
      state.mcpHubState = {
        ...state.mcpHubState,
        summary: {
          ...state.mcpHubState.summary,
          enabled: normalized.mcpHubEnabled,
          autoTakeover: normalized.mcpHubAutoTakeover,
          port: state.mcpHubState.summary.daemonOnline ? state.mcpHubState.summary.port : normalized.mcpHubPort
        }
      }
    }
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  }

  if (state.settingsOpen) {
    if (!syncSettingsDomInPlace(Boolean(options.forceReset))) renderSettingsView(true)
  }

  if (cockpitChanged && !options.skipRenderCockpit) {
    if (state.ledger) {
      renderOverview()
      renderSessions()
    }
    if (state.guard) renderGuardTab()
  }

  if (pageSizeChanged && !options.skipRefetch && state.ledger && typeof orca !== 'undefined' && orca?.plugin?.request) {
    state.query.page = 0
    void fetchLedger()
  }

  if (!normalized.freezeWhenHidden && state.windowVisible === false) {
    syncTpsTicker()
    if (state.activeTab === 'guard' && state.guard) renderGuardTab()
  } else if (isPanelFrozen()) {
    clearTpsTicker()
    clearGuardTicker()
  }
}

function queueGlobalSettingsPatch(patch, immediate = false) {
  if (!patch || typeof patch !== 'object') return
  const prevDraft = normalizeGlobalSettings(state.settingsDraft)
  const nextNormalized = normalizeGlobalSettings({ ...prevDraft, ...patch }, prevDraft)
  const changedKeys = Object.keys(nextNormalized).filter(key => prevDraft[key] !== nextNormalized[key] || Object.hasOwn(patch, key))
  if (!changedKeys.length) return

  for (const key of changedKeys) {
    state.settingsDraft[key] = nextNormalized[key]
    state.settingsPending[key] = nextNormalized[key]
    state.settingsDirtyFields[key] = true
    state.settingsLocalSeq[key] = ++settingsMutationSeq
  }
  state.settingsError = ''
  state.globalSettings = { ...nextNormalized }
  applyLowPowerClass()

  if (Object.hasOwn(patch, 'guardShowWaiting')) {
    if (state.config) state.config.guardShowWaiting = nextNormalized.guardShowWaiting
    if (state.draftConfig) state.draftConfig.guardShowWaiting = nextNormalized.guardShowWaiting
    const waitingEl = $('#cfg-guard-show-waiting')
    if (waitingEl) waitingEl.checked = nextNormalized.guardShowWaiting
  }

  if (Object.hasOwn(patch, 'memoryAutoT1ThresholdPct')) {
    if (state.memorySummary) {
      state.memorySummary = {
        ...state.memorySummary,
        autoT1ThresholdPct: nextNormalized.memoryAutoT1ThresholdPct,
        pressureActive: Number(state.memorySummary.hostUsagePct) >= nextNormalized.memoryAutoT1ThresholdPct
      }
    }
    if (state.memoryState?.summary) {
      state.memoryState = {
        ...state.memoryState,
        summary: {
          ...state.memoryState.summary,
          autoT1ThresholdPct: nextNormalized.memoryAutoT1ThresholdPct,
          pressureActive: Number(state.memoryState.summary.hostUsagePct) >= nextNormalized.memoryAutoT1ThresholdPct
        }
      }
    }
    refreshOverviewMemoryCapsule()
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
  }

  if (
    Object.hasOwn(patch, 'mcpHubEnabled') ||
    Object.hasOwn(patch, 'mcpHubAutoTakeover') ||
    Object.hasOwn(patch, 'mcpHubPort')
  ) {
    if (state.mcpHubSummary) {
      state.mcpHubSummary = {
        ...state.mcpHubSummary,
        enabled: nextNormalized.mcpHubEnabled,
        autoTakeover: nextNormalized.mcpHubAutoTakeover,
        port: state.mcpHubSummary.daemonOnline ? state.mcpHubSummary.port : nextNormalized.mcpHubPort
      }
    }
    if (state.mcpHubState?.summary) {
      state.mcpHubState = {
        ...state.mcpHubState,
        summary: {
          ...state.mcpHubState.summary,
          enabled: nextNormalized.mcpHubEnabled,
          autoTakeover: nextNormalized.mcpHubAutoTakeover,
          port: state.mcpHubState.summary.daemonOnline ? state.mcpHubState.summary.port : nextNormalized.mcpHubPort
        }
      }
    }
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  }

  if (COCKPIT_SETTING_KEYS.some(key => changedKeys.includes(key))) {
    if (state.ledger) {
      renderOverview()
      renderSessions()
    }
    if (state.guard) renderGuardTab()
  }

  if (!syncSettingsDomInPlace(false) && state.settingsOpen) renderSettingsView(true)
  clearTimeout(settingsSaveTimer)
  if (immediate) void flushGlobalSettings()
  else settingsSaveTimer = setTimeout(() => { void flushGlobalSettings() }, 250)
}

async function flushGlobalSettings() {
  clearTimeout(settingsSaveTimer)
  if (state.settingsSaving) return
  const pending = state.settingsPending || {}
  const keys = Object.keys(pending)
  if (!keys.length) return
  if (typeof orca === 'undefined' || !orca?.plugin?.request) return

  const patch = { ...pending }
  const versions = { ...state.settingsLocalSeq }
  state.settingsPending = {}
  state.settingsSaving = true
  syncSettingsDomInPlace(false)
  let succeeded = false
  try {
    const res = await orca.plugin.request('settings.patch', { patch })
    for (const key of Object.keys(patch)) {
      if (state.settingsLocalSeq[key] === versions[key]) delete state.settingsDirtyFields[key]
    }
    state.settingsError = ''
    if (res?.globalSettings) {
      mergeGlobalSettings(res.globalSettings, res.globalSettingsRevision, { skipRefetch: true })
    }
    succeeded = true
  } catch (err) {
    state.settingsPending = { ...patch, ...state.settingsPending }
    state.settingsError = err?.message || String(err)
  } finally {
    state.settingsSaving = false
    syncSettingsDomInPlace(false)
    if (succeeded) {
      if (Object.keys(state.settingsPending || {}).length) {
        void flushGlobalSettings()
      } else {
        if (Object.hasOwn(patch, 'overviewPageSize')) {
          state.query.page = 0
          void fetchLedger()
        }
        if (Object.hasOwn(patch, 'guardShowWaiting')) {
          void fetchGuard()
        }
      }
    }
  }
}

async function resetGlobalSettings() {
  clearTimeout(settingsSaveTimer)
  state.settingsPending = {}
  state.settingsSaving = true
  syncSettingsDomInPlace(false)
  try {
    const res = typeof orca !== 'undefined' && orca?.plugin?.request
      ? await orca.plugin.request('settings.reset')
      : { globalSettings: { ...DEFAULT_GLOBAL_SETTINGS }, globalSettingsRevision: state.globalSettingsRevision + 1 }
    state.settingsDirtyFields = {}
    state.settingsError = ''
    mergeGlobalSettings(res.globalSettings || DEFAULT_GLOBAL_SETTINGS, res.globalSettingsRevision, { forceReset: true, skipRefetch: true })
    if (typeof orca !== 'undefined' && orca?.plugin?.request) {
      state.query.page = 0
      void Promise.all([fetchLedger(), fetchGuard()])
    }
    showToast('已恢复默认全局设置', 'ok')
  } catch (err) {
    state.settingsError = err?.message || String(err)
    showToast(`恢复默认设置失败: ${state.settingsError}`, 'err')
  } finally {
    state.settingsSaving = false
    syncSettingsDomInPlace(true)
  }
}

async function handleResetWindowLayout(mode) {
  if (mode !== 'size' && mode !== 'position' && mode !== 'all') return
  if (typeof orca === 'undefined' || !orca?.plugin?.request) return
  try {
    await orca.plugin.request('window.resetLayout', { mode })
    showToast(mode === 'size' ? '已重置悬浮窗为默认尺寸 480×820' : '已重新贴齐右下角胶囊位置', 'ok')
  } catch (err) {
    showToast(`重置悬浮窗布局失败: ${err?.message || err}`, 'err')
  }
}

function setSettingsOpen(open, options = {}) {
  const next = Boolean(open)
  const syncHost = options.syncHost !== false
  const wasOpen = state.settingsOpen
  if (wasOpen && !next) {
    state.botShare.link = null
    renderBotShareStatusInto()
    void flushGlobalSettings()
  }
  if (next && state.activeTab && state.activeTab !== 'settings') {
    state.lastNonSettingsTab = state.activeTab
  }
  state.settingsOpen = next
  if (next) {
    state.activeTab = 'settings'
  } else if (options.targetTab && options.targetTab !== 'settings') {
    state.activeTab = options.targetTab
    state.lastNonSettingsTab = options.targetTab
  } else if (state.activeTab === 'settings') {
    state.activeTab = state.lastNonSettingsTab || 'anatomy'
  }

  const app = $('#app')
  app?.classList?.toggle?.('settings-open', next)

  const { memBtn: memNav, mcpBtn: mcpNav, settingsBtn: navBtn } = ensurePrimaryNavTabs()
  const settingsTabBtn = navBtn || $('[data-nav-tab="settings"]') || $('[data-action="toggle-settings"]')

  const view = ensureSettingsViewContainer()
  if (view) {
    view.classList?.toggle?.('hidden', !next)
    view.classList?.toggle?.('active', next)
  }

  const memView = $('[data-memory-view="1"]') || $('[data-memory-view]')
  const mcpView = $('[data-mcp-view="1"]') || $('[data-mcp-view]')

  if (next) {
    clearTpsTicker()
    clearGuardTicker()
    document.querySelectorAll('.tab-btn').forEach(btn => {
      const isSettingsBtn = getBtnTabKey(btn) === 'settings' || btn === settingsTabBtn
      btn.classList?.toggle?.('active', isSettingsBtn)
      btn.setAttribute?.('aria-selected', String(isSettingsBtn))
    })
    if (memNav) {
      memNav.classList?.remove?.('active')
      memNav.setAttribute?.('aria-selected', 'false')
    }
    if (mcpNav) {
      mcpNav.classList?.remove?.('active')
      mcpNav.setAttribute?.('aria-selected', 'false')
    }
    if (settingsTabBtn) {
      settingsTabBtn.classList?.add?.('active')
      settingsTabBtn.setAttribute?.('aria-selected', 'true')
      settingsTabBtn.setAttribute?.('aria-pressed', 'true')
    }
    document.querySelectorAll('.tab-panel').forEach(panel => {
      panel.classList?.remove?.('active')
    })
    if (memView) {
      memView.classList?.remove?.('active')
      memView.classList?.add?.('hidden')
    }
    if (mcpView) {
      mcpView.classList?.remove?.('active')
      mcpView.classList?.add?.('hidden')
    }
    renderSettingsView()
    if (!wasOpen) void fetchBotShareStatus()
    const mainScroll = $('.main-scroll')
    if (mainScroll) mainScroll.scrollTop = 0
  } else {
    const targetTab = state.activeTab || 'anatomy'
    document.querySelectorAll('.tab-btn').forEach(btn => {
      const active = getBtnTabKey(btn) === targetTab
      btn.classList?.toggle?.('active', active)
      btn.setAttribute?.('aria-selected', String(active))
    })
    if (memNav) {
      const memActive = targetTab === 'memory'
      memNav.classList?.toggle?.('active', memActive)
      memNav.setAttribute?.('aria-selected', String(memActive))
    }
    if (mcpNav) {
      const mcpActive = targetTab === 'mcp'
      mcpNav.classList?.toggle?.('active', mcpActive)
      mcpNav.setAttribute?.('aria-selected', String(mcpActive))
    }
    if (settingsTabBtn) {
      settingsTabBtn.classList?.remove?.('active')
      settingsTabBtn.setAttribute?.('aria-selected', 'false')
      settingsTabBtn.setAttribute?.('aria-pressed', 'false')
    }
    document.querySelectorAll('.tab-panel').forEach(panel => {
      const isMemPanel = panel.dataset?.memoryView === '1'
      const isMcpPanel = panel.dataset?.mcpView === '1'
      const active = isMemPanel
        ? targetTab === 'memory'
        : isMcpPanel
          ? targetTab === 'mcp'
          : panel.id === `tab-${targetTab}`
      panel.classList?.toggle?.('active', active)
      if (isMemPanel || isMcpPanel) panel.classList?.toggle?.('hidden', !active)
    })
    if (memView) {
      const memActive = targetTab === 'memory'
      memView.classList?.toggle?.('active', memActive)
      memView.classList?.toggle?.('hidden', !memActive)
    }
    if (mcpView) {
      const mcpActive = targetTab === 'mcp'
      mcpView.classList?.toggle?.('active', mcpActive)
      mcpView.classList?.toggle?.('hidden', !mcpActive)
    }
    if (!options.skipTabRender) {
      if (targetTab === 'guard' && state.guard) renderGuardTab()
      if (targetTab === 'memory') renderMemoryTab()
      if (targetTab === 'mcp') renderMcpHubTab()
      syncTpsTicker()
    }
  }

  if (syncHost && typeof orca !== 'undefined' && orca?.plugin?.request) {
    void Promise.resolve(orca.plugin.request('window.setSettingsOpen', { open: next })).catch(() => {})
  }
}

function bindSettingsView(view) {
  if (!view || typeof view.addEventListener !== 'function' || view.dataset?.settingsBound === '1') return
  if (view.dataset) view.dataset.settingsBound = '1'
  let recorder
  const stopRecording = () => {
    if (!recorder) return
    recorder.textContent = '录制'
    recorder.setAttribute('aria-pressed', 'false')
    recorder = null
  }
  const punctuation = { Backquote: '\x60', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']',
    Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/' }
  view.addEventListener('keydown', event => {
    if (!recorder) return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') return stopRecording()
    if (event.repeat || event.metaKey || event.isComposing) return
    const modifiers = [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift'].filter(Boolean)
    const key = punctuation[event.code] || event.code?.replace(/^(Key|Digit)/, '') || event.key.toUpperCase()
    if (!modifiers.length || (!punctuation[event.code] && !/^(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(key))) return
    stopRecording()
    queueGlobalSettingsPatch({ boardShortcut: [...modifiers, key].join('+') }, true)
  }, true)
  view.addEventListener('focusout', event => { if (event.target === recorder) stopRecording() })

  view.addEventListener('click', (e) => {
    const botShareAction = e.target.closest?.('[data-bot-share-action]')
    if (botShareAction) {
      void runBotShareAction(view, botShareAction.getAttribute('data-bot-share-action'), botShareAction.getAttribute('data-bot-share-id'))
      return
    }
    const action = e.target.closest?.('[data-board-shortcut]')
    if (action) {
      const recording = recorder === action
      stopRecording()
      if (action.dataset.boardShortcut === 'record') {
        if (recording) return
        recorder = action
        recorder.focus()
        recorder.textContent = '按键...'
        recorder.setAttribute('aria-pressed', 'true')
      } else queueGlobalSettingsPatch({ boardShortcut: action.dataset.boardShortcut === 'clear' ? '' : 'Alt+B' }, true)
      return
    }
    if (e.target.closest?.('[data-settings-back]')) {
      setSettingsOpen(false)
      return
    }
    if (e.target.closest?.('[data-settings-reset]')) {
      void resetGlobalSettings()
      return
    }
    const presetBtn = e.target.closest?.('[data-settings-preset]')
    if (presetBtn) {
      const preset = TPS_PRESETS[presetBtn.dataset.settingsPreset]
      if (preset) {
        queueGlobalSettingsPatch(preset.values, true)
        syncSettingsDomInPlace(true)
      }
      return
    }
    const segBtn = e.target.closest?.('[data-settings-seg]')
    if (segBtn) {
      const field = segBtn.dataset.settingsSeg
      const value = Number(segBtn.dataset.value)
      if (field && Number.isFinite(value)) {
        queueGlobalSettingsPatch({ [field]: value }, true)
      }
      return
    }
    const layoutBtn = e.target.closest?.('[data-settings-layout]')
    if (layoutBtn) {
      void handleResetWindowLayout(layoutBtn.dataset.settingsLayout)
    }
  })

  const onFieldChange = (e, immediate) => {
    const visitorLabel = e.target.closest?.('[data-bot-share-label]')
    if (visitorLabel) {
      state.botShare.label = String(visitorLabel.value).slice(0, 128)
      return
    }
    const slider = e.target.closest?.('[data-settings-preview-slider]')
    if (slider) {
      state.settingsPreviewTps = Math.max(0, Math.min(600, Math.round(Number(slider.value) || 0)))
      syncSettingsDomInPlace(false)
      return
    }
    const input = e.target.closest?.('[data-settings-field]')
    if (!input) return
    const field = input.dataset.settingsField
    if (!field) return
    if (field === 'botSharePublicOrigin') {
      if (immediate) queueGlobalSettingsPatch({ [field]: String(input.value).trim().slice(0, 500) }, true)
      return
    }
    if (input.type === 'select-one') {
      if (e.type === 'change') queueGlobalSettingsPatch({ [field]: field === 'boardOceanFps' ? +input.value : input.value }, true)
      return
    }
    if (input.type === 'checkbox') {
      queueGlobalSettingsPatch({ [field]: input.checked }, true)
      return
    }
    const raw = input.value
    if (raw === '' || raw === '-') return
    const num = Number(raw)
    if (!Number.isFinite(num)) return
    const range = SETTINGS_NUMERIC_RANGES[field]
    if (!range) return
    queueGlobalSettingsPatch({ [field]: Math.round(num) }, immediate)
    if (immediate) syncSettingsDomInPlace(true)
  }

  view.addEventListener('input', (e) => onFieldChange(e, false))
  view.addEventListener('change', (e) => onFieldChange(e, true))
  view.addEventListener('focusout', (e) => {
    const input = e.target.closest?.('[data-settings-field]')
    if (input && input.type !== 'checkbox') {
      onFieldChange(e, true)
      syncSettingsDomInPlace(true)
    }
  })
}

function setActiveTab(tab) {
  if (tab === 'settings') {
    setSettingsOpen(true, { syncHost: true })
    return
  }
  const prevTab = state.activeTab
  if (prevTab === 'guard' && tab !== 'guard') for (const agent of GUARD_AGENTS) void flushGuardRule(agent)
  state.lastNonSettingsTab = tab
  if (state.settingsOpen) {
    setSettingsOpen(false, { syncHost: true, targetTab: tab, skipTabRender: true })
  }
  clearTpsTicker()
  state.activeTab = tab
  if (tab !== 'guard') clearGuardTicker()
  const { memBtn: memNav, mcpBtn: mcpNav, settingsBtn } = ensurePrimaryNavTabs()
  const memView = tab === 'memory' ? ensureMemoryViewContainer() : ($('[data-memory-view="1"]') || $('[data-memory-view]'))
  const mcpView = tab === 'mcp' ? ensureMcpViewContainer() : ($('[data-mcp-view="1"]') || $('[data-mcp-view]'))
  document.querySelectorAll('.tab-btn').forEach(btn => {
    const active = getBtnTabKey(btn) === tab
    btn.classList?.toggle?.('active', active)
    btn.setAttribute?.('aria-selected', String(active))
  })
  if (memNav) {
    const memActive = tab === 'memory'
    memNav.classList?.toggle?.('active', memActive)
    memNav.setAttribute?.('aria-selected', String(memActive))
  }
  if (mcpNav) {
    const mcpActive = tab === 'mcp'
    mcpNav.classList?.toggle?.('active', mcpActive)
    mcpNav.setAttribute?.('aria-selected', String(mcpActive))
  }
  if (settingsBtn) {
    settingsBtn.classList?.remove?.('active')
    settingsBtn.setAttribute?.('aria-selected', 'false')
    settingsBtn.setAttribute?.('aria-pressed', 'false')
  }
  document.querySelectorAll('.tab-panel').forEach(panel => {
    const isMemPanel = panel.dataset?.memoryView === '1'
    const isMcpPanel = panel.dataset?.mcpView === '1'
    const active = isMemPanel
      ? tab === 'memory'
      : isMcpPanel
        ? tab === 'mcp'
        : panel.id === `tab-${tab}`
    panel.classList?.toggle?.('active', active)
    if (isMemPanel || isMcpPanel) panel.classList?.toggle?.('hidden', !active)
  })
  if (memView) {
    const memActive = tab === 'memory'
    memView.classList?.toggle?.('active', memActive)
    memView.classList?.toggle?.('hidden', !memActive)
  }
  if (mcpView) {
    const mcpActive = tab === 'mcp'
    mcpView.classList?.toggle?.('active', mcpActive)
    mcpView.classList?.toggle?.('hidden', !mcpActive)
  }
  if (tab === 'guard') void fetchGuard()
  if (tab === 'memory') {
    renderMemoryTab()
    const lastScan = state.memoryState?.summary?.lastScanAt
    if (lastScan == null || Date.now() - lastScan >= state.globalSettings.memoryScanIntervalSec * 1000) {
      void fetchMemoryState(false)
    }
  }
  if (tab === 'mcp') {
    renderMcpHubTab()
    if (!state.mcpHubState || state.mcpHubState.lastScanAt === null) {
      void fetchMcpHubState(false)
    }
  }
  const mainScroll = $('.main-scroll')
  if (mainScroll) mainScroll.scrollTop = 0
  if (tab === 'routing') renderRoutingTab()
  if (tab === 'orchestration') renderInjections()
  syncTpsTicker()
}

let openingBoard = false
function bindEvents() {
  ensureGuardTogglePlacement()
  const { memBtn: memNavBtn, mcpBtn: mcpNavBtn, settingsBtn: settingsNavBtn } = ensurePrimaryNavTabs()
  const existingMemoryView = ensureMemoryViewContainer()
  if (existingMemoryView) bindMemoryView(existingMemoryView)
  const existingMcpView = ensureMcpViewContainer()
  if (existingMcpView) bindMcpView(existingMcpView)
  const existingSettingsView = ensureSettingsViewContainer()
  if (existingSettingsView) bindSettingsView(existingSettingsView)

  // Tabs
  const bindTabButton = (btn) => {
    if (!btn || btn.dataset?.tabBound === '1') return
    if (btn.dataset) btn.dataset.tabBound = '1'
    btn.addEventListener?.('click', (e) => {
      const targetTab = getBtnTabKey(btn)
      if (!targetTab) return
      if (targetTab === 'settings') {
        e?.stopPropagation?.()
        setActiveTab('settings')
        return
      }
      setActiveTab(targetTab)
    })
  }
  document.querySelectorAll('.tab-btn').forEach(bindTabButton)
  bindTabButton(memNavBtn)
  bindTabButton(mcpNavBtn)
  bindTabButton(settingsNavBtn)

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && state.settingsOpen) {
        e.preventDefault?.()
        setSettingsOpen(false)
      }
    })
    document.addEventListener('visibilitychange', () => {
      setWindowVisible(document.visibilityState !== 'hidden')
    })
  }

  // Top Agent Routes Detected Banner
  $('#btn-apply-detected-routes').addEventListener('click', () => {
    void handleLoadAgentRoutesFile(true)
  })
  $('#btn-dismiss-detected-routes').addEventListener('click', () => {
    state.pendingAgentRoutes = null
    renderAgentRoutesBanner()
  })

  // Global deep-link, settings toggle & compact button delegation (stopPropagation prevents card drawer toggle)
  $('#app').addEventListener('click', (e) => {
    const boardBtn = e.target.closest?.('[data-action="open-board"]')
    if (boardBtn) {
      e.stopPropagation?.()
      if (openingBoard) return
      openingBoard = true
      boardBtn.disabled = true
      void orca.plugin.request('board.openWindow', {}).catch(() => showToast('暂时无法打开全局看板', 'warn')).finally(() => {
        openingBoard = false
        boardBtn.disabled = false
      })
      return
    }
    const settingsBtn = e.target.closest?.('[data-action="toggle-settings"]')
    if (settingsBtn) {
      e.stopPropagation?.()
      setSettingsOpen(!state.settingsOpen)
      return
    }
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
          res.ok ? `已复制 ${copyText}，点击会话标题跳转后粘贴回车即可执行压缩` : `剪贴板复制失败，请手动输入 ${copyText}`,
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
      void saveConfig({ agentRoutesIngestMode: mode }, `Agent 路由写回监听已切换为「${label}」`, { preserveRoutingDraft: true })
    })
  })

  bindInjections()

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

  const sortButtons = document.querySelectorAll('[data-session-sort]')
  for (const button of sortButtons) {
    button.addEventListener('click', () => {
      state.query.sortBy = button.dataset.sessionSort
      state.query.page = 0
      for (const option of sortButtons) option.setAttribute('aria-pressed', String(option === button))
      void fetchLedger()
    })
  }

  // Overview clicks (memory capsule + KPI quick filter + legend filter)
  $('#global-overview').addEventListener('click', (e) => {
    if (e.target.closest?.('[data-action="open-board"]')) return
    if (e.target.closest?.('[data-overview-memory-capsule]')) {
      setActiveTab('memory')
      return
    }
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
        showToast(`已实时校准 ${nextCat.agents.length} 个客户端 · ${modelCount} 个模型`, 'ok')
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
    const newId = `custom-${Date.now().toString(36)}`
    state.draftConfig.routingRules.push({
      id: newId,
      icon: 'target',
      taskName: '新任务类型',
      taskDesc: '',
      primary: {
        agent: firstAgent?.id || 'codex',
        model: defaultModel?.id || 'gpt-6.2-sol',
        effort: defaultModel && effortValues(defaultModel).length ? (defaultModel.defaultEffort || '') : ''
      },
      fallbacks: [],
      enabled: true
    })
    state.expandedRouteIds.add(newId)
    state.knownRouteIds.add(newId)
    state.routingDirty = true
    renderRoutingTab()
    const cards = Array.from($('#routing-list')?.querySelectorAll?.('.rule-card[data-rule-idx]') || [])
    const newCard = cards.find(c => c.dataset?.ruleId === newId) || cards.at(-1)
    if (newCard) {
      if (typeof newCard.scrollIntoView === 'function') newCard.scrollIntoView({ block: 'nearest' })
      const nameInput = newCard.querySelector?.('input[data-rule-field="taskName"]')
      if (nameInput && typeof nameInput.focus === 'function') nameInput.focus()
    }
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
    showToast(res.ok ? '已复制路由 JSON 到剪贴板' : '复制失败，请手动选中文本框复制', res.ok ? 'ok' : 'err')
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
    showToast(res.ok ? '已再次复制分析提示词' : '复制失败，请展开原文手动复制', res.ok ? 'ok' : 'err')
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

  $('#btn-save-routing').addEventListener('click', () => {
    void saveConfig({}, '模型路由已保存')
  })

  // Delegation on routing matrix inputs (primary + fallbacks)
  const onRuleEdit = (e) => {
    const card = e.target.closest?.('[data-rule-idx]')
    if (!card || !state.draftConfig) return
    const idx = Number(card.dataset.ruleIdx)
    const rule = state.draftConfig.routingRules[idx]
    if (!rule) return

    const targetField = e.target.dataset?.targetField
    if (targetField) {
      if (e.type !== 'change') return
      const block = e.target.closest?.('[data-target-slot]')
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
            target.effort = effortValues(defModel).length ? (defModel.defaultEffort || '') : ''
          } else {
            target.model = ''
            target.effort = ''
          }
        }
        updateBlockSelectsInPlace(block, target, 'agent')
        updateRuleCardSummaryInPlace(card, rule)
        updateUnmatchedIndicators()
        if (wasUnmatched) {
          void saveConfig({}, '已补全未匹配客户端并实时保存')
        } else {
          state.routingDirty = true
          $('#routing-dirty-dot')?.classList.remove('hidden')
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
        if (modelObj && (!target.effort || !effortValues(modelObj).includes(target.effort))) {
          target.effort = effortValues(modelObj).length ? (modelObj.defaultEffort || '') : ''
        }
        updateBlockSelectsInPlace(block, target, 'model')
        updateRuleCardSummaryInPlace(card, rule)
        updateUnmatchedIndicators()
        if (wasUnmatched) {
          void saveConfig({}, '已补全未匹配模型并实时保存')
        } else {
          state.routingDirty = true
          $('#routing-dirty-dot')?.classList.remove('hidden')
        }
        return
      }

      if (targetField === 'effort') {
        target.effort = e.target.value
        state.routingDirty = true
        updateRuleCardSummaryInPlace(card, rule)
        $('#routing-dirty-dot')?.classList.remove('hidden')
        return
      }
    }

    const field = e.target.dataset?.ruleField
    if (!field) return
    if (field === 'enabled') {
      if (e.type !== 'change') return
      rule.enabled = e.target.checked
      updateRuleCardSummaryInPlace(card, rule)
    } else if (field === 'icon') {
      if (e.type !== 'change' && e.type !== 'input') return
      rule.icon = e.target.value
      updateRuleCardSummaryInPlace(card, rule)
    } else {
      if (e.type !== 'input') return
      rule[field] = e.target.value
      if (field === 'taskName') updateRuleCardSummaryInPlace(card, rule)
    }

    state.routingDirty = true
    $('#routing-dirty-dot')?.classList.remove('hidden')
  }

  const routingList = $('#routing-list')
  $('#tab-routing').addEventListener('click', event => {
    if (event.target.closest?.('[data-action="align-live-routes"]')) alignLiveRoutes()
  })
  routingList.addEventListener('input', onRuleEdit)
  routingList.addEventListener('change', onRuleEdit)
  routingList.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return
    const toggleSummary = e.target.closest?.('[data-toggle-rule]')
    if (!toggleSummary || e.target !== toggleSummary) return
    e.preventDefault()
    toggleRuleAccordion(toggleSummary)
  })
  routingList.addEventListener('click', (e) => {
    if (!state.draftConfig) return
    const delRuleBtn = e.target.closest?.('[data-del-rule]')
    if (delRuleBtn) {
      const idx = Number(delRuleBtn.dataset.delRule)
      const removed = state.draftConfig.routingRules.splice(idx, 1)[0]
      if (removed?.id) {
        state.expandedRouteIds.delete(removed.id)
        state.knownRouteIds.delete(removed.id)
      }
      state.routingDirty = true
      renderRoutingTab()
      return
    }
    const addFbBtn = e.target.closest?.('[data-add-fallback]')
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
        effort: defModel && effortValues(defModel).length ? (defModel.defaultEffort || '') : ''
      })
      state.routingDirty = true
      renderRoutingTab()
      return
    }
    const delFbBtn = e.target.closest?.('[data-del-fallback]')
    if (delFbBtn) {
      const [rIdxStr, fIdxStr] = delFbBtn.dataset.delFallback.split(':')
      const rule = state.draftConfig.routingRules[Number(rIdxStr)]
      if (!rule || !Array.isArray(rule.fallbacks)) return
      rule.fallbacks.splice(Number(fIdxStr), 1)
      state.routingDirty = true
      renderRoutingTab()
      return
    }
    const toggleSummary = e.target.closest?.('[data-toggle-rule]')
    if (toggleSummary && !e.target.closest?.('.toggle, input, select, button')) {
      toggleRuleAccordion(toggleSummary)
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
    } catch (err) { showToast(`保存自动压缩开关失败: ${err?.message || err}`, 'err') }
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
      state.globalSettings.guardShowWaiting = saved.guardShowWaiting
      state.settingsDraft.guardShowWaiting = saved.guardShowWaiting
      if (state.settingsOpen) syncSettingsDomInPlace(false)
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

  orca.plugin.on('dispatch.changed', scheduleReload)
  orca.plugin.on('guard.changed', scheduleReload)
  orca.plugin.on('state', (payload) => {
    if (payload?.globalSettings) {
      mergeGlobalSettings(payload.globalSettings, payload.globalSettingsRevision)
    }
    if (payload?.memorySummary) {
      state.memorySummary = payload.memorySummary
      if (state.memoryState) {
        state.memoryState = { ...state.memoryState, summary: payload.memorySummary }
      }
      renderTabBadges()
      refreshOverviewMemoryCapsule()
      if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
    }
    if (payload?.mcpHubSummary) {
      state.mcpHubSummary = payload.mcpHubSummary
      if (state.mcpHubState) {
        state.mcpHubState = { ...state.mcpHubState, summary: payload.mcpHubSummary }
      }
      renderTabBadges()
      if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
    }
  })
  orca.plugin.on('memory.changed', (nextState) => {
    if (!nextState || typeof nextState !== 'object') return
    state.memoryState = nextState
    if (nextState.summary) state.memorySummary = nextState.summary
    renderTabBadges()
    refreshOverviewMemoryCapsule()
    if (state.activeTab === 'memory' && !state.settingsOpen) renderMemoryTab()
  })
  orca.plugin.on('mcpHub.changed', (nextState) => {
    if (!nextState || typeof nextState !== 'object') return
    state.mcpHubState = nextState
    if (nextState.summary) state.mcpHubSummary = nextState.summary
    renderTabBadges()
    if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
  })
  orca.plugin.on('botShare.changed', (nextState) => {
    if (!nextState || typeof nextState !== 'object') return
    botShareStatusSeq++
    state.botShare.status = nextState
    if (state.botShare.link && nextState.visitors?.some(visitor => visitor.id === state.botShare.link.id && visitor.revokedAt != null)) state.botShare.link = null
    if (state.settingsOpen) renderBotShareStatusInto()
  })
  orca.plugin.on('settings.changed', (payload) => {
    if (payload?.globalSettings) {
      mergeGlobalSettings(payload.globalSettings, payload.globalSettingsRevision)
    }
    if (payload?.mcpHubSummary) {
      state.mcpHubSummary = payload.mcpHubSummary
      if (state.mcpHubState) {
        state.mcpHubState = { ...state.mcpHubState, summary: payload.mcpHubSummary }
      }
      renderTabBadges()
      if (state.activeTab === 'mcp' && !state.settingsOpen) renderMcpHubTab()
    }
  })
  orca.plugin.on('ui', (payload) => {
    if (!payload || typeof payload !== 'object') return
    if (payload.event === 'settings-toggle') {
      setSettingsOpen(Boolean(payload.open))
    } else if (payload.event === 'visibility') {
      setWindowVisible(Boolean(payload.visible))
    }
  })
  orca.plugin.on('dispatch.config.changed', (cfg) => {
    cfg = normalizeConfigForClient(cfg)
    mergeGuardRules(cfg.compactRulesByAgent, cfg.guardConfigRevision)
    state.config = cfg
    state.configHydrated = true
    if (typeof cfg.guardShowWaiting === 'boolean' && !state.settingsDirtyFields.guardShowWaiting) {
      state.globalSettings.guardShowWaiting = cfg.guardShowWaiting
      state.settingsDraft.guardShowWaiting = cfg.guardShowWaiting
      if (state.settingsOpen) syncSettingsDomInPlace(false)
    }
    if (!state.routingDirty) {
      state.draftConfig = structuredClone(cfg)
      renderRoutingTab()
    }
    renderInjections()
    renderIngestModePref()
    renderGuardTab()
  })
  orca.plugin.on('dispatch.botSync.changed', status => {
    state.botSync = status
    renderInjections()
  })
  orca.plugin.on('dispatch.refresh.requested', () => {
    void Promise.all([
      fetchLedger(),
      fetchGuard(),
      ...(state.activeTab === 'memory' ? [fetchMemoryState(true)] : []),
      ...(state.activeTab === 'mcp' ? [fetchMcpHubState(true)] : [])
    ])
    showToast('已触发增量扫描刷新', 'ok')
  })
  orca.plugin.on('dispatch.routes.updated', (result) => {
    applyRoutesImportResult(result, '已更新编排路由')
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

  orca.on('theme', lockDarkTheme)
}

function lockDarkTheme() {
  if (typeof document !== 'undefined' && document.documentElement && document.documentElement.classList) {
    document.documentElement.classList.add('dark')
    document.documentElement.classList.remove('light')
  }
}

async function boot() {
  lockDarkTheme()
  applyLowPowerClass()
  window.addEventListener('pagehide', clearGuardTicker)
  window.addEventListener('pagehide', clearTpsTicker)
  window.addEventListener('pageshow', event => {
    if (event.persisted) {
      if (state.activeTab === 'guard') void fetchGuard()
      syncTpsTicker()
    }
  })
  initFilterOptions()
  bindEvents()
  subscribeWorker()
  await Promise.all([
    orca.plugin.request('settings.get').then(res => {
      if (res?.globalSettings) mergeGlobalSettings(res.globalSettings, res.globalSettingsRevision, { skipRefetch: true })
      if (res?.mcpHubSummary) {
        state.mcpHubSummary = res.mcpHubSummary
        renderTabBadges()
      }
    }).catch(() => {}),
    fetchConfigAndModels(),
    fetchLedger(),
    fetchGuard(),
    fetchMemoryState(false),
    fetchMcpHubState(false),
    orca.plugin.request('dispatch.botSync.get').then(status => {
      state.botSync ??= status
      renderInjections()
    }).catch(() => {})
  ])
}

lockDarkTheme()
void boot()
