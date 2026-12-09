import type { CSSProperties, ReactNode } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./FileTree.module.css";

export interface FileTreeEntry {
  name: string;
  relative: string;
  kind: "file" | "directory";
}

export interface FileTreeNotice {
  notice: string;
  relative: string;
}

export interface FileTreeLevelCache {
  entries: FileTreeEntry[];
  notices: FileTreeNotice[];
}

export type FoldedTreeItem =
  | { type: "entry"; entry: FileTreeEntry }
  | { type: "group"; key: string; label: string; count: number; members: FileTreeEntry[] };

export interface FileTreeCopy {
  title: string;
  collapse: string;
  expand: string;
  empty: string;
  emptyRoot: string;
  confirming: string;
  noWorkdir: string;
  loading: string;
  cite: string;
  network: string;
}

export interface FileTreeHost {
  mount?: HTMLElement | null;
  getWorkdir?: () => string;
  isContextReady?: () => boolean;
  onEntriesChanged?: (count: number | null) => void;
  onPreview?: (path: string) => void;
  onCite?: (path: string, kind: "file" | "directory") => void;
  onAnnounce?: (msg: string) => void;
}

export interface FileTreeLogic {
  FILE_TREE_COPY: FileTreeCopy;
  buildWorkspaceTreeUrl: (workdir: string, dir: string) => string;
  splitTreeEntries: (files: unknown) => FileTreeLevelCache;
  humanizeTreeFailure: (status: number, bodyError?: unknown) => string;
  readFilesRailCollapsed: (storage: Storage | null) => boolean;
  writeFilesRailCollapsed: (storage: Storage | null, collapsed: boolean) => void;
  foldNoiseEntries: (entries: FileTreeEntry[]) => { items: FoldedTreeItem[] };
  readTreeExpanded: (storage: Storage | null) => Record<string, string[]>;
  writeTreeExpanded: (storage: Storage | null, workdir: string, paths: string[]) => void;
}

export interface FileTreeStoreState {
  workdir: string;
  contextReady: boolean;
  collapsed: boolean;
  rootError: string;
  cache: Map<string, FileTreeLevelCache>;
  loading: Set<string>;
  expanded: Set<string>;
  expandedGroups: Set<string>;
  revision: number;
}

export interface FileTreeProps {
  store: ExternalStore<FileTreeStoreState>;
  host: FileTreeHost;
  logic: FileTreeLogic;
  onToggleCollapsed: () => void;
  onExpandTopLevel: () => void;
  onCollapseAll: () => void;
  onToggleDir: (relative: string) => void;
  onToggleGroup: (groupKey: string) => void;
}

function childDepth(relative: string): number {
  const rel = String(relative ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!rel) return 0;
  return rel.split("/").filter(Boolean).length;
}

