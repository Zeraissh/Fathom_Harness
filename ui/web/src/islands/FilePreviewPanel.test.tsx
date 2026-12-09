// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as canvasMod from "../../../public/features/artifact-canvas.js";
import { initFilePreviewIsland, type FilePreviewIslandApi } from "../islands";
import type { FilePreviewLogic } from "./FilePreviewPanel";

describe("FilePreviewPanel React 19 Island (Phase 3 Wave 4-B)", () => {
  let api: FilePreviewIslandApi | null = null;

  beforeEach(() => {
    document.body.innerHTML = `<div id="right-rail"><div id="right-rail-preview"></div></div>`;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("opens preview, renders file metadata and body, toggles expand, and closes on Esc", async () => {
    const onAnnounce = vi.fn();
    const renderPreviewBody = vi.fn(async (bodyEl: HTMLElement) => {
      bodyEl.textContent = "preview-body-ok";
      return { size: 2048 };
    });

    const logic: FilePreviewLogic = {
      ...(canvasMod as unknown as FilePreviewLogic),
      renderPreviewBody,
    };

    act(() => {
      api = initFilePreviewIsland({ onAnnounce }, logic);
    });

    expect(api!.isOpen()).toBe(false);
    expect(api!.element.hidden).toBe(true);

    act(() => {
      expect(
        api!.open({ path: "docs/spec.md", url: "/api/file-preview?path=docs%2Fspec.md" }),
      ).toBe(true);
    });

    expect(api!.isOpen()).toBe(true);
    expect(api!.element.hidden).toBe(false);
    expect(onAnnounce).toHaveBeenCalledWith("文件预览已打开：spec.md");

    await waitFor(() => {
      expect(document.querySelector(".ac-name")?.textContent).toBe("spec.md");
      expect(document.querySelector(".ac-size")?.textContent).toBe("2.0 KB");
      expect(document.querySelector(".ac-body")?.textContent).toBe("preview-body-ok");
    });

    // Expand -> Esc restores -> Esc closes
    fireEvent.click(document.querySelector(".pd-expand")!);
    expect(api!.isExpanded()).toBe(true);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(api!.isExpanded()).toBe(false);
    expect(api!.isOpen()).toBe(true);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(api!.isOpen()).toBe(false);
    expect(api!.element.hidden).toBe(true);
  });
});
