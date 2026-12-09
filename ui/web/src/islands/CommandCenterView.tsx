import { useEffect, useRef } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./CommandCenterView.module.css";

export interface DecisionCard {
  id: string;
  runId: string;
  title: string;
  kind: string;
  kindLabel: string;
  detail?: string;
  waitingMs: number;
}

export interface RunningCard {
  runId: string;
  title: string;
  turn: number | null;
  elapsedMs: number | null;
  lastTool?: { name: string; summary?: string } | null;
}

export interface FinishedCard {
  runId: string;
  title: string;
  tier: string;
  tone: "ok" | "warn" | "bad" | "info" | string;
  finishedAt: number;
  durationMs: number | null;
}

export interface BoardModel {
  stats: { running: number; deciding: number; doneToday: number };
  columns: {
    decision: DecisionCard[];
    running: RunningCard[];
    finished: FinishedCard[];
  };
  autoApprovedWrites?: string[];
  empty: boolean;
}

export interface SpendFace {
  todayMoney: string;
  todayUsed: string;
  thisRunText?: string | null;
  chipText: string;
  chipTitle: string;
  chipAria?: string;
}

export interface CommandCenterHost {
  getRuns?: () => unknown[];
  getRunState?: (runId: string) => unknown;
  getDecisionItems?: () => unknown[];
  isStopping?: (runId: string) => boolean;
  getUsageReport?: () => unknown;
  getSelectedRunCost?: () => unknown;
  onOpenUsage?: () => void;
  onOpenBoard?: () => void;
  onCloseBoard?: () => void;
  onOpenConversation?: (runId: string) => void;
  onRevealDock?: (runId: string) => void;
  onStopRun?: (runId: string) => void;
  onNewChat?: () => void;
  onAnnounce?: (msg: string) => void;
}

export interface CommandCenterLogic {
  DECISION_KIND_META: Record<string, { label: string; icon: string }>;
  DEFAULT_TICK_MS?: number;
  deriveBoardModel: (input: {
    runs: unknown[];
    getState: (runId: string) => unknown;
    decisionItems: unknown[];
    now: number;
  }) => BoardModel;
  deriveSpendFace: (input: { usage: unknown; runCost: unknown; now: number }) => SpendFace;
  paintHomeSpend: (el: HTMLElement | null, face: SpendFace) => SpendFace;
  formatElapsed: (ms: number | null | undefined) => string;
  formatRelTime: (at: number, now: number) => string;
}

export interface CommandCenterStoreState {
  open: boolean;
  model: BoardModel;
  spend: SpendFace;
  nowMs: number;
}

export interface CommandCenterViewProps {
  store: ExternalStore<CommandCenterStoreState>;
  host: CommandCenterHost;
  logic: CommandCenterLogic;
}

const TONE_BADGE_CLASS: Record<string, string> = {
  ok: `cc-badge--ok ${styles.badgeOk}`,
  warn: `cc-badge--warn ${styles.badgeWarn}`,
  bad: `cc-badge--bad ${styles.badgeBad}`,
  info: `cc-badge--info ${styles.badgeInfo}`,
};

