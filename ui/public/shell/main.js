/**
 * Harness Web UI — 主控制器（浏览器端入口）。
 * 连接 DOM 渲染与纯 reducer，管理 SSE 订阅与 HTTP 调用。
 * 阶段二新增：标签页切换、日志折叠、筛选器、无障碍语义。
 */
import {
  railPolicy,
  railVisibility,
  clampRailFraction,
  readRailPref,
  writeRailPref,
  CENTER_MIN_PX,
  shouldYieldSidebar,
} from "/core/rail-policy.js";
import {
  createBatcher,
  normalizeTab,
  buildErrorCopyText,
  createInitialState,
  reduceEvent,
  reduceEvents,
  markApprovalResolved,
  expirePendingApprovals,
  deriveRunListItems,
  deriveThreadFiles,
  deriveThreadDeclaredArtifacts,
  deriveSessionFiles,
  selectConversationArtifacts,
  selectPreviewArtifacts,
  ensurePreviewArtifact,
  resolveArtifactOpen,
  readSidebarCollapsed,
  writeSidebarCollapsed,
  deriveWrittenPaths,
  artifactWriteState,
  editHunksFromTimeline,
  writeAnnouncement,
  deriveArtifacts,
  deliveryFace,
  conversationChainIds,
  ancestorRunIds,
  filterRunsByStatus,
  filterRunsByQuery,
  filterRunsByComposerWorkdir,
  filterRunsByWorkspaceFace,
  composerListMembership,
  inferWorkdirFace,
  workdirVisibleOnFace,
  composerCwdForProject,
  sameWorkdirPath,
  normalizeWorkspaceFace,
  pickWelcomeWorkdir,
  conversationTipId,
  renderRunList,
  readCollapsedWorkdirGroups,
  toggleCollapsedWorkdirGroup,
  renderRunDetail,
  renderEmptyState,
  renderStarterGallery,
  DESIGN_MODE_TABS,
  EXAMPLE_TASKS,
  DESIGN_STARTER_TEMPLATES,
  designTemplateById,
  designLookById,
  designSamplesForTab,
  designSampleById,
  isDesignTemplatePrompt,
  isDesignSamplePrompt,
  composePromptWithLook,
  nextDesignSampleState,
  nextDesignLookState,
  harnessVisionConfigured,
  deriveFace,
  deriveComposerMode,
  deriveScopeSummary,
  composerSubmitPlan,
  suggestPlainModeInsteadOfPlan,
  buildNewRunRequest,
  wantsDesignPipeline,
  nextPackForWorkspaceFace,
  buildFollowUpRequest,
  mergeForkedFollowUp,
  askRewindChoice,
  deriveRewindFilePreview,
  buildChatFeedbackMessage,
  patchComposer,
  patchCapabilityBar,
  deriveNextSuggestion,
  renderQueueChips,
  shouldShowReconnecting,
  deriveScrollNav,
  paceReveal,
  revealedWindow,
  foldLiveDelta,
  isLiveDeltaSource,
  permissionModeSwitches,
  matchPermissionMode,
  describePermissionStance,
  humanizeSubmitError,
  humanizeActionFailure,
  buildWorkspaceFilesUrl,
  runEndAnnouncement,
  annotateResolvedApprovals,
  createReplayGate,
  createApprovalSettleGate,
  deriveChildAgents,
  paintGateChip,
  sameWorkdirCiteRuns,
  filterCiteCandidates,
  composerCiteTrigger,
  formatCiteChip,
  packOptionLabel,
  applyDocumentTabTitle,
  filterWorkspaceFileEntries,
  createPathInspectCache,
  stripAttachmentLine,
  renderPatchHunksHtml,
  buildRevertMessage,
  toRepoRootRelative,
  deriveTouchedFiles,
  deriveThreadTouchedFiles,
  renderReviewPanel,
} from "/app.js";
import {
  loadSettings,
  saveSettings,
  updateSettings,
  migrateLegacyPrefs,
  composerDefaults,
  applyComposerDefaults,
  isSettingsRoute,
  SETTINGS_HASH,
  initSettingsView,
} from "/features/settings.js";
import { initOnboarding } from "/features/onboarding.js";
import { appendReviewToInput } from "/features/review-mode.js";
import {
  isSchedulesRoute,
  SCHEDULES_HASH,
  initSchedulesView,
} from "/features/schedules.js";
import {
  parseArtifactRoute,
  encodeArtifactHash,
  artifactExitHash,
  initArtifactCanvas,
  isBrowserPreviewPath,
  indexAfterCloseTab,
  artifactBasename,
  wrapIndex,
} from "/features/artifact-canvas.js";
import {
  initFilePreview,
  initFileIntake,
  buildFilePreviewUrl,
} from "/features/file-preview.js";
import {
  WORKDIR_ADD_VALUE,
  renderWorkdirOptions,
  applyWorkdirSelection,
  getWorkdirSelection,
  initWorkdirCombobox,
  initWorkdirPicker,
} from "/features/workdir-picker.js";
import { initWorkspaceGitChip, fetchFilePatch } from "/features/workspace-git.js";
import {
  isCommandCenterRoute,
  COMMAND_CENTER_HASH,
  initCommandCenterView,
  deriveSpendFace,
  paintHomeSpend,
} from "/features/command-center.js";
import {
  isArtifactsRoute,
  ARTIFACTS_HASH,
  initArtifactsView,
} from "/features/artifacts.js";
import {
  isUsageRoute,
  USAGE_HASH,
  initUsageView,
  parseUsageReport,
} from "/features/usage.js";
import { upgradeSelects } from "/features/theme-select.js";
import { initFileTree } from "/features/file-tree.js";

// ---- 状态 ----
/** @type {Map<string, import('/app.js').RunState>} */
const runStates = new Map();
let selectedRunId = /** @type {string|null} */ (null);
/** 命令面板句柄（动态 import 之后才有）。`/` 打在第一格时用它开面板。 */
let commandPaletteApi = /** @type {{open?:()=>void}|null} */ (null);
/** @type {Map<string, string>} 当前打开的子代理详情，按 run 记 */
const selectedAgentByRun = new Map();
let runs = /** @type {{runId:string, task:string, status:string, verify:boolean, createdAt:number, finishedAt:number|null}[]} */ ([]);
let eventSources = /** @type {Map<string, EventSource>} */ (new Map());

/** 通知中心（T4）实例，由文件末尾的动态 import 赋值；未加载时为 null，所有调用点可选链 */
let notificationsApi = /** @type {null|{ ingest:(runId:string, sseEvent:any)=>void, syncRuns:()=>void, removeRun:(runId:string)=>void }} */ (null);
let memoryPanelApi = /** @type {null|{ open:()=>void, close:()=>void, isOpen:()=>boolean }} */ (null);
/**
 * T20「待你处理」聚合条实例。数据读通知中心 store，所以在它就绪后才挂。
 * 刷新时机与 boardApi 完全一致（同一份 store，同一节拍）。
 */
let attentionBarApi = /** @type {null|{ refresh:()=>void }} */ (null);
/** @type {string|null} */
let pendingDraftsWorkdir = null;
/** @type {string[]} */
let selectedCiteIds = [];
/** @type {Array<{ runId:string, title:string, task?:string, conversationRecap?:string|null, artifacts?:string[] }>} */
let citeCandidates = [];

/**
 * 设置中心（T7）。settingsApi 由文件末尾初始化；uiSettings 是「运行默认值」
 * 与 composer 启动态的同源出处——composer 的三个控件（思考强度/独立核查/
 * 自动放行）启动时读它，当次改动不回写（除了自动放行，见下方 change 处理器）。
 */
let settingsApi = /** @type {null|{ open:()=>void, close:()=>void, isOpen:()=>boolean, refresh:()=>void }} */ (null);
let onboardingApi = /** @type {null|{ start:(opts?:{force?:boolean})=>boolean, replay:()=>boolean, isOpen:()=>boolean }} */ (null);
let usageApi = /** @type {null|{ open:()=>void, close:()=>void }} */ (null);
/** Code 脸文件树。host 回调在文件后部接线；未加载时为 null。 */
let fileTreeApi = /** @type {null|{ reload:()=>Promise<void>, expand:(p:string)=>Promise<void>, setCollapsed:(b:boolean)=>boolean, isCollapsed:()=>boolean, element:HTMLElement }} */ (null);
/** GET /api/usage 缓存：侧栏 / 指挥中心花费芯片共用，不另算汇率 */
let usageReportCache = null;

/**
 * 变更审查（T8）实例，由文件末尾的动态 import 赋值；未加载时为 null，所有调用点可选链。
 * unregisterChangesCommand 是命令面板「查看本次变更」的注销函数——该命令仅在
 * 打开会话时可用，选中态变化时随之注册/注销。
 */
let changesApi = /** @type {null|{ mount:(el:Element)=>void, setRun:(id:string|null)=>void, reveal:()=>boolean, refresh:()=>Promise<void> }} */ (null);
let unregisterChangesCommand = /** @type {null|(() => void)} */ (null);

/**
 * 过程/结论双模式阅读（T12）实例，由文件末尾的动态 import 赋值；未加载时为 null。
 * 每次 renderDetailWithState 后调 update(backBar, conversation) 做 DOM 后处理。
 */
let readingModeApi = /** @type {null|{ update:(backBar:Element|null, conversation:Element|null)=>void, syncFromStorage:()=>void, setMode:(m:string)=>void }} */ (null);
/**
 * 同类型重复折叠成组（T18）实例，由文件末尾的动态 import 赋值；未加载时为 null。
 * 后处理排在 readingModeApi.update 之后——两者在同一个 #conversation 上干活。
 */
let transcriptGroupingApi = /** @type {null|{ update:(conversation:Element|null)=>void }} */ (null);

/** 「查看本次变更」只在打开会话时出现在命令面板里 */
function syncChangesCommand() {
  if (selectedRunId && changesApi && !unregisterChangesCommand) {
    import("/features/command-palette.js").then((palette) => {
      // 再次确认选中态——import 是异步的，期间用户可能已返回列表
      if (!selectedRunId || unregisterChangesCommand || !changesApi) return;
      unregisterChangesCommand = palette.registerPaletteCommand({
        id: "view-changes",
        label: "查看本次变更",
        hint: "这次运行触碰了哪些文件（右栏「变更」分区）",
        icon: "ph-files",
        run: () => { changesApi?.reveal(); },
      });
    }).catch(() => { /* 命令面板注册失败不影响分区本体 */ });
  } else if (!selectedRunId && unregisterChangesCommand) {
    unregisterChangesCommand();
    unregisterChangesCommand = null;
  }
}

// ---- 产物画布（T10）----
// artifactCanvasApi 由文件末尾初始化（静态 import 的模块，try/catch 兜底）。
// 数据口径与右栏「产物」区完全一致：deriveThreadFiles 优先、空则 deriveSessionFiles
// ——画布清单换了数据源，就会出现"右栏点得到、画布里没有"的两张皮。
let artifactCanvasApi = /** @type {null|{ open:(i:number,o?:{full?:boolean})=>boolean, close:()=>void, isOpen:()=>boolean, isExpanded:()=>boolean, setExpanded:(b:boolean)=>void, noteWrites:(p:string[])=>void, currentIndex:()=>number, currentPath:()=>string, getEditScope:()=>({slide:string, path?:string}|null), element:HTMLElement }} */ (null);
/** 深链待恢复：选中 run 的 state 可能要等 SSE 流到产物才够数据，先记账，渲染后补开 */
let pendingArtifact = /** @type {null|{ runId:string, path:string|null, index:number|null, full?:boolean }} */ (null);
/** 语义同 enteredSettingsFromApp：深链直达时「关闭」回 run 页而不是 history.back */
let enteredCanvasFromApp = false;
let unregisterArtifactCommand = /** @type {null|(() => void)} */ (null);

/** 当前会话的产物清单——与 patchDetailRail 的文件源同一口径 */
function conversationArtifactFiles(runId) {
  const state = runStates.get(runId);
  const thread = deriveThreadFiles(runs, runStates, runId);
  const files = thread.length ? thread : (state ? deriveSessionFiles(state) : []);
  return selectConversationArtifacts(files, {
    declared: deriveThreadDeclaredArtifacts(runs, runStates, runId),
    task: state?.task ?? "",
  });
}

/** 用户点开过的预览标签（网站或本地路径）。它是**补集**，不是全集——见下。 */
const extraPreviewFiles = new Map();
/**
 * 用户在这一场里主动关掉的预览标签。合并清单里的「关掉」= 藏掉：光从
 * extraPreviewFiles 删没用（这一场的产物根本不在那本账上），要单独记一笔；
 * 重新点开（rememberPreviewFile）即恢复。
 */
const dismissedPreviewFiles = new Map(); // runId -> Set<string>

function rememberPreviewFile(runId, path) {
  const want = String(path ?? "").trim();
  if (!runId || !want) return;
  const dismissed = dismissedPreviewFiles.get(runId);
  if (dismissed) {
    dismissed.delete(want);
    if (dismissed.size === 0) dismissedPreviewFiles.delete(runId);
  }
  const list = extraPreviewFiles.get(runId) ?? [];
  if (list.some((f) => f.path === want)) return;
  extraPreviewFiles.set(runId, [...list, {
    path: want,
    kind: isBrowserPreviewPath(want) ? "browser" : "preview",
  }]);
}

/**
 * 这一场的预览标签条 = **这场对话的产物 ∪ 用户点开过的**，再减去用户关掉的。
 *
 * 从前这里只有「用户点开过的」，于是产物条里看得见的东西在画布标签条里
 * 找不到；代码里为此打了个补丁（`openPendingArtifact` 在标签条为空时手动
 * 从 `currentRunArtifacts` 挑一个塞进去）。那个特例就是两套清单不该分开的证据。
 *
 * 用既有的两个纯函数接上，不新增机制：
 *   · `selectPreviewArtifacts` —— 滤掉核查脚本与 node_modules
 *   · `ensurePreviewArtifact`  —— 已在里面就回原位，否则追加到末尾
 *
 * **kind 一律归一**：画布只认 `browser` / `preview` 两种，而
 * `deriveSessionFiles` 给的是 `upload` / `artifact`——不归一的话画布会按
 * 未知取值分派。判据与 `rememberPreviewFile` 逐字相同，只此一处。
 */
const asPreviewTab = (path) => ({
  path: String(path ?? ""),
  kind: isBrowserPreviewPath(path) ? "browser" : "preview",
});

/**
 * 标签条缓存 stamp 的底料：谱系链（continuedFrom）上每一场的 timeline 长度
 * 与 lastSeq——都从 state 上直接读（O(1)），不碰任何一条时间线事件。合并清单
 * 只随这两样变：时间线只追加不原地改，重放是同一批事件得出同一份状态；
 * runId 也拼进 stamp——链上换了成员、新成员长度恰与旧成员相同时，纯长度串
 * 会撞键。链长 = 一场对话的续跑次数（1~3），走链是 O(链长) 而不是 O(事件数)。
 */
function previewTabStamp(runId) {
  const byId = new Map((runs ?? []).map((r) => [r.runId, r]));
  const seen = new Set();
  const parts = [];
  let cur = runId;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const st = runStates.get(cur);
    parts.push(`${cur}:${st?.timeline?.length ?? 0}:${st?.lastSeq ?? 0}`);
    cur = byId.get(cur)?.continuedFrom;
  }
  return parts.join("|");
}

/**
 * 标签条的缓存。**这不是优化项**：`openedPreviewArtifacts` 有 5 个调用点
 * （grep 数出来的，不是抄计划——计划里写的 7 是错的；删掉 openPendingArtifact
 * 的手动塞标签特例后从 6 处变 5 处），
 * 其中 `initArtifactCanvas` 的 `getArtifacts` 在画布的渲染路径上。
 * 改之前它是一次 Map 查；改之后它是"把整条时间线走一遍"——不缓存的话，
 * 长 run 上每帧走一遍时间线是实打实的退化。
 */
const previewTabsCache = new Map(); // runId -> { stamp: string, list: {path, kind}[] }

function openedPreviewArtifacts(runId) {
  if (!runId) return [];
  const mine = extraPreviewFiles.get(runId) ?? [];
  const dismissed = dismissedPreviewFiles.get(runId);
  // 键的 mine/dismissed 两段用**内容**、不用长度：forgetPreviewFile 会把路径
  // 从 mine 里 filter 掉——账本可增可删，长度键不单射。今天的代码里每次
  // 账本变更都紧跟一次派生（缓存单条目、每步覆写），长度键还撞不出旧清单；
  // 但那个不变式没写在脸上，「改完账本没立刻派生」的新路径会让长度键绕回
  // 旧值、撞上旧缓存（review 的五步序列按今天的代码推演，第 5 步比对的是
  // 第 4 步写的键——第 3 步的旧清单早被覆写了；推演与活页证据见
  // task-6-report.md 的 Fix round 1）。内容键把这个危险整类去掉。
  // 路径里不可能出现 \x00，按序 join 不歧义；dismissed 排序后才是确定串。
  // 手动账本只有几件，O(件数) 可忽略。
  const mineSig = mine.map((f) => f.path).join("\x00");
  const disSig = dismissed ? [...dismissed].sort().join("\x00") : "";
  const stamp = `${previewTabStamp(runId)}|${mineSig}|${disSig}`;
  const hit = previewTabsCache.get(runId);
  if (hit && hit.stamp === stamp) return hit.list;

  // 顺序：这一场的产物在前（它就是这一场的目录），手动点开过的补在后面。
  // 关掉的先滤掉：产物条点开 = rememberPreviewFile 先解 dismissed 再并清单，
  // 所以「关掉」的恢复路径与首次点开同一条，不另开机制。
  let list = selectPreviewArtifacts(currentRunArtifacts(runId))
    .map((f) => asPreviewTab(f.path))
    .filter((t) => !dismissed?.has(t.path));
  for (const f of mine) {
    if (dismissed?.has(f.path)) continue;
    list = ensurePreviewArtifact(list, f.path).list.map((t) => asPreviewTab(t.path));
  }

  previewTabsCache.set(runId, { stamp, list });
  return list;
}

function forgetPreviewFile(runId, path) {
  const want = String(path ?? "").trim();
  if (!runId || !want) return;
  const next = (extraPreviewFiles.get(runId) ?? []).filter((f) => f.path !== want);
  if (next.length) extraPreviewFiles.set(runId, next);
  else extraPreviewFiles.delete(runId);
  const dismissed = dismissedPreviewFiles.get(runId) ?? new Set();
  dismissed.add(want);
  dismissedPreviewFiles.set(runId, dismissed);
}

function closePreviewTab(index) {
  if (!selectedRunId) return;
  const list = openedPreviewArtifacts(selectedRunId);
  const closed = list[index];
  if (!closed) return;
  const current = artifactCanvasApi?.currentIndex() ?? index;
  forgetPreviewFile(selectedRunId, closed.path);
  const remaining = openedPreviewArtifacts(selectedRunId).length;
  const next = indexAfterCloseTab(current, index, remaining);
  if (next < 0) {
    closeArtifactRoute();
    return;
  }
  openArtifactByIndex(selectedRunId, next);
}

function currentRunArtifacts(runId) {
  const state = runStates.get(runId);
  const thread = deriveThreadFiles(runs, runStates, runId);
  const files = thread.length ? thread : (state ? deriveSessionFiles(state) : []);
  return selectPreviewArtifacts(files);
}

/** 下标 → 深链 ref：写出去的地址一律按路径（清单在手边，直接查；查不到退回数字形态）。 */
function artifactRefForIndex(runId, index) {
  const item = openedPreviewArtifacts(runId)[index];
  return item ? { path: item.path } : index;
}

/**
 * 打开画布：走 hash 路由，浏览器前进/后退天然可用。
 * 写出去的地址是**路径形态**（计划 3 · T5）——下标会随会话状态位移，
 * 路径不会。`full` 只在深链恢复时给布尔（强制与 hash 一致）；其余调用
 * 不传——openCanvas 省略 full 是「保持现状」，点产物不该把放大态缩回去。
 */
function openArtifactByIndex(runId, index, opts = {}) {
  const list = openedPreviewArtifacts(runId);
  if (!runId || list.length === 0) return;
  enteredCanvasFromApp = true;
  const at = wrapIndex(index, list.length);
  const wantFull = typeof opts?.full === "boolean" ? opts.full : undefined;
  // ?full 是深链的一部分：剥掉它，刷新就会从放大态缩回停靠态。
  const target = encodeArtifactHash(runId, artifactRefForIndex(runId, at), { full: Boolean(wantFull) });
  if (location.hash === target) {
    artifactCanvasApi?.open(index, wantFull === undefined ? undefined : { full: wantFull });
    return;
  }
  location.hash = target;
}

/** 任何路径都进右侧画布：只把这一份记成标签，不把整场文件都展开。
 *  @returns {boolean} 是否真的开上了（走画布那条路为 true，「找不到」为 false）——
 *   openPendingArtifact 靠它决定 pending 清不清：用「pendingArtifact 有没有被替换」
 *   判成败是错的（成功时不替换，判据永不为真，每次渲染都会重开一次画布）。 */
function openArtifactByPath(runId, path, opts = {}) {
  const want = String(path ?? "").trim();
  if (!runId || !want) {
    announceStatus("找不到该产物");
    return false;
  }
  rememberPreviewFile(runId, want);
  const resolved = resolveArtifactOpen(openedPreviewArtifacts(runId), want);
  if (resolved.mode === "canvas") {
    openArtifactByIndex(runId, resolved.index, opts);
    return true;
  }
  announceStatus("找不到该产物");
  return false;
}

/**
 * 深链/切换落点：数据够了就开，不够就留着 pending 等下一次渲染。
 * 从前这里还有一个特例——标签条为空时手动从 currentRunArtifacts 挑一个塞进去；
 * 那是「两套清单不互通」打的补丁。标签条现在天然含这一场的产物，那个特例已经删掉。
 *
 * **深链在计划 3 · T5 之后是按路径的**（`#/run/<id>/artifact/<转义路径>`）：
 * 从前按下标时，"合并清单的下标"会随会话状态整体位移，而 wrapIndex 把越界
 * 取模兜住——**静默指到另一个文件，不报错**。数字形态仍然认（历史链接），
 * 但新写出去的一律是路径。
 */
function openPendingArtifact() {
  if (!pendingArtifact) return;
  const { runId, path, index, full } = pendingArtifact;
  if (runId !== selectedRunId) return;
  // 路径形态：走已有的那条"路径 → 下标"的解析（它会把这一份记成标签）。
  // full 一并带下去：放大态深链（?full）刷新后仍要放大——openArtifactByIndex
  // 会把 ?full 写回地址（「?full 往返，刷新保持形态」是既有契约）。
  if (path !== null && path !== undefined) {
    // openArtifactByPath 返回"是否真的开上了"——不能用 pendingArtifact 有没有被替换来判：
    // 成功时它不会替换 pendingArtifact，那个判据永不为真，于是每次渲染都会重开一次画布
    // （重取内容 / 重置 deck 位置 / 并且抢焦点——openCanvas 末尾会 dock.closeBtn.focus()）。
    if (openArtifactByPath(runId, path, { full: Boolean(full) })) pendingArtifact = null;
    // 没开成（找不到）就留着等下一次渲染
    return;
  }
  // 旧的下标形态：原样
  if (artifactCanvasApi?.open(index, { full: Boolean(full) })) pendingArtifact = null;
}

/** 关掉预览就是回会话，不沿着「上一份文件」往回退。 */
function closeArtifactRoute() {
  enteredCanvasFromApp = false;
  const runId = selectedRunId;
  const next = artifactExitHash(runId, normalizeTab(activeTabs.get(runId)));
  if (location.hash === next) {
    artifactCanvasApi?.close();
    pendingArtifact = null;
    return;
  }
  const url = new URL(location.href);
  url.hash = next;
  history.replaceState(null, "", url);
  artifactCanvasApi?.close();
  pendingArtifact = null;
}

function replaceArtifactHash(target) {
  if (location.hash === target) return;
  const url = new URL(location.href);
  url.hash = target;
  history.replaceState(null, "", url);
  applyHash();
}

/** 「预览最近产物」只在有产物的会话里出现在命令面板（同 syncChangesCommand 纪律） */
function syncArtifactCommand() {
  const has = Boolean(selectedRunId) && currentRunArtifacts(selectedRunId).length > 0;
  if (has && artifactCanvasApi && !unregisterArtifactCommand) {
    import("/features/command-palette.js").then((palette) => {
      // 再次确认选中态——import 是异步的，期间用户可能已返回列表
      if (!selectedRunId || unregisterArtifactCommand) return;
      unregisterArtifactCommand = palette.registerPaletteCommand({
        id: "preview-latest-artifact",
        label: "预览最近产物",
        hint: "在画布中打开本次运行最近写出的产物（点标签切换）",
        icon: "ph-eye",
        run: () => {
          const list = selectedRunId ? currentRunArtifacts(selectedRunId) : [];
          if (list.length > 0) openArtifactByPath(selectedRunId, list[list.length - 1].path);
        },
      });
    }).catch(() => { /* 命令面板注册失败不影响画布本体 */ });
  } else if (!has && unregisterArtifactCommand) {
    unregisterArtifactCommand();
    unregisterArtifactCommand = null;
  }
}

/** 记录设置视图是否从应用内进入：深链直达 #/settings 时「返回」回主视图而不是 history.back */
let enteredSettingsFromApp = false;

/**
 * 定时任务（T9）。schedulesApi 由文件末尾初始化；路由纪律与设置中心相同。
 * enteredSchedulesFromApp 语义同 enteredSettingsFromApp。
 */
let schedulesApi = /** @type {null|{ open:()=>void, close:()=>void, isOpen:()=>boolean, refresh:()=>void }} */ (null);
let enteredSchedulesFromApp = false;

/**
 * 指挥中心（T11）。boardApi 由文件末尾初始化；路由纪律与设置中心相同，
 * enteredBoardFromApp 语义同 enteredSettingsFromApp。
 * 数据全部来自宿主既有状态：run 列表、runStates、通知中心 store——模块不建
 * 第二份账本，也不新建 EventSource；实时性靠 batcher 节拍里的 boardApi.refresh()。
 */
let boardApi = /** @type {null|{ open:()=>void, close:()=>void, isOpen:()=>boolean, refresh:()=>void }} */ (null);
let enteredBoardFromApp = false;
let artifactsApi = /** @type {null|{ open:(filter?:{projectId?:string,workdir?:string})=>void, close:()=>void, isOpen:()=>boolean, refresh:()=>void }} */ (null);
let enteredArtifactsFromApp = false;
/** @type {{ projectId?:string, workdir?:string }|null} */
let artifactsFilter = null;
let uiSettings = (() => {
  try {
    const loaded = loadSettings(localStorage);
    // 旧键 agent-ui-auto-approve 一次性迁入（settings 已显式记录过则以它为准）
    return migrateLegacyPrefs(localStorage, loaded).settings;
  } catch {
    return loadSettings(null);
  }
})();

// R-03 标签页状态（每个 run 独立）
/** @type {Map<string, string>} */
const activeTabs = new Map();

// R-08 筛选器状态
let currentFilter = "all";
let currentQuery = "";

// V-23 Loop 面的读法（事件流 / 对话），以及按需拉来的会话正文
/** @type {Map<string, "events"|"chat">} */
const loopViews = new Map();
/** @type {Map<string, any>} */
const transcripts = new Map();
/** V-28：追加指令的报错，逐 run 独立 */
/** @type {Map<string, string>} */
const followUpErrors = new Map();

/**
 * 跑完了但还没看过的运行。
 *
 * 取代详情页那条横贯整屏的「■ 已完成」——"这次结束了"是**列表**该说的事：
 * 你可能同时开着好几个运行、正在别处忙，需要的是扫一眼就知道哪条有新结果，
 * 而不是切进去之后被一行废话占掉版面。
 */
const unreadRuns = new Set();

/**
 * 跳转箭头的接线。
 *
 * 判据在 app.js 的 `deriveScrollNav`（纯函数，可测）；这里只负责量几何、
 * 按结果切显隐、以及点下去真的滚过去。
 *
 * 监听挂在滚动容器上而不是逐次渲染时算：人**只滚动不产生新事件**的那段时间
 * 里箭头也得跟着变，靠渲染驱动就会迟一步或干脆不动。
 */
function syncScrollNav() {
  const scroller = document.getElementById("main-area");
  const nav = document.getElementById("scroll-nav");
  if (!scroller || !nav) return;
  const nvis = deriveScrollNav({
    scrollTop: scroller.scrollTop,
    scrollHeight: scroller.scrollHeight,
    clientHeight: scroller.clientHeight,
  });
  nav.querySelector('[data-nav="bottom"]').hidden = !nvis.showBottom;
}

/**
 * 空态的模板 / 示例：点一下填进输入框，不直接开跑。
 * 挂在 #main-panel 上，同时覆盖 #main-area 与 #starter-gallery（会重渲染）。
 */
(function bindExamples() {
  const panel = document.getElementById("main-panel");
  if (!panel) return;
  panel.addEventListener("click", (e) => {
    const workdirBtn = e.target.closest?.("[data-focus-workdir]");
    if (workdirBtn) {
      workdirSelect?.focus();
      workdirSelect?.showPicker?.();
      return;
    }
    const tourBtn = e.target.closest?.("[data-replay-onboarding]");
    if (tourBtn) {
      onboardingApi?.replay();
      return;
    }
    const exitDesign = e.target.closest?.("[data-design-mode-exit]");
    if (exitDesign) {
      exitDesignMode();
      return;
    }
    const moreDrafts = e.target.closest?.("[data-work-more]");
    if (moreDrafts) {
      openWorkCatalog();
      return;
    }
    const enterDesign = e.target.closest?.("[data-design-mode-enter]");
    if (enterDesign) {
      applyWorkspaceFace("work");
      openWorkCatalog();
      return;
    }
    const tabChip = e.target.closest?.("[data-design-tab]");
    if (tabChip) {
      selectedDesignTab = tabChip.getAttribute("data-design-tab");
      selectedDesignFilePack = null;
      designRouteHint = null;
      applyDesignTabDefaults(selectedDesignTab, { fillPrompt: false });
      if (isDesignSamplePrompt(taskInput.value) || isDesignTemplatePrompt(taskInput.value)) {
        taskInput.value = "";
        syncWelcomeComposerField();
      }
      paintEmptyState();
      paintDesignTemplateChip();
      return;
    }
    const sampleCard = e.target.closest?.("[data-design-sample]");
    if (sampleCard) {
      if (sampleCard.disabled || sampleCard.getAttribute("aria-disabled") === "true") return;
      applyDesignSample(sampleCard.getAttribute("data-design-sample"), { toggle: true });
      return;
    }
    const lookChip = e.target.closest?.("[data-design-look]");
    if (lookChip) {
      applyDesignLook(lookChip.getAttribute("data-design-look"), { toggle: true });
      return;
    }
    const typeChip = e.target.closest?.("[data-design-id]");
    if (typeChip) {
      const id = typeChip.getAttribute("data-design-id");
      selectedDesignId = selectedDesignId === id ? null : id;
      selectedDesignSample = null;
      selectedDesignFilePack = null;
      designRouteHint = null;
      paintEmptyState();
      return;
    }
    const packChip = e.target.closest?.("[data-design-file-pack]");
    if (packChip) {
      const name = packChip.getAttribute("data-design-file-pack");
      selectedDesignFilePack = selectedDesignFilePack === name ? null : name;
      selectedDesignId = null;
      selectedDesignSample = null;
      designRouteHint = null;
      paintEmptyState();
      return;
    }
    const tpl = e.target.closest?.("[data-design-template]");
    if (tpl) {
      applyDesignTemplate(tpl.getAttribute("data-design-template"), { toggle: true });
      return;
    }
    const btn = e.target.closest?.("[data-example]");
    if (!btn) return;
    applyDesignTemplate(null);
    workDesignChip = btn.hasAttribute("data-starter-design");
    taskInput.value = btn.getAttribute("data-example");
    taskInput.focus();
    // 光标放到末尾，人可以直接接着改
    taskInput.setSelectionRange(taskInput.value.length, taskInput.value.length);
    if (btn.hasAttribute("data-starter-plan") && planModeToggle) {
      planModeToggle.checked = true;
      writePref(PREF_PLAN, true);
      syncPlanHint();
    }
    syncWelcomeComposerField();
    syncComposer();
  });
})();

(function bindScrollNav() {
  const scroller = document.getElementById("main-area");
  const nav = document.getElementById("scroll-nav");
  if (!scroller || !nav) return;
  scroller.addEventListener("scroll", syncScrollNav, { passive: true });
  nav.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-nav]");
    if (!btn) return;
    /**
     * **落点用直接赋值，平滑交给 CSS 的 `scroll-behavior`。**
     *
     * 不在 JS 里写 `behavior:"smooth"`：那样"要不要动画"这件事就散在两处
     * （JS 一处、CSS 一处），而 `prefers-reduced-motion` 只管得住 CSS 那处。
     * 现在 JS 只负责"滚到哪"，动不动画由样式表统一决定——
     * **动效可以降级，落点不能。**
     *
     * 附一条自动化验证的边界（省得下一个人重复踩）：本项目的浏览器自动化面板
     * 不合成画面，**任何带动画的滚动在那里都不会推进**（scrollTop 停在原地且
     * 不报错），所以验证落点必须临时把 `scroll-behavior` 置成 auto 再量。
     * 我第一次就是没意识到这点，差点把它当成产品缺陷记下来。
     */
    if (btn.getAttribute("data-nav") === "bottom") {
      scroller.scrollTop = scroller.scrollHeight;
    }
    syncScrollNav();
  });
})();

// ---- 统一 composer 的三个事实（派生逻辑在 app.js，这里只存输入）----
/** @type {ReturnType<typeof deriveComposerMode>|null} */
let composerMode = null;
/**
 * 收尾后待采纳的「下一步」提议（三轮走查 A+B）。
 * Tab 采纳 → 立刻清掉；会话重新在跑 / 已在打字 → 每次 syncComposer 重算时清掉。
 * 留着过期的那句比不显示更糟：Tab 会把用户填进一句跟上文无关的话里。
 */
let pendingNextSuggestion = null;

