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
import {
  NotificationsPanel,
  type NotifGroupRecord,
  type NotifItemRecord,
  type NotificationsViewState,
} from "./islands/NotificationsPanel";
import {
  CommandCenterView,
  type CommandCenterHost,
  type CommandCenterLogic,
  type CommandCenterStoreState,
} from "./islands/CommandCenterView";
import {
  ChangesPanel,
  type ChangeEntry,
  type ChangesPanelHost,
  type ChangesPanelLogic,
  type ChangesPanelStoreState,
} from "./islands/ChangesPanel";
import {
  ActionDock,
  type ActionDockCallbacks,
  type ActionDockLogic,
  type ActionDockStoreState,
  type PendingHandoffRecord,
  type PendingPlanApproval,
  type PendingQuestionRecord,
  type PlanFace,
} from "./islands/ActionDock";
import {
  StarterGallery,
  type StarterGalleryLogic,
  type StarterGalleryOpts,
  type StarterGalleryStoreState,
} from "./islands/StarterGallery";
import {
  QueueChips,
  type QueueChipsLogic,
  type QueueChipsStoreState,
} from "./islands/QueueChips";
import {
  ConversationStream,
  type ChatStreamItem,
  type ConversationStreamLogic,
  type ConversationStreamStoreState,
} from "./islands/ConversationStream";
import {
  SchedulesView,
  type ScheduleEntry,
  type SchedulePreset,
  type SchedulesViewHost,
  type SchedulesViewLogic,
  type SchedulesViewStoreState,
} from "./islands/SchedulesView";
import {
  GlobalSearchPanel,
  type GlobalSearchHost,
  type GlobalSearchLogic,
  type GlobalSearchStoreState,
  type SearchResponse,
} from "./islands/GlobalSearchPanel";
import {
  MemoryPanel,
  type MemoryBoardStatus,
  type MemoryEntry,
  type MemoryPanelHost,
  type MemoryPanelLogic,
  type MemoryPanelStoreState,
} from "./islands/MemoryPanel";
import {
  FilePreviewPanel,
  type FilePreviewHost,
  type FilePreviewLogic,
  type FilePreviewStoreState,
} from "./islands/FilePreviewPanel";
import {
  FileTree,
  type FileTreeHost,
  type FileTreeLevelCache,
  type FileTreeLogic,
  type FileTreeStoreState,
} from "./islands/FileTree";
import {
  SidebarRunList,
  type SidebarRunListLogic,
  type SidebarRunListState,
} from "./islands/SidebarRunList";
import {
  ArtifactsView,
  type ArtifactCard,
  type ArtifactFilter,
  type ArtifactsViewHost,
  type ArtifactsViewLogic,
  type ArtifactsViewStoreState,
} from "./islands/ArtifactsView";
import {
  WorkspaceGitChipMenu,
  type GitSnapshot,
  type GithubPrReadyState,
  type WorkspaceGitChipHost,
  type WorkspaceGitChipLogic,
  type WorkspaceGitChipStoreState,
} from "./islands/WorkspaceGitChip";
import { SettingsView } from "./islands/settings/SettingsView";
import type {
  FetchLike,
  SettingsData,
  SettingsEnv,
  SettingsHost,
  SettingsLogic,
  SettingsStoreState,
} from "./islands/settings/types";

export { createExternalStore, useExternalStore } from "./bridge/store";
export { mountIsland } from "./bridge/mountIsland";
export { AttentionBar, ATTENTION_KIND_ICONS } from "./islands/AttentionBar";
export { CommandPalette } from "./islands/CommandPalette";
export { NotificationsPanel } from "./islands/NotificationsPanel";
export { SettingsView } from "./islands/settings/SettingsView";
export { CommandCenterView } from "./islands/CommandCenterView";
export { SidebarRunList } from "./islands/SidebarRunList";
export { ChangesPanel } from "./islands/ChangesPanel";
export { FileTree } from "./islands/FileTree";
export { WorkspaceGitChipMenu } from "./islands/WorkspaceGitChip";
export { ArtifactsView } from "./islands/ArtifactsView";
export { FilePreviewPanel } from "./islands/FilePreviewPanel";
export { MemoryPanel } from "./islands/MemoryPanel";
export { GlobalSearchPanel } from "./islands/GlobalSearchPanel";
export { SchedulesView } from "./islands/SchedulesView";
export { ActionDock } from "./islands/ActionDock";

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

export interface NotificationsHost {
  getRuns?: () => Array<{ runId: string; task?: string; status?: string; createdAt?: number; stopReason?: string | null }>;
  getRunTitle?: (runId: string) => string | null;
  getDeliveryFace?: (runId: string, stopReason?: string | null) => unknown;
  onOpenConversation?: (runId: string) => void;
  onRevealDock?: (runId: string) => void;
  onAnnounce?: (msg: string) => void;
  onOpen?: () => void;
}

export interface NotificationsStoreRaw {
  items: NotifItemRecord[];
  endedRunIds?: string[];
  [key: string]: unknown;
}

export interface NotificationsLogic {
  createNotificationStore: () => NotificationsStoreRaw;
  restoreReadState: (storage: Storage | null, store: NotificationsStoreRaw) => NotificationsStoreRaw;
  persistReadState: (storage: Storage | null, store: NotificationsStoreRaw) => void;
  applyReadIds: (store: NotificationsStoreRaw, ids: Set<string>) => NotificationsStoreRaw;
  loadPromptChoice: (storage: Storage | null) => string | null;
  persistPromptChoice: (storage: Storage | null, choice: string) => void;
  decisionUnreadCount: (store: NotificationsStoreRaw) => number;
  groupStoreItems: (store: NotificationsStoreRaw) => NotifGroupRecord[];
  markRead: (store: NotificationsStoreRaw, id: string) => NotificationsStoreRaw;
  markAllRead: (store: NotificationsStoreRaw) => NotificationsStoreRaw;
  applyRunEventToStore: (
    store: NotificationsStoreRaw,
    input: Record<string, unknown>,
  ) => { store: NotificationsStoreRaw; added: NotifItemRecord[] };
  syncRunsToStore: (
    store: NotificationsStoreRaw,
    runs: unknown[],
    now: number,
    getFace: (run: { runId: string; stopReason?: string | null }) => unknown,
  ) => { store: NotificationsStoreRaw; added: NotifItemRecord[] };
  removeRunFromStore: (store: NotificationsStoreRaw, runId: string) => NotificationsStoreRaw;
  shouldSendSystemNotification: (input: Record<string, unknown>) => boolean;
  systemMergeKey: (runId: string, kind: string) => string;
  shouldPromptForPermission: (permission: string | null, promptChoice: string | null) => boolean;
  formatRelTime: (at: number, now: number) => string;
}

