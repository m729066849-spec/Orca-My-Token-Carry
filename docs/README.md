# omtc v0.5.4

omtc 是面向 Orca 的独立悬浮窗插件（沿用 `token-dispatch-console` 插件 ID 与既有配置），点击右下角状态栏 `omtc` 胶囊即可单实例 Toggle 独立悬浮窗。页面通过本机 `127.0.0.1` 回环 HTTP + SSE 驱动，全面对齐 Orca `.dark` 视觉体系且零外部网络依赖。

## v0.5.4 核心升级

- 总览与压缩页显示有效输出 TPS，总览支持按有效 TPS 排序。详情展示最新一跳、P50 / P90、净推理时间与已剥离的工具执行时间。
- 有效 TPS 以有效跳的输出 Token 总数除以净推理时间，包含首 Token 等待时间，剥离工具执行和跨轮闲置。Claude 与 Codex 使用毫秒级日志时刻，Antigravity 使用秒级工具步估算。Codex 同一会话的多份 rollout 按合并后的 Token 与时间重算。
- Antigravity 按固定目录层级查找会话日志。有活跃或未到安全点的运行中会话时每 2 秒扫描，否则每 30 秒扫描。

## v0.5.3 核心升级

- 总览会话卡、详情抽屉和压缩水位卡显示单会话累计 Token，分别列出缓存命中、新输入和模型输出。Claude 的缓存写入计入新输入，Codex 的推理 Token 计入模型输出。只有历史总量时，界面显示总量并提示缺少明细。
- Claude 的合成回复、全零用量和侧链记录不会覆盖当前上下文。Codex 的重复用量记录保留当前水位，计数器回退和同会话多份独立 rollout 按段累计。Claude 续写复制的同目录前缀在全局用量中按消息去重，每条会话仍展示自己的完整生命周期用量。
- `/compact` 和 Antigravity 的检查点会回落当前单次窗口，累计用量继续保留。压缩门禁使用当前单次窗口与轮次。
- 总览支持按最近活跃、总用量最高或当前水位排列。筛选后的全部会话先排序再分页，切换时回到第一页。

## v0.5.2 核心升级

- Claude 普通 Chat 和 Bot Chat 均直发 `/compact`。解析到 `system/compact_boundary` 后，当前上下文水位立即回落到 `postTokens`，缺省时归零。

## v0.5.1 核心升级

- 顶栏第二页签更名为**压缩**。三端独立开关与预设支持 1–60 分钟静默等待，Antigravity、Codex、Claude 默认分别等待 **3、5、3 分钟**。超出上下文或轮数阈值后，只有工具调用全部配对、助手已收口且会话持续静默到期，才会自动下发或提醒。水位榜实时显示已静默时长和剩余时间。
- Codex 开启静默门禁时进入**智能让位**，撤销 omtc 托管的原生阈值，保留外部值。关闭静默门禁后，总闸、Codex 单端规则与原生同步均开启时恢复托管阈值。

## v0.5.0 核心升级

1. **Orca `.dark` 原生视觉对齐与 `480×820` 默认视口**：
   - 默认宽高升级为 **480×820 DIP**，最小高度夹紧 **520 DIP**，引入 `heightVersion: 3` 一次性迁移：历史未手动拉高的 `v0`（`<= 640 DIP`）与 `v2`（`<= 780 DIP`）配置自动升级为 `480×820`，已手动拉伸（`resizedByUser: true`）的自定义高度保留不变并将宽度统一收敛为 `480 DIP`。
   - 原生 36 DIP 标题栏（`OmtcHostWindow`）采用 `#101010`（`--app-canvas`）背景与 `#212121` 1px 底边线，左侧使用 GDI 绘制 16×16 DIP 线性终端矢量图标（`>_`）与 `#f0f0f0` 品牌名、6 DIP 圆角 `#262626` 版本胶囊，右侧 4 颗中性矢量控制按钮（刷新 / 置顶 / 缩小 / 关闭）；悬浮窗与 `/shim.js` 锁定暗色主题。
   - Web UI 全量采用 Orca `.dark` Token（`#0a0a0a` 背景、`#171717` 卡片、`#262626` 次级表面、`rgba(255, 255, 255, 0.071)` 细边框）及四级圆角（`10px / 8px / 6px / 2px`），并将窄屏断点收敛至 `@media (max-width: 439px)`，使 `480×820` 默认视口完整呈现桌面栅格且 `375×820` 保持零横向溢出。