// ---- 上排控件收成一行摘要（2026-09-18 回走 §2.4）----
// 摘要文字从控件本体派生（`deriveScopeSummary`），用观察器跟进：项目/目录/模型
// 的文字各有各的更新路径，逐个挂钩子迟早漏一个；观察的是**结果**，不是路径。
(function bindComposerScopeSummary() {
  const details = document.getElementById("composer-scope");
  const summary = document.getElementById("composer-scope-summary");
  const bar = document.getElementById("composer-scopebar");
  if (!details || !summary || !bar) return;
  const textEl = summary.querySelector(".composer-scope-text") ?? summary;
  const readText = (sel) => document.querySelector(sel)?.textContent ?? "";
  const sync = () => {
    textEl.textContent = deriveScopeSummary({
      project: document.querySelector("#project-select")?.selectedOptions?.[0]?.textContent ?? "",
      workdir: readText("#workdir-trigger-text"),
      model: readText("#executor-model-trigger-text"),
    });
  };
  new MutationObserver(sync).observe(bar, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["hidden"],
  });
  sync();
  const SCOPE_KEY = "agent.ui.pref.composerScope";
  try {
    // 记住的是**展开**：默认收起（回走的密度反馈），展开过一次的用户不必每轮再点
    details.open = localStorage.getItem(SCOPE_KEY) === "1";
  } catch { /* 偏好读不到就用默认收起 */ }
  details.addEventListener("toggle", () => {
    try {
      if (details.open) localStorage.setItem(SCOPE_KEY, "1");
      else localStorage.removeItem(SCOPE_KEY);
    } catch { /* 写不进去不影响展开本身 */ }
  });
})();
/** 提交在飞。**必须进模式**，不能命令式改 btn.disabled——服务端在返回响应
    之前就广播了 run_created，列表刷新会立刻把按钮重算成"可点" */
let submitting = false;
/** 开会话选中的 design 模板；提交后 seed，画布顶条不再放模板钮 */
let selectedDesignTemplate = /** @type {string|null} */ (null);
/** 空态设计模式门面：输入框 + 6 页签 chip + 样例卡 */
let designModeActive = false;
let workspaceFace = "work";
let workCatalogOpen = false;
/**
 * Code 脸的核查偏好（切脸时记忆/还原用）。出发状态必须与设置中心同源——
 * 旧硬编码 `true` 会在启动「默认 Work 脸 → 应用记忆的 Code 脸」这段迁移里
 * 把设置默认值和「默认关；需要时再开」的文案一起悄悄盖掉（走查 U2）。
 */
let codeVerifyPref = composerDefaults(uiSettings).verify;
/**
 * 本次会话手动打开过右列？——内容驱动让位判据之一（二轮走查）。
 * 不落盘：把"打开"持久化会让窄档 sheet 下次进来自动弹出来抢屏。
 */
let railOpenedThisSession = false;
/** 文件树根层条目数：null=未知（未加载/未落定），由 file-tree 的 onEntriesChanged 维护 */
let railTreeEntryCount = null;
let selectedDesignTab = /** @type {string|null} */ (null);
let selectedDesignId = /** @type {string|null} */ (null);
let selectedDesignSample = /** @type {string|null} */ (null);
let selectedDesignLook = /** @type {string|null} */ (null);
let selectedDesignFilePack = /** @type {string|null} */ (null);
/** Work 空态点了「做一页 / 做纪要」才进稿件管线；普通人话不带 facade=design */
let workDesignChip = false;
let designRouteHint = /** @type {string|null} */ (null);
let designCatalog = [];
let designFilePacks = [];
/** 与具体 run 无关的提交错误（新建路径） */
let newRunError = null;

// ---- DOM 引用 ----
const submitForm = /** @type {HTMLFormElement} */ (document.getElementById("submit-form"));
const taskInput = /** @type {HTMLTextAreaElement} */ (document.getElementById("task-input"));
const verifyToggle = /** @type {HTMLInputElement} */ (document.getElementById("verify-toggle"));
const submitBtn = /** @type {HTMLButtonElement} */ (document.getElementById("submit-btn"));
const queueChips = /** @type {HTMLElement} */ (document.getElementById("queue-chips"));
const submitError = /** @type {HTMLElement} */ (document.getElementById("submit-error"));
const themeToggle = /** @type {HTMLButtonElement} */ (document.getElementById("theme-toggle"));
const themePicker = /** @type {HTMLElement} */ (document.getElementById("theme-picker"));
const themeMenu = /** @type {HTMLElement} */ (document.getElementById("theme-menu"));
const themeChoices = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll("[data-theme-choice]")]);
const knobsToggle = /** @type {HTMLButtonElement} */ (document.getElementById("knobs-toggle"));
const runKnobs = /** @type {HTMLElement} */ (document.getElementById("run-knobs"));
const packSelect = /** @type {HTMLSelectElement} */ (document.getElementById("pack-select"));
const autoPackToggle = /** @type {HTMLInputElement|null} */ (document.getElementById("auto-pack-toggle"));
const effortSelect = /** @type {HTMLSelectElement} */ (document.getElementById("effort-select"));
const rubricInput = /** @type {HTMLTextAreaElement} */ (document.getElementById("rubric-input"));
const planModeToggle = /** @type {HTMLInputElement|null} */ (document.getElementById("plan-mode-toggle"));
const multiAgentToggle = /** @type {HTMLInputElement|null} */ (document.getElementById("multi-agent-toggle"));
const autoApproveToggle = /** @type {HTMLInputElement} */ (document.getElementById("auto-approve-toggle"));
const permissionModeSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById("permission-mode-select"));
const workdirSelect = /** @type {HTMLSelectElement} */ (document.getElementById("workdir-select"));
const projectSelect = /** @type {HTMLSelectElement|null} */ (document.getElementById("project-select"));
const PROJECT_ADD_VALUE = "__new_project__";
/** @type {Array<{id:string,name:string,workdirs:string[],primaryWorkdir:string,createdAt:string}>} */
let availableProjects = [];
/** @type {null|{ paint:()=>void, open:()=>void, close:()=>void, isOpen:()=>boolean }} */
let workdirComboboxApi = null;
/** @type {null|{ paint:()=>void, refresh:()=>Promise<unknown>, checkout:(b:string)=>Promise<void>, close:()=>void }} */
let workspaceGitChipApi = null;
const useVerifierModel = /** @type {HTMLInputElement} */ (document.getElementById("use-verifier-model"));
const usePlannerModel = /** @type {HTMLInputElement} */ (document.getElementById("use-planner-model"));
const sidebar = /** @type {HTMLElement} */ (document.getElementById("sidebar"));
const sidebarCollapseBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById("sidebar-collapse"));
const sidebarExpandBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById("sidebar-expand"));
const mainPanel = /** @type {HTMLElement} */ (document.getElementById("main-panel"));
const runFilter = /** @type {HTMLSelectElement} */ (document.getElementById("run-filter"));
upgradeSelects(document);
const runSearch = /** @type {HTMLInputElement} */ (document.getElementById("run-search"));
const statusAnnouncer = /** @type {HTMLElement} */ (document.getElementById("status-announcer"));
const newChatBtn = /** @type {HTMLButtonElement} */ (document.getElementById("new-chat-btn"));
const fileUpload = /** @type {HTMLInputElement} */ (document.getElementById("file-upload"));
const uploadList = /** @type {HTMLElement} */ (document.getElementById("upload-list"));

// ---- 响应式：窄屏视图状态 ----
const NARROW_BP = 700;
function isNarrow() {
  return window.innerWidth <= NARROW_BP;
}

function sidebarIsHidden() {
  return document.body.classList.contains("sidebar-collapsed")
    || sidebar.classList.contains("narrow-hidden");
}

function syncSidebarChrome() {
  const hidden = sidebarIsHidden();
  // 左栏宽度是右列预算的一项：收起/展开后右列必须重算（否则边界停在旧值）
  paintRightRail();
  if (sidebarExpandBtn) {
    sidebarExpandBtn.hidden = !hidden;
    sidebarExpandBtn.setAttribute("aria-expanded", String(!hidden));
  }
  if (sidebarCollapseBtn) {
    sidebarCollapseBtn.setAttribute("aria-expanded", String(!hidden));
  }
}

function setSidebarCollapsed(collapsed, { persist = true } = {}) {
  document.body.classList.toggle("sidebar-collapsed", Boolean(collapsed));
  if (persist) writeSidebarCollapsed(localStorage, Boolean(collapsed));
  if (!collapsed) {
    sidebar.classList.remove("narrow-hidden");
    mainPanel.classList.remove("narrow-full");
  }
  syncSidebarChrome();
}

function toggleSidebar() {
  if (isNarrow() && selectedRunId && !document.body.classList.contains("sidebar-collapsed")) {
    const hide = !sidebar.classList.contains("narrow-hidden");
    sidebar.classList.toggle("narrow-hidden", hide);
    mainPanel.classList.toggle("narrow-full", hide);
    syncSidebarChrome();
    return;
  }
  setSidebarCollapsed(!document.body.classList.contains("sidebar-collapsed"));
}

/**
 * 窄窗左栏让位（2026-09-18 回走 §2.3，判据在 `shouldYieldSidebar`）：
 * 视口窄于让位边界（=右列同一份预算）且有会话在开时，左栏默认收起。
 * - **不写用户偏好**（persist:false）：偏好是另一个键，窗口回到边界之上时按它恢复；
 * - 收起前要求左栏可见（`!sidebarIsHidden()`）：视口逼出来的那次收起只做一次，
 *   用户随后手动展开不与之打架；
 * - 左栏 width 在收起态量不到（display:none），所以记最近一次实测值兜底。
 */
let lastSidebarWidth = 280; // styles.css 的声明宽；可见时随实测更新
let sidebarYielded = false;

function syncSidebarYield() {
  const el = document.querySelector(".sidebar");
  const measured = sidebarIsHidden() || !el ? 0 : Math.round(el.getBoundingClientRect?.().width ?? 0);
  if (measured > 0) lastSidebarWidth = measured;
  const should = shouldYieldSidebar({
    viewportWidth: window.innerWidth,
    sidebarWidth: lastSidebarWidth,
    hasOpenConversation: Boolean(selectedRunId),
  });
  if (should && !sidebarYielded && !sidebarIsHidden()) {
    sidebarYielded = true;
    setSidebarCollapsed(true, { persist: false });
    return;
  }
  if (!should && sidebarYielded) {
    sidebarYielded = false;
    // 只把「视口逼出来的收起」还回去；用户此刻手动展开着就随他
    if (sidebarIsHidden()) setSidebarCollapsed(readSidebarCollapsed(localStorage), { persist: false });
  }
}

setSidebarCollapsed(readSidebarCollapsed(localStorage), { persist: false });
syncSidebarYield();
sidebarCollapseBtn?.addEventListener("click", () => setSidebarCollapsed(true));
sidebarExpandBtn?.addEventListener("click", () => setSidebarCollapsed(false));
document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
  if (e.key !== "b" && e.key !== "B") return;
  const t = e.target;
  if (t instanceof HTMLElement && (t.closest("input, textarea, select, [contenteditable='true']"))) return;
  e.preventDefault();
  toggleSidebar();
});

function enterDetailMode() {
  if (isNarrow()) {
    sidebar.classList.add("narrow-hidden");
    mainPanel.classList.add("narrow-full");
  }
  syncSidebarChrome();
}

function exitDetailMode() {
  if (isNarrow()) {
    sidebar.classList.remove("narrow-hidden");
    mainPanel.classList.remove("narrow-full");
  }
  syncSidebarChrome();
  /**
   * 清选中这件事**两种屏宽都要做**。
   *
   * 此前整个函数体包在 `isNarrow()` 里，于是宽屏下按浏览器后退（hash 回到
   * `#/`）什么都没发生，`selectedRunId` 仍指着那个 run。合并之后这个不一致
   * 会直接变成骗人：地址栏说"没选中任何运行"，底栏却停在「继续对话」——
   * 而按 F5 之后同一个 URL 又会变成「运行任务」。同一条链接、两种去向。
   */
  selectedRunId = null;
  refreshRunListView();
  paintEmptyState();
  syncSidebarYield();
  changesApi?.setRun(null); // T8：离开会话，变更分区随之收起
  syncChangesCommand();
  artifactCanvasApi?.close(); // T10：离开会话，画布与挂账的深链一并收起
  pendingArtifact = null;
  syncArtifactCommand();
}

function backToList() {
  exitDetailMode();
  writeHash(null, null);
}

/** R-05: 更新屏幕阅读器播报 */
function announceStatus(msg) {
  if (statusAnnouncer) {
    statusAnnouncer.textContent = msg;
  }
}

function exitDesignMode() {
  if (!workCatalogOpen && !designModeActive) return;
  workCatalogOpen = false;
  designModeActive = workspaceFace === "work";
  paintEmptyState();
  syncComposer();
  announceStatus("已返回开始页");
}

function openWorkCatalog() {
  applyWorkspaceFace("work");
  workCatalogOpen = true;
  designModeActive = true;
  selectedDesignTab = selectedDesignTab && DESIGN_MODE_TABS.includes(selectedDesignTab)
    ? selectedDesignTab
    : "Prototype";
  designRouteHint = null;
  applyDesignTabDefaults(selectedDesignTab, { fillPrompt: false });
  paintEmptyState();
  syncComposer();
  void ensureDesignDraftsWorkdir();
}

function syncWorkspaceFaceChrome() {
  sidebar?.setAttribute("data-workspace-face", workspaceFace);
  document.documentElement.dataset.workspaceFace = workspaceFace;
  for (const btn of document.querySelectorAll("#workspace-face [data-workspace-face]")) {
    const on = btn.getAttribute("data-workspace-face") === workspaceFace;
    btn.setAttribute("aria-checked", String(on));
    btn.classList.toggle("is-selected", on);
  }
}

function applyWorkspaceFace(next, { persist = true, refresh = true } = {}) {
  // T16：内部枚举值已改名 work；normalizeWorkspaceFace 同时认旧值 office
  // （localStorage 里用户上一次的偏好会回流）。认不出的一律当 code——与改名前
  // `next === "office" ? "office" : "code"` 的落点一致。
  const face = normalizeWorkspaceFace(next) ?? "code";
  const prev = workspaceFace;
  workspaceFace = face;
  if (persist) writePrefString(PREF_WORKSPACE_FACE, face);
  if (prev !== face && workdirSelect) {
    rememberWorkdirForFace(prev);
    paintWorkdirsForFace();
    restoreWorkdirForFace(face);
  }
  if (face === "work") {
    if (prev !== "work" && verifyToggle) {
      codeVerifyPref = verifyToggle.checked;
      verifyToggle.checked = false;
    }
    designModeActive = true;
    workCatalogOpen = false;
    if (prev !== "work") void ensureDesignDraftsWorkdir();
  } else {
    workCatalogOpen = false;
    designModeActive = false;
    if (prev === "work" && verifyToggle) verifyToggle.checked = codeVerifyPref;
  }
  if (packSelect && prev !== face) {
    const available = [...packSelect.options].map((o) => o.value);
    const nextPack = nextPackForWorkspaceFace(face, packSelect.value, available);
    if (nextPack !== packSelect.value) {
      packSelect.value = nextPack;
      if (face === "work" && autoPackToggle) autoPackToggle.checked = false;
      updatePackHint();
    }
  }
  syncWorkspaceFaceChrome();
  if (refresh) {
    refreshRunListView();
    syncComposer();
  }
  refreshWorkdirDependents();
}

let starterGalleryApi = null;
let queueChipsApi = null;

function paintEmptyState() {
  mainPanel.classList.add("is-welcome");
  // 欢迎页 = 右列内容驱动的一个上下文（二轮走查：欢迎页一律收起）
  paintRightRail();
  const gallery = document.getElementById("starter-gallery");
  if (gallery) gallery.hidden = false;
  renderEmptyState(runs.length > 0, {
    selectedTemplate: selectedDesignTemplate,
    workspaceFace,
    // 只有点开「更多稿件」才进设计目录；日常 Work 空态要看得见「说要做什么」。
    designModeActive: workCatalogOpen,
    workdir: currentWorkdir(),
    harness: harnessSnapshot,
    im: imSnapshot,
    githubPr: githubPrReady,
  });
  renderStarterGallery({
    selectedTemplate: selectedDesignTemplate,
    workspaceFace,
    workCatalogOpen,
    designModeActive: workCatalogOpen,
    selectedDesignTab: selectedDesignTab || "Prototype",
    selectedDesignId,
    selectedDesignSample,
    selectedDesignLook,
    selectedDesignFilePack,
    catalog: designCatalog,
    installedFilePacks: designFilePacks,
    designRouteHint,
    visionConfigured: harnessVisionConfigured(harnessSnapshot),
  });
  syncWelcomeComposerField();
}

function leaveWelcomeLayout() {
  mainPanel.classList.remove("is-welcome");
  // 进对话：右列回到内容驱动（有内容按意图开，没内容收）
  paintRightRail();
  const gallery = document.getElementById("starter-gallery");
  if (gallery) {
    gallery.hidden = true;
    if (starterGalleryApi) starterGalleryApi.clear();
    else gallery.innerHTML = "";
  }
  syncWelcomeComposerField();
}

/** 输入框：空着压成一行，聚焦或有字再长高。欢迎态与对话态同一套。 */
function syncWelcomeComposerField() {
  const form = document.getElementById("submit-form");
  if (form) form.classList.toggle("is-composing", Boolean(taskInput.value.trim()));
  taskInput.style.height = "auto";
  const expanded = Boolean(taskInput.value) || document.activeElement === taskInput;
  const min = expanded ? 40 : 36;
  const max = expanded ? 160 : 36;
  taskInput.style.height = `${Math.min(Math.max(taskInput.scrollHeight, min), max)}px`;
}

function paintDesignTemplateChip() {
  const chip = document.getElementById("design-template-chip");
  if (!chip) return;
  const spec = selectedDesignTemplate ? designTemplateById(selectedDesignTemplate) : null;
  if (!spec || composerMode?.kind === "append" || composerMode?.kind === "stop") {
    chip.hidden = true;
    chip.textContent = "";
    chip.classList.remove("is-active");
    return;
  }
  chip.hidden = false;
  chip.classList.add("is-active");
  chip.textContent = `模板 · ${spec.title} ×`;
  chip.title = "取消这次选用的模板";
}

function applyDesignTabDefaults(tab, { fillPrompt = false } = {}) {
  const first = designSamplesForTab(tab)[0];
  if (!first) {
    selectedDesignSample = null;
    selectedDesignId = null;
    selectedDesignTemplate = null;
    return;
  }
  selectedDesignSample = first.id;
  selectedDesignId = first.designId;
  selectedDesignTemplate = first.template;
  if (fillPrompt && (!taskInput.value.trim() || isDesignSamplePrompt(taskInput.value) || isDesignTemplatePrompt(taskInput.value))) {
    taskInput.value = composePromptWithLook(first.prompt, selectedDesignLook);
    syncWelcomeComposerField();
  }
}

function applyDesignLook(id, { toggle = false } = {}) {
  const next = nextDesignLookState(id, {
    selectedDesignLook,
    prompt: taskInput.value,
  }, { toggle });
  selectedDesignLook = next.selectedDesignLook;
  if (next.prompt !== taskInput.value) {
    taskInput.value = next.prompt;
    taskInput.focus();
    taskInput.setSelectionRange(taskInput.value.length, taskInput.value.length);
    syncWelcomeComposerField();
  }
  const spec = selectedDesignLook ? designLookById(selectedDesignLook) : null;
  if (spec) announceStatus(`已选用色板：${spec.label}`);
  paintEmptyState();
  syncComposer();
}

function applyDesignSample(id, { toggle = false } = {}) {
  const next = nextDesignSampleState(id, {
    selectedDesignSample,
    selectedDesignId,
    selectedDesignTemplate,
    selectedDesignLook,
    prompt: taskInput.value,
  }, { toggle });
  selectedDesignSample = next.selectedDesignSample;
  selectedDesignId = next.selectedDesignId;
  selectedDesignTemplate = next.selectedDesignTemplate;
  selectedDesignFilePack = null;
  designRouteHint = null;
  if (next.prompt !== taskInput.value) {
    taskInput.value = next.prompt;
    taskInput.focus();
    taskInput.setSelectionRange(taskInput.value.length, taskInput.value.length);
    syncWelcomeComposerField();
  }
  if (selectedDesignTemplate && packSelect && [...packSelect.options].some((o) => o.value === "design")) {
    packSelect.value = "design";
    if (autoPackToggle) autoPackToggle.checked = false;
  }
  const spec = selectedDesignSample ? designSamplesForTab(selectedDesignTab || "Prototype").find((s) => s.id === selectedDesignSample) : null;
  if (spec) announceStatus(`已选用样例：${spec.title}`);
  paintEmptyState();
  paintDesignTemplateChip();
  syncComposer();
}

function applyDesignTemplate(id, { toggle = false } = {}) {
  const next = !id ? null : (toggle && selectedDesignTemplate === id ? null : String(id));
  selectedDesignTemplate = next;
  if (!next) selectedDesignSample = null;
  const spec = next ? designTemplateById(next) : null;
  if (spec) {
    if (packSelect && [...packSelect.options].some((o) => o.value === "design")) {
      packSelect.value = "design";
    }
    if (autoPackToggle) autoPackToggle.checked = false;
    const cur = taskInput.value.trim();
    if (!cur || isDesignTemplatePrompt(cur) || isDesignSamplePrompt(cur)) {
      taskInput.value = composePromptWithLook(spec.prompt, selectedDesignLook);
      taskInput.focus();
      taskInput.setSelectionRange(taskInput.value.length, taskInput.value.length);
      syncWelcomeComposerField();
    }
    announceStatus(`已选用模板：${spec.title}`);
  } else if (isDesignTemplatePrompt(taskInput.value) || isDesignSamplePrompt(taskInput.value)) {
    taskInput.value = "";
    syncWelcomeComposerField();
  }
  const empty = document.querySelector(".empty-state--welcome");
  if (empty) paintEmptyState();
  paintDesignTemplateChip();
}

// ---- 运行列表刷新 ----
function getFilteredRuns() {
  const allProjects = document.getElementById("sidebar-all-projects")?.checked === true;
  const faced = filterRunsByWorkspaceFace(runs, workspaceFace);
  const project = allProjects ? null : selectedComposerProject();
  return filterRunsByQuery(
    filterRunsByStatus(
      project
        ? filterRunsByComposerWorkdir(faced, "", false, composerListMembership(project))
        : faced,
      runStates,
      currentFilter,
    ),
    currentQuery,
  );
}

let sidebarRunListApi = null;
{
  // Phase 3 Wave 2-B + 5-D + 5-E：优先挂载 React 19 侧栏会话列表、决策坞（#action-dock）、
  // 欢迎起步画廊（#starter-gallery）与排队消息芯片（#queue-chips）；未执行 ui:build 时无感回退旧版。
  const runListMount = document.getElementById("run-list");
  const actionDockMount = document.getElementById("action-dock");
  const starterGalleryMount = document.getElementById("starter-gallery");
  const queueChipsMount = document.getElementById("queue-chips");
  if (runListMount || actionDockMount || starterGalleryMount || queueChipsMount) {
    const coreIslandsUrl = "/web/islands.js";
    Promise.all([import(/* @vite-ignore */ coreIslandsUrl), import("/app.js"), import("/dom/patch.js")])
      .then(([islands, appMod, patchMod]) => {
        if (runListMount && typeof islands.initSidebarRunListIsland === "function") {
          sidebarRunListApi = islands.initSidebarRunListIsland(runListMount, {
            groupRunsByWorkdir: appMod.groupRunsByWorkdir,
            runItemStateFace: appMod.runItemStateFace,
            resolveDisplayedTitle: appMod.resolveDisplayedTitle,
          });
          if (sidebarRunListApi) refreshRunListView();
        }
        if (
          actionDockMount &&
          typeof islands.initActionDockIsland === "function" &&
          typeof appMod.setActionDockRenderer === "function"
        ) {
          const actionDockApi = islands.initActionDockIsland(actionDockMount, {
            describeApprovalAction: appMod.describeApprovalAction,
            runHasClosed: appMod.runHasClosed,
            visiblePendingApprovals: appMod.visiblePendingApprovals,
            deriveChildAgents: appMod.deriveChildAgents,
            renderPlanReviewHtml: appMod.renderPlanReviewHtml,
            collectPlanGateEdits: appMod.collectPlanGateEdits,
          });
          if (actionDockApi) {
            appMod.setActionDockRenderer((payload) => actionDockApi.render(payload));
          }
        }
        if (
          typeof islands.initConversationStreamIsland === "function" &&
          typeof appMod.setConversationRenderer === "function"
        ) {
          const conversationStreamApi = islands.initConversationStreamIsland({
            chatItemSig: appMod.chatItemSig,
            renderChatItem: appMod.renderChatItem,
            updateLiveNode: appMod.updateLiveNode,
            thinkingPrefOpen: appMod.thinkingPrefOpen,
            keepScrollAnchored: patchMod.keepScrollAnchored,
          });
          if (conversationStreamApi) {
            appMod.setConversationRenderer((hostEl, payload) =>
              conversationStreamApi.render(hostEl, payload),
            );
          }
        }
        if (
          starterGalleryMount &&
          typeof islands.initStarterGalleryIsland === "function" &&
          typeof appMod.setStarterGalleryRenderer === "function"
        ) {
          starterGalleryApi = islands.initStarterGalleryIsland(starterGalleryMount, {
            CODE_STARTER_JOBS: appMod.CODE_STARTER_JOBS,
            WORK_STARTER_JOBS: appMod.WORK_STARTER_JOBS,
            WORK_MORE_DRAFTS: appMod.WORK_MORE_DRAFTS,
            DESIGN_MODE_TABS: appMod.DESIGN_MODE_TABS,
            DESIGN_LOOKS: appMod.DESIGN_LOOKS,
            normalizeWorkspaceFace: appMod.normalizeWorkspaceFace,
            designTabLabel: appMod.designTabLabel,
            designSamplesForTab: appMod.designSamplesForTab,
            designLookById: appMod.designLookById,
            designSampleBlockedReason: appMod.designSampleBlockedReason,
          });
          if (starterGalleryApi) {
            appMod.setStarterGalleryRenderer((opts) => starterGalleryApi.render(opts));
            if (mainPanel?.classList.contains("is-welcome")) {
              paintEmptyState();
            }
          }
        }
        if (queueChipsMount && typeof islands.initQueueChipsIsland === "function") {
          queueChipsApi = islands.initQueueChipsIsland(queueChipsMount, {
            paintConversationUserText: appMod.paintConversationUserText,
            stripHostEditScopeChrome: appMod.stripHostEditScopeChrome,
          });
          if (queueChipsApi) syncQueueChips();
        }
      })
      .catch(() => { /* 未构建时回退旧版 renderRunList / patchApprovalRail / patchConversation / renderStarterGallery / renderQueueChips */ });
  }
}

function refreshRunListView() {
  if (selectedRunId) {
    const tip = conversationTipId(runs, selectedRunId);
    if (tip && tip !== selectedRunId) {
      selectRun(tip);
      return;
    }
  }
  const filtered = getFilteredRuns();
  const metaMap = deriveRunListItems(filtered, runStates, unreadRuns);
  const groupState = {
    collapsed: readCollapsedWorkdirGroups(),
    projects: availableProjects,
    onToggle: (key) => {
      toggleCollapsedWorkdirGroup(key);
      refreshRunListView();
    },
    onOpenArtifacts: (projectId) => navigateToArtifacts({ projectId }),
  };
  if (sidebarRunListApi) {
    sidebarRunListApi.render({
      runs: filtered,
      selectedRunId,
      metaMap,
      collapsed: groupState.collapsed,
      projects: groupState.projects,
      onSelect: selectRun,
      onDelete: deleteConversation,
      onToggle: groupState.onToggle,
      onOpenArtifacts: groupState.onOpenArtifacts,
    });
  } else {
    renderRunList(filtered, selectedRunId, selectRun, metaMap, deleteConversation, groupState);
  }
  if (!selectedRunId) {
    paintEmptyState();
  }
  // 选中态、列表内容、run 状态三者任一变了底栏就可能换模式——这里是它们的汇合点
  syncComposer();
}

async function deleteConversation(runId) {
  if (!runId) return;
  const ok = window.confirm("删除这条对话？档案一并去掉，不能恢复。");
  if (!ok) return;
  const ids = conversationChainIds(runs, runId);
  for (const id of ids) {
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        const body = await res.json().catch(() => ({}));
        showSubmitError(humanizeActionFailure("删除", res.status, body.error));
        return;
      }
    } catch (err) {
      showSubmitError(`删除失败：${err.message ?? "网络错误"}`);
      return;
    }
  }
}

async function loadRuns() {
  try {
    const res = await fetch("/api/runs");
    if (!res.ok) return;
    runs = await res.json();
    maybeRepaintWorkdirsForFace();
    refreshRunListView();
    if (selectedRunId) syncAutoApprove(selectedRunId);
    // 列表是通知中心对历史 run 的对账来源（首次调用只播种，不刷屏）
    notificationsApi?.syncRuns();
    // 指挥中心随列表对账一起刷新（运行中/最近完成两栏的数据源就是这份列表）
    boardApi?.refresh();
    attentionBarApi?.refresh(); // T20：同一份 store，同一节拍
    void refreshUsageSpend();
    void refreshCiteCandidates();
  } catch {
    // 服务器未就绪时静默
  }
}

// ---- R-08 筛选器 ----
runFilter.addEventListener("change", () => {
  currentFilter = runFilter.value;
  refreshRunListView();
});
{
  const allBox = document.getElementById("sidebar-all-projects");
  if (allBox) {
    try {
      if (localStorage.getItem("agent.ui.pref.sidebarAllProjects") === "0") allBox.checked = false;
      else allBox.checked = true;
    } catch { allBox.checked = true; }
    allBox.addEventListener("change", () => {
      try { localStorage.setItem("agent.ui.pref.sidebarAllProjects", allBox.checked ? "1" : "0"); } catch { /* ignore */ }
      refreshRunListView();
    });
  }
}
{
  const filterBtn = document.getElementById("sidebar-filter-btn");
  const filterMenu = document.getElementById("sidebar-filter-menu");
  if (filterBtn && filterMenu) {
    const setFilterOpen = (open) => {
      filterMenu.hidden = !open;
      filterBtn.setAttribute("aria-expanded", String(open));
    };
    filterBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      setFilterOpen(filterMenu.hidden);
    });
    document.addEventListener("pointerdown", (event) => {
      if (filterMenu.hidden) return;
      const target = /** @type {Node|null} */ (event.target);
      if (target && (filterMenu.contains(target) || filterBtn.contains(target))) return;
      setFilterOpen(false);
    });
  }
}

// 搜索：列表用键控补丁更新，不重建节点，所以边打字边过滤不会打断输入焦点
if (runSearch) {
  runSearch.addEventListener("input", () => {
    currentQuery = runSearch.value;
    refreshRunListView();
  });
}

// ---- 选择运行 ----
function selectRun(runId, opts = {}) {
  if (selectedRunId === runId) return;
  selectedRunId = runId;
  syncSidebarYield();
  unreadRuns.delete(runId); // 看了就算读过
  refreshRunListView();

  // 拆成两件事：确保有 state、确保有订阅。旧实现在"已有 state"时直接 return，
  // 于是一个断过线的 run 被重新打开时永远不会重新订阅，界面就此定格。
  const state = ensureState(runId);
  if (!state) return;
  syncConnectionBanner();
  hydrateThreadAncestors(runId);
  renderDetailWithState(state);
  enterDetailMode();
  // 产物深链选中会话时不许 writeHash：它会关画布并清 pending，右侧变空白。
  if (!opts.keepHash) writeHash(runId, activeTabs.get(runId));
  announceStatus(`已选择运行：${state.task}`);
  ensureSubscription(runId);
  syncAutoApprove(runId);
  paintSpendSurfaces();
}

/** 谱系上的父 run 也要有事件流，对话才能按收官形态拼出来。 */
function hydrateThreadAncestors(tipId) {
  for (const id of ancestorRunIds(runs, tipId)) {
    if (id === tipId) continue;
    const st = ensureState(id);
    if (!st) continue;
    if ((st.timeline?.length ?? 0) === 0) ensureSubscription(id);
  }
}

function ensureState(runId) {
  const existing = runStates.get(runId);
  const info = runs.find((r) => r.runId === runId);
  if (existing) {
    let next = existing;
    if (info && existing.archived !== Boolean(info.archived)) {
      next = { ...next, archived: Boolean(info.archived) };
    }
    // 列表已收工：本地残留的 pending 是切会话幽灵卡，当场过期。
    if (info?.status === "done") {
      const leftover = (next.pendingApprovals ?? []).some((a) => a.status === "pending");
      if (next.status !== "done" || leftover) {
        next = expirePendingApprovals({ ...next, status: "done" });
      }
    }
    if (next !== existing) runStates.set(runId, next);
    return next;
  }
  if (!info) return null;
  const state = createInitialState(runId, info.task, info.verify, {
    archived: Boolean(info.archived),
    createdAt: info.createdAt,
  });
  if (info.status === "done") state.status = "done";
  runStates.set(runId, state);
  return state;
}

// ---- 标签页切换 (R-03) ----
document.addEventListener("tab-switch", (e) => {
  const tab = normalizeTab(/** @type {CustomEvent} */ (e).detail.tab);
  if (selectedRunId) {
    activeTabs.set(selectedRunId, tab);
    writeHash(selectedRunId, tab);
    const state = runStates.get(selectedRunId);
    if (state) {
      renderDetailWithState(state);
      // 重渲染换掉了 DOM 节点：把焦点交还给新选中的标签，
      // 否则方向键切换一次后焦点掉回 body，键盘用户被踢出标签组
      const next = document.getElementById(`tab-${tab}`);
      if (next) next.focus();
    }
  }
});

// ---- hash 路由（V-17）----
// 深链与刷新不丢位置：#/run/<id>/<face>；设置中心占 #/settings（T7）。
// 零依赖，不引路由库。
let suppressHashHandling = false;

function writeHash(runId, tab) {
  const next = runId ? `#/run/${runId}/${tab || "loop"}` : "#/";
  if (location.hash === next) return;
  suppressHashHandling = true;
  location.hash = next;
  // 程序化导航离开设置/定时任务/产物画布/指挥中心视图（writeHash 抑制了 hashchange，applyHash 不会替我们关）
  settingsApi?.close();
  schedulesApi?.close();
  boardApi?.close();
  artifactsApi?.close();
  usageApi?.close();
  artifactCanvasApi?.close();
  pendingArtifact = null;
  applyDocumentTabTitle(runId ? "run" : "home");
  // hashchange 是异步派发的，标志位要等它跑完再清
  setTimeout(() => { suppressHashHandling = false; }, 0);
}

/**
 * 七路路由：设置 / 定时任务 / 指挥中心 / 产物画廊 / 产物画布 / 会话详情 / 主视图。
 * 各独立视图的判定与对应 features/*.js 共用一条，不各写一份。
 * 产物画布（parseArtifactRoute）必须先于通用 `#/run/<id>/<tab>`——
 * 否则 "artifact/3" 会被 normalizeTab 吞成 loop。
 */
