# Daemon Effect v4 Migration Roadmap

## 1. 背景与目标

当前 `packages/daemon`（约 8,700 行源码，14 个 Vitest 测试文件 / 71 个用例）存在两个核心痛点：

- **可测试性受限**：`DaemonServer`（`server.ts`）与 `WorkspaceRuntime`（`workspaceRuntime.ts`）在构造函数内部直接实例化具体依赖（`WorkspaceRuntimeManager`、`AgyAcpClient`、`PiBackend`、`DuneSqliteStore`、`http.Server`、`WebSocketServer`、`setInterval`），导致核心编排链路难以做无副作用、确定性的内存级集成测试。
- **可观测性薄弱**：目前仅有一条 `log?: (msg: string) => void` 字符串回调，缺少结构化字段、调用链上下文（`traceId`、`workspaceKey`、`sessionId`、`agentId`、`rpcMethod`）、耗时追踪与统一错误分类。

本次规划将 `packages/daemon` 全面迁移至 **Effect v4**（当前 `4.2.1` 系列，运行环境 Node `v25.8.2` 满足 `@effect/platform-node` >= 22.19 要求），以获得：

1. **原生依赖注入与分层测试**：通过 `ServiceMap` + `Layer` 替换硬编码实例化，核心编排可直接注入内存 SQLite（`:memory:`）与 Fake `AgentBackend`。
2. **确定性并发与时间控制**：用 `Fiber`、`Scope`、`Schedule`、`PubSub`、`Ref` 管理子进程、WebSocket 广播与 `keepalive` 调度，测试侧用 `TestClock` 零等待验证超时与倒计时。
3. **开箱即用的结构化可观测性**：原生 `Effect.log*`、`Effect.annotateLogs`、`Effect.withSpan` 与 `Metric`，预留 `@effect/opentelemetry` 接入点。
4. **极简 HTTP 外壳 + 全业务 WS RPC**：彻底消除 HTTP REST 与 WS RPC 双协议重复维护；HTTP 仅保留静态资源、Cookie 鉴权、探活/关闭与 WS Upgrade，全部业务接口收敛到单一强类型 WS 通道。

---

## 2. 技术栈替换与跨包影响

### 2.1 依赖替换清单

Effect v4 将原 `@effect/platform` 的核心抽象合并进了 `effect` 主包，Node 运行时绑定由 `@effect/platform-node` 同版本（lockstep `4.x`）提供：

| 模块 | 现有方案 | Effect v4 方案 |
| :--- | :--- | :--- |
| **核心运行时 / DI** | 手写类 + 构造函数 `new` | `effect`（`ServiceMap`、`Layer`、`Scope`、`Ref`、`PubSub`、`Data.TaggedError`） |
| **Schema 与校验** | `zod` + `@hono/zod-validator` | `effect/Schema`（运行时校验 + TS 类型 + WS RPC 契约统一） |
| **HTTP 基础设施外壳** | `hono` + `@hono/node-server`（含大量业务 REST） | `effect` 极简 `HttpRouter` + `@effect/platform-node`（`NodeHttpServer`、`NodeRuntime`），仅保留静态资源 / Cookie 鉴权 / `/health` / `/api/shutdown` / `/ws` |
| **WebSocket 服务** | `ws` + 手写 `clientSubs` Map | `effect` `Socket` + `HttpServerRequest.upgrade` + `PubSub` 广播（承载全部业务 RPC 与流式事件） |
| **定时与调度** | `setInterval` + `Date.now()` | `Schedule` + `Fiber` + `Clock` |
| **可观测性** | `log?: (msg: string) => void` | `Effect.log*` + `Effect.annotateLogs` + `Effect.withSpan` |
| **测试框架** | `vitest` + 手动 mock | `@effect/vitest`（`it.effect`、`it.scoped`、`TestClock`、`TestLayer`） |

### 2.2 跨包契约影响

- **`packages/webui`（需同步改造）**：
  - `packages/webui/src/api.ts` 当前通过 `hono/client` 的 `hc<DaemonAppType>('/')` 调用业务 REST 接口（如 workspaces、config、pairing 等）。
  - 改为“极简 HTTP 外壳 + 全业务 WS”后，除登录/登出/探活（`/api/auth/pair`、`/api/auth/logout`、`/api/auth/me`、`/health`）继续走轻量 `fetch` 外，其余所有业务操作统一收敛到共享的 WS RPC Client，不再维护 HTTP REST 强类型客户端。
- **`apps/vscode`（保持协议兼容）**：
  - 保持 WebSocket JSON 消息格式（`DaemonClientMessage`、`DaemonServerMessage`、`DaemonBroadcastEvent`）不变，`apps/vscode/src/extension/daemonClient.ts` 无需重写即可无缝对接。

---

## 3. 目标分层架构

```text
Transport Layer
 ├── MinimalHttpShellLive (极简 HttpRouter + NodeHttpServer: /dashboard/*, /health, /api/auth/*, /api/shutdown, /ws)
 └── WsGatewayLive (全业务 WS RPC 分发 + PubSub 事件广播, Socket + Schema)
        │
Orchestration Layer
 └── WorkspaceRuntimeManagerLive (Ref + Scope 管理多 Workspace / Agent / Session)
        │
Runtime & Scheduling Layer
 ├── KeepaliveServiceLive (Fiber + Schedule + TestClock 可测)
 └── AgentBackendFactoryLive
        ├── AgyAcpClient (Scope 管理子进程 + Stream / Queue 事件流)
        └── PiBackend (Scope 管理子进程 + Stream / Queue 事件流)
        │
Infrastructure Layer
 ├── SqliteStoreLive (包装 node:sqlite DatabaseSync，测试无缝切 :memory:)
 ├── DaemonConfigLive / SkillScannerLive / UsageServiceLive / ModelPricingLive
 └── TelemetryLive (结构化 NDJSON Logger + 异步磁盘队列 + Span/TraceId 上下文)
```

