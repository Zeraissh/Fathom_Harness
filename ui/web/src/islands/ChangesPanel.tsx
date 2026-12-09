import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./ChangesPanel.module.css";

export interface ChangeGit {
  status: string;
  added: number | null;
  deleted: number | null;
}

export interface ChangeEntry {
  path: string;
  ops: string[];
  count: number;
  lastAt: number | null;
  outOfScope: boolean;
  exists: boolean;
  sizeBytes: number | null;
  mtimeMs: number | null;
  git: ChangeGit | null;
}

export interface EditHunk {
  oldText?: string;
  newText?: string;
}

export interface ChangesPanelHost {
  onAnnounce?: (msg: string) => void;
  getEditHunks?: (path: string) => EditHunk[] | null;
}

export interface ChangesCopy {
  empty: string;
  listError: (status: number) => string;
  listNetworkError: string;
  runGone: string;
  loading: string;
  outOfScope: string;
  deleted: string;
  binary: string;
  previewError: (status: number) => string;
  previewNetworkError: string;
  previewTruncated: (n: number) => string;
  edits: (n: number) => string;
  editsHint: string;
}

export interface ChangesPanelLogic {
  CHANGES_COPY: ChangesCopy;
  PREVIEW_MAX_LINES: number;
  normalizeChanges: (payload: unknown) => {
    runId: string | null;
    workdir: string | null;
    git: boolean;
    changes: ChangeEntry[];
  };
  badgesForEntry: (entry: ChangeEntry) => {
    ops: Array<{ label: string; className: string }>;
    git: { label: string; className: string; hint: string } | null;
    diff: string | null;
  };
  isTextPreviewable: (path: string) => boolean;
  firstLines: (text: string, maxLines?: number) => { text: string; truncated: boolean; totalLines: number };
  formatRelTime: (at: number, now: number) => string;
  formatSize: (bytes: number) => string;
}

export interface PreviewState {
  status: "loading" | "ready" | "error";
  text: string;
  truncated: boolean;
  error: string;
}

export interface ChangesPanelStoreState {
  runId: string | null;
  status: "idle" | "loading" | "ready" | "error";
  error: string;
  changes: ChangeEntry[];
  knownWrites: ChangeEntry[];
  expandedPath: string | null;
  preview: PreviewState | null;
  open: boolean;
  flashRev: number;
  nowMs: number;
}

export interface ChangesPanelProps {
  store: ExternalStore<ChangesPanelStoreState>;
  host: ChangesPanelHost;
  logic: ChangesPanelLogic;
  onToggleOpen: (open: boolean) => void;
  onTogglePreview: (entry: ChangeEntry) => void;
}