function parseRoute() {
  if (isSettingsRoute(location.hash || "")) return { kind: "settings" };
  if (isSchedulesRoute(location.hash || "")) return { kind: "schedules" };
  if (isCommandCenterRoute(location.hash || "")) return { kind: "board" };
  if (isArtifactsRoute(location.hash || "")) return { kind: "artifacts" };
  if (isUsageRoute(location.hash || "")) return { kind: "usage" };
  const artifact = parseArtifactRoute(location.hash || "");
  if (artifact) return { kind: "artifact", runId: artifact.runId, path: artifact.path, index: artifact.index, full: artifact.full };
  const m = /^#\/run\/([^/]+)(?:\/([^/?]+))?/.exec(location.hash || "");
  if (!m) return { kind: "home" };
  return { kind: "run", runId: decodeURIComponent(m[1]), tab: normalizeTab(m[2]) };
}

async function fetchUsageReport() {
  const res = await fetch("/api/usage");
  if (!res.ok) throw new Error(humanizeActionFailure("用量", res.status));
  return res.json();
}

function selectedRunCost() {
  if (!selectedRunId) return null;
  return runStates.get(selectedRunId)?.runEnd?.cost ?? null;
}

function currentSpendFace() {
  return deriveSpendFace({
    usage: usageReportCache,
    runCost: selectedRunCost(),
    now: Date.now(),
  });
}

function paintSpendSurfaces() {
  paintHomeSpend(document.getElementById("home-spend"), currentSpendFace());
  boardApi?.refresh();
}

async function refreshUsageSpend() {
  try {
    usageReportCache = parseUsageReport(await fetchUsageReport());
    paintSpendSurfaces();
  } catch {
    // 断线时保留上次读数，不要闪「今日还没花费」
    if (usageReportCache == null) paintSpendSurfaces();
  }
}

/** 进入消耗视图：走 hash，浏览器前进/后退天然可用。侧栏入口已收进设置。 */
function navigateToUsage() {
  if (isUsageRoute(location.hash || "")) {
    usageApi?.open();
    return;
  }
  location.hash = USAGE_HASH;
}

function navigateToSettings() {
  enteredSettingsFromApp = true;
  if (isSettingsRoute(location.hash || "")) {
    settingsApi?.open();
    return;
  }
  location.hash = SETTINGS_HASH;
}

/** 进入定时任务视图：与设置视图同一条 hash 路由纪律 */
function navigateToSchedules() {
  enteredSchedulesFromApp = true;
  if (isSchedulesRoute(location.hash || "")) {
    schedulesApi?.open();
    return;
  }
  location.hash = SCHEDULES_HASH;
}

/** 设置视图的「返回」：应用内进入 → 历史后退到来处；深链直达 → 回主视图 */
function closeSettingsRoute() {
  if (enteredSettingsFromApp && history.length > 1) {
    history.back();
    return;
  }
  location.hash = "#/";
}

/** 定时任务视图的「返回」：同设置视图 */
function closeSchedulesRoute() {
  if (enteredSchedulesFromApp && history.length > 1) {
    history.back();
    return;
  }
  location.hash = "#/";
}

/** 进入指挥中心视图：与设置视图同一条 hash 路由纪律 */
function navigateToBoard() {
  enteredBoardFromApp = true;
  if (isCommandCenterRoute(location.hash || "")) {
    boardApi?.open();
    return;
  }
  location.hash = COMMAND_CENTER_HASH;
}

/** 指挥中心视图的「返回」：同设置视图 */
function closeBoardRoute() {
  if (enteredBoardFromApp && history.length > 1) {
    history.back();
    return;
  }
  location.hash = "#/";
}

function closeUsageRoute() {
  location.hash = "#/";
}

function currentArtifactsFilter() {
  const project = selectedComposerProject();
  if (project?.id) return { projectId: project.id };
  const wd = workdirSelect?.value;
  if (wd && wd !== WORKDIR_ADD_VALUE) return { workdir: wd };
  const snapWd = harnessSnapshot?.workdir;
  if (snapWd) return { workdir: snapWd };
  return {};
}

/** 进入产物画廊：与设置视图同一条 hash 路由纪律 */
function navigateToArtifacts(filter) {
  enteredArtifactsFromApp = true;
  artifactsFilter = filter ?? currentArtifactsFilter();
  if (isArtifactsRoute(location.hash || "")) {
    artifactsApi?.open(artifactsFilter);
    return;
  }
  location.hash = ARTIFACTS_HASH;
}

function closeArtifactsRoute() {
  if (enteredArtifactsFromApp && history.length > 1) {
    history.back();
    return;
  }
  location.hash = "#/";
}

function openGalleryArtifact(card) {
  if (card?.runId && card?.rel) {
    openArtifactByPath(card.runId, card.rel);
    return;
  }
  enteredArtifactsFromApp = false;
  artifactsApi?.close();
  if (location.hash === ARTIFACTS_HASH) {
    suppressHashHandling = true;
    location.hash = "#/";
    setTimeout(() => { suppressHashHandling = false; }, 0);
  }
  if (!filePreviewApi || !card?.rel) {
    announceStatus("没有会话可以预览这份产物");
    return;
  }
  filePreviewApi.open({
    path: card.rel,
    url: buildFilePreviewUrl({ path: card.rel, workdir: card.workdir }),
  });
}

function applyHash() {
  const route = parseRoute();
  applyDocumentTabTitle(route.kind);
  if (route.kind === "settings") {
    schedulesApi?.close();
    boardApi?.close();
    artifactsApi?.close();
    usageApi?.close();
    settingsApi?.open();
    return;
  }
  if (route.kind === "schedules") {
    settingsApi?.close();
    boardApi?.close();
    artifactsApi?.close();
    usageApi?.close();
    schedulesApi?.open();
    return;
  }
  if (route.kind === "board") {
    settingsApi?.close();
    schedulesApi?.close();
    artifactsApi?.close();
    usageApi?.close();
    artifactCanvasApi?.close();
    pendingArtifact = null;
    void refreshUsageSpend();
    boardApi?.open();
    return;
  }
  if (route.kind === "artifacts") {
    settingsApi?.close();
    schedulesApi?.close();
    boardApi?.close();
    usageApi?.close();
    artifactCanvasApi?.close();
    pendingArtifact = null;
    artifactsApi?.open(artifactsFilter ?? currentArtifactsFilter());
    return;
  }
  if (route.kind === "usage") {
    settingsApi?.close();
    schedulesApi?.close();
    boardApi?.close();
    artifactsApi?.close();
    artifactCanvasApi?.close();
    pendingArtifact = null;
    usageApi?.open();
    return;
  }
  settingsApi?.close();
  schedulesApi?.close();
  boardApi?.close();
  artifactsApi?.close();
  usageApi?.close();
  if (route.kind === "artifact") {
    // 产物画布深链：先确保会话选中（selectRun 的 writeHash 会盖掉深链，随后恢复），
    // 产物清单就位后 openPendingArtifact 补开；state 还没流到产物时挂账等渲染。
    // full 跟随深链（?full = 放大态），刷新后形态不丢。
    pendingArtifact = { runId: route.runId, path: route.path, index: route.index, full: Boolean(route.full) };
    if (route.runId !== selectedRunId) {
      selectRun(route.runId, { keepHash: true });
      // 路径形态深链重写回地址时也要按路径写——route.index 在路径形态下是 null，
      // 拿它去 encode 会写成 artifact/0，把深链静默换成第 0 件。
      const ref = route.path !== null && route.path !== undefined ? { path: route.path } : route.index;
      const target = encodeArtifactHash(route.runId, ref, { full: Boolean(route.full) });
      if (location.hash !== target) {
        suppressHashHandling = true;
        location.hash = target;
        setTimeout(() => { suppressHashHandling = false; }, 0);
      }
    }
    openPendingArtifact();
    return;
  }
  artifactCanvasApi?.close();
  pendingArtifact = null;
  enteredCanvasFromApp = false;
  enteredSettingsFromApp = false;
  enteredSchedulesFromApp = false;
  enteredBoardFromApp = false;
  enteredArtifactsFromApp = false;
  if (route.kind === "home") {
    if (selectedRunId) backToList();
    return;
  }
  activeTabs.set(route.runId, route.tab);
  if (route.runId !== selectedRunId) {
    selectRun(route.runId);
  } else {
    const state = runStates.get(route.runId);
    if (state) renderDetailWithState(state);
  }
}

window.addEventListener("hashchange", () => {
  if (suppressHashHandling) return;
  applyHash();
});

// ---- 渲染详情（统一入口） ----
function renderDetailWithState(state) {
  leaveWelcomeLayout();
  const runId = state.runId;
  const info = runs.find((r) => r.runId === runId);
  const live = currentLiveBuffers(runId);

  renderRunDetail(state, {
    showBack: isNarrow(),
    onBack: backToList,
    onAllow: (approvalId) => postApproval(runId, approvalId, "allow"),
    onAllowAlways: (approvalId) => postApproval(runId, approvalId, "allow", undefined, "conversation"),
    onDenyReason: (approvalId, reason) =>
      postApproval(runId, approvalId, "deny", reason || ""),
    harness: harnessSnapshot,
    liveText: live.text,
    liveThinking: live.thinking,
    onPlanDecision: (decision, extra) => postPlanDecision(runId, decision, extra),
    onHandoffDecision: (decision) => postHandoffDecision(runId, decision),
    onAnswer: (answers) => postAnswer(runId, answers),
    onReveal: (path) => revealArtifact(runId, path),
    onCopyChat: (text) => { void copyChatText(text); },
    onForkChat: (id) => { void forkConversation(id || runId); },
    onRewindChat: (id, seq) => { void rewindConversation(id || runId, seq); },
    onRateChat: (id, _seq, rating, excerpt) => { void sendChatFeedback(id || runId, rating, excerpt); },
    selectedAgentId: selectedAgentByRun.get(runId) ?? null,
    onOpenAgent: (id) => {
      if (!id) return;
      selectedAgentByRun.set(runId, id);
      const next = runStates.get(runId);
      if (next) renderDetailWithState(next);
    },
    onCloseAgent: () => {
      selectedAgentByRun.delete(runId);
      const next = runStates.get(runId);
      if (next) renderDetailWithState(next);
    },
    onOpenCanvas: (path) => openArtifactByPath(runId, path),
    onPreviewPath: (path) => openArtifactByPath(runId, path),
    onOpenBrowser: (url) => openArtifactByPath(runId, url),
    previewFiles: currentRunArtifacts(runId).filter((f) => f.kind !== "browser" && !isBrowserPreviewPath(f.path)),
    inspectPaths: (paths) => inspectRunPaths(runId, paths),
    unverifiedDismissed: dismissedUnverified.has(runId),
    onDismissUnverified: () => {
      dismissedUnverified.add(runId);
      const next = runStates.get(runId);
      if (next) renderDetailWithState(next);
    },
    changeCardReviewed: reviewedAtSeq.get(runId) ?? null,
    onOpenRun: (id) => { if (id) selectRun(id); },
    onCancelCampaignChild: (childId) => {
      const cid = state.runConfig?.campaignId;
      if (!cid || !childId) return;
      void fetch(`/api/campaigns/${encodeURIComponent(cid)}/children/${encodeURIComponent(childId)}/cancel`, {
        method: "POST",
      });
    },
    onContinue: () => {
      const text = taskInput.value.trim() || "继续";
      void submitAppend({ runId, text });
    },
    /**
     * T21 错误卡的三个动作入口。
     *
     * 「重试」= 在这场对话里把**同一个任务原文**再跑一次（走既有的
     * submitAppend 续跑链），不是"把光标放回输入框让你自己重打"。
     * 「查看事件日志」= 用仓库既有的 tab-switch 事件跳 Loop 面
     *   （normalizeTab 把历史别名 "log" 也映到 loop，日志就在那条线下钻）。
     * 「复制错误详情」= buildErrorCopyText，**带 runId**（台账、归档目录、
     *   事件流全按 runId 索引，只复制一句错误描述没人知道是哪一场）。
     */
    onErrorAction: (action, state) => {
      if (action === "retry") {
        const text = String(state?.task ?? "").trim() || taskInput.value.trim() || "重试上一次的任务";
        announceStatus("已重新提交同一个任务");
        void submitAppend({ runId, text });
        return;
      }
      if (action === "logs") {
        document.dispatchEvent(new CustomEvent("tab-switch", { detail: { tab: "loop" } }));
        announceStatus("已跳到事件日志");
        return;
      }
      if (action === "copy") {
        void copyChatText(buildErrorCopyText(state)).then(() => {
          announceStatus("错误详情已复制（含 runId）");
        });
      }
    },
    threadFiles: conversationArtifactFiles(runId),
    runs,
    runStates,
    workdir: info?.workdir || currentWorkdir(),
    im: imSnapshot,
    githubPr: githubPrReady,
    canContinue: info?.canContinue === true,
    planUsed: state.runConfig?.mode === "plan",
    workspaceFace,
  });
  // T8 变更审查：详情骨架换 run 会整体重建，把分区节点搬回新的 rail-body
  // 并指向当前 run（同一节点 re-parent，加载态与展开态不丢）
  if (changesApi) {
    const railBody = document.querySelector("#main-area .rail-body");
    if (railBody) changesApi.mount(railBody);
    // T14：带上**这场运行自己记下的**工作目录，让服务端核一次口径（不是宿主当前目录）
    changesApi.setRun(runId, info?.workdir ?? state.runConfig?.workdir ?? null);
    changesApi.setKnownWrites?.(
      conversationArtifactFiles(runId).filter((f) => f && f.kind !== "upload"),
    );
  }
  syncChangesCommand();
  // T6 「本场改动」卡：renderRunDetail 已把卡画进对话，这里补宿主侧——展开文件
  // 才取 patch（收着只有路径清单，行数是 git 侧的东西）
  bindChangeCardHost();
  paintChangeCardPatches(runId, info?.workdir || currentWorkdir());
  paintReviewPanel(); // T7：面板与卡同一时机重画（内容同源，sig 相同就不动）
  // T12 阅读模式：对话渲染落定后做后处理（聚焦模式藏过程元素、插摘要行；
  // 完整模式即现状）。与 changes-panel 同一挂账时机，骨架重建时开关 re-parent。
  if (readingModeApi) {
    readingModeApi.update(
      document.querySelector("#main-area .back-bar"),
      document.querySelector("#main-area #conversation"),
    );
  }
  // T18 同类型重复折叠成组。**必须排在 reading-mode 之后**：两个后处理器
  // 在同一个容器上干活，本模块要绕开它已经藏掉的东西（.rm-hidden）。
  if (transcriptGroupingApi) {
    transcriptGroupingApi.update(document.querySelector("#main-area #conversation"));
  }
  // T10 产物画布：深链直达时 state 可能此刻才流到产物——补开挂账的画布；
  // 命令随产物有无注册/注销（产物是流式到达的，不能只挂选中态）
  openPendingArtifact();
  syncArtifactCommand();
  // 本地 SSE 把状态推到 done 时列表未必同步刷新过——底栏要立刻从「运行中」
  // 变回「继续对话」，否则用户盯着一个死按钮等
  if (runId === selectedRunId) syncComposer();
  syncScrollNav();
}

/* —— 「本场改动」卡宿主侧（计划 3 · T6）——
 * 卡的事件派生侧在 app.js（收着 = 路径清单），展开侧在这里：取 git patch
 * 填进打开的文件体。两个缓存：patch 按 `${runId}:${path}:${lastSeq}`
 * （lastSeq 进 key：文件又被改过就重取，不拿旧 patch 充数）、git root 按 workdir。 */

/** runId:path:lastSeq → FilePatch（取不到的 null 也记，不反复打） */
const changeCardPatchCache = new Map();
/** workdir → git root（/api/workspace/git 的 root 字段；非 git 目录记 null） */
const changeCardGitRootCache = new Map();
/** runId:path:lastSeq 在飞请求——连着展开同一个文件只打一次 */
const changeCardInflight = new Map();

function changeCardWorkdirOf(runId) {
  const info = runs.find((r) => r.runId === runId) ?? null;
  return info?.workdir || currentWorkdir();
}

async function changeCardGitRoot(workdir) {
  if (!workdir) return null;
  if (changeCardGitRootCache.has(workdir)) return changeCardGitRootCache.get(workdir);
  const promise = (async () => {
    try {
      const res = await fetch(`/api/workspace/git?workdir=${encodeURIComponent(workdir)}`);
      const data = res.ok ? await res.json() : null;
      const root = data && typeof data.root === "string" ? data.root : null;
      changeCardGitRootCache.set(workdir, root);
      return root;
    } catch {
      changeCardGitRootCache.set(workdir, null);
      return null;
    }
  })();
  return promise;
}

async function fillChangeCardFile(runId, workdir, body) {
  const path = body.getAttribute("data-path") ?? "";
  const lastSeq = body.getAttribute("data-last-seq") ?? "";
  const key = `${runId}:${path}:${lastSeq}`;
  let promise = changeCardInflight.get(key);
  if (!promise && changeCardPatchCache.has(key)) {
    // 命中缓存：同步画，不用等微任务（重画后重开文件走这条路）
    body.innerHTML = renderPatchHunksHtml(changeCardPatchCache.get(key), { runId, path, lastSeq });
    return;
  }
  if (!promise) {
    promise = (async () => {
      const root = await changeCardGitRoot(workdir);
      // 契约 1：diff 端点要 root 相对路径。转换失败（逃出仓库 / 非 git）宁可
      // 取不到也不猜——猜错的基准会被服务端双检放行、静默取成另一个文件。
      const rel = root ? toRepoRootRelative(path, workdir, root) : null;
      if (!rel) {
        const patch = {
          present: false,
          path,
          note: root
            ? "这个路径换算不到仓库里，取不到补丁（改的路径照列）"
            : "这个目录不是 git 仓库，取不到补丁（改的路径照列）",
        };
        changeCardPatchCache.set(key, patch);
        return patch;
      }
      const patch = await fetchFilePatch(workdir, rel);
      changeCardPatchCache.set(key, patch);
      return patch;
    })().finally(() => { changeCardInflight.delete(key); });
    changeCardInflight.set(key, promise);
  }
  const patch = await promise;
  if (!body.isConnected) return;
  body.innerHTML = renderPatchHunksHtml(patch, { runId, path, lastSeq });
}

/** 把当前打开着的文件体填上 patch（渲染每轮都叫；已画的跳过，不重刷滚动） */
function paintChangeCardPatches(runId, workdir) {
  const host = document.querySelector("#main-area #conversation");
  if (!host || !runId) return;
  for (const body of host.querySelectorAll(".chat-change-file-body")) {
    if (body.childElementCount > 0 || String(body.textContent ?? "").trim()) continue;
    const fileEl = body.closest("details.chat-change-file");
    if (!fileEl || !fileEl.open) continue;
    void fillChangeCardFile(runId, workdir, body);
  }
}

function bindChangeCardHost() {
  const host = document.querySelector("#main-area #conversation");
  if (!host || host.__changeCardBound) return;
  host.__changeCardBound = true;
  // <details> 的 toggle 不冒泡——展开文件要在 capture 阶段才收得到
  host.addEventListener("toggle", handleChangeCardToggle, true);
  host.addEventListener("click", handleChangeCardClick);
}

/* —— 「改动」审阅面板宿主侧（计划 3 · T7）——
 * 右栏第三只面板：与卡**同一套** data-change-action 挂钩、同一套处理函数、
 * 同一份 renderPatchHunksHtml——只共享，不复制。面板与卡也共用已阅容器
 * reviewedAtSeq（失效语义自动一致）。 */

/** 卡片与面板共用的已阅回调（renderRunDetail 直接引用；rid 由按钮自带） */
function handleChangeCardReview(rid, path, lastSeq) {
  const key = rid || selectedRunId;
  if (!key || !path) return;
  const byPath = reviewedAtSeq.get(key) ?? new Map();
  byPath.set(path, Number(lastSeq) || 0);
  reviewedAtSeq.set(key, byPath);
  const next = runStates.get(key);
  if (next) renderDetailWithState(next);
}

/** 卡片与面板共用的撤掉回调：只写进输入框，不发送（逐字 buildRevertMessage） */
function handleChangeCardRevert(rid, path, header, added, deleted) {
  const msg = buildRevertMessage({
    path,
    header: header ?? "",
    added: Number(added) || 0,
    deleted: Number(deleted) || 0,
  });
  taskInput.value = msg;
  taskInput.dispatchEvent(new Event("input", { bubbles: true }));
  taskInput.focus();
  const len = msg.length;
  try { taskInput.setSelectionRange(len, len); } catch { /* 输入框不可选就随它去 */ }
}

/** capture 阶段收 <details class="chat-change-file"> 的 toggle（不冒泡）：展开才取 patch */
function handleChangeCardToggle(e) {
  const details = e.target instanceof Element ? e.target : null;
  if (!details || details.tagName !== "DETAILS" || !details.classList.contains("chat-change-file")) return;
  if (!details.open || !selectedRunId) return;
  const body = details.querySelector(":scope > .chat-change-file-body");
  if (body) void fillChangeCardFile(selectedRunId, changeCardWorkdirOf(selectedRunId), body);
}

/** 卡与面板共用的 click 委托：review / revert / next-hunk / open-review-panel */
function handleChangeCardClick(e) {
  const btn = e.target instanceof Element ? e.target.closest("[data-change-action]") : null;
  if (!btn || btn.disabled) return;
  const action = btn.dataset.changeAction;
  if (action === "review") {
    handleChangeCardReview(btn.dataset.runId, btn.dataset.path, btn.dataset.lastSeq);
    return;
  }
  if (action === "revert") {
    handleChangeCardRevert(btn.dataset.runId, btn.dataset.path, btn.dataset.header, btn.dataset.added, btn.dataset.deleted);
    return;
  }
  if (action === "next-hunk") {
    // 滚到下一个 hunk——这是"动一下"，不是导航，不改地址栏。
    // ★ data-hunk-idx 是**按文件**从 0 起的（renderPatchHunksHtml 每个文件体
    // 各调一次），所以必须把查找圈在按钮所属的那个文件里——按容器查的话，
    // 展开 ≥2 个文件时，点第二个文件的 hunk 0 会命中文档序第一个 idx=1
    // （第一个文件的 hunk 1），滚去别的文件（终审 I1）。
    const container = btn.closest(".right-rail-review") ?? btn.closest(".chat-change-card");
    const scope = btn.closest(".chat-change-file") ?? container;
    const hunks = scope ? [...scope.querySelectorAll(".chat-hunk")] : [];
    const cur = Number(btn.dataset.hunkIdx);
    const next = hunks.find((h) => Number(h.dataset.hunkIdx) === cur + 1);
    if (next) next.scrollIntoView({ behavior: "smooth", block: "nearest" });
    return;
  }
  if (action === "open-review-panel") {
    // 按钮在 summary 外（a11y：summary 里嵌按钮 = nested-interactive），
    // 点击本不会带开卡；留着 preventDefault 防将来按钮搬回头行里。
    e.preventDefault();
    showRailSurface({ surface: "review" });
    paintReviewPanel();
    return;
  }
  if (action === "switch-workdir") {
    e.preventDefault();
    void switchToRunWorkdir(btn.dataset.workdir ?? "");
  }
}

/**
 * T14「切换到这个目录」：把宿主当前工作目录切到这场运行自己的目录。
 *
 * 目录不在白名单里时**先按既有纪律登记**（POST /api/workdirs，仅 loopback），
 * 登记失败就照实说、不假装切过——界面刚因为"说假话"被点名，这里不能再造一句。
 */
async function switchToRunWorkdir(path) {
  const target = String(path ?? "").trim();
  if (!target || !workdirSelect) return;
  let list = harnessSnapshot?.availableWorkdirs ?? [];
  if (!list.some((d) => sameWorkdirPath(d, target))) {
    try {
      const res = await fetch("/api/workdirs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: target }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        announceStatus(payload?.error || `切不过去：${target} 不在允许的工作目录里`);
        return;
      }
      list = Array.isArray(payload?.workdirs) ? payload.workdirs : [...list, target];
    } catch {
      announceStatus("切不过去：连不上宿主");
      return;
    }
  }
  if (harnessSnapshot) harnessSnapshot.availableWorkdirs = list;
  lastWorkdirFaceSig = "";
  paintWorkdirsForFace(list);
  // 这张脸的可见清单里若没有它（脸过滤），就把它补进本次选项——用户点的是
  // 「切到这场运行的目录」，不该被脸的默认过滤挡住
  const visible = workdirListForFace(list);
  const options = visible.some((d) => sameWorkdirPath(d, target)) ? visible : [...visible, target];
  applyWorkdirSelection(workdirSelect, options, { primary: target, extras: [] });
  writePrefString(PREF_WORKDIR, target);
  writePrefJson(PREF_WORKDIR_EXTRAS, []);
  syncProjectSelectToWorkdir();
  workdirComboboxApi?.paint();
  void workspaceGitChipApi?.refresh();
  refreshWorkdirDependents();
  announceStatus(`工作目录已切到 ${target}`);
  paintReviewPanel();
}

/** 把选中 run 的触碰文件画进面板槽（与对话里那张卡**同一份派生**，见下） */
function paintReviewPanel() {
  const slot = document.getElementById("right-rail-review");
  if (!slot) return;
  const runId = selectedRunId;
  if (!runId) {
    slot.innerHTML = "";
    slot.dataset.sig = "";
    return;
  }
  // ★ T14：范围必须与对话流一致。对话是整条谱系拼起来的（追问/回退/fork 各是
  // 一个 run），只读 tip 自己的 state 就会出现"卡说改了 12 个、面板说一个没碰"
  // ——审视报告问题 4 的原形。deriveThreadChatItems 末尾那张卡用的就是这一份。
  const files = deriveThreadTouchedFiles(runs, runStates, runId);
  const reviewed = reviewedAtSeq.get(runId);
  // 空态的第二种形态要按 **run 自己记下的工作目录**判，不是当前宿主目录
  const runWorkdir = runs.find((r) => r.runId === runId)?.workdir
    ?? runStates.get(runId)?.runConfig?.workdir
    ?? null;
  const hostWorkdir = currentWorkdir();
  // sig = 内容签名：没变就不重画——重画会把用户展开着的文件塌回去
  const sig = files.map((f) => `${f.path}:${f.edits}:${f.lastSeq}`).join("|") +
    "||" + (reviewed ? [...reviewed.entries()].map(([p, s]) => `${p}:${s}`).sort().join("|") : "") +
    "||" + String(runWorkdir ?? "") + "→" + String(hostWorkdir ?? "");
  if (slot.dataset.sig === sig) return;
  const openPaths = new Set();
  for (const details of slot.querySelectorAll("details.chat-change-file[open]")) {
    openPaths.add(details.dataset.path);
  }
  slot.innerHTML = renderReviewPanel(files, { runId, reviewed, runWorkdir, hostWorkdir });
  slot.dataset.sig = sig;
  // 保留用户在面板里展开着的文件（同一路径重开，patch 照旧）
  for (const details of slot.querySelectorAll("details.chat-change-file")) {
    if (openPaths.has(details.dataset.path)) details.open = true;
  }
  paintReviewPanelPatches();
}

/** 面板里当前打开着的文件体填上 patch（与 paintChangeCardPatches 同一时机） */
function paintReviewPanelPatches() {
  const slot = document.getElementById("right-rail-review");
  const runId = selectedRunId;
  if (!slot || !runId) return;
  for (const body of slot.querySelectorAll(".chat-change-file-body")) {
    if (body.childElementCount > 0 || String(body.textContent ?? "").trim()) continue;
    const fileEl = body.closest("details.chat-change-file");
    if (!fileEl || !fileEl.open) continue;
    void fillChangeCardFile(runId, changeCardWorkdirOf(runId), body);
  }
}

function bindReviewPanelHost() {
  const slot = document.getElementById("right-rail-review");
  if (!slot || slot.__reviewPanelBound) return;
  slot.__reviewPanelBound = true;
  slot.addEventListener("toggle", handleChangeCardToggle, true);
  slot.addEventListener("click", handleChangeCardClick);
  // 「改动」tab 点动唤回：事件流可能已经把内容带旧了，补一次重画（sig 没变就不动）
  document.addEventListener("review:reveal", () => paintReviewPanel());
}

// 面板槽是静态 DOM（不随 run 重建），启动时接一次
bindReviewPanelHost();

/**
 * 切换 Loop 面的读法。对话视图的正文按需拉——会话可达数 MB，没必要在
 * 用户根本没点开它的时候付这笔代价。
 */
function switchLoopView(runId, view) {
  loopViews.set(runId, view === "chat" ? "chat" : "events");
  const state = runStates.get(runId);
  if (state) renderDetailWithState(state);
  if (view === "chat" && !transcripts.has(runId)) void loadTranscript(runId);
}

async function loadTranscript(runId) {
  try {
    const res = await fetch(`/api/runs/${runId}/transcript`);
    if (!res.ok) return;
    transcripts.set(runId, await res.json());
    const state = runStates.get(runId);
    if (state && selectedRunId === runId) renderDetailWithState(state);
  } catch {
    // 拉不到就保持"正在载入会话…"，不伪造内容
  }
}

// run 结束时会话才落盘：若用户正停在对话视图上，收尾后自动补一次
function refreshTranscriptIfWatching(runId) {
  if (loopViews.get(runId) !== "chat") return;
  transcripts.delete(runId);
  void loadTranscript(runId);
}

/**
 * 底栏 composer 与当前选中态对齐。
 *
 * 这是**唯一**改写底栏 DOM 的入口——模式派生（deriveComposerMode）和 DOM
 * 应用（patchComposer）都在 app.js 里，所以"按钮该写什么、能不能点"这件事
 * 第一次变成可测的；这里只负责喂它当前的四个事实。
 *
 * 服务端算好的 canContinue 仍是权威（V-28：不能让用户点了才吃 409），
 * 只是现在"不能追加"不再表现为"没有输入框"，而是同一个框换个去向 + 说明原因。
 */
/** 人已经按了停止、run 还没落到 done。用来立刻改按钮，避免「点了像没点」。 */
const stoppingRuns = new Set();
/** 本页关掉的待复核条，按 run。刷新后还会再出现——那是新会话该看见的提醒。 */
const dismissedUnverified = new Set();
/**
 * 「本场改动」卡的已阅集合：runId → (路径 → 已阅时的 lastSeq)。
 * 已阅后重画卡靠的就是它进了 chatItemSig；文件再被改（lastSeq 涨了），旧记自动失效。
 */
const reviewedAtSeq = new Map();

function revealDecisionDock(runId) {
  selectRun(runId);
  const state = runStates.get(runId);
  const child = deriveChildAgents(state ?? {}).find((a) => a.pendingApprovals > 0);
  if (child) {
    selectedAgentByRun.set(runId, child.id);
    if (state) renderDetailWithState(state);
    return;
  }
  const dock = document.getElementById("action-dock");
  if (!dock) return;
  dock.classList.remove("action-dock--flash");
  void dock.offsetWidth;
  dock.classList.add("action-dock--flash");
}

function syncComposer() {
  const info = selectedRunId ? runs.find((r) => r.runId === selectedRunId) ?? null : null;
  if (info?.status === "done" && selectedRunId) stoppingRuns.delete(selectedRunId);
  const welcomeWorkdir = workdirSelect?.value && workdirSelect.value !== WORKDIR_ADD_VALUE
    ? workdirSelect.value
    : null;
  const selectedState = selectedRunId ? runStates.get(selectedRunId) : null;
  composerMode = deriveComposerMode({
    info: info ? { ...info, runId: selectedRunId } : null,
    localStatus: selectedState?.status ?? null,
    submitting,
    stopping: Boolean(selectedRunId && stoppingRuns.has(selectedRunId)),
    // 错误按 run 隔离：否则 run A 的 409 会原样挂在切过去的 run B 头上
    // 刚发生的错误压过 run 上挂着的旧错；两者都按各自的时机清，
    // 所以切到另一个 run 时不会看见上一个 run 的 409
    error: newRunError ?? (selectedRunId ? followUpErrors.get(selectedRunId) ?? null : null),
    workdir: welcomeWorkdir,
    draft: taskInput?.value ?? "",
    designMode: workspaceFace === "work",
    designTitle: designComposerTitle(),
    planMode: planModeToggle?.checked === true,
    delivery: selectedState
      ? deliveryFace(info?.stopReason ?? selectedState.stopReason, deriveArtifacts(selectedState))
      : null,
  });
  /**
   * 收尾后的「下一步」幽灵（三轮走查 A+B）。
   *
   * 用模型的提议换掉 placeholder——输入框空着时它就是那句灰问句，**按 Tab 落成
   * 可编辑的回复**。三个前提：会话**已结束**、输入框空着、不是提交中；任一不满足
   * 就把 `pendingNextSuggestion` 清掉（留着过期的那句比不显示更糟）。
   */
  pendingNextSuggestion = selectedState && selectedState.status !== "running"
      && composerMode.mode !== "submitting" && !(taskInput?.value ?? "").trim()
    ? deriveNextSuggestion(selectedState.completion)
    : null;
  if (pendingNextSuggestion) {
    composerMode.placeholder = pendingNextSuggestion.ask;
    // 幽灵用原生 placeholder（已是 text-3 最暗）；"怎么采纳"走 title，
    // 由 patchComposer 一处合成——发送快捷键不能被覆盖掉
    composerMode.tabHint = `按 Tab 采纳：${pendingNextSuggestion.reply}`;
  }
  // 两脸差异的唯一落点（方案 A · 计划 1）
  // 显式位暂为 null：脸切换控件写的就是 workspaceFace 本身，没有第二份来源，
  // 推断全由它驱动；显式位留给后续（如按会话存脸）接入。
  document.body.dataset.face = deriveFace({ face: null, workspace: workspaceFace });
  patchComposer(composerMode);
  // 能力条跟着 composer 走：换模型/换核查开关都发生在这儿，而输入框是全局的
  // （首页也在）——挂在 renderRunDetail 上会让首页一片空白（三轮走查活页抓到）
  // verify 一律以 composer 的开关为准：首页没有 run、selectedState 是 {}，
  // 真值是 verifyToggle.checked，不是 run 状态里的某个字段。
  patchCapabilityBar({ ...(selectedState ?? {}), verify: verifyToggle?.checked === true }, harnessSnapshot);
  paintPlanModeHint();
  workdirComboboxApi?.paint();
  void workspaceGitChipApi?.refresh();
  paintDesignTemplateChip();
  syncQueueChips();
  syncWelcomeComposerField();
}

