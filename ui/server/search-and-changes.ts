import { execFile } from "node:child_process";
import { open, readdir, readFile, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
import { normalizeWorkspaceFace, type ArchivedMeta, type WorkspaceFace } from "../history.js";

// ------------------------------------------------------------------
// T6 全局搜索（/api/search）：标题 + 正文
// ------------------------------------------------------------------

/** 查询词最短长度：单字符子串匹配信噪比太低（一个汉字几乎命中所有档案） */
export const SEARCH_MIN_QUERY_CHARS = 2;
/** 结果 run 数默认上限与硬上限 */
export const SEARCH_DEFAULT_LIMIT = 20;
export const SEARCH_MAX_LIMIT = 100;
/** 扫描 run 数上限：兜底总耗时，超出截断并在响应里标注 truncatedRuns */
export const SEARCH_RUN_SCAN_CAP = 500;
/** 每个 run 最多返回的正文命中条数 */
export const SEARCH_SNIPPETS_PER_RUN = 3;
/** 命中片段前后各带的上下文字符数 */
export const SEARCH_SNIPPET_CONTEXT_CHARS = 60;
/** 单条 transcript 只搜前 10MB：超大档案不拖垮整次搜索 */
export const SEARCH_TRANSCRIPT_MAX_BYTES = 10 * 1024 * 1024;

export interface SearchSnippet {
  text: string;
  lineHint: string;
}

export interface SearchRunResult {
  runId: string;
  title: string;
  workdir: string | null;
  status: string;
  updatedAt: number;
  titleHit: boolean;
  snippets: SearchSnippet[];
}

export interface SearchHistoryResponse {
  query: string;
  results: SearchRunResult[];
  truncatedRuns: boolean;
}

/**
 * 只读文件前 maxBytes 字节并解码 UTF-8。截断点可能落在多字节字符中间，
 * toString 会在末尾留下替换符——替换符不可能匹配任何查询词，于搜索无害。
 * 文件不存在/读失败返回空串（档案坏一条不该拖垮整次搜索，同 loadArchivedMetas 纪律）。
 */
export async function readFileHeadUtf8(file: string, maxBytes: number): Promise<string> {
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(file, "r");
    const size = (await handle.stat()).size;
    const length = Math.min(size, maxBytes);
    if (length <= 0) return "";
    const buf = Buffer.alloc(length);
    await handle.read(buf, 0, length, 0);
    return buf.toString("utf8");
  } catch {
    return "";
  } finally {
    await handle?.close().catch(() => {});
  }
}

/**
 * 从一行 transcript.jsonl 提取可搜索正文。
 * 段形状：{ index, source, messages: [{ role, content }] }——content 是字符串
 * （user）或块数组（assistant 的 text/thinking 块）。坏行返回空串（追加中断
 * 可能留下半行，同 readJsonLines 的跳行纪律）。
 */
export function transcriptLineSearchText(line: string): string {
  let segment: unknown;
  try {
    segment = JSON.parse(line);
  } catch {
    return "";
  }
  if (!segment || typeof segment !== "object") return "";
  const messages = (segment as { messages?: unknown }).messages;
  if (!Array.isArray(messages)) return "";
  const parts: string[] = [];
  for (const message of messages) {
    const content = (message as { content?: unknown } | null)?.content;
    if (typeof content === "string") {
      parts.push(content);
    } else if (Array.isArray(content)) {
      for (const block of content) {
        const b = block as { text?: unknown; thinking?: unknown } | null;
        if (typeof b?.text === "string") parts.push(b.text);
        else if (typeof b?.thinking === "string") parts.push(b.thinking);
      }
    }
  }
  return parts.join("\n");
}