### 3.1 日志落盘与轮转设计

沿用 `lifecycle.ts` 既有的路径与配额策略（`~/.duneagent/daemon.log`、单文件上限 `10 MB`、总大小上限 `100 MB`、保留 `15 天`），将其从同步 `statSync + appendFileSync` 升级为 Effect 原生结构化日志管道：

- **双路输出（NDJSON + TTY）**：通过 `Logger.make` 将 `Effect.log*`、`Effect.annotateLogs`（`traceId`、`workspaceKey`、`sessionId`、`agentId`、`rpcMethod`）及 `Span` 耗时序列化为单行 NDJSON 写入 `daemon.log`；仅在 `process.stderr.isTTY` 为真时同步输出精简可读行到终端。
- **异步批量写盘与优雅刷盘**：使用 `Queue` + 后台写入 `Fiber`（绑定 `Scope`）批量追加写入，避免高频日志阻塞事件循环；Daemon 退出或重启时由 `Scope` finalizer 自动 flush 剩余缓冲，防止丢失崩溃/退出前日志。
- **自动轮转与清理**：写入 `Fiber` 按累计字节数触发轮转归档（`daemon.log.<timestamp>`）与过期/超限清理，保持与既有 `rotateDaemonLog` / `pruneDaemonLogs` 一致的磁盘上限。
- **测试隔离**：`@effect/vitest` 单元测试与集成测试默认注入内存 `Logger` Layer（不污染本地 `~/.duneagent/daemon.log`），仅轮转专项测试使用临时目录验证。

---

## 4. 实施里程碑（M1 → M6）

> 约束：每个里程碑完成后均需通过 `pnpm run check`（`lint:ast && typecheck && test && build`），且迁移期间不擅自重启正在运行的 `duneagent` 守护进程。

### M1：Effect v4 底座与可观测性基建
- 在 `packages/daemon` 安装 `effect`、`@effect/platform-node`、`@effect/vitest`（统一 `4.x` 版本）。
- 定义基础错误体系（`Data.TaggedError` 覆盖 Config / Store / Backend / Auth / Rpc 错误），消除静默吞错。
- 搭建结构化 Logger 与 Tracing 上下文规范（见 3.1 节：NDJSON 异步落盘 + `10 MB / 100 MB / 15 天` 轮转 + `traceId`/`workspaceKey`/`sessionId`/`agentId` 注解），遵守 `rules/no-console.yml`。

### M2：基础设施与存储层 Effect 化
- 将以下模块迁移为 `ServiceMap.Service` + `Layer`：
  - `config.ts`
  - `sqliteStore.ts`（保留 `node:sqlite`，支持 `:memory:` 测试层）
  - `sessionStore.ts`
  - `skillScanner.ts`
  - `modelPricingService.ts`
  - `usageService.ts`
- 使用 `@effect/vitest` 重写并扩展上述模块的单元测试。

### M3：Keepalive 与 Backend 生命周期 Effect 化
- `keepalive.ts`：改用 `Schedule` + `Fiber` + `Ref`，用 `TestClock` 零等待验证 10s tick、重启倒计时恢复、取消与超时。
- `acpClient.ts` & `piBackend.ts`：统一抽象 `AgentBackend` 服务接口，用 `Scope` 管理子进程生命周期与清理，用 `Stream` / `PubSub` 替代手写事件回调。

### M4：`WorkspaceRuntime` 编排层 Effect 化
- 重写 `workspaceRuntime.ts`，注入 M2/M3 的 Service Layer，管理多 Workspace / 多 Agent / 多 Session 状态。
- 构建 Fake `AgentBackend` Layer，补齐 `prompt/send`、历史上下文注入（`historyContext.ts`）、事件广播与异常传播的内存级集成测试。

### M5：极简 HTTP 外壳 + 全业务 WS 传输层替换（移除 Hono 与 `ws`）
- 用 Effect 极简 `HttpRouter` + `NodeHttpServer` 替换 `httpApp.ts` 中的 Hono 与 `@hono/zod-validator`，仅保留 4 类基础设施路由：
  1. `/dashboard` & `/dashboard/*`（WebUI 静态资源托管）
  2. `/api/auth/pair`、`/api/auth/logout`、`/api/auth/me`（浏览器 `HttpOnly` Cookie 鉴权，供后续 WS 握手携带）
  3. `/health`、`/api/shutdown`（CLI 短命进程探活与停机）
  4. `/ws`（HTTP Upgrade 入口）
- 用 Effect `Socket` + `effect/Schema` + `PubSub` 替换 `server.ts` 中的 `ws` 与手写 `clientSubs` Map，并将原 HTTP 业务接口（`workspaces`、`config`、`pairing` 等）全部收敛至 WS RPC，同时保持既有 `apps/vscode` WS 消息兼容。
- 同步改造 `packages/webui/src/api.ts`：鉴权/探活走轻量 `fetch`，业务接口统一走 WS RPC Client；从 `packages/daemon/package.json` 移除 `hono`、`@hono/node-server`、`@hono/zod-validator`、`zod`、`ws`、`@types/ws`。

### M6：CLI / Lifecycle 收尾与全链路验证
- 更新 `cli.ts`、`lifecycle.ts` 与 `index.ts`，使用 `NodeRuntime.runMain` 组装完整 `MainLive` Layer。
- 补齐 `DaemonServer` HTTP + WS 端到端测试（`TestLayer`）及真实进程级 Smoke 测试。
- 同步更新 [testing-roadmap.md](./testing-roadmap.md) 与相关文档，确保全仓库 `pnpm run check` 绿灯通过。
