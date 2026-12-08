import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const UI_DIR = join(__dirname, "..");
export const PUBLIC_DIR = join(UI_DIR, "public");
const PHOSPHOR_RELATIVE = join("@phosphor-icons", "web", "src", "regular");
const PHOSPHOR_DIR = [
  // 源码态：<repo>/ui/server.ts → <repo>/node_modules
  join(UI_DIR, "..", "node_modules", PHOSPHOR_RELATIVE),
  // 编译态：<repo>/dist/ui/server.js → <repo>/node_modules
  join(UI_DIR, "..", "..", "node_modules", PHOSPHOR_RELATIVE),
  // npm 安装后从包根启动时的兜底
  join(process.cwd(), "node_modules", PHOSPHOR_RELATIVE),
].find((candidate) => existsSync(candidate))
  ?? join(UI_DIR, "..", "node_modules", PHOSPHOR_RELATIVE);

const KATEX_RELATIVE = join("katex", "dist");
const KATEX_DIR = [
  join(UI_DIR, "..", "node_modules", KATEX_RELATIVE),
  join(UI_DIR, "..", "..", "node_modules", KATEX_RELATIVE),
  join(process.cwd(), "node_modules", KATEX_RELATIVE),
].find((candidate) => existsSync(candidate))
  ?? join(UI_DIR, "..", "node_modules", KATEX_RELATIVE);

/**
 * UI 图标走本地、固定版本的 Phosphor 字体，不依赖运行时 CDN。
 *
 * 这里只暴露实际用到的四个静态文件；不能把 node_modules 整棵目录挂到 HTTP
 * 根下。这样既保留离线可用性，也不把依赖包里的源码与元数据意外暴露出去。
 */
const VENDOR_STATIC = new Map<string, string>([
  ["vendor/phosphor/style.css", join(PHOSPHOR_DIR, "style.css")],
  ["vendor/phosphor/Phosphor.woff2", join(PHOSPHOR_DIR, "Phosphor.woff2")],
  ["vendor/phosphor/Phosphor.woff", join(PHOSPHOR_DIR, "Phosphor.woff")],
  ["vendor/phosphor/Phosphor.ttf", join(PHOSPHOR_DIR, "Phosphor.ttf")],
  ["vendor/katex/katex.min.js", join(KATEX_DIR, "katex.min.js")],
  ["vendor/katex/katex.min.css", join(KATEX_DIR, "katex.min.css")],
  ["vendor/katex/contrib/auto-render.min.js", join(KATEX_DIR, "contrib", "auto-render.min.js")],
]);

const KATEX_FONT_RE = /^vendor\/katex\/fonts\/([A-Za-z0-9._-]+\.(?:woff2|woff|ttf))$/;

/** 白名单内的 vendor 文件；KaTeX 字体按名放行，不挂整棵 node_modules。 */
export function resolveVendorFile(urlPath: string): string | undefined {
  const exact = VENDOR_STATIC.get(urlPath);
  if (exact) return exact;
  const font = urlPath.match(KATEX_FONT_RE);
  const fontName = font?.[1];
  if (fontName) {
    const abs = join(KATEX_DIR, "fonts", fontName);
    if (existsSync(abs)) return abs;
  }
  return undefined;
}

export const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};

export const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".pdf": "application/pdf",
  ".json": "application/json; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".csv": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
};

export function contentTypeOf(name: string): string {
  const ext = extname(name).toLowerCase();
  if (CONTENT_TYPES[ext]) return CONTENT_TYPES[ext]!;
  // 源码一律按纯文本预览：按扩展名猜 MIME 容易把 .ts 之类当成别的东西
  if (/\.(ts|tsx|js|jsx|py|c|h|cpp|rs|go|java|sh|yml|yaml|toml|ini|xml)$/i.test(name)) {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
}

/**
 * 整站预览 MIME：`.js` 必须是可执行脚本类型，不能走 contentTypeOf 的 text/plain。
 * 仅用于 `/site/*`；单文件 artifact 预览仍用 contentTypeOf（禁脚本 CSP）。
 */
export function siteContentTypeOf(name: string): string {
  const ext = extname(name).toLowerCase();
  if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
    return "text/javascript; charset=utf-8";
  }
  if (ext === ".wasm") return "application/wasm";
  if (CONTENT_TYPES[ext]) return CONTENT_TYPES[ext]!;
  if (/\.(map)$/i.test(name)) return "application/json; charset=utf-8";
  return contentTypeOf(name);
}

