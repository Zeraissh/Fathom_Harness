import { Fragment, useEffect, useRef, useState } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./ActionDock.module.css";

export interface ResolvedTarget {
  field: string;
  requested: string;
  real?: string;
  lexical?: string;
  diverges?: boolean;
  error?: string;
}

export interface PendingApprovalRecord {
  approvalId?: string;
  toolUseId: string;
  name: string;
  input: unknown;
  status: "pending" | "allowed" | "denied" | "expired" | string;
  resolvedTargets?: ResolvedTarget[];
  grantPolicy?: {
    maxScope?: string;
    maxUses?: number;
    maxTtlMs?: number;
  };
  decidedAt?: number;
  reason?: string;
}

export interface QuestionItem {
  question: string;
  options: string[];
  recommended?: number;
  fallback: string;
}

export interface PendingQuestionRecord {
  id: string;
  status: string;
  questions: QuestionItem[];
}

export interface PendingPlanApproval {
  status: string;
}

export interface PlanFace {
  nodes?: Array<{
    id: string;
    title: string;
    description?: string;
    acceptance?: string[];
    dependsOn?: string[];
  }>;
}

export interface PendingHandoffRecord {
  id: string;
  status: string;
  summary: string;
  label: string;
  declineLabel: string;
}

export interface ChildAgentRecord {
  id: string;
  title: string;
  pendingApprovals: number;
}

export interface ActionDockCallbacks {
  onAllow?: (id: string) => void;
  onAllowAlways?: (id: string) => void;
  onDenyReason?: (id: string, reason: string) => void;
  onAnswer?: (answers: Array<string | null> | null) => void;
  onPlanDecision?: (decision: "approve" | "reject", opts?: { edits?: unknown[] }) => void;
  onHandoffDecision?: (decision: "accept" | "decline") => void;
  onSelectAgent?: (agentId: string) => void;
}

export interface ActionDockLogic {
  describeApprovalAction: (name: string, input: unknown) => string;
  runHasClosed: (state: unknown) => boolean;
  visiblePendingApprovals: (state: unknown) => PendingApprovalRecord[];
  deriveChildAgents: (state: unknown) => ChildAgentRecord[];
  renderPlanReviewHtml: (plan: PlanFace, opts: { revealAcceptance?: boolean; editable?: boolean }) => string;
  collectPlanGateEdits: (root: HTMLElement, nodes?: PlanFace["nodes"]) => unknown[];
}

export interface ActionDockStoreState {
  visible: boolean;
  runId: string | null;
  isRunning: boolean;
  runClosed: boolean;
  question: PendingQuestionRecord | null;
  planApproval: PendingPlanApproval | null;
  plan: PlanFace | null;
  planSubtaskCount: number;
  handoff: PendingHandoffRecord | null;
  pendingApprovals: PendingApprovalRecord[];
  childAgentsWithApprovals: ChildAgentRecord[];
  callbacks: ActionDockCallbacks;
}

function formatInputValue(input: unknown): string {
  if (typeof input === "string") return input;
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return String(input ?? "");
  }
}

function UserQuestionCard({
  question,
  onAnswer,
}: {
  question: PendingQuestionRecord;
  onAnswer?: (answers: Array<string | null> | null) => void;
}) {
  const [picked, setPicked] = useState<Record<number, string>>({});
  const [freeText, setFreeText] = useState<Record<number, string>>({});

  useEffect(() => {
    setPicked({});
    setFreeText({});
  }, [question.id]);

  const n = question.questions.length;

  const handleSend = () => {
    const answers = question.questions.map((_, i) => {
      const free = (freeText[i] ?? "").trim();
      if (free) return free;
      return picked[i] ?? null;
    });
    onAnswer?.(answers.some((a) => a !== null) ? answers : null);
  };

  return (
    <div className="user-question">
      <div className={`question-card ${styles.card}`}>
        <h3 className="rail-title">{`◆ 有 ${n} 个问题需要你定`}</h3>
        {question.questions.map((item, i) => (
          <fieldset key={i} className={`question-item ${styles.questionFieldset}`}>
            <legend className="question-legend">
              {n > 1 ? `${i + 1}. ` : ""}
              {item.question}
            </legend>
            <div className={`question-options ${styles.questionOptions}`}>
              {item.options.map((opt, j) => (
                <label key={j} className="question-opt">
                  <input
                    type="radio"
                    name={`q-${i}`}
                    value={opt}
                    checked={picked[i] === opt}
                    onChange={() => setPicked((prev) => ({ ...prev, [i]: opt }))}
                  />
                  <span>{opt}</span>
                  {item.recommended === j + 1 && <span className="question-badge">推荐</span>}
                </label>
              ))}
            </div>
            <label className="question-free-label" htmlFor={`q-free-${i}`}>
              或自己写
            </label>
            <input
              id={`q-free-${i}`}
              className="question-free"
              data-free={i}
              type="text"
              placeholder="不在上面的答案"
              value={freeText[i] ?? ""}
              onChange={(e) => setFreeText((prev) => ({ ...prev, [i]: e.target.value }))}
            />
            <p className="rail-note">{`不答这题就按：${item.fallback}`}</p>
          </fieldset>
        ))}
        <div className={`question-actions ${styles.actions}`}>
          <button
            type="button"
            className="btn btn--allow"
            data-action="send"
            onClick={handleSend}
          >
            提交答复
          </button>
          <button
            type="button"
            className="btn"
            data-action="skip"
            onClick={() => onAnswer?.(null)}
          >
            都让它自己定
          </button>
        </div>
      </div>
    </div>
  );
}

