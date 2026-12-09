import { useEffect, useRef, useState } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./SchedulesView.module.css";
import { ThemedSelect } from "./settings/ThemedSelect";

export interface ScheduleRule {
  kind: string;
  at?: number;
  hhmm?: string;
  everyMs?: number;
  days?: number[];
}

export interface SchedulePreset {
  id: string;
  name: string;
  blurb: string;
  task: string;
  schedule: ScheduleRule;
}

export interface ScheduleEntry {
  id: string;
  name?: string;
  task: string;
  workdir?: string;
  projectId?: string;
  enabled?: boolean;
  schedule: ScheduleRule;
  nextRunAt?: number | null;
  createdAt?: number;
  lastRunId?: string | null;
  lastTrigger?: { outcome: string; note?: string | null } | null;
}

export interface SchedulesProject {
  id?: string;
  primaryWorkdir?: string;
  workdirs?: string[];
}

export interface SchedulesHarnessSnapshot {
  workdir?: string;
  availableWorkdirs?: string[];
}

export interface SchedulesViewHost {
  getHarnessSnapshot?: () => SchedulesHarnessSnapshot | null;
  getCurrentProject?: () => SchedulesProject | null;
  onOpenSchedules?: () => void;
  onCloseSchedules?: () => void;
  onOpenRun?: (runId: string) => void;
  onAnnounce?: (msg: string) => void;
}

export interface SchedulesCopy {
  empty: string;
  emptyProject: string;
  listError: (status: number, fallback?: string) => string;
  listNetworkError: string;
}

export interface SchedulesViewLogic {
  SCHEDULES_COPY: SchedulesCopy;
  SCHEDULE_PRESETS: SchedulePreset[];
  WEEKDAYS: number[];
  describeSchedule: (schedule: ScheduleRule, now?: number) => string;
  filterSchedulesByProject: (entries: ScheduleEntry[], projectId?: string | null) => ScheduleEntry[];
  countdownText: (nextRunAt: number | null | undefined, now: number) => string;
  lastTriggerLabel: (entry: ScheduleEntry) => { text: string; tone: string };
  summarizeTask: (task: string, max?: number) => string;
  buildCreatePayload: (
    input: Record<string, unknown>,
  ) => { ok: true; payload: Record<string, unknown> } | { ok: false; error: string };
  buildPresetPayload: (
    preset: SchedulePreset,
    ctx: { workdir?: string; projectId?: string; verify?: boolean },
  ) => { ok: true; payload: Record<string, unknown> } | { ok: false; error: string };
  humanizeHttpFailure: (status: number, fallback?: string) => string;
}

export interface SchedulesViewStoreState {
  open: boolean;
  entries: ScheduleEntry[];
  serverTime: number;
  formVisible: boolean;
  listError: string;
  loadFailed: boolean;
}

export interface SchedulesViewProps {
  store: ExternalStore<SchedulesViewStoreState>;
  host: SchedulesViewHost;
  logic: SchedulesViewLogic;
  onToggleForm: () => void;
  onHideForm: () => void;
  onApplyPreset: (preset: SchedulePreset) => Promise<void>;
  onCreateSchedule: (payload: Record<string, unknown>) => Promise<string | null>;
  onToggleEnabled: (entry: ScheduleEntry, enabled: boolean) => Promise<void>;
  onRunNow: (entry: ScheduleEntry) => Promise<void>;
  onDelete: (entry: ScheduleEntry) => Promise<void>;
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const KINDS = [
  { id: "once", label: "一次性", icon: "ph-calendar-dot" },
  { id: "daily", label: "每天", icon: "ph-calendar-check" },
  { id: "weekly", label: "每周", icon: "ph-calendar" },
  { id: "interval", label: "每隔几小时", icon: "ph-arrows-clockwise" },
] as const;

export function SchedulesView({
  store,
  host,
  logic,
  onToggleForm,
  onHideForm,
  onApplyPreset,
  onCreateSchedule,
  onToggleEnabled,
  onRunNow,
  onDelete,
}: SchedulesViewProps) {
  const { open, entries, serverTime, formVisible, listError, loadFailed } = useExternalStore(store);

  const backBtnRef = useRef<HTMLButtonElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);

