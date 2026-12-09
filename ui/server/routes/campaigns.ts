import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type {
  CampaignChildRecord,
  CampaignMeta,
  MailboxAction,
} from "../../../src/campaign.js";
import type { ExecutionBoundaryStatus } from "../../../src/types.js";
import type { Project } from "../../projects.js";
import {
  badRequest,
  json,
  jsonAdmission,
  notFound,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";
import type { StoredRun } from "../types.js";

export type CampaignsRoute = Extract<
  RouteMatch,
  | { type: "campaignsList" }
  | { type: "campaignGet" }
  | { type: "campaignCreate" }
  | { type: "campaignTranscript" }
  | { type: "campaignMailbox" }
  | { type: "campaignChildCancel" }
>;

export interface CampaignsRouteDeps {
  workdir: string;
  requestBodyMaxBytes: number;
  campaignStore: Map<string, CampaignMeta>;
  runs: Map<string, StoredRun>;
  admitProjectSelection: (raw: unknown) => { ok: true; project?: Project } | { ok: false; error: string };
  persistCampaign: (meta: CampaignMeta) => void;
  createRunFromBody: (
    parsed: Record<string, unknown>,
    extras?: Record<string, unknown>,
  ) => Promise<{ status: number; payload: unknown; headers?: Record<string, string> }>;
  upsertCampaignChild: (campaignId: string, child: CampaignChildRecord) => void;
  hydrateArchive: (run: StoredRun) => Promise<void>;
  mailboxFor: (campaignId: string, childRunId: string) => MailboxAction[];
  persistMailbox: (campaignId: string, childRunId: string, action: MailboxAction) => void;
  abortStoredRun: (run: StoredRun) => void;
  pushSyntheticEvent: (run: StoredRun, source: string, event: Record<string, unknown>) => number;
  refreshExecutionHealth: (force?: boolean) => Promise<void>;
  isExecutionHealthy: () => boolean;
  getProcessExecutionStatus: () => ExecutionBoundaryStatus;
}

export async function handleCampaignsRoute(
  route: CampaignsRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: CampaignsRouteDeps,
): Promise<void> {
  switch (route.type) {
  case "campaignsList": {
    return json(res, 200, { campaigns: [...deps.campaignStore.values()] });
  }

  case "campaignGet": {
    const meta = deps.campaignStore.get(route.id);
    if (!meta) return notFound(res, `未知战役：${route.id}`);
    return json(res, 200, { campaign: meta });
  }

  case "campaignCreate": {
    await deps.refreshExecutionHealth(true);
    if (!deps.isExecutionHealthy()) {
      return json(res, 503, {
        error:
          `Required command isolation is unavailable: ${deps.getProcessExecutionStatus().probe.reason ?? "backend probe failed"}`,
        executionIsolation: deps.getProcessExecutionStatus(),
      });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    const outcome = await deps.createRunFromBody({ ...parsed, campaign: true });
    return jsonAdmission(res, outcome);
  }

  case "campaignTranscript": {
    const meta = deps.campaignStore.get(route.id);
    if (!meta) return notFound(res, `未知战役：${route.id}`);
    const parts = meta.children
      .map((child) => {
        const childRun = deps.runs.get(child.runId);
        if (!childRun) return null;
        return {
          runId: childRun.id,
          title: child.title,
          createdAt: childRun.createdAt,
          transcript: childRun.transcript,
        };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null)
      .sort((a, b) => a.createdAt - b.createdAt);
    return json(res, 200, {
      campaignId: meta.id,
      directorRunId: meta.directorRunId,
      parts,
    });
  }

  case "campaignMailbox": {
    const meta = deps.campaignStore.get(route.id);
    if (!meta) return notFound(res, `未知战役：${route.id}`);
    return json(res, 200, { actions: deps.mailboxFor(route.id, route.childRunId) });
  }

  case "campaignChildCancel": {
    const meta = deps.campaignStore.get(route.id);
    if (!meta) return notFound(res, `未知战役：${route.id}`);
    const child = deps.runs.get(route.childRunId);
    if (!child || child.campaignId !== route.id) {
      return notFound(res, `未知子对话：${route.childRunId}`);
    }
    if (child.status === "done") {
      return json(res, 409, { error: "子对话已经结束" });
    }
    deps.persistMailbox(route.id, child.id, {
      at: Date.now(),
      action: "cancel",
      task: "委托方取消子对话",
      artifacts: [],
    });
    deps.upsertCampaignChild(route.id, {
      runId: child.id,
      title: meta.children.find((c) => c.runId === child.id)?.title ?? child.title ?? "子对话",
      status: "cancelled",
      pack: child.packName ?? null,
    });
    deps.abortStoredRun(child);
    const director = deps.runs.get(meta.directorRunId);
    if (director) {
      deps.pushSyntheticEvent(director, "host", {
        type: "campaign_child",
        runId: child.id,
        title: meta.children.find((c) => c.runId === child.id)?.title ?? child.title ?? "子对话",
        status: "cancelled",
        at: Date.now(),
      });
    }
    return json(res, 200, { stopping: true, runId: child.id });
  }
  }
}
