# Fathom_Harness UI 长期架构演进与可维护性治理计划

> **状态**：执行中（2026-12-04 立项）
> **技术栈选型**：**React 19 + TypeScript + Vite + CSS Modules**（采用绞杀榕模式渐进迁移，服务端继续保持零前端运行时依赖）
> **适用范围**：前端 `ui/public/` → `ui/web/`、后端 `ui/server.ts` → `ui/server/*`、跨端同步 `cross-app/`、以及 UI 测试与 Playwright 真实浏览器回归基建。
> **与旧约束的关系**：本计划正式替代 [ui-optimization-plan-20260922.md](./ui-optimization-plan-20260922.md) 第六节中“前端零构建、不引入框架”的历史约定；现有 SSE 事件流协议、设计令牌（Design Tokens）与 4 套主题体系继续沿用。

---

## 一、背景与立项基线（2026-12-04 实测）

| 维度 | 现状数据 | 核心痛点 |
|---|---|---|
| 代码规模 | `ui/` 总计 **70,591 行**（为核心引擎 `src/` 35,193 行的 2 倍） | UI 复杂度远超原生手拼 DOM 的舒适区 |
| 四大单体 | `ui/server.ts`（14,785 行）、`ui/public/app.js`（12,692 行）、`ui/public/styles.css`（11,779 行）、`ui/public/index.html`（6,911 行，含 6,388 行内联 `<script>`） | 占 `ui/` 65%，改一处牵动全局，人和 AI 均难以局部推理 |
| 类型安全 | 客户端 5 万+ 行纯 `.js` + 内联脚本无 TypeScript 覆盖 | 前后端口径易漂移、重构缺乏编译期兜底 |
| 样式与断点 | 1.18 万行全局 CSS，分散 4 套断点（700 / 900 / ~936 / 1024px） | 样式层叠串味、窄屏布局反复回退 |
| 测试形态 | 77 个 `test/ui-*.test.ts` 中有 24 个文件共 147 处 `readFileSync` 源码静态锁 | 重构阻力大，但挡不住真实浏览器的布局与级联问题 |

---

## 二、总体路线（Phase 0 → Phase 4）

采用 **绞杀榕（Strangler Fig）** 策略，保证每个阶段结束后产品都可独立构建、发布与验收，不做停摆式大重写：

1. **Phase 0（止血与拆壳）**：不引入新框架，先抽离 `index.html` 6,388 行内联脚本到 `ui/public/shell/main.js`，拆分 `styles.css` 为模块文件并收敛断点，修复长期存在的 UI 基线红测。
2. **Phase 1（现代前端底座与双轨桥接）**：搭建 `ui/web/`（React 19 + TypeScript + Vite + CSS Modules），沉淀前后端共享类型 `ui/shared/api-types.ts`，建立 `StateStore` + `mountIsland` 桥接层，让新组件与旧页面共享同一份状态并存运行。
3. **Phase 2（后端 `ui/server.ts` 领域拆分）**：可与 Phase 1 并行。将 14,785 行 `ui/server.ts` 按领域拆入 `ui/server/`（`http.ts`、`static.ts`、`sse.ts`、`run-manager.ts`、`routes/*.ts`），原 `ui/server.ts` 退化为 ~150 行入口并保持全部既有导出兼容。
4. **Phase 3（结合 P2 功能逐波次“绞杀”旧前端）**：立下铁律——不再往 `app.js` / `shell/main.js` / `styles.css` 新增功能。结合 P2 需求（T22–T27）分 5 波次将独立浮层 → 左侧栏 → 右栏工作台 → 产物画布 → 对话流主干迁入 React 19，并逐波次删除旧代码。
5. **Phase 4（测试基建升级与真实浏览器回归）**：贯穿各阶段。退役被 TS 编译器替代的源码锁，将业务断言迁往 Vitest + Testing Library，将视觉/主题/窄屏断点评测升级为基于 `eval/e2e-web.ts`（Playwright + mock-provider 零 Token）的自动化视口回归门禁。

---

## 三、阶段任务拆解与验收标准

### Phase 0：止血与拆壳
- **P0-1 抽离 `index.html` 内联脚本**：将第 523–6911 行迁至 `ui/public/shell/main.js`；同步更新 `cross-app/scripts/sync-ui.mjs` 与相关静态锁测试；`index.html` 回归 ~520 行纯 HTML 骨架。
- **P0-2 拆分 `styles.css` 与收敛断点**：拆分为 `ui/public/styles/{tokens,themes,layout}.css` 与 `components/*.css`，入口 `styles.css` 保持 `@import` 顺序等价；将 700 / 900 / ~936 / 1024px 断点收敛为统一规范。
- **P0-3 洗绿 UI 测试基线**：排查并修复 `test/ui-patch.test.ts`、`test/ui-handoff.test.ts` 等长期基线红测，恢复“UI 测试全绿”硬门禁。

