import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, relative, resolve, sep } from "node:path";
import { sameWorkdirPath } from "../../../src/design-workdir.js";
import { MemoryStore, resolveMemoryDir } from "../../../src/memory.js";
import {
  annotateMemoryEntries,
  isSharedMemoryDir,
  readProjectStatus,
  resolveProjectSlug,
} from "../../../src/project-status.js";
import { resolveInWorkdir } from "../../../src/tools/fs-util.js";
import { toBrowserApiError } from "../../api-errors.js";
import { normalizeWorkspaceFace } from "../../history.js";
import { badRequest, json, notFound } from "../http.js";
import type { RouteMatch } from "../router.js";
import {
  collectTouchedPaths,
  detectGitRepo,
  probeGitForFile,
  SEARCH_DEFAULT_LIMIT,
  SEARCH_MAX_LIMIT,
  SEARCH_MIN_QUERY_CHARS,
  searchRunHistory,
  utf8SafeHead,
  type RunChangeEntry,
} from "../search-and-changes.js";
import type { StoredRun } from "../types.js";

export type MemorySearchRoute = Extract<
  RouteMatch,
  | { type: "memoryList" }
  | { type: "memoryRead" }
  | { type: "searchRuns" }
  | { type: "runChanges" }
>;

export interface MemorySearchRouteDeps {
  workdir: string;
  historyRoot: string | null;
  defaultMemoryDir: string;
  defaultMemoryStore: MemoryStore;
  memoryReadMaxBytes: number;
  allowedWorkdirs: Set<string>;
  runs: Map<string, StoredRun>;
  listedWorkdir: (raw: unknown) => { ok: true; path: string } | { ok: false; status: number; error: string };
  projectIdForWorkdir: (runWorkdir: string, explicit?: string | null) => string | undefined;
  hydrateArchive: (run: StoredRun) => Promise<void>;
}