export interface NotificationsIslandApi {
  open(): void;
  close(): void;
  isOpen(): boolean;
  element: HTMLElement;
  ingest(runId: string, sseEvent: { seq?: number; source?: string; event?: Record<string, unknown> }): void;
  syncRuns(): void;
  removeRun(runId: string): void;
  getStore(): NotificationsStoreRaw;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 通知中心挂载入口（Phase 3 Wave 1-B）。
 * 复用 `features/notifications.js` 的全部纯 reducer 逻辑与状态账本，零逻辑分叉。
 */
export function initNotificationsIsland(
  host: NotificationsHost,
  logic: NotificationsLogic,
  env: {
    doc?: Document;
    win?: Window;
    storage?: Storage | null;
    NotificationCtor?: typeof Notification | null;
    now?: () => number;
  } = {},
): NotificationsIslandApi {
  const doc = env.doc ?? document;
  const win = env.win ?? window;
  const now = env.now ?? (() => Date.now());
  const storage = env.storage !== undefined ? env.storage : safeLocalStorage(win);
  const winNotif = (win as Window & { Notification?: typeof Notification }).Notification;
  const NotificationCtor =
    env.NotificationCtor !== undefined
      ? env.NotificationCtor
      : typeof winNotif === "function"
        ? winNotif
        : null;

  const bell = doc.getElementById("notifications-btn");
  const badge = doc.getElementById("notifications-badge");

  const container = doc.createElement("div");
  container.dataset.islandHost = "notifications";
  doc.body.appendChild(container);

  let rawStore = logic.restoreReadState(storage, logic.createNotificationStore());
  const readIds = new Set(rawStore.items.filter((i) => i.read).map((i) => i.id));
  const systemSentAt = new Map<string, number>();
  let restoreFocusTo: HTMLElement | null = null;
  let promptChoice = logic.loadPromptChoice(storage);

  const permissionState = (): string | null =>
    NotificationCtor ? String(NotificationCtor.permission ?? "default") : null;

  const titleOf = (item: NotifItemRecord): string =>
    host.getRunTitle?.(item.runId) ?? item.runTitle ?? "";

  const computeView = (open: boolean, promptVisible: boolean): NotificationsViewState => ({
    open,
    promptVisible,
    groups: logic.groupStoreItems(rawStore),
    allRead: rawStore.items.every((i) => Boolean(i.read)),
    nowMs: now(),
  });

  const viewStore = createExternalStore<NotificationsViewState>(computeView(false, false));

  const renderBadge = () => {
    if (!badge) return;
    const n = logic.decisionUnreadCount(rawStore);
    badge.hidden = n === 0;
    badge.textContent = n > 99 ? "99+" : String(n);
    if (bell) {
      bell.setAttribute("aria-label", n > 0 ? `通知中心，${n} 项待你决定` : "通知中心");
    }
  };

  const syncView = (override?: { open?: boolean; promptVisible?: boolean }) => {
    const prev = viewStore.getSnapshot();
    const nextOpen = override?.open ?? prev.open;
    const nextPrompt = override?.promptVisible ?? prev.promptVisible;
    renderBadge();
    viewStore.setSnapshot(computeView(nextOpen, nextPrompt));
  };

  const adoptStore = (next: NotificationsStoreRaw) => {
    rawStore = logic.applyReadIds(next, readIds);
  };

  const closePanel = () => {
    if (!viewStore.getSnapshot().open) return;
    bell?.setAttribute("aria-expanded", "false");
    syncView({ open: false });
    if (restoreFocusTo && typeof restoreFocusTo.focus === "function") restoreFocusTo.focus();
    restoreFocusTo = null;
  };

  const openPanel = () => {
    if (viewStore.getSnapshot().open) return;
    host.onOpen?.();
    restoreFocusTo = doc.activeElement as HTMLElement | null;
    bell?.setAttribute("aria-expanded", "true");
    syncView({ open: true });
  };

  const openItem = (item: NotifItemRecord) => {
    readIds.add(item.id);
    rawStore = logic.markRead(rawStore, item.id);
    logic.persistReadState(storage, rawStore);
    closePanel();
    syncView({ open: false });
    if (item.category === "decision" && typeof host.onRevealDock === "function") {
      host.onRevealDock(item.runId);
    } else {
      host.onOpenConversation?.(item.runId);
    }
    host.onAnnounce?.(`已打开：${titleOf(item) || item.runId}`);
  };

  const markAll = () => {
    for (const i of rawStore.items) readIds.add(i.id);
    rawStore = logic.markAllRead(rawStore);
    logic.persistReadState(storage, rawStore);
    syncView();
    host.onAnnounce?.("全部通知已标为已读");
  };

  const maybeSystemNotify = (item: NotifItemRecord) => {
    if (!NotificationCtor) return;
    const key = logic.systemMergeKey(item.runId, String(item.kind));
    const ok = logic.shouldSendSystemNotification({
      kind: item.kind,
      permission: permissionState(),
      hidden: Boolean(doc.hidden),
      focused: typeof doc.hasFocus === "function" ? doc.hasFocus() : true,
      durationMs: item.durationMs,
      lastSentAt: systemSentAt.get(key) ?? null,
      now: now(),
    });
    if (!ok) return;
    systemSentAt.set(key, now());
    try {
      const n = new NotificationCtor(`${item.label} · ${titleOf(item) || "会话"}`, {
        body: item.detail ?? "",
        tag: key,
      });
      if (n) {
        n.onclick = () => {
          win.focus?.();
          openItem(item);
        };
      }
    } catch {
      /* 权限中途被收走时静默降级 */
    }
  };

  const maybeShowPrompt = () => {
    if (viewStore.getSnapshot().promptVisible) return;
    const hasPending = rawStore.items.some((i) => i.category === "decision");
    if (!hasPending) return;
    if (!logic.shouldPromptForPermission(permissionState(), promptChoice)) return;
    syncView({ promptVisible: true });
  };

  const onAllowPrompt = () => {
    syncView({ promptVisible: false });
    if (!NotificationCtor || typeof NotificationCtor.requestPermission !== "function") return;
    try {
      const done = (result: string) => {
        promptChoice = result === "granted" ? "granted" : "dismissed";
        logic.persistPromptChoice(storage, promptChoice);
      };
      const ret = NotificationCtor.requestPermission(done);
      if (ret && typeof ret.then === "function") void ret.then(done);
    } catch {
      /* 静默降级 */
    }
  };

  const onDismissPrompt = () => {
    promptChoice = "dismissed";
    logic.persistPromptChoice(storage, promptChoice);
    syncView({ promptVisible: false });
  };

  const onBellClick = () => {
    if (viewStore.getSnapshot().open) closePanel();
    else openPanel();
  };
  const onDocKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && viewStore.getSnapshot().open) {
      event.preventDefault();
      closePanel();
    }
  };

  bell?.addEventListener("click", onBellClick);
  doc.addEventListener("keydown", onDocKeyDown);
  renderBadge();

  const mounted = mountIsland(
    container,
    <NotificationsPanel
      store={viewStore}
      titleOf={titleOf}
      formatRelTime={logic.formatRelTime}
      onOpenItem={openItem}
      onMarkAllRead={markAll}
      onClose={closePanel}
      onAllowPrompt={onAllowPrompt}
      onDismissPrompt={onDismissPrompt}
    />,
  );

  return {
    open: openPanel,
    close: closePanel,
    isOpen: () => viewStore.getSnapshot().open,
    element: container,
    ingest(runId, sseEvent) {
      const runTitle = host.getRunTitle?.(runId) ?? "";
      const runs = host.getRuns?.() ?? [];
      const createdAt = runs.find((r) => r.runId === runId)?.createdAt ?? null;
      const beforeSize = rawStore.items.length;
      const event = sseEvent?.event ?? {};
      const stopReason =
        event.type === "run_end" && event.mainStopReason != null
          ? String(event.mainStopReason)
          : null;
      const result = logic.applyRunEventToStore(rawStore, {
        runId,
        runTitle,
        seq: Number(sseEvent?.seq ?? 0),
        source: String(sseEvent?.source ?? "main"),
        event,
        now: now(),
        runCreatedAt: createdAt,
        face: host.getDeliveryFace?.(runId, stopReason) ?? null,
      });
      adoptStore(result.store);
      if (result.added.length === 0) {
        if (beforeSize !== rawStore.items.length) syncView();
        return;
      }
      for (const item of result.added) maybeSystemNotify(item);
      maybeShowPrompt();
      syncView();
    },
    syncRuns() {
      const runs = host.getRuns?.() ?? [];
      const result = logic.syncRunsToStore(rawStore, runs, now(), (run) =>
        host.getDeliveryFace?.(run.runId, run.stopReason) ?? null,
      );
      adoptStore(result.store);
      for (const item of result.added) maybeSystemNotify(item);
      syncView();
    },
    removeRun(runId) {
      rawStore = logic.removeRunFromStore(rawStore, runId);
      syncView();
    },
    getStore: () => rawStore,
    unmount() {
      bell?.removeEventListener("click", onBellClick);
      doc.removeEventListener("keydown", onDocKeyDown);
      mounted.unmount();
      container.remove();
    },
  };
}

