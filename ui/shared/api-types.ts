/**
 * 前后端共享的 Web UI 协议与领域类型（Phase 1 · P1-2）。
 *
 * 原则：
 * - 纯类型声明（零运行时代码），服务端 `ui/*.ts` 与前端 `ui/web/**` 共同引用。
 * - 随着 Phase 2 拆分 `ui/server.ts` 与 Phase 3 逐模块迁移，逐步把分散在
 *   服务端与 `app.js` 里的隐式结构收拢到此文件，消除前后端字段漂移。
 */

/** 工作区双脸枚举（T16 后统一为 work | code；旧值 office 仅在迁移入口兼容） */
export type WorkspaceFace = "work" | "code";

/** 四套主题 + 跟随系统 */
export type ThemeMode = "auto" | "light" | "dark" | "graphite" | "contrast";

/** 运行状态 */
export type RunStatus =
  | "running"
  | "completed"
  | "failed"
  | "stopped"
  | "interrupted"
  | "incomplete";

/** 通知与待处理聚合条的五类事件 */
export type AttentionKind = "approval" | "question" | "plan_gate" | "run_end" | "budget";

export interface NotificationItem {
  id: string;
  runId: string;
  runTitle?: string;
  kind: AttentionKind;
  label: string;
  detail?: string;
  createdAt?: number;
  read?: boolean;
  resolved?: boolean;
  count?: number;
}

export interface NotificationStoreSnapshot {
  items: NotificationItem[];
  endedRunIds?: string[];
}

export interface AttentionSummary {
  total: number;
  pending: number;
  byKind: Partial<Record<AttentionKind, number>>;
  top: NotificationItem | null;
}

export interface AttentionBarCopy {
  title: string;
  detail: string;
}

/** 运行列表摘要（GET /api/runs） */
export interface RunMetaSummary {
  runId: string;
  task: string;
  title?: string;
  status: RunStatus;
  workspace?: WorkspaceFace;
  workdir?: string;
  parentRunId?: string;
  createdAt?: string;
  updatedAt?: string;
  packName?: string;
  unread?: boolean;
}

/** 改动文件条目（T28 前后端统一口径：仅计执行者成功写盘） */
export interface TouchedFileEntry {
  path: string;
  tool?: string;
  seq?: number;
  runId?: string;
}

/** SSE 事件信封（GET /api/runs/:id/events） */
export interface SseEventEnvelope {
  seq: number;
  ts?: number;
  source?: string;
  type: string;
  [key: string]: unknown;
}
