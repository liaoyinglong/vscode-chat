# Daemon Effect v4 Migration Roadmap

> **状态：已完成并上线运行（2026-12-19）**
>
> - 实际安装的 `effect@4.2.1` 使用 `Context.Service`（无 `ServiceMap` 模块），`@effect/vitest@4.2.1` 原生兼容 Vitest 5，`@effect/platform-node/NodeWS` 托管 `WebSocket` / `WebSocketServer`（已移除直接依赖 `ws`、`@types/ws`、`hono`、`@hono/node-server`、`@hono/zod-validator`、`zod`）。
> - `packages/daemon` 已由 `mainRuntime.ts` 的 `makeDaemonMainLayer` 驱动运行（`daemon.log` 为单一写入者 NDJSON 异步管道），`httpApp.ts` 已收缩为极简基础设施外壳，所有业务接口已收敛至强类型 WS RPC 并完成 `packages/webui` 切换。
> - `apps/vscode` 已通过 `@vscode-chat/daemon/client` 隔离服务端运行时（`dist/extension.js` 中 `platform-node` / `node:sqlite` 命中数为 0）。
> - Vite 8（Rolldown）打包 `effect/Schema` 实测：app 模式仅 `72.86 kB | gzip: 24.18 kB`；lib 模式未 tree-shake 前可达 `2609.46 kB | gzip: 618.68 kB`，后续若扩展端直接消费 `effect/Schema` 需留意 Rolldown tree-shaking 配置。
> - 提交记录：`e339271`、`9e0217a`、`905e5d1`、`e801a3a`。

## 1. 背景与目标

当前 `packages/daemon`（约 8,700 行源码，17 个 Vitest 测试文件 / 89 个用例）存在两个核心痛点：

- **可测试性受限**：`DaemonServer`（`server.ts`）与 `WorkspaceRuntime`（`workspaceRuntime.ts`）在构造函数内部直接实例化具体依赖（`WorkspaceRuntimeManager`、`AgyAcpClient`、`PiBackend`、`DuneSqliteStore`、`http.Server`、`WebSocketServer`、`setInterval`），且 `server.ts` 与 `sqliteStore.ts` 存在散落的 `setInterval` 定时器，导致核心编排链路难以做无副作用、确定性的内存级集成测试。
- **可观测性薄弱**：目前仅有一条 `log?: (msg: string) => void` 字符串回调，缺少结构化字段、调用链上下文（`traceId`、`workspaceKey`、`sessionId`、`agentId`、`rpcMethod`）、耗时追踪与统一错误分类。

本次规划将 `packages/daemon` 全面迁移至 **Effect v4**（当前 `4.2.1` 系列，运行环境 Node `v25.8.2` 满足 `@effect/platform-node` >= 22.19 要求），以获得：

1. **原生依赖注入与分层测试**：通过 `ServiceMap` + `Layer` 替换硬编码实例化，核心编排可直接注入内存 SQLite（`:memory:`）与 Fake `AgentBackend`。
2. **确定性并发与时间控制**：用 `Fiber`、`Scope`、`Schedule`、`PubSub`、`Ref` 管理子进程、WebSocket 订阅/广播、`keepalive` 与 SQLite GC 调度，测试侧用 `TestClock` 零等待验证超时与倒计时。
3. **开箱即用的结构化可观测性**：原生 `Effect.log*`、`Effect.annotateLogs`、`Effect.withSpan` 与 `Metric`，预留 `@effect/opentelemetry` 接入点。
4. **极简 HTTP 外壳 + 全业务 WS RPC**：消除 WebUI 与 Daemon 间 HTTP REST 与 WS RPC 双协议重复维护；HTTP 仅保留静态资源、Cookie 鉴权、探活/关闭、CLI 短命本地接口（`/api/sessions/:id` 与 `/api/sessions/:id/send`）及 WS Upgrade，其余业务接口统一收敛到强类型 WS 通道。

---

## 2. 技术栈替换与跨包影响

### 2.1 依赖替换清单

Effect v4 将原 `@effect/platform` 的核心抽象合并进了 `effect` 主包，Node 运行时绑定由 `@effect/platform-node` 同版本（lockstep `4.x`）提供：