export function CommandCenterView({ store, host, logic }: CommandCenterViewProps) {
  const { open, model, spend, nowMs } = useExternalStore(store);
  const backBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      backBtnRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  const decisionCards = model.columns.decision;
  const runningCards = model.columns.running;
  const finishedCards = model.columns.finished;
  const autoWrites = model.autoApprovedWrites ?? [];
  const decisionEmptyText = autoWrites.length
    ? `已自动放行：写了 ${autoWrites.slice(0, 4).join("、")}`
    : "没有等你决定的事";

  return (
    <div id="command-center-view" className={`cc-view ${styles.view}`} hidden={!open}>
      <div className={`cc-shell ${styles.shell}`}>
        <header className={`cc-head ${styles.head}`}>
          <button
            ref={backBtnRef}
            type="button"
            className={`btn btn--ghost cc-back ${styles.backBtn}`}
            aria-label="返回上一视图"
            onClick={() => host.onCloseBoard?.()}
          >
            <i className="ph ph-arrow-left" aria-hidden="true" />
            <span>返回</span>
          </button>
          <h2 className={`cc-title ${styles.title}`}>指挥中心</h2>
        </header>

        <div className={styles.barRow}>
          <div
            className={`cc-stats ${styles.stats}`}
            role="status"
            hidden={model.empty}
            aria-label={`运行中 ${model.stats.running}，待决定 ${model.stats.deciding}，今日完成 ${model.stats.doneToday}`}
          >
            <div className={`cc-stat ${styles.stat}`} data-stat="running">
              <span className={`cc-stat-num ${styles.statNum}`}>{model.stats.running}</span>
              <span className={`cc-stat-label ${styles.statLabel}`}>运行中</span>
            </div>
            <div
              className={`cc-stat ${styles.stat} ${model.stats.deciding > 0 ? `cc-stat--hot ${styles.statHot}` : ""}`}
              data-stat="deciding"
            >
              <span className={`cc-stat-num ${styles.statNum}`}>{model.stats.deciding}</span>
              <span className={`cc-stat-label ${styles.statLabel}`}>待决定</span>
            </div>
            <div className={`cc-stat ${styles.stat}`} data-stat="doneToday">
              <span className={`cc-stat-num ${styles.statNum}`}>{model.stats.doneToday}</span>
              <span className={`cc-stat-label ${styles.statLabel}`}>今日完成</span>
            </div>
          </div>

          <div
            className={`cc-spend ${styles.spend}`}
            data-spend="board"
            role="status"
            aria-label={spend.chipAria || spend.chipTitle}
          >
            <button
              type="button"
              className={`cc-spend-chip ${styles.spendChip}`}
              data-spend="today"
              onClick={() => host.onOpenUsage?.()}
            >
              <span className={`cc-stat-num ${styles.statNum}`} data-spend-today-money="">
                {spend.todayMoney}
              </span>
              <span className={`cc-stat-label ${styles.statLabel}`}>今日花费</span>
            </button>
            <span className={`cc-spend-used ${styles.spendMeta}`} data-spend-today-used="">
              {spend.todayUsed}
            </span>
            <span
              className={`cc-spend-run ${styles.spendMeta}`}
              data-spend-this-run=""
              hidden={!spend.thisRunText}
            >
              {spend.thisRunText ?? ""}
            </span>
          </div>
        </div>

        <div className={`cc-board ${styles.board}`} hidden={model.empty}>
          {/* 栏一：待你决定 */}
          <section className={`cc-column ${styles.column}`} data-col="decision">
            <div className={`cc-column-head ${styles.columnHead}`}>
              <h3 className={`cc-column-title ${styles.columnTitle}`}>待你决定</h3>
              <span className={`cc-column-count ${styles.columnCount}`} hidden={decisionCards.length === 0}>
                {decisionCards.length}
              </span>
            </div>
            <div className={`cc-column-body ${styles.columnBody}`}>
              {decisionCards.map((card) => (
                <button
                  key={`${card.id}-${card.runId}`}
                  type="button"
                  className={`cc-card cc-card--decision ${styles.card}`}
                  data-run-id={card.runId}
                  data-kind={card.kind}
                  onClick={() => {
                    if (typeof host.onRevealDock === "function") host.onRevealDock(card.runId);
                    else host.onOpenConversation?.(card.runId);
                    host.onAnnounce?.(`已打开待决定项：${card.title || card.runId}`);
                  }}
                >
                  <span className={`cc-card-top ${styles.cardTop}`}>
                    <i
                      className={`ph ${logic.DECISION_KIND_META[card.kind]?.icon ?? "ph-bell"}`}
                      aria-hidden="true"
                    />
                    <span className={`cc-card-title ${styles.cardTitle}`}>
                      {card.title || "（会话已删除）"}
                    </span>
                    <span className={`cc-badge cc-badge--warn ${styles.badge} ${styles.badgeWarn}`}>
                      {card.kindLabel}
                    </span>
                  </span>
                  <span className={`cc-card-meta ${styles.cardMeta}`}>
                    已等待 {logic.formatElapsed(card.waitingMs)}
                  </span>
                  {card.detail && (
                    <span className={`cc-card-detail ${styles.cardDetail}`}>{card.detail}</span>
                  )}
                </button>
              ))}
            </div>
            <p className={`cc-column-empty ${styles.columnEmpty}`} hidden={decisionCards.length > 0}>
              {decisionEmptyText}
            </p>
          </section>

          {/* 栏二：运行中 */}
          <section className={`cc-column ${styles.column}`} data-col="running">
            <div className={`cc-column-head ${styles.columnHead}`}>
              <h3 className={`cc-column-title ${styles.columnTitle}`}>运行中</h3>
              <span className={`cc-column-count ${styles.columnCount}`} hidden={runningCards.length === 0}>
                {runningCards.length}
              </span>
            </div>
            <div className={`cc-column-body ${styles.columnBody}`}>
              {runningCards.map((card) => {
                const stopping = Boolean(host.isStopping?.(card.runId));
                const metaBits = [
                  card.turn !== null ? `第 ${card.turn} 轮` : "轮数未知",
                  card.elapsedMs !== null ? `已耗时 ${logic.formatElapsed(card.elapsedMs)}` : "耗时未知",
                ];
                const toolText = card.lastTool
                  ? card.lastTool.summary
                    ? `${card.lastTool.name} · ${card.lastTool.summary}`
                    : card.lastTool.name
                  : null;
                return (
                  <div
                    key={card.runId}
                    className={`cc-card cc-card--running ${styles.card}`}
                    data-run-id={card.runId}
                  >
                    <button
                      type="button"
                      className={`cc-card-open ${styles.cardOpen}`}
                      onClick={() => {
                        host.onOpenConversation?.(card.runId);
                        host.onAnnounce?.(`已打开运行：${card.title || card.runId}`);
                      }}
                    >
                      <span className={`cc-card-top ${styles.cardTop}`}>
                        <i className="ph ph-circle-notch" aria-hidden="true" />
                        <span className={`cc-card-title ${styles.cardTitle}`}>
                          {card.title || card.runId}
                        </span>
                        <span className={`cc-badge cc-badge--info ${styles.badge} ${styles.badgeInfo}`}>
                          运行中
                        </span>
                      </span>
                      <span className={`cc-card-meta ${styles.cardMeta}`}>{metaBits.join(" · ")}</span>
                      {toolText && (
                        <span className={`cc-card-detail ${styles.cardDetail}`}>最近：{toolText}</span>
                      )}
                    </button>
                    <div className={`cc-card-actions ${styles.cardActions}`}>
                      <button
                        type="button"
                        className="btn btn--ghost cc-stop-btn"
                        disabled={stopping}
                        aria-label={`停止运行：${card.title || card.runId}`}
                        onClick={() => {
                          host.onStopRun?.(card.runId);
                          host.onAnnounce?.(`已请求停止：${card.title || card.runId}`);
                        }}
                      >
                        <i className="ph ph-stop" aria-hidden="true" />
                        <span>{stopping ? "停止中…" : "停止"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <p className={`cc-column-empty ${styles.columnEmpty}`} hidden={runningCards.length > 0}>
              没有正在运行的任务
            </p>
          </section>

          {/* 栏三：最近完成 */}
          <section className={`cc-column ${styles.column}`} data-col="finished">
            <div className={`cc-column-head ${styles.columnHead}`}>
              <h3 className={`cc-column-title ${styles.columnTitle}`}>最近完成</h3>
              <span className={`cc-column-count ${styles.columnCount}`} hidden={finishedCards.length === 0}>
                {finishedCards.length}
              </span>
            </div>
            <div className={`cc-column-body ${styles.columnBody}`}>
              {finishedCards.map((card) => {
                const bits = [logic.formatRelTime(card.finishedAt, nowMs)];
                if (card.durationMs !== null) bits.push(`耗时 ${logic.formatElapsed(card.durationMs)}`);
                return (
                  <button
                    key={card.runId}
                    type="button"
                    className={`cc-card cc-card--finished ${styles.card}`}
                    data-run-id={card.runId}
                    onClick={() => {
                      host.onOpenConversation?.(card.runId);
                      host.onAnnounce?.(`已打开会话：${card.title || card.runId}`);
                    }}
                  >
                    <span className={`cc-card-top ${styles.cardTop}`}>
                      <i className="ph ph-flag-checkered" aria-hidden="true" />
                      <span className={`cc-card-title ${styles.cardTitle}`}>
                        {card.title || card.runId}
                      </span>
                      <span
                        className={`cc-badge ${styles.badge} ${TONE_BADGE_CLASS[card.tone] ?? TONE_BADGE_CLASS.info}`}
                      >
                        {card.tier}
                      </span>
                    </span>
                    <span className={`cc-card-meta ${styles.cardMeta}`}>{bits.join(" · ")}</span>
                  </button>
                );
              })}
            </div>
            <p className={`cc-column-empty ${styles.columnEmpty}`} hidden={finishedCards.length > 0}>
              最近 24 小时还没有完成的任务
            </p>
          </section>
        </div>

        <div className={`cc-empty ${styles.empty}`} hidden={!model.empty}>
          <div className={`cc-empty-icon ${styles.emptyIcon}`} aria-hidden="true">
            <i className="ph ph-squares-four" />
          </div>
          <p className={`cc-empty-text ${styles.emptyText}`}>一切尽在掌握——没有运行中的任务</p>
          <button
            type="button"
            className="btn btn--primary cc-empty-action"
            onClick={() => {
              host.onAnnounce?.("开始新建任务");
              host.onNewChat?.();
            }}
          >
            <i className="ph ph-plus" aria-hidden="true" />
            <span>新建任务</span>
          </button>
        </div>
      </div>
    </div>
  );
}