/** 整站预览 CSP：允许同源脚本/样式/资源；仍禁外链与 form。配合 iframe 无 allow-same-origin。 */
export const SITE_PREVIEW_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "object-src 'none'",
].join("; ");

/**
 * 整站预览 Permissions-Policy：无源 iframe 对不上 `'src'`，必须 `*`。
 * 与预览 iframe 的 `allow="webgl *; xr-spatial-tracking *"` 对齐。
 */
export const SITE_PREVIEW_PERMISSIONS_POLICY = "webgl=*, xr-spatial-tracking=*";

/**
 * 把 workdir 相对路径编成整站预览 URL（路径段编码，相对引用才能解析）。
 * `demos/a/index.html` → `/api/runs/<id>/site/demos/a/index.html`
 */
export function sitePreviewUrl(runId: string, relativePath: string): string {
  const normalized = String(relativePath ?? "")
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\/+/g, "/");
  if (!normalized) throw new Error("site preview path is empty");
  const segments = normalized.split("/").map((seg) => encodeURIComponent(seg)).join("/");
  return `/api/runs/${encodeURIComponent(runId)}/site/${segments}`;
}

/** 解码 `/site/` 后的路径段；拒绝空段与 `.`/`..`（圈禁前先挡一层）。 */
export function decodeSitePreviewPath(encodedPath: string): string {
  const raw = String(encodedPath ?? "").replace(/^\/+/, "");
  if (!raw) throw new Error("site preview path is empty");
  const parts = raw.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      throw new Error("site preview path is not valid URI encoding");
    }
    if (decoded === "." || decoded === ".." || decoded.includes("\0") || /[\\/]/.test(decoded)) {
      throw new Error("site preview path contains illegal segment");
    }
    out.push(decoded);
  }
  if (out.length === 0) throw new Error("site preview path is empty");
  return out.join("/");
}

/**
 * "在文件管理器里选中它"的平台命令。**返回参数数组而不是命令串**——
 * 拼串就等于把文件名交给命令行解析器去解释。
 */
export function revealCommand(
  abs: string,
  kind: "file" | "directory" = "file",
): { file: string; args: string[] } | null {
  if (process.platform === "win32") {
    return kind === "directory"
      ? { file: "explorer.exe", args: [abs] }
      : { file: "explorer.exe", args: [`/select,${abs}`] };
  }
  if (process.platform === "darwin") {
    return kind === "directory" ? { file: "open", args: [abs] } : { file: "open", args: ["-R", abs] };
  }
  if (process.platform === "linux") {
    return { file: "xdg-open", args: [kind === "directory" ? abs : dirname(abs)] };
  }
  return null;
}

/** `file.ts:12:4` 这类显示引用在文件系统里仍指向 `file.ts`。 */
export function localPathTarget(value: string): string {
  return String(value ?? "").trim().replace(/:\d+(?::\d+)?$/, "");
}

const WORKDIR_WALK_SKIP = new Set(["node_modules", ".git", ".agent-run-history"]);

/**
 * 裸文件名在工作目录里唯一时，把它解析成相对路径。
 * 两处同名就不猜——猜错比标「未找到」更糟。
 */
export async function findUniqueWorkdirFile(
  root: string,
  basename: string,
  opts: { maxDepth?: number; maxVisits?: number } = {},
): Promise<string | null> {
  const name = String(basename ?? "").trim();
  if (!name || /[\\/]/.test(name) || name === "." || name === ".." || name.includes("\0")) return null;
  const maxDepth = opts.maxDepth ?? 8;
  const maxVisits = opts.maxVisits ?? 4000;
  const rootAbs = resolve(root);
  const hits: string[] = [];
  let visits = 0;

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (hits.length > 1 || visits >= maxVisits || depth > maxDepth) return;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (hits.length > 1 || visits >= maxVisits) return;
      visits += 1;
      if (ent.name === "." || ent.name === "..") continue;
      const next = join(dir, ent.name);
      if (ent.isDirectory()) {
        if (WORKDIR_WALK_SKIP.has(ent.name)) continue;
        await walk(next, depth + 1);
        continue;
      }
      if (!ent.isFile() && !ent.isSymbolicLink()) continue;
      if (ent.name !== name) continue;
      const rel = relative(rootAbs, next).split(sep).join("/");
      if (!rel || rel.startsWith("..")) continue;
      hits.push(rel);
    }
  };

  await walk(rootAbs, 0);
  return hits.length === 1 ? hits[0]! : null;
}
