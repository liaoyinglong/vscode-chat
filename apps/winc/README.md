# Dune Chat for Winc

A first-party adapter in this Winc fork, using the existing CPUI native page
renderer. It connects directly to the local [vscode-chat](https://github.com/liaoyinglong/vscode-chat)
`duneagent` WebSocket daemon. No WebView, second ACP implementation, or agent
process spawned by Winc.

## Try it

1. Install Node.js 22+ and your existing `duneagent` CLI.
2. Build the Winc fork: `cargo build --locked -p winc -p winc-pty`.
3. In Winc Settings → Plugins → Add Plugin → Folder, choose this
   `plugins/duneagent-chat` directory, enable the plugin and approve its Node
   process and workspace-file access (for explicit file reveal/review context).
4. Start the shared daemon with `duneagent daemon start`, and open a local project.
5. Click **Chat** in the top-right corner, or Control+Alt+I. Drag its divider to
   resize. Use Open tab for a second native chat editor view; the panel and tab
   have independent local view state and subscribe to daemon-owned sessions.

Reinstall the updated local plugin folder when updating the fork.

## Attachment UX

- **Paste an image** directly into the composer. It becomes a removable thumbnail
  and an inline `[#imageN]` token; the RPC sends an actual image ContentBlock
  with base64 image data and MIME type, not a filesystem path.
- **Drop files** from Finder/Explorer into the transcript or composer, or choose
  multiple items with + Attach. PNG/JPEG/GIF/WebP become image attachments;
  ordinary files and folders insert their actual local path into the prompt.
- **Paste copied files**: an opt-in native input capability sends non-image paths
  as drop events and images separately. A mixed clipboard selection preserves
  both, without turning a file into clipboard display text. Plain text paste still
  works normally.
- Preview/remove images before sending; deleting their token also removes the
  corresponding payload. The daemon stores its usual image tokens and persisted
  thumbnails. During live streaming, the text-only daemon event shows a neutral
  pending preview until the authoritative session history supplies image bytes;
  queued prompts and other views never borrow an unsent draft thumbnail. No
  automatic file-content upload for ordinary paths.
- The prototype has explicit safety/memory bounds: 2.8 MB per image, at most
  eight images and 12 MB total per prompt. Unsupported image formats remain
  path references or display an error. Oversized images are rejected clearly.

The UI uses the daemon's existing protocol and native Winc APIs:

| Capability | Winc implementation |
|---|---|
| Agent and model/reasoning | Pi and Antigravity, daemon-advertised model and thinking options via `config/setOption` |
| Session history | Current backend picker, searchable cross-backend history, sync, create/load/delete with explicit confirmation, history references |
| Messages | Streaming text and native Markdown, bounded long-message expansion; thinking and grouped tool calls are collapsible |
| Tool details | Structured input/output, raw JSON, user-triggered native read-only diff, file-location reveal |
| Composer | Fixed bottom composer with independently scrolling transcript anchored at end; image/file inputs, slash skill suggestions, picker, selected-code review notes |
| Prompt control | Send, stop, explicit queued messages, remove/resume queue; no automatic resend on reconnect, workspace change or error |
| Telemetry | Context usage, in/out/cache tokens, speed/time/cost when available, quota refresh and workspace keep-alive pause/resume |
| Approvals | Explicitly load current workspace's personal-agent project dispatch approvals; confirm approve/reject, never force a conflict or act on another workspace |
| Native placement | Right sidebar with stable launcher and native editor Chat tab; separate view/session subscriptions |

The adapter reads `${DUNEAGENT_HOME:-~/.config/duneagent}/daemon.json`. It accepts
only local-loopback daemon URLs, never logs the token, does not launch/stop the
shared daemon or change its global configuration, and never automatically resends
prompts on connection loss. Each project window keeps its own workspace and view
state. SSH remote folders are intentionally not routed to the local daemon.

## Remaining differences from VS Code

This is a native port, not a copy of the VS Code webview. The Review Center
uses Winc's own editor and Diff gutters, not VS Code's comment controller. File references are native local
paths/file picker instead of the VS Code-specific @ autocomplete overlay. Only
project dispatch approvals for the current workspace are shown; the daemon
currently resolves generic ACP `session/request_permission` internally, so
there is no interactive ACP permission event to display without a daemon
protocol change. Full personal-agent dashboard/tasks/memories, drag of browser
URLs, custom narrow-window drawer, and automatic plugin installation are not
included. The existing native panel stays hidden if the editor cannot fit both
minimum widths.

## Conversation-first layout

The header is a single compact row: current session, new chat, Review Center, actions,
and Winc's native **Chat** launcher. When it opens, the toolbar shares the
host's title row, giving the transcript back a row of vertical space. The
renderer measures the actual native launcher and window controls; if the row
cannot fit, it uses a separate toolbar below the title row instead. The toolbar
remains pinned when a very short panel needs outer scrolling. The independently scrolling transcript contains subtle user-message
cards and streaming native Markdown. Reading text uses the user-scaled prose
role (15 logical px at Winc's default 13 px UI size), while speaker labels,
attachment metadata and disclosure controls use the smaller UI role. Related
content has tighter spacing than separate turns. Thinking and tool rows use
quiet, keyboard-focusable buttons with no permanent filled background; explicit
tool results and the primary send/stop action retain their visual distinction.
The fixed bottom composer contains the native editable/selectable input, attach
icon, combined agent/model/reasoning picker, and send or stop/queue controls.
The two pickers consume the remaining row width and preserve a leading disclosure
indicator and the full label in their tooltip; long names cannot push the
fixed-width sibling buttons out of the row. The editor-tab conversation is
bounded by the normal page measure rather than stretching across the full editor. A
thumbnail tray is only shown when attachments exist. Commands, review context,
history references, usage/quota, keep-alive, sync, approvals, reconnect, and
opening an editor tab are available from the actions picker without consuming
permanent vertical space. Queue and context controls appear only when relevant.

## Verification

```sh
node --test plugins/duneagent-chat/main.test.mjs
WINC_SNAPSHOT_DIR=/tmp/winc-chat-snapshots cargo test --locked -p winc-app --lib dune_chat_launcher_and_native_right_panel
cargo test --locked -p winc-app --lib chat_input_pastes_images_and_plain_file_paths_together
```

Run `node plugins/duneagent-chat/fixtures/generate.mjs` to regenerate the native screenshot render trees from the actual Chat component (including its real page-width setting). Tests include actual loopback WebSocket framing against a mock daemon, real ACP
image blocks, mixed attachment handling, model/reasoning, tool details and
native diff dispatch, queue, approvals and review context. Winc snapshots use
the real CPUI renderer and actual native interaction paths with deterministic
fixture conversations; they are not live agent replies. The snapshot test also checks the minimum-width toolbar with long localized labels, dark theme, and Enter during simulated native IME composition across a retained-field render. This exercises the Winc event handlers, not a real OS candidate window.

- [Chat panel closed](../../docs/dune-chat/dune-chat-closed.png)
- [Chat panel open with attachment](../../docs/dune-chat/dune-chat-open.png)
- [Expanded tool details](../../docs/dune-chat/dune-chat-details.png)
- [Streaming response with pinned composer](../../docs/dune-chat/dune-chat-streaming.png)
- [Native agent/model/reasoning picker](../../docs/dune-chat/dune-chat-model-menu.png)
- [Chat editor tab](../../docs/dune-chat/dune-chat-editor-tab.png)
- [Same-fixture typography before/after comparison](../../docs/dune-chat/typography-comparison.png)
- [Mixed Chinese/Latin streaming at the minimum 280 px panel width](../../docs/dune-chat/dune-chat-mixed-narrow.png)
- [Dark-theme mixed transcript and committed input](../../docs/dune-chat/dune-chat-mixed-dark.png)

The page-node appearance flags used here are opt-in: `text.role: "metadata"`
selects compact secondary text, `markdown.role: "reading"` selects the
user-scaled reading size, and `button.quiet` / `button.fill` select quiet
rendering / flexible row width. Existing plugin nodes retain their appearance
and behavior unless they explicitly specify these fields.

For native panel pages, `winc/render.inlineHeader: true` opts the first plain
row of flexible/icon buttons into the host title bar when actual remaining width
allows. It has no effect on editor-tab pages, non-button rows or panels without
a native launcher. The rest of the page keeps its normal content width.

- [Previous two-row header vs shared native title row](../../docs/dune-chat/header-comparison.png)

## Review Center

Open the checklist icon in the Chat header to enter Review Center. Hover a
line number in a local editor or a native Diff tab and click the accent **+**.
The side panel opens a multiline comment draft with the captured code. Save
it, then add more comments from any project file. Saved rows retain an accent
mark at the captured revision; the normal gutter is unchanged outside Review
Center. For a multi-line editor selection, use **+ Selection**.

Each comment is grouped by file, with before/after labels for Diff lines.
Click its line to reveal the original tab and revision, edit or remove the
comment, then send the whole review to the current Agent (or queue it if the
Agent is busy). A review can be sent without typing an additional prompt. The Review Center has its own fixed send footer; return to Chat to add optional instructions or attachments.
A failed send retains the comments; successful submission clears them.
The captured source is intentionally immutable. If an editor or comparison
has changed or closed, the old location is not silently applied to a new
revision; the review retains the original snippet and position. Comments are
local draft state until submission; switching the project or closing the
Chat page discards the draft. The existing Dune prompt protocol is unchanged.

This supports standalone native text Diff tabs (including Agent tool diffs),
not image diffs, remote projects or the combined multi-file Git view.

### Native host protocol

The page opts in with `winc/render.reviewLines: true` and bounded
`reviewMarks` anchors. The host draws only visible eligible rows, and emits
`winc/reviewLine` only on an explicit click. Each event includes the destination
page/tab, source document/revision, side (`editor`, `before`, `after`),
side revision, one-based line, local path when available, and a bounded code
snapshot. Agent-created textual comparisons retain their originating project
path in the adapter; the host never interprets an arbitrary diff title as a
file path. `winc/revealReviewLine` requires a recent user action, a matching
visible review page/anchor and the original document revision. No changes to
the daemon, ACP transport, or editor document content are necessary.
