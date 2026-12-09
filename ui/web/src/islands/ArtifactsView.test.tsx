// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as artifactsMod from "../../../public/features/artifacts.js";
import * as humanizeErrorMod from "../../../public/features/humanize-error.js";
import { initArtifactsViewIsland, type ArtifactsViewIslandApi } from "../islands";
import type { ArtifactsViewLogic } from "./ArtifactsView";

function makeLogic(): ArtifactsViewLogic {
  return {
    ...(artifactsMod as unknown as ArtifactsViewLogic),
    humanizeHttpFailure: humanizeErrorMod.humanizeHttpFailure,
  };
}

describe("ArtifactsView React 19 Island (Phase 3 Wave 4-A)", () => {
  let api: ArtifactsViewIslandApi | null = null;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="main-panel"></div>
      <button id="artifacts-open-btn" type="button">产物</button>
    `;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("loads project artifacts, renders deck stale badge, and triggers open/new/close callbacks", async () => {
    const onOpenArtifacts = vi.fn();
    const onCloseArtifacts = vi.fn();
    const onOpenArtifact = vi.fn();
    const onNewArtifact = vi.fn();

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        artifacts: [
          {
            rel: "deck/slides.html",
            kind: "deck",
            title: "季度汇报",
            workdir: "/repo/alpha",
            runId: "r1",
            mtimeMs: 1_700_000_000_000,
            deckStale: true,
          },
        ],
      }),
    })) as unknown as typeof fetch;

    act(() => {
      api = initArtifactsViewIsland(
        {
          getFilter: () => ({ projectId: "p1" }),
          getHarnessSnapshot: () => ({ availableProjects: [{ id: "p1", name: "Alpha" }] }),
          onOpenArtifacts,
          onCloseArtifacts,
          onOpenArtifact,
          onNewArtifact,
        },
        makeLogic(),
        { fetchFn: fetchMock },
      );
    });

    fireEvent.click(document.getElementById("artifacts-open-btn")!);
    expect(onOpenArtifacts).toHaveBeenCalledTimes(1);

    act(() => {
      api!.open({ projectId: "p1" });
    });

    await waitFor(() => {
      expect(document.querySelector(".artifacts-title")?.textContent).toBe("产物 · Alpha");
      expect(document.querySelector(".artifact-card-title")?.textContent).toBe("季度汇报");
      expect(document.querySelector(".artifact-card-stale")?.textContent).toBe("已过期");
    });

    fireEvent.click(document.querySelector(".artifact-card")!);
    expect(onOpenArtifact).toHaveBeenCalledTimes(1);

    fireEvent.click(document.getElementById("artifacts-new-btn")!);
    expect(onNewArtifact).toHaveBeenCalledTimes(1);

    fireEvent.click(document.querySelector(".artifacts-back")!);
    expect(onCloseArtifacts).toHaveBeenCalledTimes(1);
  });

  it("renders empty state when server returns no artifacts", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ artifacts: [] }),
    })) as unknown as typeof fetch;

    act(() => {
      api = initArtifactsViewIsland(
        { getFilter: () => ({ workdir: "/repo" }) },
        makeLogic(),
        { fetchFn: fetchMock },
      );
      api!.open();
    });

    await waitFor(() => {
      const emptyEl = document.querySelector(".artifacts-empty") as HTMLElement;
      expect(emptyEl.hidden).toBe(false);
      expect(emptyEl.textContent).toContain("这里只列落地页和幻灯");
    });
  });
});
