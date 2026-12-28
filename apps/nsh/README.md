# Personal Agent (NSH)

The Personal Agent chat is rendered by Native Shell. It uses the same daemon protocol and shared action-block formatter as the web chat, not Solid or DOM components.

- Enter sends; Shift+Enter adds a line. The composer grows to a bounded height.
- Paste a screenshot, drop a local file, or choose Attach. Supported images (PNG, JPEG, GIF, WebP; at most 5 MiB per image) become ACP image blocks, and other local files insert their paths. Paths refer to the machine running the daemon; a remote daemon cannot necessarily resolve a local path. Image thumbnails can be opened and removed.
- Select message text and choose Quote selection (or Clarify this), or use the message-level Quote, Copy, Edit and Retry actions. Edit restores the prompt and images into the composer, while Retry sends the previous user message again without overwriting a separate draft.
- Assistant Markdown updates while streaming. Thought, tool details and diffs are collapsible; the timeline follows new output only when near the end. Click a local Markdown file link to insert the reference into the draft; HTTP(S) links open externally. Native Shell has no VS Code editor host for jumping directly to file/line.
- Model and reasoning options come from the daemon's actual session configuration. During a turn the editor remains available for drafting; Stop cancels the turn. No automatic follow-up queue is added.
- /new and Past Chats remain supported. The Personal Agent's existing desktop-only scope is unchanged: no project-chat review center or approval sidebar is added.

## Verification

Run from the monorepo root:

```sh
pnpm run build:shared
pnpm --filter @vscode-chat/client-core build
pnpm run test:nsh
```

Native Shell 0.11.1 is required. The deterministic fixture exercises the same NativeChatComposer, NativeChatTurn and live event reducer as production, using synthetic messages rather than private account data. For native screenshots, use NSH’s own platform renderer rather than a macOS runner. On Linux with GTK 4.14+ and Xvfb installed:

```sh
cd apps/nsh
mkdir -p .nsh/evidence
nsh test App.test.tsx --filter 'captures native chat evidence' --target linux --headless
```

The CI native-visual job uploads the actual GTK-rendered images as the `personal-agent-nsh-linux` artifact from the tested revision. On a Mac, substitute `--target macos` for AppKit-specific screenshots; the default targetless headless test checks interactions but cannot capture pixels.
