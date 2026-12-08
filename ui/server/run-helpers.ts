import type Anthropic from "@anthropic-ai/sdk";
import { createHash } from "node:crypto";
import { serializeTurnEventForArchive } from "../../src/archive-event.js";
import {
  durableNodeFromPlanNode,
  durablePlanFromPlan,
  handoffsFromPlanNodes,
  planNodesFromDurable,
  type PlanNodeState,
  type SubTask,
} from "../../src/planner.js";
import type { AgentConfig, ModelClient, SharedRunBudget, Tool, TurnEvent } from "../../src/types.js";
import type { Verdict } from "../../src/verifier.js";
import type { ArchivedApprovalGrant, ArchivedCheckpoint } from "../history.js";

export const APPROVAL_CANONICALIZATION_VERSION = 1 as const;
export const APPROVAL_GRANT_POLICY_VERSION = 1 as const;
export const MAX_APPROVAL_GRANT_MAX_USES = 100;
export const MAX_APPROVAL_GRANTS_PER_RUN = 100;

export function localDayKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * 把 ModelClient 包成"每次调用把 usage 交给回调"的版本（评审 2026-08-24
 * real-bug：describe_image 拿到 turn 只取文本，usage 原地丢弃——视觉调用发生
 * 在工具执行内部，不经 done/verification 任何记账路径，带 base64 图片的
 * input 动辄数千上万 token，恰是成本告警要抓的对象，却全程隐形）。
 */
export function meterModelClient(
  client: ModelClient,
  onUsage: (u: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheCreationTokens: number;
  }) => void,
): ModelClient {
  return {
    // 三个参数必须原样透传。此前这里只接 `req`：`onDelta` 被吞掉等于 Web 上
    // 没有流式（直播条与对话末尾的实时段全空），`signal` 被吞掉等于停止按钮
    // 掐不掉在飞的那个请求——ModelClient 的签名注释里写得很清楚"没有它，
    // 停止就只是句空话"。装饰器最容易犯的错就是收窄被装饰者的契约。
    send: async (req, onDelta, signal) => {
      const turn = await client.send(req, onDelta, signal);
      onUsage({
        inputTokens: turn.usage.input_tokens,
        outputTokens: turn.usage.output_tokens,
        cacheReadTokens: turn.usage.cache_read_input_tokens ?? 0,
        cacheCreationTokens: turn.usage.cache_creation_input_tokens ?? 0,
      });
      return turn;
    },
  };
}

/** 计划被否决的哨兵——不是错误，是决定，所以要与 error 路径区分开 */
export class PlanRejectedError extends Error {
  constructor(readonly cause_: "rejected" | "expired" | "stopped") {
    super(
      cause_ === "rejected"
        ? "计划被委托方否决"
        : cause_ === "stopped"
          ? "委托方已停止这次运行"
          : "计划确认门未应答即结束",
    );
    this.name = "PlanRejectedError";
  }
}

/**
 * 计划门两种收场的 stopReason：否决与未应答必须分开——没人拒绝过的计划
 * 不能写成"未获批准"（把宿主收尾说成委托方的决定，V-04 同族）。
 * 提成纯函数是因为 expired 的唯一触发路径是宿主关停：SSE 已断、HTTP 已关，
 * 集成测试观测不到那条缓冲事件，只能在这一层钉住映射（B2 落盘后它会浮出水面）。
 */
export function planGateStopReason(
  cause: "rejected" | "expired" | "stopped",
): "plan_rejected" | "plan_gate_expired" | "aborted" {
  if (cause === "expired") return "plan_gate_expired";
  if (cause === "stopped") return "aborted";
  return "plan_rejected";
}

/** 审批唯一键：同一 toolUseId 在返工轮再次出现时，靠 requestSeq 区分 */
export function approvalId(toolUseId: string, requestSeq: number): string {
  return `${toolUseId}#${requestSeq}`;
}

