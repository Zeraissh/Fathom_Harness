// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as fileTreeMod from "../../../public/features/file-tree.js";
import { initFileTreeIsland, type FileTreeIslandApi } from "../islands";
import type { FileTreeLogic } from "./FileTree";

describe("FileTree React 19 Island (Phase 3 Wave 3-B)", () => {
  let api: FileTreeIslandApi | null = null;
  let mount: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `<div id="workspace-file-tree"></div>`;
    mount = document.getElementById("workspace-file-tree")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("loads root entries, folds noise directories, expands subdirectories, and dispatches preview/cite", async () => {
    const onPreview = vi.fn();
    const onCite = vi.fn();
    const onEntriesChanged = vi.fn();

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("q=src%2F")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            files: [{ name: "index.ts", relative: "src/index.ts", kind: "file" }],
          }),
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          files: [
            { name: "src", relative: "src", kind: "directory" },
            { name: "_probe-1", relative: "_probe-1", kind: "directory" },
            { name: "_probe-2", relative: "_probe-2", kind: "directory" },
            { name: "README.md", relative: "README.md", kind: "file" },
          ],
        }),
      } as unknown as Response;
    });

    act(() => {
      api = initFileTreeIsland(
        {
          mount,
          getWorkdir: () => "/repo/demo",
          isContextReady: () => true,
          onEntriesChanged,
          onPreview,
          onCite,
        },
        fileTreeMod as unknown as FileTreeLogic,
        { fetch: fetchMock, storage: null },
      );
    });

    await act(async () => {
      await api!.reload();
    });

    expect(onEntriesChanged).toHaveBeenCalledWith(4);
    expect(mount.querySelector(".ft-group-label")?.textContent).toBe("_probe 系列");

    // Click file -> onPreview
    const readmeBtn = mount.querySelector('.ft-row[data-path="README.md"] .ft-name')!;
    fireEvent.click(readmeBtn);
    expect(onPreview).toHaveBeenCalledWith("README.md");

    // Click @ cite -> onCite
    const citeBtn = mount.querySelector('.ft-row[data-path="README.md"] .ft-cite')!;
    fireEvent.click(citeBtn);
    expect(onCite).toHaveBeenCalledWith("README.md", "file");

    // Click directory -> expands and fetches src/
    const srcBtn = mount.querySelector('.ft-row[data-path="src"] .ft-name')!;
    fireEvent.click(srcBtn);
    await waitFor(() => {
      expect(mount.querySelector('.ft-row[data-path="src/index.ts"]')).toBeTruthy();
    });

    // Collapse all button collapses src
    const collapseBtn = Array.from(mount.querySelectorAll(".files-rail-all")).find(
      (b) => b.textContent === "折叠",
    )!;
    fireEvent.click(collapseBtn);
    expect(mount.querySelector('.ft-row[data-path="src/index.ts"]')).toBeNull();
  });

  it("toggles rail collapsed state and reports confirming state when context is not ready", () => {
    act(() => {
      api = initFileTreeIsland(
        {
          mount,
          getWorkdir: () => "",
          isContextReady: () => false,
        },
        fileTreeMod as unknown as FileTreeLogic,
        { fetch: null, storage: null, collapsed: false },
      );
    });

    expect(mount.querySelector(".ft-empty")?.textContent).toContain("正在确认目录");
    expect(api!.isCollapsed()).toBe(false);

    fireEvent.click(mount.querySelector(".files-rail-toggle")!);
    expect(api!.isCollapsed()).toBe(true);
    expect(mount.classList.contains("files-rail--collapsed")).toBe(true);
  });
});
