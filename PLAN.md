### What we're doing

当会话中某一轮出现较大缓存丢失（本轮 prompt token `> 20k`，且相比上一轮有明显命中率骤降）时，在底部 `TelemetryBar` 的缓存指标上复用现有 warning/danger 配色并加警示图标，同时在对话时间线中插入一条类似保活分割线的紧凑提示。状态仅保存在内存中：底部样式会在下一轮命中率更新后自动恢复，时间线提示挂在对应回复上方便回溯。

### Steps

1. [x] 在 `packages/shared/src/protocol.ts` 定义 `CacheDropInfo`（`prevHitPercent`、`hitPercent`、`missedTokens`、`promptTokens`、`severity: 'warn' | 'danger'`）及共享判定函数 `detectCacheDrop`，并在 `ContextUsageState` 中新增可选字段 `lastCacheDrop?: CacheDropInfo | null`。
2. [x] 在 `packages/daemon/src/acpClient.ts` 和 `packages/daemon/src/piBackend.ts` 的用量更新处调用 `detectCacheDrop`（要求上一轮已有缓存基准、本轮 `turnCacheRead !== null` 且 `turnIn + turnCacheRead > 20_000`；骤降 `>= 25` 个百分点为 `warn`，骤降 `>= 50` 个百分点为 `danger`），将结果写入 `lastCacheDrop` 并随 `acp/usageUpdate` 广播。
3. [x] 在 `apps/vscode/src/webview/types.ts` 的 `ChatTurn` 中新增可选字段 `cacheDrop?: CacheDropInfo`，并在 `apps/vscode/src/webview/state/chatStore.ts` 处理 `acp/usageUpdate` 时，若存在 `lastCacheDrop` 则挂到当前会话最新一条 assistant turn 上（仅内存）。
4. [x] 在 `apps/vscode/src/webview/components/TelemetryBar.tsx` 根据 `lastCacheDrop?.severity` 复用 `valueWarn` / `valueDanger` 配色，并在 `⚡` 缓存指标处显示警示图标，tooltip 中补充上一轮与本轮命中率及未缓存 token 数。
5. [x] 在 `apps/vscode/src/webview/components/ChatTimeline.tsx` 复用 `KeepaliveGroupView` 的分割线视觉风格，在带有 `cacheDrop` 的回复后渲染一条紧凑的缓存丢失提示分割线（含前后命中率变化与未缓存量）。
6. [x] 运行 `pnpm run typecheck && pnpm run build`，确认 shared、daemon、vscode 三端编译通过。

### What we're NOT doing

- 不引入 SQLite 或本地持久化（刷新/重载后不保留历史 `cacheDrop` 提示）
- 不做可配置的阈值设置项或手动忽略/关闭按钮
- 不修改现有保活（keepalive）触发策略或自动发起补偿请求
- 不改动 `TelemetryBar` 的两行布局结构或新增独立弹窗/Toast

### How we'll know it works

1. 模拟或触发一次 `prompt > 20k` 且命中率较上一轮骤降 `>= 25%`（及 `>= 50%`）的回复后，底部 `⚡` 指标变为 warning（或 danger）色并显示警示图标，时间线中对应回复后出现缓存丢失分割线。
2. 紧接着再进行一轮缓存命中率正常的回复，底部 `⚡` 指标自动恢复默认样式，但上一轮时间线里的提示分割线仍在原位。
3. 首轮 cold start、无缓存字段的响应，以及 `prompt <= 20k` 的短对话，均不会触发任何警告样式或分割线。
