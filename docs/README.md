# omtc v0.3.7

omtc 是 Orca 独立悬浮窗插件（移除右侧边栏面板图标，沿用 `token-dispatch-console` 插件 ID 与既有配置），点击右下角状态栏 `⚡ omtc` 胶囊即可单实例 Toggle 独立悬浮窗。页面通过本机 `127.0.0.1` 回环 HTTP + SSE 驱动，遵循明暗主题变量且零外部网络依赖；升级后若能力或贡献项变更，按提示重新授权即可同步 `omtc-orchestration` MCP 服务。

## 核心能力

1. **🪟 独立悬浮窗（单实例 Toggle · 双形态响应式 · 坐标与置顶记忆）**：
   - 彻底移除 Orca 右侧边栏面板图标（`contributes.panels` 已清理），改为点击右下角状态栏胶囊（`dispatch.toggleFloating`）单实例显隐独立悬浮窗，保留 `dispatch.refresh` 独立刷新命令。
   - 悬浮窗切换和刷新命令立即返回，窗口启动和扫描在后台执行。Windows worker 可通过系统盘定位 Edge，启动期间胶囊显示进度，失败时写入插件日志并发送桌面通知。PowerShell 控制器复用按脚本 SHA-256 标识的 C# 程序集缓存。
   - 默认以 **`440×640` 贴边紧凑悬浮卡**启动并默认开启 **`📌 已置顶`**（置顶悬浮在主窗右下角，方便实时盯水位与路由）；顶栏内置 `#float-window-controls` 支持一键切换 **`📌 已置顶` / `📍 未置顶`** 与 **`⤢ 宽屏 (1020×700)` / `⤡ 紧凑 (440×640)`**，并展示 SSE 实时连接状态点。
   - 独立记忆紧凑与宽屏两套窗口坐标宽高（`compactBounds` / `wideBounds`）及 `topmost` 偏好并在重启后自动恢复；回环服务强制 `127.0.0.1` 绑定、256-bit 随机 Token 换 `HttpOnly; SameSite=Strict` 会话 Cookie 与同源校验，零跨站暴露。
2. **📊 内容占用剖析与全视图会话深链**：
   - `omtc v0.3.7` 顶栏与双形态自适应栅格（440px 下 2×2 KPI 卡零横向溢出，宽屏 1020px 下 980px 居中限宽舒展排版），总览、内容解剖（卡片与详情抽屉）、水位守卫三处会话行统一展示形态徽标（`🤖 Bot` / `已归档` / `💬 Chat` / `⌨️ CLI`）。
   - 只读增量扫描本机 Claude、Codex 与 Antigravity 会话日志并合并 Orca 实时会话态；按 6 档深度画像（含巨型重刷雪球与重刷倍率、短轮巨载）、10 类研发任务场景与 7 类会话内部内容占用（文件读取、搜索扫描、终端日志、大载荷、代码修改、思考回复、系统输入）深度解剖，并提取每场会话 Top 5 单次最高占用项。
   - 通过只读会话索引把磁盘上的 native ID 与 Orca 会话 ID 合并。点击深链按形态智能直达（`↗ 打开 Bot 对话` / `↗ 聚焦终端` / `↗ 打开所属窗口`），彻底拦截 `agent.resume` 弹出黑框 CLI，且不篡改用户置顶偏好。
3. **🧭 双引擎内核同步、注入范围治理与双直编提示词**：
   - 支持运行时注入范围切换（默认 **`仅 Bot`**，可选 **`Bot + Harness 全部`**），同时约束 PTY Hook 与 `omtc-orchestration` MCP 指令注入；顶栏与路由页实时展示同步来源（`本地直读缓存` / `实时 CLI 校准`）与客户端/模型汇总。
   - 每个任务支持配置 `主路由` + 任意数量的 `次级路由（备选 1..N）`；v0.2.0 旧规则自动迁移。
   - 内置可视化双直编提示词卡（「**长程四棒拆单 & Worker 防越界约束**」与「**执行层 · Worker 单棒职责紧箍咒**」），支持独立启停、编辑热生效与一键恢复默认；路由矩阵与双直编提示词通过终端提示词 Hook 与只读 `omtc-orchestration` MCP 服务全链路提供。
4. **📤 跨机导出导入与 🤖 Agent 深度分析闭环**：
   - 导出抽屉预取 `omcz-routes.v1`（自动剥离模型路由组前缀并完整携带双直编提示词与注入范围配置），支持浏览器 Blob 下载或 `orca.files.saveAs` 保存与一键复制 JSON。
   - 导入支持文件选择或文本粘贴，后端依次按完整 ID、裸模型 ID、规范模型名三层智能匹配；无法匹配的客户端或模型保持空选并以红框及 `⚠ 含未匹配模型` 徽标高亮提醒，手动补全后立即消除红框并实时保存。
   - 一键调用 `analysis.preparePrompt` 将脱敏会话聚合摘要写入 `~/.orca/omcz-session-digest.json` 并自动复制提示词；支持切换写回监听模式（`监听到文件更新自动载入` / `顶部提示条确认后载入`），随时载入 `~/.orca/omcz-agent-routes.json`。
5. **⚡ 诚实易用的自动/手动压缩守卫**：
   - 水位榜严格聚焦运行中会话并自动隐藏闲置/历史会话（可选开启展示等待输入会话），支持同步单轮上下文红线至 `~/.codex/config.toml` 的 `model_auto_compact_token_limit`（Codex 走引擎原生自动压缩）。
   - 活跃本机会话从 `working` 转入 `done` 或 `waiting` 且达到红线时触发自动守卫。TUI 终端与 Claude / Antigravity Chat 提供 **`🗜️ 立即压缩`**（手动无视冷却锁）；需原生框粘贴的会话高亮 **`📋 复制 /compact 并打开窗口`** CTA，绝不伪装后台压缩成功。
   - 默认红线为 150k 单轮上下文，或累计 40 轮且上下文达到 50k；自动触发使用 180 秒和 8 轮冷却，触发记录顶部实时展示今日自动下发与去重手动提醒统计。

## 开发校验

```powershell
node --check src/panel-ui.js
orca plugin types .
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```
