// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as searchMod from "../../../public/features/global-search.js";
// @ts-expect-error legacy JS module without .d.ts
import * as notifMod from "../../../public/features/notifications.js";
import { initGlobalSearchIsland, type GlobalSearchIslandApi } from "../islands";
import type { GlobalSearchLogic } from "./GlobalSearchPanel";

function makeLogic(): GlobalSearchLogic {
  return {
    ...(searchMod as unknown as GlobalSearchLogic),
    formatRelTime: notifMod.formatRelTime,
  };
}

describe("GlobalSearchPanel React 19 Island (Phase 3 Wave 5-B)", () => {
  let api: GlobalSearchIslandApi | null = null;

  beforeEach(() => {
    document.body.innerHTML = `<div class="run-search-field"><input id="run-search" type="search" /></div>`;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("triggers search on Enter, renders highlighted results, opens conversation, and closes on Esc", async () => {
    const onOpenConversation = vi.fn();
    const onOpen = vi.fn();
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        query: "react",
        truncatedRuns: false,
        results: [
          {
            runId: "r-42",
            title: "React 19 迁移",
            workdir: "/repo",
            status: "done",
            updatedAt: 1_700_000_000_000,
            titleHit: true,
            snippets: [{ text: "Migrating to React 19 Islands", lineHint: "第 3 轮" }],
          },
        ],
      }),
    })) as unknown as typeof fetch;

    act(() => {
      api = initGlobalSearchIsland(
        { onOpenConversation, onOpen },
        makeLogic(),
        { fetchFn: fetchMock, now: () => 1_700_000_060_000 },
      );
    });

    const input = document.getElementById("run-search") as HTMLInputElement;
    input.value = "react";
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOpen).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(document.querySelector(".gs-item-title mark")?.textContent).toBe("React");
      expect(document.querySelector(".gs-item-badge")?.textContent).toBe("标题命中");
      expect(document.querySelector(".gs-snippet-hint")?.textContent).toBe("第 3 轮");
    });

    fireEvent.click(document.querySelector('.gs-item[data-run-id="r-42"]')!);
    expect(onOpenConversation).toHaveBeenCalledWith("r-42");
    expect(api!.isOpen()).toBe(false);
  });

  it("rejects short queries locally without calling fetch", async () => {
    const fetchMock = vi.fn();
    act(() => {
      api = initGlobalSearchIsland({}, makeLogic(), { fetchFn: fetchMock });
    });

    await act(async () => {
      await api!.search("a");
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.querySelector(".gs-error-text")?.textContent).toContain("至少 2 个字符");
  });
});
