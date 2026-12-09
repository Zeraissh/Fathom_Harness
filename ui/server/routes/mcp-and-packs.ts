import { readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  MCP_NOT_STARTED_HINT,
  MCP_WRITTEN_HINT,
  performCatalogInstall,
  performCatalogUninstall,
} from "../../../src/mcp-catalog.js";
import {
  discardDraftPack,
  filePackListView,
  installDraftPack,
  listFilePacks,
  writeDraftPack,
} from "../../../src/pack-files.js";
import { readSkillsIndex, setSkillEnabled, type SkillFetch } from "../../../src/skills.js";
import {
  applyMcpServerPatch,
  parseMcpConfigFile,
  serializeMcpConfig,
} from "../../mcp-config-file.js";
import {
  badRequest,
  isLoopbackHostname,
  json,
  operationalLog,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";

export type McpAndPacksRoute = Extract<
  RouteMatch,
  | { type: "mcpGet" }
  | { type: "packsGet" }
  | { type: "packsDraft" }
  | { type: "packsInstall" }
  | { type: "packsDiscard" }
  | { type: "mcpPut" }
  | { type: "mcpInstall" }
  | { type: "mcpUninstall" }
  | { type: "mcpSkills" }
>;

export interface McpAndPacksRouteDeps {
  hostname: string | undefined;
  workdir: string;
  requestBodyMaxBytes: number;
  realHost: boolean;
  packsRoot: string | null;
  mcpConfigPath: string;
  mcpWritesArmed: boolean;
  mcpEnabled: boolean;
  catalogSkillRoot: string | null | undefined;
  skillFetch: SkillFetch | undefined;
  mcpSettingsPayload: (servers?: Record<string, unknown>) => Promise<Record<string, unknown>>;
  availablePacksView: () => unknown;
}

export async function handleMcpAndPacksRoute(
  route: McpAndPacksRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: McpAndPacksRouteDeps,
): Promise<void> {
  switch (route.type) {
    case "mcpGet": {
      return json(res, 200, await deps.mcpSettingsPayload());
    }

    case "packsGet": {
      if (!deps.packsRoot) {
        return json(res, 200, { drafts: [], installed: [], root: null });
      }
      const listed = await listFilePacks(deps.packsRoot);
      return json(res, 200, { ...filePackListView(listed), root: deps.packsRoot });
    }

    case "packsDraft": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "领域包草稿仅本机（loopback）可写" });
      }
      if (!deps.packsRoot) {
        return json(res, 400, { error: "文件包目录未配置" });
      }
      let body: string;
      try {
        body = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsed: { name?: unknown; description?: unknown; systemPrompt?: unknown; verifyInstructions?: unknown };
      try {
        parsed = JSON.parse(body);
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      try {
        const rec = await writeDraftPack(deps.packsRoot, {
          name: String(parsed.name ?? ""),
          description: String(parsed.description ?? ""),
          systemPrompt: String(parsed.systemPrompt ?? ""),
          ...(typeof parsed.verifyInstructions === "string"
            ? { verifyInstructions: parsed.verifyInstructions }
            : {}),
        });
        const listed = await listFilePacks(deps.packsRoot);
        return json(res, 200, {
          ok: true,
          draft: { name: rec.name, description: rec.manifest.description, dir: rec.dir },
          ...filePackListView(listed),
          root: deps.packsRoot,
        });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }

    case "packsInstall": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "安装领域包仅本机（loopback）可用" });
      }
      if (!deps.packsRoot) {
        return json(res, 400, { error: "文件包目录未配置" });
      }
      try {
        const rec = await installDraftPack(deps.packsRoot, route.name);
        const listed = await listFilePacks(deps.packsRoot);
        return json(res, 200, {
          ok: true,
          installedPack: { name: rec.name, description: rec.manifest.description },
          ...filePackListView(listed),
          root: deps.packsRoot,
          availablePacks: deps.availablePacksView(),
        });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }

    case "packsDiscard": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "丢弃草稿仅本机（loopback）可用" });
      }
      if (!deps.packsRoot) {
        return json(res, 400, { error: "文件包目录未配置" });
      }
      try {
        await discardDraftPack(deps.packsRoot, route.name);
        const listed = await listFilePacks(deps.packsRoot);
        return json(res, 200, { ok: true, ...filePackListView(listed), root: deps.packsRoot });
      } catch (error) {
        return json(res, 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }

    case "mcpPut": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "MCP 配置仅本机（loopback）可用" });
      }
      if (!deps.mcpWritesArmed) {
        return json(res, 409, { error: "注入宿主未指定 mcpConfigFile，拒绝写操作员 mcp.json" });
      }
      let body: string;
      try {
        body = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsed: { name?: unknown; server?: unknown; remove?: unknown };
      try {
        parsed = JSON.parse(body);
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      if (typeof parsed.name !== "string" || !parsed.name.trim()) {
        return badRequest(res, '"name" 必须是非空字符串');
      }
      let current: Record<string, unknown> = {};
      try {
        current = parseMcpConfigFile(await readFile(deps.mcpConfigPath, "utf8")).servers;
      } catch {
        current = {};
      }
      try {
        current = applyMcpServerPatch(
          current,
          parsed.name,
          parsed.remove === true ? null : (parsed.server as Parameters<typeof applyMcpServerPatch>[2] ?? {}),
        );
      } catch (error) {
        return badRequest(res, error instanceof Error ? error.message : String(error));
      }
      await writeFile(deps.mcpConfigPath, serializeMcpConfig(current), "utf8");
      if (deps.realHost) operationalLog("info", "mcp_updated", { name: parsed.name, removed: parsed.remove === true });
      return json(res, 200, await deps.mcpSettingsPayload(current));
    }

    case "mcpInstall": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "安装 MCP 仅本机（loopback）可用" });
      }
      let installBody: string;
      try {
        installBody = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let installParsed: { catalogId?: unknown; githubUrl?: unknown; kind?: unknown; confirm?: unknown };
      try {
        installParsed = JSON.parse(installBody);
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      const installKind = installParsed.kind === "skill" || installParsed.kind === "mcp"
        ? installParsed.kind
        : undefined;
      const installed = await performCatalogInstall({
        configPath: deps.mcpConfigPath,
        workdir: deps.workdir,
        writesArmed: deps.mcpWritesArmed,
        confirm: installParsed.confirm === true,
        ...(typeof installParsed.catalogId === "string" ? { catalogId: installParsed.catalogId } : {}),
        ...(typeof installParsed.githubUrl === "string" ? { githubUrl: installParsed.githubUrl } : {}),
        ...(installKind ? { kind: installKind } : {}),
        ...(deps.catalogSkillRoot ? { skillRoot: deps.catalogSkillRoot } : {}),
        ...(deps.skillFetch ? { fetchImpl: deps.skillFetch } : {}),
      });
      if (!installed.ok) {
        return json(res, installed.error?.includes("注入宿主") ? 409 : 400, {
          error: installed.error ?? installed.message,
        });
      }
      const message = installed.kind === "skill"
        ? installed.message
        : installed.installed
          ? (deps.mcpEnabled ? MCP_WRITTEN_HINT : MCP_NOT_STARTED_HINT)
          : installed.message;
      if (deps.realHost) operationalLog("info", "mcp_catalog_install", {
        catalogId: installed.catalogId,
        kind: installed.kind,
        installed: installed.installed,
        recorded: installed.recorded,
      });
      return json(res, 200, {
        ok: true,
        installed: installed.installed,
        recorded: installed.recorded,
        kind: installed.kind,
        catalogId: installed.catalogId,
        serverName: installed.serverName,
        writeTarget: installed.writeTarget,
        message,
        ...(await deps.mcpSettingsPayload(installed.servers)),
      });
    }

    case "mcpUninstall": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "卸载 MCP 仅本机（loopback）可用" });
      }
      let uninstallBody: string;
      try {
        uninstallBody = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let uninstallParsed: { catalogId?: unknown; name?: unknown; confirm?: unknown };
      try {
        uninstallParsed = JSON.parse(uninstallBody);
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      const removed = await performCatalogUninstall({
        configPath: deps.mcpConfigPath,
        writesArmed: deps.mcpWritesArmed,
        confirm: uninstallParsed.confirm === true,
        ...(typeof uninstallParsed.catalogId === "string" ? { catalogId: uninstallParsed.catalogId } : {}),
        ...(typeof uninstallParsed.name === "string" ? { name: uninstallParsed.name } : {}),
        ...(deps.catalogSkillRoot ? { skillRoot: deps.catalogSkillRoot } : {}),
      });
      if (!removed.ok) {
        return json(res, removed.error?.includes("注入宿主") ? 409 : 400, {
          error: removed.error ?? removed.message,
        });
      }
      if (deps.realHost) operationalLog("info", "mcp_catalog_uninstall", {
        catalogId: removed.catalogId,
        name: removed.serverName,
      });
      return json(res, 200, {
        ok: true,
        message: removed.message,
        ...(await deps.mcpSettingsPayload(removed.servers)),
      });
    }

    case "mcpSkills": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "skill 开关仅本机（loopback）可用" });
      }
      if (!deps.catalogSkillRoot) {
        return json(res, 409, { error: "注入宿主未指定 skillsDir，拒绝写操作员 skill 目录" });
      }
      let skillBody: string;
      try {
        skillBody = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let skillParsed: { id?: unknown; enabled?: unknown };
      try {
        skillParsed = JSON.parse(skillBody);
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      if (typeof skillParsed.id !== "string" || !skillParsed.id.trim()) {
        return badRequest(res, '"id" 必须是非空字符串');
      }
      if (typeof skillParsed.enabled !== "boolean") {
        return badRequest(res, '"enabled" 必须是布尔值');
      }
      const index = await readSkillsIndex(deps.catalogSkillRoot);
      if (!index.skills[skillParsed.id]) {
        return json(res, 404, { error: `未安装 skill ${skillParsed.id}` });
      }
      await setSkillEnabled(deps.catalogSkillRoot, skillParsed.id, skillParsed.enabled);
      if (deps.realHost) operationalLog("info", "skill_toggled", { id: skillParsed.id, enabled: skillParsed.enabled });
      return json(res, 200, {
        ok: true,
        id: skillParsed.id,
        enabled: skillParsed.enabled,
        ...(await deps.mcpSettingsPayload()),
      });
    }
  }
}
