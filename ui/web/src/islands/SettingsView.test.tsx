// @vitest-environment jsdom
import { act, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as humanizeErrorMod from "../../../public/features/humanize-error.js";
// @ts-expect-error legacy JS module without .d.ts
import * as notifMod from "../../../public/features/notifications.js";
// @ts-expect-error legacy JS module without .d.ts
import * as readingModeMod from "../../../public/features/reading-mode.js";
// @ts-expect-error legacy JS module without .d.ts
import * as settingsMod from "../../../public/features/settings.js";
import { initSettingsViewIsland, type SettingsViewIslandApi } from "../islands";
import type { FetchLike, SettingsHost, SettingsLogic } from "./settings/types";

function fakeStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeLogic(): SettingsLogic {
  return {
    ...(settingsMod as unknown as SettingsLogic),
    ...(readingModeMod as unknown as Partial<SettingsLogic>),
    persistPromptChoice: notifMod.persistPromptChoice,
    humanizeHttpFailure: humanizeErrorMod.humanizeHttpFailure,
  };
}

function makeJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe("SettingsView React 19 Island (Phase 3 Wave 1-C)", () => {
  let api: SettingsViewIslandApi | null = null;

  beforeEach(() => {
    document.body.innerHTML = `<div id="main-panel"></div><button id="settings-open-btn" type="button">设置</button>`;
    document.body.className = "";
  });

  afterEach(() => {
    if (api) {
      act(() => {
        api?.unmount();
      });
      api = null;
    }
  });

  it("opens, closes, focuses target section, and triggers onOpenSettings from #settings-open-btn", () => {
    const onOpenSettings = vi.fn();
    const onCloseSettings = vi.fn();
    const onAnnounce = vi.fn();
    const host: SettingsHost = {
      getTheme: () => "dark",
      onOpenSettings,
      onCloseSettings,
      onAnnounce,
    };

    act(() => {
      api = initSettingsViewIsland(host, makeLogic(), {
        storage: fakeStorage(),
        Notification: null,
        fetchImpl: null,
      });
    });

    expect(api!.isOpen()).toBe(false);
    const view = document.getElementById("settings-view") as HTMLElement;
    expect(view.hidden).toBe(true);

    fireEvent.click(document.getElementById("settings-open-btn")!);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    act(() => {
      api!.open("settings-models");
    });
    expect(api!.isOpen()).toBe(true);
    expect(view.hidden).toBe(false);
    expect(document.activeElement?.id).toBe("settings-models");
    expect(onAnnounce).toHaveBeenCalledWith("设置已打开");

    fireEvent.click(view.querySelector(".settings-back")!);
    expect(onCloseSettings).toHaveBeenCalledTimes(1);

    act(() => {
      api!.close();
    });
    expect(api!.isOpen()).toBe(false);
    expect(view.hidden).toBe(true);
  });

  it("switches theme and reading mode with host callbacks and storage persistence", () => {
    const storage = fakeStorage();
    const onSelectTheme = vi.fn();
    const onReadingModeChange = vi.fn();
    const onAnnounce = vi.fn();

    act(() => {
      api = initSettingsViewIsland(
        {
          getTheme: () => "light",
          onSelectTheme,
          onReadingModeChange,
          onAnnounce,
        },
        makeLogic(),
        { storage, Notification: null, fetchImpl: null },
      );
      api!.open();
    });

    const darkRadio = document.querySelector(
      'input[name="settings-theme"][value="dark"]',
    ) as HTMLInputElement;
    fireEvent.click(darkRadio);
    expect(onSelectTheme).toHaveBeenCalledWith("dark");
    expect(onAnnounce).toHaveBeenCalledWith("主题已切换：暖炭");

    const fullRadio = document.querySelector(
      'input[name="settings-reading-mode"][value="full"]',
    ) as HTMLInputElement;
    fireEvent.click(fullRadio);
    expect(onReadingModeChange).toHaveBeenCalledWith("full");
    expect(readingModeMod.readReadingMode(storage)).toBe("full");

    const focusRadio = document.querySelector(
      'input[name="settings-reading-mode"][value="focus"]',
    ) as HTMLInputElement;
    fireEvent.click(focusRadio);
    expect(onReadingModeChange).toHaveBeenCalledWith("focus");
    expect(readingModeMod.readReadingMode(storage)).toBe("focus");
  });

  it("updates composer defaults via ThemedSelect and toggles, syncing legacy auto-approve key", () => {
    const storage = fakeStorage();
    const onApplyComposerDefaults = vi.fn();

    act(() => {
      api = initSettingsViewIsland(
        {
          getHarnessSnapshot: () => ({
            version: "2.0.0",
            workdir: "/repo",
            effortLevels: ["low", "medium", "high"],
          }),
          onApplyComposerDefaults,
        },
        makeLogic(),
        { storage, Notification: null, fetchImpl: null },
      );
      api!.open();
    });

    // Open ThemedSelect for effort and pick "high"
    const effortTrigger = document.getElementById("settings-effort") as HTMLButtonElement;
    fireEvent.click(effortTrigger);
    const highOption = Array.from(document.querySelectorAll('[role="option"]')).find(
      (el) => el.textContent === "高",
    ) as HTMLButtonElement;
    expect(highOption).toBeTruthy();
    fireEvent.click(highOption);
    expect(onApplyComposerDefaults).toHaveBeenCalledWith({ effort: "high" });

    // Toggle verify & autoApprove
    const verify = document.getElementById("settings-verify") as HTMLInputElement;
    fireEvent.click(verify);
    expect(onApplyComposerDefaults).toHaveBeenCalledWith({ verify: true });

    const autoApprove = document.getElementById("settings-auto-approve") as HTMLInputElement;
    fireEvent.click(autoApprove);
    expect(onApplyComposerDefaults).toHaveBeenCalledWith({ autoApprove: true });
    expect(storage.getItem(settingsMod.LEGACY_AUTO_APPROVE_KEY)).toBe("1");
    expect(api!.getSettings().defaults).toEqual({
      effort: "high",
      verify: true,
      autoApprove: true,
    });
  });

  it("toggles notification badge class and requests OS notification permission", async () => {
    const storage = fakeStorage();
    const requestPermission = vi.fn().mockResolvedValue("granted");
    const FakeNotif = {
      permission: "default",
      requestPermission,
    } as unknown as typeof Notification;

    act(() => {
      api = initSettingsViewIsland({}, makeLogic(), {
        storage,
        Notification: FakeNotif,
        fetchImpl: null,
      });
      api!.open();
    });

    const badgeInput = document.getElementById("settings-badge") as HTMLInputElement;
    expect(document.body.classList.contains("settings-badge-off")).toBe(false);
    fireEvent.click(badgeInput);
    expect(document.body.classList.contains("settings-badge-off")).toBe(true);

    const reqBtn = document.getElementById("settings-notify-request") as HTMLButtonElement;
    expect(reqBtn.hidden).toBe(false);
    fireEvent.click(reqBtn);
    expect(requestPermission).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(storage.getItem(notifMod.PROMPT_STORAGE_KEY)).toBe("granted");
    });
  });

  it("loads models, vendors, pricing, MCP catalog, packs, and supports replay onboarding", async () => {
    const onReplayOnboarding = vi.fn();
    const onModelsSaved = vi.fn();
    const onPacksChanged = vi.fn();

    const fetchMock = vi.fn<FetchLike>(async (url, init) => {
      if (url === "/api/models" && (!init?.method || init.method === "GET")) {
        return makeJsonResponse({
          source: "store",
          models: [
            {
              id: "m1",
              label: "Claude Sonnet",
              provider: "anthropic",
              model: "claude-sonnet-4-6",
              baseUrl: "",
              hasApiKey: true,
            },
          ],
          roles: { executor: "m1", planner: null, verifier: null, vision: null },
        });
      }
      if (url === "/api/models" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        return makeJsonResponse({
          source: "store",
          models: body.models.map((m: Record<string, unknown>) => ({
            ...m,
            hasApiKey: Boolean(m.apiKey || m.id === "m1"),
          })),
          roles: body.roles,
        });
      }
      if (url === "/api/vendors") {
        return makeJsonResponse({
          vendors: [
            {
              id: "anthropic",
              label: "Anthropic",
              hint: "Claude 官方",
              envKey: "ANTHROPIC_API_KEY",
              connected: true,
              models: [{ label: "Claude Sonnet", model: "claude-sonnet-4-6", priced: true }],
            },
          ],
        });
      }
      if (url === "/api/pricing") {
        return makeJsonResponse({
          override: false,
          entries: [{ vendorLabel: "Anthropic", model: "claude-sonnet-4-6", inputPer1M: 3, outputPer1M: 15 }],
        });
      }
      if (url === "/api/mcp") {
        return makeJsonResponse({
          path: "mcp.json",
          enabled: true,
          catalog: [
            {
              id: "github",
              title: "GitHub MCP",
              description: "Issues and PRs",
              kind: "mcp",
              availability: "ready",
            },
          ],
          servers: [],
          custom: [],
          skills: [],
          installedCatalogIds: [],
        });
      }
      if (url === "/api/packs") {
        return makeJsonResponse({
          root: "/tmp/packs",
          drafts: [{ name: "stm32-pack", description: "MCU helper" }],
          installed: [],
        });
      }
      if (url === "/api/packs/drafts/stm32-pack/install" && init?.method === "POST") {
        return makeJsonResponse({ ok: true });
      }
      return makeJsonResponse({ ok: true });
    });

    act(() => {
      api = initSettingsViewIsland(
        {
          getHarnessSnapshot: () => ({ version: "1.4.0", workdir: "/workspace/demo" }),
          onReplayOnboarding,
          onModelsSaved,
          onPacksChanged,
        },
        makeLogic(),
        { storage: fakeStorage(), Notification: null, fetchImpl: fetchMock },
      );
      api!.open();
    });

    await waitFor(() => {
      expect(document.getElementById("settings-models-list")?.textContent).toContain("Claude Sonnet");
      expect(document.getElementById("settings-mcp-catalog")?.textContent).toContain("GitHub MCP");
      expect(document.getElementById("settings-packs-drafts")?.textContent).toContain("stm32-pack");
      expect(document.getElementById("settings-pricing-list")?.textContent).toContain("claude-sonnet-4-6");
    });

    // Install draft pack
    const installBtn = document.querySelector('[data-pack-install="stm32-pack"]') as HTMLButtonElement;
    fireEvent.click(installBtn);
    await waitFor(() => {
      expect(onPacksChanged).toHaveBeenCalledTimes(1);
    });

    // About section info & replay onboarding
    expect(document.getElementById("settings-about-version")?.textContent).toBe("1.4.0");
    expect(document.getElementById("settings-about-workdir")?.textContent).toBe("/workspace/demo");
    fireEvent.click(document.getElementById("settings-onboarding-replay")!);
    expect(onReplayOnboarding).toHaveBeenCalledTimes(1);
  });
});
