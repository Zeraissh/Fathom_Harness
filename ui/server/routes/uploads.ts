import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { resolveInWorkdir } from "../../../src/tools/fs-util.js";
import {
  badRequest,
  json,
  notFound,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";

export type UploadsRoute = Extract<
  RouteMatch,
  | { type: "upload" }
  | { type: "uploadDelete" }
>;

export interface UploadsRouteDeps {
  workdir: string;
  allowedWorkdirs: Set<string>;
  requestBodyMaxBytes: number;
  uploadMaxBytes: number;
  uploadSubdir: string;
  localPathTarget: (raw: string) => string;
}

export async function handleUploadsRoute(
  route: UploadsRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: UploadsRouteDeps,
): Promise<void> {
  switch (route.type) {
    case "upload": {
      /**
       * V-34 上传：文件一律落进**工作目录之内**，而且只落在白名单声明过的
       * 那些目录里。上传是宿主侧的写入（用户自己在写，不是 agent），所以
       * 不走审批门；但写入边界一步都不能放松——它和工具的圈禁根是同一条线。
       */
      let body: string;
      try {
        body = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsed: { name?: string; data?: string; workdir?: string };
      try {
        parsed = JSON.parse(body);
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      if (typeof parsed.name !== "string" || !parsed.name.trim()) {
        return badRequest(res, 'Missing or invalid "name" field');
      }
      if (typeof parsed.data !== "string") {
        return badRequest(res, 'Missing or invalid "data" field (base64)');
      }

      const target = resolve(parsed.workdir || deps.workdir);
      if (!deps.allowedWorkdirs.has(target)) {
        return badRequest(res, `工作目录不在白名单内：${target}`);
      }

      const safeName = basename(parsed.name).replace(/[\/:*?"<>|]/g, "_").replace(/^\.+/, "");
      if (!safeName) return badRequest(res, "文件名无效");

      let bytes: Buffer;
      try {
        bytes = Buffer.from(parsed.data, "base64");
      } catch {
        return badRequest(res, "data 不是合法的 base64");
      }
      if (bytes.length > deps.uploadMaxBytes) {
        return badRequest(
          res,
          `文件过大：${(bytes.length / 1_000_000).toFixed(1)}MB 超过 ${(deps.uploadMaxBytes / 1_000_000).toFixed(0)}MB 上限`,
        );
      }

      const dir = join(target, deps.uploadSubdir);
      const dest = join(dir, safeName);
      if (!resolve(dest).startsWith(resolve(dir) + sep)) {
        return badRequest(res, "文件名解析后逃出了上传目录");
      }
      try {
        await mkdir(dir, { recursive: true });
        await writeFile(dest, bytes);
      } catch (err) {
        return json(res, 500, { error: `写入失败：${err instanceof Error ? err.message : String(err)}` });
      }

      return json(res, 200, {
        path: `${deps.uploadSubdir}/${safeName}`,
        absolutePath: dest,
        bytes: bytes.length,
      });
    }

    case "uploadDelete": {
      /**
       * 附件清单里那一下 ✕：把还没发出去的附件从盘上删掉。
       * 两道闸缺一不可：① 白名单工作目录之内；② 该工作目录的 `uploads/` 子目录之内。
       */
      let body: string;
      try {
        body = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsed: { path?: unknown; workdir?: unknown };
      try {
        parsed = JSON.parse(body);
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      if (typeof parsed.path !== "string" || !parsed.path.trim()) {
        return badRequest(res, '缺少文件路径（path）');
      }
      const wanted = deps.localPathTarget(parsed.path.trim());

      let abs = "";
      let uploadsRoot = "";
      if (isAbsolute(wanted)) {
        for (const root of deps.allowedWorkdirs) {
          try {
            const candidate = resolveInWorkdir(root, wanted);
            abs = candidate;
            uploadsRoot = join(resolve(root), deps.uploadSubdir);
            break;
          } catch { /* 不在这个白名单目录里，试下一个 */ }
        }
        if (!abs) {
          return json(res, 403, { error: `路径不在任何白名单工作目录内：${wanted}` });
        }
      } else {
        const root = resolve(
          typeof parsed.workdir === "string" && parsed.workdir.trim() ? parsed.workdir : deps.workdir,
        );
        if (!deps.allowedWorkdirs.has(root)) {
          return json(res, 403, { error: `工作目录不在白名单内：${root}` });
        }
        try {
          abs = resolveInWorkdir(root, wanted);
        } catch (err) {
          return json(res, 403, { error: (err as Error).message });
        }
        uploadsRoot = join(root, deps.uploadSubdir);
      }

      const resolvedUploads = resolve(uploadsRoot);
      if (!resolve(abs).startsWith(resolvedUploads + sep)) {
        return json(res, 403, { error: `只允许删除 ${deps.uploadSubdir}/ 子目录内的文件` });
      }
      try {
        const st = await stat(abs);
        if (!st.isFile()) {
          return json(res, 400, { error: "只删文件，不删目录" });
        }
      } catch {
        return notFound(res, `File not found: ${wanted}`);
      }
      try {
        await rm(abs);
      } catch (err) {
        return json(res, 500, { error: `删除失败：${err instanceof Error ? err.message : String(err)}` });
      }
      return json(res, 200, { deleted: true, path: relative(resolvedUploads, abs).split(sep).join("/") });
    }
  }
}
