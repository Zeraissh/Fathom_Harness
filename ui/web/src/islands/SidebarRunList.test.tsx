// @vitest-environment jsdom
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as appMod from "../../../public/app.js";
import { initSidebarRunListIsland, type SidebarRunListIslandApi } from "../islands";
import type { SidebarRunListLogic, SidebarRunRecord } from "./SidebarRunList";

function makeLogic(): SidebarRunListLogic {
  return {
    groupRunsByWorkdir: appMod.groupRunsByWorkdir,
    runItemStateFace: appMod.runItemStateFace,
    resolveDisplayedTitle: appMod.resolveDisplayedTitle,
  };
}

describe("SidebarRunList React 19 Island (Phase 3 Wave 2-B)", () => {
  let api: SidebarRunListIslandApi | null = null;
  let mountEl: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `<div id="run-list"></div>`;
    mountEl = document.getElementById("run-list")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("renders empty state without role=listbox (axe aria-required-children compliance)", () => {
    act(() => {
      api = initSidebarRunListIsland(mountEl, makeLogic());
      api!.render({
        runs: [],
        selectedRunId: null,
        metaMap: null,
        collapsed: new Set(),
        projects: [],
        onSelect: vi.fn(),
      });
    });

    expect(mountEl.getAttribute("role")).toBeNull();
    expect(mountEl.querySelector(".run-list-empty")?.textContent).toContain("尚无运行");
  });

  it("groups runs by project/workdir, toggles collapse, and dispatches select/delete/artifacts", () => {
    const onSelect = vi.fn();
    const onDelete = vi.fn();
    const onToggle = vi.fn();
    const onOpenArtifacts = vi.fn();

    const runs: SidebarRunRecord[] = [
      {
        runId: "r1",
        task: "设计首页原型",
        status: "done",
        stopReason: "completed",
        workdir: "/repo/alpha",
        projectId: "proj-1",
        verify: true,
        conversationTurn: 2,
        createdAt: 1_700_000_000_000,
        finishedAt: 1_700_000_065_000,
      },
      {
        runId: "r2",
        task: "运行单测排查",
        status: "running",
        workdir: "/repo/beta",
        host: "cli",
        conversationTurn: 1,
        createdAt: 1_700_000_010_000,
        finishedAt: null,
      },
    ];
    const projects = [{ id: "proj-1", name: "Alpha 项目", workdir: "/repo/alpha" }];
    const metaMap = new Map([
      ["r1", { unread: true, recap: "已生成落地页", startTime: 1_700_000_000_000, duration: 65_000 }],
      ["r2", { unread: false, startTime: 1_700_000_010_000, duration: null }],
    ]);

    act(() => {
      api = initSidebarRunListIsland(mountEl, makeLogic());
      api!.render({
        runs,
        selectedRunId: null,
        metaMap,
        collapsed: new Set(),
        projects,
        onSelect,
        onDelete,
        onToggle,
        onOpenArtifacts,
      });
    });

    const groups = mountEl.querySelectorAll(".run-group");
    expect(groups).toHaveLength(2);
    expect(groups[0]?.getAttribute("data-project-id")).toBe("proj-1");
    expect(groups[0]?.querySelector(".run-group-name")?.textContent).toBe("Alpha 项目");
    expect(groups[1]?.querySelector(".run-group-name")?.textContent).toBe("beta");

    // Artifacts button visible for project group, hidden for raw workdir group
    const projArtBtn = groups[0]?.querySelector(".run-group-artifacts") as HTMLButtonElement;
    expect(projArtBtn.hidden).toBe(false);
    fireEvent.click(projArtBtn);
    expect(onOpenArtifacts).toHaveBeenCalledWith("proj-1");
    expect(onToggle).not.toHaveBeenCalled();

    // Toggle group collapse
    fireEvent.click(groups[0]!.querySelector(".run-group-identity")!);
    expect(onToggle).toHaveBeenCalledWith("project:proj-1");

    // Unread sparkle & badges on r1
    const r1El = mountEl.querySelector('.run-item[data-run-id="r1"]') as HTMLElement;
    expect(r1El.classList.contains("run-item--unread")).toBe(true);
    expect((r1El.querySelector(".verify-badge") as HTMLElement).hidden).toBe(false);
    expect(r1El.querySelector(".run-item-recap")?.textContent).toBe("已生成落地页");

    // Delete on done run fires onDelete without selecting
    const r1Del = r1El.querySelector(".run-item-delete") as HTMLButtonElement;
    expect(r1Del.hidden).toBe(false);
    fireEvent.click(r1Del);
    expect(onDelete).toHaveBeenCalledWith("r1");
    expect(onSelect).not.toHaveBeenCalled();

    // Running item hides delete button and shows CLI badge
    const r2El = mountEl.querySelector('.run-item[data-run-id="r2"]') as HTMLElement;
    expect((r2El.querySelector(".run-item-delete") as HTMLElement).hidden).toBe(true);
    expect((r2El.querySelector(".host-badge") as HTMLElement).hidden).toBe(false);

    // Keyboard Enter selects r2
    fireEvent.keyDown(r2El, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("r2");
  });
});