/**
 * 递归规范化 JSON：对象键逐层排序，数组顺序保持不变。
 *
 * 先走一次原生 JSON 序列化/解析，是为了继承 JSON 对 undefined、稀疏数组、
 * -0 等边界的既有语义；循环引用、BigInt 等非 JSON 输入继续抛错并 fail closed。
 * 工具输入来自模型 JSON 协议，正常路径不会包含这些非 JSON 值。
 */
export function canonicalizeApprovalInput(input: unknown): string {
  const json = JSON.stringify(input);
  if (json === undefined) throw new TypeError("Approval input must be JSON-serializable");
  const normalized = JSON.parse(json) as unknown;

  const encode = (value: unknown): string => {
    if (value === null || typeof value !== "object") {
      const primitive = JSON.stringify(value);
      if (primitive === undefined) throw new TypeError("Approval input must contain JSON values only");
      return primitive;
    }
    if (Array.isArray(value)) return `[${value.map(encode).join(",")}]`;
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${encode(record[key])}`)
      .join(",")}}`;
  };

  return encode(normalized);
}

/** 审计字段只哈希输入；运行期规则键另行绑定工具名，避免同参数跨工具串权。 */
export function approvalInputHash(input: unknown): string {
  return `sha256:${createHash("sha256").update(canonicalizeApprovalInput(input)).digest("hex")}`;
}

/** 长度前缀避免工具名与 hash 的字符串拼接出现边界歧义。 */
export function exactInputApprovalKey(name: string, inputHash: string): string {
  return `${name.length}:${name}:${inputHash}`;
}

/**
 * SSE 重放时：档案里还没标 autoResolved 的 request，只要后面已有
 * resolved/expired，就在出站帧上补上。客户端即使被 500ms 超时切批，
 * 也不会先画出一张已决的幽灵卡。不回写 run.events。
 */
export function annotateApprovalReplay<T extends { seq: number; event: Record<string, unknown> }>(
  events: readonly T[],
): T[] {
  const resolved = new Map<string, Record<string, unknown>>();
  const byTool = new Map<string, Record<string, unknown>[]>();
  for (const item of events) {
    const ev = item.event;
    if (ev.type !== "approval_resolved" && ev.type !== "approval_expired") continue;
    const toolUseId = String(ev.toolUseId ?? "");
    if (!toolUseId) continue;
    const requestSeq = Number(ev.requestSeq);
    if (Number.isFinite(requestSeq)) resolved.set(`${toolUseId}#${requestSeq}`, ev);
    else {
      const list = byTool.get(toolUseId) ?? [];
      list.push(ev);
      byTool.set(toolUseId, list);
    }
  }
  if (resolved.size === 0 && byTool.size === 0) return events.slice();
  return events.map((item) => {
    const ev = item.event;
    if (ev.type !== "approval_request" || ev.autoResolved === true) return item;
    const toolUseId = String(ev.toolUseId ?? "");
    const exact = resolved.get(`${toolUseId}#${item.seq}`);
    const fallback = byTool.get(toolUseId);
    const hit = exact ?? (fallback?.length === 1 ? fallback[0] : undefined);
    if (!hit) return item;
    return {
      ...item,
      event: {
        ...ev,
        autoResolved: true,
        decision: hit.type === "approval_expired" ? "deny" : (hit.decision ?? "allow"),
        actor: hit.actor,
        ...(hit.type === "approval_expired" ? { expired: true } : {}),
      },
    };
  });
}

/** 工具定义变化后旧 grant 必须失效；摘要不包含 execute 函数或任何 secret。 */
export function approvalToolFingerprint(tool: Tool): string {
  const definition = canonicalizeApprovalInput({
    policyVersion: APPROVAL_GRANT_POLICY_VERSION,
    name: tool.name,
    description: tool.description,
    inputSchema: tool.inputSchema,
    permission: tool.permission,
    parallelSafe: tool.parallelSafe,
    approvalPolicy: tool.approvalPolicy ?? { maxScope: "once" },
  });
  return `sha256:${createHash("sha256").update(definition).digest("hex")}`;
}