export async function handleMemorySearchRoute(
  route: MemorySearchRoute,
  _req: IncomingMessage,
  res: ServerResponse,
  deps: MemorySearchRouteDeps,
): Promise<void> {
  switch (route.type) {
  case "memoryList": {
    /**
     * T5 记忆面板：默认 current = 当前项目 + 全局教训 + 进行中看板。
     * 目录不存在 = 还没有记忆，返回空列表而不是报错（与 MemoryStore.list 同口径）。
     */
    let targetWorkdir = deps.workdir;
    if (route.workdir) {
      const listed = deps.listedWorkdir(route.workdir);
      if (!listed.ok) return json(res, listed.status, { error: listed.error });
      targetWorkdir = listed.path;
    }
    const memDir = resolveMemoryDir(targetWorkdir);
    const store = memDir === deps.defaultMemoryDir ? deps.defaultMemoryStore : new MemoryStore(memDir);
    const shared = isSharedMemoryDir(targetWorkdir, memDir);
    const projectId = deps.projectIdForWorkdir(targetWorkdir);
    const project = resolveProjectSlug(targetWorkdir, projectId);
    const annotated = await annotateMemoryEntries(store, targetWorkdir, projectId);
    const visible = route.scope === "all"
      ? annotated
      : annotated.filter((entry) => entry.scope !== "other");
    const withMtime = await Promise.all(
      visible.map(async (entry) => {
        let mtimeMs: number | null = null;
        try {
          mtimeMs = (await stat(join(memDir, entry.name))).mtimeMs;
        } catch { /* 列出后被并发删掉：mtime 降级为 null，不拖垮整个列表 */ }
        return { name: entry.name, summary: entry.summary, sizeBytes: entry.sizeBytes, scope: entry.scope, mtimeMs };
      }),
    );
    const status = await readProjectStatus(store, targetWorkdir, shared, projectId);
    return json(res, 200, {
      dir: memDir,
      project,
      shared,
      status,
      entries: withMtime,
    });
  }

  case "memoryRead": {
    /**
     * T5 单条记忆全文（只读）。名字已在路由层按 MemoryStore.NAME_RE 校验
     * （含嵌套路径）；resolvePath 再做一次逃逸校验（双保险）。
     */
    let content: string;
    try {
      content = await deps.defaultMemoryStore.read(route.name);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === "ENOENT") return notFound(res, `Memory not found: ${route.name}`);
      return badRequest(res, error instanceof Error ? error.message : String(error));
    }
    const sizeBytes = Buffer.byteLength(content, "utf8");
    let truncated = false;
    if (sizeBytes > deps.memoryReadMaxBytes) {
      content = utf8SafeHead(content, deps.memoryReadMaxBytes);
      truncated = true;
    }
    return json(res, 200, { name: route.name, content, sizeBytes, truncated });
  }

  case "searchRuns": {
    /**
     * T6 全局搜索：历史档案的标题（meta.task）+ 正文（transcript.jsonl）
     * 大小写不敏感子串匹配。只读；无历史根（注入 modelClient 的测试宿主
     * 缺省不落盘）时返回空结果而不是报错，与 memoryList 同口径。
     */
    const query = route.query.trim();
    if (query.length < SEARCH_MIN_QUERY_CHARS) {
      return badRequest(res, `Query must be at least ${SEARCH_MIN_QUERY_CHARS} characters`);
    }
    if (!deps.historyRoot) {
      return json(res, 200, { query, results: [], truncatedRuns: false });
    }
    let limit = SEARCH_DEFAULT_LIMIT;
    if (route.limit !== null) {
      const parsed = Number(route.limit);
      if (Number.isInteger(parsed) && parsed >= 1) {
        limit = Math.min(parsed, SEARCH_MAX_LIMIT);
      }
    }
    return json(res, 200, await searchRunHistory(deps.historyRoot, query, limit));
  }

  /**
   * T8 变更审查：这次运行**成功**触碰了哪些文件。
   *
   * 数据源是 run 的事件流（在飞 run 的内存缓冲 / 归档 run 的 events.jsonl，
   * hydrateArchive 统一成同一份），只聚合 write_file / write_pptx / edit_file 的 tool_call
   * 入参路径——bash 写盘从入参读不出路径，宁缺勿假。
   *
   * ★ T28：口径与客户端 `deriveTouchedFiles` 逐条同义（成功才算、verifier 段
   * 不算、路径归一），理由见 collectTouchedPaths 的注释。此前两侧不同，
   * 同一个 run 在 T8 与 T7 上给出两个数字而两处都写"改了 N 个文件"。
   *
   * 圈禁与产物取件同一条纪律：路径按**该 run 自己的 deps.workdir** 用
   * resolveInWorkdir 解析；越界路径（含 deps.workdir 已被删导致无法校验）标
   * outOfScope: true，不 stat、不提供 git 信息，前端因此不给预览。
   * git 是增强不是门槛：非仓库 / git 不可用 / 单文件探针超 3 秒，一律
   * 静默降级为 git: null。
   */
  case "runChanges": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    await deps.hydrateArchive(run); // 归档 run 的事件在磁盘上，首次访问才读
    const runRoot = run.workdir ?? deps.workdir;
    /**
     * T14 ?deps.workdir= 校验：调用方可以声明它以为的目录，但**不能拿它换根**。
     * 只有两种目录被认：这场 run 自己记下的那个，或宿主白名单里的。
     * 对不上就 400 把两边的值都摆出来——静默改根会让前端拿着另一个目录的
     * 文件状态当这场运行的证据，正是 T14 要根治的"界面说假话"。
     * 圈禁纪律不变：下面每条路径仍然过 resolveInWorkdir。
     */
    const claimed = typeof route.workdir === "string" ? route.workdir.trim() : "";
    if (claimed) {
      if (![...deps.allowedWorkdirs].some((dir) => sameWorkdirPath(dir, claimed))) {
        return json(res, 400, {
          error: `工作目录不在白名单内：${claimed}`,
          runWorkdir: runRoot,
        });
      }
      if (!sameWorkdirPath(claimed, runRoot)) {
        return json(res, 400, {
          error: `这次运行的工作目录是 "${runRoot}"，与请求里的 "${claimed}" 不同`,
          runWorkdir: runRoot,
        });
      }
    }
    const root = runRoot;
    const isRepo = await detectGitRepo(root);
    const resolvedRoot = resolve(root);
    const touched = collectTouchedPaths(run.events);
    const changes: RunChangeEntry[] = await Promise.all(
      touched.map(async (t) => {
        let abs: string | null = null;
        try {
          abs = resolveInWorkdir(root, t.input);
        } catch { /* 越界：不 stat、不探 git，只如实回报入参原文 */ }
        const outOfScope = abs === null;
        const relPath = abs
          ? relative(resolvedRoot, abs).split(sep).join("/") || "."
          : t.input;
        let exists = false;
        let sizeBytes: number | null = null;
        let mtimeMs: number | null = null;
        if (abs) {
          try {
            const st = await stat(abs);
            if (st.isFile()) {
              exists = true;
              sizeBytes = st.size;
              mtimeMs = st.mtimeMs;
            }
          } catch { /* 写完又被删：exists=false 也是事实 */ }
        }
        const git = isRepo && abs ? await probeGitForFile(root, relPath) : null;
        return {
          path: relPath,
          ops: [...t.ops],
          count: t.count,
          lastAt: t.lastAt,
          outOfScope,
          exists,
          sizeBytes,
          mtimeMs,
          git,
        };
      }),
    );
    // 最近触碰的排最前：审查视线先看"最后动了什么"
    changes.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
    return json(res, 200, { runId: run.id, workdir: root, git: isRepo, changes });
  }
  }
}