| 模块 | 现有方案 | Effect v4 方案 |
| :--- | :--- | :--- |
| **核心运行时 / DI** | 手写类 + 构造函数 `new` | `effect`（`ServiceMap`、`Layer`、`Scope`、`Ref`、`PubSub`、`Data.TaggedError`） |
| **Schema 与校验** | `zod` + `@hono/zod-validator` | `effect/Schema`（**统一沉淀到 `packages/shared` 作为单一真相源**，`daemon`/`webui`/`apps/vscode` 三端共享类型与运行时编解码；仅引入纯平台无关的 `effect` 主包，`@effect/platform-node` 与 `node:sqlite` 严格限制在 `packages/daemon` 服务端） |
| **HTTP 基础设施外壳** | `hono` + `@hono/node-server`（含大量业务 REST） | `effect` 极简 `HttpRouter` + `@effect/platform-node`（`NodeHttpServer`、`NodeRuntime`），仅保留 `/dashboard*`、`/api/auth/*`、`/health`、`/api/shutdown`、`/api/sessions/:id`、`/api/sessions/:id/send`、`/ws`（废弃 `GET/PATCH /api/config`，统一走 WS `config/update`） |
| **WebSocket 服务** | `ws` + 手写 `clientSubs` Map | `effect` `Socket` + `HttpServerRequest.upgrade` + **`Ref`（连接与订阅注册表）+ `PubSub`/单连接写队列**（保留 `activeClients`/`activeSubscriptions` 统计与 `PanelSubscription` 状态） |
| **定时与调度** | `setInterval`（`keepaliveTimer`、`sqliteStore.gcTimer`）+ `Date.now()` | `Schedule` + `Fiber` + `Clock` |
| **可观测性** | `log?: (msg: string) => void` | `Effect.log*` + `Effect.annotateLogs` + `Effect.withSpan` |
| **测试框架** | `vitest`（当前 `^5.1.2`）+ 手动 mock | `@effect/vitest`（`it.effect`、`it.scoped`、`TestClock`、`TestLayer`；若暂不兼容 Vitest 5，以轻封装 Vitest helper + `ManagedRuntime` 作为备选） |

### 2.2 跨包契约与运行时边界影响

- **`apps/vscode`（允许接入纯 `effect`，但必须隔离服务端 Node 运行时）**：
  - 当前 `apps/vscode/src/extension/daemonClient.ts` 与 `extension.ts` 直接从 `@vscode-chat/daemon`（`packages/daemon/src/index.ts`）导入 `ensureDaemonRunning`、`getRunningDaemon`、`requestDaemonShutdown`、`DEFAULT_DAEMON_CONFIG`、`getDaemonConfigPath`、`loadDaemonConfig`、`saveDaemonConfig`、`normalizeWorkspacePath`、`resolveQuotaGroupKey`，并经 `apps/vscode/vite.config.ext.mts` 打包进运行在 Electron Node 环境的 `dist/extension.js`。
  - 允许 `apps/vscode` 接入纯平台无关的 `effect` / `effect/Schema`（消费 `packages/shared` 的单一契约真相源）；但由于 VS Code Extension Host 的 Electron Node 不一定满足 `@effect/platform-node` >= 22.19 或 `node:sqlite`，仍需将上述客户端/配置/生命周期原语抽离到独立子导出（如 `@vscode-chat/daemon/client`）或下沉至 `@vscode-chat/shared`，避免把 daemon 服务端代码打进插件包。本次迁移保持 WebSocket JSON 消息格式兼容，不重写扩展主逻辑。
- **`packages/shared`（升级为 `effect/Schema` 契约单一真相源）**：
  - 引入纯平台无关的 `effect`（`4.x`），将 `packages/shared/src/daemonProtocol.ts` 中的 `DaemonClientMessage`、`DaemonServerMessage`、`DaemonBroadcastEvent` 及全部 WS RPC（含补充的 `dashboard/*`、`pairing/*`、`workspaces/*`、`keepalive/session`、`keepalive/bulk`、`quotas/refresh` 等）统一用 `effect/Schema` 定义，消除 daemon 校验与客户端类型双份维护。
