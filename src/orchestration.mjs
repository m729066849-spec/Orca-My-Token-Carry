export const RULE_MARKER = '【Orca 编排模型路由矩阵】'
export const HIGH_WATERMARK_REUSE_RULE = '高水位复用铁律：向已有 Worker 续发返工任务或向上下文 ≥150k 的会话派新任务前，先确认水位；高水位优先 /compact 或改派干净新会话，禁止在 300k+ 上下文上叠加无关新任务。'
export const INJECTION_SCOPES = ['bot_only', 'all']
export const DEFAULT_INJECTION_SCOPE = 'bot_only'

/** @param {unknown} raw */
export function normalizeInjectionScope(raw) {
  return raw === 'all' ? raw : DEFAULT_INJECTION_SCOPE
}

/** @param {unknown} scope @param {string} callerKind */
export function scopeAllowsCaller(scope, callerKind) {
  return normalizeInjectionScope(scope) === 'all' || callerKind === 'bot' || callerKind === 'bot_worker'
}

export const defaultStageFenceConfig = {
  playbookEnabled: true,
  workerFenceEnabled: true,
  selfCheckBoundary: 'static_only',
  banHeavyTests: true,
  banDeploy: true,
  banUnaskedPush: true,
  customRule: ''
}

export function normalizeStageFence(raw) {
  const config = record(raw) ?? {}
  const valueOrDefault = key => typeof config[key] === 'boolean' ? config[key] : defaultStageFenceConfig[key]
  const boundary = config.selfCheckBoundary
  return {
    playbookEnabled: valueOrDefault('playbookEnabled'),
    workerFenceEnabled: valueOrDefault('workerFenceEnabled'),
    selfCheckBoundary: boundary === 'code_only' || boundary === 'unit_15s' ? boundary : 'static_only',
    banHeavyTests: valueOrDefault('banHeavyTests'),
    banDeploy: valueOrDefault('banDeploy'),
    banUnaskedPush: valueOrDefault('banUnaskedPush'),
    customRule: typeof config.customRule === 'string' ? config.customRule.trim().slice(0, 4000) : ''
  }
}

/** @param {unknown[]} rules @param {any} [options] */
export function compileRoutingMatrix(rules, options) {
  if (options?.enforceLiveCatalog && options.catalog?.agents?.length) {
    const agents = options.catalog.agents
    const validLiveTarget = target => {
      const agent = agents.find(item => item.id === target.agent.trim())
      const model = agent?.models.find(item => item.id === target.model.trim())
      return model ? { ...target, agent: agent.id, model: model.id, liveModel: model } : null
    }
    const active = rules.map(migrateRoutingRule).filter(rule => rule?.enabled && rule.taskName).flatMap(rule => {
      const targets = [rule.primary, ...rule.fallbacks].map(validLiveTarget).filter(Boolean)
      if (!targets.length) return []
      return [{ ...rule, primary: targets[0], fallbacks: targets.slice(1) }]
    })
    if (!active.length) return ''
    const lines = [RULE_MARKER, '按任务类型分派 Worker，主路由不可用时按次级路由顺序尝试。']
    const args = target => {
      const efforts = target.liveModel.efforts
      const allowed = efforts.map(effort => typeof effort === 'string' ? effort : effort.value)
      const effort = target.effort.trim()
      const includeEffort = effort && allowed.length && allowed.includes(effort)
      return '--agent ' + target.agent.trim() + ' --model ' + target.model.trim() + (includeEffort ? ' --effort ' + effort : '')
    }
    for (const rule of active) {
      const desc = rule.taskDesc.trim() ? '（' + rule.taskDesc.trim() + '）' : ''
      const icon = rule.icon?.trim() ? rule.icon.trim() + ' ' : ''
      lines.push('- ' + icon + rule.taskName.trim() + desc)
      lines.push('  主路由: ' + args(rule.primary))
      rule.fallbacks.forEach((target, index) => {
        lines.push('  次级路由（备选' + (index + 1) + '）: ' + args(target))
      })
    }
    lines.push(HIGH_WATERMARK_REUSE_RULE)
    return lines.join('\n')
  }
  const valid = target => target.agent.trim() && target.model.trim()
  const active = rules.map(migrateRoutingRule).filter(rule => rule?.enabled && rule.taskName && valid(rule.primary))
  if (!active.length) return ''
  const lines = [RULE_MARKER, '按任务类型分派 Worker，主路由不可用时按次级路由顺序尝试。']
  const args = ({ agent, model, effort }) =>
    '--agent ' + agent.trim() + ' --model ' + model.trim() + (effort.trim() ? ' --effort ' + effort.trim() : '')
  for (const rule of active) {
    const desc = rule.taskDesc.trim() ? '（' + rule.taskDesc.trim() + '）' : ''
    const icon = rule.icon?.trim() ? rule.icon.trim() + ' ' : ''
    lines.push('- ' + icon + rule.taskName.trim() + desc)
    lines.push('  主路由: ' + args(rule.primary))
    rule.fallbacks.filter(valid).forEach((target, index) => {
      lines.push('  次级路由（备选' + (index + 1) + '）: ' + args(target))
    })
  }
  lines.push(HIGH_WATERMARK_REUSE_RULE)
  return lines.join('\n')
}