/**
 * verifier 来源判定。写成前缀/后缀两用是为并行编排预留——那里的来源形如
 * "s1/verifier"，若只比对字面量 "verifier"，子任务的 verifier 审批会被
 * 错误地挂进待办表，而它内部已自答 → 双响。
 */
export function isVerifierSource(source: string): boolean {
  return source === "verifier" || source.endsWith("/verifier");
}

/**
 * 执行者谱系（会话中心化的核心概念）：main 与 rework 段——含续跑段，它们也以
 * main 发出——构成**对话**；verifier / planner / 计划子任务（sN/…）不属于对话。
 * 会话正史与检查点只从这些段捕获：返工段的正史此前根本没被记，返工后再续跑
 * 接的是陈旧正史。
 */
export function isExecutorLineageSource(source: string): boolean {
  return source === "main" || source === "rework";
}

/**
 * meta.json 里的裁决是落盘再读回的 unknown（restoreArchivedRuns 只做了类型断言）。
 * 拿它给执行者写摘要之前先验形状：坏档案该让派生少一段话，不该炸掉派生本身。
 */
export function isVerdictShape(value: unknown): value is Verdict {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.passed === "boolean" && typeof v.summary === "string" && Array.isArray(v.issues);
}

/** planner/verifier 都在各自 drain 循环里自答 deny；宿主不得抢答或为其建 grant。 */
export function isInternallyResolvedApprovalSource(source: string): boolean {
  return isVerifierSource(source) || source === "planner" || source.endsWith("/planner");
}

export type RunOutcome = "completed" | "partial" | "blocked" | "error" | "closed" | "rejected";

/**
 * stopReason → run 级结果必须 fail-closed。只有明确的 completed 才能标绿；新增
 * stopReason 若尚未在这里分类，会安全地落到 error，而不是被默认冒充完成。
 */
export function runOutcomeForStopReason(reason?: string): RunOutcome {
  switch (reason) {
    case "completed":
      return "completed";
    case "partial":
      return "partial";
    case "blocked":
      return "blocked";
    case "aborted":
    case "plan_gate_expired":
      return "closed";
    case "plan_rejected":
      return "rejected";
    default:
      return "error";
  }
}

export {
  durableNodeFromPlanNode,
  durablePlanFromPlan,
  handoffsFromPlanNodes,
  planNodesFromDurable,
};

export function evidenceFromVerifiedStep(result: {
  finalPassed: boolean;
  main: { completion?: { summary?: string; artifacts?: string[] } | null };
  verifications: Array<{ verdict?: { summary?: string; issues?: string[] } | null }>;
}): string | undefined {
  const parts: string[] = [];
  const completion = result.main.completion;
  if (completion?.summary) parts.push(completion.summary);
  if (completion?.artifacts?.length) parts.push(`产物：${completion.artifacts.join("、")}`);
  const verdict = result.verifications.at(-1)?.verdict;
  if (verdict?.summary) parts.push(`裁决：${verdict.summary}`);
  if (verdict?.issues?.length) parts.push(`问题：${verdict.issues.join("；")}`);
  return parts.length ? parts.join(" · ") : undefined;
}

