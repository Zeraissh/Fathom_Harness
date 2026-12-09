import { Fragment } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./GlobalSearchPanel.module.css";

export interface SearchSnippet {
  text: string;
  lineHint: string;
}

export interface SearchResult {
  runId: string;
  title: string;
  workdir: string | null;
  status: string;
  updatedAt: number;
  titleHit: boolean;
  snippets: SearchSnippet[];
}

export interface SearchResponse {
  query: string;
  results: SearchResult[];
  truncatedRuns: boolean;
}

export interface GlobalSearchHost {
  onOpenConversation?: (runId: string) => void;
  onAnnounce?: (msg: string) => void;
  onOpen?: () => void;
}

export interface GlobalSearchCopy {
  trigger: string;
  panelTitle: string;
  loading: string;
  empty: (query: string) => string;
  error: (status: number) => string;
  networkError: string;
  retry: string;
  titleHitBadge: string;
  truncatedNote: string;
}

export interface GlobalSearchLogic {
  SEARCH_COPY: GlobalSearchCopy;
  SEARCH_STATUS_LABELS: Record<string, string>;
  normalizeSearchResponse: (payload: unknown) => SearchResponse;
  highlightRanges: (text: string, query: string) => Array<{ text: string; hit: boolean }>;
  isSearchable: (query: string) => boolean;
  formatRelTime: (at: number, now: number) => string;
}

export interface GlobalSearchStoreState {
  open: boolean;
  status: "idle" | "loading" | "ready" | "error";
  errorText: string;
  data: SearchResponse;
  nowMs: number;
}

export interface GlobalSearchPanelProps {
  store: ExternalStore<GlobalSearchStoreState>;
  logic: GlobalSearchLogic;
  onClose: () => void;
  onRetry: (query: string) => void;
  onOpenResult: (runId: string) => void;
}

function HighlightedText({
  text,
  query,
  highlightRanges,
}: {
  text: string;
  query: string;
  highlightRanges: GlobalSearchLogic["highlightRanges"];
}) {
  const ranges = highlightRanges(text, query);
  return (
    <>
      {ranges.map((r, i) =>
        !r.text ? null : r.hit ? (
          <mark key={i}>{r.text}</mark>
        ) : (
          <Fragment key={i}>{r.text}</Fragment>
        ),
      )}
    </>
  );
}

export function GlobalSearchPanel({
  store,
  logic,
  onClose,
  onRetry,
  onOpenResult,
}: GlobalSearchPanelProps) {
  const { open, status, errorText, data, nowMs } = useExternalStore(store);
  const copy = logic.SEARCH_COPY;
  const showStatus =
    status === "loading" || status === "error" || (status === "ready" && data.results.length === 0);
  const showTruncated = status === "ready" && data.truncatedRuns;

  return (
    <div
      id="global-search-panel"
      className={`gs-overlay ${styles.overlay}`}
      hidden={!open}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`gs-panel ${styles.panel}`}
        role="dialog"
        aria-modal="false"
        aria-label={copy.panelTitle}
      >
        <div className={`gs-head ${styles.head}`}>
          <h2 className={`gs-title ${styles.title}`}>
            <i className="ph ph-magnifying-glass-plus" aria-hidden="true" />
            <span>{copy.panelTitle}</span>
          </h2>
          <span
            className={`gs-query ${styles.query}`}
            hidden={!data.query}
            title={data.query || undefined}
          >
            {data.query ? `「${data.query}」` : ""}
          </span>
          <button
            type="button"
            className="gs-close icon-btn"
            aria-label="关闭全局搜索"
            onClick={onClose}
          >
            <i className="ph ph-x" aria-hidden="true" />
          </button>
        </div>

        <div
          className={`gs-status ${styles.status}`}
          hidden={!showStatus}
          role={status === "error" ? "alert" : undefined}
        >
          {status === "loading" ? (
            <>
              <i className="ph ph-circle-notch gs-spin" aria-hidden="true" />
              <span>{copy.loading}</span>
            </>
          ) : status === "error" ? (
            <>
              <span className={`gs-error-text ${styles.errorText}`}>{errorText}</span>
              <button
                type="button"
                className="btn btn--ghost gs-retry"
                onClick={() => onRetry(data.query)}
              >
                {copy.retry}
              </button>
            </>
          ) : status === "ready" && data.results.length === 0 ? (
            <span>{copy.empty(data.query)}</span>
          ) : null}
        </div>

        <ul
          className={`gs-list ${styles.list}`}
          role={data.results.length > 0 ? "listbox" : undefined}
          aria-label={data.results.length > 0 ? "搜索结果" : undefined}
        >
          {data.results.map((result) => {
            const metaBits = [logic.SEARCH_STATUS_LABELS[result.status] ?? result.status];
            if (result.updatedAt > 0) metaBits.push(logic.formatRelTime(result.updatedAt, nowMs));
            return (
              <li key={result.runId}>
                <button
                  type="button"
                  className="gs-item"
                  role="option"
                  aria-selected="false"
                  data-run-id={result.runId}
                  onClick={() => onOpenResult(result.runId)}
                >
                  <span className="gs-item-title-row">
                    <span className="gs-item-title">
                      <HighlightedText
                        text={result.title || "（无标题）"}
                        query={data.query}
                        highlightRanges={logic.highlightRanges}
                      />
                    </span>
                    {result.titleHit && (
                      <span className="gs-item-badge">{copy.titleHitBadge}</span>
                    )}
                  </span>

                  <span className="gs-item-meta">{metaBits.join(" · ")}</span>

                  {result.snippets.length > 0 && (
                    <span className="gs-snippets">
                      {result.snippets.map((snippet, idx) => (
                        <span key={idx} className="gs-snippet">
                          <span className="gs-snippet-text">
                            <HighlightedText
                              text={snippet.text}
                              query={data.query}
                              highlightRanges={logic.highlightRanges}
                            />
                          </span>
                          {snippet.lineHint && (
                            <span className="gs-snippet-hint">{snippet.lineHint}</span>
                          )}
                        </span>
                      ))}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        <div className={`gs-note ${styles.note}`} role="note" hidden={!showTruncated}>
          {copy.truncatedNote}
        </div>
      </div>
    </div>
  );
}
