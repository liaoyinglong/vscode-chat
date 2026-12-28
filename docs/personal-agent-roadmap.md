# Personal Agent & NSH 原生客户端 Roadmap

> 状态：已对齐定位（NSH Spike 已通过，准备进入实施）  
> 目标：以 `packages/daemon` 为统一后台控制面，打造**原生优先（NSH）的桌面/移动伴侣应用**，整合 **Dashboard 概览** 与 **轻量级 Personal Agent（个人工作助理）**；WebUI 退居最后的 fallback。  
> 核心边界：**Personal Agent 只管个人日常工作流与信息收尾，不管“项目怎么实现”**；具体仓库内的编码对话统一留在 VS Code 扩展（`apps/vscode`）中完成。

---

## 1. 背景与现状

仓库已具备“统一 Daemon 控制面 + 多客户端”的底层基础：

- **`packages/daemon`**：独立后台控制面进程，具备 HTTP/WS RPC、多工作区运行时、会话持久化、配对鉴权、Personal Agent 存储与 `reply_draft` 审批流等能力。
- **`packages/shared`**：集中维护前后端共享协议（`daemonProtocol.ts`、`protocol.ts`）。
- **`apps/vscode`**：VS Code 扩展客户端，负责各项目仓库内的 coding 对话。
- **`packages/webui`**：Web 版 Dashboard + Personal Agent，后续定位转为**最后 fallback**，不再作为主交互载体。

---

## 2. 产品定位与边界（已对齐）

### 客户端分工
- **NSH 原生 App（`apps/nsh`，主客户端）**：纯 TSX（零 Rust 扩展），承载：
  1. **Personal Agent**：单一长久主对话 + 轻量记忆 + Approval Inbox（草稿审批）+ 每日工作巡检 + 系统托盘与原生通知。
  2. **Dashboard 概览**：Quota 配额、Usage 用量统计、各项目活跃 Sessions 列表（只读概览与跳转）、Daemon 连接/配对与设置。
  3. **明确不做 `Chats` 页面**：项目内的编码会话留在 VS Code 中操作。
- **WebUI（`packages/webui`，fallback）**：仅在无原生客户端的环境下作为临时备选入口，保持基础可用即可。
- **外部 IM（如公司 Teams）**：受企业租户 Sideloading / 建群 / Webhook 权限限制，不做双向 Bot 入口；原生系统通知与托盘直接承担提醒职责。

### Personal Agent 核心形态（做减法，保持极轻）
- **单一长久主对话 + 轻量文件记忆**：`USER.md` + `MEMORY.md` + `memory/YYYY-MM-DD.md`，极简 System Prompt（避免 Alma 式的重型人设、几十个内置工具与大体积 Skills 列表）。
- **确定性只读巡检（Autopilot 思路）**：定时或按需执行白名单 Jira MCP（3~4 个核心工具）+ 本机 repo / worktree 只读扫描，直接产出结构化事实（进行中 ticket、已部署但未留言的 commit 对应 Jira、待跟进事项）。
- **Approval Inbox（统一草稿确认）**：所有外部写操作（如发送 Jira / Confluence 留言、流转状态）先草拟并进入 Approval Inbox，经用户确认后再派发执行。
  - 状态约定：`approved` 表示已批准、派发尚未确认；`dispatched` 表示指令已交给 Agent；`failed` 表示校验或派发失败。派发成功不等于外部写操作已成功，以实际工具结果为准。
- **不做多项目 coding 编排**：不把 Personal Agent 做成管理代码实现细节的“多项目包工头”，不做群聊 War Room（Eta 模式），不再造本地 Kanban 看板（Multica 模式）。

---

## 3. 架构分层（避免双端重复维护）

1. **`packages/daemon`**（单一控制面）：负责所有状态持久化、巡检、记忆、审批流与 WS/HTTP RPC。
2. **`packages/client-core`**（无 DOM / 无 Node 依赖）：抽离协议适配、WS RPC 连接、重连与核心状态归约，供 `apps/nsh`（QuickJS）与 `packages/webui`（fallback）共用。
3. **`apps/nsh`**（纯 TSX 原生 UI）：基于 NSH 0.11+ 内置原生能力（`fetch`、`websocket`、`Tray`、`Notifications`、`Window`、`nsh/base` 组件）渲染原生界面，不引入 Rust crate，避免公司网络环境下 Cargo/crates.io 构建阻塞。

