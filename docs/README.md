# omtc v0.3.1

omtc 是 Orca 右侧面板插件，沿用 `token-dispatch-console` 的插件 ID 和现有配置，遵循 Orca `--orca-*` 明暗主题变量且零外部网络依赖。升级后需重新授权插件，Orca 才会同步新增的 `omtc-orchestration` MCP 服务。

## 核心能力

1. **📊 内容占用剖析与全视图会话深链**：
   - 极简 `omtc v0.3.1` 顶栏，总览、内容解剖（卡片与详情抽屉）、水位守卫三处会话行统一展示形态徽标（`🤖 Bot` / `已归档` / `💬 Chat` / `⌨️ CLI`）。
   - 只读增量扫描本机 Claude、Codex 与 Antigravity 会话日志并合并 Orca 实时会话态；按 6 档深度画像（含巨型重刷雪球与重刷倍率、短轮巨载）、10 类研发任务场景与 7 类会话内部内容占用（文件读取、搜索扫描、终端日志、大载荷、代码修改、思考回复、系统输入）深度解剖，并提取每场会话 Top 5 单次最高占用项。
   - 通过只读会话索引把磁盘上的 native ID 与 Orca 会话 ID 合并。点击深链按形态智能直达（`↗ 打开 Bot 对话` / `↗ 聚焦终端` / `↗ 打开所属窗口`），彻底拦截 `agent.resume` 弹出黑框 CLI。
2. **🧭 双引擎内核同步、多级路由矩阵与四棒防越界治理**：
   - 顶栏与路由页实时展示同步来源（`本地直读缓存` / `实时 CLI 校准`）与客户端/模型汇总；点击 `⚡ 同步内核模型` 并发校准并实时无闪烁刷新下拉选项。
   - 每个任务支持配置 `主路由` + 任意数量的 `次级路由（备选 1..N）`；v0.2.0 旧规则自动迁移。
   - 内置可视化「**⛓️ 长程四棒拆单 & Worker 防越界约束**」治理卡：展示 `🟢 全链路注入：MCP (Chat / Bot) + Hook (Terminal)` 状态胶囊、四棒接力流水条、3 档自检边界（`static_only` / `unit_15s` / `code_only`）、红线复选开关与自定义边界，勾改即刻热保存并联动底部完整预览，支持一键复制完整拆单防越界准则。
   - 路由矩阵、四棒拆单教案与 Worker 自检围栏通过终端提示词 Hook 与新增只读 `omtc-orchestration` MCP 服务全链路提供。MCP 命令优先通过 Orca 安装索引定位脚本，并兼容本机开发目录。
3. **📤 跨机导出导入与未匹配红框空选校验**：
   - 导出抽屉预取 `omcz-routes.v1`（自动剥离模型路由组前缀并完整携带 `stageFenceConfig`），支持在用户点击手势内同步调用 `orca.files.saveAs` 保存或一键复制 JSON。
   - 导入支持文件选择或文本粘贴，后端依次按完整 ID、裸模型 ID、规范模型名三层智能匹配并同步回刷 `stageFenceConfig`；无法匹配的客户端或模型保持空选并以红框及 `⚠ 含未匹配模型` 徽标高亮提醒，手动补全后立即消除红框并实时保存。
4. **🤖 Agent 深度分析闭环**：
   - 一键调用 `analysis.preparePrompt` 将会话聚合摘要写入 `~/.orca/omcz-session-digest.json` 并自动复制提示词（含隐藏 textarea 降级兜底）。
   - 支持切换写回监听模式（`监听到文件更新自动载入` / `顶部提示条确认后载入`），并可随时在抽屉或顶部提示条一键载入 `~/.orca/omcz-agent-routes.json`。
5. **⚡ 诚实易用的自动/手动压缩守卫**：
   - 活跃本机会话从 `working` 转入 `done` 或 `waiting` 且达到红线时触发自动守卫。TUI 终端与 Claude Chat/Bot 提供 **`🗜️ 立即压缩`**（运行中自动排队在本轮结束后压缩，手动无视冷却锁）；Codex / Antigravity / dsh 结构化 Chat 与 Bot 提供 **`📋 复制 /compact 并开窗`**（双兜底复制 `/compact` 并打开所属窗口，绝不伪装后台压缩成功）。
   - 默认红线为 150k 单轮上下文，或累计 40 轮且上下文达到 50k。自动触发使用 180 秒和 8 轮冷却，手动触发可直接提交。

## 开发校验

```powershell
node --check src/panel-ui.js
node --check mcp/omtc-orchestration.mjs
node --check src/orchestration.mjs
orca plugin types .
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```
