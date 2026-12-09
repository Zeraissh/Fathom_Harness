import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute, join, resolve } from "node:path";
import {
  decideDesignDraftsSelection,
  isHarnessPackageName,
  packageNameFromJson,
  sameWorkdirPath,
} from "../../../src/design-workdir.js";
import {
  createProjectRecord,
  findProjectById,
  overlappingProjectWorkdirs,
  parseProjectPatch,
  parseProjectWrite,
  type Project,
} from "../../projects.js";
import type { ScheduleEntry } from "../../scheduler.js";
import {
  badRequest,
  isLoopbackHostname,
  json,
  notFound,
  operationalLog,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";

export type WorkdirsProjectsRoute = Extract<
  RouteMatch,
  | { type: "workdirsList" }
  | { type: "workdirAdd" }
  | { type: "designDraftsWorkdir" }
  | { type: "workdirRemove" }
  | { type: "projectsList" }
  | { type: "projectCreate" }
  | { type: "projectPatch" }
  | { type: "projectRemove" }
>;

export interface WorkdirsProjectsRouteDeps {
  workdir: string;
  designDraftsDir: string;
  hostname: string | null;
  requestBodyMaxBytes: number;
  realHost: boolean;
  envWorkdirs: Set<string>;
  runtimeWorkdirs: Set<string>;
  allowedWorkdirs: Set<string>;
  getProjects: () => Project[];
  setProjects: (next: Project[]) => void;
  scheduleEntries: ScheduleEntry[];
  persistRuntimeWorkdirs: () => void;
  persistProjects: () => void;
  workdirInFlight: (target: string) => boolean;
}

export async function handleWorkdirsProjectsRoute(
  route: WorkdirsProjectsRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: WorkdirsProjectsRouteDeps,
): Promise<void> {
  switch (route.type) {
  case "workdirsList": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "工作目录管理仅本机（loopback）可用" });
    }
    return json(res, 200, {
      workdirs: [...deps.allowedWorkdirs],
      source: { env: [...deps.envWorkdirs], stored: [...deps.runtimeWorkdirs] },
    });
  }

  case "workdirAdd": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "工作目录管理仅本机（loopback）可用" });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { path?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (typeof parsed.path !== "string" || !parsed.path.trim()) {
      return badRequest(res, '缺少目录路径（path）');
    }
    const raw = parsed.path.trim();
    if (!isAbsolute(raw)) {
      return badRequest(res, `需要绝对路径：${raw}`);
    }
    const asked = resolve(raw);
    let st;
    try {
      st = await stat(asked);
    } catch {
      return notFound(res, `目录不存在：${asked}`);
    }
    if (!st.isDirectory()) {
      return badRequest(res, `不是目录：${asked}`);
    }
    // 软链接/junction 归一：落进集合的必须是真实路径形态，否则同一个
    // 目录能以两个名字各占一条白名单（比对口径是字符串精确相等）
    let canonical: string;
    try {
      canonical = resolve(await realpath(asked));
    } catch {
      canonical = asked;
    }
    if (deps.allowedWorkdirs.has(canonical)) {
      return json(res, 200, {
        added: false,
        workdir: canonical,
        workdirs: [...deps.allowedWorkdirs],
        source: { env: [...deps.envWorkdirs], stored: [...deps.runtimeWorkdirs] },
      });
    }
    deps.runtimeWorkdirs.add(canonical);
    deps.allowedWorkdirs.add(canonical);
    try {
      deps.persistRuntimeWorkdirs();
    } catch (error) {
      // 落盘失败就回滚内存态——否则界面以为加成功了，重启后又消失
      deps.runtimeWorkdirs.delete(canonical);
      deps.allowedWorkdirs.delete(canonical);
      return json(res, 500, {
        error: `工作目录清单写盘失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (deps.realHost) {
      operationalLog("info", "workdir_added", { workdir: canonical });
    }
    return json(res, 200, {
      added: true,
      workdir: canonical,
      workdirs: [...deps.allowedWorkdirs],
      source: { env: [...deps.envWorkdirs], stored: [...deps.runtimeWorkdirs] },
    });
  }

  /**
   * 设计模式稿目录：mkdir + 加入白名单。当前目录是宿主仓库才建议切过去；
   * 用户已选别的目录不抢。
   */
  case "designDraftsWorkdir": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "工作目录管理仅本机（loopback）可用" });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { currentWorkdir?: unknown };
    try {
      parsed = JSON.parse(body || "{}");
    } catch {
      return badRequest(res, "Invalid JSON");
    }
    const currentRaw = typeof parsed.currentWorkdir === "string" ? parsed.currentWorkdir.trim() : "";
    let currentAbs = currentRaw ? resolve(currentRaw) : "";
    if (currentAbs && !deps.allowedWorkdirs.has(currentAbs)) {
      const hit = [...deps.allowedWorkdirs].find((w) => sameWorkdirPath(w, currentAbs));
      currentAbs = hit ?? "";
    }
    try {
      await mkdir(deps.designDraftsDir, { recursive: true });
    } catch (err) {
      return json(res, 500, {
        error: `无法创建设计稿目录：${(err as Error).message ?? String(err)}`,
      });
    }
    let canonical = deps.designDraftsDir;
    try {
      canonical = resolve(await realpath(deps.designDraftsDir));
    } catch {
      canonical = resolve(deps.designDraftsDir);
    }
    const already = deps.allowedWorkdirs.has(canonical);
    if (!already) {
      deps.runtimeWorkdirs.add(canonical);
      deps.allowedWorkdirs.add(canonical);
      try {
        deps.persistRuntimeWorkdirs();
      } catch (error) {
        deps.runtimeWorkdirs.delete(canonical);
        deps.allowedWorkdirs.delete(canonical);
        return json(res, 500, {
          error: `工作目录清单写盘失败：${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    let currentIsHarness = false;
    const probe = currentAbs || deps.workdir;
    try {
      currentIsHarness = isHarnessPackageName(
        packageNameFromJson(await readFile(join(probe, "package.json"), "utf8")),
      );
    } catch { /* 没有 package.json 就不是宿主仓库 */ }
    const decision = decideDesignDraftsSelection({
      currentWorkdir: currentAbs || null,
      draftsDir: canonical,
      currentIsHarness,
    });
    return json(res, 200, {
      workdir: canonical,
      added: !already,
      select: decision.select,
      reason: decision.reason,
      workdirs: [...deps.allowedWorkdirs],
    });
  }

  case "workdirRemove": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "工作目录管理仅本机（loopback）可用" });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { path?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (typeof parsed.path !== "string" || !parsed.path.trim()) {
      return badRequest(res, '缺少目录路径（path）');
    }
    const target = resolve(parsed.path.trim());
    if (deps.envWorkdirs.has(target)) {
      return json(res, 403, {
        error: "该目录由宿主启动时声明（默认工作目录或 AGENT_UI_WORKDIRS），不能从界面删除；要移除请改启动配置",
      });
    }
    if (!deps.runtimeWorkdirs.has(target)) {
      return notFound(res, `不在运行时添加的目录列表里：${target}`);
    }
    if (deps.workdirInFlight(target)) {
      return json(res, 409, { error: `有正在运行的对话在使用该目录，不能删除：${target}` });
    }
    deps.runtimeWorkdirs.delete(target);
    deps.allowedWorkdirs.delete(target);
    try {
      deps.persistRuntimeWorkdirs();
    } catch (error) {
      deps.runtimeWorkdirs.add(target);
      deps.allowedWorkdirs.add(target);
      return json(res, 500, {
        error: `工作目录清单写盘失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (deps.realHost) {
      operationalLog("info", "workdir_removed", { workdir: target });
    }
    return json(res, 200, {
      removed: true,
      workdir: target,
      workdirs: [...deps.allowedWorkdirs],
      source: { env: [...deps.envWorkdirs], stored: [...deps.runtimeWorkdirs] },
    });
  }

  case "projectsList": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "项目管理仅本机（loopback）可用" });
    }
    return json(res, 200, { projects: deps.getProjects() });
  }

  case "projectCreate": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "项目管理仅本机（loopback）可用" });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    const write = parseProjectWrite(parsed, deps.allowedWorkdirs);
    if (!write.ok) return json(res, write.status ?? 400, { error: write.error });
    const overlap = overlappingProjectWorkdirs(deps.getProjects(), write.workdirs);
    if (overlap.length) {
      return json(res, 400, { error: `这些目录已属于另一个项目：${overlap.join(" | ")}` });
    }
    const record = createProjectRecord(write);
    deps.setProjects([...deps.getProjects(), record]);
    try {
      deps.persistProjects();
    } catch (error) {
      deps.setProjects(deps.getProjects().filter((p) => p.id !== record.id));
      return json(res, 500, {
        error: `项目清单写盘失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (deps.realHost) operationalLog("info", "project_created", { id: record.id, name: record.name });
    return json(res, 200, { project: record });
  }

  case "projectPatch": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "项目管理仅本机（loopback）可用" });
    }
    const existing = findProjectById(deps.getProjects(), route.id);
    if (!existing) return notFound(res, `未知项目：${route.id}`);
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    const patch = parseProjectPatch(parsed, deps.allowedWorkdirs);
    if (!patch.ok) return json(res, patch.status ?? 400, { error: patch.error });
    const nextWorkdirs = patch.workdirs ?? existing.workdirs;
    const nextPrimary = patch.primaryWorkdir ?? existing.primaryWorkdir;
    if (!nextWorkdirs.includes(nextPrimary)) {
      return json(res, 400, { error: "primaryWorkdir 必须是 workdirs 中的一项" });
    }
    const overlap = overlappingProjectWorkdirs(deps.getProjects(), nextWorkdirs, existing.id);
    if (overlap.length) {
      return json(res, 400, { error: `这些目录已属于另一个项目：${overlap.join(" | ")}` });
    }
    const updated: Project = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      workdirs: nextWorkdirs,
      primaryWorkdir: nextPrimary,
    };
    const previous = deps.getProjects();
    deps.setProjects(deps.getProjects().map((p) => (p.id === existing.id ? updated : p)));
    try {
      deps.persistProjects();
    } catch (error) {
      deps.setProjects(previous);
      return json(res, 500, {
        error: `项目清单写盘失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (deps.realHost) operationalLog("info", "project_updated", { id: updated.id });
    return json(res, 200, { project: updated });
  }

  case "projectRemove": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "项目管理仅本机（loopback）可用" });
    }
    const existing = findProjectById(deps.getProjects(), route.id);
    if (!existing) return notFound(res, `未知项目：${route.id}`);
    const previous = deps.getProjects();
    deps.setProjects(deps.getProjects().filter((p) => p.id !== existing.id));
    try {
      deps.persistProjects();
    } catch (error) {
      deps.setProjects(previous);
      return json(res, 500, {
        error: `项目清单写盘失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
    if (deps.realHost) operationalLog("info", "project_removed", { id: existing.id });
    return json(res, 200, { removed: true, id: existing.id });
  }
  }
}
