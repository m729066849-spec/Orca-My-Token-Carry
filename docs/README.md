# orca My Token Cary (Omcz) v0.3.0

Omcz 是 Orca 右侧面板插件，沿用 `token-dispatch-console` 的插件 ID 和现有配置，遵循 Orca `--orca-*` 明暗主题变量且零外部网络依赖。

## 核心能力

1. **📊 内容占用剖析与全视图会话深链**：
   - 只读增量扫描本机 Claude、Codex 与 Antigravity 会话日志并合并 Orca 实时会话态；按 6 档深度画像（含巨型重刷雪球与重刷倍率、短轮巨载）、10 类研发任务场景与 7 类会话内部内容占用（文件读取、搜索扫描、终端日志、大载荷、代码修改、思考回复、系统输入）深度解剖，并提取每场会话 Top 5 单次最高占用项。
   - **全视图深度链路（`dispatch.openSession`）**：总览页 Top 高占/高重刷会话、内容剖析页卡片标题与详情抽屉顶部标题、以及守卫页运行中与历史高水位会话/压缩记录均可点击直达，支持通过面板开关切换历史会话动作（`直接恢复历史会话` vs `仅打开所属工作区`）并在抽屉/历史卡片上快速单次覆盖。
2. **🧭 双引擎内核同步与多级备选编排矩阵**：
   - 顶栏与路由页实时展示同步来源（`本地直读缓存` / `实时 CLI 校准`）与客户端/模型汇总；点击 `⚡ 同步内核模型` 并发校准并实时无闪烁刷新下拉选项。
   - 每个任务支持配置 `主路由` + 任意数量的 `次级路由（备选 1..N）`，底部可折叠实时预览 `agent.prompt.before` 热注入文本；v0.2.0 旧规则自动迁移。
3. **📤 跨机导出导入与未匹配红框空选校验**：
   - 导出抽屉预取 `omcz-routes.v1`（自动剥离模型路由组前缀），支持在用户点击手势内同步调用 `orca.files.saveAs` 保存或一键复制 JSON。
   - 导入支持文件选择或文本粘贴，后端依次按完整 ID、裸模型 ID、规范模型名三层智能匹配；无法匹配的客户端或模型保持空选并以红框及 `⚠ 含未匹配模型` 徽标高亮提醒，手动补全后立即消除红框并实时保存。
4. **🤖 Agent 深度分析闭环**：
   - 一键调用 `analysis.preparePrompt` 将会话聚合摘要写入 `~/.orca/omcz-session-digest.json` 并自动复制提示词（含隐藏 textarea 降级兜底）。
   - 支持切换写回监听模式（`监听到文件更新自动载入` / `顶部提示条确认后载入`），并可随时在抽屉或顶部提示条一键载入 `~/.orca/omcz-agent-routes.json`。
5. **⚡ 自动压缩守卫**：
   - 监听 `agent.status.changed`，仅在活跃本机会话从 `working` 刚转入 `done` / `waiting` 空闲安全点且达到上下文或轮次红线（默认 150k 单轮上下文或 40 轮且上下文 ≥50k）时，自动通过 `terminal.sendText`（TUI 终端）或 `orca agent send`（Chat 会话）投递 `/compact`，内置 ≥8 轮且 ≥180 秒防死循环冷却锁，并支持面板一键手动触发与最近 20 条记录回溯。

## 开发校验

```powershell
node --check src/panel-ui.js
orca plugin types .
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```