  // Create form state
  const [name, setName] = useState("");
  const [task, setTask] = useState("");
  const [workdir, setWorkdir] = useState("");
  const [kind, setKind] = useState<string>("");
  const [onceVal, setOnceVal] = useState("");
  const [dailyVal, setDailyVal] = useState("09:30");
  const [weeklyDays, setWeeklyDays] = useState<number[]>(() => [...logic.WEEKDAYS]);
  const [weeklyVal, setWeeklyVal] = useState("08:00");
  const [intervalVal, setIntervalVal] = useState("2");
  const [verify, setVerify] = useState(false);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [runningIds, setRunningIds] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      backBtnRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  const snap = host.getHarnessSnapshot?.() ?? null;
  const availableDirs =
    Array.isArray(snap?.availableWorkdirs) && snap.availableWorkdirs.length
      ? snap.availableWorkdirs
      : typeof snap?.workdir === "string" && snap.workdir
        ? [snap.workdir]
        : [];

  useEffect(() => {
    if (formVisible) {
      setFormError("");
      const defaultDir =
        typeof snap?.workdir === "string" && snap.workdir
          ? snap.workdir
          : (availableDirs[0] ?? "");
      setWorkdir((prev) => (prev && availableDirs.includes(prev) ? prev : defaultDir));
      nameInputRef.current?.focus();
    }
  }, [formVisible, snap?.workdir, availableDirs.join("|")]);

  const rawProject = host.getCurrentProject?.() ?? null;
  const projectId =
    rawProject && typeof rawProject === "object" ? String(rawProject.id ?? "").trim() : "";

