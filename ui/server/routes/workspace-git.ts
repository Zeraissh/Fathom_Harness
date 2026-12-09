import { access, mkdir, readdir, realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { resolveInWorkdir } from "../../../src/tools/fs-util.js";
import {
  DirtyWorktreeError,
  probeFilePatch,
  probeWorkspaceGit,
  publicWorkspaceGit,
  switchWorkspaceBranch,
  type WorkspaceDirtyAction,
} from "../../../src/workspace-git.js";
import { toBrowserApiError } from "../../api-errors.js";
import {
  citeWorkdirLabel,
  isCiteableRun,
  oneLineTask,
  visibleCiteRuns,
  type CiteScope,
} from "../../cite.js";
import {
  createGithubPullRequest,
  GithubPrError,
  inspectGithubPrReady,
  publicGithubPrReady,
  publicGithubPrResult,
  resolveDefaultBase,
  type CommandRunner,
} from "../../github-pr.js";
import { resolveRunTitle } from "../../title.js";
import { isSafeFolderName } from "../../workdirs.js";
import { listWorkspaceFiles } from "../../workspace-files.js";
import {
  badRequest,
  isLoopbackHostname,
  json,
  notFound,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";
import type { StoredRun } from "../types.js";

export type WorkspaceGitRoute = Extract<
  RouteMatch,
  | { type: "workspaceGitGet" }
  | { type: "workspaceGitDiff" }
  | { type: "workspaceGitCheckout" }
  | { type: "workspaceGitPrGet" }
  | { type: "workspaceGitPrCreate" }
  | { type: "fsList" }
  | { type: "fsMkdir" }
  | { type: "citeCandidates" }
  | { type: "workspaceFiles" }
>;

export interface WorkspaceGitRouteDeps {
  workdir: string;
  hostname: string | null;
  requestBodyMaxBytes: number;
  runs: Map<string, StoredRun>;
  allowedWorkdirs: Set<string>;
  githubPrRun: CommandRunner;
  githubPrEnv: NodeJS.ProcessEnv;
  listedWorkdir: (raw: unknown) => { ok: true; path: string } | { ok: false; status: number; error: string };
  workdirInFlight: (target: string) => boolean;
  citeScopeFor: (targetWorkdir: string, targetProjectId?: string | null) => CiteScope;
  artifactsForCite: (runWorkdir: string) => Promise<string[]>;
  recapFromRunEvents: (run: StoredRun) => string;
}

export async function handleWorkspaceGitRoute(
  route: WorkspaceGitRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: WorkspaceGitRouteDeps,
): Promise<void> {
  switch (route.type) {
  case "workspaceGitGet": {
    const listed = deps.listedWorkdir(route.workdir);
    if (!listed.ok) return json(res, listed.status, { error: listed.error });
    return json(res, 200, publicWorkspaceGit(await probeWorkspaceGit(listed.path)));
  }

  /**
   * T4 真 patch 端点：单个文件「工作区相对 HEAD」的行号与上下文行。
   *
   * 语义如实：这份 patch 是「工作区相对 HEAD」，**不是「本场 run 专属」**——
   * 它混着用户自己的未提交改动与上一场 run 的改动。「这场 run 碰过哪些
   * 路径」由事件流那条链（runChanges / editHunksFromTimeline）给，两条链
   * 各有各的活：事件流给字节精确的编辑内容但没有位置、write_file 覆盖
   * 拿不到旧版；这里给行号与上下文行（覆盖场景整个新内容都是 + 行），
   * 但没有 run 归属，非 git 目录完全没有。git 不可用一律降级、不抛
   * （probeFilePatch 里做）。
   *
   * 契约：`path` 是**相对仓库 root** 的，不是相对 deps.workdir——deps.workdir 可能是
   * 仓库的子目录。圈禁双检：路径必须同时落在 root 与 deps.workdir 之内。
   */
  case "workspaceGitDiff": {
    const listed = deps.listedWorkdir(route.workdir);
    if (!listed.ok) return json(res, listed.status, { error: listed.error });
    const rel = typeof route.path === "string" ? route.path.trim() : "";
    if (!rel) return badRequest(res, "缺少路径（path）");
    // 圈禁：path 是**相对仓库 root** 的（不是相对 deps.workdir——deps.workdir 可能是
    // 仓库的子目录）。必须**同时落在 root 与 deps.workdir 之内**：只看 root 的话，
    // 相对 root 的 `sub/../sibling` 能通过圈禁却逃出 deps.workdir。
    // resolveInWorkdir 越界时是抛、不是返 null（fs-util.ts），所以包
    // try/catch，越界返 400 而不是漏成 500。
    const gitSnap = await probeWorkspaceGit(listed.path);
    const root = gitSnap.present ? gitSnap.root : listed.path;
    try {
      const abs = resolveInWorkdir(root, rel);   // 第一道：落在 root 内
      resolveInWorkdir(listed.path, abs);        // 第二道：同时落在 deps.workdir 内（绝对路径受支持）
    } catch {
      return badRequest(res, "路径越出了工作目录");
    }
    return json(res, 200, await probeFilePatch(root, rel));
  }

  case "workspaceGitCheckout": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "切换分支仅本机（loopback）可用" });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { workdir?: unknown; branch?: unknown; dirtyAction?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    const listed = deps.listedWorkdir(parsed.workdir);
    if (!listed.ok) return json(res, listed.status, { error: listed.error });
    const branch = typeof parsed.branch === "string" ? parsed.branch.trim() : "";
    if (!branch) return badRequest(res, "缺少分支名（branch）");
    let dirtyAction: WorkspaceDirtyAction | undefined;
    if (parsed.dirtyAction !== undefined && parsed.dirtyAction !== null && parsed.dirtyAction !== "") {
      if (parsed.dirtyAction !== "stash" && parsed.dirtyAction !== "discard") {
        return badRequest(res, "dirtyAction 只能是 stash 或 discard");
      }
      dirtyAction = parsed.dirtyAction;
    }
    const current = await probeWorkspaceGit(listed.path);
    if (!current.present) {
      return json(res, 409, { error: "当前工作目录不是 git 仓库", present: false });
    }
    if (!current.branches.includes(branch)) {
      return badRequest(res, `本地没有分支 ${branch}`);
    }
    if (current.dirty && !dirtyAction) {
      return json(res, 409, {
        error: "工作区有未提交改动，切换前需要先选择如何处理",
        code: "dirty_worktree",
        dirty: true,
        branch: current.branch,
      });
    }
    try {
      const next = await switchWorkspaceBranch(listed.path, branch, dirtyAction ? { dirtyAction } : {});
      return json(res, 200, publicWorkspaceGit(next));
    } catch (error) {
      if (error instanceof DirtyWorktreeError) {
        return json(res, 409, {
          error: error.message,
          code: error.code,
          dirty: true,
          branch: current.branch,
        });
      }
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith("非法分支名")) return badRequest(res, message);
      return json(res, 409, { error: message });
    }
  }

  case "workspaceGitPrGet": {
    const listed = deps.listedWorkdir(route.workdir);
    if (!listed.ok) return json(res, listed.status, { error: listed.error });
    const git = await probeWorkspaceGit(listed.path);
    let base: string | undefined;
    if (git.present) {
      try {
        base = await resolveDefaultBase(git.root, deps.githubPrRun);
      } catch {
        base = undefined;
      }
    }
    return json(res, 200, publicGithubPrReady(inspectGithubPrReady(git, deps.githubPrEnv, { base })));
  }

  case "workspaceGitPrCreate": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "开 PR 仅本机（loopback）可用" });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let parsed: { workdir?: unknown; title?: unknown; body?: unknown; base?: unknown; head?: unknown };
    try {
      parsed = JSON.parse(body);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    const listed = deps.listedWorkdir(parsed.workdir);
    if (!listed.ok) return json(res, listed.status, { error: listed.error });
    try {
      const created = await createGithubPullRequest({
        workdir: listed.path,
        title: typeof parsed.title === "string" ? parsed.title : undefined,
        body: typeof parsed.body === "string" ? parsed.body : undefined,
        base: typeof parsed.base === "string" ? parsed.base : undefined,
        head: typeof parsed.head === "string" ? parsed.head : undefined,
      }, {
        run: deps.githubPrRun,
        env: deps.githubPrEnv,
      });
      return json(res, 200, publicGithubPrResult(created));
    } catch (error) {
      if (error instanceof GithubPrError) {
        return json(res, error.status, { error: error.message, code: error.code });
      }
      const message = error instanceof Error ? error.message : String(error);
      return json(res, 409, { error: message });
    }
  }

  case "fsList": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "目录浏览仅本机（loopback）可用" });
    }
    /**
     * 目录浏览只给「添加目录」浮层供数：只列目录不列文件；.开头的隐藏目录
     * 不列；读不了的跳过而不是让整个列表失败。path 省略 = 给常用起点
     * （宿主 deps.workdir + 现有白名单 + 系统盘符/根）。
     */
    if (route.path === null || route.path.trim() === "") {
      const roots: { name: string; path: string }[] = [];
      const seenRoots = new Set<string>();
      const pushRoot = (p: string, name: string) => {
        const key = resolve(p);
        if (seenRoots.has(key)) return;
        seenRoots.add(key);
        roots.push({ name, path: key });
      };
      pushRoot(deps.workdir, "宿主工作目录");
      for (const d of deps.allowedWorkdirs) {
        if (d !== deps.workdir) pushRoot(d, "白名单目录");
      }
      try {
        const home = homedir();
        if (home) {
          pushRoot(home, "用户主目录");
          for (const [folder, label] of [
            ["Desktop", "桌面"],
            ["Documents", "文档"],
            ["Downloads", "下载"],
            ["桌面", "桌面"],
            ["文档", "文档"],
            ["下载", "下载"],
          ] as const) {
            const place = join(home, folder);
            try {
              await access(place);
              pushRoot(place, label);
            } catch { /* 这台机器没有这个常用目录 */ }
          }
        }
      } catch { /* homedir 不可用时仍有盘符/白名单 */ }
      if (process.platform === "win32") {
        for (const letter of "CDEFGHIJKLMNOPQRSTUVWXYZ") {
          const drive = `${letter}:\\`;
          try {
            await access(drive);
            pushRoot(drive, `${letter}: 盘`);
          } catch { /* 盘符不存在，跳过 */ }
        }
      } else {
        pushRoot("/", "根目录");
      }
      return json(res, 200, { path: null, parent: null, dirs: roots, separator: sep });
    }
    const asked = resolve(route.path.trim());
    let st;
    try {
      st = await stat(asked);
    } catch {
      return notFound(res, `目录不存在或读不了：${asked}`);
    }
    if (!st.isDirectory()) {
      return badRequest(res, `不是目录：${asked}`);
    }
    let entries;
    try {
      entries = await readdir(asked, { withFileTypes: true });
    } catch {
      return json(res, 403, { error: `没有权限读取该目录：${asked}` });
    }
    const dirs: { name: string; path: string }[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.name.startsWith(".")) continue;
      const abs = join(asked, entry.name);
      try {
        // realpath 一石三鸟：解符号链接（点进去落在真实位置）、
        // 顺带验证子目录真实存在且可读、过滤 dangling link
        const real = resolve(await realpath(abs));
        const sub = await stat(real);
        if (!sub.isDirectory()) continue;
        await access(real);
        dirs.push({ name: entry.name, path: real });
      } catch { /* 读不了/断链的目录跳过 */ }
    }
    dirs.sort((a, b) => a.name.localeCompare(b.name));
    const parent = dirname(asked);
    return json(res, 200, {
      path: asked,
      parent: parent === asked ? null : parent,
      dirs,
      separator: sep,
    });
  }

  case "fsMkdir": {
    if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
      return json(res, 403, { error: "新建文件夹仅本机（loopback）可用" });
    }
    let mkdirBody: string;
    try {
      mkdirBody = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let mkdirParsed: { path?: unknown; name?: unknown };
    try {
      mkdirParsed = JSON.parse(mkdirBody);
    } catch {
      return badRequest(res, "Invalid JSON body");
    }
    if (typeof mkdirParsed.path !== "string" || !mkdirParsed.path.trim()) {
      return badRequest(res, "缺少父目录路径（path）");
    }
    if (typeof mkdirParsed.name !== "string" || !isSafeFolderName(mkdirParsed.name)) {
      return badRequest(res, "文件夹名不合法（不能含路径分隔符或 \\ / : * ? \" < > |）");
    }
    const parent = resolve(mkdirParsed.path.trim());
    try {
      const parentStat = await stat(parent);
      if (!parentStat.isDirectory()) {
        return badRequest(res, `不是目录：${parent}`);
      }
    } catch {
      return notFound(res, `目录不存在或读不了：${parent}`);
    }
    const target = join(parent, mkdirParsed.name.trim());
    if (resolve(dirname(target)) !== parent) {
      return badRequest(res, "文件夹名不合法");
    }
    try {
      await mkdir(target, { recursive: false });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EEXIST") {
        return json(res, 409, { error: `已经有这个文件夹：${target}` });
      }
      return json(res, 500, {
        error: `新建失败：${error instanceof Error ? error.message : String(error)}`,
      });
    }
    return json(res, 200, { path: target, parent, name: mkdirParsed.name.trim() });
  }

  case "citeCandidates": {
    const listed = deps.listedWorkdir(route.workdir);
    if (!listed.ok) return json(res, listed.status, { error: listed.error });
    const root = listed.path;
    const scope = deps.citeScopeFor(root);
    const artifactByDir = new Map<string, Promise<string[]>>();
    const rows = [];
    for (const r of [...deps.runs.values()]) {
      const runDir = resolve(r.workdir ?? deps.workdir);
      if (!isCiteableRun({ workdir: runDir, projectId: r.projectId }, scope)) continue;
      let pending = artifactByDir.get(runDir);
      if (!pending) {
        pending = deps.artifactsForCite(runDir);
        artifactByDir.set(runDir, pending);
      }
      const artifacts = await pending;
      rows.push({
        runId: r.id,
        title: resolveRunTitle(r.title, r.task),
        task: oneLineTask(r.task),
        conversationRecap: r.conversationRecap || deps.recapFromRunEvents(r) || null,
        continuedFrom: r.continuedFrom ?? null,
        createdAt: r.createdAt,
        artifacts,
        workdirLabel: citeWorkdirLabel(runDir),
      });
    }
    const candidates = visibleCiteRuns(rows)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(({ continuedFrom: _c, createdAt: _t, ...rest }) => rest);
    return json(res, 200, {
      workdir: root,
      ...(scope.projectId ? { projectId: scope.projectId } : {}),
      candidates,
    });
  }

  case "workspaceFiles": {
    const listed = deps.listedWorkdir(route.workdir);
    if (!listed.ok) return json(res, listed.status, { error: toBrowserApiError(listed.error) });
    const listedFiles = await listWorkspaceFiles(listed.path, route.q ?? "");
    return json(res, 200, { workdir: listed.path, files: listedFiles.files });
  }
  }
}
