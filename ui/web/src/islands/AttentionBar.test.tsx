// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type {
  AttentionBarCopy,
  AttentionSummary,
  NotificationItem,
} from "../../../shared/api-types";
import { createExternalStore } from "../bridge/store";
import { AttentionBar, type AttentionViewState } from "./AttentionBar";
import { initAttentionBarIsland } from "../islands";

afterEach(() => {
  cleanup();
});

function makeViewState(
  overrides: Partial<AttentionSummary> = {},
  copy: AttentionBarCopy | null = { title: "待你处理（2）", detail: "1 条等你决定" },
): AttentionViewState {
  const top: NotificationItem = {
    id: "n-1",
    runId: "run-1",
    runTitle: "修复登录页",
    kind: "approval",
    label: "等待工具审批",
  };
  const summary: AttentionSummary = {
    total: 2,
    pending: 1,
    byKind: { approval: 1, run_end: 1 },
    top,
    ...overrides,
  };
  return { summary, copy };
}

describe("AttentionBar React 19 Island", () => {
  it("无待办（copy 为 null）时不渲染 DOM，不制造「待你处理（0）」噪声", () => {
    const store = createExternalStore<AttentionViewState>(
      makeViewState({ total: 0, pending: 0, byKind: {}, top: null }, null),
    );
    const { container } = render(<AttentionBar store={store} />);
    expect(container.firstChild).toBeNull();
  });

  it("有待决项时渲染标题、详情、呼吸点、分类芯片，并响应主按钮与「全部」按钮点击", () => {
    const onOpenItem = vi.fn();
    const onOpenPanel = vi.fn();
    const state = makeViewState();
    const store = createExternalStore<AttentionViewState>(state);

    const { container } = render(
      <AttentionBar store={store} onOpenItem={onOpenItem} onOpenPanel={onOpenPanel} />,
    );

    expect(screen.getByText("待你处理（2）")).toBeTruthy();
    expect(screen.getByText("1 条等你决定")).toBeTruthy();
    expect(container.querySelector(".attn-dot")).not.toBeNull();
    expect(container.querySelector('[data-attn-kind="approval"]')?.textContent).toBe("1");
    expect(container.querySelector('[data-attn-kind="run_end"]')?.textContent).toBe("1");

    const mainBtn = container.querySelector<HTMLButtonElement>(".attn-main");
    expect(mainBtn?.getAttribute("aria-label")).toContain("修复登录页 · 等待工具审批");
    fireEvent.click(mainBtn!);
    expect(onOpenItem).toHaveBeenCalledTimes(1);
    expect(onOpenItem).toHaveBeenCalledWith(state.summary.top);

    fireEvent.click(screen.getByRole("button", { name: "全部" }));
    expect(onOpenPanel).toHaveBeenCalledTimes(1);
  });

  it("仅有已跑完回执（pending=0）时不显示呼吸点，且外部 store 更新可实时驱动重渲染", () => {
    const store = createExternalStore<AttentionViewState>(
      makeViewState(
        { total: 1, pending: 0, byKind: { run_end: 1 } },
        { title: "待你处理（1）", detail: "都是已跑完的回执" },
      ),
    );
    const { container } = render(<AttentionBar store={store} />);
    expect(container.querySelector(".attn-dot")).toBeNull();
    expect(screen.getByText("都是已跑完的回执")).toBeTruthy();

    // 模拟旧壳推送新事件：进入待审批状态
    act(() => {
      store.setSnapshot(makeViewState());
    });
    expect(container.querySelector(".attn-dot")).not.toBeNull();
    expect(screen.getByText("待你处理（2）")).toBeTruthy();
  });

  it("initAttentionBarIsland 幂等挂载且 refresh() 同步最新 store 状态", () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);

    let count = 0;
    let api: ReturnType<typeof initAttentionBarIsland> = null;
    act(() => {
      api = initAttentionBarIsland(mount, {
        getStore: () => ({ items: [] }),
        deriveSummary: () =>
          count === 0
            ? { total: 0, pending: 0, byKind: {}, top: null }
            : {
                total: count,
                pending: count,
                byKind: { approval: count },
                top: { id: "a1", runId: "r1", kind: "approval", label: "审批" },
              },
        formatCopy: (s) => (s.total > 0 ? { title: `待你处理（${s.total}）`, detail: `${s.pending} 条等你决定` } : null),
      });
    });

    expect(api).not.toBeNull();
    expect(mount.querySelector(".attn-bar")).toBeNull();

    // 重复初始化返回同一实例
    let same: ReturnType<typeof initAttentionBarIsland> = null;
    act(() => {
      same = initAttentionBarIsland(mount, {
        deriveSummary: () => ({ total: 0, pending: 0, byKind: {}, top: null }),
        formatCopy: () => null,
      });
    });
    expect(same).toBe(api);

    act(() => {
      count = 3;
      api!.refresh();
    });
    expect(mount.querySelector(".attn-title")?.textContent).toBe("待你处理（3）");
    expect(api!.getTopItem()?.id).toBe("a1");

    act(() => {
      api!.unmount();
    });
    mount.remove();
  });
});