function PlanGateCard({
  plan,
  count,
  logic,
  onPlanDecision,
}: {
  plan: PlanFace | null;
  count: number;
  logic: ActionDockLogic;
  onPlanDecision?: ActionDockCallbacks["onPlanDecision"];
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const reviewHtml = plan
    ? logic.renderPlanReviewHtml(plan, { revealAcceptance: true, editable: true })
    : "";

  return (
    <div ref={hostRef} className="plan-gate">
      <div className={`plan-gate-card ${styles.card}`}>
        <h3 className="rail-title">◈ 计划待你签字</h3>
        <p className="plan-gate-body">
          计划已拆出 <strong>{count}</strong> 个子任务。
          下面每条短句都能改；批准时会带上你改过的字。批准后才会发射第一个子任务；此刻否决没有任何副作用。
        </p>
        {reviewHtml && (
          <div
            className="plan-gate-review"
            tabIndex={0}
            dangerouslySetInnerHTML={{ __html: reviewHtml }}
          />
        )}
        <div className={`plan-gate-actions ${styles.actions}`}>
          <button
            type="button"
            className="btn btn--allow"
            data-action="approve"
            onClick={() => {
              const edits = hostRef.current
                ? logic.collectPlanGateEdits(hostRef.current, plan?.nodes)
                : [];
              onPlanDecision?.("approve", edits.length ? { edits } : undefined);
            }}
          >
            批准并开跑
          </button>
          <button
            type="button"
            className="btn btn--deny"
            data-action="reject"
            onClick={() => onPlanDecision?.("reject")}
          >
            否决（中止本次运行）
          </button>
        </div>
      </div>
    </div>
  );
}

export function ActionDock({
  store,
  logic,
}: {
  store: ExternalStore<ActionDockStoreState>;
  logic: ActionDockLogic;
}) {
  const state = useExternalStore(store);
  const {
    visible,
    isRunning,
    runClosed,
    question,
    planApproval,
    plan,
    planSubtaskCount,
    handoff,
    pendingApprovals,
    childAgentsWithApprovals,
    callbacks,
  } = state;

  const [denyReasons, setDenyReasons] = useState<Record<string, string>>({});

  const showQuestion = Boolean(question && question.status === "pending");
  const showPlanGate = Boolean(planApproval && planApproval.status === "pending" && !runClosed);
  const showHandoff = Boolean(handoff && handoff.status === "pending");
  const showApprovals = pendingApprovals.length > 0;
  const showChildHint = childAgentsWithApprovals.length > 0;
  const childCount = childAgentsWithApprovals.reduce((sum, a) => sum + a.pendingApprovals, 0);

  return (
    <div className={`action-rail ${styles.rail}`} hidden={!visible}>
      {showQuestion && question && (
        <UserQuestionCard question={question} onAnswer={callbacks.onAnswer} />
      )}

      {showPlanGate && (
        <PlanGateCard
          plan={plan}
          count={planSubtaskCount}
          logic={logic}
          onPlanDecision={callbacks.onPlanDecision}
        />
      )}

      {showHandoff && handoff && (
        <div className="handoff-rail">
          <div className={`handoff-card ${styles.card}`}>
            <h3 className="rail-title">要不要接着做？</h3>
            <p className="handoff-summary">{handoff.summary}</p>
            <p className="rail-note">
              {isRunning
                ? "对话继续。等这次调试结束再换段。"
                : "对话不暂停。点了才开下一场；先不用就收起这张卡。"}
            </p>
            <div className={`handoff-actions ${styles.actions}`}>
              <button
                type="button"
                className="btn btn--allow"
                data-action="accept"
                disabled={isRunning}
                aria-disabled={isRunning ? "true" : undefined}
                onClick={() => {
                  if (!isRunning) callbacks.onHandoffDecision?.("accept");
                }}
              >
                {handoff.label}
              </button>
              <button
                type="button"
                className="btn"
                data-action="decline"
                onClick={() => callbacks.onHandoffDecision?.("decline")}
              >
                {handoff.declineLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className={`approval-cards ${styles.approvalList}`} hidden={!showApprovals}>
        {pendingApprovals.map((a) => {
          const cardId = a.approvalId || a.toolUseId;
          const isPending = a.status === "pending";
          const operable = isPending && isRunning;
          const reusable = a.grantPolicy?.maxScope === "exact-input";
          const targets = Array.isArray(a.resolvedTargets) ? a.resolvedTargets : [];
          const hasTargetWarn = targets.some((t) => t && (t.diverges || t.error));
          const human = logic.describeApprovalAction(a.name, a.input);
          const reasonVal = denyReasons[cardId] ?? "";

          return (
            <div
              key={cardId}
              className={`approval-card ${styles.card} ${!isPending ? "approval-card--resolved" : ""}`}
              data-approval-id={cardId}
              data-tool-name={a.name ?? ""}
            >
              <div className="approval-card-header">
                <span className="approval-tool-name">{human}</span>
              </div>

              <details className="approval-details">
                <summary>详情</summary>
                <pre className="approval-input">{formatInputValue(a.input)}</pre>
                <button
                  type="button"
                  className="btn btn--allow-always"
                  data-action="allow-always"
                  hidden={!(operable && reusable)}
                  title={
                    reusable
                      ? `最多复用 ${Number(a.grantPolicy?.maxUses ?? 0)} 次，最长 ${Math.round(Number(a.grantPolicy?.maxTtlMs ?? 0) / 60000)} 分钟`
                      : "该工具策略只允许单次审批"
                  }
                  onClick={() => callbacks.onAllowAlways?.(cardId)}
                >
                  短期允许相同参数
                </button>
              </details>

              {targets.length > 0 && (
                <div
                  className={`approval-resolved ${hasTargetWarn ? `approval-resolved--warn ${styles.resolvedWarn}` : ""}`}
                >
                  {targets.map((t, idx) => (
                    <Fragment key={idx}>
                      {idx > 0 && <br />}
                      {t.error ? (
                        <>
                          <strong>真实目标不可用</strong>
                          {`（${t.field}=${t.requested}）：${t.error}`}
                        </>
                      ) : (
                        <>
                          <strong>请求 → 真实</strong>
                          {`（${t.field}）：`}
                          <code>{t.requested}</code>
                          {" → "}
                          <code>{t.real ?? t.lexical ?? t.requested}</code>
                        </>
                      )}
                    </Fragment>
                  ))}
                </div>
              )}

              <div className={`approval-actions ${styles.actions}`} hidden={!operable}>
                <button
                  type="button"
                  className="btn btn--allow"
                  data-action="allow"
                  onClick={() => callbacks.onAllow?.(cardId)}
                >
                  允许
                </button>
                <button
                  type="button"
                  className="btn btn--deny"
                  data-action="deny"
                  onClick={() => callbacks.onDenyReason?.(cardId, reasonVal.trim())}
                >
                  拒绝
                </button>
                <input
                  className="deny-reason"
                  placeholder="拒绝理由（可选）"
                  aria-label={`拒绝 ${a.name} 的理由（可选）`}
                  data-fk={`approval:${cardId}:reason`}
                  value={reasonVal}
                  onChange={(e) =>
                    setDenyReasons((prev) => ({ ...prev, [cardId]: e.target.value }))
                  }
                />
              </div>
            </div>
          );
        })}
      </div>

      {showChildHint && childAgentsWithApprovals[0] && (
        <button
          type="button"
          className="child-approval-hint"
          data-agent-id={childAgentsWithApprovals[0].id}
          onClick={() => callbacks.onSelectAgent?.(childAgentsWithApprovals[0]!.id)}
        >
          {childAgentsWithApprovals.length === 1
            ? `子代理待批准：${childAgentsWithApprovals[0].title}`
            : `${childAgentsWithApprovals.length} 个子代理共 ${childCount} 项待批准`}
        </button>
      )}
    </div>
  );
}
