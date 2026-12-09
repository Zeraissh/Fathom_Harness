import { useEffect, useState } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./WorkspaceGitChip.module.css";

export interface GitSnapshot {
  present?: boolean;
  branch?: string | null;
  detached?: boolean;
  dirty?: boolean;
  root?: string;
  branches?: string[];
  github?: { owner?: string; repo?: string } | null;
}

export interface GithubPrReadyState {
  ready?: boolean;
  error?: string;
  head?: string;
  base?: string;
  defaultTitle?: string;
}

export interface GithubPrCopy {
  open: string;
  titleLabel: string;
  bodyLabel: string;
  submit: string;
  submitting: string;
  cancel: string;
  opened: string;
  titlePlaceholder: (head: string) => string;
  bodyPlaceholder: string;
  fromTo: (head: string, base: string) => string;
  networkError: string;
  createError: (status: number, fallback?: string) => string;
  readyError: (status: number, fallback?: string) => string;
}

export interface WorkspaceGitChipHost {
  getWorkdir?: () => string;
  getMcp?: () => { servers?: Array<{ name?: string; status?: string }> } | null;
  onAnnounce?: (msg: string) => void;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  trigger?: HTMLButtonElement | null;
  menu?: HTMLElement | null;
  triggerText?: HTMLElement | null;
}

export interface WorkspaceGitChipLogic {
  GITHUB_PR_API_URL: string;
  GITHUB_PR_COPY: GithubPrCopy;
  formatGitTriggerLabel: (git: GitSnapshot) => string;
  formatGitTitle: (git: GitSnapshot) => string;
  workspaceGitHonesty: (git: GitSnapshot, mcp: unknown) => { offerPr: boolean; note: string };
  githubPrReadyUrl: (workdir: string) => string;
  buildCreatePrPayload: (
    workdir: string,
    fields: { title?: string; body?: string; base?: string; head?: string },
  ) => Record<string, unknown>;
  prUrlFromResponse: (data: unknown) => string;
}

export interface WorkspaceGitChipStoreState {
  open: boolean;
  snapshot: GitSnapshot;
  mcp: unknown;
  busy: boolean;
  pendingDirty: { branch: string } | null;
  prReady: GithubPrReadyState | null;
  prBusy: boolean;
  prError: string;
  prUrl: string;
  prTitle: string;
  prBody: string;
}

export interface WorkspaceGitChipProps {
  store: ExternalStore<WorkspaceGitChipStoreState>;
  logic: WorkspaceGitChipLogic;
  onCheckout: (branch: string, dirtyAction?: "stash" | "discard") => void;
  onCancelDirty: () => void;
  onSubmitPr: (fields: { title: string; body: string }) => void;
}

