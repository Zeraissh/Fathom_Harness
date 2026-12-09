// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as appMod from "../../../public/app.js";
// @ts-expect-error legacy JS module without .d.ts
import { keepScrollAnchored } from "../../../public/dom/patch.js";
import { initConversationStreamIsland, type ConversationStreamIslandApi } from "../islands";
import type { ConversationStreamLogic } from "./ConversationStream";

describe("ConversationStream React 19 Island (Phase 3 Wave 5-F)", () => {
  let api: ConversationStreamIslandApi | null = null;
  let hostEl: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `<div class="content-area"><div class="conversation"></div></div>`;
    hostEl = document.querySelector(".conversation")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  const logic: ConversationStreamLogic = {
    chatItemSig: appMod.chatItemSig,
    renderChatItem: appMod.renderChatItem,
    updateLiveNode: appMod.updateLiveNode,
    thinkingPrefOpen: appMod.thinkingPrefOpen,
    keepScrollAnchored,
  };

  it("renders empty state, transitions to keyed chat items, and updates live stream in place without closing thinking details", () => {
    const onCommitted = vi.fn();
    api = initConversationStreamIsland(logic);

    act(() => {
      api!.render(hostEl, { items: [], status: "running", changeCardReviewed: null, onCommitted });
    });
    expect(hostEl.dataset.islandHost).toBe("conversation-stream");
    expect(hostEl.querySelector(".empty-note")?.textContent).toContain("刚开始");

    const userItem = { key: "u-1", kind: "user", text: "请检查构建状态", seq: 1 };
    const liveItem1 = { key: "live", kind: "live", text: "正在检查…", thinking: "先看测试日志" };

    act(() => {
      api!.render(hostEl, {
        items: [userItem, liveItem1],
        status: "running",
        changeCardReviewed: null,
        onCommitted,
      });
    });

    expect(hostEl.querySelectorAll(".chat-item").length).toBe(2);
    const thinkingDetails = hostEl.querySelector<HTMLDetailsElement>("details.chat-thinking");
    expect(thinkingDetails).toBeTruthy();
    thinkingDetails!.open = true;

    // Stream next token: live item updates in-place and preserves <details open>
    const liveItem2 = {
      key: "live",
      kind: "live",
      text: "正在检查…全部通过",
      thinking: "先看测试日志，再看构建结果",
    };
    act(() => {
      api!.render(hostEl, {
        items: [userItem, liveItem2],
        status: "running",
        changeCardReviewed: null,
        onCommitted,
      });
    });

    expect(hostEl.querySelector<HTMLDetailsElement>("details.chat-thinking")?.open).toBe(true);
    expect(hostEl.textContent).toContain("全部通过");
    expect(onCommitted).toHaveBeenCalled();

    // Switching to null unmounts cleanly
    act(() => {
      api!.render(null, null);
    });
    expect(hostEl.querySelectorAll(".chat-item").length).toBe(0);
  });
});
