# VSCode Chat (ACP)

An AI Chat extension for VS Code (**Sidebar** & **Editor Tabs**) powered by **Antigravity (`agy acp`)** and **Pi (`pi --mode rpc`)**, backed by a shared resident daemon (`duneagent`) over local HTTP + WebSocket.

## Features

- **Shared Resident Daemon (`duneagent`)**
  - Runs ACP (`agy`) and Pi (`pi`) connections, session state, real-time broadcast, and subscription-based cache keep-alive in a background daemon.
  - Auto-started on demand by the VS Code extension, allowing multiple VS Code windows and tabs to share live sessions.
- **Dual Agent Backends & Model / Thinking Selector**
  - Switch between **Antigravity (`agy`)** and **Pi (`pi`)** directly from the composer.
  - Pick models and reasoning effort levels (`Low`, `Medium`, `High`, `Extra`).
- **Sidebar, Editor Tabs & Dashboard**
  - Use Chat in the **Activity Bar Sidebar** (`Dune`), pop out into **Editor Tabs** (`VSCode Chat: Open in Editor Tab`), or open the **Dashboard** (`VSCode Chat: Open Dashboard`).
  - Browse, search, switch, and delete past sessions from the header history popover or `@@` mention trigger.
- **VS Code Inline Review Comments (`CommentController`)**
  - Add single-line or multi-line review annotations in normal files, ACP diffs, and Git diffs via the editor gutter (`+`), then queue them into the active Chat pane (`待发批注`).
  - Jump back to the annotated line, edit or delete individual items, or send them together with code snippets to the agent.
- **Structured Tool Calls & Detail Modals**
  - Collapsible thinking blocks and `Used N tools` execution timeline with live status badges.
  - Inspect `Structured` or `Raw` tool call details with `Prev` / `Next` navigation and one-click copy.
- **Rich Composer & Live Telemetry**
  - Supports `/` commands & skills, `@` file mentions, `@@` session history mentions, and pasted/dragged inline images.
  - Bottom status bar displays context window usage, 5-hour / weekly quota usage, and token counts (`In` / `Out` / `Cache`).

## Prerequisites

- **VS Code** `^1.93.0`
- At least one supported CLI agent installed and available in `PATH`:
  - `agy` (for `agy acp --stdio`)
  - `pi` (for `pi --mode rpc`, or configure `piCommand` in `~/.config/duneagent/config.json`)

## Commands

| Command ID | Title | Description |
| --- | --- | --- |
| `vscodeChat.addFileToChat` | `Dune: Add File to Chat` | Add the active file or Explorer selection to the chat composer |
| `vscodeChat.openTab` | `VSCode Chat: Open in Editor Tab` | Open a chat view in an editor tab |
| `vscodeChat.newSession` | `VSCode Chat: New Session` | Start a new chat session |
| `vscodeChat.toggleKeepalive` | `VSCode Chat: Toggle Keep-Alive Pause` | Pause or resume idle cache keep-alive pings |
| `vscodeChat.openDaemonConfig` | `VSCode Chat: Open Daemon Config (~/.config/duneagent/config.json)` | Open the shared daemon configuration file |
| `vscodeChat.openDashboard` | `VSCode Chat: Open Dashboard` | Open the Dune agent dashboard |
| `vscodeChat.restartDaemon` | `VSCode Chat: Restart Daemon` | Restart the shared `duneagent` daemon |

## Settings

### VS Code UI Settings

| Setting | Default | Description |
| --- | --- | --- |
| `vscodeChat.toolCallsDefaultState` | `"collapsed"` | Default display state for tool call groups (`"collapsed"`, `"expanded"`, `"hidden"`) |
| `vscodeChat.thoughtDefaultState` | `"collapsed"` | Default display state for thought process blocks (`"collapsed"`, `"expanded"`, `"hidden"`) |
| `vscodeChat.fontSize` | `14` | Base font size in pixels for the chat UI (`10`–`24`) |

### Daemon Config (`~/.config/duneagent/config.json`)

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
