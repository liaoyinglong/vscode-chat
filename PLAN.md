### What we're doing

Replace the automatic active-editor selection context in `vscode-chat` with native VSCode inline review comments (`CommentController`) so users can annotate multiple lines across normal files, ACP diffs (`vscode-chat-diff`), and Git diffs (`git`), queue them into the most recently active Chat pane (Sidebar or Tab), and send them together to the agent.

### Steps

1. [x] Remove automatic active-editor selection context (`EditorSelectionContext` / `host/selectionChanged`) and add `ReviewCommentItem` protocol types and messages (`host/reviewCommentsUpdated`, `webview/removeReviewComment`, `webview/clearReviewComments`, `webview/revealReviewComment`).
2. [x] Implement the native VSCode `CommentController` (`src/extension/reviewComments.ts` + `package.json` comment menus/commands) supporting `file`, `vscode-chat-diff`, and `git` documents with "Add to Pending" (`加入待发`), edit, delete, and code-snippet extraction.
3. [x] Track the most recently active Chat view (Sidebar or Tab) in `webviewHost.ts` and `extension.ts`, route pending review comments to it, assemble them into the outgoing prompt on send, and auto-clear sent comments/threads.
4. [x] Render the pending review comments list above the `Composer` input (with jump-to-location, per-item delete, clear-all, and send-without-body support) and verify with `pnpm run typecheck && pnpm run build`.

### What we're NOT doing

- No auto-sending comments to the agent before the user clicks Send in Chat
- No keeping or hiding the old automatic active-editor selection chip behind a setting
- No remote PR / GitHub / GitLab comment sync

### How we'll know it works

1. In a normal file, an ACP diff (`vscode-chat-diff`), and a Git diff, click `+` in the gutter (single or multi-line), write comments, and click "Add to Pending"; verify they appear in the most recently active Chat pane's composer header.
2. Click a pending comment in Chat to jump back to its file/diff line, delete a single item or clear all, and confirm the inline comment thread updates accordingly.
3. Send from Chat (with or without extra summary text), verify the agent receives structured `path:lines + code snippet + comment` blocks and all pending comments clear, and verify old auto-selection chips no longer appear.
