import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

export interface MountedIsland {
  render(node: ReactNode): void;
  unmount(): void;
}

const roots = new WeakMap<Element, Root>();

/**
 * 幂等的 React 19 Island 挂载器（Phase 1 · P1-3）。
 *
 * 同一 DOM 容器重复挂载时复用既有 `Root`，避免 React 重复 `createRoot` 警告；
 * 卸载时从 WeakMap 清理，释放容器引用。
 */
export function mountIsland(container: Element, initialNode: ReactNode): MountedIsland {
  let root = roots.get(container);
  if (!root) {
    root = createRoot(container);
    roots.set(container, root);
  }
  root.render(initialNode);

  return {
    render(nextNode: ReactNode) {
      root.render(nextNode);
    },
    unmount() {
      root.unmount();
      roots.delete(container);
    },
  };
}
