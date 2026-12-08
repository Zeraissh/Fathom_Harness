import type {
  AttentionBarCopy,
  AttentionSummary,
  NotificationItem,
  NotificationStoreSnapshot,
} from "../../shared/api-types";
import { mountIsland } from "./bridge/mountIsland";
import { createExternalStore } from "./bridge/store";
import { AttentionBar, type AttentionViewState } from "./islands/AttentionBar";

export { createExternalStore, useExternalStore } from "./bridge/store";
export { mountIsland } from "./bridge/mountIsland";
export { AttentionBar, ATTENTION_KIND_ICONS } from "./islands/AttentionBar";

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
