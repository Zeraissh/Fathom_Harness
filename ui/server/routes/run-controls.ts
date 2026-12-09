import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join, resolve } from "node:path";
import {
  exportRedactedTrace,
  playbackSummary,
  type TraceSpan,
} from "../../../src/trace.js";
import { collectWorkdirArtifactCards, compareArtifactCards } from "../../artifacts.js";
import { parseRewindRequest } from "../../conversation-rewind.js";
import { readArchivedTrace, removeHistoryDir } from "../../history.js";
import {
  findProjectById,
  findProjectByWorkdir,
  type Project,
} from "../../projects.js";
import {
  badRequest,
  json,
  notFound,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";
import { extendSharedRunBudget } from "../run-helpers.js";
import type { StoredRun } from "../types.js";

export type RunControlsRoute = Extract<
  RouteMatch,
  | { type: "artifactsList" }
  | { type: "runsList" }
  | { type: "extendBudget" }
  | { type: "forkConversation" }
  | { type: "rewindConversation" }
  | { type: "messageQueue" }
  | { type: "transcript" }
  | { type: "trace" }
  | { type: "stop" }
  | { type: "deleteRun" }
>;

export interface RunControlsRouteDeps {
  workdir: string;
  historyRoot: string | null;
  requestBodyMaxBytes: number;
  maxTokensBudget: number | undefined;
  allowedWorkdirs: Set<string>;
  projects: Project[];
  runs: Map<string, StoredRun>;
  detachedArchiveFlushes: Set<Promise<unknown>>;
  listedWorkdir: (raw: string) => { ok: true; path: string } | { ok: false; status: number; error: string };
  runSummary: (run: StoredRun) => Record<string, unknown>;
  liveBudgetBlockReasonOf: (run: StoredRun) => string | null;
  hydrateArchive: (run: StoredRun) => Promise<void>;
  snapshotConversationFork: (run: StoredRun) => Promise<StoredRun>;
  snapshotConversationRewind: (
    run: StoredRun,
    seq: number,
    revertFiles: boolean,
  ) => Promise<{ child: StoredRun; files?: unknown }>;
  pushSyntheticEvent: (run: StoredRun, source: string, event: Record<string, unknown>) => void;
  abortCampaignChildren: (run: StoredRun) => void;
  abortStoredRun: (run: StoredRun) => void;
  detachAndDisposeExecutionBroker: (run: StoredRun) => void;
  broadcastLifecycleRemoval: (runId: string) => void;
}

export async function handleRunControlsRoute(
  route: RunControlsRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: RunControlsRouteDeps,
): Promise<void> {
  switch (route.type) {
    case "artifactsList": {
      let roots: string[] = [];
      let projectId: string | null = null;
      const askedProject = String(route.projectId ?? "").trim();
      if (askedProject) {
        const project = findProjectById(deps.projects, askedProject);
        if (!project) return notFound(res, `未知项目：${askedProject}`);
        projectId = project.id;
        roots = project.workdirs.filter((path) => deps.allowedWorkdirs.has(path));
      } else if (route.workdir) {
        const listed = deps.listedWorkdir(route.workdir);
        if (!listed.ok) return json(res, listed.status, { error: listed.error });
        roots = [listed.path];
        projectId = findProjectByWorkdir(deps.projects, listed.path)?.id ?? null;
      } else {
        return badRequest(res, "缺少工作目录（workdir）或项目（projectId）");
      }

      const latestByWorkdir = new Map<string, { id: string; at: number }>();
      for (const run of deps.runs.values()) {
        const root = resolve(run.workdir ?? deps.workdir);
        const prev = latestByWorkdir.get(root);
        if (!prev || run.createdAt > prev.at) {
          latestByWorkdir.set(root, { id: run.id, at: run.createdAt });
        }
      }

      const artifacts = [];
      for (const root of roots) {
        const runId = latestByWorkdir.get(root)?.id ?? null;
        artifacts.push(...await collectWorkdirArtifactCards(root, runId));
      }
      artifacts.sort(compareArtifactCards);
      return json(res, 200, {
        projectId,
        workdirs: roots,
        artifacts,
        deckStale: artifacts.some((card) => card.deckStale),
      });
    }

    case "runsList": {
      const list = [...deps.runs.values()]
        .sort((a, b) => b.createdAt - a.createdAt)
        .map(deps.runSummary);
      return json(res, 200, list);
    }

    case "extendBudget": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      if (run.archived) {
        return json(res, 409, { error: "归档运行不能追加预算；请新建对话或从归档派生续跑" });
      }
      if (run.status === "running") {
        return json(res, 409, { error: "运行进行中，请等这一轮结束再追加预算" });
      }
      if (!run.checkpoint?.runBudget) {
        return json(res, 409, { error: "这次运行没有可追加的谱系预算（无检查点）" });
      }
      let body = "";
      try {
        body = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsed: { addTokens?: unknown; addTurns?: unknown } = {};
      if (body.trim()) {
        try {
          parsed = JSON.parse(body);
        } catch {
          return badRequest(res, "Invalid JSON body");
        }
      }
      const defaultAdd = deps.maxTokensBudget ?? 2_000_000;
      const addTokens =
        typeof parsed.addTokens === "number" && Number.isFinite(parsed.addTokens) && parsed.addTokens > 0
          ? Math.floor(parsed.addTokens)
          : defaultAdd;
      const addTurns =
        typeof parsed.addTurns === "number" && Number.isFinite(parsed.addTurns) && parsed.addTurns > 0
          ? Math.floor(parsed.addTurns)
          : undefined;
      const tokenCap = defaultAdd * 5;
      if (addTokens > tokenCap) {
        return badRequest(res, `单次追加 token 不得超过 ${tokenCap}（宿主默认的 5 倍）`);
      }
      if (addTurns !== undefined && addTurns > 500) {
        return badRequest(res, "单次追加轮次不得超过 500");
      }
      const before = { ...run.checkpoint.runBudget };
      const after = extendSharedRunBudget(before, {
        addTokens,
        ...(addTurns !== undefined ? { addTurns } : {}),
      });
      run.checkpoint = { ...run.checkpoint, runBudget: after };
      if (run.durableState?.budget) {
        run.durableState = {
          ...run.durableState,
          budget: { ...after } as typeof run.durableState.budget,
        };
      }
      run.resumeBudget = { ...after };
      return json(res, 200, {
        runId: run.id,
        before,
        after,
        continuationBlockReason: deps.liveBudgetBlockReasonOf(run),
        canContinue: deps.liveBudgetBlockReasonOf(run) === null && run.status === "done",
      });
    }

    case "forkConversation": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      let rawBody = "";
      try {
        rawBody = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      if (rawBody.trim()) {
        try {
          JSON.parse(rawBody);
        } catch {
          return badRequest(res, "Invalid JSON body");
        }
      }
      const child = await deps.snapshotConversationFork(run);
      return json(res, 200, {
        runId: child.id,
        continuedFrom: run.id,
        rootRunId: child.rootRunId ?? run.id,
        continuationMode: "snapshot",
        started: false,
        conversationTurn: child.conversationTurn,
        run: deps.runSummary(child),
      });
    }

    case "rewindConversation": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      if (run.status === "running") {
        return json(res, 409, { error: "对话还在跑，先停止再回退" });
      }
      let rawBody = "";
      try {
        rawBody = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsedBody: unknown = {};
      if (rawBody.trim()) {
        try {
          parsedBody = JSON.parse(rawBody);
        } catch {
          return badRequest(res, "Invalid JSON body");
        }
      }
      const parsed = parseRewindRequest(parsedBody);
      if (!parsed.ok) return badRequest(res, parsed.error);
      await deps.hydrateArchive(run);
      if (parsed.seq !== -1 && !run.events.some((e) => e.seq === parsed.seq)) {
        return badRequest(res, `没有序号为 ${parsed.seq} 的消息`);
      }
      const { child, files } = await deps.snapshotConversationRewind(run, parsed.seq, parsed.revertFiles);
      return json(res, 200, {
        runId: child.id,
        continuedFrom: run.id,
        rootRunId: child.rootRunId ?? run.id,
        continuationMode: "rewind",
        started: false,
        conversationTurn: child.conversationTurn,
        rewindFrom: child.rewindFrom,
        ...(files ? { files } : {}),
        run: deps.runSummary(child),
      });
    }

    case "messageQueue": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      let rawBody = "";
      try {
        rawBody = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let index: number | undefined;
      if (rawBody.trim()) {
        let parsedQueue: { index?: unknown };
        try {
          parsedQueue = JSON.parse(rawBody);
        } catch {
          return badRequest(res, "Invalid JSON body");
        }
        if (parsedQueue.index !== undefined) {
          if (!Number.isInteger(parsedQueue.index)) {
            return badRequest(res, '"index" 必须是整数');
          }
          index = parsedQueue.index as number;
        }
      }
      const queue = (run.messageQueue ??= []);
      if (index !== undefined) {
        if (index < 0 || index >= queue.length) {
          return badRequest(res, `index ${index} 超出排队范围（当前 ${queue.length} 条）`);
        }
        queue.splice(index, 1);
      } else {
        queue.length = 0;
      }
      deps.pushSyntheticEvent(run, "host", {
        type: "message_queue_updated",
        pending: [...queue],
        at: Date.now(),
      });
      return json(res, 200, { runId: run.id, pending: [...queue] });
    }

    case "transcript": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      await deps.hydrateArchive(run);
      return json(res, 200, {
        runId: run.id,
        task: run.task,
        sealedOnly: true,
        segments: run.transcript,
      });
    }

    case "trace": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      await deps.hydrateArchive(run);
      const dir = run.archiveDir ?? (deps.historyRoot ? join(deps.historyRoot, run.id) : null);
      let spans: TraceSpan[] = [];
      if (dir) {
        if (run.archiveWriter) await run.archiveWriter.flush();
        const rows = await readArchivedTrace(dir);
        spans = rows.filter(
          (r): r is TraceSpan =>
            !!r &&
            typeof r === "object" &&
            (r as TraceSpan).version === 1 &&
            typeof (r as TraceSpan).spanId === "string",
        ) as TraceSpan[];
      }
      const exported = exportRedactedTrace(spans);
      return json(res, 200, {
        runId: run.id,
        ...exported,
        playback: playbackSummary(spans),
      });
    }

    case "stop": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      if (run.status === "done") {
        return json(res, 409, { error: "Run already finished" });
      }
      if (!run.abort) {
        return json(res, 409, { error: "This run does not support stopping" });
      }
      deps.abortCampaignChildren(run);
      deps.abortStoredRun(run);
      return json(res, 200, { stopping: true });
    }

    case "deleteRun": {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      if (run.status === "running") {
        return json(res, 409, { error: "运行进行中，请先停止再删除" });
      }
      if (run.archiveWriter) {
        const flush = run.archiveWriter.flush();
        deps.detachedArchiveFlushes.add(flush);
        void flush.finally(() => deps.detachedArchiveFlushes.delete(flush));
      }
      deps.detachAndDisposeExecutionBroker(run);
      deps.runs.delete(run.id);
      const dirRoot = deps.historyRoot ?? (run.archiveDir ? dirname(run.archiveDir) : null);
      if (dirRoot) {
        void removeHistoryDir(dirRoot, run.id);
      }
      deps.broadcastLifecycleRemoval(run.id);
      return json(res, 200, { deleted: true, runId: run.id });
    }
  }
}
