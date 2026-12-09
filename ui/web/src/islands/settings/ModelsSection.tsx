import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import styles from "./SettingsView.module.css";
import { ThemedSelect } from "./ThemedSelect";
import type {
  FetchLike,
  ModelRecord,
  ModelsState,
  SettingsHost,
  SettingsLogic,
  VendorRecord,
} from "./types";

export interface ModelsSectionHandle {
  flushIfDirty: () => void;
}

export interface ModelsSectionProps {
  open: boolean;
  revision: number;
  fetcher: FetchLike | null;
  logic: SettingsLogic;
  host: SettingsHost;
  sectionRef?: React.Ref<ModelsSectionHandle>;
}

export function ModelsSection({
  open,
  revision,
  fetcher,
  logic,
  host,
  sectionRef,
}: ModelsSectionProps) {
  const [modelsState, setModelsState] = useState<ModelsState | null>(null);
  const [vendors, setVendors] = useState<VendorRecord[]>([]);
  const [vendorKeys, setVendorKeys] = useState<Record<string, string>>({});
  const [vendorsStatus, setVendorsStatus] = useState<{ text: string; isError: boolean }>({
    text: "",
    isError: false,
  });
  const [modelsStatus, setModelsStatus] = useState<{ text: string; isError: boolean }>({
    text: "",
    isError: false,
  });
  const [formStatus, setFormStatus] = useState<{ text: string; isError: boolean }>({
    text: "",
    isError: false,
  });

  // Add / edit form state
  const defaultProvider = logic.MODEL_PROVIDER_CHOICES[0]?.id ?? "anthropic";
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [provider, setProvider] = useState(defaultProvider);
  const [modelName, setModelName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiKeyTouched, setApiKeyTouched] = useState(false);
  const [apiKeyPlaceholder, setApiKeyPlaceholder] = useState("留空 = 使用环境变量");

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncingEnv, setSyncingEnv] = useState(false);

  const pendingApiKeysRef = useRef<Map<string, string>>(new Map());
  const dirtyRef = useRef(false);
  const latestStateRef = useRef<ModelsState | null>(null);
  latestStateRef.current = modelsState;

  const resetForm = useCallback(() => {
    setEditingId(null);
    setLabel("");
    setModelName("");
    setBaseUrl("");
    setApiKey("");
    setApiKeyTouched(false);
    setApiKeyPlaceholder("留空 = 使用环境变量");
  }, []);

  const persistModels = useCallback(
    async (
      stateToSave: ModelsState | null,
      opts: { successHint?: string; quietStatus?: boolean } = {},
    ) => {
      if (!fetcher || !stateToSave) return false;
      if (!stateToSave.roles.executor) {
        setModelsStatus({ text: "请先在「角色分配」里为执行选择一个模型", isError: true });
        return false;
      }
      setSaving(true);
      if (!opts.quietStatus) setModelsStatus({ text: "正在保存…", isError: false });
      try {
        const res = await fetcher(logic.MODELS_API_URL, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            logic.buildModelsPutBody(stateToSave.models, stateToSave.roles, pendingApiKeysRef.current),
          ),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          setModelsStatus({
            text: logic.humanizeHttpFailure(res.status, data?.error ?? "保存没做成"),
            isError: true,
          });
          return false;
        }
        const parsed = logic.parseModelsPayload(data);
        if (parsed) setModelsState(parsed);
        pendingApiKeysRef.current.clear();
        dirtyRef.current = false;
        resetForm();
        const hint =
          opts.successHint ??
          "已写入 .agent-models.json——新任务与下一轮立刻生效，并按执行模型重算窗口；进行中的这一轮不受影响";
        setModelsStatus({ text: hint, isError: false });
        host.onAnnounce?.("模型配置已保存");
        host.onModelsSaved?.();
        return true;
      } catch {
        setModelsStatus({ text: "保存请求未能发出——请检查网络或服务端状态", isError: true });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [fetcher, host, logic, resetForm],
  );

  useImperativeHandle(
    sectionRef,
    () => ({
      flushIfDirty() {
        if (dirtyRef.current && latestStateRef.current) {
          void persistModels(latestStateRef.current, { quietStatus: true });
        }
      },
    }),
    [persistModels],
  );

  useEffect(() => {
    if (!open) return;
    if (!fetcher) {
      setModelsStatus({ text: "当前环境无法连接服务端", isError: true });
      return;
    }
    let cancelled = false;

    void (async () => {
      try {
        const res = await fetcher(logic.MODELS_API_URL);
        if (cancelled) return;
        if (!res.ok) {
          setModelsStatus({
            text: logic.humanizeHttpFailure(res.status, "模型配置没加载出来"),
            isError: true,
          });
          return;
        }
        const parsed = logic.parseModelsPayload(await res.json());
        if (cancelled) return;
        if (!parsed) {
          setModelsStatus({ text: "模型配置应答无法解析", isError: true });
          return;
        }
        setModelsState(parsed);
        pendingApiKeysRef.current.clear();
        dirtyRef.current = false;
        resetForm();
        setModelsStatus({ text: "", isError: false });
      } catch {
        if (!cancelled) {
          setModelsStatus({ text: "模型配置加载失败——请检查服务端状态", isError: true });
        }
      }
    })();

    void (async () => {
      try {
        const res = await fetcher(logic.VENDORS_API_URL);
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setVendorsStatus({
            text: logic.humanizeHttpFailure(res.status, data?.error ?? "厂家列表没加载出来"),
            isError: true,
          });
          return;
        }
        setVendors(logic.parseVendorsPayload(data));
        setVendorsStatus({ text: "", isError: false });
      } catch {
        if (!cancelled) {
          setVendorsStatus({ text: "厂家列表加载失败", isError: true });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, revision, fetcher, logic, resetForm]);

  const handleEnableVendor = async (vendorId: string) => {
    if (!fetcher) return;
    const keyVal = vendorKeys[vendorId] ?? "";
    setVendorsStatus({ text: "正在写入模型库…", isError: false });
    try {
      const res = await fetcher(logic.VENDORS_API_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ vendorId, apiKey: keyVal }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setVendorsStatus({
          text: logic.humanizeHttpFailure(res.status, data?.error ?? "接入没做成"),
          isError: true,
        });
        return;
      }
      setVendorKeys((prev) => ({ ...prev, [vendorId]: "" }));
      const parsed = logic.parseModelsPayload(data);
      if (parsed) {
        setModelsState(parsed);
        pendingApiKeysRef.current.clear();
        dirtyRef.current = false;
        resetForm();
      }
      setVendors(logic.parseVendorsPayload(data));
      const added = Number(data?.added) || 0;
      const updated = Number(data?.updated) || 0;
      setVendorsStatus({ text: `已接入：新增 ${added}、更新 ${updated}。Key 只在服务端。`, isError: false });
      setModelsStatus({
        text: "厂家模型已写入 .agent-models.json——到「角色分配」选执行者即可",
        isError: false,
      });
      host.onAnnounce?.("厂家已接入");
      host.onModelsSaved?.();
    } catch {
      setVendorsStatus({ text: "接入请求未能发出", isError: true });
    }
  };

  const handleStartEdit = (m: ModelRecord) => {
    setEditingId(m.id);
    setLabel(m.label);
    setProvider(m.provider);
    setModelName(m.model);
    setBaseUrl(m.baseUrl);
    setApiKey("");
    setApiKeyTouched(false);
    setApiKeyPlaceholder(
      m.hasApiKey ? "已保存（输入以替换；清空并保存 = 改用环境变量）" : "留空 = 使用环境变量",
    );
    setFormStatus({ text: "", isError: false });
  };

  const handleDeleteModel = (id: string) => {
    if (!modelsState) return;
    const result = logic.applyModelDelete(modelsState.models, modelsState.roles, id);
    if (result.error) {
      setModelsStatus({ text: result.error, isError: true });
      host.onAnnounce?.(result.error);
      return;
    }
    const nextState: ModelsState = {
      ...modelsState,
      models: result.models,
      roles: result.roles,
    };
    setModelsState(nextState);
    pendingApiKeysRef.current.delete(id);
    if (editingId === id) resetForm();
    dirtyRef.current = true;
    const msg = ["已删除模型", ...(result.warnings ?? [])].filter(Boolean).join("；");
    setModelsStatus({ text: msg, isError: false });
    host.onAnnounce?.(msg);
    void persistModels(nextState, { quietStatus: true });
  };

  const handleUpsertModel = () => {
    if (!modelsState) {
      setFormStatus({ text: "模型库还没加载完成，请稍候", isError: true });
      return;
    }
    const draft = {
      label: label.trim(),
      provider,
      model: modelName,
      baseUrl: baseUrl.trim(),
    };
    const errors = logic.validateModelDraft(draft);
    if (errors.length) {
      setFormStatus({ text: errors.join("；"), isError: true });
      return;
    }
    const id = editingId ?? logic.newModelId();
    const existing = modelsState.models.find((x) => x.id === id);
    const next: ModelRecord = {
      id,
      label: draft.label || draft.model,
      provider: draft.provider,
      model: draft.model,
      baseUrl: draft.baseUrl,
      hasApiKey: apiKeyTouched ? apiKey !== "" : (existing?.hasApiKey ?? false),
    };
    if (apiKeyTouched) {
      pendingApiKeysRef.current.set(id, apiKey);
    }
    const models = [...modelsState.models];
    const idx = models.findIndex((x) => x.id === id);
    if (idx >= 0) models[idx] = next;
    else models.push(next);
    const roles = !modelsState.roles.executor
      ? { ...modelsState.roles, executor: id }
      : modelsState.roles;
    const nextState: ModelsState = { ...modelsState, models, roles };
    setModelsState(nextState);
    dirtyRef.current = true;
    resetForm();
    setFormStatus({ text: "", isError: false });
    void persistModels(nextState, {
      successHint: "已写入 .agent-models.json（重启后仍在）",
    });
  };

  const handleTestModel = async () => {
    if (!fetcher) return;
    const draft = { provider, model: modelName, baseUrl: baseUrl.trim() };
    const errors = logic.validateModelDraft(draft);
    if (errors.length) {
      setFormStatus({ text: errors.join("；"), isError: true });
      return;
    }
    setTesting(true);
    setFormStatus({ text: "正在测试连接…", isError: false });
    try {
      const res = await fetcher(logic.MODELS_TEST_API_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          provider: draft.provider,
          model: draft.model,
          baseUrl: draft.baseUrl,
          ...(apiKeyTouched && apiKey ? { apiKey } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok) {
        setFormStatus({ text: "连接成功——端点、Key 与模型名都可用", isError: false });
      } else {
        setFormStatus({
          text: logic.humanizeHttpFailure(res.status, data?.error ?? "测试没做成"),
          isError: true,
        });
      }
    } catch {
      setFormStatus({ text: "测试请求未能发出——请检查网络或服务端状态", isError: true });
    } finally {
      setTesting(false);
    }
  };

  const handleSyncEnv = async () => {
    if (!fetcher) return;
    setSyncingEnv(true);
    setModelsStatus({ text: "正在写入 .env…", isError: false });
    try {
      const res = await fetcher("/api/models/sync-env", { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setModelsStatus({
          text: logic.humanizeHttpFailure(res.status, data?.error ?? "同步没做成"),
          isError: true,
        });
        return;
      }
      const n = Array.isArray(data?.changed) ? data.changed.length : 0;
      setModelsStatus({
        text: n ? `已更新 ${n} 项到 .env，重启宿主后按文件生效` : ".env 已是最新",
        isError: false,
      });
      host.onAnnounce?.("模型配置已同步到 .env");
    } catch {
      setModelsStatus({ text: "同步请求未能发出", isError: true });
    } finally {
      setSyncingEnv(false);
    }
  };

  const handleRoleChange = (roleKey: string, val: string) => {
    if (!modelsState) return;
    const nextState: ModelsState = {
      ...modelsState,
      roles: { ...modelsState.roles, [roleKey]: val || null },
    };
    setModelsState(nextState);
    dirtyRef.current = true;
    void persistModels(nextState, { successHint: "角色分配已写入 .agent-models.json" });
  };

  const providerOptions = logic.MODEL_PROVIDER_CHOICES.map((p) => ({ value: p.id, label: p.label }));
  const suggestions = logic.MODEL_NAME_SUGGESTIONS[provider] ?? [];

  return (
    <section id="settings-models" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>模型</h3>
      <p className={styles.cardNote}>
        先选厂家、填一把 Key，该厂登记过的模型会写进库。花费按厂家端点计价，查不到的写「单价未登记」，绝不估成 $0。
        模型库落在服务端 .agent-models.json；Key 只存在本机，永不下发浏览器。
      </p>

      <h4 className={styles.subhead}>一键接入厂商</h4>
      <div id="settings-vendors" className={styles.vendorGrid}>
        {vendors.map((vendor) => (
          <article key={vendor.id} className={styles.vendorCard} data-vendor-id={vendor.id}>
            <div className={styles.vendorCardHead}>
              <strong>{vendor.label}</strong>
              <span className={`${styles.badge} ${vendor.connected ? styles.badgeOk : ""}`}>
                {vendor.connected ? "已在库中" : "未接入"}
              </span>
            </div>
            <p className={styles.vendorCardDesc}>{vendor.hint}</p>
            <p className={styles.fieldHint}>
              {vendor.models
                .map((m) => `${m.label || m.model}${m.priced ? "" : "（未登记单价）"}`)
                .join(" · ")}
            </p>
            <input
              id={`settings-vendor-key-${vendor.id}`}
              type="password"
              autoComplete="off"
              className={styles.input}
              placeholder={
                vendor.connected ? "留空则保持已有 Key / 环境变量" : `粘贴 ${vendor.envKey} 或专用 Key`
              }
              value={vendorKeys[vendor.id] ?? ""}
              onChange={(e) =>
                setVendorKeys((prev) => ({ ...prev, [vendor.id]: e.target.value }))
              }
            />
            <button
              type="button"
              className="btn btn--primary"
              data-vendor-enable={vendor.id}
              onClick={() => void handleEnableVendor(vendor.id)}
            >
              {vendor.connected ? "更新 Key 并同步模型" : "接入并写入模型库"}
            </button>
          </article>
        ))}
      </div>
      <p
        id="settings-vendors-status"
        role="status"
        className={`${styles.fieldHint} ${vendorsStatus.isError && vendorsStatus.text ? styles.statusError : ""}`}
      >
        {vendorsStatus.text}
      </p>

      <p id="settings-models-source" className={styles.fieldHint}>
        {modelsState ? logic.modelsSourceLabel(modelsState.source) : ""}
      </p>

      <div id="settings-models-list" className={styles.modelsList}>
        {!modelsState?.models.length ? (
          <p className={styles.fieldHint}>模型库为空——先在下方添加一个模型。</p>
        ) : (
          modelsState.models.map((m) => (
            <div key={m.id} className={styles.modelRow}>
              <div className={styles.modelCopy}>
                <strong>{m.label}</strong>
                <small>
                  {m.provider} · {m.model}
                  {m.baseUrl ? ` · ${m.baseUrl}` : ""}
                </small>
                <span className={`${styles.badge} ${m.hasApiKey ? styles.badgeOk : ""}`}>
                  {m.hasApiKey ? "已存 Key" : "环境变量 Key"}
                </span>
              </div>
              <div className={styles.modelActions}>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => handleStartEdit(m)}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={() => handleDeleteModel(m.id)}
                >
                  删除
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <fieldset className={styles.modelForm}>
        <legend id="settings-model-form-legend" className={styles.modelFormLegend}>
          {editingId ? "编辑模型" : "添加模型"}
        </legend>

        <div className={styles.field}>
          <label htmlFor="settings-model-label">名称（给自己看的备注）</label>
          <input
            id="settings-model-label"
            type="text"
            className={styles.input}
            placeholder="例如：Claude Opus（强模型）"
            maxLength={80}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="settings-model-provider">Provider</label>
          <ThemedSelect
            id="settings-model-provider"
            ariaLabel="Provider"
            value={provider}
            options={providerOptions}
            onChange={setProvider}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="settings-model-name">模型名</label>
          <input
            id="settings-model-name"
            type="text"
            className={styles.input}
            placeholder="例如：claude-opus-4-8"
            list="settings-model-suggestions"
            value={modelName}
            onChange={(e) => setModelName(e.target.value)}
          />
          <datalist id="settings-model-suggestions">
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>

        <div className={styles.field}>
          <label htmlFor="settings-model-baseurl">Base URL（留空 = 官方端点）</label>
          <input
            id="settings-model-baseurl"
            type="text"
            className={styles.input}
            placeholder="https://api.example.com（远程必须 HTTPS）"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
          />
        </div>

        <div className={styles.field}>
          <label htmlFor="settings-model-apikey">API Key</label>
          <input
            id="settings-model-apikey"
            type="password"
            autoComplete="off"
            className={styles.input}
            placeholder={apiKeyPlaceholder}
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
              setApiKeyTouched(true);
            }}
          />
          <p id="settings-model-apikey-hint" className={styles.fieldHint}>
            留空 = 使用环境变量（ANTHROPIC_API_KEY / OPENAI_API_KEY）。Key 只保存在服务端，永不下发浏览器。
          </p>
        </div>

        <div className={styles.actionsRow}>
          <button
            id="settings-model-test"
            type="button"
            className="btn btn--ghost"
            disabled={testing}
            onClick={() => void handleTestModel()}
          >
            测试连接
          </button>
          <button
            id="settings-model-submit"
            type="button"
            className="btn btn--primary"
            onClick={handleUpsertModel}
          >
            {editingId ? "保存修改" : "保存到模型库"}
          </button>
          {editingId && (
            <button
              id="settings-model-cancel"
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                resetForm();
                setFormStatus({ text: "", isError: false });
              }}
            >
              取消编辑
            </button>
          )}
        </div>

        <p
          id="settings-model-form-status"
          role="status"
          className={`${styles.fieldHint} ${formStatus.isError ? styles.statusError : ""}`}
        >
          {formStatus.text}
        </p>
      </fieldset>

      <h4 className={styles.subhead}>角色分配</h4>
      {logic.MODEL_ROLE_META.map((meta) => {
        const opts = modelsState ? logic.roleOptionsFor(meta.key, modelsState.models) : [];
        const currentVal = modelsState?.roles[meta.key] ?? "";
        const currentLabel = modelsState
          ? logic.roleCurrentLabel(meta.key, modelsState.models, modelsState.roles)
          : "未配置";
        return (
          <div key={meta.key} className={styles.field}>
            <label htmlFor={`settings-role-${meta.key}`}>{meta.label}</label>
            <ThemedSelect
              id={`settings-role-${meta.key}`}
              ariaLabel={meta.label}
              value={currentVal}
              options={opts}
              disabled={!modelsState}
              onChange={(val) => handleRoleChange(meta.key, val)}
            />
            <p className={styles.fieldHint}>{meta.hint}</p>
            <p id={`settings-role-${meta.key}-current`} className={styles.roleCurrent}>
              当前：{currentLabel}
            </p>
          </div>
        );
      })}

      <div className={styles.actionsRow}>
        <button
          id="settings-models-save"
          type="button"
          className="btn btn--primary"
          title="条目改动会自动写盘；此按钮用于确认或重试失败的保存"
          disabled={!modelsState || saving}
          onClick={() => void persistModels(modelsState)}
        >
          立即保存
        </button>
        <button
          id="settings-models-sync-env"
          type="button"
          className="btn btn--ghost"
          title="把当前角色模型名写回 .env，下次冷启动仍可用；不写 API key，当前进程不会因此换模型"
          disabled={syncingEnv}
          onClick={() => void handleSyncEnv()}
        >
          同步到 .env
        </button>
      </div>
      <p
        id="settings-models-status"
        role="status"
        className={`${styles.fieldHint} ${modelsStatus.isError ? styles.statusError : ""}`}
      >
        {modelsStatus.text}
      </p>
    </section>
  );
}
