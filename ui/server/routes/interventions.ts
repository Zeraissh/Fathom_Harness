import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildHandoffPlan, buildHandoffTask, findHandoffAmong } from "../../../src/handoff.js";
import { observeWaitSeconds } from "../../../src/metrics.js";
import {
  resolvePlanShortEdits,
  type Plan,
  type PlanShortEditIgnored,
  type PlanShortEditPatch,
} from "../../../src/planner.js";
import { allPacks } from "../../../src/presets.js";
import type { RunStateEvent } from "../../../src/run-state.js";
import { buildThreadSketch, type ThreadEventLike } from "../../conversation-context.js";
import {
  badRequest,
  json,
  notFound,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";
import { approvalId, exactInputApprovalKey } from "../run-helpers.js";
import {
  APPROVAL_CANONICALIZATION_VERSION,
  APPROVAL_GRANT_POLICY_VERSION,
  MAX_APPROVAL_GRANTS_PER_RUN,
  type ExactInputApprovalRule,
  type HandoffProposalState,
  type PendingApproval,
  type PendingPlan,
  type StoredRun,
} from "../types.js";

export type InterventionsRoute = Extract<
  RouteMatch,
  | { type: "planApproval" }
  | { type: "handoff" }
  | { type: "autoApprove" }
  | { type: "answer" }
  | { type: "approval" }
>;

export interface InterventionsRouteDeps {
  runs: Map<string, StoredRun>;
  workdir: string;
  requestBodyMaxBytes: number;
  approvalGrantMaxUses: number;
  approvalGrantTtlMs: number;
  approvalClock: () => number;
  commitPlanShortEdits: (
    run: StoredRun,
    pending: PendingPlan,
    patches: readonly PlanShortEditPatch[],
  ) => void;
  adoptedPlanViews: (plan: Plan) => unknown[];
  dailyBudgetRefusal: () => { used: number; budget: number; now: Date } | null;
  rejectAtDailyBudget: (res: ServerResponse, info: { used: number; budget: number; now: Date }) => void;
  pushSyntheticEvent: (run: StoredRun, source: string, event: Record<string, unknown>) => number;
  broadcastLifecycle: (type: string, run: StoredRun) => void;
  effectiveHandoff: (run: StoredRun) => HandoffProposalState | null;
  hydrateArchive: (run: StoredRun) => Promise<void>;
  createRunFromBody: (
    parsed: Record<string, unknown>,
    extras?: Record<string, unknown>,
  ) => Promise<{ status: number; payload: unknown; headers?: Record<string, string | number | readonly string[]> }>;
  resolveApprovalRef: (run: StoredRun, ref: string) => { key?: string; pending?: PendingApproval };
  persistMeta: (run: StoredRun) => void;
  sweepInvalidApprovalGrants: (run: StoredRun, at: number) => void;
  applyDurableTransition: (run: StoredRun, event: RunStateEvent, at?: number) => void;
}

export async function handleInterventionsRoute(
  route: InterventionsRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: InterventionsRouteDeps,
): Promise<void> {
  switch (route.type) {
  case "planApproval": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);

    // 幂等与状态门，口径同工具审批（R-01）：已决 / 已收尾一律 409，
    // 不是静默成功——签字位上"我到底批没批"必须有确定答案
    if (run.planDecision) {
      return json(res, 409, { error: "Plan already decided" });
    }
    if (run.status === "done" || !run.pendingPlan) {
      return json(res, 409, { error: "No plan awaiting approval for this run" });
    }

    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { decision?: string; edits?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (parsed.decision !== "approve" && parsed.decision !== "reject") {
      return badRequest(res, 'decision must be "approve" or "reject"');
    }

    const pendingPlan = run.pendingPlan;
    let applied: PlanShortEditPatch[] = [];
    let ignored: PlanShortEditIgnored[] = [];
    // 批准才认 edits。先解析后动刀——非法短句 400 且门仍挂着，
    // 不能 200 开跑还假装改过。否决带 edits 直接丢掉，不挡拒签。
    if (parsed.decision === "approve") {
      const resolved = resolvePlanShortEdits(pendingPlan.plan, parsed.edits);
      if (!resolved.ok) return badRequest(res, resolved.error);
      applied = resolved.patches;
      ignored = resolved.ignored;
    }

    // 日预算门（评审：签字位是零副作用停点——批准即并行发射全部子任务，
    // 却曾是唯一不过预算门的执行入口）。只拦 approve：拒绝不花钱，永远可拒。
    // 429 时计划保持挂起——预算说的是"今天不行"，不是"这个计划不行"。
    if (parsed.decision === "approve" && run.dailyBudget !== false) {
      const budgetRefusal = deps.dailyBudgetRefusal();
      if (budgetRefusal) return deps.rejectAtDailyBudget(res, budgetRefusal);
    }

    if (parsed.decision === "approve" && applied.length) {
      deps.commitPlanShortEdits(run, pendingPlan, applied);
    }

    const at = Date.now();
    run.planDecision = { decision: parsed.decision, at };
    // 决策进事件流：刷新/重连后仍能看到谁在什么时候签的（V-02 的口径）
    deps.pushSyntheticEvent(run, "host", {
      type: "plan_approval_resolved",
      requestSeq: pendingPlan.requestSeq,
      decision: parsed.decision,
      actor: "user",
      at,
      ...(applied.length ? { edits: applied } : {}),
    });
    deps.applyDurableTransition(
      run,
      parsed.decision === "approve"
        ? { type: "plan_approved", at }
        : { type: "plan_rejected", at },
      at,
    );
    // OBS-02：计划确认门把整场 run 挂在这儿等一个人（同 approval 的口径）
    observeWaitSeconds("plan_gate", Date.now() - pendingPlan.at);
    pendingPlan.settle(parsed.decision);
    deps.broadcastLifecycle("run_updated", run);
    return json(res, 200, {
      acknowledged: true,
      plan: { subtasks: deps.adoptedPlanViews(pendingPlan.plan) },
      applied,
      ignored,
    });
  }

  case "handoff": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);

    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { decision?: string };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (parsed.decision !== "accept" && parsed.decision !== "decline") {
      return badRequest(res, 'decision must be "accept" or "decline"');
    }

    const proposal = deps.effectiveHandoff(run);
    if (!proposal || proposal.status !== "pending") {
      return json(res, 409, { error: "当前没有待确认的下一步" });
    }
    if (parsed.decision === "accept" && run.status === "running") {
      return json(res, 409, { error: "等这次调试结束再换段" });
    }

    if (parsed.decision === "decline") {
      const at = Date.now();
      run.handoffProposal = { ...proposal, status: "declined" };
      deps.pushSyntheticEvent(run, "host", {
        type: "handoff_resolved",
        id: proposal.id,
        decision: "decline",
        at,
      });
      deps.broadcastLifecycle("run_updated", run);
      return json(res, 200, { acknowledged: true });
    }

    if (run.dailyBudget !== false) {
      const budgetRefusal = deps.dailyBudgetRefusal();
      if (budgetRefusal) return deps.rejectAtDailyBudget(res, budgetRefusal);
    }

    const spec = findHandoffAmong(allPacks(), proposal.handoffId);
    if (!spec) {
      return json(res, 409, { error: "这份提议已经失效（领域包不再提供该下一步）" });
    }
    const sketch = buildThreadSketch(
      run.events.map((item) => ({ source: item.source, event: item.event as ThreadEventLike["event"] })),
    );
    const ctx = {
      summary: proposal.summary,
      parentTask: run.task,
      ...(sketch ? { sketch } : {}),
    };
    const injectedPlan = buildHandoffPlan(spec, ctx);
    const child = await deps.createRunFromBody(
      {
        task: buildHandoffTask(ctx),
        mode: "plan",
        planGate: false,
        concurrency: 1,
        verify: true,
        ...(run.workdir ? { workdir: run.workdir } : {}),
        ...(run.extraWorkdirs ? { extraWorkdirs: run.extraWorkdirs } : {}),
        ...(run.projectId ? { projectId: run.projectId } : {}),
        ...(run.effort ? { effort: run.effort } : {}),
        ...(run.contextTokenLimit !== undefined ? { contextTokenLimit: run.contextTokenLimit } : {}),
        ...(run.autoApprove ? { autoApprove: true } : {}),
      },
      { injectedPlan, parentRunId: run.id },
    );
    if (child.status !== 200) {
      if (child.headers) {
        for (const [name, value] of Object.entries(child.headers)) {
          res.setHeader(name, value);
        }
      }
      return json(res, child.status, child.payload);
    }
    const childRunId = (child.payload as { runId?: string }).runId;
    const at = Date.now();
    run.handoffProposal = {
      ...proposal,
      status: "accepted",
      ...(childRunId ? { childRunId } : {}),
    };
    deps.pushSyntheticEvent(run, "host", {
      type: "handoff_resolved",
      id: proposal.id,
      decision: "accept",
      ...(childRunId ? { childRunId } : {}),
      at,
    });
    deps.broadcastLifecycle("run_updated", run);
    return json(res, 200, { acknowledged: true, runId: childRunId });
  }

  /**
   * §5.2 澄清答复。状态门口径同计划门（R-01）：没有挂起的问题就 409，
   * 不是静默成功——"我到底答没答"必须有确定答案。
   */
  case "autoApprove": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    if (run.archived) return json(res, 409, { error: "归档运行不能改自动放行" });
    if (run.status !== "running") return json(res, 409, { error: "只有运行中的对话能改自动放行" });
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { enabled?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (typeof parsed.enabled !== "boolean") {
      return badRequest(res, 'enabled must be a boolean');
    }
    run.autoApprove = parsed.enabled;
    if (parsed.enabled) {
      const at = Date.now();
      for (const [key, pending] of [...run.pendingApprovals]) {
        observeWaitSeconds("approval", at - pending.at);
        pending.respond("allow");
        run.respondedApprovals.set(key, { decision: "allow", at });
        run.respondedToolUseIds.add(pending.toolUseId);
        run.pendingApprovals.delete(key);
        deps.pushSyntheticEvent(run, "host", {
          type: "approval_resolved",
          requestSeq: pending.requestSeq,
          toolUseId: pending.toolUseId,
          name: pending.name,
          decision: "allow",
          actor: "auto-run",
          at,
        });
        deps.applyDurableTransition(run, { type: "approval_resolved", approvalId: key }, at);
      }
    }
    deps.broadcastLifecycle("run_updated", run);
    deps.persistMeta(run);
    return json(res, 200, { acknowledged: true, autoApprove: run.autoApprove });
  }

  case "answer": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    if (run.status === "done" || !run.pendingQuestion) {
      return json(res, 409, { error: "No question awaiting an answer for this run" });
    }

    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { answers?: unknown; skip?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }

    const pendingQuestion = run.pendingQuestion;
    const count = pendingQuestion.questions.length;
    /**
     * skip = 委托方明确表示"你自己定"（整轮）。与超时同归 null，但**来源不同**，
     * 事件里照实记——把主动跳过写成"未应答"就是对委托方说谎（V-04）。
     */
    const skipped = parsed.skip === true;
    let answers: (string | null)[] | null = null;
    if (!skipped) {
      if (!Array.isArray(parsed.answers) || parsed.answers.length !== count) {
        return badRequest(
          res,
          `answers must be an array of ${count} items (null for unanswered), or pass {"skip": true}`,
        );
      }
      answers = parsed.answers.map((a) =>
        typeof a === "string" && a.trim() !== "" ? a.trim() : null,
      );
      // 一题都没答 = 等同整轮跳过，但不静默转换：让委托方显式点「让它自己定」
      if (!answers.some((a) => a !== null)) {
        return badRequest(res, 'at least one answer required, or pass {"skip": true}');
      }
    }

    deps.pushSyntheticEvent(run, "host", {
      type: "user_question_resolved",
      requestSeq: pendingQuestion.requestSeq,
      id: pendingQuestion.id,
      answers,
      skipped,
      actor: "user",
      at: Date.now(),
    });
    observeWaitSeconds("question", Date.now() - pendingQuestion.at);
    pendingQuestion.settle(answers);
    deps.broadcastLifecycle("run_updated", run);
    return json(res, 200, { acknowledged: true });
  }

  case "approval": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);

    // approvalRef 二义解析：带 `#seq` 走精确匹配（前端一律用这种）；
    // 不带则取该 toolUseId 下最新的挂起项——保持对裸 toolUseId 调用方的兼容
    const { key, pending } = deps.resolveApprovalRef(run, route.toolUseId);

    if (!pending) {
      // 不在 pending 中：检查是否已应答或 run 已结束（R-01 幂等 + 状态不允许）
      const bareId = route.toolUseId.split("#")[0]!;
      if (run.respondedApprovals.has(route.toolUseId) || run.respondedToolUseIds.has(bareId)) {
        return json(res, 409, { error: "Approval already decided" });
      }
      if (run.status === "done") {
        return json(res, 409, { error: "Run already finished; approvals are no longer accepted" });
      }
      return notFound(res, `Approval not found: ${route.toolUseId}`);
    }

    // R-01: 运行结束后任何审批 POST 返回 409
    if (run.status === "done") {
      return json(res, 409, { error: "Run already finished; approvals are no longer accepted" });
    }

    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { decision?: string; reason?: string; scope?: string };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (parsed.decision !== "allow" && parsed.decision !== "deny") {
      return badRequest(res, 'decision must be "allow" or "deny"');
    }
    if (parsed.scope !== undefined && parsed.scope !== "conversation") {
      return badRequest(res, 'scope must be omitted or "conversation"');
    }
    // resolveApprovalRef 发生在 await readBody 之前。两个并发 POST 都可能先拿到
    // 同一 pending 引用；在任何授权/应答副作用前原子复查，只有先恢复执行的
    // 那一个能赢，另一个稳定返回 409。
    if (!key || run.pendingApprovals.get(key) !== pending) {
      return json(res, 409, { error: "Approval already decided" });
    }

    /**
     * API 保留 `scope: "conversation"` 兼容名称；内部授权事实明确绑定当前
     * runId。archive continuation 是新 run，绝不继承。工具策略是最高权限，
     * 客户端 body 不能把 once 扩大成 exact-input。
     */
    const createsExactRule = parsed.decision === "allow" && parsed.scope === "conversation";
    if (createsExactRule && pending.grantPolicy.maxScope !== "exact-input") {
      return json(res, 409, {
        error: `Tool policy for "${pending.name}" permits one-time approval only`,
        maxScope: "once",
      });
    }
    if (createsExactRule && !pending.toolFingerprint) {
      return json(res, 409, {
        error: `Cannot create reusable approval for unknown tool definition: ${pending.name}`,
      });
    }
    const exactKey = exactInputApprovalKey(pending.name, pending.inputHash);
    const at = deps.approvalClock();
    if (createsExactRule) deps.sweepInvalidApprovalGrants(run, at);
    const existingGrant = createsExactRule ? run.autoAllow?.get(exactKey) : undefined;
    if (
      createsExactRule &&
      !existingGrant &&
      (run.autoAllow?.size ?? 0) >= MAX_APPROVAL_GRANTS_PER_RUN
    ) {
      return json(res, 409, { error: "Active approval grant limit reached" });
    }

    let resolvedGrant: ExactInputApprovalRule | undefined;
    let grantAction: "created" | "reused" | undefined;
    if (createsExactRule) {
      if (existingGrant) {
        resolvedGrant = existingGrant;
        grantAction = "reused";
      } else {
        resolvedGrant = {
          version: 1,
          canonicalizationVersion: APPROVAL_CANONICALIZATION_VERSION,
          policyVersion: APPROVAL_GRANT_POLICY_VERSION,
          grantId: randomUUID(),
          approvalId: approvalId(pending.toolUseId, pending.requestSeq),
          boundRunId: run.id,
          scope: "run",
          name: pending.name,
          inputScope: "exact-input",
          inputHash: pending.inputHash,
          toolFingerprint: pending.toolFingerprint!,
          issuedAt: at,
          expiresAt: at + pending.grantPolicy.maxTtlMs,
          maxUses: pending.grantPolicy.maxUses,
          usedUses: 0,
        };
        grantAction = "created";
        (run.autoAllow ??= new Map()).set(exactKey, resolvedGrant);
      }
    }
    // OBS-02：人做决定花了多久。只量真的做了决定的那些——run 结束时被判
    // expired 的挂起项没有终点，补一个"到关机为止"就是把宿主的作息编进曲线
    observeWaitSeconds("approval", Date.now() - pending.at);
    pending.respond(parsed.decision, parsed.reason);
    run.respondedApprovals.set(key!, {
      decision: parsed.decision,
      ...(parsed.reason ? { reason: parsed.reason } : {}),
      at,
    });
    run.respondedToolUseIds.add(pending.toolUseId);
    run.pendingApprovals.delete(key!);
    deps.broadcastLifecycle("run_updated", run);

    // V-02：决策进事件流。此前只写在浏览器内存里，刷新后已允许的审批
    // 会显示成"已过期"——审计记录必须由服务端持有，任意客户端重放一致
    deps.pushSyntheticEvent(run, "host", {
      type: "approval_resolved",
      requestSeq: pending.requestSeq,
      toolUseId: pending.toolUseId,
      name: pending.name,
      decision: parsed.decision,
      ...(parsed.reason ? { reason: parsed.reason } : {}),
      actor: "user",
      ...(resolvedGrant
        ? {
            scope: resolvedGrant.scope,
            inputScope: resolvedGrant.inputScope,
            inputHash: resolvedGrant.inputHash,
            grantId: resolvedGrant.grantId,
            boundRunId: resolvedGrant.boundRunId,
            canonicalizationVersion: resolvedGrant.canonicalizationVersion,
            policyVersion: resolvedGrant.policyVersion,
            toolFingerprint: resolvedGrant.toolFingerprint,
            issuedAt: resolvedGrant.issuedAt,
            expiresAt: resolvedGrant.expiresAt,
            maxUses: resolvedGrant.maxUses,
            usedUses: resolvedGrant.usedUses,
            remainingUses: resolvedGrant.maxUses - resolvedGrant.usedUses,
            grantAction,
          }
        : {}),
      at,
    });
    deps.applyDurableTransition(run, {
      type: "approval_resolved",
      approvalId: key!,
    }, at);

    const exactRules = run.autoAllow ? [...run.autoAllow.values()] : [];
    return json(res, 200, {
      acknowledged: true,
      // 旧客户端仍可读工具名数组；新客户端用 autoAllowExact 看真实匹配边界。
      ...(exactRules.length
        ? {
            autoAllow: [...new Set(exactRules.map((rule) => rule.name))],
            autoAllowExact: exactRules.map((rule) => ({
              ...rule,
            })),
          }
        : {}),
    });
  }
  }
}