/** 在 text 里取一条命中片段：命中词前后各约 CONTEXT 字符，截断处加省略号 */
export function makeSnippet(text: string, hitAt: number, queryLength: number): string {
  const start = Math.max(0, hitAt - SEARCH_SNIPPET_CONTEXT_CHARS);
  const end = Math.min(text.length, hitAt + queryLength + SEARCH_SNIPPET_CONTEXT_CHARS);
  return (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
}

/**
 * T6 全局搜索主体。只读、串行读盘；圈禁在历史根目录**平铺**的 run 目录内——
 * 目录名来自 readdir 而非客户端输入，且含分隔符/点号的异常条目直接跳过，
 * 没有任何路径参数能把读取引出 root。
 */
export async function searchRunHistory(
  root: string,
  query: string,
  limit: number,
): Promise<SearchHistoryResponse> {
  const queryLower = query.toLowerCase();
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return { query, results: [], truncatedRuns: false }; // 根目录不存在 = 还没有历史
  }
  const truncatedRuns = entries.length > SEARCH_RUN_SCAN_CAP;
  const results: SearchRunResult[] = [];
  let scanned = 0;
  for (const name of entries) {
    if (scanned >= SEARCH_RUN_SCAN_CAP) break;
    if (name === "." || name === ".." || name.includes("/") || name.includes("\\")) continue;
    scanned += 1;
    const dir = join(root, name);
    let meta: ArchivedMeta;
    try {
      meta = JSON.parse(await readFile(join(dir, "meta.json"), "utf8")) as ArchivedMeta;
      if (!meta || meta.version !== 1 || typeof meta.runId !== "string" || meta.runId === "") continue;
    } catch {
      continue; // 半写目录/损坏 meta/无关文件：逐条跳过
    }
    const title = typeof meta.task === "string" ? meta.task : "";
    const titleHit = title.toLowerCase().includes(queryLower);
    const snippets: SearchSnippet[] = [];
    const transcript = await readFileHeadUtf8(join(dir, "transcript.jsonl"), SEARCH_TRANSCRIPT_MAX_BYTES);
    if (transcript) {
      const lines = transcript.split("\n");
      for (let i = 0; i < lines.length && snippets.length < SEARCH_SNIPPETS_PER_RUN; i++) {
        const line = lines[i]!.trim();
        if (!line) continue;
        const text = transcriptLineSearchText(line);
        const hitAt = text.toLowerCase().indexOf(queryLower);
        if (hitAt < 0) continue;
        snippets.push({
          text: makeSnippet(text, hitAt, query.length),
          lineHint: `transcript.jsonl 第 ${i + 1} 行`,
        });
      }
    }
    if (!titleHit && snippets.length === 0) continue;
    results.push({
      runId: meta.runId,
      title,
      workdir: typeof meta.workdir === "string" ? meta.workdir : null,
      status: typeof meta.status === "string" ? meta.status : "done",
      updatedAt:
        typeof meta.finishedAt === "number"
          ? meta.finishedAt
          : typeof meta.createdAt === "number"
            ? meta.createdAt
            : 0,
      titleHit,
      snippets,
    });
  }
  results.sort((a, b) => b.updatedAt - a.updatedAt);
  return { query, results: results.slice(0, limit), truncatedRuns };
}

// ------------------------------------------------------------------
// T8 变更审查（/api/runs/:id/changes）：这次运行触碰了哪些文件
// ------------------------------------------------------------------

/**
 * 能从 tool_call 入参直接读出目标路径的写盘工具 → 操作标签。
 * 与 src/tools/ 的实际注册名一一对应（write_file / write_pptx / edit_file）。
 * bash 不在其中：它的写入藏在任意命令串里，从入参读不出路径——
 * 这与 app.js deriveArtifacts 的口径一致，宁缺勿假。
 * memory_write 有自己的面板（T5），不混入"工作目录变更"。
 */
const CHANGE_TOOL_OPS: Record<string, "write" | "edit"> = {
  write_file: "write",
  write_pptx: "write",
  edit_file: "edit",
};

/** git 子进程硬上限：不可用/超时一律静默降级为 git: null（Supervisor 视图缺了 diff 也要能开） */
const GIT_PROBE_TIMEOUT_MS = 3000;

export interface ChangeGitInfo {
  /** porcelain 归一状态："M" 修改 / "A" 新增（含已暂存）/ "??" 未跟踪 / "D" 已删除 */
  status: string;
  /** `git diff --stat HEAD -- <path>` 的增删行数；无 diff（未跟踪/无变化）为 null */
  added: number | null;
  deleted: number | null;
}

export interface RunChangeEntry {
  /** 相对 run workdir 的正斜杠路径；越界路径保留工具入参原文 */
  path: string;
  ops: string[];
  count: number;
  /** 最后一次触碰的服务端接收时刻（事件包络 ts），无时间戳为 null */
  lastAt: number | null;
  outOfScope: boolean;
  exists: boolean;
  sizeBytes: number | null;
  mtimeMs: number | null;
  git: ChangeGitInfo | null;
}