// ---- 信息队列（运行中插队 / 排队）----
/**
 * 排队 chips 与事件重放同步。数据唯一来源是 runStates 里的 queuedMessages
 * （由 message_queued / message_queue_updated 长出）——这里不做任何本地增删，
 * 取消成功也以服务端推回的 message_queue_updated 为准，两处事实永不打架。
 */
function syncQueueChips() {
  const state = selectedRunId ? runStates.get(selectedRunId) : null;
  const insertNow = composerMode?.mode === "running" && composerMode.kind === "steer";
  if (queueChipsApi) {
    queueChipsApi.render(state?.queuedMessages ?? [], { insertNow });
    return;
  }
  const html = renderQueueChips(state?.queuedMessages ?? [], { insertNow });
  queueChips.innerHTML = html;
  queueChips.hidden = !html;
}

/**
 * 运行中发消息：插队（下一轮模型调用前注入正史）或排队（本轮结束自动续跑）。
 * 服务端 202 = 已受理；消息何时生效由随后推来的 steering / user_message 事件宣告。
 */
async function postRunningMessage(qMode, textOverride) {
  const runId = composerMode?.runId;
  const text = String(textOverride ?? taskInput.value).trim();
  if (!runId) return false;
  if (!text) {
    announceStatus("先输入指令内容再发送");
    return false;
  }
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, mode: qMode }),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      showSubmitError(humanizeSubmitError(b, res.status));
      return false;
    }
    if (textOverride === undefined) {
      taskInput.value = "";
      clearUploads();
    }
    announceStatus(qMode === "steer" ? "已立即插入，将在下一轮模型调用前生效" : "已排队，本轮结束后自动发送");
    return true;
  } catch (err) {
    showSubmitError(`发送失败：${err.message ?? "网络错误"}`);
    return false;
  }
}

/** 胶囊上方：立即插入当前草稿，或把某条排队消息提升为插队 */
queueChips.addEventListener("click", (e) => {
  const insertNow = /** @type {HTMLElement|null} */ (e.target)?.closest?.("[data-insert-now]");
  if (insertNow) {
    void postRunningMessage("steer");
    return;
  }
  const promote = /** @type {HTMLElement|null} */ (e.target)?.closest?.("[data-steer-index]");
  if (promote && selectedRunId) {
    const state = runStates.get(selectedRunId);
    const queued = Array.isArray(state?.queuedMessages) ? state.queuedMessages : [];
    const text = String(queued[Number(promote.dataset.steerIndex)] ?? "").trim();
    if (text) {
      void postRunningMessage("steer", text).then((ok) => {
        if (ok) void cancelQueuedMessage(selectedRunId, Number(promote.dataset.steerIndex));
      });
    }
    return;
  }
  const btn = /** @type {HTMLElement|null} */ (e.target)?.closest?.(".queue-chip-cancel");
  if (!btn || !selectedRunId) return;
  void cancelQueuedMessage(selectedRunId, Number(btn.dataset.index));
});

async function cancelQueuedMessage(runId, index) {
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/queue`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ index }),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      showSubmitError(humanizeActionFailure("取消", res.status, b.error));
    }
    // 成功路径不本地改 chips：等服务端 message_queue_updated 推回来（唯一事实源）
  } catch (err) {
    showSubmitError(`取消失败：${err.message ?? "网络错误"}`);
  }
}

async function copyChatText(text) {
  const value = String(text ?? "");
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
    else {
      const ta = document.createElement("textarea");
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    announceStatus("已复制");
  } catch {
    announceStatus("复制失败");
  }
}

async function rewindConversation(runId, seq) {
  if (!runId) return;
  const state = runStates.get(runId);
  const preview = deriveRewindFilePreview(state, seq);
  const choice = await askRewindChoice(preview);
  if (!choice) return;
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/rewind`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seq, revertFiles: choice === "files" }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      announceStatus(humanizeActionFailure("回退", res.status, body.error));
      return;
    }
    const payload = await res.json();
    const fork = mergeForkedFollowUp(runs, runId, payload, "");
    if (!fork) {
      announceStatus("回退未产生新对话");
      return;
    }
    runs = fork.runs;
    const merged = fork.summary;
    if (!runStates.has(fork.targetRunId)) {
      runStates.set(fork.targetRunId, createInitialState(fork.targetRunId, merged.task, Boolean(merged.verify), {
        createdAt: merged.createdAt,
      }));
    }
    activeTabs.set(fork.targetRunId, "loop");
    refreshRunListView();
    selectRun(fork.targetRunId);
    ensureSubscription(fork.targetRunId);
    announceStatus(choice === "files" ? "已回退对话和改动" : "已回退对话");
  } catch (err) {
    announceStatus(`回退失败：${err.message ?? "网络错误"}`);
  }
}

async function forkConversation(runId) {
  if (!runId) return;
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/fork`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      announceStatus(humanizeActionFailure("分叉", res.status, body.error));
      return;
    }
    const payload = await res.json();
    const fork = mergeForkedFollowUp(runs, runId, payload, "");
    if (!fork) {
      announceStatus("分叉未产生新对话");
      return;
    }
    runs = fork.runs;
    const merged = fork.summary;
    if (!runStates.has(fork.targetRunId)) {
      runStates.set(fork.targetRunId, createInitialState(fork.targetRunId, merged.task, Boolean(merged.verify), {
        createdAt: merged.createdAt,
      }));
    }
    activeTabs.set(fork.targetRunId, "loop");
    refreshRunListView();
    selectRun(fork.targetRunId);
    ensureSubscription(fork.targetRunId);
    announceStatus("已分出新对话");
  } catch (err) {
    announceStatus(`分叉失败：${err.message ?? "网络错误"}`);
  }
}

async function postFollowUp(runId, text, verify) {
  followUpErrors.delete(runId);
  try {
    const res = await fetch(`/api/runs/${runId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // verify 是本轮的核查开关（会话中心化：核查逐轮可选，缺省沿用上一轮）
      body: JSON.stringify(buildFollowUpRequest({
        text,
        verify,
        autoApprove: autoApproveToggle?.checked === true,
        // 追问续的是对话。计划/并行旋钮只约束「新开一轮」；完成态 plan
        // 再带 planMode 会另起 planner，其 run_end 会拆掉还在跑的执行者。
        effort: effortSelect?.value,
        pack: packSelect?.value ?? "",
        autoPack: autoPackToggle?.checked === true,
        permissionMode: permissionModeSelect?.value || undefined,
        rubric: rubricInput?.value,
        projectId: selectedComposerProject()?.id,
        citedRunIds: selectedCiteIds,
      })),
    });
    if (!res.ok) {
      let body = null;
      try {
        body = await res.json();
      } catch { /* 非 JSON 响应体 */ }
      followUpErrors.set(runId, humanizeSubmitError(body, res.status));
      const st = runStates.get(runId);
      if (st) renderDetailWithState(st);
      return false;
    }
    const payload = await res.json().catch(() => ({ runId }));
    const nextRunId = typeof payload.runId === "string" ? payload.runId : runId;

    // 归档续跑返回的是派生子 run。父档案必须继续保持 done/只读，不能沿用
    // live 续跑那条“把原 run 改回 running”的本地乐观更新。
    const fork = mergeForkedFollowUp(runs, runId, payload, text);
    if (fork) {
      runs = fork.runs;
      const merged = fork.summary;

      if (!runStates.has(fork.targetRunId)) {
        runStates.set(fork.targetRunId, createInitialState(fork.targetRunId, merged.task, Boolean(merged.verify), {
          createdAt: merged.createdAt,
        }));
      }
      activeTabs.set(fork.targetRunId, "loop");
      refreshRunListView();
      selectRun(fork.targetRunId);
      ensureSubscription(fork.targetRunId);
      announceStatus("对话已接续");
      return true;
    }

    // run 从终态回到运行中：本地先置位再重订阅。事件流里的 user_message 会
    // 把状态坐实，reduceEvents 的 seq 闸门保证重放不产生重复条目
    const st = runStates.get(runId);
    if (st) runStates.set(runId, { ...st, status: "running", runEnd: null });
    const info = runs.find((r) => r.runId === runId);
    if (info) Object.assign(info, payload.run ?? {}, { status: "running" });
    transcripts.delete(runId);
    refreshRunListView();
    ensureSubscription(runId);
    syncAutoApprove(runId);
    const cur = runStates.get(runId);
    if (cur) renderDetailWithState(cur);
    return true;
  } catch (err) {
    followUpErrors.set(runId, `追加失败：${err.message ?? "网络错误"}`);
    const st = runStates.get(runId);
    if (st) renderDetailWithState(st);
    return false;
  }
}

async function sendChatFeedback(runId, rating, excerpt) {
  const text = buildChatFeedbackMessage(rating, excerpt);
  if (!text || !runId) return;
  const info = runs.find((r) => r.runId === runId);
  const ok = info?.status === "running"
    ? await postRunningMessage("steer", text)
    : await postFollowUp(runId, text, runStates.get(runId)?.verify);
  if (ok) {
    announceStatus(rating === "up" ? "已告诉模型继续保持" : "已告诉模型重新调整");
  }
}

/**
 * 在系统文件管理器里选中一件产物。
 *
 * 路径原样交给宿主——圈禁在服务端做（同一套 resolveInWorkdir，与写类工具
 * 共用判据）。前端不做校验不是偷懒：前端的校验对攻击者不存在，
 * 判据放在唯一说了算的地方。
 */
async function revealArtifact(runId, path) {
  if (!path) return;
  try {
    const res = await fetch(`/api/runs/${runId}/reveal`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      showSubmitError(humanizeActionFailure("打开", res.status, b.error));
    }
  } catch (err) {
    showSubmitError(`打开失败：${err.message ?? "网络错误"}`);
  }
}

/**
 * 只读确认模型正文里的路径候选。不存在/越界时宿主回 exists=false，前端不报错、
 * 不造链接；这不是一次用户操作，只是把“看起来像路径”变成“确实存在”的链接。
 *
 * 缓存（走查 UX-D1）：每次重渲染两处 hydration 都会为新节点探测一次，流式下
 * 每批事件 3 条 POST。同一 (runId, path) 在 TTL 内复用结果；TTL 过了重探。
 */
const pathInspectCache = createPathInspectCache();
async function inspectRunPaths(runId, paths) {
  const candidates = [...new Set((paths ?? []).map((p) => String(p ?? "").trim()).filter(Boolean))]
    .slice(0, 64);
  if (candidates.length === 0) return [];
  const resolved = new Map();
  const missing = [];
  for (const p of candidates) {
    const hit = pathInspectCache.get(runId, p);
    if (hit) resolved.set(p, hit);
    else missing.push(p);
  }
  if (missing.length > 0) {
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/paths/inspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: missing }),
      });
      if (res.ok) {
        const body = await res.json();
        for (const item of Array.isArray(body.paths) ? body.paths : []) {
          const input = String(item?.input ?? "");
          if (!input) continue;
          pathInspectCache.set(runId, input, item);
          resolved.set(input, item);
        }
      }
    } catch {
      /* 路径链接是渐进增强：宿主不可达时正文仍完整可读 */
    }
  }
  return candidates.map((p) => resolved.get(p)).filter(Boolean);
}

// ---- 宿主真相快照（Tools/Context/Loop 面的数据源）----
// 拉一次即可：它描述的是本次进程的装配，run 与 run 之间不变
let harnessSnapshot = null;
/** /api/harness 是否已经落定（成功、非 2xx、抛错都算落定）。
    未落定时树说「正在确认目录…」——不能把「还没问过」说成「确实没有」。 */
let harnessSettled = false;
/** GET /api/im 公开快照。只认 feishuInbound，不含密钥。 */
let imSnapshot = /** @type {{feishuInbound?: boolean}|null} */ (null);
/** GET /api/workspace/git/pr 的 ready。没令牌 / 不可开 → 不画「开成 PR」。 */
let githubPrReady = /** @type {{ready?: boolean}|null} */ (null);
/** @type {{models: any[], roles: any, context?: any}|null} */
let modelsSnapshot = null;
let executorModelSwitchBusy = false;
/** @type {ReturnType<typeof initExecutorModelPicker>|null} */
let executorModelPickerApi = null;

async function switchExecutorModel(nextId) {
  if (!nextId || executorModelSwitchBusy) return;
  if (modelsSnapshot?.roles?.executor === nextId) return;
  const prevId = modelsSnapshot?.roles?.executor ?? "";
  const select = document.getElementById("executor-model-select");
  executorModelSwitchBusy = true;
  executorModelPickerApi?.setDisabled(true);
  try {
    const res = await fetch("/api/models/roles", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ executor: nextId }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      if (select) select.value = prevId;
      executorModelPickerApi?.setPayload(modelsSnapshot);
      showSubmitError(humanizeActionFailure("切换模型", res.status, data?.error));
      return;
    }
    modelsSnapshot = data;
    executorModelPickerApi?.setPayload(data);
    await loadHarness();
    const win = data?.context;
    if (win?.window != null) {
      const k = win.window >= 1000 ? `${Math.floor(win.window / 1000)}k` : String(win.window);
      announceStatus(`已切换执行模型；窗口 ${k}（${win.windowSource ?? "unknown"}）`);
    } else {
      announceStatus("已切换执行模型；窗口未知——水位回落默认，撞 400 后会学到");
    }
  } catch {
    if (select) select.value = prevId;
    executorModelPickerApi?.setPayload(modelsSnapshot);
    showSubmitError("切换模型请求未能发出");
  } finally {
    executorModelSwitchBusy = false;
    syncComposer();
  }
}

async function loadModelsForComposer() {
  try {
    const res = await fetch("/api/models");
    if (!res.ok) return;
    modelsSnapshot = await res.json();
    executorModelPickerApi?.setPayload(modelsSnapshot);
  } catch {
    /* 模型库读不到时保留旧选项 */
  }
}

async function refreshImSnapshot() {
  try {
    const res = await fetch("/api/im");
    if (!res.ok) {
      imSnapshot = { feishuInbound: false };
      return imSnapshot;
    }
    const body = await res.json().catch(() => null);
    imSnapshot = body && typeof body === "object"
      ? { feishuInbound: body.feishuInbound === true }
      : { feishuInbound: false };
  } catch {
    imSnapshot = { feishuInbound: false };
  }
  return imSnapshot;
}

async function refreshGithubPrReady() {
  if (!workspaceGitChipApi?.refreshPrReady) {
    githubPrReady = null;
    return null;
  }
  try {
    githubPrReady = await workspaceGitChipApi.refreshPrReady();
  } catch {
    githubPrReady = null;
  }
  return githubPrReady;
}

async function loadHarness() {
  try {
    const res = await fetch("/api/harness");
    if (!res.ok) return;
    harnessSnapshot = await res.json();
    if (harnessSnapshot?.designMode) {
      designCatalog = Array.isArray(harnessSnapshot.designMode.catalog)
        ? harnessSnapshot.designMode.catalog
        : [];
      designFilePacks = Array.isArray(harnessSnapshot.designMode.installedFilePacks)
        ? harnessSnapshot.designMode.installedFilePacks
        : [];
    }
    populateKnobs(harnessSnapshot);
    maybeRepaintWorkdirsForFace();
    await refreshImSnapshot();
    await refreshGithubPrReady();
    if (mainPanel.classList.contains("is-welcome")) paintEmptyState();
    // 快照到达前渲染过的详情要补一次——四决定因素的护栏/工具面全靠它
    if (selectedRunId) {
      const state = runStates.get(selectedRunId);
      if (state) renderDetailWithState(state);
    }
    await loadModelsForComposer();
    void refreshGateChip();
    void refreshCiteCandidates();
  } catch {
    // 拿不到就照实降级：Tools 面会显示"未获取到工具清单"
  } finally {
    // 无论成功失败都算落定；落定后才允许树说「先选一个工作目录。」
    harnessSettled = true;
    refreshWorkdirDependents();
  }
}

// ---- SSE 订阅 ----
/**
 * 建立事件订阅。只在"尚无订阅 且 run 未终态"时建立——旧实现把这个判断和
 * "是否已有 state"混在 selectRun 里，导致重新打开一个断过线的 run 不会重订阅。
 */
// ---- 事件批处理（V-10）----
// 调度细节见 core/batch.js（含"隐藏标签页 rAF 不触发"那个坑的处理）
/**
 * 文本流式的接收端（backlog §4）。
 *
 * 服务端 R2 起就在推 `event: delta` 命名通道，前端一直丢弃——直播条显示的是
 * 上一条【完整】assistant_text，不是逐字。（AC2-06 那次真机跑，一次约 90 秒的
 * 运行流了 1133 条 delta，全被扔掉。）
 *
 * 它**不进 RunState**：delta 不占 seq、不进服务端事件缓冲（V-15 的设计），
 * 重连重放时根本不存在。放进 state 会打破 reducer 的重放幂等性。所以按
 * connectionStates 的同款办法，由控制器单独持有、渲染时作为参数传入。
 *
 * @type {Map<string, string>}
 */
const liveTexts = new Map();
/** 思考增量缓冲。与 liveTexts 同族（不进 RunState），但分开存——正文一来就清掉它 */
const liveThinking = new Map();
function currentLiveBuffers(runId) {
  return {
    text: revealedSlice(runId, liveTexts.get(runId) ?? "", false),
    thinking: revealedSlice(runId, liveThinking.get(runId) ?? "", true),
  };
}
/**
 * 正文缓冲**不再截尾**（2026-09-04 委托方：超过约 2000 字就丢前面、只剩尾巴）。
 * 当年 LIVE_TEXT_CAP=2000 是为防长生成占内存；配合 revealedWindow 虽不冻屏，
 * 但可见内容仍是滑动窗口——正文被活生生砍头。正文全文进缓冲，内存远小于
 * 一次 run 的事件流；节拍器仍按 liveTotals 匀速放行。
 *
 * 思考缓冲同样**不截尾**（2026-09-07 委托方：点开思考后开头被删掉、只剩新文字）。
 * 「思考是瞬态所以可以砍头」的判断是错的——直播期间人正在读它。思考与正文
 * 两个缓冲都全文累加；截尾常量机制（LIVE_TEXT_CAP / LIVE_THINKING_CAP）整体退役。
 *（注意与 test/budget-extend.test.ts 的约定：正文截尾常量 LIVE_TEXT_CAP 已退役。）
 */
/** @type {Map<string, {think:number, text:number}>} */
const liveTotals = new Map();
const totalsOf = (runId) => liveTotals.get(runId) ?? { think: 0, text: 0 };

/**
 * delta 自己一个 batcher：它走的不是 reduce 那条路，但节流与"隐藏标签页
 * rAF 不触发"那个坑同样适用，所以复用同一个调度器实现而不是自己写节流。
 */
const deltaBatcher = createBatcher((batches) => {
  for (const [runId, chunks] of batches) {
    // 逐条按到达顺序折叠（reset 语义在 foldLiveDelta 里，判据只有一份）：
    // 同一批里 "半截增量 → reset → 重流增量" 也必须折出正确结果，不能按 kind 分组。
    let acc = {
      text: liveTexts.get(runId) ?? "",
      thinking: liveThinking.get(runId) ?? "",
      thinkTotal: totalsOf(runId).think,
      textTotal: totalsOf(runId).text,
    };
    let resetSeen = false;
    for (const chunk of chunks) {
      const next = foldLiveDelta(acc, chunk);
      resetSeen = resetSeen || next.reset;
      acc = { text: next.text, thinking: next.thinking, thinkTotal: next.thinkTotal, textTotal: next.textTotal };
    }
    if (acc.text) liveTexts.set(runId, acc.text); else liveTexts.delete(runId);
    if (acc.thinking) liveThinking.set(runId, acc.thinking); else liveThinking.delete(runId);
    liveTotals.set(runId, { think: acc.thinkTotal, text: acc.textTotal });
    if (resetSeen) {
      // 重流从第一个字重新开始：放行计数器跟着归零，并立刻重渲染一次——
      // 失败那次尝试的半截文字不能挂到下一帧（下一条 delta 要等一个重试退避）。
      revealed.delete(runId);
      const state = runStates.get(runId);
      if (state && selectedRunId === runId) renderDetailWithState(state);
    }
    if (selectedRunId !== runId) continue;
    startRevealTicker(runId);
  }
});

/**
 * 匀速放行的节拍器。
 *
 * 上游是一阵一阵来的（实测相邻两批最长静默 943ms），直接照搬到屏幕上就是
 * "卡一下、蹦一长串"。这里按帧把已到达的文本匀速放出去，判据在 app.js 的
 * `paceReveal`（纯函数，可测）。
 *
 * 追平之后**自动停表**——没有内容要放时还空转 rAF 是白烧电。
 */
const revealed = new Map();
/**
 * 节拍器**逐 run 一个**（原来是一个全局的）。
 *
 * 原实现 `if (revealTicker !== null) return` 加上闭包里捕获的 runId，会造成：
 * A 在流时选到 B，B 的节拍器起不来（被全局锁挡住），而 A 的那个还在按 A 跑——
 * 于是 B 的直播条一个字都不动。同一次排查里顺手修掉，因为它与 2000 字冻住
 * 是同一个函数的两处缺陷，分开修等于要再读一遍同一段代码。
 * @type {Map<string, number>}
 */
const revealTickers = new Map();

function startRevealTicker(runId) {
  if (revealTickers.has(runId)) return;
  let last = performance.now();
  const tick = (now) => {
    const dtMs = now - last;
    last = now;
    // 对**累计**计数而不是缓冲长度——缓冲会被上限钉死，累计不会
    const totals = totalsOf(runId);
    const arrived = totals.think + totals.text;
    const state = runStates.get(runId);
    const done = !state || state.status !== "running";
    const next = paceReveal({ arrived, revealed: revealed.get(runId) ?? 0, dtMs, done });
    const changed = next !== (revealed.get(runId) ?? 0);
    revealed.set(runId, next);
    if (changed && state && selectedRunId === runId) renderDetailWithState(state);
    // 追平且没在跑了就停表
    if (next >= arrived && done) {
      revealTickers.delete(runId);
      return;
    }
    revealTickers.set(runId, requestAnimationFrame(tick));
  };
  revealTickers.set(runId, requestAnimationFrame(tick));
}

/** 取"该显示到第几个字"的那一截。窗口换算是 app.js 的纯函数，这里只做接线 */
function revealedSlice(runId, full, isThinking) {
  const n = revealed.get(runId);
  if (n === undefined) return full;
  const totals = totalsOf(runId);
  return full.slice(
    0,
    revealedWindow({
      revealed: n,
      // 思考在前、正文在后：正文的额度要扣掉思考已经占掉的
      precedingTotal: isThinking ? 0 : totals.think,
      total: isThinking ? totals.think : totals.text,
      bufferLength: full.length,
    }),
  );
}

const approvalSettle = createApprovalSettleGate();
/** @type {Map<string, ReturnType<typeof setTimeout>>} */
const approvalSettleTimers = new Map();

function scheduleApprovalSettle(runId, ms) {
  if (approvalSettleTimers.has(runId)) return;
  approvalSettleTimers.set(runId, setTimeout(() => {
    approvalSettleTimers.delete(runId);
    const late = approvalSettle.ingest(runId, [], { force: true });
    if (late.ready.length) applySseBatch(runId, late.ready);
  }, ms));
}

function applySseBatch(runId, queue) {
    const state = runStates.get(runId);
    if (!state) return;
    const annotated = annotateResolvedApprovals(queue);

    // 通知中心（T4）：与 reducer 消费同一份信封，逐条喂给通知归约。
    // 模块未加载完成时静默跳过——它是增强项，不挡主流程。
    if (notificationsApi) {
      for (const item of annotated) notificationsApi.ingest(runId, item);
    }
    // 指挥中心（T11）：同一节拍末尾刷新——它读的是通知 store 与 run 列表，
    // 必须在 notifications.ingest 之后调，待决栏才不吃上一节的旧账。
    boardApi?.refresh();
    attentionBarApi?.refresh(); // T20：同理，必须排在 ingest 之后

    // 文本阶段的边界：新一轮开始、模型转去调工具、或整段结束——
    // 三者都意味着"正在流入的那段文本"已经不是此刻在发生的事了，让位给
    // 工具标签/最终文本。不在 assistant_text 处清：那条只是把同一段文本
    // 完整地又给了一遍，清了会让直播条闪一下。
    //
    // api_retry / model_fallback 也在此清一次：reset 帧（delta 通道）是瞬态的，
    // 断线重连补缺口时它已经丢了，但这两条 durable 事件会随重放到达——
    // 不断线期残留在缓冲里的半截文字，全靠这一次清掉才不会和重流拼接。
    for (const item of queue) {
      const t = item?.event?.type;
      if (t === "turn_start" || t === "tool_call" || t === "done" || t === "api_retry" || t === "model_fallback") {
        liveTexts.delete(runId);
        liveThinking.delete(runId);
        liveTotals.delete(runId);
        revealed.delete(runId); // 换轮了，放行位置跟着归零
        break;
      }
    }

    const next = reduceEvents(state, annotated);
    runStates.set(runId, next);

    // 产物画布：写完若坞关着就打开（#17）；已开则防抖重拉当前预览。
    if (selectedRunId === runId) {
      const written = deriveWrittenPaths(state, queue);
      if (written.length > 0) {
        // P3：播的是**事实**——写盘成功。以前那半句是「产物画布已打开」，
        // 那是"你换了个视图"，而且曾在未写盘时先响。
        const line = writeAnnouncement(written, artifactBasename);
        if (line) announceStatus(line);
        if (artifactCanvasApi?.isOpen()) artifactCanvasApi.noteWrites(written);
        else openArtifactByPath(runId, written.find((p) => /\.html?$/i.test(p)) ?? written[written.length - 1]);
      }
    }

    if (selectedRunId === runId) renderDetailWithState(next);
    else if (selectedRunId && ancestorRunIds(runs, selectedRunId).includes(runId)) {
      const tip = runStates.get(selectedRunId);
      if (tip) renderDetailWithState(tip);
    }

    // run_end 才是可以收工并主动 close 的信号（段级 done 的单段快路径也会把
    // status 写成 done——那时若立刻关流，会吃不到 run_end，更吃不到 finalize 之后
    // 排队消息自动续跑推来的 user_message）。服务端在 run_end 后也会 end 掉 SSE；
    // 自动续跑会把 run 再拉回 running，靠生命周期流重订（见 subscribeLifecycle）。
    const sawRunEnd = queue.some((item) => item?.event?.type === "run_end");
    if (next.status === "done") {
      stoppingRuns.delete(runId);
      liveTexts.delete(runId); // 运行结束，直播条隐藏，缓冲没有留存意义
      liveThinking.delete(runId);
      liveTotals.delete(runId);
      if (sawRunEnd || next.runEnd) {
        const es = eventSources.get(runId);
        if (es) {
          es.close();
          eventSources.delete(runId);
          // 收尾前多半已经吃过一次 error（服务端 res.end 先到、run_end 后 flush），
          // 横幅正挂着。close 不触发任何事件，不在这儿落它就会一直挂到下次切换。
          setConnectionState(runId, "live");
          announceStatus(runEndAnnouncement(next));
          if (selectedRunId === runId) {
            const arts = deriveArtifacts(next);
            const face = deliveryFace(next.stopReason, arts);
            if (face.kind === "unsigned" && !artifactCanvasApi?.isOpen()) {
              const htmls = arts.filter((a) => /\.html?$/i.test(String(a.path ?? "")));
              if (htmls.length > 0) {
                openArtifactByPath(runId, htmls[htmls.length - 1].path);
              }
            }
          }
          refreshTranscriptIfWatching(runId);
          // 不在看的那条跑完了 → 记一颗未读星（在看的那条不必提醒，你就在看）
          if (selectedRunId !== runId) unreadRuns.add(runId);
          // canContinue 由服务端算，run 收尾后要拉一次列表才知道能不能追加
          void loadRuns();
          void refreshGateChip();
        }
      }
    }
}

const batcher = createBatcher((batches) => {
  for (const [runId, queue] of batches) {
    const { ready, settleInMs } = approvalSettle.ingest(runId, queue);
    if (ready.length) applySseBatch(runId, ready);
    if (settleInMs != null) scheduleApprovalSettle(runId, settleInMs);
  }
});

const enqueueEvent = (runId, sseEvent) => batcher.push(runId, sseEvent);

// 切回前台时立刻补齐一次，不必等下一个节拍
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    batcher.flushNow();
    deltaBatcher.flushNow();
  }
});

function ensureSubscription(runId) {
  if (eventSources.has(runId)) return;
  const state = runStates.get(runId);
  const info = runs.find((r) => r.runId === runId);
  // 列表说还在跑：即使本地还停在上一轮 done（排队自动续跑 / 同 run 再开），
  // 也必须重订——服务端 finalize 后已经掐过旧 SSE。
  if (info?.status === "running") {
    // fall through
  } else if (state && state.status === "done" && (state.timeline?.length ?? 0) > 0) {
    // 空时间线的已完成父 run 仍要拉一次快照，否则谱系对话拼不出历史轮。
    return;
  }

  const es = new EventSource(`/api/runs/${runId}/events`);
  eventSources.set(runId, es);

  // 第一次订这条流：先攒历史重放，等 replay_done 再进 batcher。
  // 已经 hydrate 过的重连走 Last-Event-ID，只补缺口，不必再闸。
  const gate = (runStates.get(runId)?.lastSeq ?? 0) > 0 ? null : createReplayGate();
  const deliver = (item) => {
    if (!gate) {
      enqueueEvent(runId, item);
      return;
    }
    const live = gate.hold(item);
    if (live) {
      for (const ev of live) enqueueEvent(runId, ev);
    }
  };
  const flushReplay = (force = false) => {
    if (!gate || gate.released) return;
    // 500ms 兜底若仍夹着未配对的审批，再等 replay_done，避免先画出幽灵卡。
    if (!force && gate.hasUnpairedApprovalRequest()) return;
    for (const ev of gate.release()) enqueueEvent(runId, ev);
  };

  es.addEventListener("message", (msg) => {
    try {
      deliver(JSON.parse(msg.data));
    } catch {
      // 解析失败静默
    }
  });
  es.addEventListener("replay_done", () => flushReplay(true));
  if (gate) {
    setTimeout(() => flushReplay(false), 500);
    setTimeout(() => flushReplay(true), 2500);
  }

  // 文本流式：命名通道，不占 seq、不进事件缓冲（V-15）。
  // 执行者才进直播条：main / s1/main / spawn/…；规划者、核查者不抢。
  es.addEventListener("delta", (msg) => {
    try {
      const { source, kind, text } = JSON.parse(msg.data);
      if (!isLiveDeltaSource(source)) return;
      // reset：同轮重流（断流重试 / 换端点）前服务端宣告"清缓冲"——
      // 失败那次尝试流出的半截文字作废，否则重流全文会接在它后面反复生成
      if (kind === "reset") {
        deltaBatcher.push(runId, { kind: "reset", text: "" });
        return;
      }
      if (typeof text !== "string" || text === "") return;
      // 思考与正文分两路：混进一条直播条会前言不搭后语
      deltaBatcher.push(runId, { kind: kind === "thinking" ? "thinking" : "text", text });
    } catch {
      // 解析失败静默：直播条是锦上添花，不能因为一条坏帧影响主流程
    }
  });

  es.addEventListener("error", () => {
    // 关键：既不 close 也不把挂起审批标成过期。
    //   · close() 会掐死浏览器原生的自动重连（带 Last-Event-ID 续传）；
    //   · 把 pending 标 expired 更糟——一次网络抖动就让活着的审批卡消失，
    //     运行随即无人可应答而永久挂起。审批过期只由服务端 approval_expired 宣告。
    // 这里只反映"传输层断了"，不改 harness 事实。
    //
    // 但"断了"和"服务端正常收流了"在这一层长得一模一样（见 shouldShowReconnecting）——
    // 委托方截图里一个**已完成**的运行顶上就挂着这条横幅。所以先用 harness
    // 事实分辨一次，别把正常收尾报成故障。
    if (!shouldShowReconnecting({
      info: runs.find((r) => r.runId === runId) ?? null,
      localStatus: runStates.get(runId)?.status ?? null,
    })) {
      setConnectionState(runId, "live");
      return;
    }
    setConnectionState(runId, "reconnecting");
    loadRuns();
  });

  es.addEventListener("open", () => {
    setConnectionState(runId, "live");
  });
}

// ---- 连接态（控制器状态，不进 RunState：它是传输层的事，不是 harness 事实） ----
/** @type {Map<string, "live"|"reconnecting">} */
const connectionStates = new Map();

function setConnectionState(runId, next) {
  const prev = connectionStates.get(runId);
  if (prev === next) return;
  connectionStates.set(runId, next);
  if (selectedRunId !== runId) return;
  syncConnectionBanner();
  if (next === "reconnecting") announceStatus("连接中断，正在重连…");
}

/**
 * 横幅只反映**当前选中**那个运行的连接态。
 *
 * 必须能单独调：setConnectionState 在 `selectedRunId !== runId` 时只写 Map
 * 不动 DOM，所以切换运行时，上一个运行的横幅会原样挂在新运行头上。
 */
function syncConnectionBanner() {
  const banner = document.getElementById("reconnect-banner");
  if (!banner) return;
  banner.hidden = !(selectedRunId && connectionStates.get(selectedRunId) === "reconnecting");
}

// ---- 审批回调 ----
/**
 * @param {string} approvalId 形如 `toolUseId#requestSeq`——返工轮复用同一
 *   toolUseId，只有带请求序号才能指明是哪一轮的那张卡（V-03）。
 *   `#` 是 URL 片段分隔符，必须编码后再拼路径。
 */
/**
 * 计划确认门应答（§5.1）。与工具审批同款口径：409 静默（幂等），不做乐观更新
 * ——服务端随后推 `plan_approval_resolved`，那条才是权威审计记录。
 */
async function postHandoffDecision(runId, decision) {
  try {
    const res = await fetch(`/api/runs/${runId}/handoff`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (res.status === 409) {
      const body = await res.json().catch(() => ({}));
      if (body && body.error) showSubmitError(String(body.error));
      return;
    }
    if (!res.ok) {
      showSubmitError(await failedActionMessage("下一步", res));
      return;
    }
    const payload = await res.json().catch(() => ({}));
    if (decision === "accept" && payload && payload.runId) {
      selectRun(payload.runId);
    }
  } catch (err) {
    showSubmitError(`下一步应答失败：${err && err.message ? err.message : err}`);
  }
}

async function postPlanDecision(runId, decision, extra) {
  try {
    const edits = extra?.edits;
    const res = await fetch(`/api/runs/${runId}/plan-approval`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision,
        ...(decision === "approve" && Array.isArray(edits) && edits.length ? { edits } : {}),
      }),
    });
    if (res.status === 409) return; // 已决或已收尾——重复点击不该报错
    if (!res.ok) {
      showSubmitError(await failedActionMessage("计划门应答", res));
    }
  } catch (err) {
    showSubmitError(`计划门应答失败：${err && err.message ? err.message : err}`);
  }
}

