// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
// @ts-expect-error legacy untyped ESM module providing pure notification reducer
import * as legacyNotifications from "../../../public/features/notifications.js";
import { initNotificationsIsland } from "../islands";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

function setupBellDom() {
  const bell = document.createElement("button");
  bell.id = "notifications-btn";
  const badge = document.createElement("span");
  badge.id = "notifications-badge";
  badge.hidden = true;
  bell.appendChild(badge);
  document.body.appendChild(bell);
  return { bell, badge };
}

describe("NotificationsPanel React 19 Island", () => {
  it("ingest 审批事件后更新铃铛角标、弹出授权提示条，点击条目直达决策坞并标已读", () => {
    const { bell, badge } = setupBellDom();
    const onRevealDock = vi.fn();
    const onOpenConversation = vi.fn();
    const onAnnounce = vi.fn();
    const onOpen = vi.fn();

    const FakeNotification = Object.assign(vi.fn(), {
      permission: "default",
      requestPermission: vi.fn().mockResolvedValue("granted"),
    });

    let api!: ReturnType<typeof initNotificationsIsland>;
    act(() => {
      api = initNotificationsIsland(
        {
          getRuns: () => [{ runId: "r-1", task: "部署生产环境", status: "running", createdAt: 1_000 }],
          getRunTitle: (id) => (id === "r-1" ? "部署生产环境" : null),
          onRevealDock,
          onOpenConversation,
          onAnnounce,
          onOpen,
        },
        legacyNotifications as never,
        {
          doc: document,
          win: window,
          NotificationCtor: FakeNotification as unknown as typeof Notification,
          now: () => 5_000,
        },
      );
    });

    // 推入一条待审批事件
    act(() => {
      api.ingest("r-1", {
        seq: 1,
        source: "main",
        event: { type: "approval_request", toolUseId: "tu-1", name: "bash", input: { command: "rm -rf tmp" } },
      });
    });

    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("1");
    expect(bell.getAttribute("aria-label")).toBe("通知中心，1 项待你决定");
    // 一次性授权提示条应出现
    expect(screen.getByText("开启桌面通知，运行完成或需要你决定时提醒你")).toBeTruthy();

    // 点铃铛打开面板
    act(() => {
      fireEvent.click(bell);
    });
    expect(api.isOpen()).toBe(true);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByText("部署生产环境")).toBeTruthy();

    // 点击审批条目 → 标已读、关面板、直达决策坞
    const itemBtn = document.querySelector<HTMLButtonElement>(".notif-item");
    expect(itemBtn).not.toBeNull();
    act(() => {
      fireEvent.click(itemBtn!);
    });
    expect(onRevealDock).toHaveBeenCalledWith("r-1");
    expect(api.isOpen()).toBe(false);
    expect(badge.hidden).toBe(true);

    act(() => {
      api.unmount();
    });
  });

  it("支持「全部已读」、Esc 关闭与 removeRun 清账", () => {
    const { badge } = setupBellDom();
    const onAnnounce = vi.fn();

    let api!: ReturnType<typeof initNotificationsIsland>;
    act(() => {
      api = initNotificationsIsland(
        {
          getRuns: () => [{ runId: "r-2", task: "重构前端", status: "running", createdAt: 1_000 }],
          getRunTitle: () => "重构前端",
          onAnnounce,
        },
        legacyNotifications as never,
        { doc: document, win: window, NotificationCtor: null, now: () => 5_000 },
      );
    });

    act(() => {
      api.ingest("r-2", {
        seq: 1,
        source: "main",
        event: { type: "approval_request", toolUseId: "tu-2", name: "edit_file", input: {} },
      });
      api.open();
    });

    const markAll = screen.getByRole("button", { name: "全部已读" });
    expect((markAll as HTMLButtonElement).disabled).toBe(false);

    act(() => {
      fireEvent.click(markAll);
    });
    expect((markAll as HTMLButtonElement).disabled).toBe(true);
    expect(badge.hidden).toBe(true);
    expect(onAnnounce).toHaveBeenCalledWith("全部通知已标为已读");

    // Esc 关闭
    act(() => {
      fireEvent.keyDown(document, { key: "Escape" });
    });
    expect(api.isOpen()).toBe(false);

    // removeRun 清账后再次打开显示空态
    act(() => {
      api.removeRun("r-2");
      api.open();
    });
    expect(screen.getByText(/没有待处理项/)).toBeTruthy();

    act(() => {
      api.unmount();
    });
  });
});
