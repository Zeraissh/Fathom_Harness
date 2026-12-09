import React, { useSyncExternalStore } from "react";
import type { ExternalStore } from "../bridge/store";
import styles from "./StarterGallery.module.css";

export interface StarterJobSpec {
  label: string;
  hint?: string;
  text: string;
  design?: boolean;
  plan?: boolean;
}

export interface DesignSampleSpec {
  id: string;
  title: string;
  hint?: string;
  thumb: string;
  designId?: string;
  template?: string;
  needsImages?: boolean;
}

export interface DesignLookSpec {
  id: string;
  label: string;
  prompt: string;
  bg: string;
  fg: string;
  accent: string;
}

export interface InstalledFilePack {
  name?: string;
  description?: string;
}

export interface StarterGalleryOpts {
  selectedTemplate?: string | null;
  workspaceFace?: string;
  workCatalogOpen?: boolean;
  designModeActive?: boolean;
  selectedDesignTab?: string;
  selectedDesignId?: string | null;
  selectedDesignSample?: string | null;
  selectedDesignLook?: string | null;
  selectedDesignFilePack?: string | null;
  installedFilePacks?: InstalledFilePack[];
  designRouteHint?: string | null;
  visionConfigured?: boolean;
}

export interface StarterGalleryLogic {
  CODE_STARTER_JOBS: readonly StarterJobSpec[];
  WORK_STARTER_JOBS: readonly StarterJobSpec[];
  WORK_MORE_DRAFTS: { title: string; hint?: string };
  DESIGN_MODE_TABS: readonly string[];
  DESIGN_LOOKS: readonly DesignLookSpec[];
  normalizeWorkspaceFace(face?: string): string;
  designTabLabel(tab: string): string;
  designSamplesForTab(tab: string): readonly DesignSampleSpec[];
  designLookById(id: string): DesignLookSpec | null;
  designSampleBlockedReason(sample: DesignSampleSpec, visionConfigured?: boolean): string;
}

export interface StarterGalleryStoreState {
  opts: StarterGalleryOpts | null;
}

function SampleThumb({ kind }: { kind: string }) {
  switch (kind) {
    case "landing":
      return (
        <>
          <span className="dst-nav"><span /><span /><span /></span>
          <span className="dst-hero">
            <span className="dst-bar" />
            <span className="dst-title" />
            <span className="dst-cta" />
          </span>
          <span className="dst-feats"><span /><span /><span /></span>
        </>
      );
    case "mobile":
      return (
        <span className="dst-phone">
          <span className="dst-notch" />
          <span className="dst-status" />
          <span className="dst-title" />
          <span className="dst-line" />
          <span className="dst-line dst-line--short" />
          <span className="dst-dock"><span /><span /><span /><span /></span>
        </span>
      );
    case "cube":
      return (
        <>
          <span className="dst-stage" />
          <span className="dst-cube">
            <span className="dst-face dst-face-a" />
            <span className="dst-face dst-face-b" />
            <span className="dst-face dst-face-c" />
          </span>
        </>
      );
    case "dashboard":
      return (
        <>
          <span className="dst-side" />
          <span className="dst-main">
            <span className="dst-kicker" />
            <span className="dst-grid"><span /><span /><span /><span /></span>
          </span>
        </>
      );
    case "deck":
      return (
        <>
          <span className="dst-kicker" />
          <span className="dst-title" />
          <span className="dst-line" />
          <span className="dst-line dst-line--short" />
        </>
      );
    case "magazine":
      return (
        <>
          <span className="dst-mast" />
          <span className="dst-photo" />
          <span className="dst-cols"><span /><span /></span>
        </>
      );
    case "bullets":
      return (
        <>
          <span className="dst-title" />
          <span className="dst-bullets"><span /><span /><span /></span>
        </>
      );
    case "doc":
      return (
        <>
          <span className="dst-title" />
          <span className="dst-line" />
          <span className="dst-line" />
          <span className="dst-line" />
          <span className="dst-line dst-line--short" />
        </>
      );
    case "okr":
      return (
        <>
          <span className="dst-title" />
          <span className="dst-grid dst-grid--3"><span /><span /><span /></span>
        </>
      );
    case "poster":
      return (
        <span className="dst-poster">
          <span className="dst-title" />
        </span>
      );
    case "email":
      return (
        <>
          <span className="dst-head" />
          <span className="dst-line" />
          <span className="dst-line" />
          <span className="dst-line dst-line--short" />
          <span className="dst-cta" />
        </>
      );
    case "motion":
      return (
        <span className="dst-frames"><span /><span /><span /></span>
      );
    case "check":
      return (
        <>
          <span className="dst-title" />
          <span className="dst-checks"><span /><span /><span /></span>
        </>
      );
    case "blank":
    default:
      return (
        <span className="dst-blank-page">
          <span className="dst-line" />
          <span className="dst-line" />
          <span className="dst-line dst-line--short" />
        </span>
      );
  }
}