export function WorkspaceGitChipMenu({
  store,
  logic,
  onCheckout,
  onCancelDirty,
  onSubmitPr,
}: WorkspaceGitChipProps) {
  const state = useExternalStore(store);
  const { open, snapshot, mcp, busy, pendingDirty, prReady, prBusy, prError, prUrl, prTitle, prBody } =
    state;

  const [draftTitle, setDraftTitle] = useState(prTitle || prReady?.defaultTitle || "");
  const [draftBody, setDraftBody] = useState(prBody || "");

  useEffect(() => {
    setDraftTitle(prTitle || prReady?.defaultTitle || "");
  }, [prTitle, prReady?.defaultTitle, open]);

  useEffect(() => {
    setDraftBody(prBody || "");
  }, [prBody, open]);

  if (!open || snapshot.present !== true) return null;

  if (pendingDirty) {
    const target = String(pendingDirty.branch ?? "").trim() || "目标分支";
    const from = String(snapshot.branch ?? "").trim();
    return (
      <div className={`git-dirty-prompt ${styles.dirtyPrompt}`}>
        <p className={`git-dirty-title ${styles.dirtyTitle}`}>有未提交的改动</p>
        <p className={`wd-menu-hint ${styles.hint}`}>
          {from ? `从 ${from} 切到 ${target} 前，要先处理当前工作区。` : `切换到 ${target} 前，要先处理当前工作区。`}
        </p>
        <div className={`git-dirty-actions ${styles.dirtyActions}`}>
          <button
            type="button"
            className="git-dirty-btn"
            data-dirty-action="stash"
            disabled={busy}
            onClick={() => onCheckout(pendingDirty.branch, "stash")}
          >
            暂存后切换
          </button>
          <button
            type="button"
            className="git-dirty-btn git-dirty-btn--discard"
            data-dirty-action="discard"
            disabled={busy}
            onClick={() => onCheckout(pendingDirty.branch, "discard")}
          >
            丢弃改动并切换
          </button>
          <button
            type="button"
            className="git-dirty-btn git-dirty-btn--cancel"
            data-dirty-action="cancel"
            disabled={busy}
            onClick={onCancelDirty}
          >
            取消
          </button>
        </div>
      </div>
    );
  }

  const honesty = logic.workspaceGitHonesty(snapshot, mcp);
  const branches = Array.isArray(snapshot.branches) ? snapshot.branches : [];
  const head = prReady?.head || snapshot.branch || "";
  const base = prReady?.base || "";
  const route = logic.GITHUB_PR_COPY.fromTo(head, base);

  return (
    <div className={styles.menuBody}>
      {snapshot.github?.owner && snapshot.github?.repo && (
        <p className={`wd-menu-hint ${styles.hint}`}>
          {`${snapshot.github.owner}/${snapshot.github.repo}`}
        </p>
      )}

      {honesty.note && (
        <p className={`wd-menu-hint git-honesty ${styles.hint}`}>{honesty.note}</p>
      )}

      {honesty.offerPr && (
        <div className="git-pr-host" data-github-pr-host="1">
          {prUrl ? (
            <a
              className="git-pr-link git-pr-opened"
              href={prUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {logic.GITHUB_PR_COPY.opened}
            </a>
          ) : prReady && prReady.ready === false ? (
            <p className={`wd-menu-hint git-honesty git-pr-error ${styles.prError}`}>
              {prReady.error || logic.GITHUB_PR_COPY.readyError(409)}
            </p>
          ) : (
            <>
              {prError && (
                <p className={`wd-menu-hint git-honesty git-pr-error ${styles.prError}`}>
                  {prError}
                </p>
              )}
              <form
                className={`git-pr-form ${styles.prForm}`}
                data-github-pr="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  onSubmitPr({ title: draftTitle, body: draftBody });
                }}
              >
                {route && (
                  <p className={`wd-menu-hint git-pr-route ${styles.hint}`}>{route}</p>
                )}
                <label className={`git-pr-label ${styles.prLabel}`}>
                  {logic.GITHUB_PR_COPY.titleLabel}
                  <input
                    type="text"
                    name="title"
                    className="git-pr-input"
                    placeholder={logic.GITHUB_PR_COPY.titlePlaceholder(head)}
                    value={draftTitle}
                    disabled={prBusy}
                    onChange={(e) => setDraftTitle(e.target.value)}
                  />
                </label>
                <label className={`git-pr-label ${styles.prLabel}`}>
                  {logic.GITHUB_PR_COPY.bodyLabel}
                  <textarea
                    name="body"
                    className="git-pr-input git-pr-body"
                    rows={3}
                    placeholder={logic.GITHUB_PR_COPY.bodyPlaceholder}
                    value={draftBody}
                    disabled={prBusy}
                    onChange={(e) => setDraftBody(e.target.value)}
                  />
                </label>
                <div className={`git-dirty-actions ${styles.dirtyActions}`}>
                  <button
                    type="submit"
                    className="git-dirty-btn"
                    data-pr-action="submit"
                    disabled={prBusy}
                  >
                    {prBusy ? logic.GITHUB_PR_COPY.submitting : logic.GITHUB_PR_COPY.submit}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      )}

      <div className={`wd-menu-list ${styles.branchList}`}>
        {branches.length === 0 ? (
          <p className={`wd-menu-hint ${styles.hint}`}>
            {snapshot.detached ? "游离 HEAD，没有本地分支可切" : "没有本地分支"}
          </p>
        ) : (
          branches.map((name) => {
            const current = name === snapshot.branch && !snapshot.detached;
            return (
              <button
                key={name}
                type="button"
                className={`git-option ${current ? "is-current" : ""}`}
                data-branch={name}
                disabled={current || busy}
                onClick={() => onCheckout(name)}
              >
                {name}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