/**
 * 来源是否属于 verifier（编排来源形如 "s1/verifier"）。
 * 与 `ui/public/app.js` 的同名内部函数逐字同义——T28 的两侧口径靠它对齐。
 */
function isVerifierEventSource(source: unknown): boolean {
  return source === "verifier" || (typeof source === "string" && source.endsWith("/verifier"));
}

/**
 * 工具入参路径 → 归一路径（T28）。与 `deriveTouchedFiles` 同一行写法：
 * `path` 缺了认 `file_path`，反斜杠一律折成正斜杠，再 trim。
 *
 * **已知代价**：POSIX 上文件名里真带反斜杠（合法但近乎不存在）会被折成目录分隔。
 * 这是"与客户端同一口径"的必然结果——客户端一直这么折，两边要么一起折、
 * 要么两个数字继续打架。
 */
function normalizeTouchedPath(input: unknown): string {
  const raw = (input as { path?: unknown; file_path?: unknown } | null | undefined);
  const pick = typeof raw?.path === "string" ? raw.path
    : typeof raw?.file_path === "string" ? raw.file_path
    : null;
  if (pick === null) return "";
  return pick.replace(/\\/g, "/").trim();
}

/**
 * 从事件流聚合写盘工具**成功**触碰的路径。事件形状见 pushEvent：{ seq, source, ts, event } 包络。
 *
 * ★ T28 事实源：**只收成功的调用**，且**不收 verifier 段**——与客户端
 * `app.js` 的 `deriveTouchedFiles` 逐条同义（那边是 `state.timeline` +
 * `resultIsError` 过滤，verifier 事件压根不进 `timeline`）。
 *
 * 此前本函数收下了全部 `tool_call`（含失败的、含等批准被拒的、含还没回结果的、
 * 含 verifier 段的），于是同一个 run 在 T8「变更」分区与 T7「改动」面板给出
 * 两个不同的数字（现场是 25 对 12），而两处都写着「改文件 N 个」——界面在
 * 说谎。定这一侧作事实源的理由：失败的写入**没有改变磁盘**，把它算进"碰过"
 * 会让审查者去找一个并不存在的改动；仓库里同族的三个派生函数
 * （`deriveArtifacts`「没成的不是产物」、`deriveWrittenPaths`「只信成功的
 * tool_result」、`editHunksFromTimeline`）本来就都是这个口径，服务端是唯一的异类。
 *
 * 想看"试过但失败了"是另一个概念（`deriveToolsFace` 的 errors 已经在给），
 * 不许再叫"改了 N 个文件"。
 */
export function collectTouchedPaths(
  events: unknown[],
): { input: string; ops: Set<string>; count: number; lastAt: number | null }[] {
  // 先收一遍结果：toolUseId → 这次调用成不成。没有结果的（在飞 / 等批准 / 被拒）
  // 一律不算——tool_call 只是"打算写"，磁盘上还什么都没有。
  const ok = new Map<string, boolean>();
  for (const envelope of events) {
    if (isVerifierEventSource((envelope as { source?: unknown } | null)?.source)) continue;
    const ev = (envelope as { event?: unknown } | null)?.event as
      | { type?: unknown; toolUseId?: unknown; result?: unknown }
      | undefined;
    if (!ev || ev.type !== "tool_result" || typeof ev.toolUseId !== "string") continue;
    const isError = Boolean((ev.result as { isError?: unknown } | null | undefined)?.isError);
    ok.set(ev.toolUseId, !isError);
  }

  const groups = new Map<
    string,
    { input: string; ops: Set<string>; count: number; lastAt: number | null }
  >();
  for (const envelope of events) {
    if (isVerifierEventSource((envelope as { source?: unknown } | null)?.source)) continue;
    const ev = (envelope as { event?: unknown } | null)?.event as
      | { type?: unknown; name?: unknown; input?: unknown; toolUseId?: unknown }
      | undefined;
    if (!ev || ev.type !== "tool_call" || typeof ev.name !== "string") continue;
    const op = CHANGE_TOOL_OPS[ev.name];
    if (!op) continue;
    const input = normalizeTouchedPath(ev.input);
    if (!input) continue;
    if (ok.get(typeof ev.toolUseId === "string" ? ev.toolUseId : "") !== true) continue;
    const ts = (envelope as { ts?: unknown } | null)?.ts;
    const at = typeof ts === "number" && Number.isFinite(ts) ? ts : null;
    let group = groups.get(input);
    if (!group) {
      group = { input, ops: new Set(), count: 0, lastAt: null };
      groups.set(input, group);
    }
    group.ops.add(op);
    group.count += 1;
    if (at !== null) group.lastAt = at;
  }
  return [...groups.values()];
}

