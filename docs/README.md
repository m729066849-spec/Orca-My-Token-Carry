# Token & Dispatch Console

Orca 右侧面板汇总会话的 Token、任务分类和切分水位。状态栏显示当前工作区的最高活跃水位。默认在 30 轮或 112,500 单轮上下文预警，触达 40 轮或 150,000 上下文时进入切分策略。

编排提示词和本地 Codex 默认模型在 Orca 的 Hook 中即时生效。可在面板切换软交接、硬拒绝或仅预警，修改阈值与提示词。只有确认关联到终端且达到阈值的实测会话才执行拦截。仅有 Orca 消息计数时，估算轮数用于面板和状态栏预警。

账单先读取 Orca 会话历史。Orca 1.4.299 每次最多返回 200 条，Worker 在后台只读扫描本机 Claude、Codex 和 Antigravity 的增量日志，并按会话合并 Orca 用量索引。运行配置保存在插件设置，当前面板页保存在插件自身存储，日志统计缓存在 Worker 内存。点击复制交接指令会调用系统剪贴板，剪贴板不可用时可以手动复制。

## 开发验证

```powershell
orca plugin types .
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin inspect .
```

Orca 启动时直接转译插件的 TypeScript，运行时使用 Orca SDK 和 Node 内置模块。