export interface SettingsViewIslandApi {
  open(sectionId?: string): void;
  close(): void;
  isOpen(): boolean;
  element: HTMLElement;
  refresh(): void;
  getSettings(): SettingsData;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 设置中心挂载入口（Phase 3 Wave 1-C）。
 * 与旧版 `features/settings.js` 的 `initSettingsView` 保持一致的生命周期与状态契约。
 */
export function initSettingsViewIsland(
  host: SettingsHost,
  logic: SettingsLogic,
  env: SettingsEnv = {},
): SettingsViewIslandApi {
  const doc = env.doc ?? document;
  const win = env.win ?? (doc.defaultView ?? window);
  const storage = env.storage !== undefined ? env.storage : safeLocalStorage(win);
  const winNotif = (win as Window & { Notification?: typeof Notification }).Notification;
  const NotificationCtor =
    env.Notification !== undefined
      ? env.Notification
      : typeof winNotif === "function"
        ? winNotif
        : null;
  const fetcher: FetchLike | null =
    env.fetchImpl !== undefined
      ? env.fetchImpl
      : typeof fetch === "function"
        ? (fetch.bind(globalThis) as FetchLike)
        : null;

  const container = doc.createElement("div");
  container.dataset.islandHost = "settings";
  (doc.getElementById("main-panel") ?? doc.body).appendChild(container);

  const initialSettings = logic.loadSettings(storage);
  const store = createExternalStore<SettingsStoreState>({
    open: false,
    focusSectionId: null,
    revision: 0,
    settings: initialSettings,
  });

  let restoreFocusTo: HTMLElement | null = null;
  let flushDirtyModels: (() => void) | null = null;

  const applyBadgePref = (s: SettingsData) => {
    doc.body?.classList?.toggle("settings-badge-off", !logic.badgeEnabled(s));
  };
  applyBadgePref(initialSettings);

  const persistSettings = (next: SettingsData) => {
    logic.saveSettings(storage, next);
    store.update((prev) => ({ ...prev, settings: next }));
  };

  const openView = (sectionId?: string) => {
    const prev = store.getSnapshot();
    if (prev.open) {
      store.update((cur) => ({
        ...cur,
        focusSectionId: sectionId ?? null,
        revision: cur.revision + 1,
      }));
      return;
    }
    restoreFocusTo = doc.activeElement as HTMLElement | null;
    const latest = logic.loadSettings(storage);
    applyBadgePref(latest);
    store.update((cur) => ({
      open: true,
      focusSectionId: sectionId ?? null,
      revision: cur.revision + 1,
      settings: latest,
    }));
    host.onAnnounce?.("设置已打开");
  };

  const closeView = () => {
    if (!store.getSnapshot().open) return;
    flushDirtyModels?.();
    store.update((cur) => ({ ...cur, open: false, focusSectionId: null }));
    if (
      restoreFocusTo &&
      typeof restoreFocusTo.focus === "function" &&
      doc.contains?.(restoreFocusTo) !== false
    ) {
      restoreFocusTo.focus();
    }
    restoreFocusTo = null;
  };

  const refresh = () => {
    const latest = logic.loadSettings(storage);
    applyBadgePref(latest);
    store.update((cur) => ({
      ...cur,
      settings: latest,
      revision: cur.revision + 1,
    }));
  };

  const openBtn = doc.getElementById("settings-open-btn");
  const onOpenBtnClick = () => host.onOpenSettings?.();
  if (openBtn) {
    openBtn.addEventListener("click", onOpenBtnClick);
  }

  const mounted = mountIsland(
    container,
    <SettingsView
      store={store}
      host={host}
      logic={logic}
      doc={doc}
      win={win}
      storage={storage}
      NotificationCtor={NotificationCtor}
      fetcher={fetcher}
      onPersistSettings={persistSettings}
      onRegisterFlush={(fn) => {
        flushDirtyModels = fn;
      }}
    />,
  );

  return {
    open: openView,
    close: closeView,
    isOpen: () => store.getSnapshot().open,
    element: container,
    refresh,
    getSettings: () => store.getSnapshot().settings,
    unmount() {
      if (openBtn) openBtn.removeEventListener("click", onOpenBtnClick);
      mounted.unmount();
      container.remove();
    },
  };
}

export interface CommandCenterIslandApi {
  open(): void;
  close(): void;
  isOpen(): boolean;
  element: HTMLElement;
  refresh(): void;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 运行指挥中心挂载入口（Phase 3 Wave 2-A）。
 * 复用 `features/command-center.js` 纯函数层，与旧版 `initCommandCenterView` 契约完全一致。
 */
export function initCommandCenterIsland(
  host: CommandCenterHost,
  logic: CommandCenterLogic,
  env: { doc?: Document; win?: Window; now?: () => number; tickMs?: number } = {},
): CommandCenterIslandApi {
  const doc = env.doc ?? document;
  const win = env.win ?? (doc.defaultView ?? window);
  const now = env.now ?? (() => Date.now());
  const tickMs = env.tickMs ?? logic.DEFAULT_TICK_MS ?? 10_000;

  const container = doc.createElement("div");
  container.dataset.islandHost = "command-center";
  (doc.getElementById("main-panel") ?? doc.body).appendChild(container);

  const computeSpend = (nowMs: number) =>
    logic.deriveSpendFace({
      usage: host.getUsageReport?.() ?? null,
      runCost: host.getSelectedRunCost?.() ?? null,
      now: nowMs,
    });

  const computeSnapshot = (open: boolean): CommandCenterStoreState => {
    const nowMs = now();
    const model = logic.deriveBoardModel({
      runs: host.getRuns?.() ?? [],
      getState: (runId) => host.getRunState?.(runId) ?? null,
      decisionItems: host.getDecisionItems?.() ?? [],
      now: nowMs,
    });
    const spend = computeSpend(nowMs);
    logic.paintHomeSpend(doc.getElementById("home-spend"), spend);
    return { open, model, spend, nowMs };
  };

  const store = createExternalStore<CommandCenterStoreState>(computeSnapshot(false));
  let restoreFocusTo: HTMLElement | null = null;
  let timer: number | null = null;

  const startTicker = () => {
    if (timer !== null || tickMs <= 0 || typeof win.setInterval !== "function") return;
    timer = win.setInterval(() => {
      if (store.getSnapshot().open) {
        store.setSnapshot(computeSnapshot(true));
      }
    }, tickMs);
  };

  const stopTicker = () => {
    if (timer === null) return;
    win.clearInterval?.(timer);
    timer = null;
  };

  const openView = () => {
    if (store.getSnapshot().open) return;
    restoreFocusTo = doc.activeElement as HTMLElement | null;
    store.setSnapshot(computeSnapshot(true));
    startTicker();
    host.onAnnounce?.("指挥中心已打开");
  };

  const closeView = () => {
    if (!store.getSnapshot().open) return;
    stopTicker();
    store.update((prev) => ({ ...prev, open: false }));
    if (
      restoreFocusTo &&
      typeof restoreFocusTo.focus === "function" &&
      doc.contains?.(restoreFocusTo) !== false
    ) {
      restoreFocusTo.focus();
    }
    restoreFocusTo = null;
  };

  const refresh = () => {
    if (store.getSnapshot().open) {
      store.setSnapshot(computeSnapshot(true));
    } else {
      logic.paintHomeSpend(doc.getElementById("home-spend"), computeSpend(now()));
    }
  };

  const openBtn = doc.getElementById("board-open-btn");
  const onOpenBtnClick = () => host.onOpenBoard?.();
  if (openBtn) {
    openBtn.addEventListener("click", onOpenBtnClick);
  }

  const mounted = mountIsland(
    container,
    <CommandCenterView store={store} host={host} logic={logic} />,
  );

  return {
    open: openView,
    close: closeView,
    isOpen: () => store.getSnapshot().open,
    element: container,
    refresh,
    unmount() {
      stopTicker();
      if (openBtn) openBtn.removeEventListener("click", onOpenBtnClick);
      mounted.unmount();
      container.remove();
    },
  };
}

export interface SidebarRunListIslandApi {
  render(next: SidebarRunListState): void;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 侧栏会话列表挂载入口（Phase 3 Wave 2-B）。
 * 复用 `app.js` 的 `groupRunsByWorkdir` / `runItemStateFace` / `resolveDisplayedTitle` 纯函数层，
 * 并在每次渲染时同步移除挂载宿主上的 `role="listbox"`，确保无障碍树零违规。
 */
export function initSidebarRunListIsland(
  mountEl: HTMLElement | null,
  logic: SidebarRunListLogic,
): SidebarRunListIslandApi | null {
  if (!mountEl) return null;
  mountEl.removeAttribute("role");
  mountEl.removeAttribute("aria-label");

  const store = createExternalStore<SidebarRunListState>({
    runs: [],
    selectedRunId: null,
    metaMap: null,
    collapsed: new Set(),
    projects: [],
    onSelect: () => {},
  });

  const mounted = mountIsland(mountEl, <SidebarRunList store={store} logic={logic} />);

  return {
    render(next: SidebarRunListState) {
      mountEl.removeAttribute("role");
      mountEl.removeAttribute("aria-label");
      store.setSnapshot(next);
    },
    unmount() {
      mounted.unmount();
    },
  };
}

export interface ChangesPanelIslandApi {
  element: HTMLElement;
  mount(container: Element | null): void;
  setRun(nextRunId: string | null, runWorkdir?: string | null): void;
  setKnownWrites(files: Array<{ path?: string; writes?: number } | string> | null | undefined): void;
  refresh(): Promise<void>;
  reveal(): boolean;
  isGitRepo(): boolean;
  getState(): {
    runId: string | null;
    status: string;
    error: string;
    changes: ChangeEntry[];
    expandedPath: string | null;
  };
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 变更审查分区挂载入口（Phase 3 Wave 3-A）。
 * 与旧版 `features/changes-panel.js` 的 `initChangesPanel` 保持一致的 re-parent `mount(railBody)` 契约。
 */
export function initChangesPanelIsland(
  host: ChangesPanelHost,
  logic: ChangesPanelLogic,
  env: { doc?: Document; fetchFn?: FetchLike; now?: () => number } = {},
): ChangesPanelIslandApi {
  const doc = env.doc ?? document;
  const fetchFn: FetchLike = env.fetchFn ?? ((input, init) => fetch(input, init));
  const now = env.now ?? (() => Date.now());

  const container = doc.createElement("div");
  container.dataset.islandHost = "changes-panel";

  let claimedWorkdir: string | null = null;
  let gitRepo = false;
  let listSeq = 0;
  let previewSeq = 0;

  const store = createExternalStore<ChangesPanelStoreState>({
    runId: null,
    status: "idle",
    error: "",
    changes: [],
    knownWrites: [],
    expandedPath: null,
    preview: null,
    open: true,
    flashRev: 0,
    nowMs: now(),
  });

  const fillPreview = async (entry: ChangeEntry) => {
    const runId = store.getSnapshot().runId;
    if (!runId) return;
    const seq = ++previewSeq;
    store.update((cur) => ({
      ...cur,
      preview: { status: "loading", text: "", truncated: false, error: "" },
    }));
    let response: Response;
    try {
      response = await fetchFn(
        `/api/runs/${encodeURIComponent(runId)}/artifact?path=${encodeURIComponent(entry.path)}`,
      );
    } catch {
      if (seq !== previewSeq) return;
      store.update((cur) => ({
        ...cur,
        preview: { status: "error", text: "", truncated: false, error: logic.CHANGES_COPY.previewNetworkError },
      }));
      return;
    }
    if (seq !== previewSeq) return;
    if (!response.ok) {
      store.update((cur) => ({
        ...cur,
        preview: {
          status: "error",
          text: "",
          truncated: false,
          error: logic.CHANGES_COPY.previewError(response.status),
        },
      }));
      return;
    }
    const text = await response.text().catch(() => null);
    if (seq !== previewSeq) return;
    if (text === null) {
      store.update((cur) => ({
        ...cur,
        preview: { status: "error", text: "", truncated: false, error: logic.CHANGES_COPY.previewNetworkError },
      }));
      return;
    }
    const cut = logic.firstLines(text);
    store.update((cur) => ({
      ...cur,
      preview: { status: "ready", text: cut.text, truncated: cut.truncated, error: "" },
    }));
  };

  const load = async () => {
    const runId = store.getSnapshot().runId;
    if (!runId) return;
    const seq = ++listSeq;
    store.update((cur) => ({ ...cur, status: "loading", error: "", nowMs: now() }));
    const query = claimedWorkdir ? `?workdir=${encodeURIComponent(claimedWorkdir)}` : "";
    let response: Response;
    try {
      response = await fetchFn(`/api/runs/${encodeURIComponent(runId)}/changes${query}`);
    } catch {
      if (seq !== listSeq) return;
      store.update((cur) => ({ ...cur, status: "error", error: logic.CHANGES_COPY.listNetworkError }));
      return;
    }
    if (seq !== listSeq) return;
    if (!response.ok) {
      let errMsg = logic.CHANGES_COPY.listError(response.status);
      if (response.status === 404) {
        errMsg = logic.CHANGES_COPY.runGone;
      } else if (response.status === 400) {
        const body = await response.json().catch(() => null);
        if (typeof body?.error === "string" && body.error) errMsg = body.error;
      }
      store.update((cur) => ({ ...cur, status: "error", error: errMsg }));
      return;
    }
    const payload = logic.normalizeChanges(await response.json().catch(() => null));
    gitRepo = payload.git;
    const curExpanded = store.getSnapshot().expandedPath;
    const stillExpanded =
      curExpanded && payload.changes.some((c) => c.path === curExpanded) ? curExpanded : null;
    store.update((cur) => ({
      ...cur,
      status: "ready",
      error: "",
      changes: payload.changes,
      expandedPath: stillExpanded,
      preview: stillExpanded ? cur.preview : null,
      nowMs: now(),
    }));
    if (stillExpanded) {
      const entry = payload.changes.find((c) => c.path === stillExpanded);
      if (entry) void fillPreview(entry);
    }
  };

  const handleTogglePreview = (entry: ChangeEntry) => {
    const prevExpanded = store.getSnapshot().expandedPath;
    const nextExpanded = prevExpanded === entry.path ? null : entry.path;
    store.update((cur) => ({
      ...cur,
      expandedPath: nextExpanded,
      preview: nextExpanded ? { status: "loading", text: "", truncated: false, error: "" } : null,
    }));
    if (nextExpanded) void fillPreview(entry);
  };

  const mounted = mountIsland(
    container,
    <ChangesPanel
      store={store}
      host={host}
      logic={logic}
      onToggleOpen={(nextOpen) => store.update((cur) => ({ ...cur, open: nextOpen }))}
      onTogglePreview={handleTogglePreview}
    />,
  );

  return {
    element: container,
    mount(target: Element | null) {
      if (target && container.parentElement !== target) target.appendChild(container);
    },
    setRun(nextRunId: string | null, runWorkdir?: string | null) {
      const id = nextRunId || null;
      const wd = String(runWorkdir ?? "").trim() || null;
      if (id === store.getSnapshot().runId && wd === claimedWorkdir) return;
      claimedWorkdir = wd;
      gitRepo = false;
      store.update((cur) => ({
        ...cur,
        runId: id,
        status: "idle",
        error: "",
        changes: [],
        knownWrites: [],
        expandedPath: null,
        preview: null,
        nowMs: now(),
      }));
      if (id) void load();
    },
    setKnownWrites(files) {
      const next: ChangeEntry[] = [];
      for (const f of files ?? []) {
        const path = typeof f === "string" ? f : String(f?.path ?? "").trim();
        if (!path) continue;
        next.push({
          path,
          ops: ["write"],
          count:
            typeof f === "object" && f && Number.isFinite(Number(f.writes)) ? Number(f.writes) : 1,
          lastAt: null,
          outOfScope: false,
          exists: true,
          sizeBytes: null,
          mtimeMs: null,
          git: null,
        });
      }
      store.update((cur) => ({ ...cur, knownWrites: next }));
    },
    refresh: () => load(),
    reveal() {
      if (!store.getSnapshot().runId) return false;
      store.update((cur) => ({ ...cur, open: true, flashRev: cur.flashRev + 1 }));
      const section = container.querySelector("details");
      section?.scrollIntoView?.({ block: "nearest" });
      host.onAnnounce?.("已定位到本次运行的变更列表");
      return true;
    },
    isGitRepo: () => gitRepo,
    getState() {
      const s = store.getSnapshot();
      return {
        runId: s.runId,
        status: s.status,
        error: s.error,
        changes: s.changes,
        expandedPath: s.expandedPath,
      };
    },
    unmount() {
      mounted.unmount();
      container.remove();
    },
  };
}

export interface FileTreeIslandApi {
  reload(): Promise<void>;
  expand(relative: string): Promise<void>;
  setCollapsed(next: boolean): boolean;
  isCollapsed(): boolean;
  element: HTMLElement;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 工作区文件树挂载入口（Phase 3 Wave 3-B）。
 * 复用 `features/file-tree.js` 全部纯函数层（噪音目录降噪折叠、展开态跨会话记忆、目录切换竞态保护）。
 */
export function initFileTreeIsland(
  host: FileTreeHost,
  logic: FileTreeLogic,
  env: {
    doc?: Document;
    win?: Window;
    fetch?: FetchLike | null;
    storage?: Storage | null;
    collapsed?: boolean;
  } = {},
): FileTreeIslandApi | null {
  const mount = host.mount;
  if (!mount) return null;

  const win = env.win ?? (mount.ownerDocument?.defaultView ?? window);
  const fetchImpl: FetchLike | null =
    env.fetch !== undefined
      ? env.fetch
      : typeof fetch === "function"
        ? (fetch.bind(globalThis) as FetchLike)
        : null;
  const storage = env.storage !== undefined ? env.storage : safeLocalStorage(win);

  mount.classList.add("files-rail", "workspace-file-tree");

  const cache = new Map<string, FileTreeLevelCache>();
  const loading = new Set<string>();
  const expandedGroups = new Set<string>();
  let expanded = new Set<string>();
  let lastWorkdir = "";
  let rootError = "";
  let loadToken = 0;
  let collapsed =
    env.collapsed !== undefined ? Boolean(env.collapsed) : logic.readFilesRailCollapsed(storage);

  const workdirNow = () => String(host.getWorkdir?.() ?? "").trim();

  const persistExpanded = () => {
    logic.writeTreeExpanded(storage, workdirNow(), [...expanded]);
  };

  const syncCollapsedClass = () => {
    mount.classList.toggle("files-rail--collapsed", collapsed);
  };
  syncCollapsedClass();

  const buildSnapshot = (rev: number): FileTreeStoreState => ({
    workdir: workdirNow(),
    contextReady: host.isContextReady?.() !== false,
    collapsed,
    rootError,
    cache: new Map(cache),
    loading: new Set(loading),
    expanded: new Set(expanded),
    expandedGroups: new Set(expandedGroups),
    revision: rev,
  });

  const store = createExternalStore<FileTreeStoreState>(buildSnapshot(0));

  const notifyAndSync = () => {
    const wd = workdirNow();
    store.update((prev) => buildSnapshot(prev.revision + 1));
    if (!wd || rootError) {
      host.onEntriesChanged?.(null);
    } else {
      const rootCache = cache.get("");
      host.onEntriesChanged?.(rootCache ? rootCache.entries.length : null);
      // Kick lazy fetch for persisted expanded dirs whose cache isn't loaded yet
      if (rootCache) {
        for (const rel of expanded) {
          if (rel && !cache.has(rel) && !loading.has(rel)) {
            void loadDir(rel);
          }
        }
      }
    }
  };

  const loadDir = async (dir: string) => {
    const wd = workdirNow();
    const key = String(dir ?? "").replace(/\\/g, "/");
    if (key !== "" && loading.has(key)) return;
    if (!wd || !fetchImpl) {
      if (key === "") {
        rootError = "";
        notifyAndSync();
      }
      return;
    }
    const token = ++loadToken;
    loading.add(key);
    if (key === "") {
      rootError = "";
      notifyAndSync();
    }
    try {
      const res = await fetchImpl(logic.buildWorkspaceTreeUrl(wd, key));
      if (workdirNow() !== wd) return;
      if (token !== loadToken && key === "") return;
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const message = logic.humanizeTreeFailure(res.status, body?.error);
        if (key === "") rootError = message;
        else cache.set(key, { entries: [], notices: [{ notice: message, relative: key }] });
        return;
      }
      const parsed = await res.json().catch(() => null);
      cache.set(key, logic.splitTreeEntries(parsed?.files));
      if (key === "") rootError = "";
    } catch {
      const message = logic.FILE_TREE_COPY.network;
      if (key === "") rootError = message;
      else cache.set(key, { entries: [], notices: [{ notice: message, relative: key }] });
    } finally {
      loading.delete(key);
      notifyAndSync();
    }
  };

