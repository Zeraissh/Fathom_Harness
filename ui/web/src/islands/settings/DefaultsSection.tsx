import styles from "./SettingsView.module.css";
import { ThemedSelect } from "./ThemedSelect";
import type { SettingsData, SettingsDefaultsData, SettingsLogic } from "./types";

export interface DefaultsSectionProps {
  settings: SettingsData;
  effortLevels: string[];
  logic: SettingsLogic;
  onUpdateDefaults: (patch: Partial<SettingsDefaultsData>, announce: string) => void;
}

const DEFAULT_EFFORT_LABELS: Record<string, string> = {
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "很高",
  max: "最高",
};

export function DefaultsSection({
  settings,
  effortLevels,
  logic,
  onUpdateDefaults,
}: DefaultsSectionProps) {
  const effortLabels = logic.EFFORT_LABELS ?? DEFAULT_EFFORT_LABELS;
  const effortOptions = [
    { value: "", label: "跟随服务端默认" },
    ...effortLevels.map((lv) => ({ value: lv, label: effortLabels[lv] ?? lv })),
  ];
  const currentEffort = logic.isValidEffort(settings.defaults.effort, effortLevels)
    ? settings.defaults.effort
    : "";

  return (
    <section id="settings-defaults" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>运行默认值</h3>
      <p className={styles.cardNote}>
        这里是新对话的出发状态；在提交栏里当次改动的开关不受影响。
      </p>

      <div className={styles.field}>
        <label htmlFor="settings-effort">思考强度</label>
        <ThemedSelect
          id="settings-effort"
          ariaLabel="思考强度"
          value={currentEffort}
          options={effortOptions}
          onChange={(val) => onUpdateDefaults({ effort: val }, "已更新思考强度默认值")}
        />
      </div>

      <div className={styles.field}>
        <label className={styles.toggle}>
          <input
            id="settings-verify"
            type="checkbox"
            checked={settings.defaults.verify}
            onChange={(e) =>
              onUpdateDefaults(
                { verify: e.target.checked },
                e.target.checked ? "新对话将默认开启独立核查" : "新对话默认关闭独立核查",
              )
            }
          />
          <span>独立核查</span>
        </label>
        <p className={styles.fieldHint}>
          新对话默认关闭独立核查。需要时在运行设置里打开；计划编排的子任务默认仍会核查，此勾改不了编排。
        </p>
      </div>

      <div className={styles.field}>
        <label className={styles.toggle}>
          <input
            id="settings-auto-approve"
            type="checkbox"
            checked={settings.defaults.autoApprove}
            onChange={(e) =>
              onUpdateDefaults(
                { autoApprove: e.target.checked },
                e.target.checked ? "新对话将默认自动放行工具" : "新对话默认逐条审批工具",
              )
            }
          />
          <span>自动放行工具</span>
        </label>
        <p className={styles.fieldHint}>
          新对话默认先问再放行（工作目录内的只读命令本就免问）。需要时再打开自动放行；写入仍只能改这些文件夹。
        </p>
      </div>

      <p id="settings-write-circle" className={styles.fieldHint}>
        只能改这些文件夹。工具写入被圈在工作目录白名单里。
      </p>
    </section>
  );
}
