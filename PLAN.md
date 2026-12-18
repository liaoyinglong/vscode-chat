### What we're doing

Add a read-only `ActiveStepsBar` panel fixed above the composer in the chat UI so users can track the latest Todo/Steps progress without scrolling back or opening a modal. When new steps arrive during a turn, the panel expands by default to show the current step list and completion count; when the user starts a new turn, it automatically hides or collapses while keeping the original `Steps` tool call cards in the timeline intact.

### Steps

1. ~~**Extract latest active steps helper**: Add a pure helper in `packages/webui/src/chat/utils/` that scans `ChatTurn[]` for the latest `StructuredStepsData` (`kind === 'steps'`) along with its owning turn index/id, so both WebUI and VS Code webview derive the same state.~~ (done)
2. ~~**Build `ActiveStepsBar` component**: Create `packages/webui/src/chat/components/ActiveStepsBar.tsx` (matching `ChangedFilesBar` styling) to render a read-only header (`Steps · done/total`, current `in_progress` summary, expand/collapse toggle) and the step list with status badges, exported from `packages/webui/src/chat/index.ts`.~~ (done)
3. ~~**Wire auto-expand and new-turn auto-hide/collapse**: Default the panel to expanded when steps appear or update in the latest turn, allow manual collapse/expand, and automatically hide/collapse it once the user sends a subsequent turn without new steps.~~ (done)
4. ~~**Mount in WebUI and VS Code webview**: Render `<ActiveStepsBar>` between `<ChatTimeline>` and `<Composer>` in `packages/webui/src/components/ChatsView.tsx` and `apps/vscode/src/webview/App.tsx`, leaving timeline `Steps` cards and `ToolCallDetailModal` unchanged.~~ (done)
5. ~~**Add unit tests and verify**: Add unit tests for the active-steps selector/lifecycle helper, then run `pnpm run check` (without restarting the running `duneagent` daemon).~~ (done)

### What we're NOT doing

- No interactive step actions (no clicking steps to jump/scroll to timeline tool calls, no editing or toggling step status).
- No removal or hiding of existing `Steps` tool call cards or `StructuredStepsView` in `ToolCallDetailModal`.
- No daemon or shared protocol changes — this is purely a frontend state projection over existing `toolCalls`.

### How we'll know it works

1. Trigger a turn that emits `update_steps` / `TodoWrite`: the bottom `ActiveStepsBar` appears above the composer expanded by default, showing `Progress: done / total` and each step's status badge, and updates live as steps change.
2. Click the header toggle to collapse/expand the panel, and confirm the original `Steps` card in the timeline still opens `ToolCallDetailModal` normally.
3. Send a new user message in the next turn (without emitting new steps) and confirm the bottom `ActiveStepsBar` automatically collapses/hides, and `pnpm run check` passes.
