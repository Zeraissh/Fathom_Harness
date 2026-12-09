import React, { useSyncExternalStore } from "react";
import type { ExternalStore } from "../bridge/store";
import styles from "./QueueChips.module.css";

export interface QueueChipsLogic {
  paintConversationUserText(text: string): { display?: string; stub?: string };
  stripHostEditScopeChrome(text: string): string;
}

export interface QueueChipsStoreState {
  messages: string[];
  insertNow: boolean;
}

function truncateText(s: string, maxLen: number): string {
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}…`;
}

export interface QueueChipsProps {
  store: ExternalStore<QueueChipsStoreState>;
  logic: QueueChipsLogic;
}

export function QueueChips({ store, logic }: QueueChipsProps) {
  const { messages, insertNow } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const items = messages.map(String).filter((t) => t.trim());
  if (!items.length && !insertNow) return null;

  return (
    <div className={styles.host}>
      {insertNow ? (
        <button
          type="button"
          className="insert-now-btn"
          data-insert-now="1"
          title="立即插入当前输入，下一轮模型调用前生效"
        >
          <i className="ph ph-lightning" aria-hidden="true" />
          <span>立即插入</span>
        </button>
      ) : null}

      {items.length > 0 ? (
        <>
          <span className="queue-chips-label">排队中</span>
          {items.map((text, i) => {
            const face = logic.paintConversationUserText(text);
            const painted =
              face?.display || face?.stub || logic.stripHostEditScopeChrome(text) || text;
            return (
              <span className="queue-chip" title={painted} key={`${i}-${text.slice(0, 24)}`}>
                <span className="queue-chip-text">{truncateText(painted, 40)}</span>
                <button
                  type="button"
                  className="queue-chip-insert"
                  data-steer-index={String(i)}
                  aria-label="立即插入这条"
                >
                  <i className="ph ph-lightning" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="queue-chip-cancel"
                  data-index={String(i)}
                  aria-label="取消这条排队消息"
                >
                  ✕
                </button>
              </span>
            );
          })}
        </>
      ) : null}
    </div>
  );
}
