import { useEffect, useRef } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./MemoryPanel.module.css";

export interface MemoryEntry {
  name: string;
  summary: string;
  sizeBytes: number;
  mtimeMs: number | null;
  scope?: string | null;
}

export interface MemoryBoardStatus {
  summary: string;
  waiting: string[];
  nextGate: string;
  decisions: string[];
}

export interface MemoryFile {
  name: string;
  content: string;
  sizeBytes: number;
  truncated: boolean;
}

export interface MemoryPanelHost {
  onAnnounce?: (msg: string) => void;
  getWorkdir?: () => string;
  onOpen?: () => void;
  onClose?: () => void;
}

export interface MemoryCopy {
  empty: string;
  listError: (status: number) => string;
  previewError: (status: number) => string;
  previewPlaceholder: string;
  truncatedNote: string;
}

export interface MemoryPanelLogic {
  MEMORY_COPY: MemoryCopy;
  normalizeMemoryList: (payload: unknown) => {
    dir: string | null;
    project?: string | null;
    shared?: boolean;
    status: MemoryBoardStatus | null;
    entries: MemoryEntry[];
  };
  normalizeMemoryFile: (payload: unknown) => MemoryFile | null;
  formatSize: (bytes: number) => string;
  formatRelTime: (at: number, now: number) => string;
  renderMarkdown: (md: string) => string;
}

export interface MemoryPreviewState {
  kind: "placeholder" | "file";
  text?: string;
  file?: MemoryFile;
}

export interface MemoryPanelStoreState {
  open: boolean;
  dir: string | null;
  entries: MemoryEntry[];
  board: MemoryBoardStatus | null;
  listScope: "current" | "all";
  selectedName: string | null;
  listStatus: "loading" | "ready" | "error";
  listError: string;
  preview: MemoryPreviewState;
  nowMs: number;
}

export interface MemoryPanelProps {
  store: ExternalStore<MemoryPanelStoreState>;
  logic: MemoryPanelLogic;
  onClose: () => void;
  onRefresh: () => void;
  onChangeScope: (scope: "current" | "all") => void;
  onSelectEntry: (name: string) => void;
}

export function MemoryPanel({
  store,
  logic,
  onClose,
  onRefresh,
  onChangeScope,
  onSelectEntry,
}: MemoryPanelProps) {
  const state = useExternalStore(store);
  const {
    open,
    dir,
    entries,
    board,
    listScope,
    selectedName,
    listStatus,
    listError,
    preview,
    nowMs,
  } = state;

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      closeBtnRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  const hasEntries = listStatus === "ready" && entries.length > 0;
  const hasBoard = listStatus === "ready" && Boolean(board);
  const showBody = listStatus === "loading" || hasEntries || hasBoard;
  const showEmpty = listStatus === "ready" && entries.length === 0 && !board;
  const showError = listStatus === "error";

  return (
    <div
      id="memory-panel"
      className={`mem-overlay ${styles.overlay}`}
      hidden={!open}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`mem-panel ${styles.panel}`}
        role="dialog"
        aria-modal="false"
        aria-label="记忆"
      >
        <div className={`mem-head ${styles.head}`}>
          <h2 className={`mem-title ${styles.title}`}>
            <i className="ph ph-brain" aria-hidden="true" /> 记忆
          </h2>
          <span className={`mem-dir ${styles.dir}`} hidden={!dir} title={dir ?? undefined}>
            {dir ?? ""}
          </span>
          <div className={`mem-scope ${styles.scope}`} role="tablist" aria-label="记忆范围">
            <button
              type="button"
              role="tab"
              className={`mem-scope-btn ${listScope === "current" ? "mem-scope-btn--active" : ""}`}
              data-scope="current"
              aria-selected={listScope === "current"}
              onClick={() => onChangeScope("current")}
            >
              本项目
            </button>
            <button
              type="button"
              role="tab"
              className={`mem-scope-btn ${listScope === "all" ? "mem-scope-btn--active" : ""}`}
              data-scope="all"
              aria-selected={listScope === "all"}
              onClick={() => onChangeScope("all")}
            >
              全部
            </button>
          </div>
          <button
            type="button"
            className="mem-refresh icon-btn"
            aria-label="刷新记忆列表"
            onClick={onRefresh}
          >
            <i className="ph ph-arrows-clockwise" aria-hidden="true" />
          </button>
          <button
            ref={closeBtnRef}
            type="button"
            className="mem-close icon-btn"
            aria-label="关闭记忆面板"
            onClick={onClose}
          >
            <i className="ph ph-x" aria-hidden="true" />
          </button>
        </div>

        <div className={`mem-body ${styles.body}`} hidden={!showBody}>
          <div className={`mem-list-col ${styles.listCol}`}>
            {board && (
              <div className="mem-board">
                <p className="mem-board-title">进行中</p>
                <p className="mem-board-summary">{board.summary}</p>
                <p className="mem-board-meta">
                  {`谁在等：${board.waiting.length ? board.waiting.join("；") : "（无）"} · 下一门：${board.nextGate || "（未指定）"} · 未决：${board.decisions.length ? board.decisions.join("；") : "（无）"}`}
                </p>
              </div>
            )}

            <ul
              className={`mem-list ${styles.list}`}
              role={entries.length > 0 ? "listbox" : undefined}
              aria-label={entries.length > 0 ? "记忆文件" : undefined}
            >
              {entries.map((entry) => {
                const active = entry.name === selectedName;
                const bits = [logic.formatSize(entry.sizeBytes)];
                if (entry.mtimeMs !== null) bits.push(logic.formatRelTime(entry.mtimeMs, nowMs));
                return (
                  <li key={entry.name}>
                    <button
                      type="button"
                      className={`mem-item ${active ? "mem-item--active" : ""}`}
                      role="option"
                      aria-selected={active}
                      data-name={entry.name}
                      onClick={() => onSelectEntry(entry.name)}
                    >
                      <span className="mem-item-copy">
                        <span className="mem-item-name">{entry.name}</span>
                        {entry.summary && (
                          <span className="mem-item-summary">{entry.summary}</span>
                        )}
                        <span className="mem-item-meta">{bits.join(" · ")}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className={`mem-preview ${styles.preview}`} aria-live="polite">
            {preview.kind === "file" && preview.file ? (
              <>
                <div className="mem-preview-head">
                  {`${preview.file.name} · ${logic.formatSize(preview.file.sizeBytes)}`}
                </div>
                {preview.file.truncated && (
                  <div className="mem-preview-truncated" role="note">
                    {logic.MEMORY_COPY.truncatedNote}
                  </div>
                )}
                <div
                  className="mem-preview-content md"
                  dangerouslySetInnerHTML={{
                    __html: logic.renderMarkdown(preview.file.content),
                  }}
                />
              </>
            ) : (
              <div className="mem-preview-hint">
                {preview.text ?? logic.MEMORY_COPY.previewPlaceholder}
              </div>
            )}
          </div>
        </div>

        <div className={`mem-empty ${styles.empty}`} hidden={!showEmpty}>
          {logic.MEMORY_COPY.empty}
        </div>

        <div className={`mem-error ${styles.error}`} role="alert" hidden={!showError}>
          <span className="mem-error-text">{listError}</span>
          <button type="button" className="btn btn--ghost mem-error-retry" onClick={onRefresh}>
            重试
          </button>
        </div>
      </div>
    </div>
  );
}
