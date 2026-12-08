import type { Server, ServerResponse } from "node:http";
import type Anthropic from "@anthropic-ai/sdk";
import type { AgentLoop } from "../../src/loop.js";
import type { VerifiedRunResult } from "../../src/orchestrate.js";
import type { CostResult, PriceTable } from "../../src/pricing.js";
import type { ContextPlan } from "../../src/context-window.js";
import type { SkillFetch } from "../../src/skills.js";
import type { DesignRoute } from "../../src/design-mode.js";
import type { PngCaptureFn } from "../../src/card-png.js";
import type { DurableRunState } from "../../src/run-state.js";
import type { Plan, PlanNodeState } from "../../src/planner.js";
import type {
  Effort,
  ExecutionBoundaryStatus,
  ExecutionBroker,
  ModelClient,
  RecoveryPolicy,
  SharedRunBudget,
  Tool,
} from "../../src/types.js";
import type { Verdict } from "../../src/verifier.js";
import type { McpConfig } from "../../src/mcp.js";
import type { PublicWorkspaceGit } from "../../src/workspace-git.js";
import type { OfficeNotifyConfig } from "../../src/notify.js";
import type { UserQuestion } from "../../src/tools/ask-user.js";
import type {
  LedgerApprovalsTally,
  LedgerCompactionTally,
  LedgerHooksTally,
  LedgerRecoveryTally,
  ToolTally,
} from "../../src/ledger.js";
import type { DurableToolTx } from "../../src/tool-tx.js";
import type { TraceSpan } from "../../src/trace.js";
import type { PermissionMode } from "../../src/permission-mode.js";
import type { CommandRunner } from "../github-pr.js";
import type { FileRewindRecord } from "../conversation-rewind.js";
import type {
  ArchivedApprovalGrant,
  ArchivedCheckpoint,
  RunHistoryWriter,
  WorkspaceFace,
} from "../history.js";
import {
  APPROVAL_CANONICALIZATION_VERSION,
  APPROVAL_GRANT_POLICY_VERSION,
  MAX_APPROVAL_GRANT_MAX_USES,
  MAX_APPROVAL_GRANTS_PER_RUN,
} from "./run-helpers.js";

export {
  APPROVAL_CANONICALIZATION_VERSION,
  APPROVAL_GRANT_POLICY_VERSION,
  MAX_APPROVAL_GRANT_MAX_USES,
  MAX_APPROVAL_GRANTS_PER_RUN,
};

/**
 * `source` 是自由字符串而非字面量联合：并行编排（runPlanned）的来源形如
 * "s1/main"、"s1/verifier"，本轮虽不接，但契约先放开，避免日后破坏性变更。
 */
export interface SSEEvent {
  seq: number;
  source: string;
  /** 服务端接收时刻——审批等待时长 = ts(approval_resolved) − ts(approval_request) */
  ts: number;
  event: Record<string, unknown>;
}

export interface PendingApproval {
  toolUseId: string;
  name: string;
  input: unknown;
  /** 规范化 JSON 的 SHA-256；常驻规则只能复用完全相同的输入 */
  inputHash: string;
  /** 当前宿主工具定义的授权上限；客户端不能扩大 */
  grantPolicy: ResolvedApprovalGrantPolicy;
  /** 工具 schema/权限/描述摘要；工具定义变化即失效 */
  toolFingerprint?: string;
  /** 发出该请求的事件 seq —— 审批的唯一键，见 approvalId() */
  requestSeq: number;
  at: number;
  respond: (decision: "allow" | "deny", reason?: string) => void;
}

export interface ResolvedApproval {
  decision: "allow" | "deny";
  reason?: string;
  at: number;
}

export type ExactInputApprovalRule = ArchivedApprovalGrant;

export interface ResolvedApprovalGrantPolicy {
  maxScope: "once" | "exact-input";
  maxTtlMs: number;
  maxUses: number;
}

export const DEFAULT_APPROVAL_GRANT_TTL_MS = 15 * 60_000;
export const MAX_APPROVAL_GRANT_TTL_MS = 60 * 60_000;
export const DEFAULT_APPROVAL_GRANT_MAX_USES = 5;

/**
 * outcome 值域的唯一事实源（B1 的教训：同一枚举写两处必漂移）。
 * RunEndInfo.outcome 从这里派生；/metrics 按它逐值输出 outcome 标签——
 * 新增一个 outcome 值时这里不加，赋值处直接类型报错，指标不会静默漏一档。
 */
export const RUN_OUTCOMES = ["completed", "partial", "blocked", "error", "closed", "rejected"] as const;

/**
 * token 计数的角色与档位全集（与 RUN_OUTCOMES 同款纪律：唯一事实源 +
 * /metrics 稳定序列集）。role 按事件来源归并：verifier（含 sN/verifier）→
 * verification，planner → planner，describe_image 的视觉调用 → vision，
 * 其余（main / 子任务 / clarifier）→ execution。
 */
