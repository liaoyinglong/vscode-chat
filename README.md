# VSCode Chat (ACP)

An AI Chat extension for VS Code (Sidebar & Editor Tabs) powered by **Antigravity (`agy acp`)** and **Pi (`pi --mode rpc`)**, built with SolidJS, StyleX, and the Agent Client Protocol (`@agentclientprotocol/sdk`).

![Chat Home and Telemetry Bar](assets/empty-chat-composer-status-bar.png)

## Features

- **Dual Agent Backends & Model / Thinking Selector**
  - Switch between **Antigravity (`agy`)** and **Pi (`pi`)** directly from the composer.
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
  - `pi` (for `pi --mode rpc`, or configure `vscodeChat.piCommand`)

## Development & Build

```bash
# Install dependencies
pnpm install

# Typecheck extension and webview
pnpm run typecheck

# Build extension and webview bundles into dist/
pnpm run build

# Watch mode (run in separate terminals)
pnpm run watch:ext
pnpm run watch:webview
```

## Commands

| Command ID | Title | Description |
| --- | --- | --- |
| `vscodeChat.openTab` | `VSCode Chat: Open in Editor Tab` | Open a chat view in an editor tab |
| `vscodeChat.newSession` | `VSCode Chat: New Session` | Start a new chat session |
| `vscodeChat.toggleKeepalive` | `VSCode Chat: Toggle Keep-Alive Pause` | Pause or resume idle cache keep-alive pings |

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `vscodeChat.defaultAgent` | `"agy"` | Default agent for new chat panes (`"agy"` or `"pi"`) |
| `vscodeChat.piCommand` | `"pi"` | Path or command for the Pi CLI (`--mode rpc`) |
| `vscodeChat.defaultModel` | `""` | Default model ID for new ACP sessions (empty = agent default) |
| `vscodeChat.defaultEffort` | `""` | Default reasoning effort (`"low"`, `"medium"`, `"high"`, `"xhigh"`) |
| `vscodeChat.toolCallsDefaultState` | `"collapsed"` | Default display state for tool call groups (`"collapsed"`, `"expanded"`, `"hidden"`) |
| `vscodeChat.thoughtDefaultState` | `"collapsed"` | Default display state for thought process blocks (`"collapsed"`, `"expanded"`, `"hidden"`) |
| `vscodeChat.keepaliveAgents` | `["agy"]` | Agents that send automatic cache keep-alive pings while idle |
| `vscodeChat.keepaliveIntervalSeconds` | `150` | Interval in seconds between keep-alive pings (`30`–`3600`) |
| `vscodeChat.keepaliveMaxDurationMinutes` | `60` | Max idle duration in minutes before stopping keep-alive pings (`5`–`480`) |

## Project Structure

```text
src/
├── extension/   # VS Code extension host, ACP/Pi backends, review comments, keepalive, session store
├── shared/      # Shared webview/extension message protocol and file link utilities
└── webview/     # SolidJS + StyleX UI components, store, and markdown/tool-call renderers
```
