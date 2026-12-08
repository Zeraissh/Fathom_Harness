import { useSyncExternalStore } from "react";

export type StoreListener = () => void;

export interface ExternalStore<T> {
  getSnapshot(): T;
  setSnapshot(next: T): void;
  update(updater: (prev: T) => T): void;
  subscribe(listener: StoreListener): () => void;
}

/**
 * 双轨桥接状态源（Phase 1 · P1-3）：
 *
 * 供旧壳 `ui/public/shell/main.js` 推入快照，同时供 React 19 Island 组件通过
 * `useSyncExternalStore` 响应式订阅——旧 DOM 逻辑与新 React 组件共享同一份状态，
 * 无需手动维护 `sig` 渲染签名或手动拼 DOM。
 */
export function createExternalStore<T>(initial: T): ExternalStore<T> {
  let state = initial;
  const listeners = new Set<StoreListener>();

  return {
    getSnapshot: () => state,
    setSnapshot(next: T) {
      if (Object.is(state, next)) return;
      state = next;
      for (const listener of listeners) listener();
    },
    update(updater: (prev: T) => T) {
      const next = updater(state);
      if (Object.is(state, next)) return;
      state = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: StoreListener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** 在 React 19 组件中订阅 ExternalStore */
export function useExternalStore<T>(store: ExternalStore<T>): T {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
