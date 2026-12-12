# Token & Dispatch Console (v0.2.0)

Orca 右侧 HTML 侧边栏插件，提供三大核心能力：

1. **📊 内容占用剖析**：只读增量扫描本机 Claude、Codex 与 Antigravity 会话日志并合并 Orca 实时会话态；按 6 档深度画像（含巨型重刷雪球与重刷倍率、短轮巨载）、10 类研发任务场景与 7 类会话内部内容占用（文件读取、搜索扫描、终端日志、大载荷、代码修改、思考回复、系统输入）深度解剖，并提取每场会话 Top 5 单次最高占用项。
2. **🧭 编排模型路由**：直连本机 Orca 内核 CLI（`orca agent installed` / `orca agent models`）同步真实客户端与模型/Effort 清单，可视化编辑任务类型路由矩阵；在 `agent.prompt.before` 命中 `orchestration` 时纯内存同步（<1ms）热注入路由指令。
3. **⚡ 自动压缩守卫**：监听 `agent.status.changed`，仅在活跃本机会话从 `working` 刚转入 `done` / `waiting` 空闲安全点且达到上下文或轮次红线（默认 150k 单轮上下文或 40 轮且上下文 ≥50k）时，自动通过 `terminal.sendText`（TUI 终端）或 `orca agent send`（Chat 会话）投递 `/compact`，内置 ≥8 轮且 ≥180 秒防死循环冷却锁，并支持面板一键手动触发与最近 20 条记录回溯。

## 开发校验

```powershell
orca plugin types . --json
orca plugin validate . --json
orca plugin test . --json
orca plugin check . --json
orca plugin inspect . --json
```
