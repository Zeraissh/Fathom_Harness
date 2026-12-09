import { useCallback, useEffect, useState } from "react";
import styles from "./SettingsView.module.css";
import type { FetchLike, ParsedPacksPayload, SettingsHost, SettingsLogic } from "./types";

export interface PacksSectionProps {
  open: boolean;
  revision: number;
  fetcher: FetchLike | null;
  logic: SettingsLogic;
  host: SettingsHost;
}

export function PacksSection({ open, revision, fetcher, logic, host }: PacksSectionProps) {
  const [packs, setPacks] = useState<ParsedPacksPayload>({ drafts: [], installed: [] });
  const [status, setStatus] = useState("");

  const loadPacks = useCallback(async () => {
    if (!fetcher) {
      setStatus("当前环境无法连接服务端");
      return;
    }
    try {
      const res = await fetcher(logic.PACKS_API_URL);
      const data = await res.json().catch(() => null);
      const parsed = logic.parsePacksPayload(data);
      if (!res.ok || !parsed) {
        setStatus(logic.humanizeHttpFailure(res.status, data?.error ?? "专用工具列表没加载出来"));
        return;
      }
      setPacks(parsed);
      setStatus(
        parsed.root
          ? `文件包目录：${parsed.root}`
          : "此宿主未配置文件包目录（测试或未挂载）。",
      );
    } catch {
      setStatus("无法读取领域包列表");
    }
  }, [fetcher, logic]);

  useEffect(() => {
    if (!open) return;
    void loadPacks();
  }, [open, revision, loadPacks]);

  const handleInstall = async (name: string) => {
    if (!fetcher) return;
    const res = await fetcher(`${logic.PACKS_API_URL}/drafts/${encodeURIComponent(name)}/install`, {
      method: "POST",
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setStatus(logic.humanizeHttpFailure(res.status, data?.error ?? "安装没做成"));
      return;
    }
    host.onAnnounce?.(`已安装领域包 ${name}`);
    host.onPacksChanged?.();
    void loadPacks();
  };

  const handleDiscard = async (name: string) => {
    if (!fetcher) return;
    const res = await fetcher(`${logic.PACKS_API_URL}/drafts/${encodeURIComponent(name)}`, {
      method: "DELETE",
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setStatus(logic.humanizeHttpFailure(res.status, data?.error ?? "丢弃没做成"));
      return;
    }
    host.onAnnounce?.(`已丢弃草稿 ${name}`);
    void loadPacks();
  };

  return (
    <section id="settings-packs" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>领域包</h3>
      <p className={styles.cardNote}>
        草稿不能选用。签字安装后才进菜单。生成器只写名字、描述和工作循环；MCP、探针锁和核查默认关，且标明未实测。
      </p>

      <h4 className={styles.subhead}>待安装草稿</h4>
      <div id="settings-packs-drafts" className={styles.modelsList}>
        {packs.drafts.length === 0 ? (
          <p className={styles.fieldHint}>
            没有待安装的草稿。对话里可用 draft_domain_pack 起草。
          </p>
        ) : (
          packs.drafts.map((p) => (
            <div key={p.name} className={styles.packCard} data-pack-name={p.name}>
              <div>
                <strong>{p.name}</strong> · {p.description || "（无描述）"}
              </div>
              <div className={styles.actionsRow}>
                <button
                  type="button"
                  className="btn btn--primary"
                  data-pack-install={p.name}
                  onClick={() => void handleInstall(p.name)}
                >
                  安装
                </button>
                <button
                  type="button"
                  className="btn btn--ghost"
                  data-pack-discard={p.name}
                  onClick={() => void handleDiscard(p.name)}
                >
                  丢弃
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <h4 className={styles.subhead}>已安装（文件包）</h4>
      <div id="settings-packs-installed" className={styles.modelsList}>
        {packs.installed.length === 0 ? (
          <p className={styles.fieldHint}>
            还没有签字安装的文件包。内置包在提交栏里选。
          </p>
        ) : (
          packs.installed.map((p) => (
            <div key={p.name} className={styles.packCard} data-pack-name={p.name}>
              <strong>{p.name}</strong> · {p.description || "（无描述）"}
            </div>
          ))
        )}
      </div>

      <p id="settings-packs-status" className={styles.fieldHint}>
        {status}
      </p>
    </section>
  );
}
