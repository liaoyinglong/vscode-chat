# Personal Agent & NSH 原生客户端 Roadmap

> 状态：已更新方向（NSH 桌面端 MVP 与 Main chat / Memory 主体已完成；下一阶段迁入多项目 Chat 与 Git Worktree 支持）  
> 目标：以 `packages/daemon` 为统一后台控制面，打造**原生优先（NSH）的桌面（macOS）+ 移动（Android）统一客户端**，把 **Main chat（个人日常助理）**、**多项目 & Worktree Chat** 与 **Dashboard 概览** 整合在一个 App 中；WebUI 退居最后的 fallback。

---

## 1. 背景与现状

仓库已具备“统一 Daemon 控制面 + 共享 client-core + NSH 原生桌面端”的基础：

- **`packages/daemon`**：独立后台控制面进程，具备 HTTP/WS RPC、多工作区运行时、会话持久化、配对鉴权、Personal Agent 主对话（含上下文自动续杯与清洗限长）、双层记忆（结构化 Memories + `USER.md`/`MEMORY.md`/`memory/YYYY-MM-DD.md`）与审批流等能力。
- **`packages/shared`**：集中维护前后端共享协议（`daemonProtocol.ts`、`protocol.ts`）。
- **`packages/client-core`**：无 DOM / 无 Node 依赖的共享客户端核心（WS RPC 连接、健康检查、格式化与类型）。
- **`apps/nsh`**：纯 TSX 原生桌面 App（macOS 已可安装运行），已承载 Main chat、Today/Routines、Memory、Settings 与 Dashboard 概览。
- **`apps/vscode`**：VS Code 扩展客户端，继续服务 IDE 内的代码编辑与对话。
- **`packages/webui`**：Web 版 Dashboard + 多项目 `ChatsView` + Personal Agent，后续定位为**最后 fallback**；其中多项目 Chat 能力将迁入 `apps/nsh`。

---

## 2. 产品定位与边界（已更新）

### 客户端分工
- **NSH 原生 App（`apps/nsh`，macOS 桌面端 + 后续 Android 移动端，主客户端）**：纯 TSX（零 Rust 扩展），承载：
  1. **Main chat（个人日常主对话）**：无限期日常对话、自动上下文管理 + `/new` 重置上下文命令、轻量记忆（日常工作辅助）、Today/审批流、Routines 定时任务、系统托盘与原生通知。
  2. **多项目 & Worktree Chat（从 WebUI 迁入）**：支持在桌面端与后续 Android 手机端直接查看和操作各项目的 coding 对话，并原生识别同一主 Repo 下的多个 Git worktree。
  3. **Dashboard 概览**：Quota 配额、Usage 用量统计、各项目活跃 Sessions 概览、Daemon 连接/配对与设置。
- **VS Code 扩展（`apps/vscode`）**：保留作为写代码时的 IDE 内入口，与 NSH 共享同一个 Daemon 会话状态。
- **WebUI（`packages/webui`，fallback）**：仅在无原生客户端的环境下作为临时备选入口，保持基础可用即可。
- **外部 IM（如公司 Teams）**：受企业租户 Sideloading / 建群 / Webhook 权限限制，不做双向 Bot 入口；原生系统通知与托盘直接承担提醒职责。

### Personal Agent 核心形态（保持极轻）
- **单一长久主对话 + `/new` 主动重置 + 轻量文件记忆**：`USER.md` + `MEMORY.md` + `memory/YYYY-MM-DD.md`，极简 System Prompt，注入上下文严格清洗和限长。
- **Approval Inbox（统一草稿确认）**：外部写操作先草拟并进入确认流，经用户确认后再派发执行。
  - 状态约定：`approved` 表示已批准、派发尚未确认；`dispatched` 表示指令已交给 Agent；`failed` 表示校验或派发失败。派发成功不等于外部写操作已成功，以实际工具结果为准。

---

## 3. 架构分层（避免多端重复维护）

1. **`packages/daemon`**（单一控制面）：负责所有状态持久化、Git worktree 自动发现与归组、记忆、审批流、多工作区会话与 WS/HTTP RPC。
2. **`packages/client-core`**（无 DOM / 无 Node 依赖）：抽离协议适配、WS RPC 连接、重连与核心状态归约，供 `apps/nsh`（macOS / Android）与 `packages/webui`（fallback）共用。
3. **`apps/nsh`**（纯 TSX 原生 UI）：基于 NSH 内置原生能力渲染桌面与移动端原生界面，不引入 Rust crate，避免公司网络环境下 Cargo/crates.io 构建阻塞。

---

## 4. 分阶段 Roadmap

### Phase 1 & 2：Daemon 底座与 WebUI 闭环（已完成）
- [x] `packages/daemon` 建立 Personal Agent 模块、Approval Inbox（含 `reply_draft`）、Active Tasks、Memories 与长期摘要
- [x] `packages/webui` 跑通 Dashboard 概览、多项目 `ChatsView` 与 Personal Agent 交互闭环

