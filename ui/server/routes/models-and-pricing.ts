import { readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { buildPriceTable, type PriceTable } from "../../../src/pricing.js";
import {
  applyLitellmPrices,
  fetchLitellmCatalog,
  serializePriceCache,
} from "../../../src/price-refresh.js";
import {
  applyVendorPreset,
  publicVendorCatalog,
  vendorById,
} from "../../../src/vendor-catalog.js";
import { envUpdatesFromStore, upsertEnvKeys } from "../../env-sync.js";
import {
  ROLE_KEYS,
  isValidModelName,
  normalizeBaseUrl,
  testModelEndpoint,
  validateModelConfig,
  type ModelConfigInput,
  type ModelStore,
} from "../../model-config.js";
import { aggregateUsage, parseLedgerLines } from "../../usage.js";
import {
  badRequest,
  isLoopbackHostname,
  json,
  operationalLog,
  readBody,
  requestBodyFailure,
} from "../http.js";
import type { RouteMatch } from "../router.js";

export type ModelsAndPricingRoute = Extract<
  RouteMatch,
  | { type: "modelsGet" }
  | { type: "modelsPut" }
  | { type: "modelsRolesPatch" }
  | { type: "modelsTest" }
  | { type: "modelsSyncEnv" }
  | { type: "vendorsGet" }
  | { type: "vendorsEnable" }
  | { type: "pricingGet" }
  | { type: "pricingRefresh" }
  | { type: "usageGet" }
>;

export interface ModelsAndPricingRouteDeps {
  hostname: string | undefined;
  requestBodyMaxBytes: number;
  realHost: boolean;
  envFile: string | null;
  ledgerFile: string | null;
  priceCacheFile: string | null;
  priceFetch: typeof fetch;
  getModelStoreState: () => { store: ModelStore; source: string };
  modelsApiPayload: () => Record<string, unknown>;
  persistLibrary: (store: ModelStore) => { ok: true } | { ok: false; status: number; error: string };
  processContextPlan: () => { window: number | null; windowSource: string };
  newVendorModelId: () => string;
  pricingPublicView: () => Record<string, unknown>;
  onPriceTableRefreshed: (next: { table: PriceTable; refreshedAt: string }) => void;
}

export async function handleModelsAndPricingRoute(
  route: ModelsAndPricingRoute,
  req: IncomingMessage,
  res: ServerResponse,
  deps: ModelsAndPricingRouteDeps,
): Promise<void> {
  switch (route.type) {
    case "modelsGet":
      return json(res, 200, deps.modelsApiPayload());

    case "modelsPut": {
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
      const state = deps.getModelStoreState();
      const result = validateModelConfig(parsed as ModelConfigInput, state.store);
      if (!result.ok) {
        return json(res, 400, { error: result.errors[0], errors: result.errors });
      }
      const persisted = deps.persistLibrary(result.store);
      if (!persisted.ok) return json(res, persisted.status, { error: persisted.error });
      if (deps.realHost) {
        operationalLog("info", "models_updated", {
          source: deps.getModelStoreState().source,
          modelCount: result.store.models.length,
        });
      }
      return json(res, 200, deps.modelsApiPayload());
    }

    case "modelsRolesPatch": {
      let body: string;
      try {
        body = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(body) as Record<string, unknown>;
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      const curStore = deps.getModelStoreState().store;
      const nextRoles = { ...curStore.roles };
      for (const key of ROLE_KEYS) {
        if (!(key in parsed)) continue;
        const v = parsed[key];
        if (key === "executor") {
          if (typeof v !== "string" || !v) {
            return badRequest(res, "executor 必须指向库中的模型 id");
          }
          if (!curStore.models.some((m) => m.id === v)) {
            return badRequest(res, `executor 引用了不存在的模型 id：${v}`);
          }
          nextRoles.executor = v;
          continue;
        }
        if (v === null) {
          nextRoles[key] = null;
          continue;
        }
        if (typeof v !== "string" || !v) {
          return badRequest(res, `${key} 必须是模型 id 或 null`);
        }
        if (!curStore.models.some((m) => m.id === v)) {
          return badRequest(res, `${key} 引用了不存在的模型 id：${v}`);
        }
        nextRoles[key] = v;
      }
      if (!nextRoles.executor) {
        return badRequest(res, "executor 不能为空");
      }
      const nextStore = { ...curStore, roles: nextRoles };
      const persisted = deps.persistLibrary(nextStore);
      if (!persisted.ok) return json(res, persisted.status, { error: persisted.error });
      if (deps.realHost) {
        const plan = deps.processContextPlan();
        operationalLog("info", "models_roles_updated", {
          executor: nextRoles.executor,
          contextWindow: plan.window,
          windowSource: plan.windowSource,
        });
      }
      return json(res, 200, deps.modelsApiPayload());
    }

    case "modelsTest": {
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
      if (parsed.provider !== "anthropic" && parsed.provider !== "openai") {
        return badRequest(res, 'provider 只能是 "anthropic" 或 "openai"');
      }
      if (typeof parsed.model !== "string" || !isValidModelName(parsed.model)) {
        return badRequest(res, "model 无效：不能为空、不能带首尾空白或控制字符，且最长 200 字符");
      }
      let baseUrl = "";
      try {
        baseUrl = normalizeBaseUrl(parsed.baseUrl);
      } catch (error) {
        return badRequest(res, error instanceof Error ? error.message : String(error));
      }
      // key 解析顺序：表单显式值 > 该 provider 的环境变量；都没有就当场说清楚，
      // 不发一个注定 401 的请求
      const envKey = parsed.provider === "openai" ? process.env.OPENAI_API_KEY : process.env.ANTHROPIC_API_KEY;
      const apiKey = (typeof parsed.apiKey === "string" && parsed.apiKey) || envKey || "";
      if (!apiKey) {
        return json(res, 200, {
          ok: false,
          error: `缺少 API Key：请在表单中填写，或配置环境变量 ${parsed.provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY"}`,
        });
      }
      const testResult = await testModelEndpoint({
        provider: parsed.provider,
        model: parsed.model,
        baseUrl,
        apiKey,
        timeoutMs: 10_000,
      });
      return json(res, 200, testResult);
    }

    case "modelsSyncEnv": {
      if (!deps.hostname || !isLoopbackHostname(deps.hostname)) {
        return json(res, 403, { error: "同步到 .env 仅本机（loopback）可用" });
      }
      if (!deps.envFile) {
        return json(res, 409, { error: "当前宿主未配置 .env 落点（注入宿主默认不写）" });
      }
      const curStore = deps.getModelStoreState().store;
      const updates = envUpdatesFromStore({
        models: curStore.models.map((m) => ({
          id: m.id,
          provider: m.provider,
          model: m.model,
          baseUrl: m.baseUrl,
        })),
        roles: { ...curStore.roles },
      });
      let existing = "";
      try {
        existing = await readFile(deps.envFile, "utf8");
      } catch {
        existing = "";
      }
      const synced = upsertEnvKeys(existing, updates);
      await writeFile(deps.envFile, synced.text, "utf8");
      if (deps.realHost) operationalLog("info", "env_synced", { file: deps.envFile, changed: synced.changed });
      return json(res, 200, { ok: true, file: deps.envFile, changed: synced.changed });
    }

    case "vendorsGet":
      return json(res, 200, { vendors: publicVendorCatalog(deps.getModelStoreState().store) });

    case "vendorsEnable": {
      let body: string;
      try {
        body = await readBody(req, deps.requestBodyMaxBytes);
      } catch (error) {
        return requestBodyFailure(res, error);
      }
      let parsed: { vendorId?: unknown; apiKey?: unknown };
      try {
        parsed = JSON.parse(body) as { vendorId?: unknown; apiKey?: unknown };
      } catch {
        return badRequest(res, "Invalid JSON body");
      }
      const vendor = typeof parsed.vendorId === "string" ? vendorById(parsed.vendorId) : null;
      if (!vendor) return badRequest(res, "vendorId 必须是已登记厂家（deepseek / kimi / anthropic / openai）");
      const apiKey = parsed.apiKey === undefined ? undefined : String(parsed.apiKey);
      const curStore = deps.getModelStoreState().store;
      const applied = applyVendorPreset(curStore, vendor, apiKey, deps.newVendorModelId);
      const result = validateModelConfig(
        {
          models: applied.store.models.map((m) => ({
            id: m.id,
            label: m.label,
            provider: m.provider,
            model: m.model,
            baseUrl: m.baseUrl,
            apiKey: m.apiKey,
          })),
          roles: applied.store.roles,
        },
        curStore,
      );
      if (!result.ok) {
        return json(res, 400, { error: result.errors[0], errors: result.errors });
      }
      const persisted = deps.persistLibrary(result.store);
      if (!persisted.ok) return json(res, persisted.status, { error: persisted.error });
      if (deps.realHost) {
        operationalLog("info", "vendor_enabled", {
          vendor: vendor.id,
          added: applied.added,
          updated: applied.updated,
        });
      }
      return json(res, 200, {
        ok: true,
        added: applied.added,
        updated: applied.updated,
        vendors: publicVendorCatalog(deps.getModelStoreState().store),
        ...deps.modelsApiPayload(),
      });
    }

    case "pricingGet":
      return json(res, 200, deps.pricingPublicView());

    case "pricingRefresh": {
      if (process.env.AGENT_PRICE_TABLE?.trim()) {
        return json(res, 409, {
          error: "已配置 AGENT_PRICE_TABLE，刷新不会改运维覆盖表。改文件或去掉该变量后再刷。",
        });
      }
      let catalog: unknown;
      try {
        catalog = await fetchLitellmCatalog(deps.priceFetch);
      } catch (error) {
        return json(res, 502, {
          error: `价表源拉不到：${error instanceof Error ? error.message : String(error)}`,
        });
      }
      const asOf = new Date().toISOString().slice(0, 10);
      const applied = applyLitellmPrices(catalog, asOf);
      const refreshedAt = new Date().toISOString();
      if (deps.priceCacheFile) {
        try {
          await writeFile(deps.priceCacheFile, serializePriceCache(applied.prices, refreshedAt), "utf8");
        } catch (error) {
          return json(res, 500, {
            error: `价表缓存写盘失败：${error instanceof Error ? error.message : String(error)}`,
          });
        }
      }
      deps.onPriceTableRefreshed({
        table: buildPriceTable(applied.prices, deps.priceCacheFile, "builtin+cache"),
        refreshedAt,
      });
      if (deps.realHost) {
        operationalLog("info", "price_table_refreshed", {
          matched: applied.matched.length,
          missing: applied.missing.length,
        });
      }
      return json(res, 200, {
        ok: true,
        matched: applied.matched,
        missing: applied.missing,
        ...deps.pricingPublicView(),
      });
    }

    case "usageGet": {
      if (!deps.ledgerFile) {
        return json(res, 200, aggregateUsage([]));
      }
      let text = "";
      try {
        text = await readFile(deps.ledgerFile, "utf8");
      } catch {
        text = "";
      }
      return json(res, 200, aggregateUsage(parseLedgerLines(text)));
    }
  }
}
