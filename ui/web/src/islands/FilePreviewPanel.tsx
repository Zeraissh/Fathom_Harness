import { useEffect, useRef } from "react";
import { useExternalStore, type ExternalStore } from "../bridge/store";
import styles from "./FilePreviewPanel.module.css";

export interface FilePreviewHost {
  onAnnounce?: (msg: string) => void;
}

export interface FilePreviewLogic {
  artifactRendererKind: (path: string) => string;
  rendererKindLabel: (kind: string) => string;
  artifactBasename: (path: string) => string;
  formatBytes: (bytes: number | null | undefined) => string;
  isOfficeKind: (kind: string) => boolean;
  officePreviewUrlFromFileUrl: (path: string, url: string) => string;
  renderPreviewBody: (
    bodyEl: HTMLElement,
    opts: {
      path: string;
      url: string;
      officePreviewUrl?: string;
      fetch?: ((input: string, init?: RequestInit) => Promise<Response>) | null;
      isStale: () => boolean;
    },
  ) => Promise<{ size?: number | null } | null | undefined>;
}

export interface FilePreviewStoreState {
  open: boolean;
  expanded: boolean;
  path: string;
  url: string;
  kind: string;
  sizeBytes: number | null;
  renderToken: number;
}

export interface FilePreviewPanelProps {
  store: ExternalStore<FilePreviewStoreState>;
  logic: FilePreviewLogic;
  fetchImpl: ((input: string, init?: RequestInit) => Promise<Response>) | null;
  onClose: () => void;
  onToggleExpand: () => void;
  onSizeResolved: (token: number, size: number | null) => void;
  isStaleToken: (token: number) => boolean;
}

export function FilePreviewPanel({
  store,
  logic,
  fetchImpl,
  onClose,
  onToggleExpand,
  onSizeResolved,
  isStaleToken,
}: FilePreviewPanelProps) {
  const { open, expanded, path, url, kind, sizeBytes, renderToken } = useExternalStore(store);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      closeBtnRef.current?.focus();
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    const bodyEl = bodyRef.current;
    if (!bodyEl) return;
    if (!open || !path || !url) {
      bodyEl.innerHTML = "";
      return;
    }
    void logic
      .renderPreviewBody(bodyEl, {
        path,
        url,
        officePreviewUrl: logic.isOfficeKind(kind)
          ? logic.officePreviewUrlFromFileUrl(path, url)
          : undefined,
        fetch: fetchImpl,
        isStale: () => isStaleToken(renderToken),
      })
      .then((result) => {
        if (result && !isStaleToken(renderToken)) {
          onSizeResolved(renderToken, result.size ?? null);
        }
      });
  }, [open, path, url, kind, renderToken, logic, fetchImpl, isStaleToken, onSizeResolved]);

  const baseName = path ? logic.artifactBasename(path) : "";
  const downloadHref = url ? `${url}${url.includes("?") ? "&" : "?"}download=1` : "#";

  return (
    <section
      id="file-preview-overlay"
      className={[
        "preview-dock preview-dock--overlay fp-overlay",
        styles.overlay,
        expanded ? "preview-dock--expanded" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      hidden={!open}
      role="dialog"
      aria-label="文件预览"
    >
      <header className={`ac-head pd-head ${styles.head}`}>
        <button
          ref={closeBtnRef}
          type="button"
          className="btn btn--ghost ac-close pd-collapse pd-close-label"
          aria-label="关闭预览"
          title="关闭预览，回到对话（Esc）"
          aria-keyshortcuts="Escape"
          aria-expanded={open}
          onClick={onClose}
        >
          <i className="ph ph-x" aria-hidden="true" />
          <span>关闭</span>
        </button>

        <div className={`ac-title ${styles.titleWrap}`}>
          <strong className={`ac-name ${styles.name}`} title={path}>
            {baseName}
          </strong>
          <span className={`ac-badge ${styles.badge}`}>
            {kind ? logic.rendererKindLabel(kind) : ""}
          </span>
          <span className={`ac-size ${styles.size}`} hidden={sizeBytes == null}>
            {sizeBytes != null ? logic.formatBytes(sizeBytes) : ""}
          </span>
        </div>

        <div className={`ac-actions ${styles.actions}`}>
          <a
            className="btn btn--ghost ac-download"
            href={downloadHref}
            download={baseName}
          >
            <i className="ph ph-download-simple" aria-hidden="true" />
            <span>下载</span>
          </a>
        </div>

        <button
          type="button"
          className="btn btn--ghost pd-expand"
          aria-pressed={expanded}
          aria-label={expanded ? "还原为停靠面板（Esc）" : "放大到整个主区"}
          onClick={onToggleExpand}
        >
          <i className={`ph ${expanded ? "ph-arrows-in" : "ph-arrows-out"}`} aria-hidden="true" />
          <span>{expanded ? "还原" : "放大"}</span>
        </button>
      </header>

      <div ref={bodyRef} className={`ac-body pd-body ${styles.body}`} />
    </section>
  );
}
