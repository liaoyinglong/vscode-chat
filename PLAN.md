### What we're doing

We are building a VSCode extension (`vscode-chat`) that hosts an AI chat interface inside both the VSCode Sidebar and Editor Tabs, powered by `agy acp` over stdio. The webview UI is built with SolidJS + StyleX (borrowing `t3code`'s chat timeline, Markdown, and tool-card rendering patterns) and uses RxJS to manage streaming ACP events, while delegating diffing, file opening, and editor selection to native VSCode APIs so no separate Electron app is needed.

### Steps

1. [x] Initialize the VSCode extension and SolidJS + StyleX + Vite webview build setup, registering both a Sidebar `WebviewViewProvider` and an Editor Tab `WebviewPanel` with a typed extension-to-webview message bridge.
2. [x] Implement the Extension Host `agy acp` stdio client (`@agentclientprotocol/sdk` + RxJS) supporting process lifecycle, session creation, multi-turn streaming prompts, and cancellation.
3. [x] Build the SolidJS + StyleX chat timeline and Markdown/code-block renderer (adapted from `t3code/apps/web/src/components/chat` and `ChatMarkdown.tsx`) with streaming assistant output.
4. [x] Add tool-call cards to the chat timeline and wire file-edit/diff actions to open VSCode's native `vscode.diff` viewer.
5. [x] Implement session list management (create, switch, and persist conversation metadata/history in VSCode extension state).
6. [x] Add composer `@` workspace file mentions, automatic active-editor selection attachment, and clickable file-path links in messages that jump to the file and line in VSCode.
7. [x] Run typecheck, build, and manual verification in the VSCode Extension Development Host across both Sidebar and Editor Tab views.

### What we're NOT doing

- No standalone Electron or desktop app wrapper
- No other agent backends beyond `agy acp` in Phase 1 (e.g., no direct Claude/Codex/OpenAI API adapters)
- No interactive tool-permission approval modal in Phase 1 (use default/non-interactive or existing ACP session behavior)
- No multi-window workspace sync, cloud auth, voice input, or git branch/PR management UI

### How we'll know it works

1. Open the extension in both the Sidebar and an Editor Tab, start an `agy acp` session, send a multi-turn prompt, and observe streaming Markdown responses and tool-call cards.
2. Click a file-change diff action on a tool card to open VSCode's native diff view, and click a file path in an assistant message to jump to that file in the editor.
3. Type `@` in the composer to pick a workspace file, select code in an active editor so it attaches as context, switch between saved sessions, and confirm history/context work end-to-end.