  const visible = logic.filterSchedulesByProject(entries, projectId || null);
  const sorted = [...visible].sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  const showEmpty = !formVisible && !loadFailed && visible.length === 0;
  const showListError = Boolean(listError) && !formVisible;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const built = logic.buildCreatePayload({
      name,
      task,
      workdir,
      verify,
      projectId: projectId || undefined,
      kind,
      onceAtMs: onceVal ? new Date(onceVal).getTime() : null,
      dailyHhmm: dailyVal,
      weeklyHhmm: weeklyVal,
      weeklyDays,
      intervalHours: intervalVal,
    });
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      const err = await onCreateSchedule(built.payload);
      if (err) {
        setFormError(err);
      } else {
        setName("");
        setTask("");
        setFormError("");
        onHideForm();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRunNowClick = async (entry: ScheduleEntry) => {
    setRunningIds((prev) => new Set(prev).add(entry.id));
    try {
      await onRunNow(entry);
    } finally {
      setRunningIds((prev) => {
        const next = new Set(prev);
        next.delete(entry.id);
        return next;
      });
    }
  };

  return (
    <div id="schedules-view" className={`schedules-view ${styles.view}`} hidden={!open}>
      <div className={`schedules-shell ${styles.shell}`}>
        <header className={`schedules-head ${styles.head}`}>
          <button
            ref={backBtnRef}
            type="button"
            className={`btn btn--ghost schedules-back ${styles.backBtn}`}
            aria-label="返回上一视图"
            onClick={() => host.onCloseSchedules?.()}
          >
            <i className="ph ph-arrow-left" aria-hidden="true" />
            <span>返回</span>
          </button>
          <h2 className={`schedules-title ${styles.title}`}>定时任务</h2>
          <button
            id="schedules-new-btn"
            type="button"
            className="btn schedules-new-btn"
            onClick={onToggleForm}
          >
            <i className="ph ph-plus" aria-hidden="true" />
            <span>新任务</span>
          </button>
        </header>

        <div className={`schedules-body ${styles.body}`}>
          <p
            id="schedules-list-error"
            className={`schedules-form-error ${styles.error}`}
            role="alert"
            hidden={!showListError}
          >
            {listError}
          </p>

          <div className={`schedules-list ${styles.list}`}>
            {sorted.map((entry) => {
              const displayName = entry.name || logic.summarizeTask(entry.task, 24);
              const label = logic.lastTriggerLabel(entry);
              const nextText = entry.enabled
                ? `下次运行：${logic.countdownText(entry.nextRunAt, serverTime)}`
                : "已停用";
              const isRunningNow = runningIds.has(entry.id);

              return (
                <article
                  key={entry.id}
                  className={`schedule-card ${styles.card}`}
                  data-schedule-id={entry.id}
                >
                  <div className={`schedule-card-main ${styles.cardMain}`}>
                    <strong className="schedule-card-name">{displayName}</strong>
                    <p className="schedule-card-task">{logic.summarizeTask(entry.task)}</p>
                    <div className={`schedule-card-meta ${styles.cardMeta}`}>
                      <span className="schedule-card-rule">
                        <i className="ph ph-clock" aria-hidden="true" />
                        <span>{logic.describeSchedule(entry.schedule, serverTime)}</span>
                      </span>
                      <span className="schedule-card-next">
                        <i className="ph ph-hourglass" aria-hidden="true" />
                        <span>{nextText}</span>
                      </span>
                      <span className={`schedule-card-last schedule-card-last--${label.tone}`}>
                        {entry.lastRunId && typeof host.onOpenRun === "function" ? (
                          <button
                            type="button"
                            className="schedule-card-last-link"
                            onClick={() => host.onOpenRun?.(entry.lastRunId!)}
                          >
                            <i className="ph ph-arrow-square-out" aria-hidden="true" />
                            <span>{`上次运行：${label.text}`}</span>
                          </button>
                        ) : (
                          `上次运行：${label.text}`
                        )}
                      </span>
                    </div>
                  </div>

                  <div className={`schedule-card-actions ${styles.cardActions}`}>
                    <label className="settings-toggle schedule-card-toggle">
                      <input
                        type="checkbox"
                        checked={entry.enabled === true}
                        aria-label={`启用或停用「${displayName}」`}
                        onChange={(e) => void onToggleEnabled(entry, e.target.checked)}
                      />
                      <span>启用</span>
                    </label>

                    <button
                      type="button"
                      className="btn btn--ghost schedule-card-run"
                      disabled={isRunningNow}
                      onClick={() => void handleRunNowClick(entry)}
                    >
                      <i className="ph ph-play" aria-hidden="true" />
                      <span>立即运行</span>
                    </button>

                    <button
                      type="button"
                      className="btn btn--ghost schedule-card-delete"
                      aria-label={`删除「${displayName}」`}
                      onClick={() => void onDelete(entry)}
                    >
                      <i className="ph ph-trash" aria-hidden="true" />
                      <span>删除</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="schedules-empty" hidden={!showEmpty}>
            <div className="schedules-empty-lead">
              <div className="empty-icon" aria-hidden="true">
                <i className="ph ph-clock-countdown" />
              </div>
              <p>
                {projectId ? logic.SCHEDULES_COPY.emptyProject : logic.SCHEDULES_COPY.empty}
              </p>
            </div>
            <div className={`schedules-presets ${styles.presets}`} role="list">
              {logic.SCHEDULE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`schedule-preset ${styles.preset}`}
                  data-preset-id={preset.id}
                  role="listitem"
                  onClick={() => void onApplyPreset(preset)}
                >
                  <strong className="schedule-preset-name">{preset.name}</strong>
                  <span className="schedule-preset-when">
                    {logic.describeSchedule(preset.schedule)}
                  </span>
                  <span className="schedule-preset-blurb">{preset.blurb}</span>
                </button>
              ))}
            </div>
          </div>

          <form
            id="schedules-form"
            className={`schedules-form ${styles.form}`}
            hidden={!formVisible}
            noValidate
            onSubmit={(e) => void handleSubmit(e)}
          >
            <h3 className="schedules-form-title">新建定时任务</h3>

            <div className={`schedules-field ${styles.field}`}>
              <label htmlFor="schedules-form-name">名称</label>
              <input
                ref={nameInputRef}
                id="schedules-form-name"
                type="text"
                className={styles.input}
                placeholder="可选——缺省取任务描述前 24 字"
                maxLength={60}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div className={`schedules-field ${styles.field}`}>
              <label htmlFor="schedules-form-task">任务描述</label>
              <textarea
                id="schedules-form-task"
                rows={4}
                className={styles.input}
                placeholder="例如：拉取今天的 AI 行业新闻，整理成 5 条摘要写入 daily-news.md"
                value={task}
                onChange={(e) => setTask(e.target.value)}
              />
            </div>

            <div className={`schedules-field ${styles.field}`}>
              <label htmlFor="schedules-form-workdir">工作目录</label>
              <ThemedSelect
                id="schedules-form-workdir"
                ariaLabel="工作目录"
                value={workdir}
                options={availableDirs.map((d) => ({ value: d, label: d }))}
                onChange={setWorkdir}
              />
            </div>

            <fieldset className={`schedules-kind-grid ${styles.kindGrid}`}>
              <legend className="sr-only">调度类型</legend>
              {KINDS.map((k) => (
                <label
                  key={k.id}
                  className={`schedules-kind-option ${styles.kindOption} ${kind === k.id ? styles.kindOptionActive : ""}`}
                >
                  <input
                    type="radio"
                    name="schedules-kind"
                    value={k.id}
                    checked={kind === k.id}
                    onChange={() => setKind(k.id)}
                  />
                  <i className={`ph ${k.icon}`} aria-hidden="true" />
                  <span>{k.label}</span>
                </label>
              ))}
            </fieldset>

            <div className={`schedules-field ${styles.field}`} data-for-kind="once" hidden={kind !== "once"}>
              <label htmlFor="schedules-form-once">触发时间</label>
              <input
                id="schedules-form-once"
                type="datetime-local"
                className={styles.input}
                value={onceVal}
                onChange={(e) => setOnceVal(e.target.value)}
              />
            </div>

            <div className={`schedules-field ${styles.field}`} data-for-kind="daily" hidden={kind !== "daily"}>
              <label htmlFor="schedules-form-daily">每天时刻</label>
              <input
                id="schedules-form-daily"
                type="time"
                className={styles.input}
                value={dailyVal}
                onChange={(e) => setDailyVal(e.target.value)}
              />
            </div>

            <div className={`schedules-field ${styles.field}`} data-for-kind="weekly" hidden={kind !== "weekly"}>
              <label htmlFor="schedules-form-weekly-days">星期</label>
              <div id="schedules-form-weekly-days" className={`schedules-weekly-days ${styles.weeklyDays}`}>
                {WEEKDAY_LABELS.map((lbl, day) => {
                  const checked = weeklyDays.includes(day);
                  return (
                    <label key={day} className={`schedules-weekly-day ${styles.weeklyDay}`}>
                      <input
                        type="checkbox"
                        value={String(day)}
                        checked={checked}
                        onChange={(e) => {
                          setWeeklyDays((prev) =>
                            e.target.checked
                              ? [...prev, day]
                              : prev.filter((d) => d !== day),
                          );
                        }}
                      />
                      <span>{lbl}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className={`schedules-field ${styles.field}`} data-for-kind="weekly" hidden={kind !== "weekly"}>
              <label htmlFor="schedules-form-weekly">每周时刻</label>
              <input
                id="schedules-form-weekly"
                type="time"
                className={styles.input}
                value={weeklyVal}
                onChange={(e) => setWeeklyVal(e.target.value)}
              />
            </div>

            <div className={`schedules-field ${styles.field}`} data-for-kind="interval" hidden={kind !== "interval"}>
              <label htmlFor="schedules-form-interval">间隔小时数</label>
              <input
                id="schedules-form-interval"
                type="number"
                className={styles.input}
                min={1}
                max={720}
                step={1}
                value={intervalVal}
                onChange={(e) => setIntervalVal(e.target.value)}
              />
            </div>

            <div className={`schedules-field ${styles.field}`}>
              <label className="settings-toggle">
                <input
                  id="schedules-form-verify"
                  type="checkbox"
                  checked={verify}
                  onChange={(e) => setVerify(e.target.checked)}
                />
                <span>独立核查</span>
              </label>
              <p className="settings-field-hint">
                开启后，每次定时运行结束前由独立核查角色验一遍产物。
              </p>
            </div>

            <p
              id="schedules-form-error"
              className={`schedules-form-error ${styles.error}`}
              role="alert"
              hidden={!formError}
            >
              {formError}
            </p>

            <div className={`schedules-form-actions ${styles.formActions}`}>
              <button type="submit" className="btn" disabled={submitting}>
                创建
              </button>
              <button type="button" className="btn btn--ghost" onClick={onHideForm}>
                取消
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
