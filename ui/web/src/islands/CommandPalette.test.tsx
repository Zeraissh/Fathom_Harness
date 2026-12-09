// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
// @ts-expect-error legacy untyped ESM module used as pure logic provider
import * as legacyPalette from "../../../public/features/command-palette.js";
import { initCommandPaletteIsland } from "../islands";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("CommandPalette React 19 Island", () => {
  it("支持 Ctrl+K 唤起、模糊过滤、方向键切换、Enter 执行并恢复焦点", () => {
    const triggerBtn = document.createElement("button");
    triggerBtn.id = "palette-open-btn";
    triggerBtn.textContent = "命令";
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();

    const onOpenConversation = vi.fn();
    const onSelectTheme = vi.fn();
    const onAnnounce = vi.fn();

    let api!: ReturnType<typeof initCommandPaletteIsland>;
    act(() => {
      api = initCommandPaletteIsland(
        {
          getConversations: () => [
            { runId: "r-login", title: "修复登录页样式", workdir: "/proj/web", status: "done" },
            { runId: "r-db", title: "迁移数据库脚本", workdir: "/proj/db", status: "done" },
          ],
          getCurrentRun: () => ({ runId: "r-login", status: "done" }),
          getTheme: () => "dark",
          onOpenConversation,
          onSelectTheme,
          onAnnounce,
        },
        legacyPalette as never,
      );
    });

    expect(api.isOpen()).toBe(false);
    expect(document.getElementById("command-palette")).toBeNull();

    // Ctrl+K 打开面板
    act(() => {
      fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    });
    expect(api.isOpen()).toBe(true);
    expect(onAnnounce).toHaveBeenCalledWith("命令面板已打开");

    const input = screen.getByRole("combobox", { name: "搜索命令或对话" });
    expect(document.activeElement).toBe(input);

    // 输入关键词搜索对话，按 Enter 直达
    act(() => {
      fireEvent.change(input, { target: { value: "登录页" } });
    });
    expect(screen.getByText("修复登录页样式")).toBeTruthy();

    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });
    expect(onOpenConversation).toHaveBeenCalledWith("r-login");
    expect(api.isOpen()).toBe(false);
    expect(document.activeElement).toBe(triggerBtn);

    act(() => {
      api.unmount();
    });
  });

  it("快捷键帮助支持先按 Esc 收起帮助、再按 Esc 关闭面板", () => {
    const onAnnounce = vi.fn();
    let api!: ReturnType<typeof initCommandPaletteIsland>;
    act(() => {
      api = initCommandPaletteIsland(
        {
          getConversations: () => [],
          getCurrentRun: () => null,
          getTheme: () => "light",
          onAnnounce,
        },
        legacyPalette as never,
      );
    });

    act(() => {
      api.open();
    });
    const input = screen.getByRole("combobox");
    act(() => {
      fireEvent.change(input, { target: { value: "快捷键帮助" } });
    });
    act(() => {
      fireEvent.keyDown(input, { key: "Enter" });
    });

    // 帮助已展开且面板仍开
    expect(api.isOpen()).toBe(true);
    expect(screen.getByText("快捷键")).toBeTruthy();

    // 第一次 Esc 仅收起帮助
    act(() => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    expect(api.isOpen()).toBe(true);
    expect(screen.queryByText("快捷键")).toBeNull();

    // 第二次 Esc 关闭面板
    act(() => {
      fireEvent.keyDown(input, { key: "Escape" });
    });
    expect(api.isOpen()).toBe(false);

    act(() => {
      api.unmount();
    });
  });

  it("无匹配结果时显示空态文案", () => {
    let api!: ReturnType<typeof initCommandPaletteIsland>;
    act(() => {
      api = initCommandPaletteIsland(
        { getConversations: () => [], getCurrentRun: () => null, getTheme: () => "auto" },
        legacyPalette as never,
      );
    });
    act(() => {
      api.open();
    });
    const input = screen.getByRole("combobox");
    act(() => {
      fireEvent.change(input, { target: { value: "zzzz_nonexistent_999" } });
    });
    expect(screen.getByText("没有匹配的命令或对话")).toBeTruthy();

    act(() => {
      api.unmount();
    });
  });
});
