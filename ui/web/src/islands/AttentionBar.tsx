import type {
  AttentionBarCopy,
  AttentionKind,
  AttentionSummary,
  NotificationItem,
} from "../../../shared/api-types";
import { type ExternalStore, useExternalStore } from "../bridge/store";
import styles from "./AttentionBar.module.css";

/** 五类的图标（与通知面板 KIND_ICONS 同源 Phosphor 名，视觉语言不分叉） */
export const ATTENTION_KIND_ICONS: Record<AttentionKind, string> = {
  approval: "ph-seal-check",
  question: "ph-question",
  plan_gate: "ph-tree-structure",
  run_end: "ph-flag-checkered",
  budget: "ph-coins",
};

export interface AttentionViewState {
  summary: AttentionSummary;
  copy: AttentionBarCopy | null;
}

export interface AttentionBarProps {
  store: ExternalStore<AttentionViewState>;
  onOpenItem?: (item: NotificationItem) => void;
  onOpenPanel?: () => void;
}

/**
 * 侧栏顶部「待你处理（N）」跨会话聚合条（React 19 试点 Island）。
 *
 * - 通过 `useSyncExternalStore` 响应式订阅旧壳推送的通知汇总；
 * - 无待办时返回 `null`（不占位、不展示「待你处理（0）」噪声）；
 * - 样式完全走 CSS Modules + 全局设计令牌，4 套主题自动成立且零样式泄露。
 */
export function AttentionBar({ store, onOpenItem, onOpenPanel }: AttentionBarProps) {
  const { summary, copy } = useExternalStore(store);
  if (!copy) return null;

  const topItem = summary.top;
  const shownKinds = (Object.entries(summary.byKind) as [AttentionKind, number | undefined][]).filter(
    (entry): entry is [AttentionKind, number] => typeof entry[1] === "number" && entry[1] > 0,
  );
  const isPending = summary.pending > 0;
  const mainAriaLabel = topItem
    ? `${copy.title}，${copy.detail}。前往：${topItem.runTitle ?? "该会话"} · ${topItem.label}`
    : `${copy.title}，${copy.detail}`;

  return (
    <div
      className={`${styles.bar} ${isPending ? styles.barPending : ""} attn-bar${isPending ? " attn-bar--pending" : ""}`}
      data-island="attention-bar"
    >
      <button
        type="button"
        className={`${styles.main} attn-main`}
        aria-label={mainAriaLabel}
        disabled={!topItem}
        onClick={() => {
          if (topItem) onOpenItem?.(topItem);
        }}
      >
        {isPending ? <span className={`${styles.dot} attn-dot`} aria-hidden="true" /> : null}
        <span className={`${styles.copy} attn-copy`}>
          <strong className={`${styles.title} attn-title`}>{copy.title}</strong>
          <span className={`${styles.detail} attn-detail`}>{copy.detail}</span>
        </span>
        <span className={`${styles.kinds} attn-kinds`}>
          {shownKinds.map(([kind, count]) => (
            <span
              key={kind}
              className={`${styles.kindChip} attn-kind attn-kind--${kind}`}
              data-attn-kind={kind}
              title={`${kind} ${count} 条`}
            >
              <i className={`ph ${ATTENTION_KIND_ICONS[kind] ?? "ph-dot"}`} aria-hidden="true" />
              <span>{count}</span>
            </span>
          ))}
        </span>
      </button>
      <button
        type="button"
        className={`${styles.allBtn} attn-all`}
        title="打开通知中心，看全部条目"
        onClick={() => onOpenPanel?.()}
      >
        全部
      </button>
    </div>
  );
}
