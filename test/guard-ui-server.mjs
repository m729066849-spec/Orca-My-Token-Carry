// Isolated, in-memory HTTP fixture for reproducible floating-card UI checks.
// Run: node test/guard-ui-server.mjs; open the printed loopback URL at 480x820.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { DEFAULT_COMPACT_RULES_BY_AGENT } from '../src/compact-rules.ts'
import { defaultPrompts, defaultRoutingRules, normalizeInjections } from '../src/orchestration.mjs'

const config = {
  autoCompactEnabled: true, guardShowWaiting: false, syncCodexAutoCompactLimit: true,
  maxContextTokens: 800000, maxTurnsInterval: 200, compactCommand: '/compact',
  agentRoutesIngestMode: 'auto', routingRules: defaultRoutingRules,
  ...normalizeInjections(undefined, undefined, defaultPrompts),
  compactRulesByAgent: structuredClone(DEFAULT_COMPACT_RULES_BY_AGENT), guardConfigRevision: 1
}
const calls = []
const clients = new Set()
let revision = 1
const lastAgentReplyAt = Date.now() - 12_000
function emit(name, value) {
  for (const client of clients) client.write(`event: ${name}\ndata: ${JSON.stringify(value)}\n\n`)
}
function botSyncStatus() {
  return { syncedBots: config.botInjection.enabled ? 3 : 0, totalBots: 3, watching: true, lastError: null }
}
function guard() {
  const codex = config.compactRulesByAgent.codex
  const requested = codex.syncNativeConfig
  const managesCodex = config.autoCompactEnabled && codex.enabled && requested
  const yielded = managesCodex && codex.idleGateEnabled
  const nativeEnabled = managesCodex && !codex.idleGateEnabled
  const onlineSessions = Object.entries(config.compactRulesByAgent).map(([agent, effectiveRule], index) => {
    const currentContext = 120_000 + index * 10_000
    const cachedInputTokens = 36_000_000 - index * 8_000_000
    const freshInputTokens = 14_000_000 + index * 2_000_000
    const totalOutputTokens = 2_000_000 + index * 500_000
    const totalInputTokens = cachedInputTokens + freshInputTokens
    const waterlineRatio = currentContext / effectiveRule.maxContextTokens
    const tpsOutputTokens = 440 + index * 170
    const effectiveTps = tpsOutputTokens / 10
    const activeHopStartedAt = agent === 'codex' ? lastAgentReplyAt : null
    return {
      key: agent + ':fixture', sessionId: 'fixture', orcaSessionId: agent, agent, title: '真实归属规则水位示例 · ' + agent,
      workspace: '隔离UI夹具', liveKind: 'chat', liveState: 'working', isActivelyRunning: true, running: true,
      currentContext, peakContext: 170_000, updatedAt: lastAgentReplyAt + (index === 1 ? 3 : index),
      totalInputTokens, totalTokens: totalInputTokens + totalOutputTokens,
      cachedInputTokens, freshInputTokens, totalOutputTokens, hasTokenBreakdown: true,
      effectiveTps, tpsOutputTokens, tpsHopCount: 4, netLlmDurationMs: 10_000,
      lastHopTps: effectiveTps + 2, lastHopAt: lastAgentReplyAt, hopP50Tps: effectiveTps - 4, hopP90Tps: effectiveTps + 8,
      strippedToolDurationMs: 3800, tpsPrecision: agent === 'antigravity' ? 'estimated' : 'measured',
      activeHopStartedAt, activeHopIndex: activeHopStartedAt === null ? null : 5,
      turns: 10, toolSteps: 2, effectiveRule, ruleAgent: agent, depthTier: 'deep_long', taskCategory: 'code_research',
      dominantOccupancy: 'prompt_system', occupancyBreakdown: [], topConsumers: [], refetchMultiplier: Math.round(totalInputTokens / 170_000),
      effectiveGuardEnabled: config.autoCompactEnabled && effectiveRule.enabled, waterlineRatio,
      waterlineTone: waterlineRatio >= 0.75 ? 'warning' : 'success', needsCompact: false,
      idleMs: 0, idleRequiredMs: effectiveRule.idleGateMinutes * 60_000, idleGateEnabled: effectiveRule.idleGateEnabled,
      compactStatus: 'waterline_ok', compactCapability: agent === 'codex' && nativeEnabled ? 'engine_native_auto' : 'auto_supported'
    }
  })
  const agy = onlineSessions[0]
  const idleMs = Date.now() - lastAgentReplyAt
  if (agy.effectiveGuardEnabled && agy.idleGateEnabled && idleMs < agy.idleRequiredMs) {
    onlineSessions.push({ ...agy, key: 'antigravity:idle', title: '超限会话静默倒计时', liveState: 'done', isActivelyRunning: false,
      currentContext: agy.effectiveRule.maxContextTokens + 40_000, waterlineRatio: 1.25, waterlineTone: 'danger', needsCompact: true,
      compactStatus: 'waiting_idle', idleBlockedReason: 'waiting_idle', idleMs, lastAgentReplyAt })
  }
  return { config, compactRulesByAgent: config.compactRulesByAgent, guardConfigRevision: revision,
    codexEngineSync: { requested, enabled: nativeEnabled, synced: nativeEnabled, configuredLimit: nativeEnabled ? codex.maxContextTokens : null, ...(yielded ? { yielded: true } : {}),
      configPath: 'C:/Users/这是一段很长的用户目录名称/包含长路径和中文的隔离布局验证/.codex/config.toml' },
    onlineSessions, hiddenIdleCount: 3, waitingCount: 0, compactDailyStat: { day: '2026-12-17', autoOk: 2, manualRemind: 0 }, compactLogs: [], scanning: false }
}
function request(name, input) {
  calls.push({ name, input })
  if (name === 'dispatch.config.get') return config
  if (name === 'guard.getState') return guard()
  if (name === 'dispatch.get') {
    const rows = guard().onlineSessions.filter(row => row.sessionId === 'fixture' && row.key !== 'antigravity:idle')
    const search = (input?.search ?? '').trim().toLowerCase()
    const sessions = rows.filter(row =>
      (!input?.depthTier || row.depthTier === input.depthTier) &&
      (!input?.taskCategory || row.taskCategory === input.taskCategory) &&
      (!input?.dominantOccupancy || row.dominantOccupancy === input.dominantOccupancy) &&
      (!search || [row.title, row.workspace, row.agent].some(value => value.toLowerCase().includes(search))))
    sessions.sort((left, right) => {
      const byRecent = right.updatedAt - left.updatedAt
      const byTotal = right.totalTokens - left.totalTokens
      if (input?.sortBy === 'effective_tps') return (right.effectiveTps ?? -1) - (left.effectiveTps ?? -1) || byTotal || byRecent
      if (input?.sortBy === 'current_context') return right.currentContext - left.currentContext || byTotal || byRecent
      return input?.sortBy === 'total_tokens' ? byTotal || byRecent : byRecent
    })
    const pageSize = 24
    const summary = { sessionCount: rows.length, onlineCount: rows.length, overThresholdCount: 0,
      totalTokens: rows.reduce((total, row) => total + row.totalTokens, 0), globalOccupancy: [], depthCounts: { deep_long: rows.length } }
    return { sessions, totalMatches: sessions.length, page: 0, pageSize, scanning: false, summary }
  }
  if (name === 'kernel.getModels') return { agents: [], syncedAt: Date.now(), source: 'fixture', syncing: false }
  if (name === 'dispatch.botSync.get') return botSyncStatus()
  if (name === 'dispatch.injections.patch') {
    for (const key of ['botInjection', 'harnessInjection']) Object.assign(config[key], input[key])
    emit('dispatch.config.changed', config)
    emit('dispatch.botSync.changed', botSyncStatus())
    return config
  }
  if (name === 'guard.rules.patch' || name === 'guard.rules.reset') {
    if (input.expectedRevision !== undefined && input.expectedRevision !== revision) throw Object.assign(new Error('revision conflict'), { code: 'revision_conflict' })
    Object.assign(config.compactRulesByAgent[input.agent], name.endsWith('reset') ? DEFAULT_COMPACT_RULES_BY_AGENT[input.agent] : input.patch)
    config.guardConfigRevision = ++revision
    emit('dispatch.config.changed', config)
    emit('guard.changed', { revision })
    return { agent: input.agent, rule: config.compactRulesByAgent[input.agent], compactRulesByAgent: config.compactRulesByAgent, guardConfigRevision: revision, mutationId: input.mutationId, codexEngineSync: guard().codexEngineSync }
  }
  if (name === 'guard.setEnabled') { config.autoCompactEnabled = input.enabled; return { autoCompactEnabled: input.enabled } }
  if (name === 'guard.preferences.patch') { config.guardShowWaiting = input.guardShowWaiting; return { guardShowWaiting: config.guardShowWaiting } }
  if (name === 'dispatch.config.save') {
    if (input?.config?.compactCommand !== undefined) config.compactCommand = input.config.compactCommand
    if (input?.config?.agentRoutesIngestMode !== undefined) config.agentRoutesIngestMode = input.config.agentRoutesIngestMode
    if (Array.isArray(input?.config?.routingRules)) config.routingRules = structuredClone(input.config.routingRules)
    emit('dispatch.config.changed', config)
    return config
  }
  return { ok: true }
}
const shim = `if (document.documentElement && document.documentElement.classList) { document.documentElement.classList.add('dark'); document.documentElement.classList.remove('light'); }\nconst events = new EventSource('/events'); const handlers = new Map(); window.orca = {plugin:{async request(name,input){const r=await fetch('/rpc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name,input})});const v=await r.json();if(v.error)throw Object.assign(new Error(v.error.message),{code:v.error.code});return v.output},on(name,fn){if(!handlers.has(name)){handlers.set(name,new Set());events.addEventListener(name,e=>{for(const h of handlers.get(name))h(JSON.parse(e.data))})}handlers.get(name).add(fn);return{dispose(){handlers.get(name).delete(fn)}}}},on(){}}; window.guardFixture = {async calls(){return (await fetch('/calls')).json()}, emitStorm(){return fetch('/storm',{method:'POST'})}};`
const server = createServer(async (req, res) => {
  try {
    const path = new URL(req.url, 'http://localhost').pathname
    if (path === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write(': ready\n\n'); clients.add(res); res.on('close', () => clients.delete(res)); return
    }
    if (path === '/calls') { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(calls)); return }
    if (path === '/storm') { emit('guard.changed', { revision }); emit('dispatch.config.changed', config); res.end('{}'); return }
    if (path === '/rpc') {
      let body = ''; for await (const chunk of req) body += chunk
      const { name, input } = JSON.parse(body)
      res.setHeader('content-type', 'application/json')
      try { res.end(JSON.stringify({ output: request(name, input) })) }
      catch (error) { res.end(JSON.stringify({ error: { message: error.message, code: error.code } })) }
      return
    }
    if (path === '/fixture.js') { res.setHeader('content-type', 'text/javascript'); res.end(shim); return }
    const asset = path === '/' ? 'panel.html' : path.slice(1)
    if (!['panel.html', 'panel-ui.js', 'panel.css'].includes(asset)) { res.writeHead(404).end(); return }
    let body = await readFile(new URL('../src/' + asset, import.meta.url), 'utf8')
    if (asset === 'panel.html') body = body.replace('<script type="module"', '<script src="/fixture.js"></script><script type="module"')
    res.setHeader('content-type', asset.endsWith('.html') ? 'text/html' : asset.endsWith('.css') ? 'text/css' : 'text/javascript')
    res.end(body)
  } catch (error) { res.writeHead(500).end(error.message) }
})
server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/`))
process.on('SIGINT', () => { for (const client of clients) client.end(); server.close(); })