- **`packages/webui`（同步改造业务调用方、复用共享 Schema 并清理 Hono 依赖）**：
  - 除 `packages/webui/src/api.ts`（原通过 `hono/client` 的 `hc<DaemonAppType>('/')` 调用）外，还需一并改造直接裸调业务 `fetch` 的 `App.tsx`（`/api/workspaces`）、`ChatsView.tsx`（`/api/workspaces`）、`PairingView.tsx`（`/api/pairing*`、`/api/workspaces`）以及 `wsClient.ts`。
  - 允许 `packages/webui` 复用 `packages/shared` 的 `effect/Schema` 做 WS RPC 强类型与运行时解码校验（严格禁止引入 `@effect/platform-node` / `node:*`；本次不重写 SolidJS 组件状态层）。
  - 登录/登出/探活（`/api/auth/pair`、`/api/auth/logout`、`/api/auth/me`、`/health`）继续走轻量 `fetch`，其余业务统一走强类型 WS RPC Client。
  - 移除 Hono 时同步清理 `packages/webui/package.json` 中的 `hono` 与 `@vscode-chat/daemon` 依赖，以及 `packages/daemon/package.json` 中的 `exports["./httpApp"]`。

---

## 3. 目标分层架构

```text
Transport Layer
 ├── MinimalHttpShellLive (HttpRouter + NodeHttpServer: /dashboard*, /health, /api/auth/*, /api/shutdown, /api/sessions/:id[/send], /ws)
 ├── WsGatewayLive (Socket + Schema + Ref 连接/订阅注册表 + PubSub/写队列 + 连接级 isLoopback 鉴权上下文)
 └── PairingServiceLive (LAN 开关与配对 Token 管理，强校验 isLoopback)
        │
Orchestration Layer
 ├── WorkspaceRuntimeManagerLive (Ref + Scope 管理多 Workspace / Agent / Session)
 └── SessionMessagingServiceLive (跨会话消息路由与 SendSessionError 错误映射)
        │
Runtime & Scheduling Layer
 ├── KeepaliveServiceLive (Fiber + Schedule + TestClock 可测)
 └── AgentBackendFactoryLive (基于 agentBackend.ts 的 AgentBackend Service 抽象)
        ├── AgyAcpClient (Scope 管理子进程 + Stream / Queue 事件流)
        └── PiBackend (Scope 管理子进程 + Stream / Queue 事件流)
        │
Infrastructure Layer
 ├── SqliteStoreLive (包装 node:sqlite DatabaseSync，gcTimer 归入 Scope + Schedule，测试无缝切 :memory:)
 ├── DaemonConfigLive / ModelConfigCacheLive / SkillScannerLive / UsageServiceLive / ModelPricingLive
 └── TelemetryLive (结构化 NDJSON Logger + 单一写入者异步磁盘队列 + Span/TraceId 上下文)
```

### 3.1 日志落盘与轮转设计

沿用 `lifecycle.ts` 既有的路径与配额策略（`~/.duneagent/daemon.log`、单文件上限 `10 MB`、总大小上限 `100 MB`、保留 `15 天`），将其从同步 `statSync + appendFileSync` 升级为 Effect 原生结构化日志管道：

- **单一写入者与 Windows 轮转安全**：后台启动（`lifecycle.ts` `spawn`）不再将子进程 `stdout`/`stderr` 直接绑定到 `daemon.log`（改为 `ignore` 或独立的早期启动错误文件 `daemon.boot.log`），由 Effect Logger Fiber 独占 `daemon.log` 的打开、写入与轮转，避免 Windows 下因句柄被进程自身占用导致 `fs.renameSync` 抛出 `EBUSY`/`EPERM` 从而静默轮转失败。
- **双路输出（NDJSON + TTY）**：通过 `Logger.make` 将 `Effect.log*`、`Effect.annotateLogs`（`traceId`、`workspaceKey`、`sessionId`、`agentId`、`rpcMethod`）及 `Span` 耗时序列化为单行 NDJSON 写入 `daemon.log`；仅在 `process.stderr.isTTY` 为真时同步输出精简可读行到终端。
- **异步批量写盘与优雅刷盘**：使用 `Queue` + 后台写入 `Fiber`（绑定 `Scope`）批量追加写入，避免高频日志阻塞事件循环；Daemon 退出或重启时由 `Scope` finalizer 自动 flush 剩余缓冲，防止丢失崩溃/退出前日志。
- **自动轮转与清理**：写入 `Fiber` 按累计字节数关闭句柄并触发轮转归档（`daemon.log.<timestamp>`）与过期/超限清理，保持与既有 `rotateDaemonLog` / `pruneDaemonLogs` 一致的磁盘上限。
- **测试隔离**：测试默认注入内存 `Logger` Layer（不污染本地 `~/.duneagent/daemon.log`），仅轮转专项测试使用临时目录验证。

