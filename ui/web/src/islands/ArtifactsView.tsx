import { useEffect, useRef } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./ArtifactsView.module.css";

export interface ArtifactFilter {
  projectId?: string | null;
  workdir?: string | null;
}

export interface ArtifactCard {
  rel?: string;
  kind?: string;
  title?: string;
  workdir?: string;
  runId?: string;
  mtimeMs?: number | null;
  deckStale?: boolean;
  [key: string]: unknown;
}

export interface ArtifactsViewHost {
  getFilter?: () => ArtifactFilter;
  getHarnessSnapshot?: () => { availableProjects?: Array<{ id?: string; name?: string }> } | null;
  onOpenArtifacts?: () => void;
  onCloseArtifacts?: () => void;
  onOpenArtifact?: (card: ArtifactCard) => void;
  onNewArtifact?: () => void;
  onAnnounce?: (msg: string) => void;
}

export interface ArtifactsViewLogic {
  ARTIFACTS_EMPTY_COPY: string;
  artifactsQuery: (filter: ArtifactFilter) => string;
  shouldShowDeckStaleBadge: (card: ArtifactCard) => boolean;
  formatArtifactStamp: (mtimeMs?: number | null) => string;
  artifactWorkdirLabel: (workdir?: string) => string;
  humanizeHttpFailure: (status: number, fallback: string) => string;
}

export interface ArtifactsViewStoreState {
  open: boolean;
  filter: ArtifactFilter;
  cards: ArtifactCard[];
  loaded: boolean;
}

const KIND_ICON: Record<string, string> = {
  landing: "ph-browsers",
  spec: "ph-article",
  deck: "ph-presentation-chart",
  design: "ph-notebook",
};

export function ArtifactsView({
  store,
  host,
  logic,
}: {
  store: ExternalStore<ArtifactsViewStoreState>;
  host: ArtifactsViewHost;
  logic: ArtifactsViewLogic;
}) {
  const { open, filter, cards, loaded } = useExternalStore(store);
  const backBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      backBtnRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  const projectId = String(filter.projectId ?? "").trim();
  const projectList = host.getHarnessSnapshot?.()?.availableProjects;
  const projectName =
    projectId && Array.isArray(projectList)
      ? String(projectList.find((p) => p?.id === projectId)?.name ?? "").trim()
      : "";
  const heading = projectName ? `产物 · ${projectName}` : "产物";
  const showEmpty = open && loaded && cards.length === 0;

  return (
    <div id="artifacts-view" className={`artifacts-view ${styles.view}`} hidden={!open}>
      <div className={`artifacts-shell ${styles.shell}`}>
        <header className={`artifacts-head ${styles.head}`}>
          <button
            ref={backBtnRef}
            type="button"
            className={`btn btn--ghost artifacts-back ${styles.backBtn}`}
            aria-label="返回上一视图"
            onClick={() => host.onCloseArtifacts?.()}
          >
            <i className="ph ph-arrow-left" aria-hidden="true" />
            <span>返回</span>
          </button>
          <h2 className={`artifacts-title ${styles.title}`}>{heading}</h2>
          <button
            id="artifacts-new-btn"
            type="button"
            className="btn artifacts-new-btn"
            onClick={() => host.onNewArtifact?.()}
          >
            <i className="ph ph-plus" aria-hidden="true" />
            <span>新建</span>
          </button>
        </header>

        <div className={`artifacts-body ${styles.body}`}>
          <div className={`artifacts-grid ${styles.grid}`} role="list" hidden={cards.length === 0}>
            {cards.map((card, idx) => {
              const titleText = String(
                card.title || logic.artifactWorkdirLabel(card.rel) || "产物",
              );
              const metaBits = [
                logic.artifactWorkdirLabel(card.workdir),
                logic.formatArtifactStamp(card.mtimeMs),
              ].filter(Boolean);
              const stale = logic.shouldShowDeckStaleBadge(card);
              const icon = KIND_ICON[String(card.kind ?? "")] ?? "ph-file";

              return (
                <button
                  key={`${card.rel ?? ""}-${card.runId ?? ""}-${idx}`}
                  type="button"
                  className={`artifact-card ${styles.card}`}
                  role="listitem"
                  data-rel={String(card.rel ?? "")}
                  data-kind={String(card.kind ?? "")}
                  data-workdir={card.workdir ? String(card.workdir) : undefined}
                  data-run-id={card.runId ? String(card.runId) : undefined}
                  onClick={() => {
                    host.onOpenArtifact?.(card);
                    host.onAnnounce?.(`已打开产物：${card.title || card.rel}`);
                  }}
                >
                  <span className={`artifact-card-top ${styles.cardTop}`}>
                    <i className={`ph ${icon}`} aria-hidden="true" />
                    <strong className={`artifact-card-title ${styles.cardTitle}`}>
                      {titleText}
                    </strong>
                    {stale && (
                      <span className={`artifact-card-stale ${styles.staleBadge}`}>已过期</span>
                    )}
                  </span>
                  <span className={`artifact-card-meta ${styles.cardMeta}`}>
                    {metaBits.join(" · ")}
                  </span>
                </button>
              );
            })}
          </div>

          <div className={`artifacts-empty ${styles.empty}`} hidden={!showEmpty}>
            {showEmpty && (
              <>
                <div className="empty-icon" aria-hidden="true">
                  <i className="ph ph-folder" />
                </div>
                <p>{logic.ARTIFACTS_EMPTY_COPY}</p>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