export const TOKEN_ROLES = ["execution", "verification", "planner", "vision"] as const;
export const TOKEN_KINDS = ["input", "output", "cache_read", "cache_creation"] as const;

/** 本地日界（操作员心智里的"今天"），YYYY-MM-DD。日预算的翻页判据 */
// localDayKey / meterModelClient 已抽离至 ./server/run-helpers.ts

/** run 级终止信息，由 startPlainRun/startVerifiedRun 算出后交给 finalizeRun */
export interface RunEndInfo {
  /**
   * closed = 宿主关停导致的终止（run 本身没跑完），与 run 自己跑完区分开；
   * rejected = 计划确认门被否决——**不是 error**：那是委托方的决定，不是失败。
   * 混进 error 会让界面说谎（V-04 的教训：stopReason 不能压值域）。
   */
  outcome: (typeof RUN_OUTCOMES)[number];
  mainStopReason?: string;
  /**
   * 经 ledgerErrorClass（= classifyApiError 首行）后的错误类。
   * stopReason=error / execution_unavailable 时必填——台账靠它做失败 taxonomy。
   */
  error?: string | null;
}

export interface StoredRun {
  id: string;
  task: string;
  status: "running" | "done";
  verify: boolean;
  createdAt: number;
  finishedAt?: number;
  events: SSEEvent[];
  /**
   * 键是 approvalId（`toolUseId#requestSeq`）而非裸 toolUseId：返工轮会复用同一个
   * toolUseId，按裸 id 存会让后一轮覆盖前一轮，应答时也无法区分是哪一轮的卡片。
   */
  pendingApprovals: Map<string, PendingApproval>;
  respondedApprovals: Map<string, ResolvedApproval>;
  /** 裸 toolUseId 维度的已应答集合，仅用于 409 判定（兼容不带 #seq 的旧式请求） */
  respondedToolUseIds: Set<string>;
  sseClients: Set<ServerResponse>;
  /** 段计数：每个 main/rework 的 done 递增一次，用于把日志按段归属 */
  segmentIndex: number;
  /**
   * 最近一次**核查过的那一轮**的完整结果（含 executionUsage / reworks / 全部裁决）。
   * 会话中心化之后核查是逐轮选项：`outcomeTurn` 记它属于哪一轮——run_end / 台账只在
   * 本轮确实核查过时才带它，列表列则始终报最近一次裁决并标明轮号。
   */
  outcome?: VerifiedRunResult;
  outcomeTurn?: number;
  /**
   * plan 模式收尾时的结构化摘要（子任务 / 结局 / 交接摘要 / 裁决）。计划编排没有
   * 单一执行者正史可续，下一轮对话以它为种子、按单执行者跑——"续的是对话，
   * 不是 DAG"。归档恢复时从 plan / plan_result 事件重建。
   */
  planSummary?: string;
  /**
   * 本 run（single/verified 模式）在宿主级资源表里整体持有的独占标签——
   * 准入时按包声明占用，finalize 释放。plan 模式不走这里：资源按子任务
   * 粒度由调度器经同一张表管理。
   */
  heldResources?: string[];
  /** 最终交付那一段的终止原因，列表接口直接读（不必等客户端订阅） */
  mainStopReason?: string;
  /**
   * 逐段完整会话（V-23）。`done` 事件的 result.messages 一直存在，只是从没
   * 透出过——SSE 里只带 messageCount，几 MB 的会话不能进事件缓冲。
   * 存在这里供 GET /api/runs/:id/transcript 按需拉。
   */
  transcript: { index: number; source: string; messages: unknown[] }[];
  /**
   * 按角色分的工具调用直方图（L6 运行台账）。
   * 在事件旁路里逐条累加，而不是收尾时回扫 `run.events`——续跑会让
   * 事件缓冲跨越多段，回扫容易把上一段的数重复计进来。
   */
  toolTally: ToolTally;
  /** 执行者谱系的恢复决策计数（续跑/停滞/强制收口），与 toolTally 同在事件旁路累加 */
  recoveryTally?: LedgerRecoveryTally;
  /** 上下文压缩计数（全部角色；常规 / 反应式 / 置换块 / 折叠轮），同在事件旁路累加 */
  compactionTally?: LedgerCompactionTally;
  /** 外部 hooks 计数；仅武装时累加。未武装的 run 不建这个字段。 */
  hooksTally?: LedgerHooksTally;
  /** 工具审批结局；在 approval_resolved / approval_expired 旁路累加（不是请求）。 */
  approvalsTally?: LedgerApprovalsTally;
  /**
   * 本对话轮执行者谱系（main / rework / 子任务 main）各段 done.usage.turns 之和。
   * 台账 `turns` 此前只在带核查时有值（读 outcome.executionUsage），裸跑一律 null——
   * 而 max_turns 的 Web 行恰好全是裸跑，"用了多少轮 vs 护栏"就永远算不出来。
   * 每个对话轮起点归零，口径与 executionUsage.turns（本轮各执行段之和）一致。
   */
  turnExecutorTurns?: number;
  /**
   * OBS-02：逐次记账事件的成本折算结果（execution / verification / planner）。
   * 与 toolTally 同一条纪律——事件旁路逐条累加，不在收尾回扫。
   * **视觉不在内**：describe_image 的 client 是宿主级的，调用发生在工具内部，
   * 拿不到是哪个 run 在用它；它只进 /metrics 的成本曲线（与现有 token 记账同边界）。
   */
  costParts?: Array<{ role: string; cost: CostResult }>;
  /** 核查是否撞过轮次上限（"预算不够"这个嫌疑要有据可查，见案例 #8 的三层归因） */
  verifierHitBudget?: boolean;
  /** 本 run 主执行者换端点的次数（MODEL-01a）。未配降级链时恒 0 */
  fallbacks?: number;
  /**
   * 中止闸。**逐 run 一个**——停止的是这一次运行，不是整个宿主。
   * 人按下停止即 abort()，编排层把它传给 AgentLoop，循环在下一次模型调用
   * 之前收手。已经在飞的那个请求不撤（HTTP 已经发出去了，钱已经花了），
   * 所以"停止"的准确语义是**不再往下走**，不是"当场消失"。
   */
  abort?: AbortController;
  /** SAFE-05：逐 run 固定，绝不把全局 bashTool 变成共享可变执行域。 */
  executionBroker?: ExecutionBroker;
  /** 最近一次功能探测/执行边界状态，进入 run_config 与持久事件。 */
  executionBoundaryStatus?: ExecutionBoundaryStatus;
  /**
   * 当前活 run 内的精确输入放行 grant。
   *
   * 四条边界，缺一条这个功能就从"省事"变成"把审批门拆了"：
   *   ① **逐 run**，archive fork/new run 绝不继承 active grant；
   *   ② 键绑定 **工具名 + 规范化输入 SHA-256**。同名 bash 换 command、写文件换
   *      path、硬件工具换 device 都必须重新审批；仅对象 key 顺序不同可以复用；
   *   ③ 固定 TTL + 最大使用次数，工具定义 fingerprint 改变立即失效；
   *   ④ 自动放行**照样进事件流**（actor: "auto-rule"），且留下 grantId/hash。
   */
  autoAllow?: Map<string, ExactInputApprovalRule>;
  /** 本次运行的装配（V-24：可逐 run 覆盖，不再是进程级常量） */
  packName?: string;
  /** 侧栏短标题（启发式或首轮后的模型摘要） */
  title?: string;
  /** 自动匹配领域包时 router 的决定，给界面照实说 */
  packRoute?: { pack: string | null; reason: string };
  effort?: Effort;
  rubric?: string;
  /**
   * 逐 run 上下文预算（MEM-01 窗口 / 预算分离；请求体 `contextTokenLimit`）。建 run 时已按
   * [32k, 窗口 − maxTokens − 边际] 校验过；缺省 = env > 包 > 默认 150k。续跑 / 派生沿用。
   */
  contextTokenLimit?: number;
  /** 最近一次 buildConfig 解析出的窗口 / 预算计划（台账记的是它，不是收尾时重算的） */
  contextPlan?: ContextPlan;
  /** 档案来源。cli = CLI 写下的；缺省 = Web。列表只在 cli 时标徽章。 */
  host?: "cli" | "web";
  /** V-27：编排模式。plan = 走 runPlanned；design = 设计模式门面（单执行者） */
  mode?: "single" | "plan" | "design";
  /** 侧栏 Work/Code 脸；旧档案缺省，列表按 packName=design 回退 */
  workspace?: WorkspaceFace;
  /**
   * 设计门面。档案 mode 仍是 single|plan；直播可暂为 design。
   * 追问按合同改成 single 执行时必须留下这个字段，列表才不会像换了一种产品。
   */
  facade?: "design";
  /** 设计模式路由结果，给界面照实说 */
  designRoute?: {
    id: string | null;
    reason: string;
    seed: string;
    kind: string;
    bundle?: string | null;
    extraSeeds?: string[];
  };
  concurrency?: number | "auto";
  /**
   * 谱系 token/轮次硬顶。缺省 true（真实宿主默认 2M / 120）。
   * false = 本 run 不注入 maxTokensBudget / maxTotalTurns，不会 budget_exhausted。
   */
  lineageBudget?: boolean;
  /**
   * 日预算门。缺省 true（若宿主配了 AGENT_UI_DAILY_TOKEN_BUDGET）。
   * false = 本请求与后续追问跳过 dailyBudgetRefusal。
   */
  dailyBudget?: boolean;
  /**
   * V-28 多轮对话：会话正史（执行者谱系 main/rework 最后一段的完整消息）与本轮的
   * loop 实例。会话中心化之后每轮**新建** AgentLoop：预算与 Context 水位从检查点
   * 延续（与归档派生 / 同 run 热恢复同一口径），不再靠"活对象还在"才能续——
   * 那正是"执行阶段失败就再也续不上"的来源之一。
   */
  loop?: AgentLoop;
  history?: Anthropic.MessageParam[];
  /** 写出这段正史的执行者角色 id（模型库 roles.executor） */
  lastExecutorRoleId?: string;
  /** 写出这段正史的端点身份键（provider|model|origin） */
  lastExecutorIdentityKey?: string;
  /** 写出这段正史时的模型名——换模型 briefing 用 */
  lastExecutorModel?: string;
  /**
   * 信息队列·排队指令（委托方："等队列结束后再发送"）。运行中收到、本轮结束后
   * 由宿主拼成一条自动续跑（见 finalizeRun 尾部的 flushQueuedMessagesAfterDone）。
   * 崩溃恢复由 events.jsonl 里的 message_queued / message_queue_updated 重放重建。
   */
  messageQueue?: string[];
  /**
   * 信息队列·插队指令（"插队重新让 agent 思考"）。loop 在下一次模型调用前
   * drain 进正史；本轮没赶上的余量在收尾时并入自动续跑——消息不丢。
   */
  steeringQueue?: string[];
  /** 已进行的对话轮数（第 1 轮 = 建 run 时那次提交） */
  conversationTurn: number;
  /**
   * 对话轮驱动世代。follow-up / flush / 首轮各占一段；finalize 必须带同一世代，
   * 否则不得发 run_end、不得拆 execution broker。真机事故：planner 抢先收尾
   * 把还在跑的执行者 bash 拆成 "Execution broker is disposed."
   */
  turnDriverEpoch?: number;
  /** 当前是否有一段对话轮驱动在飞（比 status=running 更早立上，挡住 TOCTOU） */
  turnDriverActive?: boolean;
  /** V-29：本次运行的工作目录（工具写入圈禁根），必来自白名单 */
  workdir?: string;
  /** 工作区 git 身份（不带 remote URL）。跟 workdir 走，换包不消失。 */
  workspaceGit?: PublicWorkspaceGit;
  /** 勾选的额外白名单目录。写入圈 = 主 workdir ∪ 这一项，不再拷整张白名单。 */
  extraWorkdirs?: string[];
  /** 可选：本次运行所属项目。slug / 侧栏分组跟这个 id，不是 workdir 末段。 */
  projectId?: string;
  /** 战役 id。导演与子对话共用；注入宿主缺省不落盘。 */
  campaignId?: string;
  campaignRole?: "director" | "child";
  /** 子对话共享父执行谱系预算（同一引用）。 */
  sharedBudget?: SharedRunBudget;
  /** 子对话继承父资源标签：不重占、finalize 不释放。 */
  inheritResources?: boolean;
  campaignMailTool?: Tool;
  /** V-30：本次运行是否启用已配置的独立角色模型 */
  useVerifierModel?: boolean;
  usePlannerModel?: boolean;
  /**
   * 计划确认门（backlog §5.1）：planner 出计划后阻塞，等委托方批准才开跑。
   *
   * **默认关**，逐 run 显式开。不默认开的理由是宿主也被脚本化驱动（eval、
   * 契约测试、无人值守跑批）——默认阻塞会把那些场景全部挂死，而"挂死等人"
   * 正是 V-01 修掉的那类失效。
   *
   * 语义上这是 docs 里"一人公司"那条路线的签字位：人上移为定义任务、
   * 定验收标准、担责，可程序化的执行交给 agent。`runPlanned` 的 onPlan
   * 本来就是 await 的（orchestrate.ts），文档字符串写着"宿主可展示计划、
   * 做人工把关"——harness 侧零改动，缺的一直只是宿主接这条线。
   */
  planGate?: boolean;
  /** 计划门挂起态；同一 run 至多一次（计划只出一次，不像审批会跨返工轮复用） */
  pendingPlan?: PendingPlan;
  planDecision?: { decision: "approve" | "reject"; at: number };
  /**
   * §5.2：给执行者装 `ask_user`。**默认关**（决定 1）——宿主也被脚本化驱动，
   * 默认开会让无人值守的运行挂死等一个不会来的人。
   */
  askUser?: boolean;
  /**
   * 交互式 Web：本 run 自动放行执行者工具。默认关（API / 脚本不能悄悄变成 --yes）。
   * 工作目录圈禁与只读核查边界仍在。
   */
  autoApprove?: boolean;
  /**
   * D3：若请求带了 permissionMode，记下档名；装配条仍展开真实开关。
   * 未带模式、或开关与预设不符时为 undefined（自定义）。
   */
  permissionMode?: "manual" | "plan" | "auto";
  /** 当前提问挂起态；计划并发下其它提问进入 questionQueue，不能覆盖这一项。 */
  pendingQuestion?: PendingQuestion;
  /** 多执行者并发调用 ask_user 时的宿主级串行队列。 */
  questionQueue?: QueuedQuestion[];
  /**
   * 本 run 的 ask_user 工具实例。**必须缓存**：配额是逐实例计数的，
   * buildConfig 每次新造一个等于配额永远用不完（决定 2 当场作废）。
   */
  askUserTool?: Tool;
  /**
   * 不挡对话的「下一步」提议。工具立刻返回；人点同意才开子 run。
   * 文案以包声明为准，不采信模型自己写的按钮字。
   */
  handoffProposal?: HandoffProposalState;
  proposeHandoffTool?: Tool;
  /** AGENT-02：spawn_task 实例缓存（与 ask_user 同款理由） */
  spawnTaskTool?: Tool;
  /** 宿主注入的计划（handoff 同意后）：跳过 planner，也不开计划确认门 */
  injectedPlan?: Plan;
  /**
   * AGENT-01：上一份计划的节点状态 + 已通过节点交接摘要。
   * 重规划时喂给 runPlanned.replan；普通追问不碰。
   */
  planNodes?: PlanNodeState[];
  planHandoffs?: Record<string, string>;
  // ---- B2 运行历史落盘 ----
  /** 本次进程内的落盘写入器；无历史根或显式关闭时缺省（history 一名已被会话正史占用） */
  archiveWriter?: RunHistoryWriter;
  /** true = 从磁盘恢复的归档运行：父档案只读；有检查点时可派生新 run 续跑。 */
  archived?: true;
  /** 归档目录（events/transcript 按需读的来源） */
  archiveDir?: string;
  /** 归档的懒加载：首次访问 events/transcript 时才付读盘代价，且只付一次 */
  hydration?: Promise<void>;
  /** 归档的裁决摘要（列表列用）；活 run 走 outcome，两者在 runSummary 合流 */
  archivedOutcome?: {
    finalPassed: boolean | null;
    reworks: number | null;
    verdict: Verdict | null;
    judgedTurn?: number;
  };
  /** 最近一个完整 main 段的可恢复检查点；归档本身保持只读，续跑会派生新 run。 */
  checkpoint?: ArchivedCheckpoint;
  /** 从 checkpoint 恢复的只读授权审计；永不装进 autoAllow。 */
  archivedApprovalGrantAudit?: ArchivedApprovalGrant[];
  /** 派生谱系。continuedFrom 是直接父级，rootRunId 是最初祖先。 */
  continuedFrom?: string;
  rootRunId?: string;
  /** 本轮收尾摘要（执行者最后一段正文的首句）；列表与 fort 续跑沿用 */
  conversationRecap?: string;
  /**
   * 新开 run 时宿主装配的开机背景（同 workdir 最近会话等）。
   * 只进执行者首轮任务书 / fresh 续跑反馈，不改写委托方原话、不冒充正史。
   */
  bootContext?: string;
  /** 委托方点名引用的【引用】块；与 sibling boot 分开，不改 formatSiblingBootContext。 */
  citeContext?: string;
  /** 本 run 点名引用的会话（进 run_config，供界面画出引用了谁/哪些文件） */
  cited?: Array<{ runId: string; title: string; artifacts: string[]; workdirLabel?: string }>;
  /** 仅供刚派生的新 run 装配首轮；完成后 checkpoint 会从真实 done 事件重建。 */
  resumeBudget?: SharedRunBudget;
  initialContextInputTokens?: number;
  /**
   * RUN-01 / ADR-003：进程内 Durable RunState 游标；与 `state.json` 同步。
   * 崩溃相收成 closed/interrupted；Phase 2 在 interrupted+checkpoint 时可同
   * runId 段边界续跑（不恢复 live loop / active grant）。
   */
  durableState?: DurableRunState;
  // ---- OBS-01 trace ----
  /**
   * 对话回退：子 run 是裁到 parent.seq 的快照；谱系拼聊天时在这一头截断，
   * 不再把父 run 裁点之后的轮次拼回来。
   */
  rewindFrom?: { parentRunId: string; seq: number; revertFiles: boolean };
  /** write_file 等调用前的 before 镜像（进程内）；落盘在档案 rewinds/ */
  fileRewindSnapshots?: FileRewindRecord[];
  fileRewindBlobs?: Map<string, Buffer>;
  /** 本 run 根 span id；子 span 挂在其下 */
  traceRunSpanId?: string;
  /** tool_call → tool_result 开闭配对 */
  openToolSpans?: Map<string, TraceSpan>;
  /** model_call_start → model_call_end 开闭配对 */
  openModelSpans?: Map<string, TraceSpan>;
}

