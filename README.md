# VSCode Chat (ACP)

An AI Chat extension for VS Code (Sidebar & Editor Tabs) powered by **Antigravity (`agy acp`)**, **Pi (`pi --mode rpc`)**, and **OMP (`omp --mode rpc`)**, built with SolidJS, StyleX, and the Agent Client Protocol (`@agentclientprotocol/sdk`).

![Chat Home and Telemetry Bar](assets/empty-chat-composer-status-bar.png)

## Features

- **Shared Resident Daemon (`duneagent`)**
  - Runs ACP (`agy`) and RPC (`pi` / `omp`) connections, session state, real-time broadcast, and subscription-based cache keep-alive in a zero-`vscode` background daemon over local HTTP + WebSocket.
  - Auto-started on demand by the VS Code extension, or managed manually via CLI (`start` / `stop` / `status`), enabling multiple VS Code windows and future Desktop apps to share live sessions.

- **Dual Agent Backends & Model / Thinking Selector**
  - Switch between **Antigravity (`agy`)**, **Pi (`pi`)**, and **OMP (`omp`)** directly from the composer.
  - Pick models (e.g., Gemini 4, Orchestrator, Claude) and reasoning effort levels (`Low`, `Medium`, `High`, `Extra`).

  ![Model and Thinking Level Selector](assets/model-thinking-selector.png)

- **VS Code Inline Review Comments (`CommentController`)**
  - Add single-line or multi-line review annotations in normal files, ACP diffs, and Git diffs via the editor gutter (`+`), then queue them into the active Chat pane (`待发批注`).
  - Jump back to the annotated line, edit/delete individual items, clear all, or send them together with code snippets to the agent.

  ![Inline Review Comments](assets/inline-review-comments.png)

- **Structured Tool Calls & Detail Modals**
  - Collapsible thinking blocks and `Used N tools` execution timeline with live status badges.
  - Click `Details` on any tool call to inspect `Structured` or `Raw` views (e.g., search matches, command execution, exit code, and output) with `Prev` / `Next` navigation and one-click copy.

  ![Tool Calls Timeline](assets/tool-calls-timeline.png)

  | Search Result Modal | Command Output Modal |
  | :---: | :---: |
  | ![Tool Detail Search Modal](assets/tool-detail-search-modal.png) | ![Tool Detail Command Modal](assets/tool-detail-command-modal.png) |

- **Session History & Multi-Pane Support**
  - Open Chat in the **Sidebar** or pop it out into an **Editor Tab** (`VSCode Chat: Open in Editor Tab`).
  - Browse, search, switch, and delete past sessions from the header history popover.

  ![Session History Popover](assets/session-history-popover.png)

- **Rich Composer & Live Telemetry**
  - Supports `/` commands & skills, `@` file mentions, and pasted inline images.
  - Bottom status bar displays context window usage, 5-hour / weekly quota usage, and token counts (`In` / `Out` / `Cache`).
  - Configurable cache keep-alive pings for idle sessions.

## Prerequisites

- **VS Code** `^1.93.0`
- **Node.js** & **pnpm**
- At least one supported CLI agent installed and available in `PATH`:
  - `agy` (for `agy acp --stdio`)
  - `pi` (for `pi --mode rpc`, or configure `piCommand` in `~/.config/duneagent/config.json`)
  - `omp` (for `omp --mode rpc`, or configure `ompCommand` in `~/.config/duneagent/config.json`)

## Daemon CLI (`duneagent`)

Install `duneagent` to `~/.local/bin/duneagent` (symlinked to `packages/daemon/dist/cli.js`):

```bash
# Build daemon and symlink to ~/.local/bin/duneagent (pass -- --restart to restart a running daemon)
pnpm run install:cli

# Check version
duneagent --version

# Start resident background daemon (idempotent)
duneagent daemon start

# Check daemon status (PID, port, active clients & subscriptions)
duneagent daemon status

# Restart running daemon
duneagent daemon restart

# Stop running daemon
duneagent daemon stop

# Uninstall symlink (preserves ~/.config/duneagent/)
pnpm run uninstall:cli
```

## Development & Build

```bash
# Install dependencies
pnpm install

# Typecheck all workspace packages
pnpm run typecheck

# Build shared, daemon, and VS Code extension + webview
pnpm run build

# Watch mode for VS Code extension (run in separate terminals)
pnpm run watch:ext
pnpm run watch:webview
```

## Commands

| Command ID | Title | Description |
| --- | --- | --- |
| `vscodeChat.openTab` | `VSCode Chat: Open in Editor Tab` | Open a chat view in an editor tab |
| `vscodeChat.newSession` | `VSCode Chat: New Session` | Start a new chat session |
| `vscodeChat.toggleKeepalive` | `VSCode Chat: Toggle Keep-Alive Pause` | Pause or resume idle cache keep-alive pings |
| `vscodeChat.openDaemonConfig` | `VSCode Chat: Open Daemon Config (~/.config/duneagent/config.json)` | Open the shared daemon configuration file |

## Configuration

### Daemon Config (`~/.config/duneagent/config.json`)

Shared across VS Code windows and future Desktop clients:

| Field | Default | Description |
| --- | --- | --- |
| `defaultAgent` | `"agy"` | Default agent for new chat panes (`"agy"` or `"pi"`) |
| `agyCommand` | `"agy"` | Path or command for Antigravity CLI |
| `piCommand` | `"pi"` | Path or command for Pi CLI (`--mode rpc`) |
| `defaultModel` | `""` | Default model ID for new sessions (empty = agent default) |
| `defaultEffort` | `""` | Default reasoning effort (`"low"`, `"medium"`, `"high"`, `"xhigh"`) |
| `keepaliveAgents` | `["agy"]` | Agents that send automatic cache keep-alive pings while actively subscribed |
| `keepaliveIntervalSeconds` | `150` | Interval in seconds between keep-alive pings (`30`–`3600`) |
| `keepaliveMaxDurationMinutes` | `60` | Max idle duration in minutes before stopping keep-alive pings (`5`–`480`) |

### VS Code UI Settings

| Setting | Default | Description |
| --- | --- | --- |
| `vscodeChat.toolCallsDefaultState` | `"collapsed"` | Default display state for tool call groups (`"collapsed"`, `"expanded"`, `"hidden"`) |
| `vscodeChat.thoughtDefaultState` | `"collapsed"` | Default display state for thought process blocks (`"collapsed"`, `"expanded"`, `"hidden"`) |
| `vscodeChat.fontSize` | `14` | Base font size in pixels for the chat UI (`10`–`24`) |

## Project Structure

```text
packages/
├── shared/          # Shared webview/extension & daemon HTTP/WS protocol types and file link utilities
└── daemon/          # Standalone resident daemon CLI (ACP/Pi backends, session store, keepalive, HTTP+WS server)
apps/
└── vscode/          # VS Code extension host (DaemonClient, review comments, native diff) & SolidJS + StyleX webview
```
