---
name: review-wheel-reinvention
description: >
  Audit code for reinvented wheels, fake-Effect imperative wrappers, legacy naming,
  and test boilerplate when existing dependencies (especially Effect 4: effect/http,
  effect/cli, effect/Schema, @effect/platform-node, @effect/vitest) already provide
  the capability. Use when asked to review code smells, run a periodic cleanup/audit,
  check whether something should use Effect instead of hand-written code, or replace
  hand-rolled routing, CLI parsing, validation, or test helpers.
---

# review-wheel-reinvention

定期审查代码中的「重复造轮子」和「假 Effect 套壳」坏味道，优先复用项目已有依赖。

## 审查流程

1. **先查已有依赖**：读取目标包的 `package.json`（及必要时 `node_modules/<pkg>/package.json` 的 `exports`），确认项目已经安装了哪些模块和版本。**不得**凭记忆猜测 API，使用前必须查 `.d.ts` 确认签名。
2. **按清单扫描坏味道**：先定位具体 `file:line`，不要凭感觉泛泛评价。
3. **输出结构化清单**：按影响排序列出问题、已有可复用 API 和改动范围。除非用户明确要求直接修复，否则先列出清单再改代码。
4. **修复后验证**：改完按 `AGENTS.md` 执行 `pnpm run lint:ast`、`typecheck`、受影响测试；收尾前跑 `pnpm run check`。

## 检查清单

### 1. HTTP 基础设施（`effect/http`、`@effect/platform-node`）

- **坏味道**：
  - 手写 `if (method === ... && pathname === ...)`、`startsWith(...)`、正则 `pathname.match(...)` 路由分发。
  - 手写 `toNodeRequestListener` 或全量 `Buffer.concat` / `arrayBuffer()` 缓冲请求与响应体。
  - 手写 Cookie 字符串拼接/解析（`cookie.split(';')`）或手动 query 参数校验。
  - `decodeURIComponent` 未捕获异常（导致非法编码返回 `500` 而非 `4xx`）。
  - 错误 HTTP method 统一落到末尾返回 `404`。
- **优先复用**：
  - `HttpRouter`（自带 `FindMyWay` 路由、`params`、`schemaParams`、`toHttpEffect`、`toWebHandler`）。
  - `HttpServerRequest`（`schemaBodyJson`、`schemaSearchParams`、`cookies`、`remoteAddress`、`fromWeb`）。
  - `HttpServerResponse`（`jsonUnsafe`、`setCookieUnsafe`、`redirect`、`uint8Array`、`file`、`toWeb`）。
  - `NodeHttpServer.makeHandler`（流式适配 Node `IncomingMessage` / `ServerResponse`，自动填充 `remoteAddress`）。

### 2. CLI 参数解析（`effect/cli`）

- **坏味道**：
  - 手写 `for` 循环 `parseArgs` 和大段 `if/else` 旗标分支。
  - `Number.parseInt(...)` 失败后静默忽略或回退成 `0`；缺少参数值时静默跳过。
  - 手写 `printUsage()` 维护 help 文案。
  - 两分支相同的死三元表达式或未使用的子命令分支。
- **优先复用**：
  - `effect/cli`（`Command`、`Flag`、`Argument`）统一声明子命令、参数类型校验、默认值与 help 文本。

### 3. 假 Effect（命令式套壳）

- **坏味道**：
  - 在 `Effect.gen` 内部用 `{ ok: true; value } | { ok: false; response }` 代替错误通道。
  - 每个 handler 重复写 `if (!isAuthorized(...)) return 401` / `if (!canAccess(...)) return 403`。
  - 到处嵌套 `.pipe(Effect.map(...), Effect.catch(...))` 而不是线性 `yield*` + `Effect.mapError`。
  - 在业务逻辑里直接 `fs.existsSync` / `statSync` / `readFileSync`，未做边界隔离或错误处理。
- **推荐写法**：
  - 用 `Data.TaggedError` 定义 HTTP/业务错误响应（如 `HttpErrorResponse`），通过 `Effect.fail` + `Effect.catchTag` 在路由边界收口。
  - 把鉴权/权限校验抽成返回 `Effect<void, HttpErrorResponse>` 的 guard（如 `requireAuthorized`）。
  - 参数与请求体统一用 `Schema` + `effect/http` 解码器在入口校验。
  - 用 `Context.Reference` 或 `Context.Service` 注入请求级上下文（如 `RemoteAddressOverride`），不要塞 `as never` 或假对象。

### 4. 测试坏味道（`@effect/vitest`）

- **坏味道**：
  - 为了读取默认配置（如 `lanEnabled: false`）而 `fs.mkdtempSync` 创建临时目录并在 `afterEach` 删除。
  - 构造了带 `dispose()` 的 handler/app 却从不释放。
  - 多个测试文件各自复制一套 `createDaemonHttpApp(...)` fake deps。
  - 使用 `as never` 强转测试 env。
  - 在 Effect 测试里还额外套 `toWebHandler` + `Effect.promise(() => app.request(...))`。
- **推荐写法**：
  - 统一使用 `@effect/vitest` 的 `it.effect` + `Effect.scoped`（或 `Layer.succeed` + `TestClock` / `Deferred`）。
  - 共享测试 client / fake deps 放到 `test/helpers/`。
  - HTTP 单元测试优先通过 `HttpRouter.toHttpEffect` + `HttpServerRequest.fromWeb` + `HttpServerResponse.toWeb` 直跑。
  - 遵守仓库 AST 规则（禁止 `Effect.runPromise` 出现在 vitest 中、禁止 `vi.mock` 等）。

### 5. 遗留命名与死代码

- **坏味道**：
  - 依赖已替换但类型/注释仍保留旧库名（如 `HonoBindings`、`without @hono/node-server`）。
  - 与设计文档（如 `docs/daemon-effect-migration.md`）承诺的技术栈不一致。
  - 仅用于旧实现、当前无人引用的导出函数或类型。
- **要求**：
  - 确认全仓库无引用后删除或重命名；架构变更同步更新对应文档。

## 输出格式

```markdown
| 位置 | 坏味道 | 现有可复用能力 | 优先级 |
| --- | --- | --- | --- |
| `path:line` | 具体现象 | 对应依赖与 API | 高 / 中 / 低 |
```

每个条目只写事实与证据，不泛泛建议。修复完成后按 `d-ste` 原则汇报改动与验证结果。
