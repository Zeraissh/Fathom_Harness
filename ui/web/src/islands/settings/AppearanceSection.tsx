import styles from "./SettingsView.module.css";
import type { SettingsHost, SettingsLogic } from "./types";

export interface AppearanceSectionProps {
  currentTheme: string;
  readingMode: string;
  logic: SettingsLogic;
  host: SettingsHost;
  onThemeChange: (theme: string) => void;
  onReadingModeChange: (mode: string) => void;
}

export function AppearanceSection({
  currentTheme,
  readingMode,
  logic,
  host,
  onThemeChange,
  onReadingModeChange,
}: AppearanceSectionProps) {
  const handleSelectTheme = (themeId: string) => {
    onThemeChange(themeId);
    host.onSelectTheme?.(themeId);
    const meta = logic.THEME_CHOICES.find((t) => t.id === themeId);
    host.onAnnounce?.(`主题已切换：${meta?.label ?? themeId}`);
  };

  const handleSelectReadingMode = (mode: "full" | "focus") => {
    onReadingModeChange(mode);
    host.onAnnounce?.(
      mode === "focus"
        ? "对话将默认用聚焦模式：过程收成摘要行"
        : "对话将默认用完整模式：过程全部展开",
    );
  };

  return (
    <section id="settings-appearance" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>外观</h3>

      <fieldset className={styles.themeGrid}>
        <legend className="sr-only">配色主题</legend>
        {logic.THEME_CHOICES.map((choice) => {
          const checked = currentTheme === choice.id;
          return (
            <label
              key={choice.id}
              className={[styles.themeOption, checked ? styles.themeOptionChecked : ""]
                .filter(Boolean)
                .join(" ")}
            >
              <input
                type="radio"
                name="settings-theme"
                value={choice.id}
                checked={checked}
                onChange={() => handleSelectTheme(choice.id)}
              />
              <i className={`ph ${choice.icon}`} aria-hidden="true" />
              <span className={styles.themeCopy}>
                <strong>{choice.label}</strong>
                <small>{choice.hint}</small>
              </span>
            </label>
          );
        })}
      </fieldset>

      <fieldset className={styles.readingMode}>
        <legend className={styles.readingLegend}>{logic.READING_MODE_COPY.groupLabel}</legend>
        {(["full", "focus"] as const).map((value) => {
          const meta = logic.READING_MODE_COPY[value];
          const checked = readingMode === value;
          return (
            <label
              key={value}
              className={[styles.themeOption, checked ? styles.themeOptionChecked : ""]
                .filter(Boolean)
                .join(" ")}
            >
              <input
                type="radio"
                name="settings-reading-mode"
                value={value}
                checked={checked}
                onChange={() => handleSelectReadingMode(value)}
              />
              <span className={styles.themeCopy}>
                <strong>{meta.label}</strong>
                <small>{meta.hint}</small>
              </span>
            </label>
          );
        })}
      </fieldset>
    </section>
  );
}
