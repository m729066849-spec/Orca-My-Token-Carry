# omtc

omtc is an Orca plugin for dispatch monitoring, context compaction, routing, MCP pooling, memory governance, and the global board.

## Development

Run the repository checks with the Orca plugin CLI and the project test command available in your Orca installation:

- `orca plugin validate .`
- `orca plugin check .`
- `orca plugin test .`
- `orca plugin release-entry . --json`

The plugin uses a loopback HTTP server for its panel and board surfaces. It does not require an external service.

## Permissions & Privacy

All read, write, and process actions described below happen locally on your machine. The plugin never uploads session transcripts, database contents, credentials, or bot prompts to any remote server.

### Factory defaults (explicit opt-in)

The following capabilities are **off by default** in `orca-plugin.json`, `src/protocol.ts`, `src/orchestration.mjs`, and `src/compact-rules.ts` for new installations (existing saved settings in your own profile are never overwritten by default changes):

- **MCP Hub takeover** (`mcpHubEnabled`, `mcpHubAutoTakeover`): `false`. No external MCP configuration is rewritten unless you turn takeover on.
- **Bot SOUL.md prompt injection** (`enablePromptInjection` / `botInjection.enabled`): `false`. Nothing is written to `SOUL.md` unless you turn injection on.
- **Automatic memory reclamation** (`memoryAutoT0Enabled`, `memoryAutoT1Enabled`): `false`. The plugin never terminates processes automatically in the background unless you enable automatic cleanup. You can still run a scan or click a manual reclaim button in the Memory tab.
- **Codex native config sync** (`syncCodexAutoCompactLimit` / `compactRulesByAgent.codex.syncNativeConfig`): `false`. The plugin does not write `model_auto_compact_token_limit` to `~/.codex/config.toml` unless you explicitly enable synchronization.

### Read-only access to Orca private SQLite databases and local metadata

To render the usage anatomy, map bot/terminal session identities, and evaluate memory safety, the plugin reads the following local Orca data files **in read-only mode** (opened with `node:sqlite` `{ readOnly: true }` or plain `readFile`, never modified, locked exclusively, or migrated):