### 3.2 WS 权限上下文与传输层关键行为约束

- **连接级 `isLoopback` 权限固化**：HTTP 层的 `/api/pairing*` 原本强依赖 `isLoopback(req.socket.remoteAddress)` 限制仅本机可管理配对 token 与 LAN 开关。迁至 WS RPC 后，必须在 **WS Upgrade 阶段**即将 `isLoopback` 与鉴权来源绑定到连接级上下文，并在 `pairing/*` RPC handler 内强校验 `isLoopback`，防止已配对的局域网设备越权操作。
- **端口冲突自动回退**：保留现有 `server.ts` 启动时若指定端口触发 `EADDRINUSE` 自动回退到随机端口 `0` 并回读 `actualPort` 写入 `daemon.json` 的行为。

---

## 4. 实施里程碑（M1 → M6）

> 约束：每个里程碑完成后均需通过 `pnpm run check`（`lint:ast && typecheck && test && build`），且迁移期间不擅自重启正在运行的 `duneagent` 守护进程。

### M1：Effect v4 底座、工具链准入与可观测性基建
- **工具链准入 Gate**：在 `packages/shared` 与 `packages/daemon` 安装同版本 `effect`（`4.x`），在 `packages/daemon` 安装 `@effect/platform-node`、`@effect/vitest`（`4.x`）；先跑通 1 个最小 `ServiceMap + Layer + HttpRouter + Socket + Schema + TestClock` 冒烟用例，验证当前 `typescript ^7.0.2`、`vitest ^5.1.2`、`@types/node ^26.6.12` 以及 `packages/webui` / `apps/vscode`（Vite 8 / Rolldown）打包 `effect/Schema` 后的 `pnpm run check` 与产物体积（若 `@effect/vitest` 暂不兼容 Vitest 5，先落地轻封装 Vitest `itEffect` helper 备选）。
- **解耦扩展端服务端运行时边界**：抽离供 `apps/vscode` 使用的客户端/配置/生命周期原语（`@vscode-chat/daemon/client` 或下沉至 `@vscode-chat/shared`），允许使用纯 `effect` / `effect/Schema`，但严格隔离 `@effect/platform-node` 与 `node:sqlite`。
- 定义基础错误体系（`Data.TaggedError` 覆盖 Config / Store / Backend / Auth / Rpc / SessionMessaging，对齐 `sessionMessaging.ts` 中的 `SendSessionError`），消除静默吞错。
- 搭建结构化 Logger 与 Tracing 上下文规范（见 3.1 节：单一写入者 NDJSON 异步落盘 + Windows 安全轮转 + `traceId`/`workspaceKey`/`sessionId`/`agentId` 注解），遵守 `rules/no-console.yml`。

### M2：基础设施与存储层 Effect 化
- 将以下模块迁移为 `ServiceMap.Service` + `Layer`：
  - `config.ts`（同时保留给 `apps/vscode` 的纯函数/轻量导出）
  - `sqliteStore.ts`（保留 `node:sqlite`，支持 `:memory:` 测试层，并将 `gcTimer = setInterval(...)` 迁至 `Scope` + `Schedule`）
  - `sessionStore.ts`
  - `modelConfigCache.ts`
  - `skillScanner.ts`
  - `modelPricingService.ts`
  - `usageService.ts`
- 重写并扩展上述模块的单元测试。