2. **零 Emoji 全矢量图标体系与历史存储兼容**：
   - 状态栏胶囊、原生标题栏、`panel.html`、`panel-ui.js` 与 `protocol.ts` 全部移除 Emoji 与装饰符号，统一使用单色 `14×14` Lucide 线性 `<svg>` 与 `6px` 圆形 `.status-dot`。
   - 路由页支持历史 `storage.json` 中携带旧 Emoji 的 `routes[*].icon` 与 `taskName` 的只读展示清洗与图标映射（不篡改磁盘原有配置，展开编辑时提供纯 ASCII 图标选择）。
3. **路由页手风琴精简交互**：
   - 路由列表默认全折叠为紧凑单行摘要（矢量图标、纯文本任务名、主路由 `agent · model · effort` 单行标签与免费/Flash 状态点、`+N` 备选数量徽标、行内启停开关与展开箭头）；点击摘要行或使用 `Enter` / `Space` 展开主备选精细编辑区。
   - 新增路由自动展开并滚动聚焦至名称输入框；编辑摘要字段原地刷新不整表重建；SSE 推送配置或模型更新期间完整保留 `expandedRouteIds` 展开态与输入焦点选区。

## 核心业务能力（完整保留）

1. **独立悬浮窗（单实例 Toggle · 无边框紧凑卡 · 坐标与置顶记忆）**：
   - 点击右下角状态栏胶囊（`dispatch.toggleFloating`）单实例显隐独立悬浮窗，保留 `dispatch.refresh` 独立刷新命令；支持系统盘定位 Edge、按 SHA-256 缓存 PowerShell/C# 控制器程序集、拖动移动、上下边缘拉伸及显示器工作区校正。
2. **内容占用剖析与全视图会话深链**：
   - 只读增量扫描本机 Claude、Codex 与 Antigravity 会话日志并合并 Orca 实时会话态；按 6 档深度画像（含巨型重刷雪球与重刷倍率、短轮巨载）、10 类研发任务场景与 7 类会话内部内容占用深度解剖，提取每场会话 Top 5 单次最高占用项并支持智能深链直达。
3. **模型路由与编排注入**：
   - 路由页配置主路由和多级备选并展示 Orca 内核模型同步状态；编排页独立管理 Bot（`~/.orca/bots/*/SOUL.md` 托管块）与 Harness（`agent.prompt.before` 与 `omtc-orchestration` MCP）注入开关与正文。
4. **跨机导出导入与 Agent 深度分析闭环**：
   - 导出抽屉预取 `omcz-routes.v1`（自动剥离模型路由组前缀），支持同步保存或一键复制；导入支持文件选择/文本粘贴与三层智能匹配并标红空选未匹配项；一键生成脱敏会话摘要 `~/.orca/omcz-session-digest.json` 与提示词并监听 `~/.orca/omcz-agent-routes.json`。
5. **自动与手动压缩（三端独立规则）**：
   - 分别为 Antigravity、Codex、Claude 保存规则：默认为 **160k / 35轮、200k / 50轮、240k / 50轮**（轮次触发需当前上下文 ≥50k，默认冷却 180 秒 / 8 轮）。
   - 总闸暂停全部自动动作与提醒，保留三端规则。Manifest 版本为 `0.5.4`，沿用原有 `contributes` 与 9 项权限以支持免重授权热更新。

## 隔离夹具与开发校验

隔离布局夹具可运行 `node test/guard-ui-server.mjs`，在打印的回环地址以 `480×820` 和 `375×820` 视口检查总览排序、三处累计用量、静默倒计时、预设保存和 Codex 智能让位。夹具状态保存在内存中。

```powershell
node --check src/panel-ui.js
node --check mcp/omtc-orchestration.mjs
node --check test/guard-ui-server.mjs
orca plugin types .
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```
