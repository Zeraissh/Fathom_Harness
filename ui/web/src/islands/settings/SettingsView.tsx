import { useCallback, useEffect, useRef, useState } from "react";
import { useExternalStore, type ExternalStore } from "../../bridge/store";
import { AppearanceSection } from "./AppearanceSection";
import { DefaultsSection } from "./DefaultsSection";
import { McpSection } from "./McpSection";
import { ModelsSection, type ModelsSectionHandle } from "./ModelsSection";
import { NotificationsSection } from "./NotificationsSection";
import { PacksSection } from "./PacksSection";
import styles from "./SettingsView.module.css";
import { AboutSection, ShortcutsSection, UsageSection } from "./ShortcutsUsageAboutSections";
import type {
  FetchLike,
  SettingsData,
  SettingsDefaultsData,
  SettingsHost,
  SettingsLogic,
  SettingsStoreState,
} from "./types";

export interface SettingsViewProps {
  store: ExternalStore<SettingsStoreState>;
  host: SettingsHost;
  logic: SettingsLogic;
  doc: Document;
  win: Window;
  storage: Storage | null;
  NotificationCtor: typeof Notification | null;
  fetcher: FetchLike | null;
  onPersistSettings: (next: SettingsData) => void;
  onRegisterFlush: (fn: () => void) => void;
}

export function SettingsView({
  store,
  host,
  logic,
  doc,
  win,
  storage,
  NotificationCtor,
  fetcher,
  onPersistSettings,
  onRegisterFlush,
}: SettingsViewProps) {
  const { open, focusSectionId, revision, settings } = useExternalStore(store);

  const [theme, setTheme] = useState<string>(() => String(host.getTheme?.() ?? "auto"));
  const [readingMode, setReadingMode] = useState<string>(() => logic.readReadingMode(storage));
  const [permission, setPermission] = useState<string | null>(() =>
    NotificationCtor ? String(NotificationCtor.permission ?? "default") : null,
  );

  const backBtnRef = useRef<HTMLButtonElement | null>(null);
  const modelsRef = useRef<ModelsSectionHandle | null>(null);

  useEffect(() => {
    onRegisterFlush(() => {
      modelsRef.current?.flushIfDirty();
    });
  }, [onRegisterFlush]);

  // Sync theme, reading mode, and permission whenever opened or refreshed
  useEffect(() => {
    setTheme(String(host.getTheme?.() ?? "auto"));
    setReadingMode(logic.readReadingMode(storage));
    setPermission(NotificationCtor ? String(NotificationCtor.permission ?? "default") : null);
  }, [open, revision, host, logic, storage, NotificationCtor]);

  const focusSection = useCallback(
    (sectionId: string) => {
      const target = doc.getElementById(sectionId);
      if (!target) return;
      try {
        target.scrollIntoView({ block: "start" });
      } catch {
        /* jsdom 等无布局环境 */
      }
      target.focus({ preventScroll: true });
    },
    [doc],
  );

  // Focus management when opened or asked to jump to a section
  useEffect(() => {
    if (!open) return;
    if (focusSectionId && doc.getElementById(focusSectionId)) {
      focusSection(focusSectionId);
    } else {
      backBtnRef.current?.focus();
    }
  }, [open, focusSectionId, revision, doc, focusSection]);

  const handleReadingModeChange = (mode: string) => {
    const written = logic.writeReadingMode(storage, mode);
    setReadingMode(written);
    host.onReadingModeChange?.(written);
  };

  const handleUpdateDefaults = (patch: Partial<SettingsDefaultsData>, announce: string) => {
    const next = logic.updateSettings(settings, { defaults: patch });
    onPersistSettings(next);
    if (typeof patch.autoApprove === "boolean") {
      try {
        storage?.setItem(logic.LEGACY_AUTO_APPROVE_KEY, patch.autoApprove ? "1" : "0");
      } catch {
        /* ignore */
      }
    }
    host.onApplyComposerDefaults?.(patch);
    host.onAnnounce?.(announce);
  };

  const handleRequestPermission = () => {
    if (!NotificationCtor || typeof NotificationCtor.requestPermission !== "function") return;
    try {
      const done = (result: string) => {
        logic.persistPromptChoice(storage, result === "granted" ? "granted" : "dismissed");
        setPermission(String(NotificationCtor.permission ?? result));
        host.onAnnounce?.(result === "granted" ? "系统通知已开启" : "系统通知未开启");
      };
      const ret = NotificationCtor.requestPermission(done as NotificationPermissionCallback);
      if (ret && typeof ret.then === "function") void ret.then(done);
    } catch {
      /* 请求被拒时静默，状态行照实显示 */
    }
  };

  const handleToggleBadge = (enabled: boolean) => {
    const next = logic.updateSettings(settings, { badge: enabled });
    onPersistSettings(next);
    doc.body?.classList?.toggle("settings-badge-off", !logic.badgeEnabled(next));
    host.onAnnounce?.(enabled ? "已开启应用内角标" : "已关闭应用内角标");
  };

  const snapshot = host.getHarnessSnapshot?.() ?? null;
  const effortLevels = Array.isArray(snapshot?.effortLevels) ? snapshot.effortLevels : [];

  return (
    <div id="settings-view" className={`settings-view ${styles.view}`} hidden={!open}>
      <div className={`settings-shell ${styles.shell}`}>
        <header className={`settings-head ${styles.head}`}>
          <button
            ref={backBtnRef}
            type="button"
            className={`btn btn--ghost settings-back ${styles.backBtn}`}
            aria-label="返回上一视图"
            onClick={() => host.onCloseSettings?.()}
          >
            <i className="ph ph-arrow-left" aria-hidden="true" />
            <span>返回</span>
          </button>
          <h2 className={`settings-title ${styles.title}`}>设置</h2>
        </header>

        <div className={`settings-body ${styles.body}`}>
          <nav className={`settings-nav ${styles.nav}`} aria-label="设置分组">
            <ul className={`settings-nav-list ${styles.navList}`}>
              {logic.SETTINGS_SECTIONS.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className={`settings-nav-btn ${styles.navBtn}`}
                    data-section={s.id}
                    onClick={() => focusSection(s.id)}
                  >
                    <i className={`ph ${s.icon}`} aria-hidden="true" />
                    <span>{s.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </nav>

          <div className={`settings-content ${styles.content}`}>
            <AppearanceSection
              currentTheme={theme}
              readingMode={readingMode}
              logic={logic}
              host={host}
              onThemeChange={setTheme}
              onReadingModeChange={handleReadingModeChange}
            />

            <ModelsSection
              open={open}
              revision={revision}
              fetcher={fetcher}
              logic={logic}
              host={host}
              sectionRef={modelsRef}
            />

            <McpSection
              open={open}
              revision={revision}
              fetcher={fetcher}
              win={win}
              logic={logic}
            />

            <PacksSection
              open={open}
              revision={revision}
              fetcher={fetcher}
              logic={logic}
              host={host}
            />

            <DefaultsSection
              settings={settings}
              effortLevels={effortLevels}
              logic={logic}
              onUpdateDefaults={handleUpdateDefaults}
            />

            <NotificationsSection
              settings={settings}
              permission={permission}
              logic={logic}
              onRequestPermission={handleRequestPermission}
              onToggleBadge={handleToggleBadge}
            />

            <ShortcutsSection logic={logic} />

            <UsageSection
              open={open}
              revision={revision}
              fetcher={fetcher}
              logic={logic}
              host={host}
            />

            <AboutSection snapshot={snapshot} logic={logic} host={host} />
          </div>
        </div>
      </div>
    </div>
  );
}