### M3：Keepalive 与 Backend 生命周期 Effect 化
- `keepalive.ts`（及 `server.ts` 中的 `keepaliveTimer`）：改用 `Schedule` + `Fiber` + `Ref`，用 `TestClock` 零等待验证 10s tick、重启倒计时恢复、取消与超时。
- `agentBackend.ts`、`acpClient.ts` & `piBackend.ts`：以 `agentBackend.ts` 为统一 `AgentBackend` Service 抽象落点，用 `Scope` 管理子进程生命周期与清理，用 `Stream` / `PubSub` 替代手写事件回调。

### M4：`WorkspaceRuntime` 与会话消息编排层 Effect 化
- 重写 `workspaceRuntime.ts` 与 `sessionMessaging.ts`，注入 M2/M3 的 Service Layer，管理多 Workspace / 多 Agent / 多 Session 状态。
- 构建 Fake `AgentBackend` Layer，补齐 `prompt/send`、历史上下文注入（`historyContext.ts`）、跨会话消息路由、事件广播与异常传播的内存级集成测试。

### M5a：传输层等价替换与 `server.ts` 拆分（移除 Hono 与 `ws`）
- 将 1556 行的 `server.ts` 拆分为 `HttpShell`、`WsGateway`、`PairingService` 等独立 Service。
- 用 Effect `HttpRouter` + `NodeHttpServer` + `Socket` + `effect/Schema` + `Ref`（连接/订阅注册表）+ `PubSub`/写队列 等价替换 `hono`、`@hono/node-server`、`@hono/zod-validator`、`zod`、`ws`、`@types/ws`。
- 此阶段**暂保留现有 HTTP 路由语义**，确保既有 `server.test.ts`、`pairing.test.ts`、`sessionRead.test.ts`、`sessionSend.test.ts` 全部绿灯通过，同时落实 `EADDRINUSE` 端口回退与 WS Upgrade 连接级 `isLoopback` 上下文。

### M5b：业务接口收敛至 WS RPC 与 `packages/webui` 同步改造
- 在 `packages/shared/src/daemonProtocol.ts` 中以 `effect/Schema` 统一定义并扩展全部 WS RPC 与广播事件契约（新增 `dashboard/*`、`pairing/*`、`workspaces/*`、`keepalive/session`、`keepalive/bulk`、`quotas/refresh`），实现 `daemon` / `webui` / `apps/vscode` 三端单一真相源，并在 `pairing/*` 中强校验连接级 `isLoopback`。
- HTTP 层收缩为极简外壳，仅保留：
  1. `/dashboard` & `/dashboard/*`（WebUI 静态资源托管）
  2. `/api/auth/pair`、`/api/auth/logout`、`/api/auth/me`（浏览器 `HttpOnly` Cookie 鉴权，供后续 WS 握手携带）
  3. `/health`、`/api/shutdown`（CLI 短命进程探活与停机）
  4. `/api/sessions/:id`、`/api/sessions/:id/send`（供 `cli.ts` 短命命令 `session read` / `session send` 调用）
  5. `/ws`（HTTP Upgrade 入口）
  并移除其余业务 REST 与 `GET/PATCH /api/config`。
- 同步改造 `packages/webui` 全部业务调用方（`api.ts`、`wsClient.ts`、`App.tsx`、`ChatsView.tsx`、`PairingView.tsx`），清理 `packages/webui/package.json` 的 `hono` / `@vscode-chat/daemon` 依赖及 `packages/daemon/package.json` 的 `exports["./httpApp"]`。

### M6：CLI / Lifecycle 收尾与全链路验证
- 更新 `cli.ts`、`lifecycle.ts` 与 `index.ts`：daemon 主进程使用 `NodeRuntime.runMain` 组装完整 `MainLive` Layer，同时确保 `apps/vscode` 仅依赖不含 `@effect/platform-node` / `node:sqlite` 的客户端入口、`lifecycle.ts` 遵守 3.1 节日志单一写入者策略。
- 补齐 `DaemonServer` HTTP + WS 端到端测试（含 `TestLayer`、LAN vs Loopback 权限边界、端口回退）及真实进程级 Smoke 测试。
- 同步更新 [testing-roadmap.md](./testing-roadmap.md) 与相关文档，确保全仓库 `pnpm run check` 绿灯通过。