  const toggleDir = async (relative: string) => {
    const key = String(relative ?? "").replace(/\\/g, "/");
    if (!key) return;
    if (expanded.has(key)) {
      expanded.delete(key);
      persistExpanded();
      notifyAndSync();
      return;
    }
    expanded.add(key);
    persistExpanded();
    if (!cache.has(key)) await loadDir(key);
    else notifyAndSync();
  };

  const setCollapsed = (next: boolean) => {
    const target = Boolean(next);
    if (collapsed !== target) {
      collapsed = target;
      logic.writeFilesRailCollapsed(storage, collapsed);
    }
    syncCollapsedClass();
    store.update((prev) => buildSnapshot(prev.revision + 1));
    return collapsed;
  };

  const expandTopLevel = async () => {
    const root = cache.get("");
    if (!root) return;
    const dirs = root.entries.filter((e) => e.kind === "directory");
    for (const d of dirs) expanded.add(d.relative);
    persistExpanded();
    notifyAndSync();
    await Promise.all(dirs.map((d) => (cache.has(d.relative) ? null : loadDir(d.relative))));
  };

  const collapseAll = () => {
    expanded = new Set();
    expandedGroups.clear();
    persistExpanded();
    notifyAndSync();
  };

  const toggleGroup = (gKey: string) => {
    if (expandedGroups.has(gKey)) expandedGroups.delete(gKey);
    else expandedGroups.add(gKey);
    notifyAndSync();
  };

  const reload = async () => {
    const wd = workdirNow();
    if (wd !== lastWorkdir) {
      cache.clear();
      expanded = new Set(logic.readTreeExpanded(storage)[wd] ?? []);
      lastWorkdir = wd;
    }
    rootError = "";
    cache.delete("");
    await loadDir("");
  };

  const mounted = mountIsland(
    mount,
    <FileTree
      store={store}
      host={host}
      logic={logic}
      onToggleCollapsed={() => setCollapsed(!collapsed)}
      onExpandTopLevel={() => void expandTopLevel()}
      onCollapseAll={collapseAll}
      onToggleDir={(rel) => void toggleDir(rel)}
      onToggleGroup={toggleGroup}
    />,
  );

  return {
    reload,
    expand: toggleDir,
    setCollapsed,
    isCollapsed: () => collapsed,
    element: mount,
    unmount() {
      mounted.unmount();
    },
  };
}

export interface WorkspaceGitChipIslandApi {
  paint(): GitSnapshot;
  refresh(): Promise<GitSnapshot>;
  checkout(branch: string, dirtyAction?: "stash" | "discard"): Promise<void>;
  close(): void;
  submitPr(fields: { title?: string; body?: string }): Promise<{ url: string } | null>;
  refreshPrReady(): Promise<GithubPrReadyState | null>;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 分支与 GitHub PR 芯片挂载入口（Phase 3 Wave 3-C）。
 * 复用 `features/workspace-git.js` 与 `features/github-pr.js` 纯函数层，保持 2s TTL + 在飞去重与 PR 表单契约。
 */
export function initWorkspaceGitChipIsland(
  root: HTMLElement | null,
  hooks: WorkspaceGitChipHost,
  logic: WorkspaceGitChipLogic,
  env: { doc?: Document } = {},
): WorkspaceGitChipIslandApi | null {
  if (!root) return null;
  const doc = env.doc ?? root.ownerDocument ?? document;
  const fetchFn: FetchLike = hooks.fetch ?? ((input, init) => fetch(input, init));
  const trigger =
    hooks.trigger ?? (root.querySelector("#workspace-git-trigger") as HTMLButtonElement | null);
  const menu = hooks.menu ?? (root.querySelector("#workspace-git-menu") as HTMLElement | null);
  const triggerText =
    hooks.triggerText ??
    (root.querySelector("#workspace-git-trigger-text") as HTMLElement | null) ??
    (root.querySelector(".wd-trigger-text") as HTMLElement | null);
  if (!trigger || !menu) return null;

  const REFRESH_TTL_MS = 2000;
  let lastWorkdir = "";
  let lastFetchAt = 0;
  let inflight: { workdir: string; promise: Promise<GitSnapshot> } | null = null;

  const store = createExternalStore<WorkspaceGitChipStoreState>({
    open: false,
    snapshot: { present: false },
    mcp: hooks.getMcp?.() ?? null,
    busy: false,
    pendingDirty: null,
    prReady: null,
    prBusy: false,
    prError: "",
    prUrl: "",
    prTitle: "",
    prBody: "",
  });

  const syncChrome = (): GitSnapshot => {
    const cur = store.getSnapshot();
    const present = cur.snapshot.present === true;
    root.hidden = !present;
    if (!present) {
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      return cur.snapshot;
    }
    if (triggerText) triggerText.textContent = logic.formatGitTriggerLabel(cur.snapshot);
    trigger.title = logic.formatGitTitle(cur.snapshot);
    trigger.disabled = cur.busy;
    menu.hidden = !cur.open;
    trigger.setAttribute("aria-expanded", cur.open ? "true" : "false");
    return cur.snapshot;
  };

  const closeMenu = () => {
    const cur = store.getSnapshot();
    if (!cur.open && !cur.pendingDirty) return;
    store.update((prev) => ({ ...prev, open: false, pendingDirty: null }));
    syncChrome();
  };

  const paint = (): GitSnapshot => {
    store.update((prev) => ({ ...prev, mcp: hooks.getMcp?.() ?? null }));
    return syncChrome();
  };

  const refresh = async (): Promise<GitSnapshot> => {
    const workdir = hooks.getWorkdir?.();
    if (!workdir) {
      store.update((prev) => ({ ...prev, open: false, snapshot: { present: false } }));
      return syncChrome();
    }
    if (workdir === lastWorkdir && Date.now() - lastFetchAt < REFRESH_TTL_MS) {
      return store.getSnapshot().snapshot;
    }
    if (inflight && inflight.workdir === workdir) return inflight.promise;
    const promise = (async () => {
      let nextSnap: GitSnapshot = { present: false };
      try {
        const res = await fetchFn(`/api/workspace/git?workdir=${encodeURIComponent(workdir)}`);
        nextSnap = res.ok ? ((await res.json()) as GitSnapshot) : { present: false };
      } catch {
        nextSnap = { present: false };
      }
      lastWorkdir = workdir;
      lastFetchAt = Date.now();
      store.update((prev) => ({
        ...prev,
        snapshot: nextSnap,
        mcp: hooks.getMcp?.() ?? null,
        prReady: null,
        prUrl: "",
        prError: "",
      }));
      return syncChrome();
    })().finally(() => {
      if (inflight && inflight.promise === promise) inflight = null;
    });
    inflight = { workdir, promise };
    return promise;
  };

  const refreshPrReady = async (): Promise<GithubPrReadyState | null> => {
    const workdir = hooks.getWorkdir?.();
    const snap = store.getSnapshot().snapshot;
    if (!workdir || snap.github?.owner == null) {
      store.update((prev) => ({ ...prev, prReady: null }));
      return null;
    }
    let nextReady: GithubPrReadyState;
    try {
      const res = await fetchFn(logic.githubPrReadyUrl(workdir));
      const data = await res.json().catch(() => ({}));
      nextReady = res.ok
        ? (data as GithubPrReadyState)
        : { ready: false, error: data.error || logic.GITHUB_PR_COPY.readyError(res.status) };
    } catch {
      nextReady = { ready: false, error: logic.GITHUB_PR_COPY.networkError };
    }
    store.update((prev) => ({ ...prev, prReady: nextReady }));
    return nextReady;
  };

  const submitPr = async (fields: { title?: string; body?: string }): Promise<{ url: string } | null> => {
    const workdir = hooks.getWorkdir?.();
    const cur = store.getSnapshot();
    if (!workdir || cur.prBusy) return null;
    const title = fields.title ?? "";
    const body = fields.body ?? "";
    store.update((prev) => ({
      ...prev,
      prBusy: true,
      prError: "",
      prTitle: title,
      prBody: body,
    }));
    try {
      const res = await fetchFn(logic.GITHUB_PR_API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          logic.buildCreatePrPayload(workdir, {
            title,
            body,
            base: cur.prReady?.base,
            head: cur.prReady?.head,
          }),
        ),
      });
      const data = await res.json().catch(() => ({}));
      const url = logic.prUrlFromResponse(data);
      if (!res.ok || !url) {
        const errMsg = data.error || logic.GITHUB_PR_COPY.createError(res.status);
        store.update((prev) => ({ ...prev, prError: errMsg }));
        hooks.onAnnounce?.(errMsg);
        return null;
      }
      store.update((prev) => ({ ...prev, prUrl: url, prError: "" }));
      hooks.onAnnounce?.(url);
      return { url };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : logic.GITHUB_PR_COPY.networkError;
      store.update((prev) => ({ ...prev, prError: errMsg }));
      hooks.onAnnounce?.(errMsg);
      return null;
    } finally {
      store.update((prev) => ({ ...prev, prBusy: false }));
    }
  };