export function compileStagePlaybook(config) {
  if (!config.playbookEnabled) return ''
  return [
    '【Bot 编排流程】',
    '① 免费层只读探路，核对事实、边界与行号，交付可执行的手术单。',
    '② 主力按手术单纯编码，完成获准的自检后停手，交付改动和验证入口。',
    '③ 免费层独立运行测试或压测，过滤和汇总日志，报告失败与复现入口。',
    '④ 构建、发布和上线由独立阶段承接，取得明确授权后执行。'
  ].join('\n')
}

const selfCheck = {
  static_only: '只许跑 tsc --noEmit、node --check、git diff --check 等秒级静态检查。严禁运行测试套件、压测、启动常驻服务或打包。',
  unit_15s: '除秒级静态检查外，只许跑总时长不超过 15 秒的目标单测。严禁运行测试套件、压测、启动常驻服务或打包。',
  code_only: '只提交本棒代码改动，所有检查交给验证阶段。严禁自行运行检查、测试、启动服务或打包。'
}

export function compileWorkerFence(config) {
  if (!config.workerFenceEnabled) return ''
  return [
    '【Harness 编排职责】',
    '只执行明确分派的阶段和文件范围，完成本棒即停手，报告改动、证据与接棒点。',
    '编码棒自检（' + config.selfCheckBoundary + '）' + selfCheck[config.selfCheckBoundary],
    config.banHeavyTests && '重型测试、全量测试套件和压测由独立验证棒承接。',
    config.banDeploy && '严禁自行发布、部署或 SSH 上线。',
    config.banUnaskedPush && '未经用户明确要求，严禁推送分支或提交。',
    config.customRule
  ].filter(Boolean).join('\n')
}

export const PROMPT_BOX_MAX = 16000
export const defaultRelayPromptText = compileStagePlaybook(defaultStageFenceConfig)
export const defaultWorkerFencePromptText = compileWorkerFence(defaultStageFenceConfig)
export const defaultPrompts = {
  relayPrompt: { enabled: true, text: defaultRelayPromptText },
  workerFencePrompt: { enabled: true, text: defaultWorkerFencePromptText }
}

function normalizePromptBox(node, defaultText) {
  return {
    enabled: typeof node?.enabled === 'boolean' ? node.enabled : true,
    text: typeof node?.text === 'string' ? node.text.trim().slice(0, PROMPT_BOX_MAX) : defaultText
  }
}

export function normalizeInjections(bot, harness, legacy, legacyEnabled = true) {
  const box = (value, fallback) => ({
    enabled: typeof value?.enabled === 'boolean' ? value.enabled : fallback.enabled,
    text: (typeof value?.text === 'string' ? value.text : fallback.text).slice(0, PROMPT_BOX_MAX)
  })
  const migrated = (value, defaults) => {
    const normalized = box(value, defaults)
    return { ...normalized, enabled: legacyEnabled && normalized.enabled }
  }
  return {
    botInjection: { ...box(bot, migrated(legacy?.relayPrompt, defaultPrompts.relayPrompt)), includeRouting: bot?.includeRouting !== false },
    harnessInjection: box(harness, migrated(legacy?.workerFencePrompt, defaultPrompts.workerFencePrompt))
  }
}

export function normalizePrompts(raw, legacyFence, legacyNotes, defaultLegacyNotes = '') {
  const boxes = record(raw)
  const prototype = boxes && Object.getPrototypeOf(boxes)
  if (boxes && (prototype === Object.prototype || prototype === null) &&
      (Object.hasOwn(boxes, 'relayPrompt') || Object.hasOwn(boxes, 'workerFencePrompt'))) {
    return {
      relayPrompt: normalizePromptBox(boxes.relayPrompt, defaultRelayPromptText),
      workerFencePrompt: normalizePromptBox(boxes.workerFencePrompt, defaultWorkerFencePromptText)
    }
  }

  const fence = normalizeStageFence(legacyFence)
  const trimmedNotes = typeof legacyNotes === 'string' ? legacyNotes.trim() : ''
  const notes = trimmedNotes === defaultLegacyNotes.trim() ? '' : trimmedNotes
  const relay = [compileStagePlaybook(fence), notes].filter(Boolean).join('\n\n')
  const workerFence = compileWorkerFence({ ...fence, workerFenceEnabled: true })
  return {
    relayPrompt: { enabled: Boolean(relay), text: (relay || defaultRelayPromptText).slice(0, PROMPT_BOX_MAX) },
    workerFencePrompt: {
      enabled: fence.workerFenceEnabled !== false,
      text: (workerFence || defaultWorkerFencePromptText).slice(0, PROMPT_BOX_MAX)
    }
  }
}

