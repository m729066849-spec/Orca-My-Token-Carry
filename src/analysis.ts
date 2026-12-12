import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { LedgerSession } from './audit'
import {
  stripModelRouteGroupPrefix,
  taskCategoryMeta,
  type AnalysisPromptResult,
  type KernelCatalog,
  type Summary
} from './protocol'

export const routesFilePath = (home: string) => join(home, '.orca', 'omcz-agent-routes.json')

function safeIdentifier(value: string): string | null {
  if (/^(?:sk[-_]|gh[pousr]_|github_pat_|xox[baprs]-|akia|asia|eyj)/i.test(value)) return null
  return /^[a-z0-9][a-z0-9_.:[\]-]{0,127}$/i.test(value) ? value : null
}

function digestRow(row: LedgerSession) {
  const id = safeIdentifier(row.sessionId)
  const agent = safeIdentifier(row.agent)
  return {
    key: id && agent ? agent + ':' + id.toLowerCase() : null,
    // Transcript titles can be raw user prompts. Use a label from the audited task category.
    title: taskCategoryMeta[row.taskCategory].label,
    agent,
    model: row.model ? safeIdentifier(stripModelRouteGroupPrefix(row.model)) : null,
    turns: row.turns,
    toolCalls: row.toolCalls,
    durationMs: row.durationMs,
    peakContext: row.peakContext,
    totalTokens: row.totalTokens,
    refetchMultiplier: row.refetchMultiplier,
    toolOutputBytes: row.toolOutputBytes,
    taskCategory: row.taskCategory,
    statusHint: row.liveState ?? (row.running ? 'active' : 'historical_unverified')
  }
}

async function writeDigest(digestPath: string, digest: unknown): Promise<void> {
  const temporary = digestPath + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temporary, JSON.stringify(digest, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    await rename(temporary, digestPath)
  } finally {
    await rm(temporary, { force: true }).catch(() => {})
  }
}

export async function prepareAnalysisPrompt(
  home: string,
  ledger: LedgerSession[],
  summary: Summary,
  catalog: KernelCatalog
): Promise<AnalysisPromptResult> {
  const directory = join(home, '.orca')
  const pathForPrompt = (file: string) => file.replaceAll('\\', '/')
  const digestPath = pathForPrompt(join(directory, 'omcz-session-digest.json'))
  const routesTargetPath = pathForPrompt(routesFilePath(home))
  const topSessions = (score: (row: LedgerSession) => number) => [...ledger]
    .filter(row => score(row) > 0)
    .sort((a, b) => score(b) - score(a))
    .slice(0, 20)
    .map(digestRow)

  await mkdir(directory, { recursive: true })
  await writeDigest(digestPath, {
    format: 'omcz-session-digest.v1',
    summary,
    topRefetchSessions: topSessions(row => row.refetchMultiplier),
    topTokenSessions: topSessions(row => row.totalTokens)
  })

  const available = catalog.agents.map(agent => ({
    agent: agent.id,
    models: agent.models.map(model => ({
      id: model.id,
      bareId: stripModelRouteGroupPrefix(model.id),
      efforts: model.efforts.map(effort => effort.value),
      defaultEffort: model.defaultEffort ?? ''
    }))
  }))

  const prompt = [
    '分析本机 Orca 会话并生成适合这台机器的编排路由。',
    '聚合摘要：' + digestPath,
    '核查原始记录：`orca agent list --json`；`~/.claude/projects/**/*.jsonl` 按 message.id 去重；',
    '`~/.codex/sessions/**/*.jsonl` 的 input_tokens 已含 cached_input_tokens；',
    '`%APPDATA%/orca/agy-sessions/**/transcript.jsonl` 按 step_index 去重。',
    '从历史会话聚类出高频真实研发任务，用明确的 taskName 和 taskDesc 描述场景。',
    '剔除未完成、中止、报错和无有效产出的会话。查原始记录验证任务确已正常完成，statusHint 只用于筛选。',
    '按完成步数最少（轮次、工具调用）、端到端耗时最短、上下文重刷倍率最低、工具大日志浪费最低的顺序评价同类会话。',
    '为每类任务选最强 primary，以及 1–2 条可防拥堵或降低消耗、顺序明确的 fallbacks。',
    '本机目录中的 id 为原始模型 ID，bareId 为可导出的模型 ID。只选目录内的客户端、模型及支持的 effort。',
    JSON.stringify(available),
    '直接将 UTF-8 JSON 写入 ' + routesTargetPath + '。输出格式 omcz-routes.v1。',
    '按四棒划分候选任务：① 免费层只读探路并出手术单，② 主力纯编码并在获准自检后停手，③ 免费层运行测试或压测并摘要日志，④ 独立授权构建发布与上线。',
    '分别为只读调研、编码攻坚、验证洗日志和独立发布挑选主路由及备选。编码棒默认只运行秒级静态检查。',
    '顶层字段为 format 和 rules。每条规则包含 id、taskName、taskDesc、enabled、primary、fallbacks，可选 icon。',
    '每个路由目标包含 agent、model、effort。model 必须使用 bareId，去掉所有路由组前缀。',
    'JSON 只保留路由所需字段。请勿写入源代码、聊天正文、鉴权内容、环境变量或凭据。'
  ].join('\n')

  return { digestPath, routesTargetPath, prompt, sessionCount: summary.sessionCount }
}
