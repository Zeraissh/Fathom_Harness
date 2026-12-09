// @vitest-environment jsdom
import { act, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as appMod from "../../../public/app.js";
import { initActionDockIsland, type ActionDockIslandApi } from "../islands";
import type { ActionDockLogic } from "./ActionDock";

describe("ActionDock React 19 Island (Phase 3 Wave 5-D)", () => {
  let api: ActionDockIslandApi | null = null;
  let dockEl: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `<div id="action-dock" hidden></div>`;
    dockEl = document.getElementById("action-dock")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("renders approval card, preserves deny reason across re-renders, and dispatches allow/deny/allow-always", () => {
    const onAllow = vi.fn();
    const onDenyReason = vi.fn();
    const onAllowAlways = vi.fn();

    const makePayload = () => ({
      state: {
        runId: "r1",
        status: "running",
        pendingApprovals: [
          {
            approvalId: "ap-1",
            toolUseId: "tu-1",
            name: "write_file",
            input: { path: "report.txt", content: "hello" },
            status: "pending",
            grantPolicy: { maxScope: "exact-input", maxUses: 3, maxTtlMs: 300_000 },
          },
        ],
        timeline: [],
      },
      faces: {
        action: {
          pendingApprovals: [{ approvalId: "ap-1" }],
          awaitingPlan: false,
          awaitingQuestion: false,
          awaitingHandoff: false,
          childApprovalCount: 0,
          blockers: [],
        },
        plan: null,
      },
      isRunning: true,
      callbacks: { onAllow, onDenyReason, onAllowAlways },
    });

    act(() => {
      api = initActionDockIsland(dockEl, appMod as unknown as ActionDockLogic);
      api!.render(makePayload());
    });

    expect(dockEl.hidden).toBe(false);
    const reasonInput = dockEl.querySelector(".deny-reason") as HTMLInputElement;
    fireEvent.change(reasonInput, { target: { value: "先别写盘" } });

    // Re-render simulates SSE streaming event arriving while user is typing
    act(() => {
      api!.render(makePayload());
    });
    expect((dockEl.querySelector(".deny-reason") as HTMLInputElement).value).toBe("先别写盘");

    fireEvent.click(dockEl.querySelector('[data-action="allow"]')!);
    expect(onAllow).toHaveBeenCalledWith("ap-1");

    fireEvent.click(dockEl.querySelector('[data-action="deny"]')!);
    expect(onDenyReason).toHaveBeenCalledWith("ap-1", "先别写盘");

    fireEvent.click(dockEl.querySelector('[data-action="allow-always"]')!);
    expect(onAllowAlways).toHaveBeenCalledWith("ap-1");
  });

  it("renders ask_user question card and dispatches answers / skip", () => {
    const onAnswer = vi.fn();
    act(() => {
      api = initActionDockIsland(dockEl, appMod as unknown as ActionDockLogic);
      api!.render({
        state: { runId: "r2", status: "running", pendingApprovals: [], timeline: [] },
        faces: {
          action: {
            awaitingQuestion: true,
            question: {
              id: "q1",
              status: "pending",
              questions: [
                {
                  question: "目标端口选哪个？",
                  options: ["3000", "8080"],
                  recommended: 1,
                  fallback: "3000",
                },
              ],
            },
            pendingApprovals: [],
          },
          plan: null,
        },
        isRunning: true,
        callbacks: { onAnswer },
      });
    });

    const opt8080 = dockEl.querySelector('input[type="radio"][value="8080"]') as HTMLInputElement;
    fireEvent.click(opt8080);
    fireEvent.click(dockEl.querySelector('[data-action="send"]')!);
    expect(onAnswer).toHaveBeenCalledWith(["8080"]);

    fireEvent.click(dockEl.querySelector('[data-action="skip"]')!);
    expect(onAnswer).toHaveBeenCalledWith(null);
  });
});