export function FileTree({
  store,
  host,
  logic,
  onToggleCollapsed,
  onExpandTopLevel,
  onCollapseAll,
  onToggleDir,
  onToggleGroup,
}: FileTreeProps) {
  const state = useExternalStore(store);
  const { workdir, contextReady, collapsed, rootError, cache, loading, expanded, expandedGroups } =
    state;
  const copy = logic.FILE_TREE_COPY;

  const renderEntryRow = (entry: FileTreeEntry, depth: number): ReactNode => {
    const isDir = entry.kind === "directory";
    const isOpen = isDir && expanded.has(entry.relative);
    return (
      <div
        key={`row:${entry.relative}`}
        className={`ft-row ${styles.row}`}
        data-path={entry.relative}
        data-kind={entry.kind}
        style={{ "--ft-depth": String(depth) } as CSSProperties}
      >
        {isDir ? (
          <button
            type="button"
            className="ft-twist"
            aria-expanded={isOpen}
            aria-label={isOpen ? `折叠 ${entry.name}` : `展开 ${entry.name}`}
            onClick={(ev) => {
              ev.stopPropagation();
              onToggleDir(entry.relative);
            }}
          >
            <i className={`ph ${isOpen ? "ph-caret-down" : "ph-caret-right"}`} aria-hidden="true" />
          </button>
        ) : (
          <span className="ft-twist-spacer" aria-hidden="true" />
        )}

        <button
          type="button"
          className="ft-name"
          aria-expanded={isDir ? isOpen : undefined}
          title={entry.relative}
          onClick={() => {
            if (isDir) onToggleDir(entry.relative);
            else host.onPreview?.(entry.relative);
          }}
        >
          <i className={`ph ${isDir ? "ph-folder" : "ph-file"}`} aria-hidden="true" />
          <span>{entry.name}</span>
        </button>

        <button
          type="button"
          className="ft-cite"
          title={copy.cite}
          aria-label={`${copy.cite} ${entry.relative}`}
          onClick={(ev) => {
            ev.stopPropagation();
            host.onCite?.(entry.relative, entry.kind);
          }}
        >
          @
        </button>
      </div>
    );
  };

  const renderLevel = (parentRel: string): ReactNode[] => {
    if (loading.has(parentRel)) {
      if (parentRel === "") {
        return [
          <p key="loading-root" className={`ft-empty ${styles.empty}`}>
            {copy.loading}
          </p>,
        ];
      }
      return [];
    }
    const cached = cache.get(parentRel);
    if (!cached) return [];

    const nodes: ReactNode[] = [];
    for (let i = 0; i < cached.notices.length; i++) {
      const n = cached.notices[i];
      if (!n) continue;
      nodes.push(
        <p key={`notice:${parentRel}:${i}`} className={`ft-notice ${styles.notice}`}>
          {n.notice}
        </p>,
      );
    }
    if (!cached.entries.length && !cached.notices.length) {
      nodes.push(
        <p key={`empty:${parentRel}`} className={`ft-empty ${styles.empty}`}>
          {parentRel ? copy.empty : copy.emptyRoot}
        </p>,
      );
      return nodes;
    }

    const depth = parentRel ? childDepth(parentRel) : 0;
    const folded = logic.foldNoiseEntries(cached.entries).items;

    for (const item of folded) {
      if (item.type === "group") {
        const gKey = `${parentRel}::${item.key}`;
        const gOpen = expandedGroups.has(gKey);
        nodes.push(
          <div
            key={`group:${gKey}`}
            className={`ft-row ${styles.row}`}
            style={{ "--ft-depth": String(depth) } as CSSProperties}
          >
            <button
              type="button"
              className="ft-name ft-group-name"
              aria-expanded={gOpen}
              onClick={() => onToggleGroup(gKey)}
            >
              <i className={`ph ${gOpen ? "ph-caret-down" : "ph-caret-right"}`} aria-hidden="true" />
              <span className="ft-group-label">{item.label}</span>
              <span className="ft-group-count">{`（${item.count} 个，已降噪折叠）`}</span>
            </button>
          </div>,
        );
        if (gOpen) {
          for (const member of item.members) {
            nodes.push(renderEntryRow(member, depth));
            if (expanded.has(member.relative) && cache.has(member.relative)) {
              nodes.push(...renderLevel(member.relative));
            }
          }
        }
        continue;
      }

      const entry = item.entry;
      nodes.push(renderEntryRow(entry, depth));
      if (entry.kind === "directory" && expanded.has(entry.relative) && cache.has(entry.relative)) {
        nodes.push(...renderLevel(entry.relative));
      }
    }

    return nodes;
  };

  let bodyContent: ReactNode;
  if (!workdir) {
    bodyContent = (
      <p className={`ft-empty ${styles.empty}`}>
        {contextReady ? copy.noWorkdir : copy.confirming}
      </p>
    );
  } else if (rootError) {
    bodyContent = <p className={`ft-error ${styles.error}`}>{rootError}</p>;
  } else {
    bodyContent = renderLevel("");
  }

  return (
    <>
      <div className={`workspace-file-tree-head ${styles.head}`}>
        <span className="files-rail-title">{copy.title}</span>
        <button
          type="button"
          className="files-rail-toggle"
          aria-controls="workspace-file-tree-body"
          aria-expanded={!collapsed}
          aria-label={collapsed ? copy.expand : copy.collapse}
          onClick={onToggleCollapsed}
        >
          {collapsed ? `⟨ ${copy.title}` : `${copy.title} ⟩`}
        </button>
        <button
          type="button"
          className="files-rail-all"
          title="展开到第二层（整棵树是逐层拉的，真的全开会把每一层都请求一遍）"
          onClick={onExpandTopLevel}
        >
          展开
        </button>
        <button type="button" className="files-rail-all" title="全部折叠" onClick={onCollapseAll}>
          折叠
        </button>
      </div>

      <div
        id="workspace-file-tree-body"
        className={`workspace-file-tree-body ${styles.body}`}
        aria-label="工作区文件"
      >
        {bodyContent}
      </div>
    </>
  );
}