- `orchestration.db` (in Orca's user-data directory, e.g. `%APPDATA%/orca`): reads `bot_conversation_acts_for` and `dispatch_contexts` to map terminal handles and chat sessions to Bot/worker identities and orchestration scope (`src/kernel.ts`, `src/session-links.ts`).
- `agent-session-domain.db`: reads session record timestamps and lifecycle state (`agent_session_records`, `journal_chat_state`, `journal_events`) for session freshness and memory-governance safety checks (`src/session-links.ts`, `src/memory-manager.ts`).
- `bot-items.sqlite`: reads open Bot item titles, numbers, status, and links (`items` and `active_item_links` tables) to label memory-governance items and board topology (`src/memory-manager.ts`). Falls back to the official `orca bot item list` CLI if unavailable.
- `bot-look-around.json` (Orca user-data directory): read locally to label look-around session entries in memory governance (`src/memory-manager.ts`).

### Writes to external agent and Bot files (opt-in only) and how they are restored

When you explicitly enable the corresponding feature, omtc writes to the following external files outside its own plugin storage:

1. **MCP configuration files (only when `mcpHubEnabled` / `mcpHubAutoTakeover` is enabled)**
   - Targets:
     - `~/.claude.json` (root `mcpServers` and per-project `projects.<path>.mcpServers`)
     - `<workspace>/.mcp.json` (Claude project-scoped MCP files in your open workspaces)
     - `~/.codex/config.toml` (`[mcp_servers.*]` tables, and `%APPDATA%/orca/codex-accounts/*/home/config.toml` profiles)
     - Antigravity `mcp_config.json` (`~/.gemini/config/mcp_config.json` and `~/.gemini/config/plugins/*/mcp_config.json`)
   - What changes: eligible global stdio MCP entries are pointed at `http://127.0.0.1:<port>/mcp/...` (loopback MCP Hub) instead of spawning duplicate per-client child processes. Exempt services (such as native Orca bridge or explicitly isolated servers) are not rewritten.
   - Backup and restore mechanism: before any modification, each original entry is recorded in `mcp-hub-backup-ledger.json` inside the plugin's own data folder (WAL ledger).
     - Turning off `mcpHubEnabled` restores native stdio entries from the ledger.
     - Turning off `mcpHubAutoTakeover` also restores native stdio entries from the ledger.
     - Clicking **一键还原原生 stdio** (Restore native stdio) in the MCP tab (or calling `mcpHub.restoreNative`) restores every backed-up entry and turns off auto-takeover. Per-server toggles restore that single server's original config.
     - On plugin deactivate / disable / uninstall / hot-update worker disposal (`handleWorkerDispose`), external MCP configs are always restored from the ledger (`restoreImmediately: true`); restore is never skipped because `mcpHubEnabled` is true. If a worker opts back in (`mcpHubEnabled` still `true` in saved settings), the next activation re-applies takeover once without oscillation.
     - If the hub daemon crashes, loses its Orca parent process, or receives `SIGTERM`/`SIGINT`, its built-in sentinel also restores the ledger and shuts down its pooled child processes.

2. **Bot prompt files `~/.orca/bots/*/SOUL.md` (only when `botInjection.enabled` / `enablePromptInjection` is enabled)**
   - What changes: only the managed block between `<!-- omtc:bot-orchestration:begin -->` and `<!-- omtc:bot-orchestration:end -->` is inserted or replaced. Your existing persona text and file encoding outside those markers are preserved byte-for-byte.
   - Removal and cleanup paths:
     - Turning off the **Bot 编排注入** switch (`dispatch.injections.patch` with `enabled: false`) actively strips the managed block from every `~/.orca/bots/*/SOUL.md` (not just closing file watchers).
     - Clicking the **清除 SOUL.md 注入** button in the Orchestration/Routing tab (or calling the `dispatch.botSoul.cleanup` RPC) strips all `omtc:bot-orchestration` blocks from every Bot's `SOUL.md` and turns injection off.
     - On worker disposal / plugin deactivate / disable / uninstall, `botSync.close({ cleanSoul: true })` strips the managed blocks from all `~/.orca/bots/*/SOUL.md` before exiting.

3. **Codex `~/.codex/config.toml` (`model_auto_compact_token_limit` — only when `syncCodexAutoCompactLimit` / `codex.syncNativeConfig` is enabled)**
   - What changes: writes the top-level `model_auto_compact_token_limit` integer so Codex's native engine compacts at your chosen token threshold. Requires the Codex rule to be enabled with `syncNativeConfig: true` and idle-gate yielding off.
   - Ownership and restore: `compactCodexNativeManaged` in plugin storage records `{ path, lastWrittenLimit }`.
     - Turning off `syncNativeConfig` (or disabling Codex/auto-compact, or enabling idle-gate yielding) removes only omtc's managed value via `clearCodexAutoCompactLimit`, leaving comments, BOM, and unrelated TOML tables intact.
     - On plugin deactivate / worker disposal, any still-managed `model_auto_compact_token_limit` written by omtc is cleared as well. If you externally edit or delete the key yourself, omtc immediately releases ownership and never overwrites your edit.

### Windows process enumeration and termination (memory governance)

- Process enumeration uses read-only Windows PowerShell CIM queries (`Get-CimInstance Win32_Process`) plus official Orca CLI queries to display memory usage.
- Process termination on Windows uses `powershell.exe -NoProfile -NonInteractive ... Stop-Process -Id <pid> -Force` after checking a hardcoded system-process blacklist (Orca itself, shells, Windows services, etc.), PID reuse/identity checks, active-turn checks, and user pins.
- It runs only when:
  - You click a manual reclaim action in the Memory tab (`memory.reclaimOne` or `memory.reclaimSmart`), or
  - You explicitly enable `memoryAutoT0Enabled` and/or `memoryAutoT1Enabled` (both `false` by default) and the configured thresholds are met.
- Process termination is only implemented on Windows (`win32`); on non-Windows platforms reclamation returns "not supported" without killing processes.

### Local Electron shell windows and loopback HTTP/SSE services

- **Loopback HTTP/SSE servers**: the floating panel, board, and worker bridges listen strictly on `127.0.0.1` (`LOOPBACK` in `src/floating-window.ts`, and `127.0.0.1` control server in `src/electron-main.cjs`). They are not exposed on LAN interfaces and reject cross-origin browser requests. All servers, SSE streams, and sessions are closed on worker disposal.
- **Local Electron shell window** (`src/electron-runtime.ts`, `src/window-host.ts`, `src/electron-main.cjs`): when you open the independent floating window or board, omtc launches an Electron shell using a locally installed Orca/Electron executable already present on your machine to render an isolated native window. omtc does **not** download or bundle any Electron binary. When no window is open or after disposal, the shell process exits and is not kept resident in the background.

### Remote discovery and remote compaction (pure official Orca CLI)

- Remote discovery, fleet listing, and manual remote `/compact` (`src/remote-fleet.ts`, `src/kernel.ts`) only spawn the official `orca` CLI subprocess (for example `orca environment list`, `orca host list`, `orca worktree ps`, `orca agent list --environment <id> --json`, and `orca agent send ... --environment <id>`).
- The plugin **never reads `~/.ssh/config`**, never reads Orca's private `orca-environments.json` to establish its own connections, and **never spawns an `ssh` process or opens its own SSH connections**.
- Remote sessions whose context waterline is unknown are never auto-compacted by waterline rules; manual `/compact` on a remote session is delivered only through the Orca CLI to the target environment.

## License

MIT
