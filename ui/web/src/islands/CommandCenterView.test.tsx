// @vitest-environment jsdom
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as commandCenterMod from "../../../public/features/command-center.js";
// @ts-expect-error legacy JS module without .d.ts
import * as notifMod from "../../../public/features/notifications.js";
import { initCommandCenterIsland, type CommandCenterIslandApi } from "../islands";
import type { CommandCenterLogic } from "./CommandCenterView";

const NOW = 1_700_000_000_000;

function makeLogic(): CommandCenterLogic {
  return {
    ...(commandCenterMod as unknown as CommandCenterLogic),
    formatRelTime: notifMod.formatRelTime,
  };
}

describe("CommandCenterView React 19 Island (Phase 3 Wave 2-A)", () => {
  let api: CommandCenterIslandApi | null = null;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="main-panel"></div>
      <button id="board-open-btn" type="button">指挥中心</button>
      <button id="home-spend" type="button" hidden><span data-spend-text></span></button>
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

  it("renders empty state, spend chip, and triggers new chat + usage callbacks", () => {
    const onNewChat = vi.fn();
    const onOpenUsage = vi.fn();
    const onOpenBoard = vi.fn();
    const onCloseBoard = vi.fn();

    act(() => {
      api = initCommandCenterIsland(
        {
          getRuns: () => [],
          getDecisionItems: () => [],
          onNewChat,
          onOpenUsage,
          onOpenBoard,
          onCloseBoard,
        },
        makeLogic(),
        { now: () => NOW, tickMs: 0 },
      );
    });

    fireEvent.click(document.getElementById("board-open-btn")!);
    expect(onOpenBoard).toHaveBeenCalledTimes(1);

    act(() => {
      api!.open();
    });
    expect(api!.isOpen()).toBe(true);
    expect((document.querySelector(".cc-empty") as HTMLElement).hidden).toBe(false);
    expect((document.querySelector(".cc-board") as HTMLElement).hidden).toBe(true);

    fireEvent.click(document.querySelector(".cc-empty-action")!);
    expect(onNewChat).toHaveBeenCalledTimes(1);

    fireEvent.click(document.querySelector('[data-spend="today"]')!);
    expect(onOpenUsage).toHaveBeenCalledTimes(1);

    fireEvent.click(document.querySelector(".cc-back")!);
    expect(onCloseBoard).toHaveBeenCalledTimes(1);
  });

  it("renders 3 columns (decision, running, finished) and dispatches revealDock / stopRun / openConversation", () => {
    const onRevealDock = vi.fn();
    const onStopRun = vi.fn();
    const onOpenConversation = vi.fn();

    const runs = [
      {
        runId: "r-run",
        task: "修复登录页",
        status: "running",
        createdAt: NOW - 120_000,
        finishedAt: null,
        stopReason: null,
      },
      {
        runId: "r-done",
        task: "整理文档",
        status: "done",
        createdAt: NOW - 600_000,
        finishedAt: NOW - 300_000,
        stopReason: "completed",
      },
    ];
    const decisions = [
      {
        id: "ap:r-run:t1#1",
        runId: "r-run",
        runTitle: "修复登录页",
        kind: "approval",
        category: "decision",
        label: "审批待决",
        detail: "bash · npm test",
        at: NOW - 180_000,
        read: false,
        pending: true,
        durationMs: null,
      },
    ];

    act(() => {
      api = initCommandCenterIsland(
        {
          getRuns: () => runs,
          getRunState: (id) =>
            id === "r-run"
              ? {
                  turn: 3,
                  timeline: [{ type: "tool_call", name: "bash", input: { command: "npm test" } }],
                }
              : null,
          getDecisionItems: () => decisions,
          onRevealDock,
          onStopRun,
          onOpenConversation,
        },
        makeLogic(),
        { now: () => NOW, tickMs: 0 },
      );
      api!.open();
    });

    expect(document.querySelector('[data-stat="running"] .cc-stat-num')?.textContent).toBe("1");
    expect(document.querySelector('[data-stat="deciding"] .cc-stat-num')?.textContent).toBe("1");
    expect(document.querySelector('[data-stat="doneToday"] .cc-stat-num')?.textContent).toBe("1");

    // Click decision card -> reveals dock
    fireEvent.click(document.querySelector('.cc-card--decision[data-run-id="r-run"]')!);
    expect(onRevealDock).toHaveBeenCalledWith("r-run");

    // Click stop button on running card
    fireEvent.click(document.querySelector('.cc-card--running[data-run-id="r-run"] .cc-stop-btn')!);
    expect(onStopRun).toHaveBeenCalledWith("r-run");

    // Click finished card -> opens conversation
    fireEvent.click(document.querySelector('.cc-card--finished[data-run-id="r-done"]')!);
    expect(onOpenConversation).toHaveBeenCalledWith("r-done");

    // Refresh while closed still updates sidebar #home-spend
    act(() => {
      api!.close();
      api!.refresh();
    });
    expect((document.getElementById("home-spend") as HTMLElement).hidden).toBe(false);
  });
});
