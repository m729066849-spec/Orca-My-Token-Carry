import {
  atom, Badge, Button, Callout, Card, Collapsible, EmptyState, Grid, Heading, Input, plugin,
  read, Row, Select, set, Spinner, Stack, Switch, Tab, Tabs, Text, Textarea, update, type PanelContext
} from 'orca'
import {
  breakerModes, configDefaults, limits, models, taskCategories, wasteCategories,
  type DispatchConfig, type LedgerPage, type LedgerQuery, type SessionRow
} from './protocol'

const tabs = ['overview', 'sessions', 'settings'] as const
type TabId = typeof tabs[number]
type Draft = Omit<DispatchConfig, 'maxTurnsThreshold' | 'maxContextTokensThreshold'> & {
  maxTurnsThreshold: string
  maxContextTokensThreshold: string
}

const tab = atom<TabId>('dispatch.tab', 'overview', { persist: 'storage' })
const filters = atom<LedgerQuery>({})
const page = atom<LedgerPage | null>(null)
const error = atom('')
const draft = atom<Draft | null>(null)
const dirty = atom(false)
const saving = atom(false)
const saved = atom(false)
const handoff = atom<Record<string, { text: string; copied: boolean }>>({})
let requestVersion = 0

const wasteLabels: Record<NonNullable<SessionRow['wasteCategory']>, string> = {
  C_SNOWBALL: 'C类超长', A_PAID_SCOUT: 'A类盲搜', B_LARGE_IO: 'B类大输出',
  E_EFFICIENT: 'E类高效', FREE_POOL: '免费池'
}
const modeLabels: Record<DispatchConfig['circuitBreakerMode'], string> = {
  'soft-handoff': '软交接', 'hard-deny': '阻止继续编排', 'warn-only': '仅显示预警'
}
const number = new Intl.NumberFormat('zh-CN')
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })

async function loadLedger(clear = false): Promise<void> {
  const selection = read(tab)
  const version = ++requestVersion
  if (selection === 'settings') return
  if (clear) set(page, null)
  try {
    const query = read(filters)
    const nextPage = await plugin.request('dispatch.get', {
      view: selection === 'overview' ? 'alerts' : 'all', page: query.page ?? 0,
      ...(selection === 'sessions' && query.wasteCategory ? { wasteCategory: query.wasteCategory } : {}),
      ...(selection === 'sessions' && query.taskCategory ? { taskCategory: query.taskCategory } : {})
    })
    if (version === requestVersion) set(page, nextPage)
  } catch {
    if (version === requestVersion) set(error, '账单读取失败，请刷新重试')
  }
}

function asDraft(value: DispatchConfig): Draft {
  return {
    ...value, maxTurnsThreshold: String(value.maxTurnsThreshold),
    maxContextTokensThreshold: String(value.maxContextTokensThreshold)
  }
}

function receiveConfig(value: DispatchConfig): void {
  if (!read(dirty)) set(draft, asDraft(value))
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(plugin.on('dispatch.changed', () => loadLedger()))
  ctx.subscriptions.push(plugin.on('dispatch.config.changed', receiveConfig))
  void plugin.request('dispatch.config.get').then(receiveConfig).catch(() => set(error, '配置读取失败，请重试'))
  void loadLedger()
}

async function switchTab(value: string): Promise<void> {
  const next = tabs.find(id => id === value)
  if (!next) return
  set(tab, next)
  update(filters, current => ({ ...current, page: 0 }))
  set(error, '')
  await loadLedger(true)
}

async function changeFilter(value: LedgerQuery): Promise<void> {
  set(filters, { ...read(filters), ...value, page: 0 })
  set(error, '')
  await loadLedger(true)
}

async function refresh(): Promise<void> {
  set(error, '')
  try {
    await plugin.request('dispatch.refresh')
    await loadLedger()
  } catch {
    set(error, '刷新失败，请重试')
  }
}

async function copyHandoff(key: string): Promise<void> {
  set(error, '')
  try {
    const result = await plugin.request('dispatch.handoff', { key, copy: true })
    update(handoff, current => ({ ...current, [key]: result }))
  } catch {
    set(error, '生成交接指令失败，请刷新账单后重试')
  }
}

function changeDraft(part: Partial<Draft>): void {
  update(draft, current => current && { ...current, ...part })
  set(dirty, true)
  set(saved, false)
}

function restoreDefaults(): void {
  changeDraft(asDraft(configDefaults))
  set(error, '')
}

function validInteger(value: string, range: { min: number; max: number }): boolean {
  return /^\d+$/.test(value) && Number(value) >= range.min && Number(value) <= range.max
}