/** plan_result 步骤 → PlanNodeState（重规划种子） */
export function planNodesFromOutcome(input: {
  subtasks: SubTask[];
  steps: Array<{
    id: string;
    passed: boolean;
    completion?: { summary?: string; artifacts?: string[] } | null;
    verdict?: { summary?: string; issues?: string[] } | null;
  }>;
  skipped: { id: string }[];
}): { nodes: PlanNodeState[]; handoffs: Record<string, string> } {
  const stepById = new Map(input.steps.map((s) => [s.id, s]));
  const skipped = new Set(input.skipped.map((s) => s.id));
  const handoffs: Record<string, string> = {};
  const nodes: PlanNodeState[] = input.subtasks.map((t) => {
    const st = stepById.get(t.id);
    let status: PlanNodeState["status"] = "pending";
    if (skipped.has(t.id)) status = "skipped";
    else if (st) status = st.passed ? "passed" : "failed";
    const evidenceParts: string[] = [];
    if (st?.completion?.summary) evidenceParts.push(st.completion.summary);
    if (st?.completion?.artifacts?.length) evidenceParts.push(`产物：${st.completion.artifacts.join("、")}`);
    if (st?.verdict?.summary) evidenceParts.push(`裁决：${st.verdict.summary}`);
    if (st?.verdict?.issues?.length) evidenceParts.push(`问题：${st.verdict.issues.join("；")}`);
    const evidenceSummary = evidenceParts.length ? evidenceParts.join(" · ") : undefined;
    if (st?.passed && st.completion?.summary) {
      handoffs[t.id] = st.completion.summary;
    } else if (st?.passed && evidenceSummary) {
      handoffs[t.id] = evidenceSummary;
    }
    return {
      id: t.id,
      title: t.title,
      pack: t.pack ?? null,
      description: t.description,
      acceptance: [...t.acceptance],
      dependsOn: [...t.dependsOn],
      ...(t.resources ? { resources: [...t.resources] } : {}),
      status,
      ...(evidenceSummary ? { evidenceSummary } : {}),
    };
  });
  return { nodes, handoffs };
}

export function nonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

const SHA256_FIELD = /^sha256:[0-9a-f]{64}$/;

/** meta/checkpoint 是外部输入；坏 grant 逐条丢弃，绝不影响普通会话恢复。 */
export function archivedApprovalGrantFromUnknown(value: unknown): ArchivedApprovalGrant | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (
    raw.version !== 1 ||
    raw.canonicalizationVersion !== APPROVAL_CANONICALIZATION_VERSION ||
    raw.policyVersion !== APPROVAL_GRANT_POLICY_VERSION ||
    typeof raw.grantId !== "string" || raw.grantId.length < 1 || raw.grantId.length > 128 ||
    typeof raw.approvalId !== "string" || raw.approvalId.length < 1 || raw.approvalId.length > 512 ||
    typeof raw.boundRunId !== "string" || raw.boundRunId.length < 1 || raw.boundRunId.length > 128 ||
    raw.scope !== "run" ||
    typeof raw.name !== "string" || raw.name.length < 1 || raw.name.length > 512 ||
    raw.inputScope !== "exact-input" ||
    typeof raw.inputHash !== "string" || !SHA256_FIELD.test(raw.inputHash) ||
    typeof raw.toolFingerprint !== "string" || !SHA256_FIELD.test(raw.toolFingerprint) ||
    !nonNegativeInteger(raw.issuedAt) ||
    !nonNegativeInteger(raw.expiresAt) ||
    raw.expiresAt <= raw.issuedAt ||
    !nonNegativeInteger(raw.maxUses) || raw.maxUses < 1 || raw.maxUses > MAX_APPROVAL_GRANT_MAX_USES ||
    !nonNegativeInteger(raw.usedUses) || raw.usedUses > raw.maxUses
  ) {
    return undefined;
  }
  return {
    version: 1,
    canonicalizationVersion: APPROVAL_CANONICALIZATION_VERSION,
    policyVersion: APPROVAL_GRANT_POLICY_VERSION,
    grantId: raw.grantId,
    approvalId: raw.approvalId,
    boundRunId: raw.boundRunId,
    scope: "run",
    name: raw.name,
    inputScope: "exact-input",
    inputHash: raw.inputHash,
    toolFingerprint: raw.toolFingerprint,
    issuedAt: raw.issuedAt,
    expiresAt: raw.expiresAt,
    maxUses: raw.maxUses,
    usedUses: raw.usedUses,
  };
}