### Phase 3：NSH 原生桌面端 MVP 与 Main Chat 底座（已完成）
- [x] **技术验证（Spike）**：纯 TSX 跑通 NSH 直连本机 `duneagent` Daemon、流式 Markdown、macOS 窗口、图标与安装脚本
- [x] 抽离无 DOM / 无 Node 依赖的 `packages/client-core`
- [x] 落地 `apps/nsh` 桌面端：Main chat、Today/Routines、Items、Memory、Settings、Dashboard 概览
- [x] 落地双层记忆（UI Memories + `USER.md`/`MEMORY.md`/`memory/YYYY-MM-DD.md`）与主对话上下文清洗、限长及自动续杯策略

### Phase 4：NSH 多项目 Chat + Git Worktree 兼容 & Main Chat `/new`（当前最高优）
> 目标：把 WebUI 的多项目 Chat 能力迁入 NSH，落地已定稿的 **方案 A1** UI（详见 Artideck `artboard/nsh-redesign`），并补齐 Main chat 的 `/new` 命令。
- [ ] **Main chat `/new` 命令**：在聊天输入框支持 `/new`，直接触发已有 `renew` 逻辑（清空底层 executor 上下文、保留可见历史）
- [ ] **Daemon Git Worktree 自动发现与归组**：对已知项目通过 `git worktree list --porcelain` 按主仓库（`git-common-dir`）归组，自动发现主项目下未手动打开的其他 worktree 及其分支/路径/会话状态
- [ ] **NSH UI 改版与多项目 Chat 迁入（方案 A1 定稿）**：
  - **侧边栏瘦身与活跃置顶**：顶部固定 `Main chat`、`Today`、`Dashboard`；中段上方新增 `Active` 置顶区（拉出所有运行中/待处理会话，无活跃时隐藏），下方为 `Projects`（`Repo → Worktree 分组头 + "+" → Sessions`，单 worktree 自动隐去分支层，无会话折叠进 `inactive worktrees`）；底部压缩为单行（左侧 `Daemon · Local` 状态点 + 右侧 `Settings` 齿轮按钮）
  - **两行聊天顶栏**：第一行主标题展示 `Session Title`，第二行辅助信息展示 `repo / worktree`；移除突兀的 `• Live` 徽章，项目对话右上角提供 `+ New session`（在当前 worktree 新开空白独立会话）
  - **独立双栏设置页**：收口 `General & Connection`、`Context & History`、`Memory`、`Routines`、`Identity & Home`（后期 Relay Server 配置亦落于此）
  - **VS Code 风格输入框与三栏模型选择器**：合并 `AGY/PI/OMP`、模型列表与 Thinking Level 为单一紧凑胶囊 `[ A  Model | effort ▾ ]` + 三栏搜索弹层，视觉配色对齐 VS Code 插件暖色调分层
  - 明确 `packages/webui` 转为 fallback 维护模式

### Phase 5：Personal Agent 每日工作巡检（可选增强）
> 目标：结合本机 repo / worktree 只读扫描与白名单 Jira MCP，自动发现待跟进事项与已部署未留言 commit，产出简报与审批草稿。
- [ ] 接入确定性本机 repo / worktree 只读扫描 + 白名单 Jira MCP 巡检（定时 / 按需）
- [ ] 通过 NSH 原生通知与托盘提醒待确认草稿

### Phase 6：NSH Android 移动端适配
> 目标：复用 `apps/nsh` + `packages/client-core`，打造高频使用的手机端客户端，随时操作 Main chat 与多项目/Worktree 对话。
- [ ] 适配移动端单栏 / 抽屉布局与触控交互（侧边栏抽屉、底部/顶部导航、长文本与输入框适配）
- [ ] 补齐 Android 打包与真机验证流程（初期先通过局域网 / Tailscale 直连本机 Daemon）

### Phase 7：Alma 风格智能 Relay Server（最后阶段，待核心功能全部稳定后启动）
> 目标：参考 Alma 的连接机制，在核心交互、多项目/Worktree Chat 与 Android 端全部稳定后，解决手机离家/跨网访问本机 Daemon 的体验问题。
- [ ] 设计并实现智能连接切换：局域网内自动走 LAN 直连，外网环境自动回退远程 Relay Server
- [ ] 端到端鉴权、断线无缝重连与移动端后台唤醒重连

---

## 5. 已确认决策

1. **客户端优先级**：**NSH 原生 App（macOS + 后续 Android）为主客户端**，VS Code 保留为 IDE 内入口，WebUI 仅作最后 fallback。
2. **NSH 页面范围**：统一承载 **Main chat（个人助理）**、**多项目 & Worktree Chat** 与 **Dashboard 概览**。
3. **Personal Agent 定位**：单一长久主对话 + `/new` 重置 + 轻量文件记忆 + 审批流，保持极简低 token 消耗。
4. **NSH 技术路线**：纯 TSX（零 Rust crate），复用仓库 `tsc` 做类型检查，`nsh test` + `nsh build` 做无头测试与字节码构建。
5. **外部写操作安全策略**：默认先草拟、进审批确认后再执行。
6. **Relay Server 排期**：放在 Roadmap 最后阶段，等桌面端多项目/Worktree Chat 与移动端基础能力全部稳定后再启动。