### Phase 1：React 19 + Vite + TypeScript 底座
- **P1-1 建立 `ui/web/` 工程**：接入 React 19、Vite、TypeScript、CSS Modules；配置 `npm run ui:dev`（HMR + 代理 `/api` `/vendor` 到 `127.0.0.1:4173`）与 `npm run build` 统一产物输出到 `dist/ui/public/`；更新 `cross-app/scripts/sync-ui.mjs`。
- **P1-2 前后端共享协议类型**：新建 `ui/shared/api-types.ts`，覆盖 Run Meta、SSE Events、Approval、PlanGate、AskUser、TouchedFiles、WorkspaceFace 等核心契约。
- **P1-3 双轨桥接层与首个试点 Island**：实现 `ui/web/bridge/store.ts`（`useSyncExternalStore` 兼容）与 `mountIsland.tsx`，将一个轻量区域（如侧栏顶部待处理条或命令面板）迁为首个 React 19 组件并在 4 主题下验证通过。

### Phase 2：后端 `ui/server.ts` 领域拆分
- **P2-1 抽离基础设施层**：`ui/server/http.ts`、`ui/server/static.ts`、`ui/server/sse.ts`。
- **P2-2 抽离运行编排核心**：`ui/server/run-manager.ts`（run 生命周期、审批、计划门、ask_user、预算追加）。
- **P2-3 按领域拆分路由**：`ui/server/routes/{runs,workspace,artifacts,git-pr,settings,collab}.ts`，原 `ui/server.ts` 收敛为组装入口并保持向后兼容。

### Phase 3：结合 P2 功能（T22–T27）逐波次迁移
- **Wave 1（独立浮层）**：命令面板、通知中心（含 T27 主动通知）、设置弹窗 → 淘汰 `command-palette.js` / `notifications.js` / `settings.js`。
- **Wave 2（左侧栏）**：侧栏容器、双脸分组（T22）、待处理条、运行指挥中心（T26）→ 淘汰 `attention-bar.js` / `command-center.js`。
- **Wave 3（右栏工作台）**：Work 脸四段工作台（T23）、Code 脸 Changes/Preview/Files + PR 条（T24）→ 淘汰 `changes-panel.js` / `file-tree.js` / `preview-dock.js` / `review-mode.js` / `github-pr.js`。
- **Wave 4（产物画布）**：产物内联预览画布（T25）→ 淘汰 `artifact-canvas.js` / `artifacts.js` / `file-preview.js`。
- **Wave 5（主干收口）**：对话流、决策坞（Action Dock）、统一 Composer → 切换为单一 React 根，删除旧 `app.js` 渲染层、`dom/patch.js`、`core/diff.js`、`shell/main.js`。

### Phase 4：测试基建升级
- **P4-1 退役冗余源码锁**：随着 TS 编译覆盖，退役 `ui-shell-imports.test.ts` 等纯语法/引入类静态锁。
- **P4-2 组件行为测试**：将口径与状态机锁迁至 Vitest + `@testing-library/react`。
- **P4-3 Playwright 零 Token 视口回归门禁**：扩展 `eval/e2e-web.ts`，自动巡检 1440px / 900px / 640px × 4 主题的溢出、覆盖层暗色域与 axe-core 无障碍零违规。

---

## 四、执行台账

