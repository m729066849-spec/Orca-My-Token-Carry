import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExternalConfigWarning } from './protocol'

export const EXTERNAL_CONFIG_INSPECT_TTL_MS = 300_000
export const LARGE_WINDOW_WARNING_THRESHOLD = 500_000

export type ExternalConfigPaths = {
  claudeSettings?: string
  magpieSettings?: string
  codexConfig?: string
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function parseWindow(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return Number(value)
  return undefined
}

function topLevelCodexLimit(text: string): number | undefined {
  let depth = 0
  let quote = ''
  let found: number | undefined
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const content = line.trim()
    if (depth === 0 && !quote) {
      if (content.startsWith('[')) break
      const match = /^(["\']?)model_auto_compact_token_limit\1\s*=\s*([0-9][0-9_]*)(?:\s*#.*)?$/.exec(content)
      if (match) found = Number(match[2].replace(/_/g, ''))
    }
    for (let index = 0; index < content.length; index++) {
      const char = content[index]
      if (quote) {
        if (char === '\\' && quote[0] === '"') index++
        else if (content.startsWith(quote, index)) { index += quote.length - 1; quote = '' }
      } else if (char === '#') break
      else if (char === '"' || char === "'") {
        const triple = char.repeat(3)
        quote = content.startsWith(triple, index) ? triple : char
        index += quote.length - 1
      } else if (char === '[') depth++
      else if (char === ']') depth--
    }
  }
  return found
}

export async function inspectLocalExternalConfig(paths: ExternalConfigPaths = {}, codexRuleLimit?: number | null): Promise<ExternalConfigWarning[]> {
  const warnings: ExternalConfigWarning[] = []
  const claudePath = paths.claudeSettings
  if (claudePath) {
    try {
      const data = record(JSON.parse(await readFile(claudePath, 'utf8')))
      const value = parseWindow(record(data.env).CLAUDE_CODE_AUTO_COMPACT_WINDOW)
      if (value !== undefined && value >= LARGE_WINDOW_WARNING_THRESHOLD) {
        warnings.push({
          id: 'local-claude-auto-compact-window',
          scope: 'local',
          source: '~/.claude/settings.json',
          value: String(value),
          detail: `Claude 引擎外部配置 CLAUDE_CODE_AUTO_COMPACT_WINDOW=${value}（≥500k），OMTC 已按 150k 绝对阈值独立兜底，未修改外部配置`
        })
      }
    } catch {}
  }
  if (paths.magpieSettings) {
    try {
      const data = record(JSON.parse(await readFile(paths.magpieSettings, 'utf8')))
      const compacts = record(data.modelCompacts)
      const high = Object.entries(compacts).flatMap(([model, raw]) => {
        const value = parseWindow(raw)
        return value !== undefined && value >= LARGE_WINDOW_WARNING_THRESHOLD ? [`${model}=${value}`] : []
      })
      if (high.length) {
        warnings.push({
          id: 'local-magpie-model-compacts',
          scope: 'local',
          source: '~/.config/magpie/settings.json',
          value: high.join(', '),
          detail: `Magpie modelCompacts 存在 1M 级窗口配置（${high.join(', ')}），OMTC 已按 150k 绝对阈值独立兜底，未修改外部配置`
        })
      }
    } catch {}
  }
  if (paths.codexConfig) {
    try {
      const limit = topLevelCodexLimit(await readFile(paths.codexConfig, 'utf8'))
      const expected = typeof codexRuleLimit === 'number' && codexRuleLimit > 0 ? codexRuleLimit : null
      if (limit === undefined) {
        warnings.push({
          id: 'local-codex-auto-compact-limit',
          scope: 'local',
          source: '~/.codex/config.toml',
          value: '未设置',
          detail: `Codex config.toml 未设置 model_auto_compact_token_limit（OMTC 常规线 ${expected ? Math.round(expected / 1000) + 'k' : '150k'} 独立兜底，未修改外部配置）`
        })
      } else if (limit >= LARGE_WINDOW_WARNING_THRESHOLD) {
        warnings.push({
          id: 'local-codex-auto-compact-limit',
          scope: 'local',
          source: '~/.codex/config.toml',
          value: String(limit),
          detail: `Codex config.toml model_auto_compact_token_limit=${limit}（≥500k），OMTC 已按绝对阈值独立兜底，未修改外部配置`
        })
      }
    } catch {}
  }
  return warnings
}

export async function inspectExternalCompactConfigs(options: {
  homeDir?: string
  claudeSettingsPath?: string
  magpieSettingsPath?: string
  codexConfigPath?: string
  codexRuleLimit?: number | null
  remoteClaudeWindows?: Map<string, number>
} = {}): Promise<ExternalConfigWarning[]> {
  const home = options.homeDir
  const paths: ExternalConfigPaths = {
    claudeSettings: options.claudeSettingsPath ?? (home ? join(home, '.claude', 'settings.json') : undefined),
    magpieSettings: options.magpieSettingsPath ?? (home ? join(home, '.config', 'magpie', 'settings.json') : undefined),
    codexConfig: options.codexConfigPath
  }
  const local = await inspectLocalExternalConfig(paths, options.codexRuleLimit)
  for (const [hostId, value] of options.remoteClaudeWindows ?? []) {
    if (!(value >= LARGE_WINDOW_WARNING_THRESHOLD)) continue
    local.push({
      id: `remote-claude-auto-compact-window:${hostId}`,
      scope: 'remote',
      source: `${hostId} ~/.claude/settings.json`,
      value: String(value),
      detail: `远端 ${hostId} CLAUDE_CODE_AUTO_COMPACT_WINDOW=${value}（≥500k），OMTC 已按 150k 绝对阈值独立兜底，未修改远端配置`
    })
  }
  return local
}

export function externalConfigFingerprint(warnings: ExternalConfigWarning[]): string {
  return warnings.map(item => `${item.id}:${item.value}`).sort().join('|')
}
