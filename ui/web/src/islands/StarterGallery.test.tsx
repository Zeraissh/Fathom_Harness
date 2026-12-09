// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as appMod from "../../../public/app.js";
import { initStarterGalleryIsland, type StarterGalleryIslandApi } from "../islands";
import type { StarterGalleryLogic } from "./StarterGallery";

describe("StarterGallery React 19 Island (Phase 3 Wave 5-E)", () => {
  let api: StarterGalleryIslandApi | null = null;
  let rootEl: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `<div id="starter-gallery" class="starter-gallery"></div>`;
    rootEl = document.getElementById("starter-gallery")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  const logic = appMod as unknown as StarterGalleryLogic;

  it("renders Code and Work starter job tiles and clears cleanly", () => {
    act(() => {
      api = initStarterGalleryIsland(rootEl, logic);
    });

    expect(rootEl.dataset.islandHost).toBe("starter-gallery");

    act(() => {
      api!.render({ workspaceFace: "code", designModeActive: false, workCatalogOpen: false });
    });
    expect(rootEl.classList.contains("starter-gallery--jobs")).toBe(true);
    expect(rootEl.classList.contains("starter-gallery--design")).toBe(false);
    expect(rootEl.querySelectorAll("button.starter-tile[data-example]").length).toBe(
      logic.CODE_STARTER_JOBS.length,
    );

    act(() => {
      api!.render({ workspaceFace: "work", designModeActive: false, workCatalogOpen: false });
    });
    expect(rootEl.querySelectorAll("button.starter-tile[data-example]").length).toBe(
      logic.WORK_STARTER_JOBS.length,
    );
    expect(rootEl.querySelector('button[data-work-more="1"]')).toBeTruthy();

    act(() => {
      api!.clear();
    });
    expect(rootEl.querySelectorAll("button.starter-tile").length).toBe(0);
  });

  it("renders Design Mode template catalog with tabs, looks, samples, and installed file packs", () => {
    act(() => {
      api = initStarterGalleryIsland(rootEl, logic);
      api.render({
        workspaceFace: "work",
        designModeActive: true,
        selectedDesignTab: "Deck",
        selectedDesignLook: "ink",
        designRouteHint: "预览路线提示",
        installedFilePacks: [{ name: "brand-pack", description: "品牌规范包" }],
        visionConfigured: false,
      });
    });

    expect(rootEl.classList.contains("starter-gallery--design")).toBe(true);
    expect(rootEl.querySelector(".design-route-hint")?.textContent).toBe("预览路线提示");
    expect(rootEl.querySelector('button[data-design-mode-exit="1"]')).toBeTruthy();
    expect(rootEl.querySelector('button[data-design-tab="Deck"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(rootEl.querySelectorAll(".design-look-chip").length).toBe(logic.DESIGN_LOOKS.length);
    expect(rootEl.querySelector(".design-sample-row.has-look")).toBeTruthy();
    expect(rootEl.querySelector('button[data-design-file-pack="brand-pack"]')).toBeTruthy();
  });
});