  const checkout = async (branch: string, dirtyAction?: "stash" | "discard"): Promise<void> => {
    const workdir = hooks.getWorkdir?.();
    const name = String(branch ?? "").trim();
    if (!workdir || !name || store.getSnapshot().busy) return;
    store.update((prev) => ({ ...prev, busy: true }));
    syncChrome();
    try {
      const res = await fetchFn("/api/workspace/git/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workdir,
          branch: name,
          ...(dirtyAction ? { dirtyAction } : {}),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (body.code === "dirty_worktree") {
          store.update((prev) => ({ ...prev, pendingDirty: { branch: name } }));
          return;
        }
        store.update((prev) => ({ ...prev, pendingDirty: null }));
        hooks.onAnnounce?.(body.error || `无法切换到 ${name}`);
        return;
      }
      store.update((prev) => ({
        ...prev,
        pendingDirty: null,
        open: false,
        snapshot: body as GitSnapshot,
      }));
      hooks.onAnnounce?.(logic.formatGitTriggerLabel(body as GitSnapshot) || name);
    } catch (err) {
      store.update((prev) => ({ ...prev, pendingDirty: null }));
      hooks.onAnnounce?.(err instanceof Error ? err.message : String(err));
    } finally {
      store.update((prev) => ({ ...prev, busy: false }));
      syncChrome();
    }
  };

  const onTriggerClick = (event: MouseEvent) => {
    event.preventDefault();
    if (trigger.disabled || root.hidden) return;
    if (!store.getSnapshot().open) {
      store.update((prev) => ({ ...prev, open: true, pendingDirty: null, mcp: hooks.getMcp?.() ?? null }));
      syncChrome();
      void refreshPrReady();
    } else {
      closeMenu();
    }
  };

  const onDocMouseDown = (event: MouseEvent) => {
    if (!store.getSnapshot().open) return;
    const t = event.target;
    if (t instanceof Node && root.contains(t)) return;
    closeMenu();
  };

  const onDocKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !store.getSnapshot().open) return;
    event.preventDefault();
    closeMenu();
    if (typeof trigger.focus === "function") trigger.focus();
  };

  trigger.addEventListener("click", onTriggerClick);
  doc.addEventListener("mousedown", onDocMouseDown);
  doc.addEventListener("keydown", onDocKeyDown);

  const mounted = mountIsland(
    menu,
    <WorkspaceGitChipMenu
      store={store}
      logic={logic}
      onCheckout={(b, action) => void checkout(b, action)}
      onCancelDirty={() => store.update((prev) => ({ ...prev, pendingDirty: null }))}
      onSubmitPr={(fields) => void submitPr(fields)}
    />,
  );
  syncChrome();