export function ChangesPanel({
  store,
  host,
  logic,
  onToggleOpen,
  onTogglePreview,
}: ChangesPanelProps) {
  const state = useExternalStore(store);
  const { runId, status, error, changes, knownWrites, expandedPath, preview, open, flashRev, nowMs } =
    state;
  const shown = changes.length > 0 ? changes : knownWrites;
  const showCount = status === "ready" && shown.length > 0;

  return (
    <details
      className={`rail-section changes-section ${styles.section} ${flashRev > 0 ? "changes-section--flash" : ""}`}
      data-chg-panel="1"
      open={open}
      hidden={!runId}
      onToggle={(e) => {
        const nextOpen = (e.currentTarget as HTMLDetailsElement).open;
        if (nextOpen !== open) onToggleOpen(nextOpen);
      }}
    >
      <summary
        className={`rail-section-title ${styles.summary}`}
        title="本轮运行成功写入或修改过的文件。失败、等批准、被拒的调用不算。"
      >
        <i className="ph ph-files" aria-hidden="true" />
        <span> 本轮变更 </span>
        <span className="aside-peek" hidden={!showCount}>
          {showCount ? String(shown.length) : ""}
        </span>
      </summary>

      <div className={`chg-body ${styles.body}`} aria-live="polite">
        {!runId ? null : status === "loading" || status === "idle" ? (
          <p className={`chg-hint ${styles.hint}`}>{logic.CHANGES_COPY.loading}</p>
        ) : status === "error" ? (
          <p className={`chg-error ${styles.error}`} role="alert">
            {error}
          </p>
        ) : shown.length === 0 ? (
          <p className={`chg-hint ${styles.hint}`}>{logic.CHANGES_COPY.empty}</p>
        ) : (
          <div className={`chg-list ${styles.list}`}>
            {shown.map((entry) => {
              const canPreview =
                !entry.outOfScope && entry.exists && logic.isTextPreviewable(entry.path);
              const isExpanded = canPreview && entry.path === expandedPath;
              const { ops, git, diff } = logic.badgesForEntry(entry);

              const metaBits: string[] = [];
              if (entry.count > 1) metaBits.push(`触碰 ${entry.count} 次`);
              if (entry.sizeBytes !== null) metaBits.push(logic.formatSize(entry.sizeBytes));
              if (entry.mtimeMs !== null) metaBits.push(logic.formatRelTime(entry.mtimeMs, nowMs));
              if (entry.outOfScope) metaBits.push(logic.CHANGES_COPY.outOfScope);
              else if (!entry.exists) metaBits.push(logic.CHANGES_COPY.deleted);
              else if (!canPreview) metaBits.push(logic.CHANGES_COPY.binary);

              const hunks =
                isExpanded && typeof host.getEditHunks === "function"
                  ? host.getEditHunks(entry.path)
                  : null;

              const headInner = (
                <>
                  <span className={`chg-path ${styles.path}`} title={entry.path}>
                    {entry.path}
                  </span>
                  <span className={`chg-badges ${styles.badges}`}>
                    {ops.map((b, i) => (
                      <span key={`${b.label}-${i}`} className={`chg-op-badge ${b.className}`}>
                        {b.label}
                      </span>
                    ))}
                    {git && (
                      <span className={`chg-git-badge ${git.className}`} title={git.hint}>
                        {git.label}
                      </span>
                    )}
                    {diff && <span className="chg-diff">{diff}</span>}
                  </span>
                </>
              );

              return (
                <div key={entry.path} className={`chg-row ${styles.row}`}>
                  {canPreview ? (
                    <button
                      type="button"
                      className={`chg-row-head ${styles.rowHead}`}
                      aria-expanded={isExpanded}
                      onClick={() => onTogglePreview(entry)}
                    >
                      {headInner}
                    </button>
                  ) : (
                    <div className={`chg-row-head ${styles.rowHead}`}>{headInner}</div>
                  )}

                  <div className={`chg-meta ${styles.meta}`}>{metaBits.join(" · ")}</div>

                  {isExpanded && (
                    <>
                      {Array.isArray(hunks) && hunks.length > 0 && (
                        <div className={`chg-hunks ${styles.hunks}`} data-chg-hunks="1">
                          <div className="chg-hunks-title" title={logic.CHANGES_COPY.editsHint}>
                            {logic.CHANGES_COPY.edits(hunks.length)}
                          </div>
                          {hunks.map((h, hIdx) => {
                            const oldLines = String(h?.oldText ?? "").split(/\r?\n/);
                            const newLines = String(h?.newText ?? "").split(/\r?\n/);
                            const rows: Array<[string, string, string]> = [
                              ...oldLines.map((l): [string, string, string] => ["-", "del", l]),
                              ...newLines.map((l): [string, string, string] => ["+", "add", l]),
                            ];
                            return (
                              <div key={hIdx} className={`chg-hunk ${styles.hunk}`}>
                                {rows.map(([sign, cls, line], lIdx) => (
                                  <div
                                    key={lIdx}
                                    className={`chg-hunk-line chg-hunk-line--${cls}`}
                                  >
                                    {`${sign} ${line}`}
                                  </div>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div
                        className={`chg-preview ${styles.preview}`}
                        data-chg-preview-for={entry.path}
                      >
                        {!preview || preview.status === "loading" ? (
                          logic.CHANGES_COPY.loading
                        ) : preview.status === "error" ? (
                          preview.error
                        ) : (
                          <>
                            <pre className={`chg-preview-code ${styles.previewCode}`}>
                              {preview.text || "（空文件）"}
                            </pre>
                            {preview.truncated && (
                              <div className={`chg-preview-note ${styles.previewNote}`} role="note">
                                {logic.CHANGES_COPY.previewTruncated(logic.PREVIEW_MAX_LINES)}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </details>
  );
}