export interface PendingPlan {
  requestSeq: number;
  at: number;
  /** onPlan 里那份活对象：批准时改短句必须写回这里，执行者才看得到 */
  plan: Plan;
  concurrency: number;
  concurrencyMode: "auto" | "fixed";
  plannerMs: number;
  /** 由 waitForPlanDecision 装填：应答或过期时结束等待 */
  settle: (decision: "approve" | "reject" | "expired" | "stopped") => void;
}

export interface HandoffProposalState {
  status: "pending" | "accepted" | "declined";
  id: string;
  handoffId: string;
  summary: string;
  label: string;
  declineLabel: string;
  requestSeq: number;
  childRunId?: string;
}

/**
 * §5.2 需求澄清的挂起态。与计划门同构（同一套挂起/应答/过期三事件），
 * 但**可以出现多次**——配额内每问一次挂一次，所以带 `id` 区分。
 */
export interface PendingQuestion {
  id: string;
  requestSeq: number;
  at: number;
  /** 一次打断里的一组问题（决定 6）——贵的是打断人，不是问题本身 */
  questions: UserQuestion[];
  /**
   * 逐题答复，与 questions 对齐；整体 null = 这次打断没得到任何应答。
   * **都不是错误**——见 ask-user.ts 决定 4。
   */
  settle: (answers: (string | null)[] | null) => void;
}

