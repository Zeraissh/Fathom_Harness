import styles from "./SettingsView.module.css";
import type { SettingsData, SettingsLogic } from "./types";

export interface NotificationsSectionProps {
  settings: SettingsData;
  permission: string | null;
  logic: SettingsLogic;
  onRequestPermission: () => void;
  onToggleBadge: (enabled: boolean) => void;
}

export function NotificationsSection({
  settings,
  permission,
  logic,
  onRequestPermission,
  onToggleBadge,
}: NotificationsSectionProps) {
  const badgeOn = logic.badgeEnabled(settings);

  return (
    <section id="settings-notifications" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>通知</h3>

      <div className={`${styles.field} ${styles.fieldInline}`}>
        <div className={styles.fieldCopy}>
          <strong>系统通知</strong>
          <p id="settings-notify-state" className={styles.fieldHint}>
            {logic.permissionStateLabel(permission)}
          </p>
        </div>
        <button
          id="settings-notify-request"
          type="button"
          className="btn btn--ghost"
          hidden={permission !== "default"}
          onClick={onRequestPermission}
        >
          请求授权
        </button>
      </div>

      <div className={styles.field}>
        <label className={styles.toggle}>
          <input
            id="settings-badge"
            type="checkbox"
            checked={badgeOn}
            onChange={(e) => onToggleBadge(e.target.checked)}
          />
          <span>侧栏铃铛上的待决定角标</span>
        </label>
        <p className={styles.fieldHint}>
          关掉后通知中心仍在，只是不再用红点数字提醒。
        </p>
      </div>
    </section>
  );
}
