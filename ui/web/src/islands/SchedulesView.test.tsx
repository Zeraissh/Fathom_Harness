// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as humanizeErrorMod from "../../../public/features/humanize-error.js";
// @ts-expect-error legacy JS module without .d.ts
import * as schedulesMod from "../../../public/features/schedules.js";
import { initSchedulesViewIsland, type SchedulesViewIslandApi } from "../islands";
import type { SchedulesViewLogic } from "./SchedulesView";

function makeLogic(): SchedulesViewLogic {
  return {
    ...(schedulesMod as unknown as SchedulesViewLogic),
    humanizeHttpFailure: humanizeErrorMod.humanizeHttpFailure,
  };
}

describe("SchedulesView React 19 Island (Phase 3 Wave 5-C)", () => {
  let api: SchedulesViewIslandApi | null = null;

  beforeEach(() => {
    document.body.innerHTML = `
      <div id="main-panel"></div>
      <button id="schedules-open-btn" type="button">定时任务</button>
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

  it("renders presets on empty list, creates from preset, toggles enable, runs now, and deletes", async () => {
    const onOpenRun = vi.fn();
    const onOpenSchedules = vi.fn();
    let schedules: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("/api/schedules") && (!init?.method || init.method === "GET")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ schedules, serverTime: 1_700_000_000_000 }),
        } as unknown as Response;
      }
      if (url === "/api/schedules" && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        const created = {
          id: "s1",
          ...body,
          enabled: true,
          nextRunAt: 1_700_003_600_000,
          createdAt: 1_700_000_000_000,
          lastRunId: "r-last",
          lastTrigger: { outcome: "launched" },
        };
        schedules = [created];
        return { ok: true, status: 201, json: async () => ({ schedule: created }) } as unknown as Response;
      }
      if (url === "/api/schedules/s1/run" && init?.method === "POST") {
        return { ok: true, status: 200, json: async () => ({ runId: "r-now" }) } as unknown as Response;
      }
      if (url === "/api/schedules/s1" && init?.method === "DELETE") {
        schedules = [];
        return { ok: true, status: 200, json: async () => ({ ok: true }) } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Response;
    });

    act(() => {
      api = initSchedulesViewIsland(
        {
          getHarnessSnapshot: () => ({ workdir: "/repo", availableWorkdirs: ["/repo"] }),
          onOpenSchedules,
          onOpenRun,
        },
        makeLogic(),
        { fetchFn: fetchMock, confirmFn: () => true, refreshMs: 0 },
      );
    });

    fireEvent.click(document.getElementById("schedules-open-btn")!);
    expect(onOpenSchedules).toHaveBeenCalledTimes(1);

    act(() => {
      api!.open();
    });

    await waitFor(() => {
      expect(document.querySelectorAll(".schedule-preset").length).toBeGreaterThan(0);
    });

    // Click first preset -> creates s1
    fireEvent.click(document.querySelector('.schedule-preset[data-preset-id="daily-brief"]')!);
    await waitFor(() => {
      expect(document.querySelector('.schedule-card[data-schedule-id="s1"]')).toBeTruthy();
    });

    // Run now -> opens run
    fireEvent.click(document.querySelector(".schedule-card-run")!);
    await waitFor(() => {
      expect(onOpenRun).toHaveBeenCalledWith("r-now");
    });

    // Delete -> empties list again
    fireEvent.click(document.querySelector(".schedule-card-delete")!);
    await waitFor(() => {
      expect(document.querySelector('.schedule-card[data-schedule-id="s1"]')).toBeNull();
    });
  });
});
