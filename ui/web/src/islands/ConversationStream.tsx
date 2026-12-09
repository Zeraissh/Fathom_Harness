import React, { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import type { ExternalStore } from "../bridge/store";
import styles from "./ConversationStream.module.css";

export interface ChatStreamItem {
  key: string;
  kind: string;
  [k: string]: unknown;
}

export interface ChatRenderEnv {
  changeCardReviewed: unknown;
}

export interface ConversationStreamLogic {
  chatItemSig(it: ChatStreamItem, env: ChatRenderEnv): string;
  renderChatItem(it: ChatStreamItem, thinkingOpen: boolean, env: ChatRenderEnv): string;
  updateLiveNode(node: HTMLElement, it: ChatStreamItem): boolean;
  thinkingPrefOpen(): boolean;
  keepScrollAnchored(scroller: HTMLElement, mutate: () => void): void;
}

export interface ConversationStreamStoreState {
  items: ChatStreamItem[];
  status: string;
  changeCardReviewed: unknown;
  renderSeq: number;
  onCommitted?: () => void;
}

interface ChatItemRowProps {
  item: ChatStreamItem;
  sig: string;
  changeCardReviewed: unknown;
  logic: ConversationStreamLogic;
}

const ChatItemRow = React.memo(
  function ChatItemRow({ item, sig, changeCardReviewed, logic }: ChatItemRowProps) {
    const rowRef = useRef<HTMLDivElement | null>(null);
    const lastSigRef = useRef<string | null>(null);

    useLayoutEffect(() => {
      const node = rowRef.current;
      if (!node) return;
      if (lastSigRef.current === sig) return;

      const isFirstRender = lastSigRef.current === null;
      const chatEnv: ChatRenderEnv = { changeCardReviewed };

      if (!isFirstRender && item.kind === "live" && logic.updateLiveNode(node, item)) {
        lastSigRef.current = sig;
        return;
      }

      const group = node.querySelector<HTMLDetailsElement>("details.chat-tool-group");
      const wasGroupOpen = Boolean(group?.open);
      const cardOpen = Boolean(
        node.querySelector<HTMLDetailsElement>("details.chat-change-card-details")?.open,
      );
      const changeFileOpen = new Set<string>();
      for (const d of node.querySelectorAll<HTMLDetailsElement>(
        "details.chat-change-file[data-path][open]",
      )) {
        const p = d.getAttribute("data-path");
        if (p) changeFileOpen.add(p);
      }

      lastSigRef.current = sig;
      node.innerHTML = logic.renderChatItem(item, logic.thinkingPrefOpen(), chatEnv);

      if (wasGroupOpen) {
        const next = node.querySelector<HTMLDetailsElement>("details.chat-tool-group");
        if (next) next.open = true;
      }
      if (item.kind === "changecard") {
        const card = node.querySelector<HTMLDetailsElement>("details.chat-change-card-details");
        if (card && cardOpen) card.open = true;
        for (const d of node.querySelectorAll<HTMLDetailsElement>(
          "details.chat-change-file[data-path]",
        )) {
          const p = d.getAttribute("data-path");
          if (p && changeFileOpen.has(p)) d.open = true;
        }
      }
    }, [sig, item, changeCardReviewed, logic]);

    return <div ref={rowRef} className="chat-item" />;
  },
  (prev, next) => prev.sig === next.sig && prev.logic === next.logic,
);

export interface ConversationStreamProps {
  store: ExternalStore<ConversationStreamStoreState>;
  logic: ConversationStreamLogic;
  getHostElement: () => HTMLElement | null;
}

export function ConversationStream({
  store,
  logic,
  getHostElement,
}: ConversationStreamProps) {
  const { items, status, changeCardReviewed, renderSeq, onCommitted } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
  );

  useLayoutEffect(() => {
    const host = getHostElement();
    if (!host || items.length === 0) return;
    const scroller = (host.closest(".content-area") as HTMLElement | null) ?? host;
    logic.keepScrollAnchored(scroller, () => {
      /* DOM 已由 React 提交完毕；此处按既定 __followBottom 决定是否贴底 */
    });
  }, [renderSeq, items.length, getHostElement, logic]);

  useEffect(() => {
    onCommitted?.();
  }, [renderSeq, onCommitted]);

  if (items.length === 0) {
    return (
      <div className={styles.host}>
        <p className="empty-note">
          {status === "running" ? "刚开始，还没有内容。" : "这次运行没有产生对话内容。"}
        </p>
      </div>
    );
  }

  const chatEnv: ChatRenderEnv = { changeCardReviewed };
  return (
    <div className={styles.host}>
      {items.map((it) => {
        const sig = logic.chatItemSig(it, chatEnv);
        return (
          <ChatItemRow
            key={it.key}
            item={it}
            sig={sig}
            changeCardReviewed={changeCardReviewed}
            logic={logic}
          />
        );
      })}
    </div>
  );
}
