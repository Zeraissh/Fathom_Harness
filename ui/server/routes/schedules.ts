import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import type { Project } from "../../projects.js";
import {
  computeNextRunAt,
  parseScheduleSpec,
  ScheduleRunner,
  type ScheduleEntry,
} from "../../scheduler.js";
import {
  badRequest,
  json,
  notFound,
  operationalLog,
  readBody,
  RequestBodyTooLargeError,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";

export type SchedulesRoute = Extract<
  RouteMatch,
  | { type: "schedulesList" }
  | { type: "scheduleCreate" }
  | { type: "scheduleUpdate" }
  | { type: "scheduleDelete" }
  | { type: "scheduleRun" }
>;

export interface SchedulesRouteDeps {
  workdir: string;
  allowedWorkdirs: Set<string>;
  requestBodyMaxBytes: number;
  realHost: boolean;
  schedulesReady: Promise<void>;
  scheduleEntries: ScheduleEntry[];
  scheduleRunner: ScheduleRunner;
  scheduleListPayload: (projectId?: string) => { schedules: ScheduleEntry[]; serverTime: number };
  persistSchedules: () => void;
  admitProjectSelection: (raw: unknown) => { ok: true; project?: Project } | { ok: false; error: string };
}

export async function handleSchedulesRoute(
  route: SchedulesRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: SchedulesRouteDeps,
): Promise<void> {
  switch (route.type) {
  case "schedulesList": {
    await deps.schedulesReady;
    return json(res, 200, deps.scheduleListPayload(route.projectId));
  }

  case "scheduleCreate": {
    await deps.schedulesReady;
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: {
      name?: string; task?: string; workdir?: string; verify?: boolean;
      enabled?: boolean; schedule?: unknown; projectId?: unknown;
    };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (!parsed.task || typeof parsed.task !== "string" || !parsed.task.trim()) {
      return badRequest(res, '任务描述（task）不能为空');
    }
    if (parsed.name !== undefined && typeof parsed.name !== "string") {
      return badRequest(res, '名称（name）必须是字符串');
    }
    const projectAdmit = deps.admitProjectSelection(parsed.projectId);
    if (!projectAdmit.ok) {
      return badRequest(res, projectAdmit.error);
    }
    const admittedProject = projectAdmit.project;
    // 工作目录与 /api/runs 同一条白名单（V-29）：resolve 后精确比对
    let scheduleWorkdir = admittedProject?.primaryWorkdir ?? deps.workdir;
    if (parsed.workdir !== undefined && parsed.workdir !== "") {
      const asked = resolve(parsed.workdir);
      if (!deps.allowedWorkdirs.has(asked)) {
        return badRequest(
          res,
          `工作目录不在白名单内。可选：${[...deps.allowedWorkdirs].join(" | ")}（可点工作目录下拉的「＋ 添加目录…」即时加入）`,
        );
      }
      if (admittedProject && !admittedProject.workdirs.includes(asked)) {
        return badRequest(res, `工作目录不属于项目「${admittedProject.name}」`);
      }
      scheduleWorkdir = asked;
    }
    const schedule = parseScheduleSpec(parsed.schedule);
    if (!schedule) {
      return badRequest(
        res,
        '调度规则（schedule）不合法。支持：{kind:"once",at} / {kind:"daily",hhmm:"HH:MM"} / {kind:"weekly",days,hhmm} / {kind:"interval",everyMs≥60000}',
      );
    }
    const now = Date.now();
    if (schedule.kind === "once" && schedule.at <= now) {
      return badRequest(res, "一次性任务的触发时间已过——请选一个未来的时刻");
    }
    const entry: ScheduleEntry = {
      id: randomUUID(),
      name: (parsed.name ?? "").trim() || parsed.task.trim().slice(0, 24),
      task: parsed.task.trim(),
      workdir: scheduleWorkdir,
      verify: parsed.verify === true,
      schedule,
      enabled: parsed.enabled !== false,
      createdAt: now,
      lastRunAt: null,
      lastRunId: null,
      nextRunAt: null,
      lastTrigger: null,
      ...(admittedProject ? { projectId: admittedProject.id } : {}),
    };
    if (entry.enabled) {
      entry.nextRunAt = computeNextRunAt(entry.schedule, now, null);
    }
    deps.scheduleEntries.push(entry);
    deps.persistSchedules();
    if (deps.realHost) {
      operationalLog("info", "schedule_created", { scheduleId: entry.id, kind: schedule.kind });
    }
    return json(res, 201, { schedule: entry });
  }

  case "scheduleUpdate": {
    await deps.schedulesReady;
    const entry = deps.scheduleEntries.find((e) => e.id === route.scheduleId);
    if (!entry) return notFound(res, `Schedule not found: ${route.scheduleId}`);
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { name?: unknown; task?: unknown; enabled?: unknown; schedule?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    let reschedule = false;
    if (parsed.name !== undefined) {
      if (typeof parsed.name !== "string" || !parsed.name.trim()) {
        return badRequest(res, '名称（name）不能为空字符串');
      }
      entry.name = parsed.name.trim();
    }
    if (parsed.task !== undefined) {
      if (typeof parsed.task !== "string" || !parsed.task.trim()) {
        return badRequest(res, '任务描述（task）不能为空');
      }
      entry.task = parsed.task.trim();
    }
    if (parsed.schedule !== undefined) {
      const schedule = parseScheduleSpec(parsed.schedule);
      if (!schedule) {
        return badRequest(res, "调度规则（schedule）不合法");
      }
      if (schedule.kind === "once" && schedule.at <= Date.now()) {
        return badRequest(res, "一次性任务的触发时间已过——请选一个未来的时刻");
      }
      entry.schedule = schedule;
      reschedule = true;
    }
    if (parsed.enabled !== undefined) {
      if (typeof parsed.enabled !== "boolean") {
        return badRequest(res, 'enabled 必须是布尔值');
      }
      if (entry.enabled !== parsed.enabled) {
        entry.enabled = parsed.enabled;
        reschedule = true;
      }
    }
    if (reschedule) {
      // 改时间 / 重新启用都按当下重排：禁用过久的 daily 不会从旧 nextRunAt 补跑
      const now = Date.now();
      entry.nextRunAt = entry.enabled
        ? computeNextRunAt(entry.schedule, now, entry.lastRunAt ?? entry.createdAt)
        : null;
    }
    deps.persistSchedules();
    return json(res, 200, { schedule: entry });
  }

  case "scheduleDelete": {
    await deps.schedulesReady;
    const index = deps.scheduleEntries.findIndex((e) => e.id === route.scheduleId);
    if (index < 0) return notFound(res, `Schedule not found: ${route.scheduleId}`);
    deps.scheduleEntries.splice(index, 1);
    deps.persistSchedules();
    if (deps.realHost) {
      operationalLog("info", "schedule_deleted", { scheduleId: route.scheduleId });
    }
    return json(res, 200, { deleted: true });
  }

  case "scheduleRun": {
    await deps.schedulesReady;
    const entry = deps.scheduleEntries.find((e) => e.id === route.scheduleId);
    if (!entry) return notFound(res, `Schedule not found: ${route.scheduleId}`);
    const outcome = await deps.scheduleRunner.triggerNow(entry);
    if (outcome === "skipped") {
      return json(res, 409, {
        error: "上一次运行仍在进行，本次跳过",
        outcome,
        runId: entry.lastRunId,
      });
    }
    if (outcome === "missed") {
      // 已终结的一次性任务（已跑过/已错过）：没有"下一次"可顺推，拒绝重放
      return json(res, 409, { error: "一次性任务已终结，不能再次手动触发", outcome });
    }
    if (outcome === "error") {
      return json(res, 502, {
        error: entry.lastTrigger?.note ?? "启动失败",
        outcome,
      });
    }
    return json(res, 200, { runId: entry.lastRunId, outcome });
  }
  }
}
