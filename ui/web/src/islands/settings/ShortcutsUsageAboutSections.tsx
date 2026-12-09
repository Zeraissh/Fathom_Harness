import { useEffect, useRef, useState } from "react";
import styles from "./SettingsView.module.css";
import type {
  FetchLike,
  HarnessSnapshot,
  ParsedPricingPayload,
  SettingsHost,
  SettingsLogic,
  UsagePanelHandle,
} from "./types";

export function ShortcutsSection({ logic }: { logic: SettingsLogic }) {
  const rows = logic.shortcutRows();
  return (
    <section id="settings-shortcuts" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>快捷键</h3>
      <dl className={styles.shortcutList}>
        {rows.map((s, idx) => (
          <div key={`${s.keys}-${idx}`} className={styles.shortcutRow}>
            <dt>
              <kbd className="palette-kbd">{s.keys}</kbd>
            </dt>
            <dd>{s.desc}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export interface UsageSectionProps {
  open: boolean;
  revision: number;
  fetcher: FetchLike | null;
  logic: SettingsLogic;
  host: SettingsHost;
}

export function UsageSection({ open, revision, fetcher, logic, host }: UsageSectionProps) {
  const [pricing, setPricing] = useState<ParsedPricingPayload | null>(null);
  const [status, setStatus] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const usageMountRef = useRef<HTMLDivElement | null>(null);
  const usageHandleRef = useRef<UsagePanelHandle | null>(null);

  useEffect(() => {
    const mount = usageMountRef.current;
    if (!mount || typeof host.fetchUsage !== "function" || typeof logic.attachUsagePanel !== "function") {
      return;
    }
    if (!usageHandleRef.current) {
      usageHandleRef.current = logic.attachUsagePanel(mount, {
        fetchUsage: host.fetchUsage,
        now: typeof host.nowUsage === "function" ? host.nowUsage : undefined,
        idPrefix: "settings-usage",
      });
    }
  }, [host, logic]);

  useEffect(() => {
    if (!open) return;
    void usageHandleRef.current?.refresh();
    if (!fetcher) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetcher(logic.PRICING_API_URL);
        const data = await res.json().catch(() => null);
        if (cancelled) return;
        if (!res.ok) {
          setStatus(logic.humanizeHttpFailure(res.status, "价表没加载出来"));
          return;
        }
        setPricing(logic.parsePricingPayload(data));
        setStatus("");
      } catch {
        if (!cancelled) setStatus("价表加载失败");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, revision, fetcher, logic]);

  const handleRefreshPricing = async () => {
    if (!fetcher) return;
    setRefreshing(true);
    setStatus("正在拉价表…");
    try {
      const res = await fetcher(logic.PRICING_REFRESH_API_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setStatus(logic.humanizeHttpFailure(res.status, data?.error ?? "刷新没做成"));
        return;
      }
      setPricing(logic.parsePricingPayload(data));
      const n = Array.isArray(data?.matched) ? data.matched.length : 0;
      setStatus(`已更新 ${n} 条具名别名。LiteLLM 没有的模型保持内置价。`);
    } catch {
      setStatus("刷新请求未能发出");
    } finally {
      setRefreshing(false);
    }
  };

  const priceMeta = !pricing
    ? ""
    : pricing.error
      ? `单价表不可用：${pricing.error}。花费一律写未登记。`
      : pricing.override
        ? "当前用 AGENT_PRICE_TABLE 覆盖表（运维权威，刷新按钮会拒绝）。"
        : pricing.refreshedAt
          ? `内置表 + 上次刷新 ${pricing.refreshedAt}。未列名的模型仍不估价。`
          : "正在用内置官方单价。点刷新按厂家别名更新本机缓存。";

  return (
    <section id="settings-usage" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>消耗</h3>
      <p id="settings-usage-lede" className={styles.cardNote}>
        今日花费在侧栏和指挥中心。这里按模型下钻轮次，并列出本机正在用的单价表。
      </p>

      <div id="settings-pricing" className={styles.priceBox}>
        <p id="settings-pricing-meta" className={styles.fieldHint}>
          {priceMeta}
        </p>
        <ul id="settings-pricing-list" className={styles.priceList}>
          {(pricing?.entries ?? []).map((row, idx) => {
            const vendor = row.vendorLabel || row.vendor || "";
            const inP = typeof row.inputPer1M === "number" ? `$${row.inputPer1M}` : "—";
            const outP = typeof row.outputPer1M === "number" ? `$${row.outputPer1M}` : "—";
            return (
              <li key={`${row.model}-${idx}`}>
                {vendor ? `${vendor} · ` : ""}
                {row.model} 入 {inP} / 出 {outP} 每百万 token
              </li>
            );
          })}
        </ul>
        <div className={styles.actionsRow}>
          <button
            id="settings-pricing-refresh"
            type="button"
            className="btn btn--ghost"
            title="按厂家别名拉 LiteLLM 编译表写入本机缓存；配了 AGENT_PRICE_TABLE 时拒绝"
            disabled={refreshing || Boolean(pricing?.override)}
            onClick={() => void handleRefreshPricing()}
          >
            刷新官方单价
          </button>
        </div>
        <p id="settings-pricing-status" className={styles.fieldHint} role="status">
          {status}
        </p>
      </div>

      <div ref={usageMountRef} />
    </section>
  );
}

export interface AboutSectionProps {
  snapshot: HarnessSnapshot | null;
  logic: SettingsLogic;
  host: SettingsHost;
}

export function AboutSection({ snapshot, logic, host }: AboutSectionProps) {
  const version =
    typeof snapshot?.version === "string" && snapshot.version
      ? snapshot.version
      : logic.FALLBACK_VERSION;
  const workdir =
    typeof snapshot?.workdir === "string" && snapshot.workdir ? snapshot.workdir : "未获取";

  return (
    <section id="settings-about" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>关于</h3>
      <dl className={styles.aboutList}>
        <div className={styles.aboutRow}>
          <dt>项目</dt>
          <dd id="settings-about-name">{logic.PROJECT_NAME}</dd>
        </div>
        <div className={styles.aboutRow}>
          <dt>版本</dt>
          <dd id="settings-about-version">{version}</dd>
        </div>
        <div className={styles.aboutRow}>
          <dt>工作目录</dt>
          <dd id="settings-about-workdir">{workdir}</dd>
        </div>
      </dl>
      <div className={styles.actionsRow}>
        <button
          id="settings-onboarding-replay"
          type="button"
          className="btn btn--ghost"
          onClick={() => host.onReplayOnboarding?.()}
        >
          再看一遍新手引导
        </button>
      </div>
    </section>
  );
}