  return {
    paint,
    refresh,
    checkout,
    close: closeMenu,
    submitPr,
    refreshPrReady,
    unmount() {
      trigger.removeEventListener("click", onTriggerClick);
      doc.removeEventListener("mousedown", onDocMouseDown);
      doc.removeEventListener("keydown", onDocKeyDown);
      mounted.unmount();
    },
  };
}

export interface ArtifactsViewIslandApi {
  open(nextFilter?: ArtifactFilter): void;
  close(): void;
  isOpen(): boolean;
  element: HTMLElement;
  refresh(): Promise<void>;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 产物画廊挂载入口（Phase 3 Wave 4-A）。
 * 复用 `features/artifacts.js` 纯函数层，与旧版 `initArtifactsView` 保持一致的路由与刷新契约。
 */
export function initArtifactsViewIsland(
  host: ArtifactsViewHost,
  logic: ArtifactsViewLogic,
  env: { doc?: Document; fetchFn?: FetchLike } = {},
): ArtifactsViewIslandApi {
  const doc = env.doc ?? document;
  const fetchFn: FetchLike = env.fetchFn ?? ((input, init) => fetch(input, init));

  const container = doc.createElement("div");
  container.dataset.islandHost = "artifacts";
  (doc.getElementById("main-panel") ?? doc.body).appendChild(container);

  const store = createExternalStore<ArtifactsViewStoreState>({
    open: false,
    filter: {},
    cards: [],
    loaded: false,
  });

  let restoreFocusTo: HTMLElement | null = null;
  let loadSeq = 0;

  const reload = async (): Promise<void> => {
    const seq = ++loadSeq;
    const url = logic.artifactsQuery(store.getSnapshot().filter);
    try {
      const res = await fetchFn(url);
      const data = await res.json().catch(() => null);
      if (seq !== loadSeq) return;
      const status = typeof res.status === "number" ? res.status : 200;
      if (status !== 200) {
        host.onAnnounce?.(
          logic.humanizeHttpFailure(status, data?.error ?? "产物列表没加载出来"),
        );
        store.update((prev) => ({ ...prev, cards: [], loaded: true }));
        return;
      }
      const nextCards = Array.isArray(data?.artifacts) ? (data.artifacts as ArtifactCard[]) : [];
      store.update((prev) => ({ ...prev, cards: nextCards, loaded: true }));
    } catch (err) {
      if (seq !== loadSeq) return;
      host.onAnnounce?.(
        `加载产物失败：${err instanceof Error ? err.message : String(err)}`,
      );
      store.update((prev) => ({ ...prev, cards: [], loaded: true }));
    }
  };

  const openView = (nextFilter?: ArtifactFilter) => {
    const filter =
      nextFilter && typeof nextFilter === "object" ? nextFilter : (host.getFilter?.() ?? {});
    restoreFocusTo = doc.activeElement as HTMLElement | null;
    store.update((prev) => ({ ...prev, open: true, filter, loaded: false }));
    void reload();
    host.onAnnounce?.("产物已打开");
  };

  const closeView = () => {
    if (!store.getSnapshot().open) return;
    store.update((prev) => ({ ...prev, open: false, loaded: false }));
    if (
      restoreFocusTo &&
      typeof restoreFocusTo.focus === "function" &&
      doc.contains?.(restoreFocusTo) !== false
    ) {
      restoreFocusTo.focus();
    }
    restoreFocusTo = null;
  };

  const openBtn = doc.getElementById("artifacts-open-btn");
  const onOpenBtnClick = () => host.onOpenArtifacts?.();
  if (openBtn) {
    openBtn.addEventListener("click", onOpenBtnClick);
  }

  const mounted = mountIsland(
    container,
    <ArtifactsView store={store} host={host} logic={logic} />,
  );

  return {
    open: openView,
    close: closeView,
    isOpen: () => store.getSnapshot().open,
    element: container,
    refresh: reload,
    unmount() {
      if (openBtn) openBtn.removeEventListener("click", onOpenBtnClick);
      mounted.unmount();
      container.remove();
    },
  };
}

export interface FilePreviewIslandApi {
  open(opts: { path: string; url: string }): boolean;
  close(): void;
  isOpen(): boolean;
  isCollapsed(): boolean;
  isExpanded(): boolean;
  setExpanded(next: boolean): void;
  element: HTMLElement;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 文件预览停靠面板挂载入口（Phase 3 Wave 4-B）。
 * 复用 `features/artifact-canvas.js` 的 `renderPreviewBody` 沙箱与多格式渲染纪律，
 * 支持 Esc 两级（放大→还原→关闭）、右列 `preview:open`/`preview:content` 联动与焦点恢复。
 */
export function initFilePreviewIsland(
  host: FilePreviewHost,
  logic: FilePreviewLogic,
  env: { doc?: Document; win?: Window; fetch?: FetchLike | null; isNarrow?: () => boolean } = {},
): FilePreviewIslandApi {
  const doc = env.doc ?? document;
  const win = env.win ?? (doc.defaultView ?? window);
  const fetchImpl: FetchLike | null =
    env.fetch !== undefined
      ? env.fetch
      : typeof fetch === "function"
        ? (fetch.bind(globalThis) as FetchLike)
        : null;
  const isNarrow =
    typeof env.isNarrow === "function"
      ? env.isNarrow
      : () => Boolean(win.matchMedia?.("(max-width: 900px)")?.matches);

  const container = doc.createElement("div");
  container.dataset.islandHost = "file-preview";
  // 维持 #right-rail-preview 子节点可见性契约：railPreviewHasContent() 按直接子元素 !el.hidden 判定。
  // 关闭态必须 hidden=true，否则窄/中屏初始化会被误判为预览已打开，从而拉起 #right-rail-scrim 遮罩。
  container.hidden = true;
  const slot =
    doc.getElementById("right-rail-preview") ??
    doc.getElementById("right-rail") ??
    doc.getElementById("center-row") ??
    doc.getElementById("main-panel") ??
    doc.body;
  slot.appendChild(container);

  const railHosted = () => container.parentElement?.id === "right-rail-preview";

  const dispatchRailEvent = (name: string) => {
    if (railHosted() && typeof CustomEvent === "function") {
      container.dispatchEvent(new CustomEvent(name, { bubbles: true }));
    }
  };

  let renderToken = 0;
  let restoreFocusTo: HTMLElement | null = null;

  const store = createExternalStore<FilePreviewStoreState>({
    open: false,
    expanded: false,
    path: "",
    url: "",
    kind: "",
    sizeBytes: null,
    renderToken: 0,
  });

  const setExpanded = (next: boolean) => {
    const target = Boolean(next);
    if (target && isNarrow()) return;
    if (store.getSnapshot().expanded === target) return;
    store.update((prev) => ({ ...prev, expanded: target }));
  };

  const openPreview = (opts: { path?: string; url?: string }): boolean => {
    const path = String(opts?.path ?? "");
    const url = String(opts?.url ?? "");
    if (!path || !url) return false;
    const token = ++renderToken;
    const kind = logic.artifactRendererKind(path);
    const wasOpen = store.getSnapshot().open;
    if (!wasOpen) {
      restoreFocusTo = doc.activeElement as HTMLElement | null;
    }
    container.hidden = false;
    store.update((prev) => ({
      ...prev,
      open: true,
      path,
      url,
      kind,
      sizeBytes: null,
      renderToken: token,
    }));
    if (!wasOpen) {
      host.onAnnounce?.(`文件预览已打开：${logic.artifactBasename(path)}`);
    }
    dispatchRailEvent("preview:content");
    dispatchRailEvent("preview:open");
    return true;
  };

  const closePreview = () => {
    if (!store.getSnapshot().open) return;
    renderToken += 1;
    container.hidden = true;
    store.update((prev) => ({ ...prev, open: false, expanded: false }));
    dispatchRailEvent("preview:content");
    if (
      restoreFocusTo &&
      typeof restoreFocusTo.focus === "function" &&
      doc.contains?.(restoreFocusTo) !== false
    ) {
      restoreFocusTo.focus();
    }
    restoreFocusTo = null;
  };

  const onDocKeyDown = (event: KeyboardEvent) => {
    const cur = store.getSnapshot();
    if (!cur.open || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (cur.expanded) setExpanded(false);
    else closePreview();
  };

  doc.addEventListener("keydown", onDocKeyDown);

  const mounted = mountIsland(
    container,
    <FilePreviewPanel
      store={store}
      logic={logic}
      fetchImpl={fetchImpl}
      onClose={closePreview}
      onToggleExpand={() => setExpanded(!store.getSnapshot().expanded)}
      onSizeResolved={(tok, size) => {
        if (tok === renderToken) {
          store.update((prev) => ({ ...prev, sizeBytes: size }));
        }
      }}
      isStaleToken={(tok) => tok !== renderToken}
    />,
  );

  return {
    open: openPreview,
    close: closePreview,
    isOpen: () => store.getSnapshot().open,
    isCollapsed: () => !store.getSnapshot().open,
    isExpanded: () => store.getSnapshot().expanded,
    setExpanded,
    element: container,
    unmount() {
      doc.removeEventListener("keydown", onDocKeyDown);
      mounted.unmount();
      container.remove();
    },
  };
}

export interface MemoryPanelIslandApi {
  open(): void;
  close(): void;
  isOpen(): boolean;
  element: HTMLElement;
  refresh(): Promise<void>;
  select(name: string): Promise<void>;
  getState(): {
    dir: string | null;
    entries: MemoryEntry[];
    board: MemoryBoardStatus | null;
    listScope: "current" | "all";
    selectedName: string | null;
    listStatus: "loading" | "ready" | "error";
    listError: string;
  };
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 记忆面板挂载入口（Phase 3 Wave 5-A）。
 * 复用 `features/memory-panel.js` 与 `core/markdown.js` 纯函数层，并接入 `registerFloatingPanel`。
 */
export function initMemoryPanelIsland(
  host: MemoryPanelHost,
  logic: MemoryPanelLogic,
  env: { doc?: Document; fetchFn?: FetchLike; now?: () => number } = {},
): MemoryPanelIslandApi {
  const doc = env.doc ?? document;
  const fetchFn: FetchLike = env.fetchFn ?? ((input, init) => fetch(input, init));
  const now = env.now ?? (() => Date.now());
  const trigger = doc.getElementById("memory-btn");

  const container = doc.createElement("div");
  container.dataset.islandHost = "memory-panel";
  doc.body.appendChild(container);

  const store = createExternalStore<MemoryPanelStoreState>({
    open: false,
    dir: null,
    entries: [],
    board: null,
    listScope: "current",
    selectedName: null,
    listStatus: "loading",
    listError: "",
    preview: { kind: "placeholder", text: logic.MEMORY_COPY.previewPlaceholder },
    nowMs: now(),
  });

  let restoreFocusTo: HTMLElement | null = null;
  let previewSeq = 0;

  const memoryListUrl = () => {
    const params = new URLSearchParams();
    if (store.getSnapshot().listScope === "all") params.set("scope", "all");
    const wd = typeof host.getWorkdir === "function" ? String(host.getWorkdir() ?? "").trim() : "";
    if (wd) params.set("workdir", wd);
    const q = params.toString();
    return q ? `/api/memory?${q}` : "/api/memory";
  };

  const loadList = async (): Promise<void> => {
    store.update((prev) => ({
      ...prev,
      listStatus: "loading",
      listError: "",
      preview: { kind: "placeholder", text: "加载中…" },
      nowMs: now(),
    }));
    let response: Response;
    try {
      response = await fetchFn(memoryListUrl());
    } catch {
      store.update((prev) => ({
        ...prev,
        listStatus: "error",
        listError: "记忆列表加载失败（网络错误）",
      }));
      return;
    }
    if (!response.ok) {
      store.update((prev) => ({
        ...prev,
        listStatus: "error",
        listError: logic.MEMORY_COPY.listError(response.status),
      }));
      return;
    }
    const payload = logic.normalizeMemoryList(await response.json().catch(() => null));
    const curSel = store.getSnapshot().selectedName;
    const stillSelected = curSel && payload.entries.some((e) => e.name === curSel) ? curSel : null;
    store.update((prev) => ({
      ...prev,
      dir: payload.dir,
      board: payload.status,
      entries: payload.entries,
      listStatus: "ready",
      listError: "",
      selectedName: stillSelected,
      preview:
        !stillSelected && payload.entries.length > 0
          ? { kind: "placeholder", text: logic.MEMORY_COPY.previewPlaceholder }
          : prev.preview,
      nowMs: now(),
    }));
  };

  const selectEntry = async (name: string): Promise<void> => {
    const seq = ++previewSeq;
    store.update((prev) => ({
      ...prev,
      selectedName: name,
      preview: { kind: "placeholder", text: "加载中…" },
    }));
    let response: Response;
    try {
      response = await fetchFn(`/api/memory/${encodeURIComponent(name)}`);
    } catch {
      if (seq !== previewSeq) return;
      store.update((prev) => ({
        ...prev,
        preview: { kind: "placeholder", text: "记忆内容加载失败（网络错误）" },
      }));
      return;
    }
    if (seq !== previewSeq) return;
    if (!response.ok) {
      store.update((prev) => ({
        ...prev,
        preview: { kind: "placeholder", text: logic.MEMORY_COPY.previewError(response.status) },
      }));
      return;
    }
    const file = logic.normalizeMemoryFile(await response.json().catch(() => null));
    if (!file) {
      store.update((prev) => ({
        ...prev,
        preview: { kind: "placeholder", text: "记忆内容加载失败（响应格式异常）" },
      }));
      return;
    }
    store.update((prev) => ({ ...prev, preview: { kind: "file", file } }));
  };

  const openPanel = () => {
    if (store.getSnapshot().open) return;
    host.onOpen?.();
    restoreFocusTo = doc.activeElement as HTMLElement | null;
    trigger?.setAttribute("aria-expanded", "true");
    store.update((prev) => ({ ...prev, open: true }));
    void loadList();
    host.onAnnounce?.("记忆面板已打开");
  };

  const closePanel = () => {
    if (!store.getSnapshot().open) return;
    store.update((prev) => ({ ...prev, open: false }));
    trigger?.setAttribute("aria-expanded", "false");
    if (restoreFocusTo && typeof restoreFocusTo.focus === "function") restoreFocusTo.focus();
    restoreFocusTo = null;
    host.onClose?.();
  };

  const onTriggerClick = () => {
    if (store.getSnapshot().open) closePanel();
    else openPanel();
  };
  const onDocKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && store.getSnapshot().open) {
      event.preventDefault();
      closePanel();
    }
  };

  trigger?.addEventListener("click", onTriggerClick);
  doc.addEventListener("keydown", onDocKeyDown);

  const mounted = mountIsland(
    container,
    <MemoryPanel
      store={store}
      logic={logic}
      onClose={closePanel}
      onRefresh={() => void loadList()}
      onChangeScope={(scope) => {
        store.update((prev) => ({ ...prev, listScope: scope }));
        void loadList();
      }}
      onSelectEntry={(name) => void selectEntry(name)}
    />,
  );

  return {
    open: openPanel,
    close: closePanel,
    isOpen: () => store.getSnapshot().open,
    element: container,
    refresh: loadList,
    select: selectEntry,
    getState() {
      const s = store.getSnapshot();
      return {
        dir: s.dir,
        entries: s.entries,
        board: s.board,
        listScope: s.listScope,
        selectedName: s.selectedName,
        listStatus: s.listStatus,
        listError: s.listError,
      };
    },
    unmount() {
      trigger?.removeEventListener("click", onTriggerClick);
      doc.removeEventListener("keydown", onDocKeyDown);
      mounted.unmount();
      container.remove();
    },
  };
}

export interface GlobalSearchIslandApi {
  open(): void;
  close(): void;
  isOpen(): boolean;
  search(query: string): Promise<void>;
  focusInput(): void;
  element: HTMLElement;
  getState(): { status: string; errorText: string; data: SearchResponse };
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 全局搜索挂载入口（Phase 3 Wave 5-B）。
 * 复用 `features/global-search.js` 纯函数层，使用安全 JSX `<mark>` 高亮并接入 `registerFloatingPanel`。
 */
export function initGlobalSearchIsland(
  host: GlobalSearchHost,
  logic: GlobalSearchLogic,
  env: { doc?: Document; fetchFn?: FetchLike; now?: () => number } = {},
): GlobalSearchIslandApi {
  const doc = env.doc ?? document;
  const fetchFn: FetchLike = env.fetchFn ?? ((input, init) => fetch(input, init));
  const now = env.now ?? (() => Date.now());
  const input = doc.getElementById("run-search") as HTMLInputElement | null;

  const container = doc.createElement("div");
  container.dataset.islandHost = "global-search";
  doc.body.appendChild(container);

  const trigger = doc.createElement("button");
  trigger.type = "button";
  trigger.className = "gs-trigger";
  trigger.id = "global-search-trigger";
  trigger.setAttribute("aria-label", logic.SEARCH_COPY.trigger);
  trigger.setAttribute("title", `${logic.SEARCH_COPY.trigger}（Enter）`);
  trigger.innerHTML = '<kbd class="palette-kbd" aria-hidden="true">Enter</kbd>';

  const searchField =
    doc.querySelector(".run-search-field") ?? input?.closest?.(".run-search-field") ?? null;
  if (searchField) {
    searchField.appendChild(trigger);
  } else if (input?.parentNode) {
    input.parentNode.insertBefore(trigger, input.nextSibling);
  }

  let searchSeq = 0;
  const store = createExternalStore<GlobalSearchStoreState>({
    open: false,
    status: "idle",
    errorText: "",
    data: { query: "", results: [], truncatedRuns: false },
    nowMs: now(),
  });

  const openPanel = () => {
    if (store.getSnapshot().open) return;
    host.onOpen?.();
    store.update((prev) => ({ ...prev, open: true }));
  };

  const closePanel = () => {
    if (!store.getSnapshot().open) return;
    store.update((prev) => ({ ...prev, open: false }));
    if (input && typeof input.focus === "function") input.focus();
  };

  const runSearch = async (rawQuery: string): Promise<void> => {
    const query = String(rawQuery ?? "").trim();
    if (!logic.isSearchable(query)) {
      openPanel();
      store.update((prev) => ({
        ...prev,
        open: true,
        status: "error",
        errorText: logic.SEARCH_COPY.error(400),
        data: { query, results: [], truncatedRuns: false },
        nowMs: now(),
      }));
      return;
    }
    const seq = ++searchSeq;
    openPanel();
    store.update((prev) => ({
      ...prev,
      open: true,
      status: "loading",
      errorText: "",
      data: { query, results: [], truncatedRuns: false },
      nowMs: now(),
    }));
    let response: Response;
    try {
      response = await fetchFn(`/api/search?q=${encodeURIComponent(query)}`);
    } catch {
      if (seq !== searchSeq) return;
      store.update((prev) => ({
        ...prev,
        status: "error",
        errorText: logic.SEARCH_COPY.networkError,
      }));
      return;
    }
    if (seq !== searchSeq) return;
    if (!response.ok) {
      store.update((prev) => ({
        ...prev,
        status: "error",
        errorText: logic.SEARCH_COPY.error(response.status),
      }));
      return;
    }
    const parsed = logic.normalizeSearchResponse(await response.json().catch(() => null));
    if (!parsed.query) parsed.query = query;
    store.update((prev) => ({
      ...prev,
      status: "ready",
      errorText: "",
      data: parsed,
      nowMs: now(),
    }));
    host.onAnnounce?.(
      parsed.results.length > 0
        ? `全局搜索完成，命中 ${parsed.results.length} 条对话`
        : logic.SEARCH_COPY.empty(parsed.query),
    );
  };

  const focusInput = () => {
    if (!input) return;
    input.focus();
    if (typeof input.select === "function") input.select();
    host.onAnnounce?.("已聚焦搜索框，输入后回车做全局搜索");
  };

  const onTriggerClick = () => {
    void runSearch(input?.value ?? "");
  };
  const onDocKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape" && store.getSnapshot().open) {
      event.preventDefault();
      closePanel();
    }
  };
  const onInputKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    void runSearch(input?.value ?? "");
  };

