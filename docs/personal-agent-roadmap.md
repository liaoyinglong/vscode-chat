# Personal Agent / BOT & NSH 跨平台客户端 Roadmap

> 状态：草稿（规划记录，暂不涉及代码实现）  
> 目标：在现有 `vscode-chat`（以 `packages/daemon` 为核心控制面）的基础上，从“单项目代码对话工具”演进为能管理个人日常事务、并能编排/管理多个项目会话的 **Personal Agent（BOT）**，优先通过 **NSH (Native Shell)** 构建跨 Windows / macOS / 手机端的原生客户端。

---

## 1. 背景与现状

目前仓库已经具备很好的底层基础，天然适合向 Personal Agent 演进：

- **`packages/daemon`**：已作为独立的 Effect 服务进程存在，包含 `httpApp`、`wsGateway`、`workspaceRuntimeService`、`sessionMessagingService`、`sessionStore`、`sqliteStore`、`pairingService`、`keepaliveService`，并通过 `agentBackend` 统一支持多后端（`acpClient` / `piBackend`）。
- **`packages/shared`**：集中维护 `daemonProtocol` / `protocol` 等前后端协议类型。
- **`packages/webui`**：已有一套基于 React 的 WebUI 与 Chat 组件。
- **`apps/vscode`**：VS Code 扩展客户端。

关键优势在于：**我们已经有了“Daemon 控制面 + 多客户端”的雏形**。后续无论是 NSH Desktop App、Mobile App，还是现有 VS Code 扩展和 WebUI，都可以共用同一套 Daemon 协议与状态。

---

## 2. 总体构想：两层分离

为了避免把“个人助理”和“单项目编码”混在一起，规划上明确拆成两层：

1. **Personal Agent / BOT 层（上层，不绑定单一仓库）**
   - 长期存在的个人助理身份（人设、偏好、规则、记忆）。
   - 处理个人日常事务（待办、信息整理、提醒、定时任务/巡检、跨项目汇总）。
   - 持有“编排能力”：可以决定在某个项目里创建会话、向会话派发指令、跟踪进度并汇报结果。
2. **Project Session 层（下层，沿用现有 Daemon 能力）**
   - 绑定具体项目（`workspace`）的编码会话。
   - 负责实际读代码、改代码、跑测试等项目内执行工作。
   - 对上层 BOT 暴露清晰的状态、事件与消息通道（复用 `sessionMessagingService`）。

这样一来，BOT 管理项目会话的典型流程是：

> 用户在 BOT 对话中提出目标 → BOT 判断需要改动项目 A → 在项目 A 创建（或复用）一个会话 → 派发明确任务并持续关注进度/状态 → 遇到需要决策或高风险操作时通知用户确认 → 完成后由 BOT 汇总结果反馈给用户。

---

## 3. 客户端选型：NSH (Native Shell) 的评估

### 适合的原因
- **一套代码跨端**：支持 Windows、macOS、Linux、iOS、Android（及 Web），符合“先做 Desktop，再扩展手机端”的路径。
- **原生渲染与性能**：底层调用各平台原生 UI/渲染栈（macOS AppKit / Core Animation、Windows Win32 / Direct2D / DirectWrite、移动端原生视图），相比 Electron 内存占用更低、启动更快。
- **TSX 开发体验**：支持 TSX（QuickJS 运行时）或 Rust，逻辑层和协议层更容易与现有 TypeScript 体系衔接。

### 需要提前验证的边界与风险
- **UI 层不能直接照搬 `packages/webui`**：`packages/webui` 基于 React + DOM + CSS，而 NSH 使用原生视图。可复用的是 **协议类型、API/WS 客户端和状态归约逻辑**，UI 组件需要按 NSH 重新实现。
- **QuickJS 运行时兼容性**：如果复用 `packages/shared` 或客户端工具包，需确认依赖（如 Node 内置模块、较重的运行时库）在 QuickJS 下是否可用。
- **富内容对话体验**：Chat 场景重度依赖流式消息渲染、长列表滚动性能、Markdown/代码块渲染、diff 展示、快捷键、系统托盘与原生通知，需在 Phase 0 先做最小验证。

