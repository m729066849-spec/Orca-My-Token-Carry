import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { configDefaults, type DispatchConfig, type LedgerPage, type SessionRow } from './protocol'

const local: SessionRow = {
  key: 'codex:local', agent: 'codex', workspace: '账单工作区', model: 'gpt-6.2-sol', turns: 12,
  estimatedTurns: false, currentContext: 45000, peakContext: 70000, totalTokens: 180000,
  toolOutputBytes: 0, billing: 'subscription', taskCategory: '后端/协议', wasteCategory: 'E_EFFICIENT',
  waterline: 'healthy', updatedAt: 1
}
const overLimit: SessionRow = {
  ...local, key: 'codex:over', workspace: '超限工作区', turns: 48, currentContext: 172000,
  peakContext: 190000, totalTokens: 4200000, wasteCategory: 'C_SNOWBALL', waterline: 'over'
}
const free: SessionRow = {
  ...local, key: 'claude:free', agent: 'claude', workspace: '界面原型', model: 'deepseek-v4.1-flash-1017',
  billing: 'free', taskCategory: '前端/UI', wasteCategory: 'FREE_POOL'
}

function hostFor(sessions: SessionRow[] = [], initialConfig: DispatchConfig = configDefaults) {
  let config = initialConfig
  const copied: string[] = []
  const saves: DispatchConfig[] = []
  const totalTokens = sessions.reduce((total, row) => total + row.totalTokens, 0)
  const subscriptionTokens = sessions.filter(row => row.billing === 'subscription').reduce((total, row) => total + row.totalTokens, 0)
  const summary: LedgerPage['summary'] = {
    sessionCount: sessions.length, totalTokens, subscriptionTokens, subscriptionShare: totalTokens ? subscriptionTokens / totalTokens : 0,
    conservativeSavingsTokens: 0, overCount: sessions.filter(row => row.waterline === 'over').length,
    nearCount: sessions.filter(row => row.waterline === 'near').length
  }
  const host = mockHost({
    requests: {
      'dispatch.config.get': () => config,
      'dispatch.config.save': input => {
        config = input.config
        saves.push(config)
        return config
      },
      'dispatch.get': input => {
        const found = sessions.filter(row => (input?.view !== 'alerts' || row.waterline !== 'healthy') &&
          (!input?.wasteCategory || row.wasteCategory === input.wasteCategory) && (!input?.taskCategory || row.taskCategory === input.taskCategory))
        return { summary, sessions: found, totalMatches: found.length, page: 0, pageSize: 20, scanning: false }
      },
      'dispatch.handoff': input => {
        if (input.copy) copied.push(input.key)
        return { text: '运行 /compact，然后使用 --chat new 或 new-chat。', copied: true }
      },
      'dispatch.refresh': () => ({ scanning: true })
    }
  })
  return { host, copied, saves }
}

async function finish(view: Awaited<ReturnType<typeof mount>>): Promise<void> {
  try {
    assert.deepEqual(view.errors, [])
    assert.deepEqual(view.refusals, [])
  } finally {
    await view.unmount()
  }
}

test('empty ledger shows its empty state', async () => {
  const view = await mount(panel, { host: hostFor().host })
  assert.ok(view.find({ text: '暂无会话账单' }))
  await finish(view)
})

test('healthy ledger switches tabs and combines filters without hiding overview alerts', async () => {
  const view = await mount(panel, { host: hostFor([local, free, overLimit]).host })
  assert.ok(view.find({ label: '总工作量' }))
  await view.select({ label: '调度台视图' }, 'sessions')
  assert.ok(view.find({ label: '账单工作区' }))
  assert.ok(view.find({ label: '界面原型' }))
  await view.select({ label: '归因类别' }, 'FREE_POOL')
  assert.equal(view.find({ label: '账单工作区' }), null)
  assert.ok(view.find({ label: '界面原型' }))
  await view.select({ label: '任务类型' }, '后端/协议')
  assert.ok(view.find({ text: '没有匹配的会话' }))
  await view.select({ label: '调度台视图' }, 'overview')
  assert.ok(view.find({ type: 'Collapsible' }))
  await finish(view)
})

test('danger rows expand and copy the selected handoff', async () => {
  const { host, copied } = hostFor([overLimit])
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: '1 超限' }))
  await view.toggle({ type: 'Collapsible' })
  await view.press({ text: '复制切分交接指令' })
  assert.deepEqual(copied, ['codex:over'])
  assert.ok(view.find({ text: '已复制 10 行指令' }))
  await finish(view)
})

test('hook settings edit, validate, save and restore defaults', async () => {
  const { host, saves } = hostFor([], { ...configDefaults, maxTurnsThreshold: 36 })
  const view = await mount(panel, { host })
  await view.select({ label: '调度台视图' }, 'settings')
  await view.toggle({ label: '开启启动注入' })
  await view.select({ label: '超限拦截模式' }, 'hard-deny')
  await view.select({ label: 'Codex 默认模型' }, 'gpt-6.1-sol')
  await view.type({ label: '轮数阈值' }, '4', { replace: true })
  assert.ok(view.find({ text: '轮数范围 5–500，上下文范围 20,000–1,000,000。请填写整数。' }))
  await view.type({ label: '轮数阈值' }, '45', { replace: true })
  await view.type({ label: '上下文 Token 阈值' }, '175000', { replace: true })
  await view.type({ label: '编排注入提示词' }, '验证后接力', { replace: true })
  await view.press({ text: '保存热生效' })
  assert.deepEqual(saves, [{
    ...configDefaults, injectOnLaunch: true, circuitBreakerMode: 'hard-deny', defaultCodexModel: 'gpt-6.1-sol',
    maxTurnsThreshold: 45, maxContextTokensThreshold: 175000, orchestrationPromptRule: '验证后接力'
  }])
  assert.ok(view.find({ text: '配置已保存并生效' }))
  await view.press({ text: '恢复默认' })
  await view.press({ text: '保存热生效' })
  assert.deepEqual(saves.at(-1), configDefaults)
  await finish(view)
})
