// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as changesMod from "../../../public/features/changes-panel.js";
// @ts-expect-error legacy JS module without .d.ts
import * as memoryMod from "../../../public/features/memory-panel.js";
// @ts-expect-error legacy JS module without .d.ts
import * as notifMod from "../../../public/features/notifications.js";
import { initChangesPanelIsland, type ChangesPanelIslandApi } from "../islands";
import type { ChangesPanelLogic } from "./ChangesPanel";

function makeLogic(): ChangesPanelLogic {
  return {
    ...(changesMod as unknown as ChangesPanelLogic),
    formatRelTime: notifMod.formatRelTime,
    formatSize: memoryMod.formatSize,
  };
}

describe("ChangesPanel React 19 Island (Phase 3 Wave 3-A)", () => {
  let api: ChangesPanelIslandApi | null = null;
  let railBody: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `<div class="rail-body"></div>`;
    railBody = document.querySelector(".rail-body")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("loads run changes, expands inline preview with edit hunks, and supports reveal()", async () => {
    const onAnnounce = vi.fn();
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("/changes")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            runId: "r1",
            workdir: "/repo",
            git: true,
            changes: [
              {
                path: "src/app.ts",
                ops: ["edit"],
                count: 2,
                lastAt: 1_700_000_000_000,
                outOfScope: false,
                exists: true,
                sizeBytes: 1200,
                mtimeMs: 1_700_000_000_000,
                git: { status: "M", added: 5, deleted: 2 },
              },
            ],
          }),
        } as unknown as Response;
      }
      if (url.includes("/artifact")) {
        return {
          ok: true,
          status: 200,
          text: async () => "export const ok = true;\n",
        } as unknown as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
    });

    act(() => {
      api = initChangesPanelIsland(
        {
          onAnnounce,
          getEditHunks: (p) => (p === "src/app.ts" ? [{ oldText: "old()", newText: "new()" }] : null),
        },
        makeLogic(),
        { fetchFn: fetchMock, now: () => 1_700_000_060_000 },
      );
      api!.mount(railBody);
      api!.setRun("r1", "/repo");
    });

    await waitFor(() => {
      expect(railBody.querySelector(".chg-path")?.textContent).toBe("src/app.ts");
      expect(railBody.querySelector(".chg-diff")?.textContent).toBe("+5/-2");
      expect(railBody.querySelector(".aside-peek")?.textContent).toBe("1");
    });
    expect(api!.isGitRepo()).toBe(true);

    // Click row to expand hunks + inline preview
    fireEvent.click(railBody.querySelector(".chg-row-head")!);
    await waitFor(() => {
      expect(railBody.querySelector(".chg-hunk-line--del")?.textContent).toBe("- old()");
      expect(railBody.querySelector(".chg-hunk-line--add")?.textContent).toBe("+ new()");
      expect(railBody.querySelector(".chg-preview-code")?.textContent).toContain("export const ok = true;");
    });

    // reveal() announces and returns true
    act(() => {
      expect(api!.reveal()).toBe(true);
    });
    expect(onAnnounce).toHaveBeenCalledWith("已定位到本次运行的变更列表");
  });

  it("falls back to setKnownWrites when API returns empty changes", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ runId: "r2", workdir: "/repo", git: false, changes: [] }),
    })) as unknown as typeof fetch;

    act(() => {
      api = initChangesPanelIsland({}, makeLogic(), { fetchFn: fetchMock });
      api!.mount(railBody);
      api!.setRun("r2");
      api!.setKnownWrites([{ path: "docs/plan.md", writes: 1 }]);
    });

    await waitFor(() => {
      expect(railBody.querySelector(".chg-path")?.textContent).toBe("docs/plan.md");
    });
  });
});