---

## 4. 分阶段 Roadmap

### Phase 1 & 2：Daemon 底座与 WebUI 闭环（已完成）
- [x] `packages/daemon` 建立 Personal Agent 模块、Approval Inbox（含 `reply_draft`）、Active Tasks、Memories 与长期摘要
- [x] `packages/webui` 跑通 Dashboard 概览与 Personal Agent 交互闭环

### Phase 3：NSH 原生桌面端（Spike 已通过 → Desktop MVP）
> 目标：把 Dashboard 概览与 Personal Agent 搬到纯 TSX 的 NSH 原生 App，替代网页成为日常主入口。
- [x] **技术验证（Spike）**：在纯 TSX 环境下跑通 NSH 0.11.0 直连本机 `duneagent` Daemon（`fetch` + `websocket` RPC）、轻量流式 Markdown 渲染、macOS 真实窗口、菜单栏 `Tray` 与原生 `Notifications`；确认纯 TSX 路线 0 Rust 依赖、毫秒级打包，类型检查沿用仓库 `tsc` 绕开企业证书对 TS7 下载的拦截
- [ ] 抽离无 DOM / 无 Node 依赖的 `packages/client-core`（WS RPC 客户端、健康检查、Dashboard 与 Personal Agent 数据/状态模型）
- [ ] 在仓库中创建 `apps/nsh`（纯 TSX），交付 Desktop MVP：
  - Personal Agent 视图（主对话 + 流式 Markdown + Approval Inbox 草稿编辑/批准/拒绝 + 记忆面板）
  - Dashboard 概览视图（QuotaHero / UsageHero / Sessions 概览 / Daemon 连接与设置）
  - 系统托盘 `Tray`（显示待审批计数与快捷菜单）+ 原生 `Notifications`（点击直达待审批项）
- [ ] 将 `packages/webui` 切换为 fallback 维护模式

### Phase 4：Personal Agent 瘦身与每日工作巡检
> 目标：让 Personal Agent 回归“轻量个人工作助理”本质，真正解决日常 Jira + worktree 查漏与收尾。
- [ ] 剥离/默认关闭重型“跨项目 coding 会话编排”工具与提示词，大幅精简 System Prompt
- [ ] 落地轻量文件记忆模型（`USER.md`、`MEMORY.md`、每日笔记）
- [ ] 接入确定性本机 repo / worktree 只读扫描 + 白名单 Jira MCP 巡检（定时 / 按需），自动发现“处理中 ticket”与“已部署未留言 commit”，产出简报与待确认留言草稿并通过 NSH 原生通知提醒

### Phase 5：NSH 手机端伴侣（iOS / Android）
> 目标：复用 `apps/nsh` + `packages/client-core`，打造随时随地的“指令入口 + 3 秒审批终端”。
- [ ] 支持移动端安全远程连接桌面端 Daemon（如 Tailscale / 配对 Token）
- [ ] 适配移动端单栏布局，聚焦发指令、看巡检简报与 Approval Inbox 快速审批

---

## 5. 已确认决策

1. **客户端优先级**：**NSH 原生 App 为主客户端**，WebUI 仅作最后 fallback。
2. **NSH 页面范围**：包含 **Personal Agent** 与 **Dashboard 概览**；**不做 `Chats` 页面**（项目内 coding 对话在 VS Code 中进行）。
3. **Personal Agent 定位**：轻量个人工作助理（巡检 + 记忆 + 草稿审批 + 原生提醒），不管“项目怎么实现”。
4. **NSH 技术路线**：纯 TSX（零 Rust crate），复用仓库 `tsc` 做类型检查，`nsh test` + `nsh build` 做无头测试与字节码构建。
5. **外部写操作安全策略**：默认先草拟、进 Approval Inbox 确认后再执行。