export interface StarterGalleryProps {
  store: ExternalStore<StarterGalleryStoreState>;
  logic: StarterGalleryLogic;
}

export function StarterGallery({ store, logic }: StarterGalleryProps) {
  const { opts } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  if (!opts) return null;

  const catalogOpen = Boolean(opts.designModeActive || opts.workCatalogOpen);
  const face = logic.normalizeWorkspaceFace(opts.workspaceFace) === "work" ? "work" : "code";

  if (catalogOpen) {
    const tab =
      opts.selectedDesignTab && logic.DESIGN_MODE_TABS.includes(opts.selectedDesignTab)
        ? opts.selectedDesignTab
        : "Prototype";
    const selectedSample = opts.selectedDesignSample ? String(opts.selectedDesignSample) : "";
    const selectedLook = opts.selectedDesignLook ? String(opts.selectedDesignLook) : "";
    const selectedPack = opts.selectedDesignFilePack ? String(opts.selectedDesignFilePack) : "";
    const showLooks = tab === "Deck" || tab === "Media";
    const samples = logic.designSamplesForTab(tab);
    const previewLook = showLooks
      ? (logic.designLookById(selectedLook) || logic.designLookById("ink"))
      : null;
    const packs = (Array.isArray(opts.installedFilePacks) ? opts.installedFilePacks : []).filter(
      (p) => Boolean(p?.name),
    );

    return (
      <div className={styles.host}>
        {opts.designRouteHint ? (
          <p className="design-route-hint">{String(opts.designRouteHint)}</p>
        ) : null}

        <p className="design-mode-nav">
          <button type="button" className="design-mode-back" data-design-mode-exit="1">
            <span className="back-chevron" aria-hidden="true">←</span> 返回
          </button>
        </p>

        <ul className="starter-tiles design-tab-row">
          {logic.DESIGN_MODE_TABS.map((name) => {
            const on = name === tab;
            return (
              <li key={name}>
                <button
                  type="button"
                  className={`starter-tile design-tab-chip${on ? " is-selected" : ""}`}
                  data-design-tab={name}
                  aria-pressed={on ? "true" : "false"}
                >
                  <span className="starter-tile-title">{logic.designTabLabel(name)}</span>
                </button>
              </li>
            );
          })}
        </ul>

        {showLooks ? (
          <>
            <p className="design-pack-label">色板</p>
            <ul className="starter-tiles design-look-row">
              {logic.DESIGN_LOOKS.map((look) => {
                const on = look.id === selectedLook;
                return (
                  <li key={look.id}>
                    <button
                      type="button"
                      className={`starter-tile design-look-chip${on ? " is-selected" : ""}`}
                      data-design-look={look.id}
                      aria-pressed={on ? "true" : "false"}
                      title={look.prompt}
                    >
                      <span
                        className="design-look-swatch"
                        style={
                          {
                            "--look-bg": look.bg,
                            "--look-accent": look.accent,
                          } as React.CSSProperties
                        }
                        aria-hidden="true"
                      />
                      <span className="starter-tile-title">{look.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        {samples.length > 0 ? (
          <ul
            className={`design-sample-row${previewLook ? " has-look" : ""}`}
            style={
              previewLook
                ? ({
                    "--look-bg": previewLook.bg,
                    "--look-fg": previewLook.fg,
                    "--look-accent": previewLook.accent,
                  } as React.CSSProperties)
                : undefined
            }
          >
            {samples.map((s) => {
              const on = selectedSample ? s.id === selectedSample : false;
              const blocked = logic.designSampleBlockedReason(s, opts.visionConfigured);
              const caption = blocked || (s.hint ? `${s.title}：${s.hint}` : s.title);
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    className={`design-sample-card${on ? " is-selected" : ""}`}
                    data-design-sample={s.id}
                    data-design-id={s.designId || undefined}
                    data-design-template={s.template || undefined}
                    data-needs-images={s.needsImages ? "1" : undefined}
                    disabled={Boolean(blocked)}
                    aria-disabled={blocked ? "true" : undefined}
                    aria-pressed={on ? "true" : "false"}
                    title={caption}
                  >
                    <span
                      className={`design-sample-thumb design-sample-thumb--${s.thumb}`}
                      aria-hidden="true"
                    >
                      <SampleThumb kind={s.thumb} />
                    </span>
                    <span className="design-sample-title">{s.title}</span>
                    {blocked ? (
                      <span className="design-sample-hint">{blocked}</span>
                    ) : s.hint ? (
                      <span className="design-sample-hint">{s.hint}</span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        {packs.length > 0 ? (
          <>
            <p className="design-pack-label">已安装文件包</p>
            <ul className="starter-tiles design-pack-row">
              {packs.map((p) => {
                const name = String(p.name ?? "");
                const on = name === selectedPack;
                return (
                  <li key={name}>
                    <button
                      type="button"
                      className={`starter-tile design-file-pack-chip${on ? " is-selected" : ""}`}
                      data-design-file-pack={name}
                      aria-pressed={on ? "true" : "false"}
                      title={p.description || undefined}
                    >
                      <span className="starter-tile-title">{name}</span>
                      {p.description ? (
                        <span className="starter-tile-hint">{p.description}</span>
                      ) : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
      </div>
    );
  }

  if (face === "work") {
    return (
      <div className={styles.host}>
        <ul className="starter-tiles starter-tiles--jobs">
          {logic.WORK_STARTER_JOBS.map((e) => (
            <li key={e.label}>
              <button
                type="button"
                className="starter-tile"
                data-example={e.text}
                data-starter-design={e.design ? "1" : undefined}
                title={e.hint || undefined}
              >
                <span className="starter-tile-title">{e.label}</span>
                {e.hint ? <span className="starter-tile-hint">{e.hint}</span> : null}
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className="starter-tile"
              data-work-more="1"
              title={logic.WORK_MORE_DRAFTS.hint || undefined}
            >
              <span className="starter-tile-title">{logic.WORK_MORE_DRAFTS.title}</span>
              {logic.WORK_MORE_DRAFTS.hint ? (
                <span className="starter-tile-hint">{logic.WORK_MORE_DRAFTS.hint}</span>
              ) : null}
            </button>
          </li>
        </ul>
      </div>
    );
  }

  return (
    <div className={styles.host}>
      <ul className="starter-tiles starter-tiles--jobs">
        {logic.CODE_STARTER_JOBS.map((e) => (
          <li key={e.label}>
            <button
              type="button"
              className="starter-tile"
              data-example={e.text}
              data-starter-plan={e.plan ? "1" : undefined}
              title={e.hint || undefined}
            >
              <span className="starter-tile-title">{e.label}</span>
              {e.hint ? <span className="starter-tile-hint">{e.hint}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