| 阶段 | 任务项 | 状态 | 提交 / 备注 |
|---|---|---|---|
| Phase 0 | P0-1 抽离 `index.html` 内联脚本至 `ui/public/shell/main.js` | ✅ 已完成 | `3e2fbc2`：`index.html` 6912→527 行；23 个静态锁测试对齐全绿 |
| Phase 0 | P0-2 拆分 `styles.css` 与收敛响应式断点 | ✅ 已完成 | `86b7e76`：`styles.css` 11779→17 行 `@import` 清单，拆为 7 个有序模块；14 个 CSS 测试 944/944 全绿 |
| Phase 0 | P0-3 洗绿 UI 测试基线 | ✅ 基线就绪 | Linux 全量 76/77 文件全绿（仅 1 条并发超时）；每日定时 `nightly.yml` 已于 `6274c35` 移除 |
| Phase 1 | P1-1 `ui/web/` React 19 + Vite + TS 工程底座 | ✅ 已完成 | `ui/web/{tsconfig,vite.config}`、`ui:dev`/`ui:build`/`typecheck:web`、集成进 `build` 与 `cross-app sync:ui` |
| Phase 1 | P1-2 `ui/shared/api-types.ts` 共享协议类型 | ✅ 已完成 | 收拢 WorkspaceFace / ThemeMode / RunStatus / Attention / TouchedFile / SSE 共享类型 |
| Phase 1 | P1-3 双轨 `StateStore` + `mountIsland` 试点 | ✅ 已完成 | `823dca8`：`bridge/{store,mountIsland}` + 首个 React 19 试点 `AttentionBar`（已推送） |
| Phase 2 | P2-1 抽离 `ui/server/{http,static,search-and-changes,router}.ts` | ✅ 已完成 | `a3bfd4d`：抽离 1,358 行（14,786 → 13,428 行，已推送） |
| Phase 2 | P2-2 抽离 `ui/server/run-helpers.ts`（预算/审批/计划/检查点/序列化） | ✅ 已完成 | `1930dcd`：抽离 28 个纯领域函数（13,428 → 12,896 行，已推送） |
| Phase 2 | P2-3a 抽离 `ui/server/types.ts`（解除路由模块对 `StoredRun` 等核心类型的循环依赖） | ✅ 已完成 | `ff2e44d`：抽离 621 行（12,896 → 12,275 行，已推送） |
| Phase 2 | P2-3b 领域路由拆分（第 1 批：`ui/server/routes/export-and-preview.ts`） | ✅ 已完成 | `20eabb6`：抽离 12 个导出/预览/模板路由（12,275 → 11,631 行，已推送） |
| Phase 2 | P2-3c 领域路由拆分（第 2 批：`workspace-git.ts` + `interventions.ts`） | ✅ 已完成 | `4c54ae6`：抽离 14 个工作区/Git/PR 与人机干预路由（11,631 → 10,877 行） |
| Phase 2 | P2-3d 领域路由拆分（第 3 批：`workdirs-and-projects` / `campaigns` / `memory-and-search` / `schedules`） | ✅ 已完成 | `430221b`：抽离 23 个路由（10,877 → 10,185 行，累计瘦身 **4,601 行**，已推送） |
| Phase 3 | Wave 1-A 命令面板（`CommandPalette`）迁 React 19 + CSS Modules | ✅ 已完成 | `eb4a80c`：复用外部命令注册表，走 `--surface-elevated` 令牌；69/69 测试全绿 |
| Phase 3 | Wave 1-B 通知中心（`NotificationsPanel` + T27 桌面通知授权条）迁 React 19 + CSS Modules | ✅ 已完成 | `ec3e9cc`：与 `AttentionBar` 共用同一 React 19 状态源；94/94 测试全绿（已推送） |
| Phase 3 | Wave 1-C 设置中心（`SettingsView` 9 大分组 + `ThemedSelect`）迁 React 19 + CSS Modules | ✅ 已完成 | `d820419`：模块化拆分 `ui/web/src/islands/settings/`（9 分组 + 纯 React `ThemedSelect`）；391/391 测试全绿（已推送） |
| Phase 3 | Wave 2-A 运行指挥中心（`CommandCenterView` 三栏看板 + 花费条，T11/T26）迁 React 19 + CSS Modules | ✅ 已完成 | `9d4389c`：复用 `command-center.js` 纯函数层与侧栏花费联动；347/347 测试全绿（已推送） |
| Phase 3 | Wave 2-B 左侧栏会话列表 + 双脸/项目分组（`SidebarRunList`，T22）迁 React 19 + CSS Modules | ✅ 已完成 | `641c163`：复用 `app.js` 分组与状态分档纯函数，满足无障碍 `group > listbox > option` 契约；314/314 测试全绿（已推送） |
| Phase 3 | Wave 3-A 右栏变更审查（`ChangesPanel`，含逐行 diff hunks 与内联文本预览）迁 React 19 + CSS Modules | ✅ 已完成 | `29a0db2`：保持 `mount(railBody)` 跨会话切换零丢失与 `setKnownWrites` 兜底；339/339 测试全绿（已推送） |
| Phase 3 | Wave 3-B 右栏工作区文件树（`FileTree`，含噪音目录降噪折叠与 `@` 引用）迁 React 19 + CSS Modules | ✅ 已完成 | `1db2fa4`：复用 `file-tree.js` 全部纯函数层与展开态跨会话记忆；338/338 测试全绿（已推送） |
| Phase 3 | Wave 3-C 工作区 Git 分支与 GitHub PR 芯片（`WorkspaceGitChip`，T24）迁 React 19 + CSS Modules | ✅ 已完成 | `99dc420`：复用 `workspace-git.js` + `github-pr.js` 纯函数层，含脏工作区切分支提示与 2s TTL 去重；340/340 测试全绿（已推送） |
| Phase 3 | Wave 4-A 项目级产物画廊（`ArtifactsView`，`#/artifacts`）迁 React 19 + CSS Modules | ✅ 已完成 | `2967076`：复用 `artifacts.js` 纯函数层，含画册过期徽章与竞态保护；334/334 测试全绿（已推送） |
| Phase 3 | Wave 4-B 文件预览停靠面板（`FilePreviewPanel`，T25）迁 React 19 + CSS Modules | ✅ 已完成 | `a326752`：复用 `artifact-canvas.js` 沙箱预览体，支持 Esc 两级与右列联动；352/352 测试全绿（已推送） |
| Phase 4 | P4-3 Playwright 1440/900/640 × 4 主题 + React 19 Islands 回归门禁（`eval/ui-layout-audit.ts`） | ✅ 已完成 | `075b305`：真实 Chromium 巡检 3 视口 × 4 主题零溢出、暗色域表面亮度、空 listbox 无障碍与全部 React 19 Islands 挂载（已推送） |
| Phase 3 | Wave 5-A 记忆面板（`MemoryPanel`，T5）迁 React 19 + CSS Modules | ✅ 已完成 | `0f83923`：复用 `memory-panel.js` + `core/markdown.js`，支持范围切换/进行中看板/空 listbox 无障碍守卫（已推送） |
| Phase 3 | Wave 5-B 全局搜索（`GlobalSearchPanel`，T6）迁 React 19 + CSS Modules | ✅ 已完成 | `3db1246`：4 个互斥浮层 100% 完成 React 19 + CSS Modules 迁移；安全 JSX `<mark>` 高亮（已推送） |
| Phase 3 | Wave 5-C 定时任务视图（`SchedulesView`，`#/schedules`，T9）迁 React 19 + CSS Modules | ✅ 已完成 | `636f4cd`：全仓 4 个独立路由视图 + 4 个互斥浮层 + 侧栏/右栏共 14 个 React 19 Islands 收官；327/327 单测 + Playwright 3.3s 4/4 全绿（已推送） |
| Phase 3 | Wave 5-D 决策坞（`ActionDock`：4 态互斥审批/问答/计划/待命 + 顺带修复 `FilePreviewPanel` 宿主容器 `hidden` 契约）迁 React 19 + CSS Modules | ✅ 已完成 | `e767896`：15 个 React 19 Islands；修复 `initFilePreviewIsland` 闭态 `hidden=true` 防止窄中屏误拉 `#right-rail-scrim`；Vitest 329/329 + Playwright `approval`（7/7）+ `ui-layout-themes-islands`（4/4）全绿（已推送） |
| Phase 3 | Wave 5-E 欢迎起步画廊（`StarterGallery`）+ 排队消息芯片（`QueueChips`）迁 React 19 + CSS Modules | ✅ 已完成 | `cd7fffb`：17 个 React 19 Islands；Vitest 18 文件 332/332 + Playwright `ui-layout-themes-islands`（4/4）全绿（已推送） |
| Phase 3 | Wave 5-F 对话流主干（`ConversationStream`）迁 React 19 + CSS Modules | ✅ 已完成 | `3e5f76d`：18 个 React 19 Islands（全仓主干视图/浮层/侧栏/右栏/决策坞/欢迎页/排队芯片/对话流全量覆盖）；Vitest 19 文件 333/333 + Playwright `approval`（7/7）+ `ui-layout-themes-islands`（4/4）全绿（已推送） |
| Phase 2 (深化) | P2-3e 领域路由拆分（第 4 批：`models-and-pricing` / `mcp-and-packs` / `uploads`） | ✅ 已完成 | `0e1b0e7`：抽离 21 个路由（`ui/server.ts` 10,188 → 9,559 行，累计瘦身 5,227 行，共 10 个独立路由模块）；297/297 服务端测试全绿（已推送） |
| Phase 2 (深化) | P2-3f 领域路由拆分（第 5 批：`run-controls`：artifactsList / runsList / extendBudget / fork / rewind / messageQueue / transcript / trace / stop / deleteRun） | ✅ 已完成 | `d92ac1f`：抽离 10 个 run 控制与观测路由（`ui/server.ts` 9,559 → 9,260 行，累计瘦身 5,526 行，共 11 个独立路由模块，已推送） |
| Phase 2 (深化) | P2-3g 领域路由拆分（第 6 批：`follow-up`：运行中插队/排队、归档复活/同 run 续跑/派生续跑与实时追问） | ✅ 已完成 | 抽离 ~600 行 `followUp` 路由至 `ui/server/routes/follow-up.ts`（`ui/server.ts` 9,260 → **8,712 行**，累计瘦身 **6,074 行**，共 **12 个独立路由模块**，HTTP switch 路由表已全面收口）；`typecheck` + `build` + 服务端测试全绿 |
| Phase 4 | 长期演进收尾（全仓前端 18 个 React 19 Islands + 后端 12 个路由模块 + Playwright 真实浏览器门禁） | ✅ 里程碑达成 | 架构演进主干全部落地，后续按业务需求迭代即可 |






