import type {
  AttentionBarCopy,
  AttentionSummary,
  NotificationItem,
  NotificationStoreSnapshot,
} from "../../shared/api-types";
import { mountIsland } from "./bridge/mountIsland";
import { createExternalStore } from "./bridge/store";
import { AttentionBar, type AttentionViewState } from "./islands/AttentionBar";
import {
  CommandPalette,
  type CommandPaletteHost,
  type CommandPaletteLogic,
  type CommandPaletteStoreState,
} from "./islands/CommandPalette";

export { createExternalStore, useExternalStore } from "./bridge/store";
export { mountIsland } from "./bridge/mountIsland";
export { AttentionBar, ATTENTION_KIND_ICONS } from "./islands/AttentionBar";
export { CommandPalette } from "./islands/CommandPalette";

export interface AttentionBarHost {
  getStore?: () => NotificationStoreSnapshot | null;
  deriveSummary: (store: NotificationStoreSnapshot) => AttentionSummary;
  formatCopy: (summary: AttentionSummary) => AttentionBarCopy | null;
  onOpenItem?: (item: NotificationItem) => void;
  onOpenPanel?: () => void;
}

export interface AttentionBarIslandApi {
  refresh(): void;
  unmount(): void;
  getTopItem(): NotificationItem | null;
}

const instances = new WeakMap<Element, AttentionBarIslandApi>();

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 聚合条挂载入口。
 * 与旧版 `features/attention-bar.js` 保持同一生命周期契约（幂等 + `refresh()`）。
 */
export function initAttentionBarIsland(
  mount: Element | null,
  host: AttentionBarHost,
): AttentionBarIslandApi | null {
  if (!mount) return null;
  const existing = instances.get(mount);
  if (existing) {
    existing.refresh();
    return existing;
  }

  const computeState = (): AttentionViewState => {
    const raw = host.getStore?.() ?? { items: [], endedRunIds: [] };
    const summary = host.deriveSummary(raw);
    const copy = host.formatCopy(summary);
    return { summary, copy };
  };

  const store = createExternalStore<AttentionViewState>(computeState());
  const mounted = mountIsland(
    mount,
    <AttentionBar
      store={store}
      onOpenItem={host.onOpenItem}
      onOpenPanel={host.onOpenPanel}
    />,
  );

  const api: AttentionBarIslandApi = {
    refresh() {
      store.setSnapshot(computeState());
    },
    unmount() {
      mounted.unmount();
      instances.delete(mount);
    },
    getTopItem() {
      return store.getSnapshot().summary.top;
    },
  };

  instances.set(mount, api);
  return api;
}

export interface CommandPaletteIslandApi {
  open(): void;
  close(): void;
  isOpen(): boolean;
  element: HTMLElement;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 命令面板挂载入口（Phase 3 Wave 1-A）。
 * 与旧版 `features/command-palette.js` 的 `initCommandPalette` 保持完全一致的返回契约，
 * 可直接接入 `registerFloatingPanel`。
 */
export function initCommandPaletteIsland(
  host: CommandPaletteHost,
  logic: CommandPaletteLogic,
  env: { doc?: Document } = {},
): CommandPaletteIslandApi {
  const doc = env.doc ?? document;
  const container = doc.createElement("div");
  container.dataset.islandHost = "command-palette";
  doc.body.appendChild(container);

  const store = createExternalStore<CommandPaletteStoreState>({ open: false, revision: 0 });
  let restoreFocusTo: HTMLElement | null = null;

  const openPalette = () => {
    if (store.getSnapshot().open) return;
    restoreFocusTo = doc.activeElement as HTMLElement | null;
    store.update((prev) => ({ open: true, revision: prev.revision + 1 }));
    host.onAnnounce?.("命令面板已打开");
  };

  const closePalette = () => {
    if (!store.getSnapshot().open) return;
    store.update((prev) => ({ open: false, revision: prev.revision }));
    if (restoreFocusTo && typeof restoreFocusTo.focus === "function") {
      restoreFocusTo.focus();
    }
    restoreFocusTo = null;
  };

  const onDocKeyDown = (event: KeyboardEvent) => {
    if ((event.ctrlKey || event.metaKey) && (event.key === "k" || event.key === "K")) {
      event.preventDefault();
      if (store.getSnapshot().open) closePalette();
      else openPalette();
    }
  };
  doc.addEventListener("keydown", onDocKeyDown);

  const openBtn = doc.getElementById("palette-open-btn");
  const onOpenBtnClick = () => openPalette();
  if (openBtn) {
    openBtn.addEventListener("click", onOpenBtnClick);
  }

  const mounted = mountIsland(
    container,
    <CommandPalette store={store} host={host} logic={logic} onClose={closePalette} />,
  );

  return {
    open: openPalette,
    close: closePalette,
    isOpen: () => store.getSnapshot().open,
    element: container,
    unmount() {
      doc.removeEventListener("keydown", onDocKeyDown);
      if (openBtn) openBtn.removeEventListener("click", onOpenBtnClick);
      mounted.unmount();
      container.remove();
    },
  };
}
