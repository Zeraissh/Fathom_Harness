// @vitest-environment jsdom
import { act } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error legacy JS module without .d.ts
import * as appMod from "../../../public/app.js";
import { initQueueChipsIsland, type QueueChipsIslandApi } from "../islands";
import type { QueueChipsLogic } from "./QueueChips";

describe("QueueChips React 19 Island (Phase 3 Wave 5-E)", () => {
  let api: QueueChipsIslandApi | null = null;
  let hostEl: HTMLElement;

  beforeEach(() => {
    document.body.innerHTML = `<div id="queue-chips" class="queue-chips" hidden></div>`;
    hostEl = document.getElementById("queue-chips")!;
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  const logic = appMod as unknown as QueueChipsLogic;

  it("renders insert-now button and queued message chips, and hides when empty", () => {
    act(() => {
      api = initQueueChipsIsland(hostEl, logic);
    });

    expect(hostEl.dataset.islandHost).toBe("queue-chips");
    expect(hostEl.hidden).toBe(true);

    act(() => {
      const visible = api!.render(["补一条测试", "再跑一次构建"], { insertNow: true });
      expect(visible).toBe(true);
    });

    expect(hostEl.hidden).toBe(false);
    expect(hostEl.querySelector('button[data-insert-now="1"]')).toBeTruthy();
    expect(hostEl.querySelector(".queue-chips-label")?.textContent).toBe("排队中");
    const chips = hostEl.querySelectorAll(".queue-chip");
    expect(chips.length).toBe(2);
    expect(hostEl.querySelector('button[data-steer-index="0"]')).toBeTruthy();
    expect(hostEl.querySelector('button[data-index="1"]')).toBeTruthy();

    act(() => {
      api!.clear();
    });
    expect(hostEl.hidden).toBe(true);
    expect(hostEl.querySelectorAll(".queue-chip").length).toBe(0);
  });
});
