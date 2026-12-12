# Multi-Tab Communication Roadmap

Goal: Enable chat tabs in `vscode-chat` to reference each other's context, forward messages, and eventually communicate across agents and VS Code windows.

Built on existing architecture:
- Tab registry & active views: `src/extension/extension.ts` (`webviewStates`)
- Session history store: `src/extension/sessionStore.ts` (`SessionStore`)
- Prompt context assembly: `src/extension/workspaceContext.ts` (`buildPromptWithContext`)
- Unified backend interface: `src/extension/agentBackend.ts` (`AgentBackend`, supports `agy` and `pi`)

---

## Phase 1: Same-Window Manual Tab Reference (Recommended First)

Allow referencing another open chat tab's context from the composer without modifying agent backends. Supports cross-backend references (`agy` <-> `pi`).

- [ ] Assign a stable `tabId` to each registered webview in `src/extension/extension.ts` and broadcast open tab metadata (`tabId`, `title`, `agentId`, `sessionId`, `placement`) to webviews
- [ ] Add a tab reference entry in `src/webview/components/Composer.tsx` (e.g., `@tab` autocomplete or toolbar picker) with selectable scope (latest reply / last N turns / full history)
- [ ] Read target `turns` from the corresponding `SessionStore` in the Extension Host (calling `loadSession` first if not yet loaded) and inject them as structured context via `buildPromptWithContext`
- [ ] Add truncation limits and context size indicators to avoid overflowing the prompt window

## Phase 2: Same-Window Message Forwarding (User-Driven)

Allow forwarding a message or selected text from Tab A directly to Tab B.

- [ ] Add a "Send to another tab..." action on message items and selected text
- [ ] Support two delivery modes: insert into target tab composer as a draft, or immediately trigger `sendPrompt` on the target tab
- [ ] Reuse existing unread badge and status bar indicators to notify when the target tab receives or finishes a forwarded turn

## Phase 3: Agent-Initiated Cross-Tab Tools (Agent-to-Agent)

Allow an agent to inspect or message another tab during its own reasoning loop.

- [ ] Expose a local authenticated bridge from the Extension Host (lightweight local HTTP/Unix socket or MCP server with per-session token)
- [ ] Provide core tools: `list_tabs`, `read_tab(tabId, limit)`, and `send_to_tab(tabId, message)`
- [ ] Add safety guardrails: read-only by default, explicit user confirmation or allowlist for `send_to_tab`, plus max-hop and rate limits to prevent infinite agent-to-agent loops

## Phase 4: Cross-Window Communication (Multi-Workspace)

Extend Phases 1–3 across separate VS Code windows and workspaces.

- [ ] Add a local window registry with heartbeat and stale-entry cleanup (recording workspace, PID, and local IPC endpoint)
- [ ] Aggregate open tabs across active local VS Code windows (labeled by `workspace / tab`) and route read/send requests over local IPC
- [ ] Add a setting to control cross-window visibility and privacy boundaries
