# orca My Token Cary (Omcz) v0.3.0

Omcz 是 Orca 右侧面板插件，沿用 `token-dispatch-console` 的插件 ID 和现有配置。

1. **📊 内容占用剖析**：只读增量扫描本机 Claude、Codex 与 Antigravity 会话日志并合并 Orca 实时会话态；按 6 档深度画像（含巨型重刷雪球与重刷倍率、短轮巨载）、10 类研发任务场景与 7 类会话内部内容占用（文件读取、搜索扫描、终端日志、大载荷、代码修改、思考回复、系统输入）深度解剖，并提取每场会话 Top 5 单次最高占用项。
2. **🧭 编排模型路由**：先从本机目录、Claude/Codex 配置、会话和持久缓存读取客户端与模型，再并发调用 Orca CLI 校准。每个任务可配置主路由和有序备选。规则保存后立即用于 `agent.prompt.before` 编排热注入，v0.2.0 的旧规则自动迁移。
3. **⚡ 自动压缩守卫**：监听 `agent.status.changed`，仅在活跃本机会话从 `working` 刚转入 `done` / `waiting` 空闲安全点且达到上下文或轮次红线（默认 150k 单轮上下文或 40 轮且上下文 ≥50k）时，自动通过 `terminal.sendText`（TUI 终端）或 `orca agent send`（Chat 会话）投递 `/compact`，内置 ≥8 轮且 ≥180 秒防死循环冷却锁，并支持面板一键手动触发与最近 20 条记录回溯。
4. **会话深链**：`dispatch.openSession` 优先定位已打开的终端。历史会话根据 `deepLinkHistoryMode` 恢复会话或仅打开 Orca 列出的所属工作区。
5. **跨机导入和 Agent 分析**：`routes.export` 输出去掉模型路由组的 `omcz-routes.v1`。导入依次匹配完整 ID、裸模型 ID 和规范模型名，有歧义的目标留待用户补全。`analysis.preparePrompt` 把统计摘要写入 `~/.orca/omcz-session-digest.json`。摘要用任务分类生成标题，包含分布、耗时和重刷数据。Agent 将分析路由写入同目录的 `omcz-agent-routes.json` 后，worker 按 `agentRoutesIngestMode` 自动应用或提示确认。

## 开发校验

```powershell
orca plugin types .
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
```