  trigger.addEventListener("click", onTriggerClick);
  doc.addEventListener("keydown", onDocKeyDown);
  input?.addEventListener("keydown", onInputKeyDown);

  const mounted = mountIsland(
    container,
    <GlobalSearchPanel
      store={store}
      logic={logic}
      onClose={closePanel}
      onRetry={(q) => void runSearch(q)}
      onOpenResult={(runId) => {
        host.onOpenConversation?.(runId);
        closePanel();
      }}
    />,
  );

  return {
    open: openPanel,
    close: closePanel,
    isOpen: () => store.getSnapshot().open,
    search: runSearch,
    focusInput,
    element: container,
    getState() {
      const s = store.getSnapshot();
      return { status: s.status, errorText: s.errorText, data: s.data };
    },
    unmount() {
      trigger.removeEventListener("click", onTriggerClick);
      doc.removeEventListener("keydown", onDocKeyDown);
      input?.removeEventListener("keydown", onInputKeyDown);
      trigger.remove();
      mounted.unmount();
      container.remove();
    },
  };
}

export interface SchedulesViewIslandApi {
  open(): void;
  close(): void;
  isOpen(): boolean;
  element: HTMLElement;
  refresh(): Promise<void>;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 定时任务视图挂载入口（Phase 3 Wave 5-C）。
 * 复用 `features/schedules.js` 纯函数层与 `ThemedSelect` 工作目录选择器，零原生下拉白底问题。
 */
export function initSchedulesViewIsland(
  host: SchedulesViewHost,
  logic: SchedulesViewLogic,
  env: {
    doc?: Document;
    win?: Window;
    fetchFn?: FetchLike;
    confirmFn?: (msg: string) => boolean;
    refreshMs?: number;
  } = {},
): SchedulesViewIslandApi {
  const doc = env.doc ?? document;
  const win = env.win ?? (doc.defaultView ?? window);
  const fetchFn: FetchLike = env.fetchFn ?? ((input, init) => fetch(input, init));
  const confirmFn = env.confirmFn ?? ((msg: string) => Boolean(win.confirm?.(msg)));
  const refreshMs = env.refreshMs ?? 30_000;

  const container = doc.createElement("div");
  container.dataset.islandHost = "schedules";
  (doc.getElementById("main-panel") ?? doc.body).appendChild(container);

  const store = createExternalStore<SchedulesViewStoreState>({
    open: false,
    entries: [],
    serverTime: Date.now(),
    formVisible: false,
    listError: "",
    loadFailed: false,
  });

  let restoreFocusTo: HTMLElement | null = null;
  let refreshTimer: number | null = null;

  const apiCall = async (path: string, opts: RequestInit = {}) => {
    try {
      const res = await fetchFn(path, {
        ...opts,
        headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) },
      });
      const data = await res.json().catch(() => null);
      return { status: res.status, data };
    } catch {
      return { status: 0, data: null };
    }
  };

  const currentProject = () => {
    const p = host.getCurrentProject?.() ?? null;
    if (!p || typeof p !== "object") return null;
    const id = String(p.id ?? "").trim();
    return id ? { ...p, id } : null;
  };

  const reload = async (): Promise<void> => {
    const project = currentProject();
    const path = project
      ? `/api/schedules?projectId=${encodeURIComponent(project.id)}`
      : "/api/schedules";
    const { status, data } = await apiCall(path);
    if (status !== 200 || !data || !Array.isArray(data.schedules)) {
      const err =
        status === 0
          ? logic.SCHEDULES_COPY.listNetworkError
          : logic.SCHEDULES_COPY.listError(status, data?.error);
      store.update((prev) => ({ ...prev, loadFailed: true, listError: err }));
      host.onAnnounce?.(err);
      return;
    }
    store.update((prev) => ({
      ...prev,
      loadFailed: false,
      listError: "",
      entries: data.schedules as ScheduleEntry[],
      serverTime: typeof data.serverTime === "number" ? data.serverTime : prev.serverTime,
    }));
  };

  const applyPreset = async (preset: SchedulePreset): Promise<void> => {
    const snap = host.getHarnessSnapshot?.() ?? null;
    const project = currentProject();
    const workdir =
      (typeof project?.primaryWorkdir === "string" && project.primaryWorkdir.trim()) ||
      (typeof snap?.workdir === "string" && snap.workdir.trim()) ||
      (Array.isArray(snap?.availableWorkdirs) ? snap.availableWorkdirs[0] : "") ||
      "";
    const built = logic.buildPresetPayload(preset, {
      workdir,
      projectId: project?.id,
      verify: false,
    });
    if (!built.ok) {
      host.onAnnounce?.(built.error);
      return;
    }
    const { status, data } = await apiCall("/api/schedules", {
      method: "POST",
      body: JSON.stringify(built.payload),
    });
    if (status === 201 || status === 200) {
      host.onAnnounce?.(`定时任务「${data?.schedule?.name ?? preset.name}」已创建`);
      await reload();
    } else {
      const msg = `创建失败：${status === 0 ? logic.SCHEDULES_COPY.listNetworkError : logic.humanizeHttpFailure(status, data?.error)}`;
      store.update((prev) => ({ ...prev, listError: msg }));
      host.onAnnounce?.(msg);
    }
  };