/**
 * §5.2 澄清答复。`answers === null` = 委托方明确表示"都让它自己定"——
 * 与超时同归未应答，但**来源不同**，服务端照实记（V-04：不把主动跳过写成没人答）。
 * 非 null 时逐题对齐（未答那题为 null），长度必须等于问题数。
 */
async function postAnswer(runId, answers) {
  try {
    const res = await fetch(`/api/runs/${runId}/answer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(answers === null ? { skip: true } : { answers }),
    });
    if (res.status === 409) return; // 已答或已收尾——重复点击不该报错
    if (!res.ok) {
      showSubmitError(await failedActionMessage("澄清答复", res));
    }
  } catch (err) {
    showSubmitError(`澄清答复失败：${err && err.message ? err.message : err}`);
  }
}

async function postApproval(runId, approvalId, decision, reason, scope) {
  try {
    const res = await fetch(
      `/api/runs/${runId}/approvals/${encodeURIComponent(approvalId)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // API 字段向后兼容；服务端实际只复用同一工具 + 规范化后完全相同参数
        body: JSON.stringify({ decision, reason, ...(scope ? { scope } : {}) }),
      },
    );
    if (res.status === 409 || res.status === 404) {
      // 409：服务端已决。404：自动放行从不进挂起表，卡却还在——同一张过期卡。
      // 两种都不该弹「审批失败」，按这次点击收口即可。
    } else if (!res.ok) {
      showSubmitError(await failedActionMessage("审批", res));
      return;
    }
    // 乐观更新，让点击立刻有反馈；服务端随后会推 approval_resolved，
    // 那条才是权威记录（刷新/换标签页后靠它复原，见 V-02）
    const state = runStates.get(runId);
    if (state) {
      const next = markApprovalResolved(
        state,
        approvalId,
        decision === "allow" ? "allowed" : "denied",
        reason,
      );
      runStates.set(runId, next);
      if (selectedRunId === runId) {
        renderDetailWithState(next);
      }
    }
  } catch (err) {
    showSubmitError(`审批失败：${err && err.message ? err.message : err}`);
  }
}

async function postAutoApprove(runId, enabled) {
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/auto-approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: Boolean(enabled) }),
    });
    if (res.ok) {
      const info = runs.find((r) => r.runId === runId);
      if (info) info.autoApprove = Boolean(enabled);
      return;
    }
    if (res.status !== 409) {
      const body = await res.json().catch(() => ({}));
      showSubmitError(humanizeActionFailure("自动放行设置", res.status, body.error));
    }
  } catch (err) {
    showSubmitError(`自动放行设置失败：${err && err.message ? err.message : err}`);
  }
}

/**
 * 勾选是偏好，不是 run 上的事实。归档续跑 / 已勾着从不触发 change 时，
 * 界面开着、服务端关着——必须在选中运行中对话时把两边对齐。
 */
function syncAutoApprove(runId) {
  const info = runs.find((r) => r.runId === runId);
  if (!info || info.status !== "running") return;
  const want = autoApproveToggle?.checked === true;
  if (Boolean(info.autoApprove) === want) return;
  void postAutoApprove(runId, want);
}

/**
 * 自动放行默认值与设置中心同源（T7）：agent-ui-settings 为准，旧键
 * agent-ui-auto-approve 已在启动时由 migrateLegacyPrefs 一次性迁入。
 * 这里（composer 当次改动）与设置页两边都同时写两个键，任一顺序读都一致。
 */
const AUTO_APPROVE_PREF = "agent-ui-auto-approve";
if (autoApproveToggle) {
  autoApproveToggle.checked = composerDefaults(uiSettings).autoApprove;
  autoApproveToggle.addEventListener("change", () => {
    uiSettings = updateSettings(uiSettings, { defaults: { autoApprove: autoApproveToggle.checked } });
    try {
      localStorage.setItem(AUTO_APPROVE_PREF, autoApproveToggle.checked ? "1" : "0");
      saveSettings(localStorage, uiSettings);
    } catch { /* ignore */ }
    syncPermissionModeSelectFromKnobs();
    const run = runs.find((r) => r.runId === selectedRunId);
    if (run && run.status === "running") {
      void postAutoApprove(selectedRunId, autoApproveToggle.checked);
    }
  });
}

/**
 * D3：选档 → 展开到既有旋钮；改旋钮 → 能对上预设才回写档名。
 */
function applyPermissionModeToKnobs(mode) {
  const switches = permissionModeSwitches(mode);
  if (planModeToggle) planModeToggle.checked = switches.planMode;
  // plan 档与自动放行正交：选计划编排不得顺手关掉「自动放行」。
  if (autoApproveToggle && mode !== "plan") {
    autoApproveToggle.checked = switches.autoYes || switches.approvalDefault === "auto";
  }
}

function syncPermissionModeSelectFromKnobs() {
  if (!permissionModeSelect) return;
  const switches = {
    approvalDefault: autoApproveToggle?.checked ? "auto" : "ask",
    planMode: planModeToggle?.checked === true,
    planGate: planModeToggle?.checked === true,
    autoYes: autoApproveToggle?.checked === true,
  };
  const matched = matchPermissionMode(switches);
  permissionModeSelect.value = matched ?? "";
  const stance = document.getElementById("permission-stance");
  if (stance) stance.textContent = describePermissionStance(matched, switches);
}

if (permissionModeSelect) {
  permissionModeSelect.addEventListener("change", () => {
    if (!permissionModeSelect.value) return;
    applyPermissionModeToKnobs(permissionModeSelect.value);
  });
  syncPermissionModeSelectFromKnobs();
}
if (planModeToggle) {
  planModeToggle.addEventListener("change", () => syncPermissionModeSelectFromKnobs());
}
// 独立核查默认值同样来自设置中心（此前无持久化，设置页是它的唯一出处）
if (verifyToggle) {
  verifyToggle.checked = composerDefaults(uiSettings).verify;
  // 能力条的「核查关」格挂在这个开关上（syncComposer 只在消息/切 run/开闭设置
  // 时重画）：勾上「独立核查」后芯片必须当场消失，不等下一次 syncComposer。
  // 设置页 applyComposerDefaults 走的是 .checked 赋值，不触发 change——
  // 那半边照旧走它自己的重画时机，这里只管用户亲手勾的那一下。
  verifyToggle.addEventListener("change", () => {
    const selectedState = selectedRunId ? runStates.get(selectedRunId) : null;
    patchCapabilityBar(
      { ...(selectedState ?? {}), verify: verifyToggle.checked === true },
      harnessSnapshot,
    );
  });
}

// ---- 提交：一个框，两种去向 ----
/**
 * 提交入口。去哪儿由 `composerSubmitPlan` 说了算——它是纯函数，
 * 所以"这一下会新建还是会追加"这件事可以在测试里锁死，而不是靠人点。
 */
document.getElementById("design-template-chip")?.addEventListener("click", () => {
  applyDesignTemplate(null);
  announceStatus("已取消模板");
});

submitForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const plan = composerSubmitPlan(composerMode, taskInput.value);
  if (!plan) {
    // 不能提交时**不能静默**：运行中那个模式恰恰是主动邀请用户打字的
    // （placeholder 写着"可以先把下一条指令打好"），按了却零反馈最伤人
    if (composerMode && !composerMode.canSubmit && taskInput.value.trim()) {
      announceStatus(composerMode.note || "现在不能提交");
    }
    return;
  }
  if (plan.kind === "stop") void stopRun(plan.runId);
  else if (plan.kind === "steer") void postRunningMessage("steer");
  else if (plan.kind === "append") void submitAppend(plan);
  else void submitNewRun(plan);
});

/**
 * 停止走按钮 click，不指望 form submit。
 * 嵌入预览 / 某些环境下 submit 会被吞，点了像没点；click 是人按下去的那一下。
 */
submitBtn.addEventListener("click", (e) => {
  if (composerMode?.kind !== "stop") return;
  e.preventDefault();
  e.stopPropagation();
  void stopRun(composerMode.runId);
});

/**
 * Enter 发送、Shift+Enter 换行（主流聊天产品惯例）。**只绑在 textarea 上，
 * 不绑在 form 上**——`#rubric-input` 也在这个 form 里，绑 form 的话在评分表
 * 里按 Enter 会带着半截 rubric 直接发车。Ctrl/Cmd+Enter 照旧也算发送。
 *
 * 中文输入法硬规矩：IME 组词期间（isComposing / keyCode 229）按 Enter 是
 * 选词上屏，绝不许触发发送。
 */
taskInput.addEventListener("keydown", (e) => {
  // `/` 打在第一格（输入框还空着）时打开命令面板。这是 REPL 惯例，也是 09-15 审计
  // 的建议：「`/` 要么弹出命令面板，要么不当命令」——此前它什么都不做，纯空响。
  // 有内容时照常插入斜杠：路径、除法、日期都要用它，不能占着。
  if (e.key === "/" && taskInput.value === "" && commandPaletteApi) {
    e.preventDefault();
    commandPaletteApi.open?.();
    return;
  }
  if (e.key === "Escape") {
    const picker = document.getElementById("cite-picker");
    if (picker && !picker.hidden) {
      e.preventDefault();
      hideCitePicker();
      return;
    }
  }
  /**
   * 收尾后的下一步：输入框空着时 Tab 采纳幽灵问句（三轮走查 A+B）。
   * **没有建议、或已经在打字 → 直接放行**——键盘不能吃，Tab 的默认职责是切焦点。
   */
  if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
      && pendingNextSuggestion && taskInput.value.trim() === "") {
    e.preventDefault();
    const { reply } = pendingNextSuggestion;
    pendingNextSuggestion = null;
    taskInput.value = reply;
    if (typeof taskInput.setSelectionRange === "function") {
      taskInput.setSelectionRange(reply.length, reply.length);
    }
    syncWelcomeComposerField();
    syncComposer();
    return;
  }
  if (e.key !== "Enter") return;
  if (e.isComposing || e.keyCode === 229) return;
  if (e.shiftKey) return; // Shift+Enter 留给换行
  const firstCite = document.querySelector("#cite-picker:not([hidden]) .cite-picker-item");
  if (firstCite) {
    e.preventDefault();
    const file = firstCite.getAttribute("data-file-path");
    if (file) insertWorkspaceFileMention(file, firstCite.getAttribute("data-file-kind"));
    else addCite(firstCite.getAttribute("data-run-id"));
    return;
  }
  e.preventDefault();
  if (typeof submitForm.requestSubmit === "function") submitForm.requestSubmit();
  else submitForm.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
});
taskInput.addEventListener("input", () => {
  syncWelcomeComposerField();
  syncComposer();
  onComposerCiteInput();
});
taskInput.addEventListener("focus", syncWelcomeComposerField);
taskInput.addEventListener("blur", () => {
  syncWelcomeComposerField();
  window.setTimeout(() => {
    if (document.activeElement?.closest?.("#cite-picker, #cite-session-btn")) return;
    hideCitePicker();
  }, 150);
});
document.getElementById("cite-session-btn")?.addEventListener("mousedown", (ev) => {
  ev.preventDefault();
  const picker = document.getElementById("cite-picker");
  if (picker && !picker.hidden) {
    hideCitePicker();
    return;
  }
  paintCitePicker("");
});
document.getElementById("gate-chip")?.addEventListener("click", () => {
  memoryPanelApi?.open();
});
document.getElementById("design-drafts-switch")?.addEventListener("click", () => {
  if (!pendingDraftsWorkdir || !workdirSelect) return;
  const list = [...workdirSelect.options]
    .map((o) => o.value)
    .filter((v) => v && v !== WORKDIR_ADD_VALUE);
  if (!list.includes(pendingDraftsWorkdir)) list.push(pendingDraftsWorkdir);
  applyDraftsWorkdirSelection(pendingDraftsWorkdir, list);
});
document.getElementById("design-drafts-hint-dismiss")?.addEventListener("click", () => {
  hideDesignDraftsHint();
});
document.getElementById("plan-mode-hint-switch")?.addEventListener("click", () => {
  applyPlainModeFromHint();
});
document.getElementById("plan-mode-hint-dismiss")?.addEventListener("click", () => {
  const host = document.getElementById("plan-mode-hint");
  planHintDismissedReason = host?.dataset.reason || "standing";
  paintPlanModeHint();
});

function designComposerTitle() {
  if (selectedDesignSample) {
    const sample = designSampleById(selectedDesignSample);
    if (sample?.title) return sample.title;
  }
  if (selectedDesignId && Array.isArray(designCatalog)) {
    const entry = designCatalog.find((e) => e.id === selectedDesignId);
    if (entry?.title) return entry.title;
  }
  return "";
}

let planHintDismissedReason = null;

function paintPlanModeHint() {
  const host = document.getElementById("plan-mode-hint");
  const textEl = document.getElementById("plan-mode-hint-text");
  if (!host || !textEl) return;
  const suggestion = suggestPlainModeInsteadOfPlan(taskInput?.value ?? "", {
    planMode: planModeToggle?.checked === true,
    kind: composerMode?.kind ?? "new",
  });
  if (!suggestion || suggestion.reason === planHintDismissedReason) {
    host.hidden = true;
    textEl.textContent = "";
    return;
  }
  textEl.textContent = suggestion.message;
  host.hidden = false;
  host.dataset.reason = suggestion.reason;
}

function applyPlainModeFromHint() {
  if (planModeToggle) {
    planModeToggle.checked = false;
    writePref(PREF_PLAN, false);
  }
  if (permissionModeSelect?.value === "plan") {
    permissionModeSelect.value = "manual";
    applyPermissionModeToKnobs("manual");
  }
  syncPermissionModeSelectFromKnobs();
  syncPlanHint();
  planHintDismissedReason = "applied";
  paintPlanModeHint();
  announceStatus("已改用普通模式：不再先拆计划");
}

function hideDesignDraftsHint() {
  pendingDraftsWorkdir = null;
  const hint = document.getElementById("design-drafts-hint");
  if (hint) hint.hidden = true;
}

function showDesignDraftsHint(workdir) {
  pendingDraftsWorkdir = workdir || null;
  const hint = document.getElementById("design-drafts-hint");
  if (hint) hint.hidden = !pendingDraftsWorkdir;
}

function applyDraftsWorkdirSelection(draftsPath, list) {
  if (!workdirSelect || !draftsPath) return;
  const extras = getWorkdirSelection(workdirSelect, list).extras;
  renderWorkdirOptions(workdirSelect, list, { selected: draftsPath });
  applyWorkdirSelection(workdirSelect, list, { primary: draftsPath, extras });
  workdirComboboxApi?.paint();
  void workspaceGitChipApi?.refresh();
  void refreshGateChip();
  void refreshCiteCandidates();
  syncComposer();
  refreshWorkdirDependents();
  announceStatus("设计稿写到独立目录");
  hideDesignDraftsHint();
}

/**
 * 设计模式稿目录：mkdir + 加入白名单。宿主仓库不自动切走；
 * 空目录才默认用稿目录。自动切换不写 PREF_WORKDIR。
 */
async function ensureDesignDraftsWorkdir() {
  if (!workdirSelect) return;
  const current = workdirSelect.value && workdirSelect.value !== WORKDIR_ADD_VALUE
    ? workdirSelect.value
    : "";
  try {
    const res = await fetch("/api/design-drafts-workdir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ currentWorkdir: current || undefined }),
    });
    if (!res.ok) return;
    const body = await res.json().catch(() => null);
    if (!body?.workdir) return;
    const list = Array.isArray(body.workdirs) ? body.workdirs : [];
    const extras = getWorkdirSelection(workdirSelect, list).extras;
    const keep = current && list.includes(current) ? current : workdirSelect.value;
    if (body.select) {
      applyDraftsWorkdirSelection(body.workdir, list);
      return;
    }
    if (list.length) {
      renderWorkdirOptions(workdirSelect, list, { selected: keep });
      applyWorkdirSelection(workdirSelect, list, { primary: keep, extras });
      workdirComboboxApi?.paint();
      refreshWorkdirDependents();
    }
    if (body.reason === "host-repo") {
      showDesignDraftsHint(body.workdir);
    }
  } catch { /* 失败不挡设计模式 */ }
}

/** 「当前目录」的**唯一**派生入口。树、预览坞、@、引用、发送都只准从这里读，
    不准各自再判一次 —— 判两次就会像 09-15 那样，发送栏有目录而树说没有。 */
function currentWorkdir() {
  if (workdirSelect && workdirSelect.value && workdirSelect.value !== WORKDIR_ADD_VALUE) {
    return getWorkdirSelection(workdirSelect).primary || workdirSelect.value;
  }
  const pref = readPrefString(PREF_WORKDIR, "");
  if (pref) return pref;
  const list = harnessSnapshot?.availableWorkdirs ?? [];
  if (!list.length) return "";
  return pickWelcomeWorkdir({
    visible: workdirListForFace(list),
    keep: "",
    snapWorkdir: harnessSnapshot?.workdir,
    hostWorkdirIsHarness: Boolean(harnessSnapshot?.designMode?.hostWorkdirIsHarness),
    hasPref: false,
  }) || "";
}

/** 工作目录变了的统一出口：重载树、刷 git 芯片、欢迎态重绘。
    所有"目录可能变了"的地方都调它一次，别各自分支。 */
function refreshWorkdirDependents() {
  void fileTreeApi?.reload?.();
  void workspaceGitChipApi?.refresh()?.then(() => refreshGithubPrReady().then(() => {
    if (mainPanel.classList.contains("is-welcome")) paintEmptyState();
  }));
}

async function refreshGateChip() {
  const chip = document.getElementById("gate-chip");
  if (!chip) return;
  const wd = currentWorkdir();
  if (!wd) {
    paintGateChip(chip, null);
    return;
  }
  try {
    const res = await fetch(`/api/memory?scope=current&workdir=${encodeURIComponent(wd)}`);
    if (!res.ok) {
      paintGateChip(chip, null);
      return;
    }
    const body = await res.json().catch(() => null);
    paintGateChip(chip, body?.status ?? null);
  } catch {
    paintGateChip(chip, null);
  }
}

function paintCiteChips() {
  const host = document.getElementById("cite-chips");
  if (!host) return;
  host.replaceChildren();
  const selected = selectedCiteIds
    .map((id) => citeCandidates.find((c) => c.runId === id) || sameWorkdirCiteRuns(runs, currentWorkdir()).find((r) => r.runId === id))
    .filter(Boolean);
  host.hidden = selected.length === 0;
  for (const ref of selected) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "cite-chip";
    chip.dataset.runId = ref.runId;
    chip.textContent = formatCiteChip(ref);
    const x = document.createElement("span");
    x.className = "cite-chip-x";
    x.setAttribute("aria-hidden", "true");
    x.textContent = "×";
    chip.appendChild(x);
    chip.setAttribute("aria-label", `移除引用 ${chip.textContent}`);
    chip.addEventListener("click", () => {
      selectedCiteIds = selectedCiteIds.filter((id) => id !== ref.runId);
      paintCiteChips();
    });
    host.appendChild(chip);
  }
}

function hideCitePicker() {
  filePickerToken += 1;
  window.clearTimeout(workspaceFilterTimer);
  workspacePickerFiles = [];
  const picker = document.getElementById("cite-picker");
  if (picker) {
    picker.hidden = true;
    picker.replaceChildren();
    picker.setAttribute("aria-label", "引用会话");
  }
}

let filePickerToken = 0;
/** 最近一次列结果。过滤框先本地再筛，防抖后再打服务端 q= 深搜。 */
let workspacePickerFiles = [];
let workspaceFilterTimer = 0;

function bindWorkspacePickerFilter(picker, files, initial) {
  const filter = document.createElement("input");
  filter.type = "search";
  filter.className = "cite-picker-filter";
  filter.placeholder = "按文件名过滤";
  filter.value = String(initial ?? "");
  filter.setAttribute("aria-label", "按文件名过滤");
  filter.addEventListener("keydown", (ev) => ev.stopPropagation());
  filter.addEventListener("input", () => {
    renderWorkspaceFilePickerItems(picker, workspacePickerFiles, filter.value);
    window.clearTimeout(workspaceFilterTimer);
    workspaceFilterTimer = window.setTimeout(() => {
      void refetchWorkspaceFiles(filter.value);
    }, 160);
  });
  picker.appendChild(filter);
  return filter;
}

async function refetchWorkspaceFiles(query) {
  const picker = document.getElementById("cite-picker");
  const wd = currentWorkdir();
  if (!picker || picker.hidden || !wd) return;
  const token = ++filePickerToken;
  try {
    const res = await fetch(buildWorkspaceFilesUrl(wd, query));
    if (token !== filePickerToken) return;
    if (!res.ok) return;
    const body = await res.json().catch(() => null);
    const files = Array.isArray(body?.files) ? body.files : [];
    workspacePickerFiles = files;
    renderWorkspaceFilePickerItems(picker, files, query);
  } catch {
    /* 保留上一页 */
  }
}

function renderWorkspaceFilePickerItems(picker, files, filterText) {
  picker.querySelectorAll(".cite-picker-item, .cite-picker-empty").forEach((el) => el.remove());
  const shown = filterWorkspaceFileEntries(files, filterText);
  if (!shown.length) {
    const empty = document.createElement("p");
    empty.className = "cite-picker-empty";
    empty.textContent = filterText ? "这个文件夹里没有匹配的文件。" : "这个文件夹里还没有可点名的文件。";
    picker.appendChild(empty);
    return;
  }
  for (const f of shown.slice(0, 12)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cite-picker-item";
    btn.setAttribute("role", "option");
    btn.dataset.filePath = f.relative;
    btn.dataset.fileKind = f.kind;
    const title = document.createElement("span");
    title.className = "cite-picker-title";
    title.textContent = f.kind === "directory" ? `${f.relative}/` : f.relative;
    btn.appendChild(title);
    btn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      insertWorkspaceFileMention(f.relative, f.kind);
    });
    picker.appendChild(btn);
  }
}

function insertWorkspaceFileMention(relative, kind) {
  const mention = `@${String(relative ?? "").replace(/\\/g, "/")}`;
  const suffix = kind === "directory" ? "/" : " ";
  const trigger = composerCiteTrigger(taskInput.value);
  if (trigger) {
    const after = taskInput.value.slice(trigger.start + 1 + trigger.query.length);
    taskInput.value = `${taskInput.value.slice(0, trigger.start)}${mention}${suffix}${after}`;
  } else {
    const pad = taskInput.value && !/\s$/.test(taskInput.value) ? " " : "";
    taskInput.value = `${taskInput.value}${pad}${mention}${suffix}`;
  }
  syncWelcomeComposerField();
  syncComposer();
  hideCitePicker();
  if (kind === "directory") onComposerCiteInput();
  else taskInput.focus();
}

async function paintWorkspaceFilePicker(query) {
  const picker = document.getElementById("cite-picker");
  const wd = currentWorkdir();
  if (!picker) return;
  if (!wd) {
    hideCitePicker();
    return;
  }
  const token = ++filePickerToken;
  picker.setAttribute("aria-label", "工作区文件");
  try {
    const res = await fetch(buildWorkspaceFilesUrl(wd, query));
    if (token !== filePickerToken) return;
    if (!res.ok) {
      picker.replaceChildren();
      const empty = document.createElement("p");
      empty.className = "cite-picker-empty";
      empty.textContent = humanizeActionFailure("列文件", res.status);
      picker.appendChild(empty);
      picker.hidden = false;
      return;
    }
    const body = await res.json().catch(() => null);
    const files = Array.isArray(body?.files) ? body.files : [];
    workspacePickerFiles = files;
    picker.replaceChildren();
    picker.hidden = false;
    bindWorkspacePickerFilter(picker, files, query);
    renderWorkspaceFilePickerItems(picker, files, query);
  } catch {
    if (token !== filePickerToken) return;
    hideCitePicker();
  }
}

function paintCitePicker(query) {
  const picker = document.getElementById("cite-picker");
  if (!picker) return;
  picker.setAttribute("aria-label", "引用会话");
  const local = sameWorkdirCiteRuns(runs, currentWorkdir()).map((r) => ({
    runId: r.runId,
    title: r.title || r.task,
    task: r.task,
    conversationRecap: r.recap ?? null,
    artifacts: [],
  }));
  const merged = new Map();
  for (const c of [...local, ...citeCandidates]) {
    if (c?.runId) merged.set(c.runId, { ...merged.get(c.runId), ...c });
  }
  const available = [...merged.values()].filter((c) => !selectedCiteIds.includes(c.runId));
  const filtered = filterCiteCandidates(available, query);
  picker.replaceChildren();
  if (!filtered.length) {
    picker.hidden = true;
    return;
  }
  picker.hidden = false;
  for (const c of filtered.slice(0, 8)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cite-picker-item";
    btn.setAttribute("role", "option");
    btn.dataset.runId = c.runId;
    const title = document.createElement("span");
    title.className = "cite-picker-title";
    title.textContent = formatCiteChip(c);
    const task = document.createElement("span");
    task.className = "cite-picker-task";
    task.textContent = c.task && c.task !== c.title ? c.task : "";
    btn.appendChild(title);
    if (task.textContent) btn.appendChild(task);
    btn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      addCite(c.runId);
    });
    picker.appendChild(btn);
  }
}

function addCite(runId) {
  if (!runId || selectedCiteIds.includes(runId)) return;
  selectedCiteIds = [...selectedCiteIds, runId];
  const trigger = composerCiteTrigger(taskInput.value);
  if (trigger) {
    taskInput.value = `${taskInput.value.slice(0, trigger.start)}${taskInput.value.slice(trigger.start + 1 + trigger.query.length)}`.trimStart();
    syncWelcomeComposerField();
    syncComposer();
  }
  paintCiteChips();
  hideCitePicker();
}

async function refreshCiteCandidates() {
  const wd = currentWorkdir();
  if (!wd) {
    citeCandidates = [];
    return;
  }
  try {
    const res = await fetch(`/api/cite-candidates?workdir=${encodeURIComponent(wd)}`);
    if (!res.ok) return;
    const body = await res.json().catch(() => null);
    citeCandidates = Array.isArray(body?.candidates) ? body.candidates : [];
  } catch {
    /* 点名列表失败时仍可用本地 runs */
  }
}

function onComposerCiteInput() {
  const trigger = composerCiteTrigger(taskInput.value);
  if (!trigger) {
    hideCitePicker();
    return;
  }
  void paintWorkspaceFilePicker(trigger.query);
}

async function submitNewRun({ text: task }) {
  submitting = true;
  newRunError = null;
  syncComposer();
  try {
    const useDesign = wantsDesignPipeline({
      designId: selectedDesignId,
      designTemplate: selectedDesignTemplate,
      designSample: selectedDesignSample,
      designFilePack: selectedDesignFilePack,
      workDesignChip,
    });
    if (useDesign) {
      await ensureDesignDraftsWorkdir();
    }
    const verify = verifyToggle.checked;
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildNewRunRequest({
        task,
        verify,
        pack: packSelect?.value,
        effort: effortSelect?.value,
        rubric: rubricInput?.value,
        workspace: workspaceFace,
        mode: useDesign ? "design" : "single",
        designId: selectedDesignId || undefined,
        designTab: selectedDesignTab || undefined,
        designTemplate: selectedDesignTemplate || undefined,
        designFilePack: selectedDesignFilePack || undefined,
        planMode: planModeToggle?.checked === true,
        multiAgent: multiAgentToggle?.checked === true,
        autoPack: autoPackToggle?.checked === true,
        lineageBudget: false,
        dailyBudget: false,
        askUser: true,
        autoApprove: autoApproveToggle?.checked === true,
        permissionMode: permissionModeSelect?.value || undefined,
        workdir: workdirSelect?.value && workdirSelect.value !== WORKDIR_ADD_VALUE
          ? workdirSelect.value
          : undefined,
        extraWorkdirs: workdirSelect
          ? getWorkdirSelection(workdirSelect).extras
          : undefined,
        projectId: selectedComposerProject()?.id,
        useVerifierModel: !useVerifierModel || useVerifierModel.checked,
        usePlannerModel: !usePlannerModel || usePlannerModel.checked,
        citedRunIds: selectedCiteIds,
      })),
    });
    if (!res.ok) {
      let detail = "";
      let body = null;
      try {
        body = await res.json();
        detail = body?.error ? `：${body.error}` : "";
      } catch { /* 响应体不是 JSON，只报状态码 */ }
      if (res.status === 409 && body?.designRoute) {
        applyWorkspaceFace("work", { refresh: false });
        workCatalogOpen = true;
        designModeActive = true;
        if (body.designRoute.tab) selectedDesignTab = body.designRoute.tab;
        else if (!selectedDesignTab) selectedDesignTab = "Prototype";
        designRouteHint = body.designRoute.reason || body.error || "请选择页签或模板";
        paintEmptyState();
      }
      newRunError = humanizeSubmitError(body, res.status);
      return;
    }
    const { runId } = await res.json();
    selectedCiteIds = [];
    paintCiteChips();
    hideCitePicker();
    const pendingTemplate = workspaceFace === "work" ? null : selectedDesignTemplate;
    selectedDesignTemplate = null;
    selectedDesignId = null;
    selectedDesignSample = null;
    selectedDesignFilePack = null;
    workDesignChip = false;
    designRouteHint = null;
    paintDesignTemplateChip();
    if (pendingTemplate) {
      try {
        const seed = await fetch(`/api/runs/${encodeURIComponent(runId)}/seed-template`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ template: pendingTemplate }),
        });
        if (seed.ok) announceStatus(`已拷贝模板 ${pendingTemplate} 到工作目录`);
      } catch { /* 模板拷贝失败不挡会话；agent 仍可自己读 templates/ */ }
    }

    const state = createInitialState(runId, task, verify, { createdAt: Date.now() });
    runStates.set(runId, state);

    const submittedWorkdir = workdirSelect?.value && workdirSelect.value !== WORKDIR_ADD_VALUE
      ? workdirSelect.value
      : undefined;
    const submittedProjectId = selectedComposerProject()?.id;
    runs.unshift({
      runId,
      task,
      status: "running",
      verify,
      createdAt: Date.now(),
      finishedAt: null,
      workspace: workspaceFace,
      ...(submittedWorkdir ? { workdir: submittedWorkdir } : {}),
      ...(submittedProjectId ? { projectId: submittedProjectId } : {}),
      ...(useDesign ? { packName: "design", mode: "design" } : {}),
    });
    selectedRunId = runId;
    activeTabs.set(runId, "loop");
    syncSidebarYield();
    renderDetailWithState(state);
    enterDetailMode();
    writeHash(runId, "loop");
    announceStatus(`新任务已提交：${task}`);

    ensureSubscription(runId);
    taskInput.value = "";
    clearUploads();
  } catch (err) {
    newRunError = `提交失败：${err.message ?? "网络错误"}`;
  } finally {
    submitting = false;
    // 焦点交还输入框：按钮这一刻会变成 disabled（运行中），鼠标用户的焦点
    // 否则当场掉回 body
    if (document.activeElement === submitBtn) taskInput.focus();
    refreshRunListView();
  }
}

/**
 * 停止这次运行。
 *
 * 闸立刻拉下，按钮立刻改成「正在停止…」。loop 对在飞的模型/工具与 abort
 * 赛跑，不应再等整轮吐完；超过约 1.5s 宿主会强制收尾。
 */