export interface QueuedQuestion {
  questions: PendingQuestion["questions"];
  resolve: (answers: (string | null)[] | null) => void;
}

export interface UiServerOptions {
  modelClient?: ModelClient;
  workdir?: string;
  /**
   * V-29：允许逐 run 选择的工作目录白名单。
   *
   * 为什么是白名单而不是自由输入：workdir 同时是**工具的写入圈禁边界**
   * （ToolExecutor 拿它当根）。让浏览器随意指定等于让任何能访问 UI 的人
   * 往任意目录写文件。按 P6「护栏是宿主的责任」，合法集合由宿主声明，
   * 浏览器只在其中选。缺省 = 只有 workdir 一个。
   *
   * 声明有两个时刻：启动时（本参数 / AGENT_UI_WORKDIRS env）与运行时
   * （用户经本机 UI 的「添加目录」显式加入，loopback 门后落
   * .agent-workdirs.json，重启后仍在）。后者同样是宿主级声明——它只是把
   * 「宿主表态」从命令行挪到了本机界面上。
   */
  workdirs?: string[];
  packName?: string;
  /** 测试注入：覆盖默认工具池 */
  tools?: Tool[];
  /**
   * L6 运行台账落点。缺省行为见 `ledgerFile` 的注释：
   * **注入了 modelClient 就默认不记**（那是假模型的路径，记了就是假证据）。
   * `false` = 显式关闭；字符串 = 指定文件。
   */
  ledger?: false | string;
  /**
   * B2 运行历史落点（每 run 一个目录）。缺省逻辑同 `ledger`：注入了
   * modelClient 就默认不存（测试与脚本驱动的运行不该污染真档案）。
   * `false` = 显式关闭；字符串 = 指定根目录。
   */
  history?: false | string;
  /** 历史保留数（判据③），缺省 env AGENT_RUN_HISTORY_KEEP（仅真实宿主读）> DEFAULT_HISTORY_KEEP */
  historyKeep?: number;
  /**
   * 端点能力缓存（撞 400 学到的上下文窗口）落点。缺省逻辑同 `ledger`：注入了 modelClient
   * 就只在进程内记（`false` 同义）；字符串 = 指定文件；真实宿主缺省 <cwd>/.agent-capabilities.json。
   */
  capabilityCache?: false | string;
  /** exact-input grant 的宿主级硬 TTL；工具还可声明更短上限。 */
  approvalGrantTtlMs?: number;
  /** exact-input grant 可自动复用的宿主级次数上限。 */
  approvalGrantMaxUses?: number;
  /** 仅供确定性测试；授权安全判断不得复用客户端时间。 */
  approvalClock?: () => number;
  /**
   * 主执行者是否必须调用 finish_task。真实宿主默认开；注入 fake model 的测试默认关，
   * 需要验证该能力的测试显式传 true，避免改写数百条旧脚本的 wire 预期。
   */
  taskCompletion?: boolean;
  /** API 访问令牌。false = 即使环境里配置了也显式关闭（只建议注入测试）。 */
  accessToken?: string | false;
  /** 可跨源调用 API 的精确 Origin 白名单；同源请求天然允许。 */
  allowedOrigins?: string[];
  /** 可信 Host/X-Forwarded-Host 名单（仅主机名，不带端口）；用于阻断 DNS rebinding。 */
  allowedHosts?: string[];
  /** 单个 HTTP 请求体硬上限；真实宿主默认 32 MiB（覆盖 20 MiB 文件上传的 base64 开销）。 */
  requestBodyMaxBytes?: number;
  /** 同时处于 running 的 run 上限；真实宿主默认 4。 */
  maxActiveRuns?: number;
  /**
   * 宿主级日 token 预算（非 cache_read 口径，与成本告警同口径）。超限后**新的
   * 执行准入**（新建 run / 追问续跑 / 归档派生）一律 429，在飞 run 永不掐；
   * 本地日翻页自动恢复。缺省不启用——这是操作员的显式防线，不是隐形限速。
   * 进程态计数：宿主重启当日账本归零（与 /metrics 同边界，runbook 已写明）。
   */
  dailyTokenBudget?: number;
  /**
   * 同 workdir 并发 run 时拒绝新准入（缺省只在运维日志告警）。
   * workdir 同时是写入圈禁边界，两个并发 run 互踩产物是静默数据损坏。
   * env: AGENT_UI_EXCLUSIVE_WORKDIR=1（仅 realHost 读取）。
   */
  exclusiveWorkdir?: boolean;
  /** 内存中保留的运行（含事件/正文）上限；磁盘历史仍按 historyKeep 独立保留。 */
  maxStoredRuns?: number;
  /**
   * 单一远端地址每分钟可发出的**状态变更**请求数；真实宿主默认 120。
   * 路径探活、在文件夹中显示不计入；澄清/审批/计划门/停止也不拦。
   */
  mutationRateLimitPerMinute?: number;
  /** 优雅关停等待历史/MCP/连接的最长时间。 */
  shutdownTimeoutMs?: number;
  /** SSE 注释心跳间隔；防止反向代理在长模型空窗中回收连接。 */
  sseHeartbeatMs?: number;
  /** 是否把任意命令执行工具装进工具面；远程宿主应由 launcher 默认关闭。 */
  enableBash?: boolean;
  /** SAFE-05 测试/宿主注入：每个 run 必须得到独立、绑定 runId/workdir 的 broker。 */
  executionBrokerFactory?: (runId: string, workdir: string) => ExecutionBroker;
  /** 启动/readiness 功能探针注入；缺省由同一 factory 创建。 */
  executionProbeBroker?: ExecutionBroker;
  /**
   * 独立于 modelClient 的执行策略注入口。安全语义绝不能用“是否注入模型”推断；
   * 测试若要隔离宿主环境，应显式传 `{ AGENT_EXECUTION_ISOLATION: "off" }`。
   */
  executionEnv?: NodeJS.ProcessEnv;
  /**
   * 端点降级链（MODEL-01a）的配置源。缺省：真实宿主读 `process.env`；**注入了
   * modelClient 的宿主读一份空 env**（同 `roleEnv`，见那条的仪器纪律）——
   * 假模型的请求绝不该因为开发机残留的 AGENT_FALLBACK_* 被转发到真端点上去。
   * 要武装就显式传（测试传自己的一份，嵌入式真实 client 传 `process.env`）。
   * 注意与 `executionEnv` 的区别：隔离策略是安全语义，不按注入推断；降级链与
   * 角色模型是可选装备，缺省不装才是对假模型诚实。
   */
  fallbackEnv?: NodeJS.ProcessEnv;
  /**
   * 角色模型（verifier / planner / vision 的 AGENT_<ROLE>_MODEL 及同组后缀）的配置源。
   *
   * 仪器纪律（与台账 / 历史落盘同一条）：`options.modelClient` 是测试与脚本的注入口，
   * 注入宿主跑的是假模型，**不该被 shell 里残留的 env 武装**——曾有一次
   * AGENT_VERIFIER_MODEL 残留让假模型驱动的核查轮真的去连端点，10 条 ui-server
   * 测试当场红、而且无法从失败信息归因。缺省：真实宿主读 `process.env`，注入宿主读空 env；
   * 要在测试里验证角色模型装配，显式传一份自己的 env。
   */
  roleEnv?: NodeJS.ProcessEnv;
  /**
   * 测试覆盖：执行者会不会看图。注入假模型时默认当看不见（名称常是 claude-*，
   * 不能据此当真）。真机由探针 / 名称猜测决定。传 true 可锁「能看就不引识图角色」。
   */
  executorSupportsVision?: boolean;
  /**
   * 模型库文件（MODEL-02，.agent-models.json）落点。缺省：真实宿主
   * `<workdir>/.agent-models.json`；**注入了 modelClient 的宿主缺省 null**
   * （纯内存库，仪器纪律同 roleEnv——假模型宿主不该被开发机残留的库文件武装）。
   * 显式传路径可在测试里验证持久化与重装配。
   */
  modelStoreFile?: string | null;
  /**
   * 价表刷新缓存（.agent-price-cache.json）。缺省：真实宿主工作目录；
   * 注入 modelClient 的宿主缺省 null（仪器纪律同 modelStoreFile）。
   */
  priceCacheFile?: string | null;
  /** 测试注入：拉 LiteLLM 价表。不传则用全局 fetch。 */
  priceFetch?: typeof fetch;
  /** 「同步到 .env」的落点。缺省真实宿主 `<cwd>/.env`；注入宿主缺省不写。 */
  envFile?: string | null;
  /** mcp.json 落点。缺省 `AGENT_MCP_CONFIG` 或 `<workdir>/mcp.json`。测试应显式传入，避免改仓库文件。 */
  mcpConfigFile?: string;
  /**
   * Skill 文件根目录。缺省：真实宿主 `AGENT_SKILLS_DIR` 或 `<workdir>/.agent-skills`；
   * **注入了 modelClient 的宿主缺省不装**——必须显式传入，避免写操作员目录。
   * 显式 `null` = 关闭 skill 安装面。
   */
  skillsDir?: string | null;
  /** 测试注入：skill 下载（raw.githubusercontent.com；公开 contents API 无令牌）。 */
  skillFetch?: SkillFetch;
  /**
   * 文件领域包根目录（drafts/ + installed/）。
   * 缺省：真实宿主读 `AGENT_PACKS_DIR` 或 `<cwd>/.agent-packs`；
   * **注入了 modelClient 的宿主缺省 null**——假模型路径不该被开发机草稿武装。
   * 显式 `null` = 不装文件包；字符串 = 指定根。
   */
  packsDir?: string | null;
  /**
   * 运行时工作目录清单文件（V-29 扩展，.agent-workdirs.json）落点。缺省：真实宿主
   * `<workdir>/.agent-workdirs.json`；**注入了 modelClient 的宿主缺省 null**
   * （不落盘、不读残留，仪器纪律同 modelStoreFile）。显式传路径可在测试里验证
   * 运行时添加目录的持久化与 round-trip。
   */
  workdirStoreFile?: string | null;
  /**
   * 项目清单文件（.agent-projects.json）落点。缺省：真实宿主
   * `AGENT_PROJECTS_FILE` 或 `<workdir>/.agent-projects.json`；
   * **注入了 modelClient 的宿主缺省 null**（不落盘、不读残留，
   * 仪器纪律同 workdirStoreFile）。
   */
  projectsStoreFile?: string | null;
  /**
   * 战役目录（.agent-campaigns）。缺省：真实宿主 AGENT_CAMPAIGNS_DIR 或
   * `<workdir>/.agent-campaigns`；**注入了 modelClient 的宿主缺省 null**
   * （仪器纪律同 projectsStoreFile——假模型不写操作员那份战役目录）。
   */
  campaignsRoot?: string | null;
  /** 只在宿主确实位于可信反向代理之后时读取 X-Forwarded-Proto/Host。 */
  trustProxy?: boolean;
  /**
   * SAFE-06 测试钩子：tool_prepared 落盘后、副作用前崩溃。
   * 返回 true 时抛 ToolTxCrashError；宿主收成 interrupted 且不 finalize 完成态。
   */
  crashAfterToolPrepared?: (runId: string, tx: DurableToolTx) => boolean;
  /**
   * design 模板根目录（内含 deck-basic/ 等）。缺省探测仓库 `templates/design`；
   * 显式 `null` = 关闭模板 API（测试可隔离）。
   */
  designTemplatesDir?: string | null;
  /**
   * 设计模式独立稿目录。缺省：真实宿主 `AGENT_DESIGN_DRAFTS_DIR` 或 `~/Fathom`；
   * 注入宿主缺省落在该实例 workdir 下的 Fathom-drafts，避免测试写进操作员家目录。
   */
  designDraftsDir?: string;
  /**
   * 方图 PNG 截图器。缺省：真实宿主走 Playwright；注入宿主用 1×1 夹具，
   * 避免测试套启动 Chromium。
   */
  capturePngFrames?: PngCaptureFn;
  /**
   * 办公出站门禁通知（飞书自定义机器人 / 通用 JSON webhook）。
   * 缺省：真实宿主读 AGENT_FEISHU_WEBHOOK / AGENT_NOTIFY_WEBHOOK；
   * **注入了 modelClient 的宿主不读 env**——开发机残留 webhook 不得武装
   * 测试宿主（仪器纪律同日预算 / AGENT_UI_MCP）。要验证投递，显式传本字段。
   * 快照只报 `{ kind, armed }`，永不带 URL。
   */
  notify?: OfficeNotifyConfig;
  /**
   * 开 PR 的命令执行器。缺省 execFile(`gh`, args)。测试注入，禁止真打 GitHub。
   */
  githubPrRunner?: CommandRunner;
  /**
   * 开 PR 用的环境（只读 GITHUB_TOKEN / GH_TOKEN / AGENT_GITHUB_TOKEN）。
   * 真实宿主缺省 process.env；注入了 modelClient 的宿主缺省空对象，
   * 开发机残留令牌不得武装测试。
   */
  githubPrEnv?: NodeJS.ProcessEnv;
}

export interface UiServerHandle {
  server: Server;
  close(): Promise<void>;
}