/** porcelain 行首两个字符 → 归一状态。优先级：未跟踪 > 删除 > 新增 > 修改 > 其他原样首字符。 */
export function parseGitPorcelainStatus(line: string): string | null {
  if (!line || line.length < 2) return null;
  const xy = line.slice(0, 2);
  if (xy === "??") return "??";
  if (xy.includes("D")) return "D";
  if (xy.includes("A")) return "A";
  if (xy.includes("M")) return "M";
  const first = xy.trim().charAt(0);
  return first || null;
}

/** 解析 `git diff --stat` 的汇总行：「 1 file changed, 5 insertions(+), 3 deletions(-)」。 */
export function parseDiffStatSummary(text: string): { added: number | null; deleted: number | null } {
  const m = /(\d+)\s+files?\s+changed/.exec(text);
  if (!m) return { added: null, deleted: null };
  const ins = /(\d+)\s+insertions?\(\+\)/.exec(text);
  const del = /(\d+)\s+deletions?\(-\)/.exec(text);
  return {
    added: ins ? Number(ins[1]) : 0,
    deleted: del ? Number(del[1]) : 0,
  };
}

const execFileAsync = promisify(execFile);

/** 单文件 git 探针：porcelain 状态 + diff 统计。任何失败/超时 → null（静默降级）。 */
export async function probeGitForFile(root: string, relPath: string): Promise<ChangeGitInfo | null> {
  try {
    const statusOut = await execFileAsync("git", ["status", "--porcelain", "--", relPath], {
      cwd: root,
      timeout: GIT_PROBE_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      // Windows 上 execFile 不经 shell：参数按数组逐个传递，没有转义面
      windowsHide: true,
    });
    const firstLine = statusOut.stdout.split("\n").find((l) => l.trim().length > 0) ?? "";
    const status = parseGitPorcelainStatus(firstLine);
    if (!status) return null; // 干净文件（已提交且无改动）不挂徽章
    let added: number | null = null;
    let deleted: number | null = null;
    if (status !== "??") {
      // HEAD 口径同时覆盖已暂存与未暂存改动；未跟踪文件无 diff 可言
      const diffOut = await execFileAsync("git", ["diff", "--stat", "HEAD", "--", relPath], {
        cwd: root,
        timeout: GIT_PROBE_TIMEOUT_MS,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
      });
      ({ added, deleted } = parseDiffStatSummary(diffOut.stdout));
    }
    return { status, added, deleted };
  } catch {
    return null; // git 不在 PATH、非仓库、超时、被杀——一律降级，视图照样能开
  }
}

/** workdir 是否 git 仓库（.git 存在即可，文件或目录都算——worktree 的 .git 是文件）。 */
export async function detectGitRepo(root: string): Promise<boolean> {
  try {
    await stat(join(root, ".git"));
    return true;
  } catch {
    return false;
  }
}

/**
 * 按字节上限截断 UTF-8 文本，回退到完整字符边界——
 * 直接 Buffer.subarray 会在多字节字符中间下刀，解码出替换符导致结果反而超上限。
 */
export function utf8SafeHead(text: string, maxBytes: number): string {
  const buf = Buffer.from(text, "utf8").subarray(0, maxBytes);
  let end = buf.length;
  for (let i = Math.max(0, buf.length - 4); i < buf.length; i++) {
    const b = buf[i]!;
    const seqLen = b < 0x80 ? 1 : b < 0xc0 ? 0 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
    if (seqLen === 0) continue; //  continuation byte：归属前面的序列
    if (i + seqLen > buf.length) { end = i; break; } // 序列伸出截断点 → 整段丢弃
  }
  return buf.subarray(0, end).toString("utf8");
}