async function stopRun(runId) {
  if (!runId || stoppingRuns.has(runId)) return;
  stoppingRuns.add(runId);
  newRunError = null;
  syncComposer();
  announceStatus("正在停止这次运行");
  try {
    const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/stop`, { method: "POST" });
    if (res.ok) return;
    stoppingRuns.delete(runId);
    const b = await res.json().catch(() => ({}));
    if (res.status === 409 && /already finished/i.test(String(b.error ?? ""))) {
      void loadRuns();
      return;
    }
    showSubmitError(humanizeActionFailure("停止", res.status, b.error));
  } catch (err) {
    stoppingRuns.delete(runId);
    showSubmitError(`停止失败：${err.message ?? "网络错误"}`);
  } finally {
    syncComposer();
  }
}

async function submitAppend({ runId, text }) {
  submitting = true;
  // 提交前读：syncComposer 会把开关禁用，但 checked 值不动
  const verify = verifyToggle.checked;
  syncComposer();
  try {
    await postFollowUp(runId, text, verify);
    if (!followUpErrors.has(runId)) {
      taskInput.value = "";
      clearUploads();
    }
  } finally {
    submitting = false;
    if (document.activeElement === submitBtn) taskInput.focus();
    syncComposer();
  }
}

/**
 * 提交错误就地显示（V-16）。
 *
 * 此前用 alert()：它抢焦点、阻塞整页、在窄屏上盖住内容，而且屏幕阅读器
 * 的播报时机不受控。改成 role="alert" 的行内区域——辅助技术会自动播报，
 * 键盘焦点不动，错误内容还能带上 HTTP 状态码与服务端文案。
 */
/**
 * 人闸失败文案。429 不要把 `{"error":"Mutation rate limit exceeded"}` 原样甩出来——
 * 那是额度窗，不是答复本身坏了；带上 Retry-After，并照实说这次没送出去。
 */
async function failedActionMessage(action, res) {
  if (res.status === 429) {
    const sec = Number(res.headers.get("retry-after"));
    const wait = Number.isFinite(sec) && sec > 0 ? `${sec} 秒` : "一会儿";
    return `${action}被限流拦住了，请 ${wait} 后再试。这次没有送出去。`;
  }
  let detail = "";
  try {
    const body = await res.json();
    detail = body?.error ? `：${body.error}` : "";
  } catch {
    try {
      const text = await res.text();
      if (text) detail = `：${text}`;
    } catch { /* 响应体读失败就只报状态码 */ }
  }
  return humanizeSubmitError(
    { error: detail ? `${action}失败${detail}` : `${action}失败` },
    res.status,
  );
}

function showSubmitError(message) {
  // 合并之后 #submit-error 由 patchComposer 统一写。这里改成设状态再同步，
  // 否则两个写入方会互相覆盖：一次列表刷新就能把刚报出来的错抹掉。
  newRunError = message || null;
  syncComposer();
}

/**
 * 行内错误的关闭按钮（委托方：红字错误出现后无法关闭，一直在原位）。
 *
 * 这个显示位共享给两本账：与 run 无关的提交错误（newRunError）和挂在当前
 * 选中 run 上的追加错误（followUpErrors）——关掉时两本都清，否则关掉一本
 * 另一本立刻顶上来，等于没关。
 *
 * 这些都是**当前操作失败**的瞬态提示：它们只是控制器状态，不进 SSE 事件流，
 * 刷新/重放不会复活——与事件流里的历史错误记录（tool_result isError 等）
 * 是两回事，后者是历史事实，不提供关闭。
 */
submitError.querySelector("#submit-error-close")?.addEventListener("click", () => {
  newRunError = null;
  if (selectedRunId) followUpErrors.delete(selectedRunId);
  syncComposer();
  // 按钮随容器一起 hidden 后焦点不能掉回 body——交还输入框（本仓既有纪律）
  taskInput.focus();
});

// ---- 全局生命周期流（V-10：取代 3 秒轮询）----
// 轮询本身不是问题，"每 3 秒整体重建侧栏"才是——实测焦点停在运行项上 3.6 秒后
// 就变成 BODY。改成推送 + 键控补丁：只在真有变化时更新，且不重建节点。
// 兜底轮询保留但降到 30 秒，且仅在推送流断开期间生效。
let lifecycleStream = null;
let fallbackPoll = null;

function startFallbackPoll() {
  if (fallbackPoll !== null) return;
  fallbackPoll = setInterval(loadRuns, 30000);
}

function stopFallbackPoll() {
  if (fallbackPoll === null) return;
  clearInterval(fallbackPoll);
  fallbackPoll = null;
}

function subscribeLifecycle() {
  lifecycleStream = new EventSource("/api/stream");

  lifecycleStream.addEventListener("message", (msg) => {
    try {
      const payload = JSON.parse(msg.data);
      if (payload.type === "snapshot") {
        runs = payload.runs;
      } else if (payload.type === "run_removed" && payload.runId) {
        runs = runs.filter((run) => run.runId !== payload.runId);
        unreadRuns.delete(payload.runId);
        runStates.delete(payload.runId);
        notificationsApi?.removeRun(payload.runId);
        const stream = eventSources.get(payload.runId);
        if (stream) stream.close();
        eventSources.delete(payload.runId);
        if (selectedRunId === payload.runId) {
          selectedRunId = null;
          writeHash(null, null);
          syncSidebarYield();
        }
      } else if (payload.run) {
        const idx = runs.findIndex((r) => r.runId === payload.run.runId);
        const prevStatus = runs[idx]?.status;
        // 生命周期流也要记未读：没订阅事件流的那些运行（你根本没点开过）
        // 只能从这里知道它们跑完了——只靠 SSE done 分支会漏掉一整类
        if (
          payload.run.status === "done" &&
          prevStatus === "running" &&
          payload.run.runId !== selectedRunId
        ) {
          unreadRuns.add(payload.run.runId);
        }
        if (idx >= 0) runs[idx] = payload.run;
        else runs = [payload.run, ...runs];
        if (payload.run.status === "done") stoppingRuns.delete(payload.run.runId);
        // 排队自动续跑：finalize 掐掉 SSE 之后又把 run 拉回 running。
        // 本地若还停在 done，不重订事件流 →「结束后会自动回到对话」成假话。
        if (payload.run.status === "running") {
          const st = runStates.get(payload.run.runId);
          if (st && st.status === "done") {
            runStates.set(payload.run.runId, {
              ...st,
              status: "running",
              runEnd: null,
              stopReason: null,
              error: null,
            });
            if (selectedRunId === payload.run.runId) {
              renderDetailWithState(runStates.get(payload.run.runId));
            }
          }
          ensureSubscription(payload.run.runId);
        }
      }
      maybeRepaintWorkdirsForFace();
      refreshRunListView();
      if (selectedRunId) syncAutoApprove(selectedRunId);
      // 通知中心对账：running→done 跃迁补「运行完成」，已删除/已完成 run 清账
      notificationsApi?.syncRuns();
      // 指挥中心随生命周期流一起刷新（待决/运行中/最近完成三栏都依赖这份列表）
      boardApi?.refresh();
      attentionBarApi?.refresh(); // T20：run 被删/收工后聚合条要立刻掉数
    } catch {
      // 解析失败静默
    }
  });

  lifecycleStream.addEventListener("open", stopFallbackPoll);
  // 不 close：浏览器会自己重连，届时服务端重发 snapshot 补齐缺口
  lifecycleStream.addEventListener("error", startFallbackPoll);
}

// ---- 启动 ----
/** 用宿主快照填充旋钮选项——可选值由服务端给，前端不硬编码 */
function populateKnobs(snap) {
  if (packSelect && Array.isArray(snap.availablePacks)) {
    const keepPack = packSelect.value;
    packSelect.innerHTML = "";
    const none = document.createElement("option");
    none.value = "";
    none.textContent = "不用领域包";
    packSelect.appendChild(none);
    for (const p of snap.availablePacks) {
      const opt = document.createElement("option");
      opt.value = p.name;
      opt.textContent = packOptionLabel(p);
      if (p.description) opt.title = p.description;
      packSelect.appendChild(opt);
    }
    const names = new Set([...packSelect.options].map((o) => o.value));
    if (keepPack && names.has(keepPack)) packSelect.value = keepPack;
    else if (snap.pack?.name && names.has(snap.pack.name)) packSelect.value = snap.pack.name;
    updatePackHint();
  }
  if (effortSelect && Array.isArray(snap.effortLevels)) {
    const keepEffort = effortSelect.value;
    const labels = { low: "低", medium: "中", high: "高", xhigh: "很高", max: "最高" };
    effortSelect.innerHTML = "";
    for (const lv of snap.effortLevels) {
      const opt = document.createElement("option");
      opt.value = lv;
      opt.textContent = labels[lv] ?? lv;
      effortSelect.appendChild(opt);
    }
    if (keepEffort && [...effortSelect.options].some((o) => o.value === keepEffort)) {
      effortSelect.value = keepEffort;
    } else if (snap.effort) effortSelect.value = snap.effort;
    // 设置中心（T7）的思考强度默认值覆盖服务端默认："" = 跟随服务端，不动 select
    applyComposerDefaults({ effortSelect }, { effort: composerDefaults(uiSettings).effort }, {
      effortLevels: snap.effortLevels,
    });
  }
  if (effortSelect && snap.compat) {
    effortSelect.title = "compat 端点不发送思考强度（第三方不认识该参数）";
  }

  // V-29 工作目录：列宿主声明过的集合，末项恒为「＋ 添加目录…」（哨兵值，
  // 选中即打开目录选择器浮层——见 features/workdir-picker.js）
  if (workdirSelect && Array.isArray(snap.availableWorkdirs)) {
    const pref = readPrefString(PREF_WORKDIR, "");
    const keep = workdirSelect.value && workdirSelect.value !== WORKDIR_ADD_VALUE
      ? workdirSelect.value
      : pref;
    const visible = workdirListForFace(snap.availableWorkdirs);
    const selected = pickWelcomeWorkdir({
      visible,
      keep,
      snapWorkdir: snap.workdir,
      hostWorkdirIsHarness: Boolean(snap.designMode?.hostWorkdirIsHarness),
      hasPref: Boolean(pref),
    });
    renderWorkdirOptions(workdirSelect, visible, { selected: selected || snap.workdir });
    const savedExtras = (readPrefJson(PREF_WORKDIR_EXTRAS, []) || [])
      .filter((d) => visible.some((v) => sameWorkdirPath(v, d)));
    applyWorkdirSelection(workdirSelect, visible, {
      primary: workdirSelect.value,
      extras: savedExtras,
    });
    // 有了「＋ 添加目录…」就永远有得选：不再因为只有一个目录而锁死下拉。
    // 运行中/追加模式的禁用走 patchComposer 的 optionsEnabled，语义不变。
    workdirSelect.disabled = false;
    workdirSelect.dataset.fixed = "false";
    workdirComboboxApi?.paint();
    void workspaceGitChipApi?.refresh();
    refreshWorkdirDependents();
  }

  if (Array.isArray(snap.availableProjects)) {
    availableProjects = snap.availableProjects;
  }
  if (projectSelect) {
    const keep = projectSelect.value && projectSelect.value !== PROJECT_ADD_VALUE
      ? projectSelect.value
      : readPrefString(PREF_PROJECT, "");
    renderProjectOptions(keep);
    const chosen = selectedComposerProject();
    if (chosen) applyProjectMembership(chosen, { keepCurrent: true });
  }

  // V-30/V-31：角色常驻可见。主执行模型在左侧独立选择器，这里只管规划/核查/识图/生图。
  const rm = snap.roleModels;
  const knob = document.getElementById("role-models-knob");
  if (rm && knob) {
    const executorText = document.getElementById("executor-role-text");
    if (executorText && rm.executor) {
      executorText.textContent = `执行 · ${rm.executor.model}`;
    }

    const wire = (role, rowId, fallbackId, textId, label) => {
      const row = document.getElementById(rowId);
      const fallback = document.getElementById(fallbackId);
      const configured = Boolean(rm[role]?.configured);
      if (row) row.hidden = !configured;
      if (fallback) fallback.hidden = configured;
      if (!configured) return false;
      const text = document.getElementById(textId);
      if (text) text.textContent = `${label} · ${rm[role].model}`;
      row.title = `${label}使用 ${rm[role].model}（${rm[role].provider}）；取消勾选则跟随执行模型`;
      return true;
    };
    const anyVerifier = wire("verifier", "verifier-role-row", "verifier-role-fallback", "verifier-role-text", "核查");
    const anyPlanner = wire("planner", "planner-role-row", "planner-role-fallback", "planner-role-text", "规划");

    const visionRow = document.getElementById("vision-role-row");
    const visionText = document.getElementById("vision-role-text");
    if (visionRow && visionText) {
      const configured = Boolean(rm.vision?.configured);
      visionRow.classList.toggle("role-model-pill--muted", !configured);
      visionText.textContent = configured ? `识图 · ${rm.vision.model}` : "识图 · 未配置";
      visionRow.title = configured
        ? `图片由 ${rm.vision.model}（${rm.vision.provider}）通过 describe_image 工具处理`
        : "未配置视觉模型；图片仍可上传，但不提供 describe_image 工具";
    }

    const imageRow = document.getElementById("image-role-row");
    const imageText = document.getElementById("image-role-text");
    if (imageRow && imageText) {
      const configured = Boolean(rm.image?.configured);
      imageRow.classList.toggle("role-model-pill--muted", !configured);
      imageText.textContent = configured ? `生图 · ${rm.image.model}` : "生图 · 未配置";
      imageRow.title = configured
        ? `插图由 ${rm.image.model}（${rm.image.provider}）通过 generate_image 工具生成`
        : "未配置生图模型；不提供 generate_image 工具";
    }

    const hint = document.getElementById("role-models-hint");
    if (hint) {
      // 有实测依据的才说"更好"：D2 支持强 verifier，B3 证伪了强 planner
      hint.textContent = anyVerifier
        ? "独立角色模型可逐次关闭；关闭后跟随执行模型。识图与生图只作为工具接入。"
        : anyPlanner
          ? "独立角色模型可逐次关闭；关闭后跟随执行模型。"
          : "规划与核查跟随执行模型；识图与生图模型独立作为工具接入。";
    }
  }
}

function updatePackHint() {
  const row = document.getElementById("pack-row");
  if (!row || !harnessSnapshot?.availablePacks) return;
  const p = harnessSnapshot.availablePacks.find((x) => x.name === packSelect.value);
  if (!p) {
    row.title = "用默认提示与全部内置工具。选包后工具面和核查纪律跟着换。";
    return;
  }
  const bits = [
    p.description || p.name,
    `核查 ${p.verifyMode ?? "—"}`,
    p.hasRubric ? "自带评分表" : null,
    p.groundedConsult ? "有据咨询" : null,
    p.wantsWebSearch
      ? harnessSnapshot.webSearchConfigured
        ? "web_search 已配"
        : "web_search 未配"
      : null,
  ].filter(Boolean);
  row.title = bits.join(" · ");
}

if (packSelect) packSelect.addEventListener("change", updatePackHint);

// 计划模式 / 多 agent：localStorage 记住偏好
const PREF_PLAN = "agent.ui.pref.planMode";
const PREF_MULTI = "agent.ui.pref.multiAgent";
const PREF_WORKDIR = "agent.ui.pref.workdir";
const PREF_WORKDIR_EXTRAS = "agent.ui.pref.workdirExtras";
const PREF_WORKDIR_BY_FACE = "agent.ui.pref.workdirByFace";
const PREF_PROJECT = "agent.ui.pref.projectId";
const PREF_ALL_PROJECTS = "agent.ui.pref.sidebarAllProjects";
const PREF_AUTO_PACK = "agent.ui.pref.autoPack";
const PREF_WORKSPACE_FACE = "agent.ui.pref.workspaceFace";
function readPref(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    if (v === null) return fallback;
    return v === "1" || v === "true";
  } catch {
    return fallback;
  }
}
function writePref(key, on) {
  try {
    localStorage.setItem(key, on ? "1" : "0");
  } catch { /* ignore */ }
}
function readPrefString(key, fallback) {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}
function writePrefString(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
  } catch { /* ignore */ }
}
function clearPrefString(key) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

let lastWorkdirFaceSig = "";

function workdirListForFace(all) {
  return (Array.isArray(all) ? all : []).filter((dir) => workdirVisibleOnFace(dir, workspaceFace, runs));
}

function maybeRepaintWorkdirsForFace() {
  const source = harnessSnapshot?.availableWorkdirs;
  if (!Array.isArray(source) || !source.length) return;
  const sig = `${workspaceFace}\0${source.map((d) => `${d}\0${inferWorkdirFace(d, runs) ?? "*"}`).join("|")}`;
  if (sig === lastWorkdirFaceSig) return;
  lastWorkdirFaceSig = sig;
  paintWorkdirsForFace(source);
  const chosen = selectedComposerProject();
  if (chosen) applyProjectMembership(chosen, { keepCurrent: true });
}

function rememberWorkdirForFace(face) {
  if (!workdirSelect) return;
  const current = workdirSelect.value && workdirSelect.value !== WORKDIR_ADD_VALUE
    ? workdirSelect.value
    : "";
  if (!current) return;
  const map = { ...(readPrefJson(PREF_WORKDIR_BY_FACE, {}) || {}) };
  // T16：键从 office 改名 work；旧键读到就顺手丢掉，别留着两份各自漂移
  delete map.office;
  map[normalizeWorkspaceFace(face) ?? "code"] = current;
  writePrefJson(PREF_WORKDIR_BY_FACE, map);
}

function paintWorkdirsForFace(all) {
  if (!workdirSelect) return;
  const source = Array.isArray(all) && all.length
    ? all
    : (harnessSnapshot?.availableWorkdirs ?? []);
  if (!source.length) return;
  const visible = workdirListForFace(source);
  const pref = readPrefString(PREF_WORKDIR, "");
  const keep = workdirSelect.value && workdirSelect.value !== WORKDIR_ADD_VALUE
    ? workdirSelect.value
    : pref;
  const selected = pickWelcomeWorkdir({
    visible,
    keep,
    snapWorkdir: harnessSnapshot?.workdir,
    hostWorkdirIsHarness: Boolean(harnessSnapshot?.designMode?.hostWorkdirIsHarness),
    hasPref: Boolean(pref),
  });
  const extras = getWorkdirSelection(workdirSelect, source).extras
    .filter((d) => visible.some((v) => sameWorkdirPath(v, d)));
  renderWorkdirOptions(workdirSelect, visible, { selected: selected || "" });
  applyWorkdirSelection(workdirSelect, visible, {
    primary: workdirSelect.value,
    extras,
  });
  workdirComboboxApi?.paint();
  refreshWorkdirDependents();
}

function restoreWorkdirForFace(face) {
  if (!workdirSelect) return;
  const visible = [...workdirSelect.options]
    .map((o) => o.value)
    .filter((v) => v && v !== WORKDIR_ADD_VALUE);
  if (!visible.length) return;
  const map = readPrefJson(PREF_WORKDIR_BY_FACE, {}) || {};
  const key = normalizeWorkspaceFace(face) ?? "code";
  // T16 迁移兼容：旧存档的键是 office，读得到就用（写回时 rememberWorkdirForFace 会改名）
  const wanted = key === "work" ? (map.work ?? map.office) : map.code;
  const next = visible.find((d) => sameWorkdirPath(d, wanted)) ?? visible[0];
  const extras = getWorkdirSelection(workdirSelect, visible).extras
    .filter((d) => visible.some((v) => sameWorkdirPath(v, d)));
  applyWorkdirSelection(workdirSelect, visible, { primary: next, extras });
  writePrefString(PREF_WORKDIR, next);
  workdirComboboxApi?.paint();
  refreshWorkdirDependents();
}

function selectedComposerProject() {
  const id = projectSelect?.value ?? "";
  if (!id || id === PROJECT_ADD_VALUE) return null;
  return availableProjects.find((p) => p.id === id) ?? null;
}

function extrasFromProject(project, primary) {
  const root = String(primary ?? project.primaryWorkdir ?? "");
  return (project.workdirs ?? []).filter((dir) => !sameWorkdirPath(dir, root));
}

function applyProjectMembership(project, opts = {}) {
  if (!project || !workdirSelect) return;
  const all = harnessSnapshot?.availableWorkdirs ?? [];
  const list = workdirListForFace(all);
  if (!list.length) return;
  const current = workdirSelect.value && workdirSelect.value !== WORKDIR_ADD_VALUE
    ? workdirSelect.value
    : "";
  let primary = opts.keepCurrent
    ? composerCwdForProject(project, current)
    : (project.primaryWorkdir || composerCwdForProject(project, current));
  if (!list.some((d) => sameWorkdirPath(d, primary))) {
    primary = (project.workdirs ?? []).find((d) => list.some((v) => sameWorkdirPath(v, d)))
      ?? list[0];
  }
  const extras = extrasFromProject(project, primary)
    .filter((dir) => list.some((v) => sameWorkdirPath(v, dir)));
  applyWorkdirSelection(workdirSelect, list, {
    primary,
    extras,
  });
  writePrefString(PREF_WORKDIR, primary);
  writePrefJson(PREF_WORKDIR_EXTRAS, extras);
  workdirComboboxApi?.paint();
  void workspaceGitChipApi?.refresh();
  refreshWorkdirDependents();
}

function renderProjectOptions(selected) {
  if (!projectSelect) return;
  const keep = selected ?? projectSelect.value;
  projectSelect.replaceChildren();
  const leftover = document.createElement("option");
  leftover.value = "";
  // 委托方点名（2026-09-18 夜）："未入项（按目录）"是内部行话——Cowork 式入口
  // 显示「创建项目」；点开菜单里 ＋ 新建项目… 才是动作。
  leftover.textContent = "创建项目";
  projectSelect.appendChild(leftover);
  for (const project of availableProjects) {
    const opt = document.createElement("option");
    opt.value = project.id;
    opt.textContent = project.name;
    projectSelect.appendChild(opt);
  }
  const add = document.createElement("option");
  add.value = PROJECT_ADD_VALUE;
  add.textContent = "＋ 新建项目…";
  projectSelect.appendChild(add);
  projectSelect.value = availableProjects.some((p) => p.id === keep) ? keep : "";
}

function syncProjectSelectToWorkdir() {
  if (!projectSelect) return;
  const project = selectedComposerProject();
  if (!project) return;
  const primary = workdirSelect?.value && workdirSelect.value !== WORKDIR_ADD_VALUE
    ? workdirSelect.value
    : "";
  if (!primary) return;
  const inProject = (project.workdirs ?? []).some((dir) => sameWorkdirPath(dir, primary));
  if (!inProject) {
    projectSelect.value = "";
    clearPrefString(PREF_PROJECT);
  }
}

async function createProjectFromComposer() {
  const previous = readPrefString(PREF_PROJECT, "");
  const name = window.prompt("项目名称");
  if (!name || !name.trim()) {
    renderProjectOptions(previous);
    return;
  }
  const primary = workdirSelect?.value && workdirSelect.value !== WORKDIR_ADD_VALUE
    ? workdirSelect.value
    : "";
  if (!primary) {
    announceStatus("请先选一个工作目录再新建项目");
    renderProjectOptions(previous);
    return;
  }
  // 只快照当前主目录 + 此刻勾选的 extras。设为主不再把旧主目录勾回，
  // 所以这里不会把欢迎页默认的产品仓默默拍进成员。
  const extras = workdirSelect ? getWorkdirSelection(workdirSelect).extras : [];
  try {
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: name.trim(),
        workdirs: [primary, ...extras],
        primaryWorkdir: primary,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      announceStatus(humanizeActionFailure("新建项目", res.status, body?.error));
      renderProjectOptions(previous);
      return;
    }
    const created = body?.project;
    if (created?.id) {
      availableProjects = [...availableProjects.filter((p) => p.id !== created.id), created];
      if (harnessSnapshot) harnessSnapshot.availableProjects = availableProjects;
      writePrefString(PREF_PROJECT, created.id);
      renderProjectOptions(created.id);
      applyProjectMembership(created);
      refreshRunListView();
    }
  } catch (err) {
    announceStatus(`新建项目失败：${err instanceof Error ? err.message : String(err)}`);
    renderProjectOptions(previous);
  }
}
function readPrefJson(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}
function writePrefJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* ignore */ }
}
function setKnobDesc(id, short, long) {
  const hint = document.getElementById(id);
  if (hint) hint.textContent = short;
  const row = hint?.closest(".knob-row") ?? document.getElementById(`${id}-row`);
  if (row && long) row.title = long;
}
function syncPlanHint() {
  if (!planModeToggle) return;
  setKnobDesc(
    "mode-hint",
    planModeToggle.checked ? "出图后等人批准。日常对话、小修请关掉" : "拆解后等人批准",
    planModeToggle.checked
      ? "planner 出图后等人批准再跑。日常对话或单点小修是纯开销，建议改用普通模式。可与多 agent 同时开。"
      : "开 = planner 出图后等你批准再跑。可与多 agent 同时开。",
  );
}
function syncAutoPackHint() {
  if (!autoPackToggle) return;
  if (packSelect) packSelect.disabled = autoPackToggle.checked;
  setKnobDesc(
    "auto-pack-hint",
    autoPackToggle.checked ? "发送时由路由选包" : "按任务选已注册的包",
    autoPackToggle.checked
      ? "发送时由 router 选包；手选被忽略。编排仍由 planner 按子任务选包。"
      : "按任务内容路由到已注册的包；选了具体包时以手选为准。",
  );
}
if (planModeToggle) {
  planModeToggle.checked = readPref(PREF_PLAN, false);
  syncPlanHint();
  planModeToggle.addEventListener("change", () => {
    writePref(PREF_PLAN, planModeToggle.checked);
    syncPlanHint();
    if (planModeToggle.checked) planHintDismissedReason = null;
    paintPlanModeHint();
    syncComposer();
  });
}
if (multiAgentToggle) {
  multiAgentToggle.checked = readPref(PREF_MULTI, false);
  multiAgentToggle.addEventListener("change", () => writePref(PREF_MULTI, multiAgentToggle.checked));
}
if (autoPackToggle) {
  autoPackToggle.checked = readPref(PREF_AUTO_PACK, false);
  syncAutoPackHint();
  autoPackToggle.addEventListener("change", () => {
    writePref(PREF_AUTO_PACK, autoPackToggle.checked);
    syncAutoPackHint();
  });
}

{
  // T16 迁移：旧版本把 Work 脸存成 "office"。读到旧值照常进 Work 脸，并**当场
  // 改写成新值**——不清空用户偏好，也不留着旧值让两套名字继续并存。
  const savedFace = readPrefString(PREF_WORKSPACE_FACE, "");
  const face = normalizeWorkspaceFace(savedFace) ?? "work";
  const needsMigration = savedFace !== "" && savedFace !== face;
  applyWorkspaceFace(face, { persist: needsMigration, refresh: false });
  document.getElementById("workspace-face")?.addEventListener("click", (event) => {
    const tab = event.target.closest?.("[data-workspace-face]");
    if (!tab) return;
    applyWorkspaceFace(tab.getAttribute("data-workspace-face"));
  });
}

if (knobsToggle && runKnobs) {
  const setKnobsOpen = (open) => {
    runKnobs.hidden = !open;
    knobsToggle.setAttribute("aria-expanded", String(open));
    const caret = knobsToggle.querySelector(".knobs-caret");
    if (caret) caret.className = `ph ${open ? "ph-caret-up" : "ph-caret-down"} knobs-caret`;
  };
  knobsToggle.addEventListener("click", () => setKnobsOpen(runKnobs.hidden));
  document.addEventListener("pointerdown", (event) => {
    if (runKnobs.hidden) return;
    const target = /** @type {Node|null} */ (event.target);
    if (target && (runKnobs.contains(target) || knobsToggle.contains(target))) return;
    setKnobsOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !runKnobs.hidden) setKnobsOpen(false);
  });
}

/**
 * 新建对话（V-32）。
 *
 * 委托方报告 §10 点过"任务输入不区分创建新任务和追加指令"。现在两者已经靠
 * 位置区分（顶栏 = 新建，对话底部 = 追加），这个按钮再把它显式化：
 * 退出当前详情、清空输入、把焦点交给任务框。选哪个工作目录仍在装配面板里，
 * 因为那是一次运行的护栏，不该藏在一个按钮的副作用里。
 */
if (newChatBtn) {
  newChatBtn.addEventListener("click", () => {
    selectedRunId = null;
    selectedDesignTemplate = null;
    selectedDesignSample = null;
    workCatalogOpen = false;
    syncSidebarYield();
    designModeActive = workspaceFace === "work";
    writeHash(null, null);
    refreshRunListView();
    paintEmptyState();
    sidebar.classList.remove("narrow-hidden");
    mainPanel.classList.remove("narrow-full");
    taskInput.value = "";
    clearUploads();
    newRunError = null;
    syncComposer();
    taskInput.focus();
    announceStatus("已开始新对话，说要做什么");
  });
}

/**
 * 附件上传（V-34）。
 *
 * 文件落进工作目录下的 uploads/，服务端返回**相对工作目录的路径**——那正是
 * agent 的工具能直接用的形式。上传完把路径追加进任务描述，模型才知道东西在
 * 哪；否则文件躺在磁盘上而它无从得知。
 *
 * 配了视觉模型时，图片可以直接让 describe_image 去看；没配的话上传仍然有用
 * （bash / read_file 处理文本与数据文件），只是看不了图。
 */
const uploaded = [];
/** 本稿的附件序号（A 簇：编号供按位置引用）。提交清稿时归零——编号是**每稿**的。 */
let attachSeq = 0;
const composerCompose = document.getElementById("composer-compose");
const composerMedia = document.getElementById("composer-media");

/** 在光标处插入一段文本并把光标推到插入内容之后（保持焦点）。 */
function insertAtCaret(el, text) {
  if (!el) return;
  const start = el.selectionStart ?? el.value.length;
  el.setRangeText(text, start, el.selectionEnd ?? start, "end");
  el.focus();
}

function renderUploads() {
  if (!uploadList) return;
  // 只把**已就绪**的图片挂进缩略图条：失败的还没有 attachNo，引用按钮
  // 会插出「Image #undefined」——Task 2 的引用路径假设条目已有编号。
  const images = uploaded.filter((u) => u.attachNo !== undefined && u.previewUrl && /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(u.path));
  if (composerMedia) {
    composerMedia.hidden = images.length === 0;
    composerMedia.innerHTML = images
      .map((u) => (
        `<button type="button" class="composer-media-preview" data-upload-cite="${u.attachNo}" ` +
        `title="插入引用 Image #${u.attachNo}" aria-label="插入 Image #${u.attachNo} 的引用">` +
        `<img src="${escapeHtml(u.previewUrl)}" alt="${escapeHtml(u.path)}" />` +
        `<span class="composer-media-no">${u.attachNo ?? ""}</span>` +
        `</button>`
      ))
      .join("");
  }
  composerCompose?.classList.toggle("composer-compose--media", images.length > 0);
  uploadList.hidden = uploaded.length === 0;
  uploadList.innerHTML = uploaded
    .map((u, i) => {
      const name = escapeHtml(u.path);
      // 图片说「Image #N」（用户正文里引用的就是这个词），非图说「附件 #N」。
      // 编号只在 attachNo 已存在时拼——上传中那会儿还没有编号，`?? ""` 会
      // 渲染出「Image #  0%」这种双空格怪样。门控照缩略图条那条
      // `attachNo !== undefined`（上传中/失败的条目压根不进缩略图）。
      const tag = u.attachNo !== undefined
        ? (u.previewUrl ? `Image #${u.attachNo}` : `附件 #${u.attachNo}`)
        : (u.previewUrl ? "图片" : "附件");
      // 非图附件**每个状态**都带类型图标（A4 的 chip 靠它认类型）；图片有缩略图，
      // 不需要。附：验收探针量的正是「有类型图标 + 有 附件 #N」同时成立。
      const icon = !u.previewUrl
        ? `<i class="ph ${attachmentIcon(u.path)}" aria-hidden="true"></i>`
        : "";
      if (u.status === "failed") {
        // 失败**说清原因**（文件过大 / 网络中断 / 已切走），并给一条出路
        // 超限是"文件本身不行"，重试解决不了——别给一个点了没反应的按钮
        // （预检会原样再拦一次、文案一字不变，用户会以为是自己点错了）。
        const canRetry = u.bytes <= UPLOAD_MAX_BYTES_CLIENT;
        const retryBtn = canRetry
          ? `<button type="button" class="btn btn--ghost upload-retry" data-upload-retry="${i}" ` +
            `title="重试" aria-label="重试上传 ${name}">重试</button>`
          : "";
        return `<li class="upload-item upload-item--failed">`
          + `${icon}<code>${name}</code> `
          + `<span class="upload-err">${escapeHtml(u.error ?? "上传失败")}</span> `
          + retryBtn
          + `<button type="button" class="btn btn--ghost upload-remove" data-upload-remove="${i}" `
          + `title="删除附件" aria-label="删除附件 ${name}">`
          + `<i class="ph ph-x" aria-hidden="true"></i></button></li>`;
      }
      if (u.status === "uploading") {
        return `<li class="upload-item"><span class="upload-no">${icon}${tag}</span> `
          + `<code>${name}</code> <span class="knob-hint">${u.progress}%</span></li>`;
      }
      const size = `<span class="knob-hint">${(u.bytes / 1024).toFixed(0)} KB</span>`;
      const previewBtn =
        `<button type="button" class="btn btn--ghost upload-preview" data-upload-preview="${i}" ` +
        `title="预览" aria-label="预览 ${name}">` +
        `<i class="ph ph-eye" aria-hidden="true"></i><span>预览</span></button>`;
      const removeBtn =
        `<button type="button" class="btn btn--ghost upload-remove" data-upload-remove="${i}" ` +
        `title="删除附件" aria-label="删除附件 ${name}">` +
        `<i class="ph ph-x" aria-hidden="true"></i></button>`;
      return `<li class="upload-item"><span class="upload-no">${icon}${tag}</span> <code>${name}</code> ${size} ${previewBtn}${removeBtn}</li>`;
    })
    .join("");
}

/**
 * 清单清空。合并之前这个数组**从来没被清过**——因为提交完页面重心就转走了，
 * 看不见。现在 composer 常驻底栏，不清的话上一次的附件清单会挂到下一次提交
 * 头上，一眼就能看出错。
 */
function clearUploads() {
  attachSeq = 0;
  if (uploaded.length === 0) return;
  for (const u of uploaded) {
    if (u.previewUrl) URL.revokeObjectURL(u.previewUrl);
  }
  uploaded.length = 0;
  renderUploads();
}

/**
 * 删除一个还没发出去的附件：清单移除 + 输入框里那行「附件：<path>」删掉 +
 * 盘上的文件删掉（DELETE /api/upload，服务端圈禁在白名单工作目录的 uploads/ 内）。
 *
 * 取舍：删除失败（例如文件已被某次提交用掉、或盘上已不在）时**只从清单移除、
 * 盘上保留**，并把情况说给用户——清单语义是"这次要附的东西"，盘上文件的
 * 去留不该让一次失败的删除把两边弄得不一致还说不出为什么。
 */
async function removeUploadedFile(index) {
  const u = uploaded[index];
  if (!u) return;
  uploaded.splice(index, 1);
  if (u.previewUrl) URL.revokeObjectURL(u.previewUrl);
  // 输入框里那条附件行一并删掉，模型才不会看到已删文件。
  // 用纯函数而不是内联过滤：格式有两种，两处各写一遍必然漂移。
  taskInput.value = stripAttachmentLine(taskInput.value, u.path);
  renderUploads();
  // 只有真正落过盘的条目才去删盘上的文件。
  // 失败/上传中的条目**从来没落过盘**，拿它的原始文件名去打 DELETE 只会得到一句
  // 「盘上文件保留」——而盘上本来就没有，那句话是假的（服务端也只许删 uploads/
  // 子目录内的文件，所以它必被拒）。落过盘的判据是**absolutePath 在不在**，
  // 不是 status==="done"：上传回来时用户已切走的那条会把 status 置成 failed，
  // 但文件**确实在原来的 uploads/** 里——按 status 判它永远删不掉，成静默孤儿
  // （切走分支把 info 也记进了 entry，absolutePath 在，这里能删到真文件）。
  // 清单与输入框在上面的 splice/strip 里已经清干净了，这里只是**别去删盘**。
  if (!u.absolutePath) {
    announceStatus(`已从清单移除 ${u.path}`);
    return;
  }
  try {
    const res = await fetch("/api/upload", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: u.absolutePath ?? u.path,
        ...(u.workdir ? { workdir: u.workdir } : {}),
      }),
    });
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      announceStatus(`已从清单移除，但盘上文件保留：${humanizeActionFailure("移除", res.status, b.error)}`);
    } else {
      announceStatus(`已删除附件 ${u.path}`);
    }
  } catch {
    announceStatus("已从清单移除；删除盘上文件失败（宿主不可达），文件保留");
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

/**
 * 客户端的上传上限。**与服务端 ui/server.ts:2598 的 UPLOAD_MAX_BYTES 同源**——
 * 这条预检只为了"别把 20MB 白传一遍再被拒"，真正的闸在服务端，一步都不能省。
 * 两个数漂移会造出"本地过了、服务端拒"这种最难解释的失败；有一条测试钉着它们相等。
 */
const UPLOAD_MAX_BYTES_CLIENT = 20_000_000;

/**
 * 传一个文件，回报进度。
 *
 * 用 XHR 而不是 fetch：**fetch 没有上传进度**（没有 upload 流）。整条链路
 * 只有这一处需要进度，所以只在这一处换掉，别的 fetch 一律不动。
 *
 * @param {File} file
 * @param {string|undefined} workdir
 * @param {(pct:number)=>void} onProgress
 */
function uploadOne(file, workdir, onProgress) {
  return new Promise((resolve, reject) => {
    void (async () => {
      let body;
      try {
        const buf = await file.arrayBuffer();
        // 大文件用 chunk 转 base64——一次性 apply 整个数组会爆调用栈
        let binary = "";
        const view = new Uint8Array(buf);
        for (let i = 0; i < view.length; i += 0x8000) {
          binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
        }
        body = JSON.stringify({
          name: file.name,
          data: btoa(binary),
          ...(workdir ? { workdir } : {}),
        });
      } catch (err) {
        reject(err);
        return;
      }
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/upload");
      xhr.setRequestHeader("Content-Type", "application/json");
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let parsed = null;
        try { parsed = JSON.parse(xhr.responseText); } catch { /* 非 JSON 就是失败 */ }
        if (xhr.status >= 200 && xhr.status < 300 && parsed) resolve(parsed);
        else reject(new Error(humanizeActionFailure("上传", xhr.status, parsed?.error)));
      };
      xhr.onerror = () => reject(new Error("网络中断（宿主不可达）"));
      xhr.onabort = () => reject(new Error("上传被中断"));
      xhr.send(body);
    })();
  });
}