  const createSchedule = async (payload: Record<string, unknown>): Promise<string | null> => {
    const { status, data } = await apiCall("/api/schedules", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    if (status === 201 || status === 200) {
      host.onAnnounce?.(`定时任务「${data?.schedule?.name ?? ""}」已创建`);
      await reload();
      return null;
    }
    return logic.humanizeHttpFailure(status, data?.error ?? "创建没做成");
  };

  const toggleEnabled = async (entry: ScheduleEntry, enabled: boolean): Promise<void> => {
    const { status, data } = await apiCall(`/api/schedules/${encodeURIComponent(entry.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ enabled }),
    });
    if (status === 200) {
      host.onAnnounce?.(enabled ? `已启用「${entry.name}」` : `已停用「${entry.name}」`);
    } else {
      host.onAnnounce?.(`更新失败：${logic.humanizeHttpFailure(status, data?.error)}`);
    }
    await reload();
  };

  const runNow = async (entry: ScheduleEntry): Promise<void> => {
    try {
      const { status, data } = await apiCall(`/api/schedules/${encodeURIComponent(entry.id)}/run`, {
        method: "POST",
      });
      if (status === 200) {
        host.onAnnounce?.(`已启动一次「${entry.name}」`);
        if (data?.runId && typeof host.onOpenRun === "function") host.onOpenRun(String(data.runId));
      } else {
        host.onAnnounce?.(`触发失败：${logic.humanizeHttpFailure(status, data?.error)}`);
      }
    } finally {
      await reload();
    }
  };

  const deleteSchedule = async (entry: ScheduleEntry): Promise<void> => {
    if (!confirmFn(`确定删除定时任务「${entry.name}」？此操作不可撤销。`)) return;
    const { status, data } = await apiCall(`/api/schedules/${encodeURIComponent(entry.id)}`, {
      method: "DELETE",
    });
    if (status === 200) {
      host.onAnnounce?.(`已删除「${entry.name}」`);
    } else {
      host.onAnnounce?.(`删除失败：${logic.humanizeHttpFailure(status, data?.error)}`);
    }
    await reload();
  };

  const stopTimer = () => {
    if (refreshTimer === null) return;
    win.clearInterval?.(refreshTimer);
    refreshTimer = null;
  };

  const openView = () => {
    if (store.getSnapshot().open) return;
    restoreFocusTo = doc.activeElement as HTMLElement | null;
    store.update((prev) => ({ ...prev, open: true }));
    void reload();
    if (refreshMs > 0 && refreshTimer === null && typeof win.setInterval === "function") {
      refreshTimer = win.setInterval(() => {
        store.update((prev) => ({ ...prev, serverTime: prev.serverTime + refreshMs }));
      }, refreshMs);
    }
    host.onAnnounce?.("定时任务已打开");
  };

  const closeView = () => {
    if (!store.getSnapshot().open) return;
    stopTimer();
    store.update((prev) => ({ ...prev, open: false }));
    if (
      restoreFocusTo &&
      typeof restoreFocusTo.focus === "function" &&
      doc.contains?.(restoreFocusTo) !== false
    ) {
      restoreFocusTo.focus();
    }
    restoreFocusTo = null;
  };

  const openBtn = doc.getElementById("schedules-open-btn");
  const onOpenBtnClick = () => host.onOpenSchedules?.();
  if (openBtn) {
    openBtn.addEventListener("click", onOpenBtnClick);
  }

  const mounted = mountIsland(
    container,
    <SchedulesView
      store={store}
      host={host}
      logic={logic}
      onToggleForm={() => store.update((prev) => ({ ...prev, formVisible: !prev.formVisible }))}
      onHideForm={() => store.update((prev) => ({ ...prev, formVisible: false }))}
      onApplyPreset={applyPreset}
      onCreateSchedule={createSchedule}
      onToggleEnabled={toggleEnabled}
      onRunNow={runNow}
      onDelete={deleteSchedule}
    />,
  );

  return {
    open: openView,
    close: closeView,
    isOpen: () => store.getSnapshot().open,
    element: container,
    refresh: reload,
    unmount() {
      stopTimer();
      if (openBtn) openBtn.removeEventListener("click", onOpenBtnClick);
      mounted.unmount();
      container.remove();
    },
  };
}

export interface ActionDockRenderPayload {
  state: {
    runId?: string | null;
    plan?: { subtasks?: unknown[] } | null;
    [key: string]: unknown;
  };
  faces: {
    action?: {
      awaitingPlan?: boolean;
      awaitingQuestion?: boolean;
      awaitingHandoff?: boolean;
      question?: PendingQuestionRecord | null;
      planApproval?: PendingPlanApproval | null;
      handoff?: PendingHandoffRecord | null;
      pendingApprovals?: unknown[];
      childApprovalCount?: number;
      blockers?: unknown[];
    };
    plan?: PlanFace | null;
  };
  isRunning: boolean;
  callbacks: ActionDockCallbacks;
}

export interface ActionDockIslandApi {
  render(payload: ActionDockRenderPayload | null): void;
  clear(): void;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 决策坞（#action-dock）挂载入口（Phase 3 Wave 5-D）。
 * 接管审批卡、提问卡、计划确认门、交接提议与子代理审批提示，原生保留拒绝理由输入框内容不随 SSE 丢失。
 */
export function initActionDockIsland(
  dockEl: HTMLElement | null,
  logic: ActionDockLogic,
): ActionDockIslandApi | null {
  if (!dockEl) return null;
  dockEl.dataset.islandHost = "action-dock";

  const emptyState: ActionDockStoreState = {
    visible: false,
    runId: null,
    isRunning: false,
    runClosed: false,
    question: null,
    planApproval: null,
    plan: null,
    planSubtaskCount: 0,
    handoff: null,
    pendingApprovals: [],
    childAgentsWithApprovals: [],
    callbacks: {},
  };

  const store = createExternalStore<ActionDockStoreState>(emptyState);

  const renderPayload = (payload: ActionDockRenderPayload | null) => {
    if (!payload) {
      dockEl.hidden = true;
      store.setSnapshot(emptyState);
      return;
    }
    const { state, faces, isRunning, callbacks } = payload;
    const action = faces.action ?? {};
    const pendingApprovals = logic.visiblePendingApprovals(state);
    const childAgentsWithApprovals = logic
      .deriveChildAgents(state)
      .filter((a) => a.pendingApprovals > 0);
    const runClosed = logic.runHasClosed(state);
    const plan = faces.plan ?? null;
    const planSubtaskCount = plan?.nodes?.length ?? state.plan?.subtasks?.length ?? 0;

    const visible = Boolean(
      (action.awaitingPlan && !runClosed) ||
        action.awaitingQuestion ||
        action.awaitingHandoff ||
        pendingApprovals.length > 0 ||
        childAgentsWithApprovals.length > 0 ||
        (action.blockers?.length ?? 0) > 0,
    );

    dockEl.hidden = !visible;
    store.setSnapshot({
      visible,
      runId: state.runId ?? null,
      isRunning: Boolean(isRunning),
      runClosed,
      question: action.question ?? null,
      planApproval: action.planApproval ?? null,
      plan,
      planSubtaskCount,
      handoff: action.handoff ?? null,
      pendingApprovals,
      childAgentsWithApprovals,
      callbacks: callbacks ?? {},
    });
  };

  const mounted = mountIsland(dockEl, <ActionDock store={store} logic={logic} />);

  return {
    render: renderPayload,
    clear() {
      renderPayload(null);
    },
    unmount() {
      mounted.unmount();
    },
  };
}

export interface StarterGalleryIslandApi {
  render(opts: StarterGalleryOpts | null): void;
  clear(): void;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 欢迎起步画廊挂载入口（Phase 3 Wave 5-E）。
 * 挂载在 `#starter-gallery`，承接 Code/Work 起步卡与设计模式模板目录，
 * 复用 `app.js` 的 `CODE_STARTER_JOBS` / `WORK_STARTER_JOBS` / `DESIGN_MODE_TABS` / `DESIGN_LOOKS` 等纯函数数据。
 */
export function initStarterGalleryIsland(
  rootEl: HTMLElement,
  logic: StarterGalleryLogic,
): StarterGalleryIslandApi {
  rootEl.dataset.islandHost = "starter-gallery";
  rootEl.innerHTML = "";

  const store = createExternalStore<StarterGalleryStoreState>({
    opts: null,
  });

  const renderOpts = (opts: StarterGalleryOpts | null) => {
    if (!opts) {
      store.setSnapshot({ opts: null });
      return;
    }
    const catalogOpen = Boolean(opts.designModeActive || opts.workCatalogOpen);
    rootEl.classList.toggle("starter-gallery--design", catalogOpen);
    rootEl.classList.toggle("starter-gallery--jobs", !catalogOpen);
    store.setSnapshot({ opts: { ...opts } });
  };

  const mounted = mountIsland(rootEl, <StarterGallery store={store} logic={logic} />);

  return {
    render: renderOpts,
    clear() {
      renderOpts(null);
    },
    unmount() {
      mounted.unmount();
    },
  };
}

export interface QueueChipsIslandApi {
  render(queuedMessages: readonly string[] | null | undefined, opts?: { insertNow?: boolean }): boolean;
  clear(): void;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 排队/插队消息芯片挂载入口（Phase 3 Wave 5-E）。
 * 挂载在 `#queue-chips`，复用 `app.js` 的 `paintConversationUserText` 与 `stripHostEditScopeChrome`。
 */
export function initQueueChipsIsland(
  hostEl: HTMLElement,
  logic: QueueChipsLogic,
): QueueChipsIslandApi {
  hostEl.dataset.islandHost = "queue-chips";
  hostEl.innerHTML = "";

  const store = createExternalStore<QueueChipsStoreState>({
    messages: [],
    insertNow: false,
  });

  const renderQueue = (
    queuedMessages: readonly string[] | null | undefined,
    opts: { insertNow?: boolean } = {},
  ): boolean => {
    const messages = Array.isArray(queuedMessages)
      ? queuedMessages.map(String).filter((t) => t.trim())
      : [];
    const insertNow = opts.insertNow === true;
    const hasContent = messages.length > 0 || insertNow;
    hostEl.hidden = !hasContent;
    store.setSnapshot({ messages, insertNow });
    return hasContent;
  };

  const mounted = mountIsland(hostEl, <QueueChips store={store} logic={logic} />);

  return {
    render: renderQueue,
    clear() {
      renderQueue([], { insertNow: false });
    },
    unmount() {
      mounted.unmount();
    },
  };
}

export interface ConversationStreamPayload {
  items: ChatStreamItem[];
  status: string;
  changeCardReviewed: unknown;
  onCommitted?: () => void;
}

export interface ConversationStreamIslandApi {
  render(hostEl: HTMLElement | null, payload: ConversationStreamPayload | null): void;
  unmount(): void;
}

/**
 * 供旧壳 `ui/public/shell/main.js` 调用的 React 19 对话流主干挂载入口（Phase 3 Wave 5-F）。
 * 由 `app.js` 的 `setConversationRenderer` 委托调用，支持切换会话时平滑重挂与卸载，
 * 完整保留 V-10 键控更新、流式就地刷新（`updateLiveNode`）、折叠态保护与贴底跟随（`keepScrollAnchored`）。
 */
export function initConversationStreamIsland(
  logic: ConversationStreamLogic,
): ConversationStreamIslandApi {
  const store = createExternalStore<ConversationStreamStoreState>({
    items: [],
    status: "running",
    changeCardReviewed: null,
    renderSeq: 0,
  });

  let currentHost: HTMLElement | null = null;
  let currentMounted: { unmount: () => void } | null = null;
  let seq = 0;

  const unmountCurrent = () => {
    if (currentMounted) {
      currentMounted.unmount();
      currentMounted = null;
    }
    currentHost = null;
  };

  const renderStream = (
    hostEl: HTMLElement | null,
    payload: ConversationStreamPayload | null,
  ) => {
    if (!hostEl || !payload) {
      unmountCurrent();
      return;
    }

    const scroller = (hostEl.closest(".content-area") as HTMLElement | null) ?? hostEl;
    if ((scroller as HTMLElement & { __followBottom?: boolean }).__followBottom === undefined) {
      // 在 React 提交新 DOM 前先绑定贴底意图监听器，避免首次增长时丢失初始底部判定
      logic.keepScrollAnchored(scroller, () => {});
    }

    if (currentHost !== hostEl) {
      unmountCurrent();
      hostEl.dataset.islandHost = "conversation-stream";
      hostEl.innerHTML = "";
      currentHost = hostEl;
      currentMounted = mountIsland(
        hostEl,
        <ConversationStream
          store={store}
          logic={logic}
          getHostElement={() => currentHost}
        />,
      );
    }

    seq += 1;
    store.setSnapshot({
      items: payload.items,
      status: payload.status,
      changeCardReviewed: payload.changeCardReviewed,
      renderSeq: seq,
      onCommitted: payload.onCommitted,
    });
  };

  return {
    render: renderStream,
    unmount: unmountCurrent,
  };
}

function safeLocalStorage(win: Window): Storage | null {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}
