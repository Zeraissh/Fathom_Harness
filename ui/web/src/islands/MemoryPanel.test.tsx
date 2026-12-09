// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as markdownMod from "../../../public/core/markdown.js";
// @ts-expect-error legacy JS module without .d.ts
import * as memoryMod from "../../../public/features/memory-panel.js";
// @ts-expect-error legacy JS module without .d.ts
import * as notifMod from "../../../public/features/notifications.js";
import { initMemoryPanelIsland, type MemoryPanelIslandApi } from "../islands";
import type { MemoryPanelLogic } from "./MemoryPanel";

function makeLogic(): MemoryPanelLogic {
  return {
    ...(memoryMod as unknown as MemoryPanelLogic),
    formatRelTime: notifMod.formatRelTime,
    renderMarkdown: markdownMod.renderMarkdown,
  };
}

describe("MemoryPanel React 19 Island (Phase 3 Wave 5-A)", () => {
  let api: MemoryPanelIslandApi | null = null;

  beforeEach(() => {
    document.body.innerHTML = `<button id="memory-btn" type="button">记忆</button>`;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("loads memory list + board status, previews markdown file, switches scope, and closes on Esc", async () => {
    const onOpen = vi.fn();
    const onClose = vi.fn();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith("/api/memory?")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            dir: "/repo/.agent-memory",
            status: {
              summary: "推进 React 19 迁移",
              waiting: ["QA"],
              nextGate: "Wave 5",
              decisions: ["是否删旧壳"],
            },
            entries: [
              {
                name: "architecture.md",
                summary: "架构笔记",
                sizeBytes: 512,
                mtimeMs: 1_700_000_000_000,
              },
            ],
          }),
        } as unknown as Response;
      }
      if (url === "/api/memory/architecture.md") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            name: "architecture.md",
            content: "# React 19\n\nAll green.",
            sizeBytes: 512,
            truncated: false,
          }),
        } as unknown as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
    });

    act(() => {
      api = initMemoryPanelIsland(
        { getWorkdir: () => "/repo", onOpen, onClose },
        makeLogic(),
        { fetchFn: fetchMock, now: () => 1_700_000_060_000 },
      );
    });

    fireEvent.click(document.getElementById("memory-btn")!);
    expect(onOpen).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      expect(document.querySelector(".mem-board-summary")?.textContent).toBe("推进 React 19 迁移");
      expect(document.querySelector(".mem-item-name")?.textContent).toBe("architecture.md");
    });

    // Click entry -> renders markdown preview
    fireEvent.click(document.querySelector('.mem-item[data-name="architecture.md"]')!);
    await waitFor(() => {
      expect(document.querySelector(".mem-preview-content")?.textContent).toContain("All green.");
    });

    // Switch scope to all
    fireEvent.click(document.querySelector('.mem-scope-btn[data-scope="all"]')!);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("scope=all"));
    });

    // Esc closes panel
    fireEvent.keyDown(document, { key: "Escape" });
    expect(api!.isOpen()).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