/** 非图附件的类型图标（房子里的图标是 Phosphor，别用 unicode 图形）。 */
function attachmentIcon(path) {
  const ext = String(path).split(".").pop()?.toLowerCase() ?? "";
  if (["csv", "tsv"].includes(ext)) return "ph-chart-line";
  if (["xlsx", "xls"].includes(ext)) return "ph-table";
  if (ext === "pdf") return "ph-file-pdf";
  if (["zip", "tar", "gz", "7z"].includes(ext)) return "ph-file-zip";
  if (["md", "txt", "log"].includes(ext)) return "ph-file-text";
  return "ph-file";
}

/**
 * 传一条附件并落账。**首次上传与重试共用这一段**——
 * 序号分配、工作目录、at 快照、写输入框四处各算一遍是漂移的温床，
 * 而"重试"和"首次"除了入口以外**没有任何区别**。
 *
 * @param {{file: File, path: string, bytes: number, status: string, progress: number,
 *          error?: string, workdir?: string, attachNo?: number, autoCite?: boolean}} entry
 * @param {{at: {mode: string, runId: string|null}, targetWorkdir: string|undefined}} ctx
 */
async function uploadEntry(entry, ctx) {
  // 预检：别把 20MB 白传一遍再被服务端拒（服务端那一步仍然要跑，一步都不能省）
  if (entry.bytes > UPLOAD_MAX_BYTES_CLIENT) {
    entry.status = "failed";
    entry.error = `文件过大：${(entry.bytes / 1_000_000).toFixed(1)}MB 超过 ${(UPLOAD_MAX_BYTES_CLIENT / 1_000_000).toFixed(0)}MB 上限`;
    renderUploads();
    return;
  }
  try {
    const info = await uploadOne(entry.file, ctx.targetWorkdir, (pct) => {
      entry.progress = pct;
      renderUploads();
    });
    // 上传是 fire-and-forget 起手的。等它回来时用户可能已经切走了——
    // 那条路径属于另一个工作目录，写进现在的框里就是错配。
    if ((composerMode?.mode ?? "new") !== ctx.at.mode || (composerMode?.runId ?? null) !== ctx.at.runId) {
      // 文件**确实落过盘**（在原来的 uploads/ 里）——把 info 记进 entry
      // （path → uploads/…、absolutePath 有了），删附件那一下才真删得掉它。
      // 不记的话 absolutePath 一直是 undefined，removeUploadedFile 会按
      // 「没落过盘」跳过 DELETE，这文件就成了永远删不掉的静默孤儿。
      Object.assign(entry, info);
      entry.status = "failed";
      entry.error = `已上传到原来的工作目录（${info.path}），但你已经切换了对话——没有写进输入框`;
      renderUploads();
      return;
    }
    const attachNo = ++attachSeq;
    Object.assign(entry, info, { attachNo, status: "done", progress: 100 });
    // ★ 顺序不许反：**先插引用、再追加传输行**。
    // 反过来先赋值 `.value` 会把光标推到文末，insertAtCaret 就变成"插在全文末尾"。
    // ★ 焦点守卫也不许丢：输入框没焦点时 selectionStart 是 0，插进去会跑到全文最前面。
    // 这两条是 Task 2 的 fix round 2 挣来的（review 的 Minor 1），**本任务重写这段时
    // 必须原样保留**——计划正文写下时它们还不存在，故此处标注。
    // 单张才自动插引用；批量只给编号缩略图（A2 的设计）。autoCite 在建条目时定，
    // 因为"这一次传了几张"是那一次的信息，重试时不该重新判断。
    if (entry.autoCite && document.activeElement === taskInput) {
      insertAtCaret(taskInput, `Image #${attachNo} `);
    }
    // 把路径写进任务描述——模型只有看到路径才知道文件存在。
    // 带上编号：用户正文里写的「Image #2」才与某一条路径对得上。
    const line = `附件 #${attachNo}：${info.path}`;
    taskInput.value = taskInput.value ? `${taskInput.value}\n${line}` : line;
  } catch (err) {
    // 失败**留在清单里**带原因与重试。从前是 showSubmitError 后 continue——
    // 文件从清单里消失，用户只看到一句会飘走的错误，还得重新选一次文件。
    entry.status = "failed";
    entry.error = err?.message ?? "未知错误";
  }
  entry.autoCite = false;
  renderUploads();
}

async function uploadFiles(files) {
  showSubmitError(null);
  /**
   * 附件落在**哪个工作目录**取决于这次提交去哪儿。
   * 已打开的对话用那场会话绑定的路径；新建才用输入栏下拉。
   */
  const ctx = {
    at: { mode: composerMode?.mode ?? "new", runId: composerMode?.runId ?? null },
    targetWorkdir: composerMode?.workdirLocked
      ? (composerMode.workdir ?? workdirSelect?.value)
      : workdirSelect?.value,
  };
  // 先把每一条挂进清单（status="uploading"），用户立刻看得见"它在动"。
  // 从前是上传成功才 push——一个 20MB 的文件在传完之前，界面上什么都没有。
  const pending = files.map((file) => {
    const entry = {
      file,
      path: file.name,
      bytes: file.size,
      status: "uploading",
      progress: 0,
      workdir: ctx.targetWorkdir ?? undefined,
      previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : null,
      autoCite: files.length === 1 && file.type.startsWith("image/"),
    };
    uploaded.push(entry);
    return entry;
  });
  renderUploads();
  for (const entry of pending) await uploadEntry(entry, ctx);
}

/**
 * 重试一条失败的上传。数据还在内存里（`entry.file`），不必让用户重新选文件。
 * 传回**这条原本落在的那个工作目录**，不是当前下拉的值——它就是在那儿失败的。
 */
async function retryUpload(index) {
  const entry = uploaded[index];
  if (!entry?.file || entry.status === "uploading") return;
  entry.status = "uploading";
  entry.progress = 0;
  entry.error = undefined;
  renderUploads();
  await uploadEntry(entry, {
    at: { mode: composerMode?.mode ?? "new", runId: composerMode?.runId ?? null },
    targetWorkdir: entry.workdir,
  });
}

if (fileUpload) {
  fileUpload.addEventListener("change", () => {
    if (fileUpload.files?.length) void uploadFiles([...fileUpload.files]);
    fileUpload.value = "";
  });
}

// ---- 文件预览停靠面板 + 拖拽/粘贴上传（V-35，T10 升级为停靠形态）----
// 会话内打开文件一律走产物画布（右侧统一预览）。覆盖层只留给还没开对话时
// 看一眼刚上传的附件；渲染主体仍是 artifact-canvas 的 renderPreviewBody。
let filePreviewApi = /** @type {null|{ open:(o:{path:string,url:string})=>boolean, close:()=>void, isOpen:()=>boolean, isExpanded:()=>boolean, setExpanded:(b:boolean)=>void, element:HTMLElement }} */ (null);
try {
  const filePreviewHost = {
    onAnnounce: (msg) => announceStatus(msg),
  };
  // Phase 3 Wave 4-B：优先挂载 React 19 + CSS Modules 文件预览面板；未执行 ui:build 时无感回退旧版。
  const fpIslandsUrl = "/web/islands.js";
  Promise.all([import(/* @vite-ignore */ fpIslandsUrl), import("/features/artifact-canvas.js")])
    .then(([islands, canvasMod]) => {
      filePreviewApi = islands.initFilePreviewIsland(filePreviewHost, canvasMod);
    })
    .catch(() => {
      filePreviewApi = initFilePreview(filePreviewHost);
    });
} catch { /* 文件预览是增强项，初始化失败静默降级 */ }

/** 附件清单的「预览」：上传响应里的 absolutePath 直接做取件路径（白名单内的绝对路径） */
function previewUploadedFile(u) {
  if (!u) return;
  // 已在会话里：跟产物同一只右侧画布。还没开对话时才用覆盖层看一眼附件。
  if (selectedRunId && (u.path || u.absolutePath)) {
    openArtifactByPath(selectedRunId, u.path || u.absolutePath);
    return;
  }
  if (!filePreviewApi) return;
  const url = buildFilePreviewUrl({ path: u.absolutePath ?? u.path });
  filePreviewApi.open({ path: u.path, url });
}

/**
 * 对话正文里本地路径：一律进右侧画布（与产物卡同一只坞）。
 */
function previewLocalPath(runId, path) {
  openArtifactByPath(runId, path);
}

// 附件清单的预览/删除按钮（清单每次重画，逐个绑会漏也会重——事件委托）
if (uploadList) {
  uploadList.addEventListener("click", (e) => {
    const removeBtn = e.target instanceof Element ? e.target.closest("[data-upload-remove]") : null;
    if (removeBtn) {
      void removeUploadedFile(Number(removeBtn.getAttribute("data-upload-remove")));
      return;
    }
    const retryBtn = e.target instanceof Element ? e.target.closest("[data-upload-retry]") : null;
    if (retryBtn) { void retryUpload(Number(retryBtn.getAttribute("data-upload-retry"))); return; }
    const btn = e.target instanceof Element ? e.target.closest("[data-upload-preview]") : null;
    if (!btn) return;
    const u = uploaded[Number(btn.getAttribute("data-upload-preview"))];
    if (u) previewUploadedFile(u);
  });
}

// 点缩略图把「Image #N」插到光标处——A 簇的编号引用就靠这一下
composerMedia?.addEventListener("click", (e) => {
  const btn = e.target instanceof Element ? e.target.closest("[data-upload-cite]") : null;
  if (!btn) return;
  insertAtCaret(taskInput, `Image #${btn.getAttribute("data-upload-cite")} `);
});

// 拖拽/粘贴：只有真文件才接管上传；纯文本拖拽/粘贴还给浏览器默认行为。
// 拖拽落哪个工作目录、粘贴怎么命名——判定分别在 uploadFiles 与
// features/file-preview.js 里，这里只接线。
if (submitForm) {
  try {
    initFileIntake({
      zone: submitForm,
      input: taskInput,
      onFiles: (files) => void uploadFiles(files),
      onAnnounce: (msg) => announceStatus(msg),
    });
  } catch { /* 拖拽/粘贴上传是增强项 */ }
}

// ---- 目录选择器浮层（V-29 运行时扩展）----
// 自定义菜单末项「＋ 添加目录…」打开浮层；加成功后重建选项并选中新目录。
// 浮层不进 hash 路由——它是瞬态的，刷新不该恢复。
let workdirPickerApi = /** @type {null|{ open:(p?:string|null)=>void, close:()=>void, isOpen:()=>boolean }} */ (null);
const workdirCombobox = document.getElementById("workdir-combobox");
if (workdirSelect) {
  try {
    workdirPickerApi = initWorkdirPicker({
      onAnnounce: (msg) => announceStatus(msg),
      onAdded: (path, payload) => {
        // 服务端应答带着最新合法集合；以它为准重建下拉并选中新目录
        const list = Array.isArray(payload?.workdirs) ? payload.workdirs : [path];
        if (harnessSnapshot) harnessSnapshot.availableWorkdirs = list;
        lastWorkdirFaceSig = "";
        paintWorkdirsForFace(list);
        const extras = getWorkdirSelection(workdirSelect).extras;
        const visible = workdirListForFace(list);
        if (path && visible.some((d) => sameWorkdirPath(d, path))) {
          applyWorkdirSelection(workdirSelect, visible, {
            primary: path,
            extras,
          });
        }
        writePrefString(PREF_WORKDIR, path);
        writePrefJson(PREF_WORKDIR_EXTRAS, extras);
        syncProjectSelectToWorkdir();
        workdirComboboxApi?.paint();
        void workspaceGitChipApi?.refresh();
      },
    });
    if (workdirCombobox) {
      workdirComboboxApi = initWorkdirCombobox(workdirCombobox, {
        onAddRequest: () => workdirPickerApi?.open(workdirSelect.value || null),
        onChange: (sel) => {
          writePrefString(PREF_WORKDIR, sel.primary);
          writePrefJson(PREF_WORKDIR_EXTRAS, sel.extras);
          syncProjectSelectToWorkdir();
          syncComposer();
          refreshRunListView();
          void workspaceGitChipApi?.refresh();
          void refreshGateChip();
          void refreshCiteCandidates();
          refreshWorkdirDependents();
          selectedCiteIds = [];
          paintCiteChips();
          hideCitePicker();
        },
      });
    }
    const gitChip = document.getElementById("workspace-git-chip");
    if (gitChip) {
      const gitChipHost = {
        getWorkdir: () => {
          const info = selectedRunId ? runs.find((r) => r.runId === selectedRunId) : null;
          if (info?.workdir) return info.workdir;
          if (!workdirSelect) return "";
          return getWorkdirSelection(workdirSelect).primary || workdirSelect.value || "";
        },
        getMcp: () => harnessSnapshot?.mcp ?? null,
        onAnnounce: (msg) => announceStatus(msg),
      };
      const refreshAfterGitInit = () => {
        void workspaceGitChipApi?.refresh()?.then(() => refreshGithubPrReady().then(() => {
          if (mainPanel.classList.contains("is-welcome")) paintEmptyState();
        }));
      };
      // Phase 3 Wave 3-C：优先挂载 React 19 + CSS Modules 分支/PR 芯片；未执行 ui:build 时无感回退旧版。
      const gitIslandsUrl = "/web/islands.js";
      Promise.all([
        import(/* @vite-ignore */ gitIslandsUrl),
        import("/features/workspace-git.js"),
        import("/features/github-pr.js"),
      ])
        .then(([islands, gitMod, prMod]) => {
          workspaceGitChipApi = islands.initWorkspaceGitChipIsland(gitChip, gitChipHost, {
            ...gitMod,
            ...prMod,
          });
          refreshAfterGitInit();
        })
        .catch(() => {
          workspaceGitChipApi = initWorkspaceGitChip(gitChip, gitChipHost);
          refreshAfterGitInit();
        });
    }
  } catch { /* 目录选择器是增强项，初始化失败静默降级 */ }
}

/**
 * T19 补两条高频命令：**面板里此前真正缺的就这两条**。
 *
 * 复核过一遍：计划点名的六条里，「打开设置」「停止当前运行」「跳运行指挥中心」
 * 「查看记忆面板」四条早就在（open-settings / stop-run / open-board /
 * view-memory），缺的是「切换工作目录」与「切换 Work/Code 脸」。
 * 审视报告说的"只有 4 条"是**排序问题**（5 条主题挤在外部命令之前、列表限高
 * 滚动），已在 command-palette.js 用 PALETTE_PRIORITY 把主题压到最后。
 */
import("/features/command-palette.js").then((palette) => {
  palette.registerPaletteCommand({
    id: "switch-workdir",
    label: "切换工作目录",
    hint: "展开目录菜单，改这次写到哪个文件夹",
    icon: "ph-folder",
    keywords: ["workdir", "cwd", "gongzuomulu", "目录", "文件夹", "folder", "路径"],
    priority: palette.PALETTE_PRIORITY.action,
    run: () => {
      if (workdirComboboxApi) {
        workdirComboboxApi.open();
        announceStatus("已展开工作目录菜单");
        return;
      }
      // 没有自定义菜单（窄档/降级）时退回原生 select 的焦点，别静默无反应
      if (workdirSelect) {
        workdirSelect.focus();
        announceStatus("已聚焦工作目录选择");
        return;
      }
      workdirPickerApi?.open(null);
    },
  });
  palette.registerPaletteCommand({
    id: "toggle-workspace-face",
    label: "切换 Work / Code 脸",
    hint: "在两种门面之间来回切（各自记住自己的工作目录）",
    icon: "ph-arrows-left-right",
    keywords: ["face", "work", "code", "qiehuan", "门面", "切脸", "工作台"],
    priority: palette.PALETTE_PRIORITY.action,
    run: () => {
      const next = workspaceFace === "work" ? "code" : "work";
      applyWorkspaceFace(next);
      announceStatus(next === "work" ? "已切到 Work 脸" : "已切到 Code 脸");
    },
  });
}).catch(() => { /* 命令面板注册失败不影响这两个入口本体 */ });

try {
  const fileTreeMount = document.getElementById("workspace-file-tree");
  if (fileTreeMount) {
    const fileTreeHost = {
      mount: fileTreeMount,
      getWorkdir: () => currentWorkdir(),
      isContextReady: () => harnessSettled,
      // 内容驱动（二轮走查）：根层条目数上报——null=未知；≥1 才让右列按意图自动开
      onEntriesChanged: (count) => {
        railTreeEntryCount = count;
        paintRightRail();
      },
      onPreview: (path) => {
        const wd = currentWorkdir();
        if (!path || !wd) return;
        if (selectedRunId) {
          openArtifactByPath(selectedRunId, path);
          return;
        }
        filePreviewApi?.open({
          path,
          url: buildFilePreviewUrl({ path, workdir: wd }),
        });
      },
      onCite: (path, kind) => insertWorkspaceFileMention(path, kind),
      onAnnounce: (msg) => announceStatus(msg),
    };
    // Phase 3 Wave 3-B：优先挂载 React 19 + CSS Modules 工作区文件树；未执行 ui:build 时无感回退旧版。
    const fileTreeIslandsUrl = "/web/islands.js";
    Promise.all([import(/* @vite-ignore */ fileTreeIslandsUrl), import("/features/file-tree.js")])
      .then(([islands, ftMod]) => {
        fileTreeApi = islands.initFileTreeIsland(fileTreeHost, ftMod);
        refreshWorkdirDependents();
      })
      .catch(() => {
        fileTreeApi = initFileTree(fileTreeHost);
        refreshWorkdirDependents();
      });
  }
} catch { /* 文件树是增强项，初始化失败静默降级 */ }

// ---- P1 右列空间契约 ----
/**
 * 右列是唯一 owner：文件树与预览坞都是它的面板。
 *
 * 这里只做三件事：读一份记忆 → 把 railPolicy 算出来的结果落在 data-* 与 CSS 变量上
 * → 在用户动作（切面板/收起/拖宽）后写回记忆。**没有断点常量**：边界由
 * railPolicy 按预算算（见 core/rail-policy.js 与 spec §4.1.3）。
 *
 * 顺带解掉两个老问题：文件树此前零 @media（永远不响应），预览坞另有一套 900 断点。
 *
 * 写成自包含（不闭包任何后声明的模块变量）：侧栏初始化在本文件很靠前的位置就会
 * 调用它，若闭包了后面声明的 const 会撞 TDZ。
 */
function railElement() {
  return document.getElementById("right-rail");
}

/** 左栏占用：收起了就是 0，否则量真宽度（不硬编码 280，主题/缩放下会变） */
function railSidebarWidth() {
  const el = document.querySelector(".sidebar");
  if (sidebarIsHidden() || !el) return 0;
  return Math.round(el.getBoundingClientRect?.().width ?? 0);
}

/** 手动关：收偏好 + 清会话标记（窄档 sheet 三路关闭共用）。 */
function railClose() {
  railOpenedThisSession = false;
  saveRailPref({ collapsed: true });
}

/** 手动开：清收起偏好 + 记会话标记（把手/细条展开键/切面板共用）。 */
function railOpen() {
  railOpenedThisSession = true;
  saveRailPref({ collapsed: false });
}

/**
 * 坞里有没有可见内容。
 *
 * `railHasContent` 的另一半——单独提出来是因为 `railPolicy` 也要它：
 * split 档下"坞里没内容"就该让树吃满整列（否则坞一收起，那条预览列
 * 会留下一道空缝，而「收起预览」键的效果就看不见了）。
 * **一条判据一处写**：railHasContent 也走它，两处不许各写一份。
 */
function railPreviewHasContent() {
  const host = document.getElementById("right-rail-preview");
  if (!host) return false;
  return [...host.children].some((el) => !el.hidden);
}

/** 右列有没有可看的内容：树非空 ∪ 预览坞里有可见内容。 */
function railHasContent() {
  if (railTreeEntryCount !== null && railTreeEntryCount > 0) return true;
  return railPreviewHasContent();
}

/** 当前该不该显示：纯函数 railVisibility 的宿主适配层（上下文/内容/档位在这拼）。 */
function railVisibilityNow() {
  const pref = readRailPref(window.localStorage);
  const mode = railPolicy({
    viewportWidth: window.innerWidth,
    sidebarWidth: railSidebarWidth(),
    preferredFraction: pref.fraction,
    surface: pref.surface,
    collapsed: false,
    hasPreviewContent: railPreviewHasContent(),
  }).mode;
  const context = document.getElementById("main-panel")?.classList.contains("is-welcome")
    ? "welcome"
    : "conversation";
  return {
    pref,
    mode,
    context,
    vis: railVisibility({
      context,
      hasContent: railHasContent(),
      mode,
      userCollapsed: pref.collapsed,
      userOpenNow: railOpenedThisSession,
    }),
  };
}

/** 把算出来的契约落在 DOM 上。纯应用，不含判断。 */
function paintRightRail() {
  const rail = railElement();
  if (!rail) return;
  const { pref, context, vis } = railVisibilityNow();
  const p = railPolicy({
    viewportWidth: window.innerWidth,
    sidebarWidth: railSidebarWidth(),
    preferredFraction: pref.fraction,
    surface: pref.surface,
    collapsed: vis.collapsed, // 显示层收起态由内容驱动；pref.collapsed 仍是用户意图
    hasPreviewContent: railPreviewHasContent(),
  });
  rail.dataset.mode = p.mode;
  rail.dataset.layout = p.layout;
  rail.dataset.surface = pref.surface;
  rail.dataset.collapsed = String(p.collapsed);
  // 浮层的遮罩：floating 且打开时可见（点它 = railClose，见 bindRightRail）；
  // docked 占位列，没有遮罩。
  const railScrim = document.getElementById("right-rail-scrim");
  if (railScrim) railScrim.hidden = !(p.layout === "floating" && !p.collapsed);
  // 窄档把手：0 宽收起时全站唯一的重开入口（此前收起即断头路，走查实锤）。
  // 欢迎页的收起也收成 0 宽（styles.css：细条不占位才不会把中栏推离输入框的轴）——
  // 所以它同样要靠这把手上车。
  const railHandle = document.getElementById("right-rail-handle");
  if (railHandle) {
    railHandle.hidden = !(p.collapsed && (p.mode === "overlay" || context === "welcome"));
    railHandle.classList.toggle("right-rail-handle--badge", vis.badge);
  }
  rail.style.setProperty("--rail-width", `${p.railWidth}px`);
  /**
   * 「放大」的左伸量（走查 UX-B3）：坞挂在右列里，`position:absolute; inset:0`
   * 的最近定位祖先是右列——于是"放大"只填满右列自己（实测 239px，对话纹丝不动），
   * 而 CSS 注释与产品语义都写着"盖满整个主区"。要盖主区就得向左伸过对话列：
   * 两种档位右列都贴主区右缘，左伸量 = -(主区宽 - 右列宽)。
   */
  const availableWidth = Math.max(0, window.innerWidth - railSidebarWidth());
  rail.style.setProperty(
    "--rail-expand-inset",
    `${-Math.max(0, availableWidth - p.railWidth)}px`,
  );
  /**
   * 浮层让出**对话头部那条**（计划 4 · T5 修复轮）。
   *
   * 实测缺陷：`.right-rail[data-layout="floating"]` 原本 `top: 0` 起，浮满右半条，
   * 把对话头部那排召出钮整个盖住（1100 档每只键的 elementFromPoint 命中的都是
   * `div#right-rail`，page.click 超时）⇒ 窄档下「再点同一个键」点不到，
   * 与设计稿 §5 的四条关闭路径冲突。让位量 = 头部固定条（`.back-bar`，sticky）
   * 的下沿——它是 `var(--space-lg)` + 内容高，随字号/脸/窗口变 ⇒ **实测**，
   * 不写死数值（同 railSidebarWidth() 的做法）。
   * 相对 `#center-row` 量：浮层的包含块是它，而视口坐标里它未必从 y=0 起。
   * 占宽列是 flex 兄弟、与头部不重叠 ⇒ 那里写 0（.back-bar 的边框盒高与滚动
   * 位置无关，所以量一次长期有效）。
   */
  const headBar = document.querySelector("#main-area > .back-bar");
  const rowTop = document.getElementById("center-row")?.getBoundingClientRect().top ?? 0;
  const floatTop = (p.layout === "floating" && headBar)
    ? Math.max(0, Math.round(headBar.getBoundingClientRect().bottom - rowTop))
    : 0;
  rail.style.setProperty("--rail-float-top", `${floatTop}px`);
  // 对话地板设在 #center-row 上——**不能设在 rail 上**：rail 与 #main-area 是兄弟，
  // CSS 变量只向下继承，横向传不过去（第一版就错在这里，活页量出 computed=0px）。
  // 值取 CENTER_MIN_PX（地板本身，不是对话的实际宽）：只有 docked 从对话拿宽，
  // 才需要地板；floating 浮层不占位，地板撤掉。
  document.getElementById("center-row")?.style.setProperty(
    "--center-min",
    p.layout === "docked" ? `${CENTER_MIN_PX}px` : "0px",
  );
  // 召出钮在对话头部（app.js 的 .back-bar），不在 rail 子树里——必须从 document 找；
  // 「更多」不参与一次一只的互斥。
  for (const btn of document.querySelectorAll(".rail-surface-btn")) {
    if (btn.dataset.railSurface === "more") continue;
    btn.setAttribute("aria-pressed", String(btn.dataset.railSurface === pref.surface));
  }
  const btn = rail.querySelector("#right-rail-collapse");
  if (btn) {
    btn.setAttribute("aria-expanded", String(!p.collapsed));
    const label = p.collapsed ? "展开右列" : "收起右列";
    btn.setAttribute("aria-label", label);
    btn.setAttribute("title", label);
    // 细条上的角标：宽档手动收起后有新内容，提示"里面有东西"
    btn.classList.toggle("right-rail-badge", vis.badge);
  }
  // 可聚焦的 separator 是 window splitter：必须报当前值，否则 axe 判 critical。
  // 顺带让读屏用户听得到宽度（键盘 ±2% 改的就是它）。
  const dragEl = rail.querySelector("#right-rail-drag");
  if (dragEl) {
    dragEl.setAttribute("aria-valuenow", String(Math.round(pref.fraction * 100)));
    dragEl.setAttribute("aria-valuetext", `右列占主区 ${Math.round(pref.fraction * 100)}%`);
  }
}

/** 合并一份补丁进记忆并重绘。 */
function saveRailPref(patch) {
  const pref = readRailPref(window.localStorage);
  writeRailPref(window.localStorage, { ...pref, ...patch });
  paintRightRail();
}

/** 切到某个面。浮层（floating）下切面等于把抽屉拉出来（也算用户手动打开）。 */
function showRailSurface({ surface }) {
  railOpenedThisSession = true;
  saveRailPref({ surface, collapsed: false });
}

(function bindRightRail() {
  const rail = railElement();
  if (!rail) return;
  const pref0 = readRailPref(window.localStorage);
  rail.dataset.surface = pref0.surface;

  rail.addEventListener("click", (event) => {
    // 收起/展开（走查 UX-B2：此前这个键没有任何处理器，点了字节级零变化）。
    // 两档里语义不同（side 收成细条 / overlay 抽屉关着），由 railPolicy 解释。
    const collapseBtn = event.target.closest?.("#right-rail-collapse");
    if (collapseBtn) {
      // 开没开由内容驱动判（不是 pref.collapsed）：欢迎页/无内容时 pref 与显示层是两回事
      if (railVisibilityNow().vis.collapsed) railOpen();
      else railClose();
      return;
    }
  });

  // 召出钮行挂在对话头部的 .back-bar（app.js 拼的），在 rail 子树之外——
  // 委托必须挂在 #main-panel 上（覆盖头部与右列整片；任务 4 的 Q11）。
  const surfaceHost = document.getElementById("main-panel");
  surfaceHost?.addEventListener("click", (event) => {
    const item = event.target.closest?.(".rail-more-item");
    if (item) {
      closeRailMoreMenu();
      showRailSurface({ surface: item.dataset.railSurface });
      return;
    }
    const moreBtn = event.target.closest?.("#rail-surface-more");
    if (moreBtn) {
      toggleRailMoreMenu();
      return;
    }
    const btn = event.target.closest?.("[data-rail-surface]");
    if (!btn || btn.dataset.railSurface === "more") return;
    // 先关「更多」菜单再切面：不然点「预览」后菜单还悬在换了面的头上
    closeRailMoreMenu();
    const surface = btn.dataset.railSurface;
    if (surface === "terminal") {
      // 占位：宿主没有交互式终端端点。给话而不是 disabled——disabled 读屏会跳过。
      announceStatus("终端还没接——宿主没有交互式终端端点");
      return;
    }
    // 同键开/关：点的就是当前显示的那只面、且列开着 ⇒ 收起；异键（或同键
    // 但列收着）⇒ 开/换面——同一个键既能开也能关（计划 4 · T4 的承重交互）。
    // vis.collapsed 是显示层（内容驱动），pref.surface 是「当前面」——判据必须
    // 读当前面，不能是常量、也不能只看 collapsed。
    const now = railVisibilityNow();
    if (!now.vis.collapsed && now.pref.surface === surface) {
      railClose();
      return;
    }
    showRailSurface({ surface });
    // 走查 UX-B4/E14：坞收起后浮出钮不再占窗口右上角（与收起键打架），
    // 由「预览」钮广播唤回——坞只在真有内容时响应。
    if (surface === "preview") {
      document.dispatchEvent(new CustomEvent("preview:reveal"));
    }
    // T7：点「改动」钮唤回面板内容（事件流可能已把内容带旧，重画补一次）
    if (surface === "review") {
      document.dispatchEvent(new CustomEvent("review:reveal"));
    }
  });

  // 「更多」菜单：照 workspace-git 的 house 模式（原生 div + hidden +
  // 点外 mousedown 关闭 + Esc 关闭并还焦给触发钮）。
  function toggleRailMoreMenu() {
    const menu = document.getElementById("rail-more-menu");
    const trigger = document.getElementById("rail-surface-more");
    if (!menu || !trigger) return;
    menu.hidden = !menu.hidden;
    trigger.setAttribute("aria-expanded", String(!menu.hidden));
  }
  function closeRailMoreMenu() {
    const menu = document.getElementById("rail-more-menu");
    const trigger = document.getElementById("rail-surface-more");
    if (!menu) return;
    menu.hidden = true;
    trigger?.setAttribute("aria-expanded", "false");
  }
  document.addEventListener("mousedown", (event) => {
    const menu = document.getElementById("rail-more-menu");
    if (!menu || menu.hidden) return;
    const bar = document.querySelector(".rail-surface-bar");
    if (bar && bar.contains(event.target)) return;
    closeRailMoreMenu();
  });
  // ★ 菜单的 Esc 必须是 stopImmediatePropagation，不是 stopPropagation：右列还有一条
  //   Esc handler 也挂在 document 上（同节点）。普通 stopPropagation 拦不住同节点的
  //   监听器，两层会一起关（jsdom 实测：两个 handler 都开火）。菜单开着时 Esc 只关
  //   菜单这一层；菜单关掉后这里早退，这个键归还给右列那条。
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const menu = document.getElementById("rail-more-menu");
    if (!menu || menu.hidden) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeRailMoreMenu();
    document.getElementById("rail-surface-more")?.focus();
  });

  // 坞（产物画布 / 文件预览）打开时把自己"抬"到前台：右列切到预览面。
  // 宽档按用户意图自动开；窄档永不自动展开（只更新角标）——不再强写偏好（R3）。
  rail.addEventListener("preview:open", () => {
    if (!railVisibilityNow().vis.collapsed) saveRailPref({ surface: "preview" });
    else paintRightRail();
  });

  /**
   * 坞里的**内容可见性**变了（开 / 收起 / 展开 / 关闭）→ 右列显示层要重算。
   *
   * `railHasContent()` 看「树非空 ∪ 坞里有可见内容」，而收起**不经过右列的
   * 任何交互**，不接这一条，内容驱动的收起态就不会重画——表现就是"点了收起，
   * 那条缝纹丝不动，跟没作用一样"。
   *
   * 与上面那条分开：`preview:open` 管的是"切右列面板"，这条只管"重算"。
   */
  rail.addEventListener("preview:content", () => paintRightRail());

  // 窄档 sheet 的另外两条关闭路径（遮罩点外 / Esc）。把手是 0 宽收起态唯一的重开入口。
  document.getElementById("right-rail-scrim")?.addEventListener("click", () => railClose());
  document.getElementById("right-rail-handle")?.addEventListener("click", () => railOpen());
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const current = railElement();
    if (!current || current.dataset.layout !== "floating" || current.dataset.collapsed === "true") return;
    railClose();
  });

  const drag = rail.querySelector("#right-rail-drag");
  // 拖宽：宽度归右列管（坞自己那套在同宿主下已让位，见 preview-dock.js 的 railHosted）
  drag?.addEventListener("mousedown", (event) => {
    if (readRailPref(window.localStorage).collapsed) return;
    event.preventDefault();
    const available = Math.max(0, window.innerWidth - railSidebarWidth());
    if (available <= 0) return;
    const startX = event.clientX;
    const startWidth = Math.round(rail.getBoundingClientRect().width);
    let fraction = readRailPref(window.localStorage).fraction;
    rail.classList.add("right-rail--dragging");
    const onMove = (ev) => {
      fraction = clampRailFraction((startWidth + (startX - ev.clientX)) / available);
      rail.style.setProperty("--rail-width", `${Math.round(available * fraction)}px`);
    };
    const onUp = () => {
      rail.classList.remove("right-rail--dragging");
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onUp);
      saveRailPref({ fraction });
    };
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onUp);
  });
  // 键盘也能调：聚焦柄之后左右箭头各 ±2%
  drag?.addEventListener("keydown", (event) => {
    const step = event.key === "ArrowLeft" ? 0.02 : event.key === "ArrowRight" ? -0.02 : 0;
    if (!step) return;
    event.preventDefault();
    saveRailPref({ fraction: clampRailFraction(readRailPref(window.localStorage).fraction + step), collapsed: false });
  });

  paintRightRail();
  /**
   * 一帧一次的重绘（拖窗口时每帧都会触发 resize）。
   *
   * **不能只用 `if (raf) return` 防抖**：rAF 在隐藏标签页 / 被遮挡时不触发
   * （本项目踩过同族一次：后台标签页里 rAF 停摆、界面永不更新），那次排队的
   * 回调永不落地，`raf` 就永远是"忙"——此后所有 resize 都被静默吞掉。
   * 2026-09-18 活页实测：面板被遮挡一次后，连派发合成 resize 都唤不醒重绘。
   * 兜底：排队超过 200ms 就重排（正常情况下一帧 ≈16ms，不会走到这条）。
   */
  let raf = 0;
  let rafAt = 0;
  const repaintNow = () => {
    syncSidebarYield();
    paintRightRail();
  };
  window.addEventListener("resize", () => {
    // 隐藏页（窗格被遮挡/标签页切走）rAF 不落地：别把活排进一个排不空的队列，
    // 直接算。2026-09-18 活页实测：面板一被遮挡，旧写法此后吞掉所有 resize。
    if (document.hidden) {
      repaintNow();
      return;
    }
    const now = performance.now();
    if (raf && now - rafAt < 200) return;
    rafAt = now;
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      raf = 0;
      repaintNow();
    });
  });
  // 从隐藏回到可见：把隐藏期间错过的重绘补上（同一族：rAF 停摆期间的 resize 全积压）
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) repaintNow();
  });
})();