/** meta.json 是可被手工修改的外部输入；恢复前不能只信 TypeScript cast。 */
export function checkpointFromUnknown(value: unknown): ArchivedCheckpoint | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const budget = raw.runBudget;
  if (!budget || typeof budget !== "object" || Array.isArray(budget)) return undefined;
  const b = budget as Record<string, unknown>;
  if (
    !nonNegativeInteger(raw.segmentIndex) ||
    !nonNegativeInteger(raw.conversationTurn) ||
    raw.conversationTurn < 1 ||
    !nonNegativeInteger(raw.contextInputTokens) ||
    !nonNegativeInteger(b.usedTurns) ||
    !nonNegativeInteger(b.usedTokens) ||
    (b.maxTurns !== undefined && (!nonNegativeInteger(b.maxTurns) || b.maxTurns < 1)) ||
    (b.maxTokens !== undefined && (!nonNegativeInteger(b.maxTokens) || b.maxTokens < 1))
  ) {
    return undefined;
  }
  const approvalGrants = Array.isArray(raw.approvalGrants)
    ? raw.approvalGrants
        .slice(0, MAX_APPROVAL_GRANTS_PER_RUN)
        .map(archivedApprovalGrantFromUnknown)
        .filter((grant): grant is ArchivedApprovalGrant => Boolean(grant))
    : [];
  return {
    segmentIndex: raw.segmentIndex,
    conversationTurn: raw.conversationTurn,
    contextInputTokens: raw.contextInputTokens,
    runBudget: {
      ...(b.maxTurns !== undefined ? { maxTurns: b.maxTurns as number } : {}),
      ...(b.maxTokens !== undefined ? { maxTokens: b.maxTokens as number } : {}),
      usedTurns: b.usedTurns,
      usedTokens: b.usedTokens,
    },
    ...(approvalGrants.length ? { approvalGrants } : {}),
  };
}