export function compilePrompts(prompts, rules) {
  const matrix = compileRoutingMatrix(rules)
  const body = [
    prompts?.relayPrompt?.enabled && prompts.relayPrompt.text?.trim(),
    prompts?.workerFencePrompt?.enabled && prompts.workerFencePrompt.text?.trim()
  ].filter(Boolean).join('\n\n')
  return [matrix, body].filter(Boolean).join('\n\n')
}

export function compileOrchestrationPrompt(rules, fence, notes = '') {
  return compilePrompts(normalizePrompts(null, fence, notes), rules)
}

export const defaultRoutingRules = [
  {
    id: 'code-research',
    icon: '\u{1F50D}',
    taskName: '检索调研',
    taskDesc: '代码检索、架构探路与文件定位',
    primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' },
    fallbacks: [{ agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' }],
    enabled: true
  },
  {
    id: 'log-diag',
    icon: '\u{1F41B}',
    taskName: '日志排障',
    taskDesc: '线上排障、日志分析与根因定位',
    primary: { agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' },
    fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'medium' }],
    enabled: true
  },
  {
    id: 'script-chores',
    icon: '\u{1F6E0}\uFE0F',
    taskName: '脚本杂活',
    taskDesc: '轻脚本处理、格式转换与批处理杂活',
    primary: { agent: 'codex', model: 'kk-gpt/hy4flash-free', effort: '' },
    fallbacks: [{ agent: 'claude', model: 'kk-gpt/deepseek-v4.1-flash-1017', effort: '' }],
    enabled: true
  },
  {
    id: 'frontend-ui',
    icon: '\u{1F3A8}',
    taskName: '前端交互',
    taskDesc: '前端界面、视觉精修与交互组件开发',
    primary: { agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' },
    fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'backend-api',
    icon: '\u2699\uFE0F',
    taskName: '后端业务',
    taskDesc: '后端接口、核心业务与并发状态机',
    primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'protocol-db',
    icon: '\u{1F5C4}\uFE0F',
    taskName: '协议与数据库',
    taskDesc: '协议对接、采集逆向与数据库迁移',
    primary: { agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' },
    fallbacks: [{ agent: 'claude', model: 'kk-gpt/gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'deep-arch',
    icon: '\u{1F9E0}',
    taskName: '疑难架构攻坚',
    taskDesc: '高难度缺陷攻坚与核心架构演进',
    primary: { agent: 'codex', model: 'gpt-6.3-astra', effort: 'xhigh' },
    fallbacks: [{ agent: 'codex', model: 'gpt-6.2-sol', effort: 'high' }],
    enabled: true
  },
  {
    id: 'multimodal-review',
    icon: '\u{1F441}\uFE0F',
    taskName: '多模态与全局审校',
    taskDesc: '视觉审校、多模态核查与全局把关',
    primary: { agent: 'antigravity', model: 'gemini-4-carbon', effort: 'high' },
    fallbacks: [{ agent: 'antigravity', model: 'gemini-4-neon', effort: 'high' }],
    enabled: true
  }
]

function record(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null
}

function textField(value, maxLength) {
  return typeof value === 'string'
    ? value.replace(/<!--\s*omtc:[\s\S]*?(?:-->|$)|-->/gi, ' ').replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLength)
    : ''
}

function readRouteTarget(raw) {
  const target = {
    agent: textField(raw.agent, 48),
    model: textField(raw.model, 512),
    effort: textField(raw.effort, 32)
  }
  if (typeof raw.unmatchedAgent === 'string') target.unmatchedAgent = textField(raw.unmatchedAgent, 48)
  if (typeof raw.unmatchedModel === 'string') target.unmatchedModel = textField(raw.unmatchedModel, 512)
  return target
}

export function migrateRoutingRule(raw) {
  const rule = record(raw)
  if (!rule || typeof rule.taskName !== 'string') return null
  const primary = record(rule.primary) ?? rule
  const fallbacks = Array.isArray(rule.fallbacks) ? rule.fallbacks.flatMap(rawTarget => {
    const target = record(rawTarget)
    return target ? [readRouteTarget(target)] : []
  }) : []
  return {
    id: textField(rule.id, 64),
    ...(typeof rule.icon === 'string' ? { icon: textField(rule.icon, 8) } : {}),
    taskName: textField(rule.taskName, 48),
    taskDesc: textField(rule.taskDesc ?? rule.description, 120),
    primary: readRouteTarget(primary),
    fallbacks,
    enabled: typeof rule.enabled === 'boolean' ? rule.enabled : true
  }
}
