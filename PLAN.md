### What we're doing

Turn the daemon's existing `/dashboard` SolidJS app into a responsive, multi-route SPA so you can manage active and new `agy`/`pi` chats from your phone on the same WiFi while keeping the desktop dashboard view. LAN access is opt-in and gated by persistent, revocable pairing tokens (shown as a scannable QR link on localhost), and workspaces can come from both already-tracked runtimes and paths you add manually in the UI.

### Steps

1. ~~**Add persistent LAN access config and token management**: Extend `packages/daemon/src/config.ts` and `DaemonServer` (`server.ts`) to store an explicit LAN-enabled flag, known workspace paths, and persistent revocable pairing tokens (with label and created/last-used timestamps), and validate both the internal daemon token and persisted pairing tokens on HTTP and WebSocket auth.~~ (done)
2. ~~**Open opt-in LAN serving and SPA fallback in `httpApp.ts`**: Allow non-loopback requests to `/dashboard` (and SPA subpaths like `/dashboard/chats`, `/dashboard/workspaces`, `/dashboard/pairing`) when LAN access is enabled, serve `index.html` for unknown SPA routes, and add endpoints for listing/creating/revoking pairing tokens, listing/adding workspace paths, and reading/exchanging token auth via cookie or `Authorization` header (with localhost-only restrictions on token/LAN admin actions).~~ (done)
3. ~~**Expose chat WebSocket & REST actions for the SPA**: Reuse `DaemonServer`'s existing `/ws` protocol (`slashCommands/get`, `prompt/send` with `skillRefs` and attachment blocks, `prompt/cancel`, model switching) and `WorkspaceRuntimeManager` so the browser SPA can subscribe to a workspace + session stream, start a new session in a tracked or manually added path, send text/attachments/slash commands, stop generation, and switch models for both `agy` and `pi`.~~ (done)
4. ~~**Add client-side routing and responsive app shell**: Introduce lightweight route handling in `packages/daemon/dashboard/src/App.tsx` with three primary views—Dashboard (existing usage/quota/sessions overview), Chats (workspace + session list and live chat view), and Settings/Pairing (LAN status, QR code pairing link, token add/revoke, manual workspace path add)—plus a responsive nav (top bar on desktop, bottom tab bar on mobile).~~ (done)
5. ~~**Build the live mobile-friendly Chats UI**: Add SolidJS components under `packages/daemon/dashboard/src/components/` for workspace/session picking, creating a new chat in any indexed or added path, rendering live streaming messages and tool status, typing `/` to pick slash commands & skills (passing `skillRefs`), attaching images/files supported by `prompt/send`, sending prompts, stopping generation, and switching models—keeping UI compact and consistent with existing dashboard CSS variables and StyleX patterns.~~ (done)
6. ~~**Apply mobile-native platform baseline**: Update `packages/daemon/dashboard/index.html` and `dashboard.css` following `.agents/skills/mobile-native/SKILL.md` (`viewport-fit=cover`, `interactive-widget=resizes-content`, `theme-color` per scheme, `100dvh`, `16px` inputs, `touch-action: manipulation`, `overscroll-behavior: none`/`contain`, `env(safe-area-inset-*)`, `user-select: none` on controls only, and `@media (hover: hover) and (pointer: fine)` around hover states).~~ (done)
7. ~~**Add tests and verify**: Add unit/integration tests for persistent token auth, non-loopback access gating, manual workspace registration, and SPA route fallback, then run `pnpm run check` (`lint:ast && typecheck && test && build`) without restarting the running `duneagent` daemon.~~ (done)

### What we're NOT doing

- No remote/internet exposure, HTTPS/TLS certificates, reverse proxy, or mDNS auto-discovery (same WiFi LAN IP + port only).
- No permission/tool-approval dialogs or plan approval flows in the mobile chat UI (scope is viewing live chat, new chat, send with attachments/slash commands, stop, and model switch).
- No recursive filesystem scanning of root directories to discover projects (only daemon-tracked workspaces plus paths added manually).
- No multi-user accounts or role-based permissions beyond revocable pairing tokens.
- No restarting the running `duneagent` daemon automatically.

### How we'll know it works

1. On localhost `/dashboard/pairing`, enable LAN access, create a pairing token, scan the QR code from a phone on the same WiFi, and confirm the SPA loads directly into the Dashboard and Chats views; revoke the token and confirm subsequent phone requests are rejected with `401`.
2. On the phone, manually add a workspace path, create a new chat in it, pick a `/` slash command/skill, attach an image/file, send a message, switch models, stop generation mid-turn, and verify the live stream stays synced with the VS Code extension for both `agy` and `pi`.
3. Run `pnpm run check` and confirm `lint:ast`, `typecheck`, `test`, and `build` all pass, then verify mobile touch/viewport behavior (no input zoom, safe areas, no sticky hover, `100dvh` with keyboard open) on a real phone.