export function stricterLimit(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

/** 重启不能成为放宽旧上限或绕过当前宿主新上限的办法。 */
export function restoredBudget(
  checkpoint: ArchivedCheckpoint,
  current: Pick<AgentConfig, "maxTotalTurns" | "maxTokensBudget">,
): SharedRunBudget {
  // 检查点里的旧上限必须跟着档案走——重启宿主（甚至不再配 env）不能洗掉旧账。
  // 旧上限不再是死路：用尽后发送会自动续一段跑道（autoExtendIfExhausted）。
  const maxTurns = stricterLimit(checkpoint.runBudget.maxTurns, current.maxTotalTurns);
  const maxTokens = stricterLimit(checkpoint.runBudget.maxTokens, current.maxTokensBudget);
  return {
    ...(maxTurns !== undefined ? { maxTurns } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    usedTurns: checkpoint.runBudget.usedTurns,
    usedTokens: checkpoint.runBudget.usedTokens,
  };
}

/**
 * 预算耗尽是会话唯一会被挡住的结构性原因，所以文案必须说清**哪个预算、怎么提**：
 * 只报"用尽"等于把人晾在那里。
 *
 * 2026-09-04：主路径改成「追加预算 / 同目录新开对话」——要求改 env 并重启宿主
 * 对长任务太狠（委托方截图：594k/500k 卡死、只能另起或重启）。env 名仍写出，
 * 但是作为**抬默认上限**的后手，不是当场续跑的唯一办法。
 */
export function exhaustedBudgetReason(budget: SharedRunBudget): string | null {
  if (budget.maxTurns !== undefined && budget.usedTurns >= budget.maxTurns) {
    return (
      `执行谱系的总轮次预算已用尽（${budget.usedTurns}/${budget.maxTurns}）。` +
      "已完成的写入不会回滚。要继续这场对话请点「追加预算」后再发指令；" +
      "或「新建对话」在同一工作目录开新会话（产物还在）。" +
      "若希望默认上限更高，设置 AGENT_TOTAL_MAX_TURNS 后重启宿主"
    );
  }
  if (budget.maxTokens !== undefined && budget.usedTokens >= budget.maxTokens) {
    return (
      `执行谱系的总 token 预算已用尽（${budget.usedTokens}/${budget.maxTokens}）。` +
      "已完成的写入不会回滚。要继续这场对话请点「追加预算」后再发指令；" +
      "或「新建对话」在同一工作目录开新会话（产物还在）。" +
      "若希望默认上限更高，设置 AGENT_TOTAL_TOKEN_BUDGET 后重启宿主"
    );
  }
  return null;
}

/**
 * 给执行谱系**当场**加一段跑道：新上限 = 已用量 + 追加量。
 * 这样无论当前 max 是否已被 used 超过，追加后一定解除 exhaustedBudgetReason。
 * 纯函数——服务端接线与单测共用。
 */
/**
 * 续跑时若谱系额度已尽，当场续一段跑道再放行——不要把「发下一条」变成
 * 先点「追加预算」的两步手续。日预算门仍是跨 run 总闸，这里只解会话卡死。
 */
export function autoExtendIfExhausted(
  budget: SharedRunBudget,
  defaults: { addTokens: number; addTurns: number },
): { budget: SharedRunBudget; extended: boolean } {
  const tokenOut = budget.maxTokens !== undefined && budget.usedTokens >= budget.maxTokens;
  const turnOut = budget.maxTurns !== undefined && budget.usedTurns >= budget.maxTurns;
  if (!tokenOut && !turnOut) return { budget, extended: false };
  return {
    budget: extendSharedRunBudget(budget, {
      ...(tokenOut ? { addTokens: defaults.addTokens } : {}),
      ...(turnOut ? { addTurns: defaults.addTurns } : {}),
    }),
    extended: true,
  };
}

export function extendSharedRunBudget(
  budget: SharedRunBudget,
  opts: { addTokens?: number; addTurns?: number },
): SharedRunBudget {
  const next: SharedRunBudget = {
    usedTurns: budget.usedTurns,
    usedTokens: budget.usedTokens,
    ...(budget.maxTurns !== undefined ? { maxTurns: budget.maxTurns } : {}),
    ...(budget.maxTokens !== undefined ? { maxTokens: budget.maxTokens } : {}),
  };
  const addTokens = opts.addTokens ?? 0;
  const addTurns = opts.addTurns ?? 0;
  if (addTokens > 0) {
    next.maxTokens = next.usedTokens + addTokens;
  }
  if (addTurns > 0) {
    next.maxTurns = next.usedTurns + addTurns;
  }
  return next;
}

export interface PlanSummarySubtask {
  id: string;
  title?: string;
  pack?: string | null;
  description?: string;
}

export interface PlanSummaryStep {
  id: string;
  title?: string;
  pack?: string | null;
  passed?: boolean;
  reworks?: number;
  stopReason?: string;
  completion?: { summary?: string; artifacts?: string[] } | null;
  verdict?: { passed?: boolean; summary?: string; issues?: string[] } | null;
}

/**
 * 计划编排的对话种子（会话中心化语义 B）。plan run 没有单一执行者正史可续——
 * 续的是**对话**，不是 DAG：下一轮以这份结构化摘要开局，按单执行者执行。
 * 只放事实（子任务 / 结局 / 交接摘要 / 裁决 / 未执行项），不替执行者下结论。
 * 纯函数：活 run 收尾时与归档重建时共用，两边看到的是同一份文本。
 */
export function buildPlanSummary(input: {
  task: string;
  stopReason?: string | undefined;
  subtasks: PlanSummarySubtask[];
  steps: PlanSummaryStep[];
  skipped: { id: string; title?: string }[];
  completed: boolean;
  plannerFailure?: string | undefined;
}): string {
  const byId = new Map(input.subtasks.map((s) => [s.id, s]));
  const lines: string[] = [
    `【本对话此前是一次计划编排】原任务：${input.task}`,
    `编排结局：${input.completed ? "全部子任务执行并通过核查" : "未全部完成"}` +
      (input.stopReason ? `（终止原因 ${input.stopReason}）` : ""),
  ];
  if (input.plannerFailure) lines.push(`拆解未产出可执行计划：${input.plannerFailure}`);
  if (input.steps.length > 0) {
    lines.push("已执行的子任务：");
    for (const st of input.steps) {
      const sub = byId.get(st.id);
      const title = st.title ?? sub?.title ?? "";
      const pack = st.pack ?? sub?.pack;
      const head =
        `- ${st.id}${title ? ` ${title}` : ""}${pack ? `（包 ${pack}）` : ""}：` +
        `${st.passed ? "核查通过" : "核查未通过"}` +
        `${st.reworks ? ` · 返工 ${st.reworks} 轮` : ""}` +
        `${st.stopReason ? ` · 执行终止 ${st.stopReason}` : ""}`;
      lines.push(head);
      if (st.completion?.summary) lines.push(`  交接摘要：${st.completion.summary}`);
      if (st.completion?.artifacts?.length) lines.push(`  产物：${st.completion.artifacts.join("、")}`);
      if (st.verdict?.summary) lines.push(`  裁决：${st.verdict.summary}`);
      if (st.verdict?.issues?.length) lines.push(`  裁决列出的问题：${st.verdict.issues.join("；")}`);
    }
  }
  if (input.skipped.length > 0) {
    lines.push(`未执行的子任务：${input.skipped.map((s) => `${s.id}${s.title ? ` ${s.title}` : ""}`).join("、")}`);
  }
  lines.push(
    "从本轮起你以单一执行者继续这场对话；上述子任务的产物就在工作目录里，请据实核对后再动手，不要凭摘要臆断。",
  );
  return lines.join("\n");
}

export function isMessageHistory(value: unknown): value is Anthropic.MessageParam[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((message) => {
      if (!message || typeof message !== "object" || Array.isArray(message)) return false;
      const raw = message as Record<string, unknown>;
      if (raw.role !== "user" && raw.role !== "assistant") return false;
      if (typeof raw.content === "string") return true;
      return (
        Array.isArray(raw.content) &&
        raw.content.every(
          (block) =>
            Boolean(block) &&
            typeof block === "object" &&
            !Array.isArray(block) &&
            typeof (block as Record<string, unknown>).type === "string",
        )
      );
    })
  );
}

/** 把 TurnEvent 投影为可序列化对象，approval_request 去掉 respond 回调 */
/** 档案投影与 CLI 共用（delta 不占 seq；done 不带正史）。 */
export function serializeEvent(
  _source: string,
  event: TurnEvent,
  segmentIndex: number,
): Record<string, unknown> {
  return serializeTurnEventForArchive(_source, event, segmentIndex);
}

/**
 * 信息队列的崩溃恢复重建：message_queued(mode:"queue") 追加、
 * message_queue_updated 整表替换（含自动续跑成功后的清空）——重放结束的
 * pending 就是崩溃那一刻仍排队的消息。steer 已注入正史的不可撤，不在此重建。
 */
export function rebuildMessageQueue(events: ReadonlyArray<{ event: unknown }>): string[] {
  const pending: string[] = [];
  for (const e of events) {
    const ev = e.event as { type?: string; mode?: string; text?: unknown; pending?: unknown } | undefined;
    if (ev?.type === "message_queued" && ev.mode === "queue" && typeof ev.text === "string") {
      pending.push(ev.text);
    } else if (ev?.type === "message_queue_updated" && Array.isArray(ev.pending)) {
      pending.length = 0;
      pending.push(...ev.pending.map(String));
    }
  }
  return pending;
}
