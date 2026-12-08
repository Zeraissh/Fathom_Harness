import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  CARD_PNG_CAPTURE_UNAVAILABLE,
  CARD_PNG_NO_FRAMES,
  isCardPngError,
  pngRelPathsForHtml,
  requirePngFrames,
  type PngCaptureFn,
} from "../../../src/card-png.js";
import {
  convertDeckHtmlToPptx,
  DECK_PPTX_NO_SLIDES,
  deckSlideTitle,
  isDeckPptxError,
  joinHtmlRelative,
  pptxRelPathForHtml,
  relativeStylesheetHrefs,
} from "../../../src/deck-pptx.js";
import {
  isOoxmlPreviewError,
  officeKindFromPath,
  parseOfficePreview,
} from "../../../src/ooxml-preview.js";
import { resolveInWorkdir } from "../../../src/tools/fs-util.js";
import {
  copyDesignTemplate,
  listDesignTemplates,
  parseDesignPalette,
  readDesignMd,
} from "../../design-templates.js";
import { appendSiteHooks } from "../../public/features/review-mode.js";
import {
  buildStoreZip,
  isSameDirSiteAsset,
  shouldSkipSiteZipName,
  siteRefsFromText,
  zipEntryName,
} from "../../zip.js";
import {
  badRequest,
  json,
  notFound,
  readBody,
  RequestBodyTooLargeError,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";
import {
  contentTypeOf,
  findUniqueWorkdirFile,
  localPathTarget,
  revealCommand,
  SITE_PREVIEW_CSP,
  SITE_PREVIEW_PERMISSIONS_POLICY,
  siteContentTypeOf,
} from "../static.js";
import type { StoredRun } from "../types.js";

export type ExportPreviewRoute = Extract<
  RouteMatch,
  | { type: "inspectPaths" }
  | { type: "artifact" }
  | { type: "site" }
  | { type: "siteZip" }
  | { type: "designTemplates" }
  | { type: "designMd" }
  | { type: "seedTemplate" }
  | { type: "exportPptx" }
  | { type: "exportPng" }
  | { type: "filePreview" }
  | { type: "officePreview" }
  | { type: "reveal" }
>;

export interface ExportPreviewRouteDeps {
  runs: Map<string, StoredRun>;
  workdir: string;
  requestBodyMaxBytes: number;
  filePreviewMaxBytes: number;
  designTemplatesDir: string | null;
  capturePngFrames: PngCaptureFn;
  parsedUrl: URL;
  allowedWorkdirs: Set<string>;
}

export async function handleExportPreviewRoute(
  route: ExportPreviewRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: ExportPreviewRouteDeps,
): Promise<void> {
  switch (route.type) {
  case "inspectPaths": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    let parsed: { paths?: unknown };
    try {
      parsed = JSON.parse(await readBody(req, deps.requestBodyMaxBytes));
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) return requestBodyFailure(res, error);
      return badRequest(res, "Body must be JSON with a paths array");
    }
    if (!Array.isArray(parsed.paths)) return badRequest(res, "paths must be an array");
    if (parsed.paths.length > 64) return badRequest(res, "paths accepts at most 64 items");

    const root = run.workdir ?? deps.workdir;
    const inputs = [...new Set(parsed.paths.map((p) => String(p ?? "").trim()))];
    const inspected = await Promise.all(
      inputs.map(async (input) => {
        if (!input || input.length > 1024) return { input, exists: false as const };
        let abs: string;
        try {
          abs = resolveInWorkdir(root, localPathTarget(input));
        } catch {
          return { input, exists: false as const };
        }
        try {
          const st = await stat(abs);
          const kind = st.isFile() ? "file" : st.isDirectory() ? "directory" : null;
          if (!kind) return { input, exists: false as const };
          const rel = relative(resolve(root), abs).split(sep).join("/") || ".";
          return { input, exists: true as const, path: rel, kind };
        } catch {
          const target = localPathTarget(input);
          if (!/[\\/]/.test(target)) {
            const found = await findUniqueWorkdirFile(root, target);
            if (found) return { input, exists: true as const, path: found, kind: "file" as const };
          }
          return { input, exists: false as const };
        }
      }),
    );
    return json(res, 200, { paths: inspected });
  }

  /**
   * 取一件产物：预览或下载。
   *
   * 三道闸，缺一不可：
   *   ① run 必须存在，且路径按**这次运行自己的 deps.workdir** 解析——
   *      不同运行可以在不同工作目录，拿 A 的 id 取不到 B 的文件；
   *   ② `resolveInWorkdir` 拒绝 `..` 逃逸与工作区外的绝对路径
   *      （与写类工具共用同一个圈禁函数，判据只有一处）；
   *   ③ 只回文件，目录一律 404——否则等于开了目录浏览。
   */
  case "artifact": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    const root = run.workdir ?? deps.workdir;
    let abs: string;
    try {
      abs = resolveInWorkdir(root, route.path);
    } catch (err) {
      return json(res, 400, { error: (err as Error).message });
    }
    try {
      const st = await stat(abs);
      if (!st.isFile()) return notFound(res, "Not a file");
      const body = await readFile(abs);
      const name = basename(abs);
      res.writeHead(200, {
        "Content-Type": contentTypeOf(name),
        "Content-Length": String(body.length),
        // 预览走 inline，下载走 attachment；文件名按 RFC 5987 编码，
        // 中文名不编码会在 header 里变成乱码或被截断
        "Content-Disposition": `${route.download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        // 产物是本地文件，不该被任何中间层缓存住旧版本
        "Cache-Control": "no-store",
        // 预览的是模型生成的 HTML——**不可信内容**。禁掉脚本与外链，
        // 否则等于让它在宿主同源下执行任意 JS（能读同源的 /api/*）
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(body);
      return;
    } catch {
      return notFound(res, `Artifact not found: ${route.path}`);
    }
  }

  /**
   * 整站预览取件：相对路径按 run deps.workdir 圈禁；目录则回 index.html。
   * MIME 用 siteContentTypeOf（.js 可执行）；CSP 允许同源脚本/样式。
   * 点评 runtime 每次 HTML 都注入（休眠）；`?inspect=1` 开机即开。相对资源仍同源可取。
   */
  case "site": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    const root = run.workdir ?? deps.workdir;
    let abs: string;
    try {
      abs = resolveInWorkdir(root, route.path);
    } catch (err) {
      return json(res, 400, { error: (err as Error).message });
    }
    try {
      let st = await stat(abs);
      if (st.isDirectory()) {
        abs = resolveInWorkdir(root, route.path.replace(/\/?$/, "/") + "index.html");
        st = await stat(abs);
      }
      if (!st.isFile()) return notFound(res, "Not a file");
      if (st.size > deps.filePreviewMaxBytes) {
        return json(res, 413, {
          error: `文件过大：${(st.size / 1_000_000).toFixed(1)}MB 超过 ${(deps.filePreviewMaxBytes / 1_000_000).toFixed(0)}MB 预览上限`,
        });
      }
      let body = await readFile(abs);
      const name = basename(abs);
      const type = siteContentTypeOf(name);
      if (type.startsWith("text/html")) {
        const text = body.toString("utf8");
        const looksLikeDeck = /\bslide\b[\s\S]{0,120}data-slide|data-slide[\s\S]{0,80}\bslide\b/i.test(text);
        body = Buffer.from(
          appendSiteHooks(text, {
            deck: route.deck || looksLikeDeck,
            inspect: route.inspect,
            print: route.print,
          }),
          "utf8",
        );
      }
      res.writeHead(200, {
        "Content-Type": type,
        "Content-Length": String(body.length),
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "no-store",
        "Content-Security-Policy": SITE_PREVIEW_CSP,
        "Permissions-Policy": SITE_PREVIEW_PERMISSIONS_POLICY,
        "X-Content-Type-Options": "nosniff",
      });
      res.end(body);
      return;
    } catch {
      return notFound(res, `Site asset not found: ${route.path}`);
    }
  }

  /**
   * 整站 ZIP：入口 HTML + 引用闭包 + 同目录站点资产。
   * 排除 _qa / webb_* / 下划线目录与 node_modules/.git，不把调研残渣打进去。
   */
  case "siteZip": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    const root = run.workdir ?? deps.workdir;
    let abs: string;
    try {
      abs = resolveInWorkdir(root, route.path);
    } catch (err) {
      return json(res, 400, { error: (err as Error).message });
    }
    try {
      let st = await stat(abs);
      if (st.isDirectory()) {
        abs = resolveInWorkdir(root, route.path.replace(/\/?$/, "/") + "index.html");
        st = await stat(abs);
      }
      if (!st.isFile()) return notFound(res, "Not a file");
      const dir = dirname(abs);
      const entries: { name: string; data: Buffer }[] = [];
      const seen = new Set<string>();
      let total = 0;
      const maxFiles = 200;
      const maxBytes = 20_000_000;

      const addFile = async (childAbs: string, childName: string): Promise<void> => {
        if (seen.has(childAbs)) return;
        if (entries.length >= maxFiles) throw new Error("too many files");
        const data = await readFile(childAbs);
        total += data.length;
        if (total > maxBytes) throw new Error("archive too large");
        seen.add(childAbs);
        entries.push({ name: zipEntryName(childName), data });
      };

      const kids = await readdir(dir, { withFileTypes: true });
      for (const kid of kids) {
        if (shouldSkipSiteZipName(kid.name)) continue;
        if (kid.isDirectory()) continue;
        if (!kid.isFile()) continue;
        if (!isSameDirSiteAsset(kid.name) && kid.name !== basename(abs)) continue;
        await addFile(join(dir, kid.name), kid.name);
      }
      await addFile(abs, basename(abs));

      const queue = [...entries];
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i]!;
        const ext = extname(item.name).toLowerCase();
        if (ext !== ".html" && ext !== ".htm" && ext !== ".css") continue;
        const text = item.data.toString("utf8");
        const fromDir = dirname(join(dir, item.name));
        for (const ref of siteRefsFromText(text)) {
          let refAbs: string;
          try {
            const relFromRoot = relative(root, join(fromDir, ref));
            refAbs = resolveInWorkdir(root, relFromRoot);
          } catch {
            continue;
          }
          const relFromSite = relative(dir, refAbs).replace(/\\/g, "/");
          if (!relFromSite || relFromSite.startsWith("..")) continue;
          if (relFromSite.split("/").some((seg) => shouldSkipSiteZipName(seg))) continue;
          try {
            const refSt = await stat(refAbs);
            if (!refSt.isFile()) continue;
          } catch {
            continue;
          }
          const before = entries.length;
          await addFile(refAbs, relFromSite);
          if (entries.length > before) queue.push(entries[entries.length - 1]!);
        }
      }

      if (entries.length === 0) return notFound(res, "Empty site directory");
      const zip = buildStoreZip(entries);
      const zipName = `${basename(dir) || "site"}.zip`;
      res.writeHead(200, {
        "Content-Type": "application/zip",
        "Content-Length": String(zip.length),
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(zip);
      return;
    } catch (err) {
      const msg = (err as Error).message ?? "";
      if (msg === "too many files" || msg === "archive too large") {
        return json(res, 413, { error: msg });
      }
      return notFound(res, `Site zip failed: ${route.path}`);
    }
  }

  case "designTemplates": {
    if (!deps.designTemplatesDir) {
      return json(res, 200, { templates: [], disabled: true });
    }
    const templates = await listDesignTemplates(deps.designTemplatesDir);
    return json(res, 200, { templates });
  }

  case "designMd": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    const root = run.workdir ?? deps.workdir;
    try {
      const doc = await readDesignMd(root);
      if (!doc) return json(res, 200, { found: false });
      const palette = parseDesignPalette(doc.text);
      return json(res, 200, {
        found: true,
        path: doc.path,
        text: doc.text,
        palette,
      });
    } catch (err) {
      return json(res, 413, { error: (err as Error).message });
    }
  }

  case "seedTemplate": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    if (!deps.designTemplatesDir) {
      return json(res, 503, { error: "design templates unavailable" });
    }
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (err) {
      return json(res, 413, { error: (err as Error).message });
    }
    let parsed: { template?: unknown; dest?: unknown; force?: unknown };
    try {
      parsed = JSON.parse(body || "{}");
    } catch {
      return badRequest(res, "Invalid JSON");
    }
    const templateId = typeof parsed.template === "string" ? parsed.template : "";
    const destName = typeof parsed.dest === "string" ? parsed.dest : undefined;
    const force = parsed.force === true;
    try {
      const result = await copyDesignTemplate({
        templatesRoot: deps.designTemplatesDir,
        templateId,
        destRoot: run.workdir ?? deps.workdir,
        destName,
        force,
      });
      return json(res, 200, result);
    } catch (err) {
      const msg = (err as Error).message ?? String(err);
      if (msg.startsWith("目标已存在")) return json(res, 409, { error: msg });
      if (msg.startsWith("非法模板") || msg.startsWith("模板不存在") || msg.startsWith("模板缺少")) {
        return badRequest(res, msg);
      }
      return badRequest(res, msg);
    }
  }

  /**
   * 从幻灯 HTML 派生 PPTX。圈在 run deps.workdir；零 .slide 拒绝写盘。
   * 有损版式写进 lossy，不假装像素还原。
   */
  case "exportPptx": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (err) {
      return json(res, 413, { error: (err as Error).message });
    }
    let parsed: { htmlPath?: unknown };
    try {
      parsed = JSON.parse(body || "{}");
    } catch {
      return badRequest(res, "Invalid JSON");
    }
    const root = run.workdir ?? deps.workdir;
    let htmlRel = typeof parsed.htmlPath === "string" ? parsed.htmlPath.trim() : "";
    if (!htmlRel) {
      try {
        const absIndex = resolveInWorkdir(root, "index.html");
        if (existsSync(absIndex)) htmlRel = "index.html";
      } catch { /* 下面再找唯一入口 */ }
      if (!htmlRel) {
        const found = await findUniqueWorkdirFile(root, "index.html");
        if (!found) {
          return badRequest(res, "未指定 htmlPath，且工作目录没有唯一的 index.html");
        }
        htmlRel = found;
      }
    }
    htmlRel = htmlRel.replace(/\\/g, "/");
    if (!/\.html?$/i.test(htmlRel.split("/").pop() ?? "")) {
      return badRequest(res, "htmlPath 必须是 .html 幻灯入口");
    }
    let htmlAbs: string;
    try {
      htmlAbs = resolveInWorkdir(root, htmlRel);
    } catch (err) {
      return json(res, 400, { error: (err as Error).message });
    }
    let html: string;
    try {
      const st = await stat(htmlAbs);
      if (!st.isFile()) return badRequest(res, "htmlPath 不是文件");
      html = await readFile(htmlAbs, "utf8");
    } catch {
      return notFound(res, `HTML not found: ${htmlRel}`);
    }
    const cssParts: string[] = [];
    for (const href of relativeStylesheetHrefs(html)) {
      try {
        const cssAbs = resolveInWorkdir(root, joinHtmlRelative(htmlRel, href));
        cssParts.push(await readFile(cssAbs, "utf8"));
      } catch { /* 缺样式仍转，色板走默认 */ }
    }
    let designMd: string | undefined;
    for (const cand of [...new Set([joinHtmlRelative(htmlRel, "DESIGN.md"), "DESIGN.md"])]) {
      try {
        const mdAbs = resolveInWorkdir(root, cand);
        designMd = await readFile(mdAbs, "utf8");
        break;
      } catch { /* 下一候选 */ }
    }
    try {
      const { ir, bytes } = await convertDeckHtmlToPptx({
        html,
        css: cssParts.join("\n"),
        designMd,
      });
      const pptxRel = pptxRelPathForHtml(htmlRel).replace(/\\/g, "/");
      const pptxAbs = resolveInWorkdir(root, pptxRel);
      await writeFile(pptxAbs, bytes);
      return json(res, 200, {
        path: pptxRel,
        slides: ir.slides.length,
        titles: ir.slides.map(deckSlideTitle),
        lossy: ir.lossy,
      });
    } catch (err) {
      if (isDeckPptxError(err) && err.code === DECK_PPTX_NO_SLIDES) {
        return json(res, 422, { error: err.message, code: err.code });
      }
      return json(res, 400, { error: (err as Error).message ?? String(err) });
    }
  }

  /**
   * 从方图 HTML 派生 PNG。只截 [data-card]，零契约拒绝写盘。
   */
  case "exportPng": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (err) {
      return json(res, 413, { error: (err as Error).message });
    }
    let parsed: { htmlPath?: unknown };
    try {
      parsed = JSON.parse(body || "{}");
    } catch {
      return badRequest(res, "Invalid JSON");
    }
    const root = run.workdir ?? deps.workdir;
    let htmlRel = typeof parsed.htmlPath === "string" ? parsed.htmlPath.trim() : "";
    if (!htmlRel) {
      try {
        const absIndex = resolveInWorkdir(root, "index.html");
        if (existsSync(absIndex)) htmlRel = "index.html";
      } catch { /* 下面再找唯一入口 */ }
      if (!htmlRel) {
        const found = await findUniqueWorkdirFile(root, "index.html");
        if (!found) {
          return badRequest(res, "未指定 htmlPath，且工作目录没有唯一的 index.html");
        }
        htmlRel = found;
      }
    }
    htmlRel = htmlRel.replace(/\\/g, "/");
    if (!/\.html?$/i.test(htmlRel.split("/").pop() ?? "")) {
      return badRequest(res, "htmlPath 必须是 .html 入口");
    }
    let htmlAbs: string;
    try {
      htmlAbs = resolveInWorkdir(root, htmlRel);
    } catch (err) {
      return json(res, 400, { error: (err as Error).message });
    }
    let html: string;
    try {
      const st = await stat(htmlAbs);
      if (!st.isFile()) return badRequest(res, "htmlPath 不是文件");
      html = await readFile(htmlAbs, "utf8");
    } catch {
      return notFound(res, `HTML not found: ${htmlRel}`);
    }
    let frames;
    try {
      frames = requirePngFrames(html);
    } catch (err) {
      if (isCardPngError(err) && err.code === CARD_PNG_NO_FRAMES) {
        return json(res, 422, { error: err.message, code: err.code });
      }
      return json(res, 400, { error: (err as Error).message ?? String(err) });
    }
    try {
      const shots = await deps.capturePngFrames({ htmlAbs, frames });
      const rels = pngRelPathsForHtml(htmlRel, shots.length);
      const paths: string[] = [];
      for (let i = 0; i < shots.length; i++) {
        const rel = (rels[i] ?? `${htmlRel}-${i + 1}.png`).replace(/\\/g, "/");
        const abs = resolveInWorkdir(root, rel);
        await writeFile(abs, shots[i]!.bytes);
        paths.push(rel);
      }
      return json(res, 200, {
        paths,
        count: paths.length,
        lossy: ["截的是契约卡渲染，不是通用整页长图"],
      });
    } catch (err) {
      if (isCardPngError(err) && err.code === CARD_PNG_NO_FRAMES) {
        return json(res, 422, { error: err.message, code: err.code });
      }
      if (isCardPngError(err) && err.code === CARD_PNG_CAPTURE_UNAVAILABLE) {
        return json(res, 503, { error: err.message, code: err.code });
      }
      return json(res, 400, { error: (err as Error).message ?? String(err) });
    }
  }

  /**
   * V-35 文件预览取件：不绑定 run 的只读预览/下载。
   *
   * 圈禁口径与上传同一条线（白名单工作目录），判据与 artifact 同一把尺：
   *   ① 相对路径按 `deps.workdir` 参数（缺省 = 宿主默认工作目录）解析，
   *      该目录必须在白名单内，否则 403；
   *   ② 绝对路径必须落在**某个**白名单工作目录之内——逐一试
   *      `resolveInWorkdir`（与写类工具共用圈禁函数，含 symlink/junction
   *      真实路径校验），全部拒绝即 403；
   *   ③ 只回文件，目录一律 404——否则等于开了目录浏览；
   *   ④ 超过 deps.filePreviewMaxBytes 一律 413——预览不是下载通道。
   * 响应头纪律照搬 artifact：CSP 禁脚本与外链 + nosniff + no-store。
   */
  case "filePreview": {
    const wanted = localPathTarget(route.path);
    let abs = "";
    if (isAbsolute(wanted)) {
      for (const root of deps.allowedWorkdirs) {
        try {
          abs = resolveInWorkdir(root, wanted);
          break;
        } catch { /* 不在这个白名单目录里，试下一个 */ }
      }
      if (!abs) {
        return json(res, 403, { error: `路径不在任何白名单工作目录内：${wanted}` });
      }
    } else {
      // 与上传同一教训（v2-33）：白名单存的是 resolve() 后的规范化路径，
      // 比较前必须归一，否则默认路径会过不了自己的白名单
      const root = resolve(route.workdir || deps.workdir);
      if (!deps.allowedWorkdirs.has(root)) {
        return json(res, 403, { error: `工作目录不在白名单内：${root}` });
      }
      try {
        abs = resolveInWorkdir(root, wanted);
      } catch (err) {
        return json(res, 403, { error: (err as Error).message });
      }
    }
    try {
      const st = await stat(abs);
      if (!st.isFile()) return notFound(res, "Not a file");
      if (st.size > deps.filePreviewMaxBytes) {
        return json(res, 413, {
          error: `文件过大：${(st.size / 1_000_000).toFixed(1)}MB 超过 ${(deps.filePreviewMaxBytes / 1_000_000).toFixed(0)}MB 预览上限`,
        });
      }
      const body = await readFile(abs);
      const name = basename(abs);
      res.writeHead(200, {
        "Content-Type": contentTypeOf(name),
        "Content-Length": String(body.length),
        "Content-Disposition": `${route.download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "no-store",
        // 预览的可能是模型生成的 HTML——**不可信内容**。禁掉脚本与外链，
        // 否则等于让它在宿主同源下执行任意 JS（能读同源的 /api/*）
        "Content-Security-Policy":
          "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; font-src data:",
        "X-Content-Type-Options": "nosniff",
      });
      res.end(body);
      return;
    } catch {
      return notFound(res, `File not found: ${route.path}`);
    }
  }

  /**
   * Office 预览：圈禁后读盘，拆成可翻页的结构化 JSON。
   * 加密 / 坏文件 422；不是 .pptx/.docx 400。文案是预览失败原因，不是「我们不做 Office」。
   */
  case "officePreview": {
    const kind = officeKindFromPath(route.path);
    if (!kind) {
      return json(res, 400, { error: "只预览 .pptx / .docx", code: "UNSUPPORTED" });
    }
    let abs = "";
    if (route.runId) {
      const run = deps.runs.get(route.runId);
      if (!run) return notFound(res, `Run not found: ${route.runId}`);
      const root = run.workdir ?? deps.workdir;
      try {
        abs = resolveInWorkdir(root, localPathTarget(route.path));
      } catch (err) {
        return json(res, 400, { error: (err as Error).message });
      }
    } else {
      const wanted = localPathTarget(route.path);
      if (isAbsolute(wanted)) {
        for (const root of deps.allowedWorkdirs) {
          try {
            abs = resolveInWorkdir(root, wanted);
            break;
          } catch { /* 试下一个白名单根 */ }
        }
        if (!abs) {
          return json(res, 403, { error: `路径不在任何白名单工作目录内：${wanted}` });
        }
      } else {
        const root = resolve(route.workdir || deps.workdir);
        if (!deps.allowedWorkdirs.has(root)) {
          return json(res, 403, { error: `工作目录不在白名单内：${root}` });
        }
        try {
          abs = resolveInWorkdir(root, wanted);
        } catch (err) {
          return json(res, 403, { error: (err as Error).message });
        }
      }
    }
    try {
      const st = await stat(abs);
      if (!st.isFile()) return notFound(res, "Not a file");
      if (st.size > deps.filePreviewMaxBytes) {
        return json(res, 413, {
          error: `文件过大：${(st.size / 1_000_000).toFixed(1)}MB 超过 ${(deps.filePreviewMaxBytes / 1_000_000).toFixed(0)}MB 预览上限`,
        });
      }
      const parsed = parseOfficePreview(await readFile(abs), kind);
      return json(res, 200, {
        kind: parsed.kind,
        pages: parsed.pages,
        mode: "preview",
      });
    } catch (err) {
      if (isOoxmlPreviewError(err)) {
        return json(res, 422, { error: err.message, code: err.code });
      }
      return notFound(res, `File not found: ${route.path}`);
    }
  }

  /**
   * 在系统文件管理器里选中这个文件。
   *
   * 这条是**从网页请求启动本机进程**，所以圈禁必须比取件更严：同一套
   * `resolveInWorkdir` + 必须真实存在 + **参数数组传给 spawn，绝不拼 shell 串**
   * （拼串就等于把文件名交给命令行解析器）。服务只绑 127.0.0.1，
   * 但这不构成放松的理由——绑定是部署事实，圈禁是代码事实。
   */
  case "reveal": {
    const run = deps.runs.get(route.runId);
    if (!run) return notFound(res, `Run not found: ${route.runId}`);
    let body: string;
    try {
      body = await readBody(req, deps.requestBodyMaxBytes);
    } catch (error) {
      return requestBodyFailure(res, error);
    }
    let wanted: string;
    try {
      wanted = String(JSON.parse(body).path ?? "");
    } catch {
      return json(res, 400, { error: "Body must be JSON with a path field" });
    }
    if (!wanted) return json(res, 400, { error: "path is required" });
    const root = run.workdir ?? deps.workdir;
    let abs: string;
    try {
      abs = resolveInWorkdir(root, wanted);
    } catch (err) {
      return json(res, 400, { error: (err as Error).message });
    }
    let targetKind: "file" | "directory" = "file";
    try {
      const st = await stat(abs);
      targetKind = st.isDirectory() ? "directory" : "file";
    } catch {
      return notFound(res, `Artifact not found: ${wanted}`);
    }
    const cmd = revealCommand(abs, targetKind);
    if (!cmd) return json(res, 501, { error: `Unsupported platform: ${process.platform}` });
    try {
      spawn(cmd.file, cmd.args, { detached: true, stdio: "ignore" }).unref();
    } catch (err) {
      return json(res, 500, { error: `Failed to reveal: ${(err as Error).message}` });
    }
    return json(res, 200, { revealed: abs });
  }
  }
}