async function save(): Promise<void> {
  const current = read(draft)
  if (!current || read(saving) || !validInteger(current.maxTurnsThreshold, limits.turns) ||
    !validInteger(current.maxContextTokensThreshold, limits.context)) return
  set(saving, true)
  set(error, '')
  try {
    const result = await plugin.request('dispatch.config.save', {
      config: { ...current, maxTurnsThreshold: Number(current.maxTurnsThreshold), maxContextTokensThreshold: Number(current.maxContextTokensThreshold) }
    })
    set(dirty, false)
    receiveConfig(result)
    set(saved, true)
  } catch {
    set(error, '配置保存失败，请重试')
  } finally {
    set(saving, false)
  }
}

function tokens(value: number | null): string {
  return value === null ? '—' : number.format(value)
}

function Stats({ value }: { value: LedgerPage['summary'] }) {
  return (
    <Grid minItemWidth="xs" gap="sm">
      <Card title="总工作量">
        <Text weight="semibold">{tokens(value.totalTokens)} Token</Text>
        <Text muted size="xs">{tokens(value.sessionCount)} 个会话</Text>
      </Card>
      <Card title="订阅池占比">
        <Text weight="semibold">{percent.format(value.subscriptionShare)}</Text>
        <Text muted size="xs">{tokens(value.subscriptionTokens)} Token</Text>
      </Card>
      <Card title="保守可省额度">
        <Text weight="semibold">{tokens(value.conservativeSavingsTokens)} Token</Text>
        <Text muted size="xs">A 类会话订阅池工作量的 25% 估算</Text>
      </Card>
    </Grid>
  )
}

function Diagnostics({ row }: { row: SessionRow }) {
  return (
    <Row wrap gap="xs">
      {row.waterline === 'over' && <Badge tone="danger">超限</Badge>}
      {row.waterline === 'near' && <Badge tone="warning">临近红线</Badge>}
      {row.wasteCategory && <Badge tone={row.wasteCategory === 'FREE_POOL' ? 'success' : 'neutral'}>{wasteLabels[row.wasteCategory]}</Badge>}
      <Badge tone="neutral">{row.taskCategory}</Badge>
    </Row>
  )
}

function SessionDetails({ row }: { row: SessionRow }) {
  return (
    <Stack gap="xs">
      <Text size="sm">{row.agent} · {row.model ?? '模型未知'} · {row.estimatedTurns ? '约 ' : ''}{row.turns} 轮</Text>
      <Text size="xs" muted>上下文 {tokens(row.currentContext)} · 峰值 {tokens(row.peakContext)} · 工作量 {tokens(row.totalTokens)} Token</Text>
      {row.toolOutputBytes > 0 && <Text size="xs" muted>工具输出 {number.format(row.toolOutputBytes)} B</Text>}
      <Diagnostics row={row} />
    </Stack>
  )
}

function AlertRow({ row }: { row: SessionRow }) {
  const copy = read(handoff)[row.key]
  return (
    <Collapsible title={row.workspace} description={`${row.waterline === 'over' ? '超限' : '临近红线'} · ${row.turns} 轮 · ${tokens(row.currentContext)} 上下文`}>
      <Stack gap="sm">
        <SessionDetails row={row} />
        <Button icon="copy" onPress={() => copyHandoff(row.key)}>复制切分交接指令</Button>
        {copy && <Stack gap="xs">
          <Text size="xs" tone={copy.copied ? 'success' : 'warning'}>{copy.copied ? '已复制 10 行指令' : '剪贴板不可用，可从下方手动复制'}</Text>
          <Textarea label="切分交接指令" value={copy.text} rows={10} />
        </Stack>}
      </Stack>
    </Collapsible>
  )
}

function Pagination({ value }: { value: LedgerPage }) {
  const pages = Math.ceil(value.totalMatches / value.pageSize)
  if (pages < 2) return null
  async function go(to: number): Promise<void> {
    update(filters, current => ({ ...current, page: to }))
    await loadLedger(true)
  }
  return (
    <Row align="center" justify="between" gap="sm">
      <Button variant="ghost" disabled={value.page === 0} onPress={() => go(value.page - 1)}>上一页</Button>
      <Text muted size="xs">第 {value.page + 1} / {pages} 页</Text>
      <Button variant="ghost" icon="next" disabled={value.page + 1 >= pages} onPress={() => go(value.page + 1)}>下一页</Button>
    </Row>
  )
}

function Overview({ value }: { value: LedgerPage }) {
  return (
    <Stack gap="md">
      <Stats value={value.summary} />
      <Row wrap justify="between" align="center">
        <Heading level={3}>切分预警</Heading>
        <Row gap="xs">
          <Badge tone="danger">{value.summary.overCount} 超限</Badge>
          <Badge tone="warning">{value.summary.nearCount} 临近</Badge>
        </Row>
      </Row>
      {value.sessions.length
        ? value.sessions.map(row => <AlertRow key={row.key} row={row} />)
        : <EmptyState icon="gauge" title={value.summary.sessionCount ? '暂无临近或超限会话' : '暂无会话账单'} />}
      <Pagination value={value} />
    </Stack>
  )
}

