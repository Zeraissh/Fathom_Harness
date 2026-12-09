import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./SidebarRunList.module.css";

export interface SidebarRunRecord {
  runId: string;
  task: string;
  title?: string;
  recap?: string;
  status: string;
  stopReason?: string | null;
  verify?: boolean;
  host?: string;
  workdir?: string;
  projectId?: string;
  conversationTurn?: number;
  createdAt?: number;
  finishedAt?: number | null;
}

export interface SidebarRunMeta {
  unread?: boolean;
  recap?: string;
  startTime?: number;
  duration?: number | null;
}

export interface SidebarRunGroup {
  key: string;
  label: string;
  runs: SidebarRunRecord[];
}

export interface SidebarRunStateFace {
  label: string;
  tone: "ok" | "warn" | "bad" | "running" | string;
  hint: string | null;
}

export interface SidebarRunListLogic {
  groupRunsByWorkdir: (runs: SidebarRunRecord[], projects?: unknown[]) => SidebarRunGroup[];
  runItemStateFace: (run: SidebarRunRecord) => SidebarRunStateFace;
  resolveDisplayedTitle: (stored: string | undefined, task: string, max?: number) => string;
}

export interface SidebarRunListState {
  runs: SidebarRunRecord[];
  selectedRunId: string | null;
  metaMap: Map<string, SidebarRunMeta> | null;
  collapsed: Set<string>;
  projects: unknown[];
  onSelect: (runId: string) => void;
  onDelete?: (runId: string) => void;
  onToggle?: (groupKey: string) => void;
  onOpenArtifacts?: (projectId: string) => void;
}

function formatTimeShort(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const mins = Math.floor(ms / 60_000);
  const secs = Math.floor((ms % 60_000) / 1000);
  return `${mins}m${secs}s`;
}

export function SidebarRunList({
  store,
  logic,
}: {
  store: ExternalStore<SidebarRunListState>;
  logic: SidebarRunListLogic;
}) {
  const state = useExternalStore(store);
  const {
    runs,
    selectedRunId,
    metaMap,
    collapsed,
    projects,
    onSelect,
    onDelete,
    onToggle,
    onOpenArtifacts,
  } = state;

  if (runs.length === 0) {
    return <div className={`run-list-empty ${styles.empty}`}>尚无运行。</div>;
  }

  const groups = logic.groupRunsByWorkdir(runs, projects);

  return (
    <>
      {groups.map((g) => {
        const isCollapsed = collapsed.has(g.key);
        const projectId = String(g.key ?? "").startsWith("project:")
          ? String(g.key).slice("project:".length)
          : "";
        const showArtifacts = Boolean(projectId && typeof onOpenArtifacts === "function");

        return (
          <div
            key={g.key}
            className={`run-group ${styles.group} ${isCollapsed ? `run-group--collapsed ${styles.groupCollapsed}` : ""}`}
            role="group"
            aria-label={g.label}
            data-project-id={projectId || undefined}
          >
            <div
              className={`run-group-label ${styles.groupLabel}`}
              title={g.key === "(default)" ? "默认工作目录" : g.key}
              onClick={(e) => {
                if ((e.target as Element | null)?.closest?.(".run-group-artifacts")) return;
                e.preventDefault();
                e.stopPropagation();
                onToggle?.(g.key);
              }}
            >
              <button
                type="button"
                className={`run-group-identity ${styles.groupIdentity}`}
                aria-expanded={!isCollapsed}
              >
                <i
                  className={`ph ${isCollapsed ? "ph-caret-right" : "ph-caret-down"} run-group-caret`}
                  aria-hidden="true"
                />
                <i className="ph ph-folder-simple" aria-hidden="true" />
                <span className={`run-group-name ${styles.groupName}`}>{g.label}</span>
              </button>
              <span className={`run-group-actions ${styles.groupActions}`}>
                <button
                  type="button"
                  className="run-group-artifacts"
                  hidden={!showArtifacts}
                  aria-label="查看产物"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (projectId) onOpenArtifacts?.(projectId);
                  }}
                >
                  <i className="ph ph-folder-open" aria-hidden="true" />
                </button>
                <span className="run-group-count">{g.runs.length}</span>
              </span>
            </div>

            <div
              className={`run-group-items ${styles.items}`}
              role="listbox"
              aria-label={`${g.label}的对话`}
            >
              {g.runs.map((r) => {
                const meta = metaMap ? metaMap.get(r.runId) : null;
                const isSelected = r.runId === selectedRunId;
                const isUnread = Boolean(meta?.unread && !isSelected);
                const stateFace = logic.runItemStateFace(r);
                const recap = String(meta?.recap || r.recap || "").trim();
                const displayTitle = logic.resolveDisplayedTitle(r.title, r.task);
                const canDelete = r.status !== "running" && typeof onDelete === "function";

                return (
                  <div
                    key={r.runId}
                    className={[
                      "run-item",
                      isSelected ? "run-item--selected" : "",
                      isUnread ? "run-item--unread" : "",
                      r.status === "running" ? "run-item--running" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    role="option"
                    tabIndex={0}
                    aria-selected={isSelected}
                    data-run-id={r.runId}
                    onClick={(e) => {
                      if ((e.target as Element | null)?.closest?.(".run-item-delete")) return;
                      onSelect(r.runId);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelect(r.runId);
                      }
                    }}
                  >
                    <div className="run-item-status">
                      <span
                        className="run-item-unread"
                        hidden={!isUnread}
                        aria-label="已完成，尚未查看"
                      >
                        <i className="ph ph-sparkle" aria-hidden="true" />
                      </span>
                      <span className="verify-badge" hidden={!r.verify}>
                        核查
                      </span>
                      <span className="host-badge" hidden={r.host !== "cli"}>
                        CLI
                      </span>
                      <span
                        className={[
                          "run-item-state-label",
                          stateFace.tone === "running" ? "thinking-shimmer" : "",
                          stateFace.tone === "warn" ? "run-item-state-label--warn" : "",
                          stateFace.tone === "bad" ? "run-item-state-label--bad" : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        title={stateFace.hint || undefined}
                      >
                        {stateFace.label}
                      </span>
                    </div>

                    <div className="run-item-task" title={r.task}>
                      {displayTitle}
                    </div>

                    <div className="run-item-recap" hidden={!recap} title={recap || undefined}>
                      {recap}
                    </div>

                    <div className="run-item-meta">
                      <span className="run-item-turns">
                        {`${Math.max(1, Number(r.conversationTurn ?? 1))} 轮`}
                      </span>
                      <span className="run-item-time">
                        {meta && typeof meta.startTime === "number"
                          ? formatTimeShort(meta.startTime)
                          : ""}
                      </span>
                      <span className="run-item-duration">
                        {meta && meta.duration != null ? formatDuration(meta.duration) : ""}
                      </span>
                    </div>

                    <button
                      type="button"
                      className="run-item-delete"
                      hidden={!canDelete}
                      aria-label="删除对话"
                      title="删除对话"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onDelete?.(r.runId);
                      }}
                    >
                      <i className="ph ph-trash" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </>
  );
}