if (projectSelect) {
  projectSelect.addEventListener("change", () => {
    if (projectSelect.value === PROJECT_ADD_VALUE) {
      void createProjectFromComposer();
      return;
    }
    const chosen = selectedComposerProject();
    if (chosen) {
      writePrefString(PREF_PROJECT, chosen.id);
      applyProjectMembership(chosen);
    } else {
      clearPrefString(PREF_PROJECT);
    }
    syncComposer();
    refreshRunListView();
    if (schedulesApi?.isOpen?.()) void schedulesApi.refresh();
  });
}

const budgetExtendBtn = /** @type {HTMLButtonElement|null} */ (document.getElementById("budget-extend-btn"));
if (budgetExtendBtn) {
  budgetExtendBtn.addEventListener("click", async () => {
    const runId = selectedRunId;
    if (!runId) return;
    budgetExtendBtn.disabled = true;
    showSubmitError(null);
    try {
      const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/extend-budget`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        showSubmitError(humanizeActionFailure("追加预算", res.status, body.error));
        return;
      }
      followUpErrors.delete(runId);
      // 刷新列表里的 canContinue / continuationBlockReason
      await loadRuns?.();
      syncComposer();
      announceStatus(
        body.after?.maxTokens
          ? `已追加预算：上限现为 ${body.after.maxTokens.toLocaleString()} tokens，可以继续对话`
          : "已追加预算，可以继续对话",
      );
    } catch (err) {
      showSubmitError(`追加预算失败：${err.message ?? "未知错误"}`);
    } finally {
      budgetExtendBtn.disabled = false;
    }
  });
}

// ---- 主题选择（V-20）----
// 主题超过三项后，单按钮盲循环已经无法预判“下一次会变成什么”。改成显式菜单：
// 用户先看名称与用途再选；选择仍写入 localStorage，并由 head 脚本首帧恢复。
const THEME_KEY = "agent-ui-theme";
const THEME_META = {
  auto: { label: "跟随系统", icon: "ph-circle-half" },
  light: { label: "暖纸", icon: "ph-sun" },
  dark: { label: "暖炭", icon: "ph-moon" },
  graphite: { label: "石墨", icon: "ph-stack" },
  contrast: { label: "高对比", icon: "ph-circle-half-tilt" },
};

function currentTheme() {
  const explicit = document.documentElement.getAttribute("data-theme");
  return explicit && THEME_META[explicit] ? explicit : "auto";
}

function applyTheme(next) {
  const theme = THEME_META[next] ? next : "auto";
  if (theme === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
  try {
    if (theme === "auto") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, theme);
  } catch { /* 隐私模式下写入可能抛错，主题仍在本次会话内生效 */ }
  if (themeToggle) {
    const icon = themeToggle.querySelector("i");
    if (icon) icon.className = `ph ${THEME_META[theme].icon}`;
    themeToggle.setAttribute("aria-label", `选择配色主题（当前：${THEME_META[theme].label}）`);
  }
  for (const choice of themeChoices) {
    choice.setAttribute("aria-checked", String(choice.getAttribute("data-theme-choice") === theme));
  }
  // 设置视图若开着，主题 radio 跟着刷新（主题也可从侧栏菜单/命令面板改）
  settingsApi?.refresh?.();
}

function setThemeMenuOpen(open, focusSelected = false) {
  if (!themeMenu || !themeToggle) return;
  themeMenu.hidden = !open;
  themeToggle.setAttribute("aria-expanded", String(open));
  if (open && focusSelected) {
    const selected = /** @type {HTMLElement|null} */ (themeMenu.querySelector('[aria-checked="true"]'));
    const fallback = /** @type {HTMLElement|null} */ (themeMenu.querySelector("[data-theme-choice]"));
    (selected ?? fallback)?.focus();
  }
}

if (themeToggle) {
  applyTheme(currentTheme());
  themeToggle.addEventListener("click", () => {
    setThemeMenuOpen(themeToggle.getAttribute("aria-expanded") !== "true", true);
  });
}
if (themeMenu) {
  themeMenu.addEventListener("click", (event) => {
    const choice = event.target instanceof Element ? event.target.closest("[data-theme-choice]") : null;
    if (!choice) return;
    applyTheme(choice.getAttribute("data-theme-choice"));
    setThemeMenuOpen(false);
    themeToggle?.focus();
  });
  themeMenu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setThemeMenuOpen(false);
      themeToggle?.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const at = Math.max(0, themeChoices.indexOf(/** @type {HTMLButtonElement} */ (document.activeElement)));
    const step = event.key === "ArrowDown" ? 1 : -1;
    themeChoices[(at + step + themeChoices.length) % themeChoices.length]?.focus();
  });
}
document.addEventListener("click", (event) => {
  if (themePicker && !themePicker.contains(event.target)) setThemeMenuOpen(false);
});

// 底栏先派生一次：loadRuns 失败时是静默的（见其 catch），
// 不显式同步的话 composer 会停在 HTML 里那份未经派生的静态文案上
syncComposer();
loadHarness();
loadRuns().then(applyHash);
subscribeLifecycle();

/**
 * 浮层互斥（走查 UX-B4/E13）：命令面板/通知/记忆/全局搜索四块 z-60 浮层此前
 * 互不相斥——开着记忆点铃铛，通知开在它底下（看着像"点了没反应"）；各自还都
 * 挂了文档级 Esc，一次 Esc 连关两层。谁 open 之前先关其余。
 *
 * 做成"包装 open"而不是改四个模块：互斥是宿主的编排职责，模块保持互不知情；
 * 迟到的模块（搜索等是动态 import）注册一个挂一个。
 */
const floatingPanelApis = [];
function registerFloatingPanel(api) {
  if (api && typeof api.open === "function" && typeof api.close === "function") {
    const rawOpen = api.open.bind(api);
    api.open = function (...args) {
      for (const other of floatingPanelApis) {
        if (other !== api && other.isOpen?.()) other.close();
      }
      return rawOpen(...args);
    };
    floatingPanelApis.push(api);
  }
  return api;
}
/** 面板内部开面板前调它（走查 UX-B4/E13）：触发器由各模块自己绑，外部包 open 拦不到。 */
function closeOtherFloatingPanels(keep) {
  for (const api of floatingPanelApis) {
    if (api && api !== keep && api.isOpen?.()) api.close();
  }
}

// ---- 命令面板（T3）----
// 动态加载，失败不影响主流程。回调全部委托给本控制器已有函数，
// 模块不反向 import 这里，保持单向依赖。
import("/features/command-palette.js").then((palette) => {
  const paletteHost = {
    getConversations: () => runs.map((r) => ({
      runId: r.runId,
      title: r.task,
      workdir: r.workdir ?? null,
      status: r.status,
    })),
    getCurrentRun: () => {
      if (!selectedRunId) return null;
      const info = runs.find((r) => r.runId === selectedRunId);
      return info ? { runId: info.runId, status: info.status } : null;
    },
    getTheme: () => currentTheme(),
    onOpenConversation: (runId) => selectRun(runId),
    onNewChat: () => newChatBtn?.click(),
    onStopRun: () => { if (selectedRunId) void stopRun(selectedRunId); },
    onContinueRun: () => { taskInput.focus(); },
    onFocusSearch: () => { runSearch?.focus(); },
    onSelectTheme: (theme) => applyTheme(theme),
    onAnnounce: (msg) => announceStatus(msg),
  };
  // Phase 3 Wave 1-A：优先挂载 React 19 + CSS Modules 命令面板，未构建时自动回退旧版。
  const paletteIslandsUrl = "/web/islands.js";
  import(/* @vite-ignore */ paletteIslandsUrl)
    .then((islands) => {
      commandPaletteApi = registerFloatingPanel(islands.initCommandPaletteIsland(paletteHost, palette));
    })
    .catch(() => {
      commandPaletteApi = registerFloatingPanel(palette.initCommandPalette(paletteHost));
    });
}).catch(() => { /* 面板是增强项，加载失败静默降级 */ });

// ---- 通知中心（T4）----
// 动态加载，失败不影响主流程。事件经 batcher 节拍里的 notificationsApi.ingest
// 逐条喂入；run 列表刷新（loadRuns / 生命周期流）后调 syncRuns 对账。
import("/features/notifications.js").then((notifications) => {
  const notifHost = {
    getRuns: () => runs,
    getRunTitle: (runId) =>
      runs.find((r) => r.runId === runId)?.task ?? runStates.get(runId)?.task ?? null,
    getDeliveryFace: (runId, stopReason) => {
      const state = runStates.get(runId);
      return deliveryFace(stopReason ?? state?.stopReason, state ? deriveArtifacts(state) : []);
    },
    onOpenConversation: (runId) => selectRun(runId),
    // 待决定类直达 action-dock：选中会话后让决定坞闪一下，视线落在该落的地方
    onRevealDock: (runId) => revealDecisionDock(runId),
    onAnnounce: (msg) => announceStatus(msg),
    // 浮层互斥（E13）：铃铛的触发器是模块自己绑的，开前先关其余三块
    onOpen: () => closeOtherFloatingPanels(notificationsApi),
  };
  const attnMount = document.getElementById("attention-mount");
  const attnHost = {
    getStore: () => notificationsApi?.getStore?.() ?? null,
    // 待决类要落到**干预点**，不是只把会话打开：否则用户还得自己在长对话里找那张卡
    onOpenItem: (item) => {
      if (!item?.runId) return;
      selectRun(item.runId);
      if (item.category === "decision") revealDecisionDock(item.runId);
    },
    onOpenPanel: () => notificationsApi?.open?.(),
    onAnnounce: (msg) => announceStatus(msg),
  };
  // Phase 3 Wave 1-B：优先挂载 React 19 通知中心 + 聚合条；未执行 ui:build 时无感回退旧版。
  const islandsModuleUrl = "/web/islands.js";
  import(/* @vite-ignore */ islandsModuleUrl)
    .then((islands) => {
      notificationsApi = registerFloatingPanel(islands.initNotificationsIsland(notifHost, notifications));
      notificationsApi.syncRuns();
      attentionBarApi = islands.initAttentionBarIsland(attnMount, {
        ...attnHost,
        deriveSummary: notifications.deriveAttentionSummary,
        formatCopy: notifications.attentionBarCopy,
      });
      attentionBarApi?.refresh();
    })
    .catch(() => {
      notificationsApi = registerFloatingPanel(notifications.initNotifications(notifHost));
      notificationsApi.syncRuns();
      return import("/features/attention-bar.js").then((attn) => {
        attentionBarApi = attn.initAttentionBar(attnMount, attnHost);
        attentionBarApi?.refresh();
      });
    })
    .catch(() => { /* 通知中心与聚合条是增强项，加载失败静默降级 */ });
}).catch(() => { /* 通知中心是增强项，加载失败静默降级 */ });

// ---- 记忆面板（T5 / Phase 3 Wave 5-A）----
// 动态加载，失败不影响主流程。同时把「查看记忆」注册进命令面板——
// 两个 import 命中同一个模块缓存，registerPaletteCommand 是模块级注册表。
import("/features/memory-panel.js").then((memory) => {
  const memoryHost = {
    onAnnounce: (msg) => announceStatus(msg),
    getWorkdir: () => workdirSelect?.value ?? "",
    onClose: () => { void refreshGateChip(); },
    // 浮层互斥（E13）：记忆钮的触发器是模块自己绑的，开前先关其余三块
    onOpen: () => closeOtherFloatingPanels(memoryPanelApi),
  };
  // Phase 3 Wave 5-A：优先挂载 React 19 + CSS Modules 记忆面板；未执行 ui:build 时无感回退旧版。
  const memIslandsUrl = "/web/islands.js";
  Promise.all([
    import(/* @vite-ignore */ memIslandsUrl),
    import("/features/notifications.js"),
    import("/core/markdown.js"),
  ])
    .then(([islands, notifMod, mdMod]) => {
      memoryPanelApi = registerFloatingPanel(
        islands.initMemoryPanelIsland(memoryHost, {
          ...memory,
          formatRelTime: notifMod.formatRelTime,
          renderMarkdown: mdMod.renderMarkdown,
        }),
      );
    })
    .catch(() => {
      memoryPanelApi = registerFloatingPanel(memory.initMemoryPanel(memoryHost));
    });
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "view-memory",
      label: "查看记忆",
      hint: "打开记忆面板，审查 Agent 跨会话积累的内容",
      icon: "ph-brain",
      run: () => memoryPanelApi?.open(),
    });
  }).catch(() => { /* 命令面板注册失败不影响面板本体 */ });
}).catch(() => { /* 记忆面板是增强项，加载失败静默降级 */ });

// ---- 全局搜索（T6 / Phase 3 Wave 5-B）----
// 动态加载，失败不影响主流程。侧栏搜索框升级为两档：输入即时本地标题过滤
// （上方既有逻辑），回车/按钮触发正文级全局搜索。同时把「全局搜索」注册进
// 命令面板——两个 import 命中同一个模块缓存，registerPaletteCommand 是模块级注册表。
import("/features/global-search.js").then((search) => {
  let searchApi = null;
  const searchHost = {
    onOpenConversation: (runId) => selectRun(runId),
    onAnnounce: (msg) => announceStatus(msg),
    // 浮层互斥（E13）：搜索的触发器也是模块自己绑的（回车/按钮），开前先关其余
    onOpen: () => closeOtherFloatingPanels(searchApi),
  };
  // Phase 3 Wave 5-B：优先挂载 React 19 + CSS Modules 全局搜索；未执行 ui:build 时无感回退旧版。
  const gsIslandsUrl = "/web/islands.js";
  Promise.all([import(/* @vite-ignore */ gsIslandsUrl), import("/features/notifications.js")])
    .then(([islands, notifMod]) => {
      searchApi = registerFloatingPanel(
        islands.initGlobalSearchIsland(searchHost, {
          ...search,
          formatRelTime: notifMod.formatRelTime,
        }),
      );
    })
    .catch(() => {
      searchApi = registerFloatingPanel(search.initGlobalSearch(searchHost));
    });
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "global-search",
      label: "全局搜索",
      hint: "按标题与正文搜索全部历史对话（回车触发）",
      icon: "ph-magnifying-glass-plus",
      run: () => searchApi?.focusInput(),
    });
  }).catch(() => { /* 命令面板注册失败不影响搜索本体 */ });
}).catch(() => { /* 全局搜索是增强项，加载失败静默降级 */ });

// ---- 设置中心（T7 / Phase 3 Wave 1-C）----
// 模块是静态 import（composer 默认值启动就要读它），初始化失败不挡主流程。
// 回调全部委托给本控制器已有函数，模块不反向 import 这里，保持单向依赖。
try {
  const settingsHost = {
    getTheme: () => currentTheme(),
    onSelectTheme: (theme) => applyTheme(theme),
    getHarnessSnapshot: () => harnessSnapshot,
    // 设置页改动实时同步 composer 当次控件；只动 patch 里出现的键
    onApplyComposerDefaults: (patch) => {
      // Code 脸的核查记忆同步跟着默认值走：设置页改了默认而切脸记忆还是旧值，
      // 切到 Code 时又会把旧值还原回来（走查 U2 的同族缺口）
      if (typeof patch?.verify === "boolean") codeVerifyPref = Boolean(patch.verify);
      applyComposerDefaults(
        { verifyToggle, autoApproveToggle, effortSelect },
        patch,
        { effortLevels: harnessSnapshot?.effortLevels ?? null },
      );
    },
    onReplayOnboarding: () => {
      closeSettingsRoute();
      onboardingApi?.replay();
    },
    onOpenSettings: () => navigateToSettings(),
    onCloseSettings: () => closeSettingsRoute(),
    // 模型配置保存成功：重拉 /api/harness，composer 的角色 pill 立刻对齐新装配
    onModelsSaved: () => loadHarness(),
    onPacksChanged: () => loadHarness(),
    // 设置页改了阅读模式偏好：详情顶栏的开关与对话后处理立刻对齐（同源键）
    onReadingModeChange: () => readingModeApi?.syncFromStorage(),
    onAnnounce: (msg) => announceStatus(msg),
    fetchUsage: () => fetchUsageReport(),
  };

  // Phase 3 Wave 1-C：优先挂载 React 19 + CSS Modules 设置中心；未执行 ui:build 时无感回退旧版。
  const settingsIslandsUrl = "/web/islands.js";
  Promise.all([
    import(/* @vite-ignore */ settingsIslandsUrl),
    import("/features/settings.js"),
    import("/features/reading-mode.js"),
    import("/features/notifications.js"),
    import("/features/humanize-error.js"),
    import("/features/usage.js"),
  ])
    .then(([islands, settingsMod, readingModeMod, notifMod, errorMod, usageMod]) => {
      const settingsLogic = {
        ...settingsMod,
        ...readingModeMod,
        persistPromptChoice: notifMod.persistPromptChoice,
        humanizeHttpFailure: errorMod.humanizeHttpFailure,
        attachUsagePanel: usageMod.attachUsagePanel,
      };
      settingsApi = islands.initSettingsViewIsland(settingsHost, settingsLogic);
      if (isSettingsRoute(location.hash)) settingsApi.open();
    })
    .catch(() => {
      settingsApi = initSettingsView(settingsHost);
      if (isSettingsRoute(location.hash)) settingsApi.open();
    });

  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "open-settings",
      label: "打开设置",
      hint: "外观、消耗、运行默认值、通知、快捷键与关于",
      icon: "ph-gear",
      run: () => navigateToSettings(),
    });
    palette.registerPaletteCommand({
      id: "open-model-settings",
      label: "模型设置",
      hint: "模型库与角色分配（执行 / 规划 / 核查 / 识图）",
      icon: "ph-cpu",
      run: () => {
        navigateToSettings();
        // hash 变化异步触发 open；显式再开一次并直达分组（已开时只换焦点）
        settingsApi?.open("settings-models");
      },
    });
  }).catch(() => { /* 命令面板注册失败不影响设置本体 */ });
} catch { /* 设置中心是增强项，初始化失败静默降级 */ }

// Cursor 风格主执行模型选择器
import("/features/executor-model-picker.js").then((mod) => {
  const select = document.getElementById("executor-model-select");
  const trigger = document.getElementById("executor-model-trigger");
  const menu = document.getElementById("executor-model-menu");
  const list = document.getElementById("executor-model-list");
  const search = document.getElementById("executor-model-search");
  const detail = document.getElementById("executor-model-detail");
  const manageBtn = document.getElementById("executor-model-manage");
  const valueEl = document.getElementById("executor-model-trigger-text");
  if (!select || !trigger || !menu || !list || !search || !detail || !manageBtn || !valueEl) return;
  executorModelPickerApi = mod.initExecutorModelPicker({
    select,
    trigger,
    menu,
    list,
    search,
    detail,
    manageBtn,
    valueEl,
    onSelect: (id) => switchExecutorModel(id),
    onManage: () => {
      navigateToSettings();
      settingsApi?.open("settings-models");
    },
    isDisabled: () => executorModelSwitchBusy || trigger.disabled,
  });
  if (modelsSnapshot) executorModelPickerApi.setPayload(modelsSnapshot);
  else void loadModelsForComposer();
}).catch(() => { /* 选择器是增强项 */ });

try {
  onboardingApi = initOnboarding({
    onAnnounce: (msg) => announceStatus(msg),
  });
  onboardingApi.start();
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "replay-onboarding",
      label: "新手引导",
      hint: "再看一遍工作目录、输入框和运行设置",
      icon: "ph-hand-waving",
      run: () => onboardingApi?.replay(),
    });
  }).catch(() => { /* 命令面板注册失败不影响引导本体 */ });
} catch { /* 新手引导是增强项 */ }

try {
  usageApi = initUsageView(document.getElementById("main-panel") ?? document.body, {
    fetchUsage: () => fetchUsageReport(),
    onClose: () => closeUsageRoute(),
  });
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "open-usage",
      label: "消耗",
      hint: "设置里的台账轮次与成本",
      icon: "ph-chart-bar",
      run: () => {
        navigateToSettings();
        settingsApi?.open("settings-usage");
      },
    });
  }).catch(() => {});
} catch { /* 消耗视图是增强项 */ }

// ---- 定时任务（T9 / Phase 3 Wave 5-C）----
// 与设置中心同一条纪律：回调委托给本控制器已有函数，模块不反向 import 这里。
try {
  const schedulesHost = {
    getHarnessSnapshot: () => harnessSnapshot,
    getCurrentProject: () => selectedComposerProject(),
    onOpenSchedules: () => navigateToSchedules(),
    onCloseSchedules: () => closeSchedulesRoute(),
    onOpenRun: (runId) => selectRun(runId),
    onAnnounce: (msg) => announceStatus(msg),
  };
  // Phase 3 Wave 5-C：优先挂载 React 19 + CSS Modules 定时任务视图；未执行 ui:build 时无感回退旧版。
  const schedulesIslandsUrl = "/web/islands.js";
  Promise.all([
    import(/* @vite-ignore */ schedulesIslandsUrl),
    import("/features/schedules.js"),
    import("/features/humanize-error.js"),
  ])
    .then(([islands, schedMod, errMod]) => {
      schedulesApi = islands.initSchedulesViewIsland(schedulesHost, {
        ...schedMod,
        humanizeHttpFailure: errMod.humanizeHttpFailure,
      });
      if (isSchedulesRoute(location.hash)) schedulesApi.open();
    })
    .catch(() => {
      schedulesApi = initSchedulesView(schedulesHost);
      if (isSchedulesRoute(location.hash)) schedulesApi.open();
    });
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "open-schedules",
      label: "定时任务",
      hint: "创建与管理定时运行的 Agent 任务",
      icon: "ph-clock",
      run: () => navigateToSchedules(),
    });
  }).catch(() => { /* 命令面板注册失败不影响定时任务本体 */ });
} catch { /* 定时任务是增强项，初始化失败静默降级 */ }

// ---- 指挥中心（T11 / Phase 3 Wave 2-A）----
// 与设置中心同一条纪律：静态 import（路由判定启动就要用 isCommandCenterRoute），
// 回调全部委托给本控制器已有函数，模块不反向 import 这里，保持单向依赖。
// 待决数据直读通知中心 store（getStore），不建第二份账本。
try {
  const boardHost = {
    getRuns: () => runs,
    getRunState: (runId) => runStates.get(runId) ?? null,
    getDecisionItems: () => notificationsApi?.getStore?.()?.items ?? [],
    isStopping: (runId) => stoppingRuns.has(runId),
    getUsageReport: () => usageReportCache,
    getSelectedRunCost: () => selectedRunCost(),
    onOpenUsage: () => {
      navigateToSettings();
      settingsApi?.open("settings-usage");
    },
    onOpenBoard: () => navigateToBoard(),
    onCloseBoard: () => closeBoardRoute(),
    onOpenConversation: (runId) => selectRun(runId),
    // 待决定卡点击直达 action-dock：与通知中心同一个 reveal 回调
    onRevealDock: (runId) => revealDecisionDock(runId),
    onStopRun: (runId) => { void stopRun(runId); },
    onNewChat: () => newChatBtn?.click(),
    onAnnounce: (msg) => announceStatus(msg),
  };

  // Phase 3 Wave 2-A：优先挂载 React 19 + CSS Modules 指挥中心；未执行 ui:build 时无感回退旧版。
  const boardIslandsUrl = "/web/islands.js";
  Promise.all([
    import(/* @vite-ignore */ boardIslandsUrl),
    import("/features/command-center.js"),
    import("/features/notifications.js"),
  ])
    .then(([islands, ccMod, notifMod]) => {
      boardApi = islands.initCommandCenterIsland(boardHost, {
        ...ccMod,
        formatRelTime: notifMod.formatRelTime,
      });
      if (isCommandCenterRoute(location.hash)) boardApi.open();
      else boardApi.refresh();
    })
    .catch(() => {
      boardApi = initCommandCenterView(boardHost);
      if (isCommandCenterRoute(location.hash)) boardApi.open();
      else boardApi.refresh();
    });

  document.getElementById("home-spend")?.addEventListener("click", () => {
    navigateToSettings();
    settingsApi?.open("settings-usage");
  });
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "open-board",
      label: "指挥中心",
      hint: "按状态总览全部会话：待你决定 / 运行中 / 最近完成",
      icon: "ph-squares-four",
      run: () => navigateToBoard(),
    });
  }).catch(() => { /* 命令面板注册失败不影响指挥中心本体 */ });
} catch { /* 指挥中心是增强项，初始化失败静默降级 */ }

try {
  const artifactsHost = {
    getFilter: () => artifactsFilter ?? currentArtifactsFilter(),
    getHarnessSnapshot: () => harnessSnapshot,
    onOpenArtifacts: () => navigateToArtifacts(),
    onCloseArtifacts: () => closeArtifactsRoute(),
    onOpenArtifact: (card) => openGalleryArtifact(card),
    onNewArtifact: () => newChatBtn?.click(),
    onAnnounce: (msg) => announceStatus(msg),
  };
  // Phase 3 Wave 4-A：优先挂载 React 19 + CSS Modules 产物画廊；未执行 ui:build 时无感回退旧版。
  const artifactsIslandsUrl = "/web/islands.js";
  Promise.all([
    import(/* @vite-ignore */ artifactsIslandsUrl),
    import("/features/artifacts.js"),
    import("/features/humanize-error.js"),
  ])
    .then(([islands, artMod, errMod]) => {
      artifactsApi = islands.initArtifactsViewIsland(artifactsHost, {
        ...artMod,
        humanizeHttpFailure: errMod.humanizeHttpFailure,
      });
      if (isArtifactsRoute(location.hash)) artifactsApi.open();
    })
    .catch(() => {
      artifactsApi = initArtifactsView(artifactsHost);
      if (isArtifactsRoute(location.hash)) artifactsApi.open();
    });
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "open-artifacts",
      label: "产物",
      hint: "查看当前项目的落地页、规格与画册",
      icon: "ph-folder-open",
      run: () => navigateToArtifacts(),
    });
  }).catch(() => { /* 命令面板注册失败不影响产物画廊 */ });
} catch { /* 产物画廊是增强项，初始化失败静默降级 */ }

// ---- 变更审查（T8 / Phase 3 Wave 3-A）----
// 动态加载，失败不影响主流程。分区本体挂在对话详情右栏 rail（Progress / 产物
// 旁边）；「查看本次变更」命令的注册/注销由 syncChangesCommand 随选中态管理。
import("/features/changes-panel.js").then((changes) => {
  const changesHost = {
    onAnnounce: (msg) => announceStatus(msg),
    // P4：展开一行时显示"改了哪几行"。数据来自 edit_file 的入参（字节精确的
    // old_string / new_string），所以**不需要磁盘上的旧版本**——那正是覆盖写场景
    // 拿不到的东西，拿不到时不显示，不编。
    getEditHunks: (path) => {
      if (!selectedRunId) return null;
      const st = runStates.get(selectedRunId);
      if (!st) return null;
      const want = String(path ?? "").split("\\").join("/");
      for (const [k, v] of editHunksFromTimeline(st)) if (k === want) return v;
      return null;
    },
  };
  const mountAfterInit = () => {
    // 模块就绪时可能已有选中会话（深链直达）：立刻补上挂载与命令注册
    if (selectedRunId && changesApi) {
      const railBody = document.querySelector("#main-area .rail-body");
      if (railBody) changesApi.mount(railBody);
      changesApi.setRun(selectedRunId);
      changesApi.setKnownWrites?.(
        conversationArtifactFiles(selectedRunId).filter((f) => f && f.kind !== "upload"),
      );
    }
    syncChangesCommand();
  };
  // Phase 3 Wave 3-A：优先挂载 React 19 + CSS Modules 变更审查；未执行 ui:build 时无感回退旧版。
  const changesIslandsUrl = "/web/islands.js";
  Promise.all([
    import(/* @vite-ignore */ changesIslandsUrl),
    import("/features/notifications.js"),
    import("/features/memory-panel.js"),
  ])
    .then(([islands, notifMod, memoryMod]) => {
      changesApi = islands.initChangesPanelIsland(changesHost, {
        ...changes,
        formatRelTime: notifMod.formatRelTime,
        formatSize: memoryMod.formatSize,
      });
      mountAfterInit();
    })
    .catch(() => {
      changesApi = changes.initChangesPanel(changesHost);
      mountAfterInit();
    });
}).catch(() => { /* 变更审查是增强项，加载失败静默降级 */ });

// ---- 阅读模式（T12）----
// 动态加载，失败不影响主流程。开关挂在对话详情顶栏（back-bar），后处理作用于
// #conversation；每次 renderDetailWithState 后由上方统一调 update()。
import("/features/reading-mode.js").then((reading) => {
  readingModeApi = reading.initReadingMode({
    onAnnounce: (msg) => announceStatus(msg),
  });
  // 模块就绪时可能已有选中会话（深链直达）：立刻补一次挂载与后处理
  if (selectedRunId) {
    readingModeApi.update(
      document.querySelector("#main-area .back-bar"),
      document.querySelector("#main-area #conversation"),
    );
  }
}).catch(() => { /* 阅读模式是增强项，加载失败静默降级 */ });

// ---- 同类型重复折叠成组（T18）----
// 与阅读模式同一条后处理链，排在它之后（见 renderDetailWithState 里的调用点）。
// 纯 DOM 变换，不动事件流与 transcript 格式；加载失败静默降级。
import("/features/transcript-grouping.js").then((grouping) => {
  transcriptGroupingApi = grouping.initTranscriptGrouping({
    onAnnounce: (msg) => announceStatus(msg),
  });
  if (selectedRunId) {
    transcriptGroupingApi.update(document.querySelector("#main-area #conversation"));
  }
}).catch(() => { /* 折叠成组是增强项，加载失败静默降级 */ });

// ---- 产物画布（T10）----
// 模块是静态 import（路由判定启动就要用 parseArtifactRoute），初始化失败不挡主流程。
// 回调全部委托给本控制器已有函数，模块不反向 import 这里，保持单向依赖。
// hash 路由归本控制器：画布只报「关闭」「切到第 N 个」，写完 hash 由 applyHash 绕回来。
// 「预览最近产物」命令不在这里注册——它随产物有无动态注册/注销（syncArtifactCommand）。
try {
  artifactCanvasApi = initArtifactCanvas({
    getRunId: () => selectedRunId,
    getArtifacts: () => (selectedRunId ? openedPreviewArtifacts(selectedRunId) : []),
    // P3：预览读不到时先回答「它写过没有」。三态——工作区既有文件会落回 unknown，
    // 不许把它们说成「还没写到磁盘」（它们本来就不该由本 run 写）。
    hasWrittenPath: (path) => {
      if (!selectedRunId) return undefined;
      const st = runStates.get(selectedRunId);
      if (!st) return undefined;
      const s = artifactWriteState(st, path);
      return s === "unknown" ? undefined : s === "written";
    },
    onClose: () => closeArtifactRoute(),
    onSwitch: (index) => {
      if (selectedRunId) {
        replaceArtifactHash(encodeArtifactHash(selectedRunId, artifactRefForIndex(selectedRunId, index), {
          full: artifactCanvasApi?.isExpanded() ?? false,
        }));
      }
    },
    onCloseTab: (index) => closePreviewTab(index),
    onExpandChange: (full) => {
      // 放大/还原反映到深链（?full），刷新保持形态。replace：不堆一层「上一次预览」。
      // 地址按路径写（T5）——下标形态会让放大态的 URL 随会话状态位移。
      if (!selectedRunId || !artifactCanvasApi) return;
      const target = encodeArtifactHash(selectedRunId, artifactRefForIndex(selectedRunId, artifactCanvasApi.currentIndex()), { full });
      if (location.hash !== target) replaceArtifactHash(target);
    },
    onReveal: (path) => {
      if (selectedRunId) revealArtifact(selectedRunId, path);
    },
    onOpenBrowser: (url) => {
      if (selectedRunId) openArtifactByPath(selectedRunId, url);
    },
    onAppendReview: (line) => {
      taskInput.value = appendReviewToInput(taskInput.value, line);
      taskInput.dispatchEvent(new Event("input", { bubbles: true }));
      taskInput.focus();
      taskInput.setSelectionRange(taskInput.value.length, taskInput.value.length);
      announceStatus("点评已写入输入框");
    },
    onAnnounce: (msg) => announceStatus(msg),
  });
  // 模块就绪时可能已有挂账的深链（loadRuns().then(applyHash) 在上方已跑过）
  openPendingArtifact();
  syncArtifactCommand();
  import("/features/command-palette.js").then((palette) => {
    palette.registerPaletteCommand({
      id: "open-web-preview",
      label: "打开网页",
      hint: "在右侧内置浏览器打开网址",
      icon: "ph-globe",
      run: () => {
        if (!selectedRunId) {
          announceStatus("先打开一场对话");
          return;
        }
        if (!artifactCanvasApi?.focusAddress()) announceStatus("预览还没就绪");
      },
    });
  }).catch(() => { /* 命令面板注册失败不影响画布 */ });
} catch { /* 产物画布是增强项，初始化失败静默降级 */ }