function SessionFilters() {
  const query = read(filters)
  return (
    <Grid minItemWidth="sm" gap="sm">
      <Select label="归因类别" value={query.wasteCategory ?? 'all'}
        options={[{ value: 'all', label: '全部' }, ...wasteCategories.map(value => ({ value, label: wasteLabels[value] }))]}
        onChange={value => changeFilter({ wasteCategory: wasteCategories.find(category => category === value) })} />
      <Select label="任务类型" value={query.taskCategory ?? 'all'}
        options={[{ value: 'all', label: '全部' }, ...taskCategories.map(value => ({ value, label: value }))]}
        onChange={value => changeFilter({ taskCategory: taskCategories.find(category => category === value) })} />
    </Grid>
  )
}

function SettingsForm() {
  const current = read(draft)
  if (!current) return <Spinner label="读取配置" />
  const busy = read(saving)
  const invalidTurns = !validInteger(current.maxTurnsThreshold, limits.turns)
  const invalidContext = !validInteger(current.maxContextTokensThreshold, limits.context)
  return (
    <Stack gap="md">
      <Switch label="开启编排注入" disabled={busy} checked={current.enablePromptInjection}
        onChange={enablePromptInjection => changeDraft({ enablePromptInjection })} />
      <Switch label="开启启动注入" disabled={busy || !current.enablePromptInjection} checked={current.injectOnLaunch}
        onChange={injectOnLaunch => changeDraft({ injectOnLaunch })} />
      <Select label="Codex 默认模型" disabled={busy} value={current.defaultCodexModel}
        options={models.map(value => ({ value, label: value === 'keep' ? '保持启动模型' : value }))}
        onChange={value => changeDraft({ defaultCodexModel: models.find(model => model === value) ?? configDefaults.defaultCodexModel })} />
      <Select label="超限拦截模式" disabled={busy} value={current.circuitBreakerMode}
        options={breakerModes.map(value => ({ value, label: modeLabels[value] }))}
        onChange={value => changeDraft({ circuitBreakerMode: breakerModes.find(mode => mode === value) ?? configDefaults.circuitBreakerMode })} />
      <Grid minItemWidth="xs" gap="sm">
        <Input label="轮数阈值" disabled={busy} value={current.maxTurnsThreshold} invalid={invalidTurns} maxLength={3}
          onChange={maxTurnsThreshold => changeDraft({ maxTurnsThreshold })} />
        <Input label="上下文 Token 阈值" disabled={busy} value={current.maxContextTokensThreshold} invalid={invalidContext} maxLength={7}
          onChange={maxContextTokensThreshold => changeDraft({ maxContextTokensThreshold })} />
      </Grid>
      {(invalidTurns || invalidContext) && <Text tone="danger" size="xs">轮数范围 5–500，上下文范围 20,000–1,000,000。请填写整数。</Text>}
      <Textarea label="编排注入提示词" disabled={busy} value={current.orchestrationPromptRule} rows={8} maxLength={limits.prompt}
        onChange={orchestrationPromptRule => changeDraft({ orchestrationPromptRule })} />
      <Row wrap gap="sm">
        <Button icon="check" disabled={busy || !read(dirty) || invalidTurns || invalidContext} onPress={save}>保存热生效</Button>
        <Button variant="ghost" disabled={busy} onPress={restoreDefaults}>恢复默认</Button>
      </Row>
      {read(saved) && <Text tone="success" size="xs">配置已保存并生效</Text>}
    </Stack>
  )
}

export default function Panel() {
  const value = read(page)
  const currentTab = read(tab)
  const message = read(error)
  return (
    <Stack gap="sm">
      {currentTab !== 'settings' && <Row justify="between" align="center" gap="sm">
        <Text muted size="xs">{value?.scanning ? '正在读取更新的会话' : '会话 Token 账单'}</Text>
        <Button icon="refresh" variant="ghost" size="sm" onPress={refresh}>刷新</Button>
      </Row>}
      {message && <Callout tone="danger">{message}</Callout>}
      <Tabs label="调度台视图" value={currentTab} onChange={switchTab}>
        <Tab value="overview" label="止血雷达 & 账单总览" icon="gauge">
          {currentTab === 'overview' && (value ? <Overview value={value} /> : <Spinner label="读取账单" />)}
        </Tab>
        <Tab value="sessions" label="全量会话分类明细" icon="file-text">
          {currentTab === 'sessions' && <Stack gap="md">
            <SessionFilters />
            {value ? (value.sessions.length
              ? value.sessions.map(row => <Card key={row.key} title={row.workspace}><SessionDetails row={row} /></Card>)
              : <EmptyState title="没有匹配的会话" />) : <Spinner label="读取会话" />}
            {value && <Pagination value={value} />}
          </Stack>}
        </Tab>
        <Tab value="settings" label="Hook 热注入 & 熔断配置" icon="settings">
          {currentTab === 'settings' && <SettingsForm />}
        </Tab>
      </Tabs>
    </Stack>
  )
}
