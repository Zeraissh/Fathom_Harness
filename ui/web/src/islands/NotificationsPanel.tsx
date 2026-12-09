import { useEffect, useRef } from "react";
import type { AttentionKind } from "../../../shared/api-types";
import { type ExternalStore, useExternalStore } from "../bridge/store";
import styles from "./NotificationsPanel.module.css";

export const NOTIF_PANEL_ID = "notifications-panel";
export const NOTIF_PROMPT_ID = "notifications-prompt";

export const NOTIF_KIND_ICON: Record<string, string> = {
  approval: "ph-seal-check",
  question: "ph-question",
  plan_gate: "ph-tree-structure",
  run_end: "ph-flag-checkered",
  budget: "ph-coins",
  error: "ph-warning-circle",
};

export interface NotifItemRecord {
  id: string;
  runId: string;
  runTitle?: string;
  kind: AttentionKind | string;
  category: "decision" | "attention" | "finished";
  label: string;
  detail?: string;
  at: number;
  read?: boolean;
  count?: number;
  durationMs?: number | null;
}

export interface NotifGroupRecord {
  key: string;
  label: string;
  unread: number;
  items: NotifItemRecord[];
}

export interface NotificationsViewState {
  open: boolean;
  promptVisible: boolean;
  groups: NotifGroupRecord[];
  allRead: boolean;
  nowMs: number;
}

export interface NotificationsPanelProps {
  store: ExternalStore<NotificationsViewState>;
  titleOf: (item: NotifItemRecord) => string;
  formatRelTime: (at: number, now: number) => string;
  onOpenItem: (item: NotifItemRecord) => void;
  onMarkAllRead: () => void;
  onClose: () => void;
  onAllowPrompt: () => void;
  onDismissPrompt: () => void;
}

/**
 * 通知中心抽屉 + T27 桌面通知授权条（React 19 + CSS Modules，Phase 3 Wave 1-B）。
 *
 * - 严格复用 `--surface-elevated` 等设计令牌，4 套主题下零白底穿帮；
 * - 通过 `useExternalStore` 响应式渲染分组条目、未读态、空态与授权提示条。
 */
export function NotificationsPanel({
  store,
  titleOf,
  formatRelTime,
  onOpenItem,
  onMarkAllRead,
  onClose,
  onAllowPrompt,
  onDismissPrompt,
}: NotificationsPanelProps) {
  const { open, promptVisible, groups, allRead, nowMs } = useExternalStore(store);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) closeBtnRef.current?.focus();
  }, [open]);

  const nonEmptyGroups = groups.filter((g) => g.items.length > 0);
  const totalCount = nonEmptyGroups.reduce((sum, g) => sum + g.items.length, 0);

  return (
    <>
      {open ? (
        <div
          id={NOTIF_PANEL_ID}
          className={`${styles.overlay} notif-overlay`}
          data-island="notifications-panel"
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <div
            className={`${styles.panel} notif-panel`}
            role="dialog"
            aria-modal="false"
            aria-label="通知中心"
          >
            <div className={`${styles.head} notif-head`}>
              <h2 className={`${styles.title} notif-title`}>通知中心</h2>
              <button
                type="button"
                className={`${styles.markAllBtn} notif-mark-all`}
                disabled={allRead}
                onClick={onMarkAllRead}
              >
                全部已读
              </button>
              <button
                ref={closeBtnRef}
                type="button"
                className={`${styles.closeBtn} notif-close icon-btn`}
                aria-label="关闭通知中心"
                onClick={onClose}
              >
                <i className="ph ph-x" aria-hidden="true" />
              </button>
            </div>

            {totalCount > 0 ? (
              <div className={`${styles.body} notif-body`}>
                {nonEmptyGroups.map((group) => (
                  <section
                    key={group.key}
                    className={`${styles.group} notif-group`}
                    data-group={group.key}
                  >
                    <h3 className={`${styles.groupTitle} notif-group-title`}>
                      {group.label}
                      {group.unread > 0 ? (
                        <span className={`${styles.groupCount} notif-group-count`}>
                          {group.unread}
                        </span>
                      ) : null}
                    </h3>
                    <ul className={`${styles.list} notif-list`}>
                      {group.items.map((item) => {
                        const convTitle = titleOf(item);
                        const bits: string[] = [];
                        if (item.detail && item.detail !== convTitle) bits.push(item.detail);
                        bits.push(formatRelTime(item.at, nowMs));
                        const labelText =
                          (item.count ?? 1) > 1 ? `${item.label} · ${item.count} 项` : item.label;
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              className={`${styles.itemBtn} ${!item.read ? styles.itemUnread : ""} notif-item${!item.read ? " notif-item--unread" : ""}`}
                              data-notif-id={item.id}
                              onClick={() => onOpenItem(item)}
                            >
                              <i
                                className={`ph ${NOTIF_KIND_ICON[item.kind] ?? "ph-bell"} ${styles.itemIcon}`}
                                aria-hidden="true"
                              />
                              <span className={`${styles.itemCopy} notif-item-copy`}>
                                <span className={`${styles.line1} notif-item-line1`}>
                                  <span className={`${styles.itemLabel} notif-item-label`}>
                                    {labelText}
                                  </span>
                                  <span className={`${styles.itemConv} notif-item-conv`}>
                                    {convTitle || "（会话已删除）"}
                                  </span>
                                </span>
                                <span className={`${styles.line2} notif-item-line2`}>
                                  {bits.join(" · ")}
                                </span>
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                ))}
              </div>
            ) : (
              <div className={`${styles.empty} notif-empty`}>
                没有待处理项——需要你做决定或刚结束的任务会出现在这里
              </div>
            )}
          </div>
        </div>
      ) : null}

      {promptVisible ? (
        <div
          id={NOTIF_PROMPT_ID}
          className={`${styles.prompt} notif-prompt`}
          role="status"
          data-island="notifications-prompt"
        >
          <span className={`${styles.promptText} notif-prompt-text`}>
            开启桌面通知，运行完成或需要你决定时提醒你
          </span>
          <button
            type="button"
            className="btn btn--primary notif-prompt-allow"
            onClick={onAllowPrompt}
          >
            开启
          </button>
          <button
            type="button"
            className="btn btn--ghost notif-prompt-dismiss"
            onClick={onDismissPrompt}
          >
            不再提示
          </button>
        </div>
      ) : null}
    </>
  );
}
