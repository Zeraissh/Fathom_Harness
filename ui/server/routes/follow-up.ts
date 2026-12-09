import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { getPack, type DomainPack } from "../../../src/presets.js";
import {
  canReopenSameRun,
  canRestorePlanGate,
  canSameRunResume,
  planResumeFacts,
} from "../../../src/run-state.js";
import { RunHistoryWriter, type ArchivedApprovalGrant, type ArchivedCheckpoint } from "../../history.js";
import {
  badRequest,
  json,
  notFound,
  operationalLog,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";
import type { StoredRun } from "../types.js";

export type FollowUpRoute = Extract<RouteMatch, { type: "followUp" }>;

export interface FollowUpTurnOpts {
  verify: boolean;
  orchestrate?: boolean;
  planGate?: boolean;
  concurrency?: number | "auto";
  replan?: boolean;
  driverEpoch?: number;
  previousVerdict?: any;
}

export interface FollowUpRouteDeps {
  workdir: string;
  historyRoot: string | null;
  requestBodyMaxBytes: number;
  realHost: boolean;
  pack: DomainPack | undefined;
  runs: Map<string, StoredRun>;
  metrics: { runsStarted: number };
  hostResources: { release: (resources: string[], holder: string) => void };
  isExecutionHealthy: () => boolean;
  getProcessExecutionStatus: () => { probe: { reason?: string } };
  refreshExecutionHealth: (force?: boolean) => Promise<void>;
  turnDriverInFlight: (run: StoredRun) => boolean;
  tryClaimTurnDriver: (run: StoredRun) => number | null;
  releaseTurnDriver: (run: StoredRun, epoch: number) => void;
  conversationHasCompletedPlan: (run: StoredRun) => boolean;
  enqueueRunningMessage: (res: ServerResponse, run: StoredRun, text: string, mode: "steer" | "queue") => void;
  archivedForkBlockReason: (run: StoredRun) => string | null;
  prepareLineageBudgetForContinuation: (run: StoredRun) => void;
  dailyBudgetRefusal: () => unknown;
  rejectAtDailyBudget: (res: ServerResponse, refusal: any) => void;
  acquireRunAdmission: () => (() => void) | null;
  rejectAtCapacity: (res: ServerResponse) => void;
  hydrateArchive: (run: StoredRun) => Promise<void>;
  archivedCheckpointHistory: (run: StoredRun) => StoredRun["history"];
  archivedPlanSummary: (run: StoredRun) => string | undefined;
  applyFollowUpAssembly: (
    run: StoredRun,
    parsed: Record<string, unknown>,
    feedback: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  applyFollowUpCite: (run: StoredRun, citedRunIds: unknown) => Promise<void>;
  acquireRunResources: (res: ServerResponse, holderId: string, resources: string[]) => "acquired" | "refused";
  refuseOrWarnSharedWorkdir: (res: ServerResponse, runId: string, targetWorkdir: string, excludeRunId?: string) => boolean;
  planNodesFromDurable: (nodes: any[]) => any[];
  handoffsFromPlanNodes: (nodes: any[]) => any;
  planFromNodes: (nodes: any[]) => any;
  reportHistoryError: (error: Error) => void;
  persistMeta: (run: StoredRun) => void;
  broadcastLifecycle: (type: "run_created" | "run_updated", run: StoredRun) => void;
  withFallbackAttribution: <T>(run: StoredRun, fn: () => Promise<T>) => Promise<T>;
  startConversationTurn: (run: StoredRun, feedback: string, opts: FollowUpTurnOpts) => Promise<void>;
  startSameRunResume: (
    run: StoredRun,
    feedback: string,
    grantAudit?: readonly ArchivedApprovalGrant[],
    opts?: FollowUpTurnOpts,
  ) => Promise<void>;
  startForkedContinuation: (
    child: StoredRun,
    feedback: string,
    grantAudit?: readonly ArchivedApprovalGrant[],
    opts?: FollowUpTurnOpts,
  ) => Promise<void>;
  resumeBudgetForContinuation: (checkpoint: ArchivedCheckpoint) => any;
  designFacadeOf: (run: StoredRun) => boolean;
  createArchiveWriter: (runId: string) => RunHistoryWriter | undefined;
  seedDurableState: (run: StoredRun) => void;
  verdictJudging: (run: StoredRun, turn: number) => any;
  runSummary: (run: StoredRun) => Record<string, unknown>;
}

export async function handleFollowUpRoute(
  route: FollowUpRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: FollowUpRouteDeps,
): Promise<void> {
  const run = deps.runs.get(route.runId);
  if (!run) return notFound(res, `Run not found: ${route.runId}`);

  /**
   * 信息队列：运行中追问按 mode 走 steer（插队）或 queue（排队），
   * 均落 durable 事件；编排类选项运行中当场 409。
   */
  if (!run.archived && deps.turnDriverInFlight(run)) {
    let earlyBody: string;
    try {
      earlyBody = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let earlyParsed: { text?: unknown; mode?: unknown; planMode?: unknown; multiAgent?: unknown };
    try {
      earlyParsed = JSON.parse(earlyBody);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (typeof earlyParsed.text !== "string" || !earlyParsed.text.trim()) {
      return badRequest(res, 'Missing or invalid "text" field');
    }
    const earlyMode = earlyParsed.mode ?? "queue";
    if (earlyMode !== "steer" && earlyMode !== "queue") {
      return badRequest(res, '运行中 mode 只接受 "steer"（插队重想）或 "queue"（排队等待，缺省）；编排模式的追加请等本轮结束');
    }
    const earlyWantsPlan =
      earlyParsed.planMode === true || earlyParsed.multiAgent === true || earlyParsed.mode === "plan";
    if (earlyWantsPlan && !deps.conversationHasCompletedPlan(run)) {
      return json(res, 409, { error: "运行进行中，编排模式的追加请等本轮结束（或改用排队/插队）" });
    }
    return deps.enqueueRunningMessage(res, run, earlyParsed.text.trim(), earlyMode);
  }

  if (run.archived) {
    const blockReason = deps.archivedForkBlockReason(run);
    if (blockReason) return json(res, 409, { error: blockReason });
  } else {
    deps.prepareLineageBudgetForContinuation(run);
  }

  let body: string;
  try {
    body = await readBody(req, deps.requestBodyMaxBytes);
  } catch (error) {
    return requestBodyFailure(res, error);
  }
  let parsed: {
    text?: string;
    verify?: unknown;
    autoApprove?: unknown;
    planMode?: unknown;
    multiAgent?: unknown;
    planGate?: unknown;
    mode?: unknown;
    replan?: unknown;
    pack?: unknown;
    autoPack?: unknown;
    workdir?: unknown;
    extraWorkdirs?: unknown;
    projectId?: unknown;
    effort?: unknown;
    rubric?: unknown;
    citedRunIds?: unknown;
  };
  try {
    parsed = JSON.parse(body);
  } catch {
    return badRequest(res, "Invalid JSON body");
  }
  if (!parsed.text || typeof parsed.text !== "string" || !parsed.text.trim()) {
    return badRequest(res, 'Missing or invalid "text" field');
  }
  if (parsed.verify !== undefined && typeof parsed.verify !== "boolean") {
    return badRequest(res, '"verify" 必须是布尔值');
  }
  if (parsed.autoApprove !== undefined && typeof parsed.autoApprove !== "boolean") {
    return badRequest(res, '"autoApprove" 必须是布尔值');
  }
  if (parsed.planMode !== undefined && typeof parsed.planMode !== "boolean") {
    return badRequest(res, '"planMode" 必须是布尔值');
  }
  if (parsed.multiAgent !== undefined && typeof parsed.multiAgent !== "boolean") {
    return badRequest(res, '"multiAgent" 必须是布尔值');
  }
  if (parsed.replan !== undefined && typeof parsed.replan !== "boolean") {
    return badRequest(res, '"replan" 必须是布尔值');
  }
  if (parsed.replan === true && !run.planNodes?.length) {
    return badRequest(res, "replan 需要上一份计划的节点状态；本对话还没有可重规划的计划");
  }
  const wantsNewPlan = parsed.multiAgent === true || parsed.planMode === true || parsed.mode === "plan";
  const turnOrchestrate = wantsNewPlan && !deps.conversationHasCompletedPlan(run);
  const turnPlanGate =
    (parsed.planMode === true || parsed.planGate === true) &&
    (turnOrchestrate || parsed.replan === true);
  if (turnPlanGate && !turnOrchestrate && parsed.replan !== true) {
    return badRequest(res, "planGate 仅在编排（planMode 或 multiAgent）下有意义");
  }
  const turnConcurrency: number | "auto" | undefined = parsed.multiAgent === true
    ? "auto"
    : turnOrchestrate || parsed.replan === true
      ? 1
      : undefined;
  const feedback = parsed.text.trim();
  const turnVerify = typeof parsed.verify === "boolean" ? parsed.verify : run.verify;
  const applyTurnAutoApprove = (target: StoredRun) => {
    if (typeof parsed.autoApprove === "boolean") target.autoApprove = parsed.autoApprove;
  };

  if (!run.archived && deps.turnDriverInFlight(run)) {
    if (turnOrchestrate) {
      return json(res, 409, { error: "运行进行中，编排模式的追加请等本轮结束（或改用排队/插队）" });
    }
    const raceMode = parsed.mode === "steer" ? "steer" : "queue";
    return deps.enqueueRunningMessage(res, run, feedback, raceMode);
  }
  let claimedEpoch: number | undefined;
  if (!run.archived) {
    const epoch = deps.tryClaimTurnDriver(run);
    if (epoch == null) {
      if (turnOrchestrate) {
        return json(res, 409, { error: "运行进行中，编排模式的追加请等本轮结束（或改用排队/插队）" });
      }
      const raceMode = parsed.mode === "steer" ? "steer" : "queue";
      return deps.enqueueRunningMessage(res, run, feedback, raceMode);
    }
    claimedEpoch = epoch;
  }
  const releaseClaimedDriver = (): void => {
    if (claimedEpoch !== undefined) deps.releaseTurnDriver(run, claimedEpoch);
  };

  await deps.refreshExecutionHealth(true);
  if (!deps.isExecutionHealthy()) {
    releaseClaimedDriver();
    const status = deps.getProcessExecutionStatus();
    return json(res, 503, {
      error:
        `Required command isolation is unavailable: ${status.probe.reason ?? "backend probe failed"}`,
      executionIsolation: status,
    });
  }
  if (run.dailyBudget !== false) {
    const budgetRefusal = deps.dailyBudgetRefusal();
    if (budgetRefusal) {
      releaseClaimedDriver();
      return deps.rejectAtDailyBudget(res, budgetRefusal);
    }
  }
  const releaseAdmission = deps.acquireRunAdmission();
  if (!releaseAdmission) {
    releaseClaimedDriver();
    return deps.rejectAtCapacity(res);
  }

  if (run.archived) {
    try {
      await deps.hydrateArchive(run);
      const checkpoint = run.checkpoint;
      const history = checkpoint ? deps.archivedCheckpointHistory(run) : undefined;
      if (checkpoint && !history) {
        return json(res, 409, {
          error: `归档检查点损坏：transcript 中找不到执行者段 ${checkpoint.segmentIndex}`,
        });
      }
      const planSeed = deps.archivedPlanSummary(run);
      const nextTurn = (checkpoint?.conversationTurn ?? run.conversationTurn) + 1;

      const planFacts = run.mode === "plan" ? planResumeFacts(run.durableState?.plan) : undefined;
      const restoreGate = Boolean(
        run.durableState &&
          canRestorePlanGate({
            phase: run.durableState.phase,
            plan: run.durableState.plan,
          }),
      );
      const preferSameRun = Boolean(
        run.durableState &&
          canSameRunResume({
            phase: run.durableState.phase,
            hasCheckpoint: Boolean(run.checkpoint),
            verify: run.verify,
            mode: run.mode === "plan" ? "plan" : "single",
            budgetExhausted: false,
            ...(planFacts ? { plan: planFacts } : {}),
          }),
      );
      const dagResume = Boolean(
        preferSameRun &&
          planFacts?.approved &&
          planFacts.hasPassedNode &&
          planFacts.hasRemainingNode &&
          !planFacts.hasFailedNode,
      );

      if (restoreGate) {
        const assembled = await deps.applyFollowUpAssembly(run, parsed, feedback);
        if (!assembled.ok) {
          return badRequest(res, assembled.error);
        }
        await deps.applyFollowUpCite(run, parsed.citedRunIds);
        const gatePack = run.packName ? getPack(run.packName) : deps.pack;
        const gateResources = gatePack?.resources ?? [];
        if (deps.acquireRunResources(res, run.id, gateResources) === "refused") return;
        if (deps.refuseOrWarnSharedWorkdir(res, run.id, run.workdir ?? deps.workdir, run.id)) {
          deps.hostResources.release(gateResources, run.id);
          return;
        }
        const nodes =
          run.planNodes ??
          (run.durableState?.plan?.nodes
            ? deps.planNodesFromDurable(run.durableState.plan.nodes)
            : []);
        if (nodes.length) {
          run.planNodes = nodes;
          run.planHandoffs = run.planHandoffs ?? deps.handoffsFromPlanNodes(nodes);
          run.injectedPlan = deps.planFromNodes(nodes);
        }
        delete run.archived;
        run.status = "running";
        delete run.finishedAt;
        run.verify = turnVerify;
        applyTurnAutoApprove(run);
        run.abort = new AbortController();
        run.mode = "plan";
        run.planGate = true;
        run.pendingApprovals = new Map();
        run.respondedApprovals = new Map();
        run.respondedToolUseIds = new Set();
        delete run.autoAllow;
        if (gateResources.length) run.heldResources = gateResources;
        if (run.archiveDir && deps.historyRoot) {
          run.archiveWriter = new RunHistoryWriter(run.archiveDir, deps.reportHistoryError);
        }
        deps.persistMeta(run);
        if (deps.realHost) {
          operationalLog("info", "run_started", {
            runId: run.id,
            mode: "plan",
            verify: turnVerify,
            continuation: "restore-gate",
          });
        }
        deps.broadcastLifecycle("run_updated", run);
        void deps.withFallbackAttribution(run, () =>
          deps.startConversationTurn(run, feedback, {
            verify: turnVerify,
            orchestrate: true,
            planGate: true,
            concurrency: 1,
          }),
        );
        return json(res, 200, {
          runId: run.id,
          conversationTurn: run.conversationTurn,
          continuationMode: "restore-gate",
          sameRunResume: false,
          restorePlanGate: true,
          run: deps.runSummary(run),
        });
      }

      if (preferSameRun && (dagResume || (checkpoint && history))) {
        const assembled = await deps.applyFollowUpAssembly(run, parsed, feedback);
        if (!assembled.ok) {
          return badRequest(res, assembled.error);
        }
        await deps.applyFollowUpCite(run, parsed.citedRunIds);
        const resumePack = run.packName ? getPack(run.packName) : deps.pack;
        const resumeResources = resumePack?.resources ?? [];
        if (deps.acquireRunResources(res, run.id, resumeResources) === "refused") return;
        if (deps.refuseOrWarnSharedWorkdir(res, run.id, run.workdir ?? deps.workdir, run.id)) {
          deps.hostResources.release(resumeResources, run.id);
          return;
        }
        delete run.archived;
        run.status = "running";
        delete run.finishedAt;
        run.verify = turnVerify;
        applyTurnAutoApprove(run);
        run.abort = new AbortController();
        if (dagResume) {
          if (run.durableState?.budget) run.resumeBudget = { ...run.durableState.budget };
          run.conversationTurn = (run.conversationTurn ?? 1) + 1;
          run.segmentIndex = run.transcript.length;
        } else if (checkpoint && history) {
          run.history = history;
          run.resumeBudget = deps.resumeBudgetForContinuation(checkpoint);
          run.initialContextInputTokens = checkpoint.contextInputTokens;
          run.conversationTurn = checkpoint.conversationTurn + 1;
          run.segmentIndex = run.transcript.length;
        }
        run.pendingApprovals = new Map();
        run.respondedApprovals = new Map();
        run.respondedToolUseIds = new Set();
        delete run.autoAllow;
        if (resumeResources.length) run.heldResources = resumeResources;
        if (run.archiveDir && deps.historyRoot) {
          run.archiveWriter = new RunHistoryWriter(run.archiveDir, deps.reportHistoryError);
        }
        deps.persistMeta(run);
        if (deps.realHost) {
          operationalLog("info", "run_started", {
            runId: run.id,
            mode: dagResume ? "plan" : "single",
            verify: turnVerify,
            continuation: "same-run",
          });
        }
        deps.broadcastLifecycle("run_updated", run);
        void deps.withFallbackAttribution(run, () =>
          deps.startSameRunResume(run, feedback, run.archivedApprovalGrantAudit ?? [], {
            verify: turnVerify,
            ...(turnOrchestrate && !dagResume
              ? {
                  orchestrate: true,
                  planGate: turnPlanGate,
                  ...(turnConcurrency !== undefined ? { concurrency: turnConcurrency } : {}),
                }
              : {}),
          }),
        );
        return json(res, 200, {
          runId: run.id,
          conversationTurn: run.conversationTurn,
          continuationMode: "same-run",
          sameRunResume: true,
          run: deps.runSummary(run),
        });
      }

      const reopenSame = Boolean(
        run.durableState &&
          run.durableState.phase !== "completed" &&
          canReopenSameRun({
            phase: run.durableState.phase,
            hasTask: Boolean(String(run.task ?? "").trim()),
          }),
      );
      if (reopenSame) {
        const assembled = await deps.applyFollowUpAssembly(run, parsed, feedback);
        if (!assembled.ok) {
          return badRequest(res, assembled.error);
        }
        await deps.applyFollowUpCite(run, parsed.citedRunIds);
        const reopenPack = run.packName ? getPack(run.packName) : deps.pack;
        const reopenResources =
          turnOrchestrate || parsed.replan === true ? [] : (reopenPack?.resources ?? []);
        if (deps.acquireRunResources(res, run.id, reopenResources) === "refused") return;
        if (deps.refuseOrWarnSharedWorkdir(res, run.id, run.workdir ?? deps.workdir, run.id)) {
          deps.hostResources.release(reopenResources, run.id);
          return;
        }
        delete run.archived;
        run.status = "running";
        delete run.finishedAt;
        run.verify = turnVerify;
        applyTurnAutoApprove(run);
        run.abort = new AbortController();
        run.pendingApprovals = new Map();
        run.respondedApprovals = new Map();
        run.respondedToolUseIds = new Set();
        delete run.autoAllow;
        if (reopenResources.length) run.heldResources = reopenResources;
        if (run.archiveDir && deps.historyRoot) {
          run.archiveWriter = new RunHistoryWriter(run.archiveDir, deps.reportHistoryError);
        }
        deps.persistMeta(run);
        if (deps.realHost) {
          operationalLog("info", "run_started", {
            runId: run.id,
            mode: run.mode ?? "single",
            verify: turnVerify,
            continuation: "reopen",
          });
        }
        deps.broadcastLifecycle("run_updated", run);
        void deps.withFallbackAttribution(run, () =>
          deps.startConversationTurn(run, feedback, {
            verify: turnVerify,
            ...(parsed.replan === true ? { replan: true, planGate: turnPlanGate } : {}),
            ...(turnOrchestrate
              ? {
                  orchestrate: true,
                  planGate: turnPlanGate,
                  ...(turnConcurrency !== undefined ? { concurrency: turnConcurrency } : {}),
                }
              : {}),
          }),
        );
        return json(res, 200, {
          runId: run.id,
          conversationTurn: run.conversationTurn,
          continuationMode: "reopen",
          sameRunResume: false,
          run: deps.runSummary(run),
        });
      }

      const id = randomUUID();
      const rootRunId = run.rootRunId ?? run.id;
      const childPack = run.packName ? getPack(run.packName) : deps.pack;
      const childResources = childPack?.resources ?? [];
      if (deps.acquireRunResources(res, id, childResources) === "refused") return;
      if (deps.refuseOrWarnSharedWorkdir(res, id, run.workdir ?? deps.workdir, run.id)) {
        deps.hostResources.release(childResources, id);
        return;
      }
      const child: StoredRun = {
        id,
        task: run.task,
        status: "running",
        verify: turnVerify,
        createdAt: Date.now(),
        events: [],
        pendingApprovals: new Map(),
        respondedApprovals: new Map(),
        respondedToolUseIds: new Set(),
        sseClients: new Set(),
        segmentIndex: 0,
        transcript: [],
        conversationTurn: nextTurn,
        toolTally: {},
        abort: new AbortController(),
        ...(history ? { history } : {}),
        ...(run.lastExecutorRoleId ? { lastExecutorRoleId: run.lastExecutorRoleId } : {}),
        ...(run.lastExecutorIdentityKey
          ? { lastExecutorIdentityKey: run.lastExecutorIdentityKey }
          : {}),
        ...(run.lastExecutorModel ? { lastExecutorModel: run.lastExecutorModel } : {}),
        continuedFrom: run.id,
        rootRunId,
        ...(checkpoint
          ? {
              resumeBudget: deps.resumeBudgetForContinuation(checkpoint),
              initialContextInputTokens: checkpoint.contextInputTokens,
            }
          : {}),
        ...(planSeed ? { planSummary: planSeed } : {}),
        ...(run.packName ? { packName: run.packName } : {}),
        ...(run.effort ? { effort: run.effort } : {}),
        ...(run.rubric ? { rubric: run.rubric } : {}),
        ...(run.workdir ? { workdir: resolve(run.workdir) } : { workdir: deps.workdir }),
        ...(run.extraWorkdirs?.length ? { extraWorkdirs: run.extraWorkdirs } : {}),
        ...(run.projectId ? { projectId: run.projectId } : {}),
        ...(run.askUser ? { askUser: true } : {}),
        ...(parsed.autoApprove === true ? { autoApprove: true } : {}),
        ...(turnOrchestrate ? { mode: "plan" as const } : {}),
        ...(turnConcurrency !== undefined ? { concurrency: turnConcurrency } : {}),
        ...(turnPlanGate ? { planGate: true } : {}),
        ...(run.contextTokenLimit !== undefined ? { contextTokenLimit: run.contextTokenLimit } : {}),
        ...(childResources.length ? { heldResources: childResources } : {}),
      };
      const childAssembled = await deps.applyFollowUpAssembly(child, parsed, feedback);
      if (!childAssembled.ok) {
        deps.hostResources.release(childResources, id);
        return badRequest(res, childAssembled.error);
      }
      await deps.applyFollowUpCite(child, parsed.citedRunIds);
      if (deps.designFacadeOf(run)) child.facade = "design";
      if (run.designRoute) child.designRoute = run.designRoute;
      if (deps.historyRoot) {
        const writer = deps.createArchiveWriter(id);
        if (writer) child.archiveWriter = writer;
        deps.persistMeta(child);
        deps.seedDurableState(child);
      } else {
        deps.seedDurableState(child);
      }
      deps.runs.set(id, child);
      deps.metrics.runsStarted += 1;
      if (deps.realHost) {
        operationalLog("info", "run_started", {
          runId: id,
          mode: "single",
          verify: turnVerify,
          continuation: "fork",
        });
      }
      deps.broadcastLifecycle("run_created", child);
      const previousVerdict = deps.verdictJudging(run, nextTurn - 1);
      void deps.withFallbackAttribution(child, () =>
        deps.startForkedContinuation(child, feedback, run.archivedApprovalGrantAudit ?? [], {
          verify: turnVerify,
          ...(previousVerdict ? { previousVerdict } : {}),
          ...(turnOrchestrate
            ? {
                orchestrate: true,
                planGate: turnPlanGate,
                ...(turnConcurrency !== undefined ? { concurrency: turnConcurrency } : {}),
              }
            : {}),
        }),
      );
      return json(res, 200, {
        runId: id,
        conversationTurn: child.conversationTurn,
        continuedFrom: run.id,
        rootRunId,
        continuationMode: "fork",
        run: deps.runSummary(child),
      });
    } finally {
      releaseAdmission();
    }
  }

  const liveAssembled = await deps.applyFollowUpAssembly(run, parsed, feedback);
  if (!liveAssembled.ok) {
    releaseClaimedDriver();
    releaseAdmission();
    return badRequest(res, liveAssembled.error);
  }
  await deps.applyFollowUpCite(run, parsed.citedRunIds);
  const resumePack = run.packName ? getPack(run.packName) : deps.pack;
  const resumeResources = (turnOrchestrate || parsed.replan === true) ? [] : (resumePack?.resources ?? []);
  if (deps.acquireRunResources(res, run.id, resumeResources) === "refused") {
    releaseClaimedDriver();
    releaseAdmission();
    return;
  }
  if (deps.refuseOrWarnSharedWorkdir(res, run.id, run.workdir ?? deps.workdir, run.id)) {
    deps.hostResources.release(resumeResources, run.id);
    releaseClaimedDriver();
    releaseAdmission();
    return;
  }
  if (resumeResources.length) run.heldResources = resumeResources;
  applyTurnAutoApprove(run);
  if (deps.realHost) {
    operationalLog("info", "run_started", {
      runId: run.id,
      mode: run.mode ?? "single",
      verify: turnVerify,
      continuation: "same",
    });
  }
  void deps.withFallbackAttribution(run, () => deps.startConversationTurn(run, feedback, {
    verify: turnVerify,
    ...(claimedEpoch !== undefined ? { driverEpoch: claimedEpoch } : {}),
    ...(parsed.replan === true ? { replan: true, planGate: turnPlanGate } : {}),
    ...(turnOrchestrate
      ? {
          orchestrate: true,
          planGate: turnPlanGate,
          ...(turnConcurrency !== undefined ? { concurrency: turnConcurrency } : {}),
        }
      : {}),
  }));
  releaseAdmission();
  return json(res, 200, {
    runId: run.id,
    conversationTurn: run.conversationTurn,
    verify: turnVerify,
    continuationMode: "same",
    run: deps.runSummary(run),
  });
}