---

## 4. 分阶段 Roadmap

### Phase 0：架构对齐与 NSH 技术验证（Spike）
- [ ] 在 Windows/macOS 上跑通一个最小 NSH Desktop 壳子，能连接本地 `packages/daemon`（HTTP/WS + `pairingService` 鉴权）
- [ ] 验证 `@vscode-chat/shared` 协议类型与 WS 客户端逻辑在 NSH TSX (QuickJS) 中的复用方式
- [ ] 验证流式消息渲染、Markdown/代码块、系统通知与托盘等关键能力
- [x] 明确 BOT 层的运行位置：已确定先作为 `packages/daemon` 内的内置模块（可直接内部调用 `workspaceRuntimeService`、`sessionMessagingService` 等服务）

### Phase 1：NSH Desktop App MVP（多项目客户端）
- [ ] 项目/Workspace 列表与切换
- [ ] 会话列表、新建会话、查看历史会话
- [ ] 基础聊天视图（流式输出、基础工具调用卡片、错误/断开重连状态）
- [ ] Daemon 连接与配对管理（含启动/连接提示，不强依赖用户手动查端口）

### Phase 2：BOT 实体与个人空间
- [ ] 引入一等公民 `BOT` 概念（独立于具体项目，可拥有名称、职责/系统提示词、工具权限、记忆范围）
- [ ] 提供 BOT 专属对话视图与简单的个人日常工作台（如待办/收件箱/提醒草稿）
- [ ] 支持基础的触发/定时任务机制（例如每日汇总、定期检查某项状态）

### Phase 3：BOT 编排与管理项目会话
- [ ] 为 BOT 提供受控的项目会话管理工具（概念上如：列出项目、创建会话、读取状态/摘要、向会话发消息）
- [ ] 复用 `sessionMessagingService` 实现 BOT → Project Session 的指令下发与结果回传
- [ ] 在 UI 中清晰区分消息来源（用户 / BOT / 子会话回报），便于审计和随时接管
- [ ] 加入安全护栏：
  - 高风险操作/跨项目写入的确认机制（或按项目配置白名单）
  - 最大自动对话轮次 / 频率限制，防止 BOT 与会话无限互发消息
  - 支持用户随时暂停、接管或关闭某个被托管会话

### Phase 4：手机端伴侣（NSH iOS / Android）
- [ ] 复用 NSH 客户端代码与 `pairingService` 连接桌面端 Daemon（明确远程连接方式：局域网 / VPN / 中继）
- [ ] 聚焦移动端高频轻量场景：接收 BOT 通知、快捷回复、审批待确认操作、查看活跃会话进度
- [ ] 不追求在手机端复刻桌面端全部重操作（如复杂 diff/编辑）

### Phase 5：个人日常生态集成（远期）
- [ ] 按需接入日历、笔记、提醒、外部 IM 等个人日常工具
- [ ] 沉淀 BOT 的长期记忆与主动工作流（Proactive routines）
- [ ] 支持多 BOT 分工（例如：个人助理 BOT + 项目巡检 BOT + 信息整理 BOT）

---

## 5. 已确认决策与待讨论问题

### 已确认
- **BOT 运行位置**：作为 `packages/daemon` 内的**内置模块**，直接内部调用现有服务（如项目运行时与会话消息服务），降低跨进程复杂度。
- **首批目标场景**：同时覆盖两类——(1) 个人日常事务（待办/每日总结）；(2) 在项目中创建会话并由 BOT 跟踪推进。
- **BOT 操作项目会话的默认策略**：默认**确认后再执行**（先草拟并等待用户确认），同时支持通过配置（如按 BOT 或按项目）切换为自动运行模式。

### 待讨论
1. **共享边界怎么划？** 是否需要从 `packages/webui` 抽离一份无 DOM 依赖的客户端核心层（API/WS/状态），供 WebUI、VS Code 和 NSH 共用？
2. **跨平台节奏**：Phase 0–1 是否先以 Windows 为主、顺带保证 macOS 兼容，等 Desktop 稳定后再开手机端？
