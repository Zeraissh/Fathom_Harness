import { useCallback, useEffect, useState } from "react";
import styles from "./SettingsView.module.css";
import { ThemedSelect } from "./ThemedSelect";
import type { FetchLike, McpParsedPayload, SettingsLogic } from "./types";

const EMPTY_MCP: McpParsedPayload = {
  path: "mcp.json",
  enabled: false,
  writesArmed: true,
  servers: [],
  catalog: [],
  custom: [],
  skills: [],
  installedCatalogIds: [],
  skillInstall: { available: false, reason: "" },
};

export interface McpSectionProps {
  open: boolean;
  revision: number;
  fetcher: FetchLike | null;
  win: Window;
  logic: SettingsLogic;
}

export function McpSection({ open, revision, fetcher, win, logic }: McpSectionProps) {
  const [mcpData, setMcpData] = useState<McpParsedPayload>(EMPTY_MCP);
  const [query, setQuery] = useState("");
  const [statusOverride, setStatusOverride] = useState<string | null>(null);

  const [githubUrl, setGithubUrl] = useState("");
  const [githubKind, setGithubKind] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualCommand, setManualCommand] = useState("");
  const [manualArgs, setManualArgs] = useState("");

  const refreshMcp = useCallback(async () => {
    if (!fetcher) return;
    try {
      const res = await fetcher(logic.MCP_API_URL);
      const data = await res.json().catch(() => null);
      setMcpData(logic.parseMcpSettingsPayload(data) ?? EMPTY_MCP);
    } catch {
      setStatusOverride("无法读取 MCP 配置");
    }
  }, [fetcher, logic]);

  useEffect(() => {
    if (!open) return;
    void refreshMcp();
  }, [open, revision, refreshMcp]);

  const postCatalog = async (url: string, body: Record<string, unknown>) => {
    if (!fetcher) return;
    const res = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setStatusOverride(logic.humanizeHttpFailure(res.status, data?.error ?? "请求没做成"));
      return;
    }
    setStatusOverride(data?.message ?? "已更新");
    void refreshMcp();
  };

  const handleInstallCatalog = (id: string, kind: "mcp" | "skill") => {
    const ok =
      kind === "skill"
        ? win.confirm(
            `确认安装 skill「${id}」？将写入 .agent-skills/${id}/SKILL.md 并注入后续对话。与 AGENT_UI_MCP 无关。`,
          )
        : win.confirm(
            `确认安装「${id}」？只写入 mcp.json 配方，不会跑安装脚本。AGENT_UI_MCP=1 才会连接。`,
          );
    if (!ok) return;
    void postCatalog(logic.MCP_INSTALL_API_URL, { catalogId: id, confirm: true, kind });
  };

  const handleUninstallCatalog = (id: string) => {
    if (
      !win.confirm(
        `确认移除「${id}」？MCP 只改 mcp.json；skill 删除已写入的 SKILL.md。不跑卸载脚本。`,
      )
    ) {
      return;
    }
    void postCatalog(logic.MCP_UNINSTALL_API_URL, { catalogId: id, confirm: true });
  };

  const handleToggleSkill = (id: string, enabled: boolean) => {
    void postCatalog(logic.MCP_SKILLS_API_URL, { id, enabled: !enabled });
  };

  const handleToggleServer = (name: string, currentlyEnabled: boolean) => {
    if (!fetcher) return;
    void fetcher(logic.MCP_API_URL, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, server: { enabled: !currentlyEnabled } }),
    }).then(() => refreshMcp());
  };

  const handleRemoveServer = (name: string) => {
    if (!fetcher) return;
    void fetcher(logic.MCP_API_URL, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name, remove: true }),
    }).then(() => refreshMcp());
  };

  const handleInstallGithub = () => {
    const trimmed = githubUrl.trim();
    if (!trimmed) {
      setStatusOverride("先在 url 栏粘贴 https://github.com/owner/repo");
      return;
    }
    if (
      !win.confirm(
        `确认从 ${trimmed} 安装或记下？不会跑 curl|sh。目录未命中时必须指定 mcp 或 skill。`,
      )
    ) {
      return;
    }
    void postCatalog(logic.MCP_INSTALL_API_URL, {
      githubUrl: trimmed,
      confirm: true,
      ...(githubKind === "mcp" || githubKind === "skill" ? { kind: githubKind } : {}),
    });
  };

  const handleAddManual = async () => {
    if (!fetcher) return;
    const name = manualName.trim();
    if (!name) {
      setStatusOverride("先填服务名");
      return;
    }
    const res = await fetcher(logic.MCP_API_URL, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name,
        server: {
          command: manualCommand.trim(),
          args: manualArgs.trim() ? manualArgs.trim().split(/\s+/) : [],
          url: githubUrl.trim(),
          enabled: true,
        },
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      setStatusOverride(logic.humanizeHttpFailure(res.status, data?.error ?? "保存没做成"));
      return;
    }
    setStatusOverride(null);
    void refreshMcp();
  };

  const installedIds = new Set([
    ...mcpData.installedCatalogIds,
    ...mcpData.skills.map((s) => s.id),
  ]);
  const catalogItems = logic.filterMcpMarketItems(mcpData.catalog, query);
  const qLower = query.trim().toLowerCase();

  type InstalledCard = {
    key: string;
    title: string;
    kind: string;
    summary: string;
    enabled?: boolean;
    actions: React.ReactNode;
  };
  const installedCards: InstalledCard[] = [];
  const seenServers = new Set<string>();

  for (const skill of mcpData.skills) {
    const cat = mcpData.catalog.find((row) => row.id === skill.id);
    const title = cat?.title ?? skill.id;
    const summary = logic.mcpOneLine(cat?.description || "");
    installedCards.push({
      key: `skill-${skill.id}`,
      title,
      kind: logic.mcpMarketKindLabel(cat ?? { kind: "skill" }),
      summary,
      enabled: skill.enabled !== false,
      actions: (
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => handleToggleSkill(skill.id, skill.enabled !== false)}
          >
            {skill.enabled !== false ? "停用" : "启用"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => handleUninstallCatalog(skill.id)}
          >
            移除
          </button>
        </>
      ),
    });
  }

  for (const item of mcpData.catalog) {
    if (item.kind !== "mcp" || !installedIds.has(item.id)) continue;
    const server = mcpData.servers.find(
      (row) => row.name && (row.name === item.serverName || row.name === item.id),
    );
    if (server?.name) seenServers.add(server.name);
    const enabled = server ? server.enabled !== false : true;
    installedCards.push({
      key: `cat-mcp-${item.id}`,
      title: item.title,
      kind: logic.mcpMarketKindLabel(item),
      summary: logic.mcpOneLine(item.description),
      enabled,
      actions: (
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => handleUninstallCatalog(item.id)}
        >
          移除
        </button>
      ),
    });
  }

  for (const item of mcpData.custom) {
    installedCards.push({
      key: `custom-${item.id}`,
      title: item.title,
      kind: logic.mcpMarketKindLabel(item),
      summary: logic.mcpOneLine(item.notes || item.repo || item.url),
      actions: (
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => handleUninstallCatalog(item.id)}
        >
          移除
        </button>
      ),
    });
  }

  for (const server of mcpData.servers) {
    if (!server?.name || seenServers.has(server.name)) continue;
    const serverName = server.name;
    const enabled = server.enabled !== false;
    installedCards.push({
      key: `srv-${serverName}`,
      title: serverName,
      kind: logic.mcpMarketKindLabel({ kind: "mcp" }),
      summary: server.command || server.url || "",
      enabled,
      actions: (
        <>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => handleToggleServer(serverName, enabled)}
          >
            {enabled ? "停用" : "启用"}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => handleRemoveServer(serverName)}
          >
            移除
          </button>
        </>
      ),
    });
  }

  const visibleInstalled = qLower
    ? installedCards.filter((c) =>
        `${c.title} ${c.kind} ${c.summary}`.toLowerCase().includes(qLower),
      )
    : installedCards;

  const enableLine = mcpData.enabled
    ? `MCP 已启用（${mcpData.path}）`
    : `MCP 未连接（需 AGENT_UI_MCP=1）。${mcpData.path}`;
  const defaultStatus = mcpData.skillInstall.reason
    ? `${enableLine} ${mcpData.skillInstall.reason}`
    : enableLine;

  return (
    <section id="settings-mcp" className={styles.card} tabIndex={-1}>
      <h3 className={styles.cardTitle}>MCP / Skills</h3>
      <p id="settings-mcp-lede" className={styles.cardNote}>
        {logic.MCP_MARKET_HEADER}
      </p>

      <div className={styles.field}>
        <label className="sr-only" htmlFor="settings-mcp-filter">
          筛选目录
        </label>
        <input
          id="settings-mcp-filter"
          type="search"
          autoComplete="off"
          className={styles.input}
          placeholder="筛选名称…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div id="settings-mcp-catalog" className={styles.mcpGrid}>
        {catalogItems.length === 0 ? (
          <p className={styles.fieldHint}>
            {mcpData.catalog.length ? "没有匹配的条目。" : "目录为空。"}
          </p>
        ) : (
          catalogItems.map((item) => {
            const isInstalled = installedIds.has(item.id);
            return (
              <article key={item.id} className={styles.mcpCard}>
                <div className={styles.mcpCardHead}>
                  <strong>{item.title}</strong>
                  <span className={styles.badge}>{logic.mcpMarketKindLabel(item)}</span>
                </div>
                {item.description && (
                  <p className={styles.fieldHint}>{logic.mcpOneLine(item.description)}</p>
                )}
                <div className={styles.actionsRow}>
                  {isInstalled ? (
                    <span className={`${styles.badge} ${styles.badgeOk}`}>已安装</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => handleInstallCatalog(item.id, item.kind)}
                    >
                      安装
                    </button>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>

      <h4 className={styles.subhead}>已安装</h4>
      <div id="settings-mcp-list" className={styles.mcpGrid}>
        {visibleInstalled.length === 0 ? (
          <p className={styles.fieldHint}>还没有配置 MCP 或 skill。</p>
        ) : (
          visibleInstalled.map((card) => (
            <article key={card.key} className={styles.mcpCard}>
              <div className={styles.mcpCardHead}>
                <strong>{card.title}</strong>
                <span className={styles.badge}>
                  {card.enabled === false ? "已停用" : card.kind}
                </span>
              </div>
              {card.summary && <p className={styles.fieldHint}>{card.summary}</p>}
              <div className={styles.actionsRow}>{card.actions}</div>
            </article>
          ))
        )}
      </div>

      <div className={styles.mcpCustom}>
        <label className="sr-only" htmlFor="settings-mcp-url">
          GitHub URL
        </label>
        <input
          id="settings-mcp-url"
          type="url"
          autoComplete="off"
          className={styles.input}
          placeholder="https://github.com/owner/repo"
          value={githubUrl}
          onChange={(e) => setGithubUrl(e.target.value)}
        />
        <ThemedSelect
          id="settings-mcp-kind"
          ariaLabel="种类"
          value={githubKind}
          options={[
            { value: "", label: "种类" },
            { value: "mcp", label: "MCP" },
            { value: "skill", label: "Skill" },
          ]}
          onChange={setGithubKind}
        />
        <button
          id="settings-mcp-github"
          type="button"
          className="btn btn--primary"
          onClick={handleInstallGithub}
        >
          安装
        </button>
      </div>

      <details className={styles.mcpManual}>
        <summary>手动添加服务</summary>
        <div className={styles.mcpManualBody}>
          <label htmlFor="settings-mcp-name">名称</label>
          <input
            id="settings-mcp-name"
            className={styles.input}
            placeholder="如 stm32"
            autoComplete="off"
            value={manualName}
            onChange={(e) => setManualName(e.target.value)}
          />
          <label htmlFor="settings-mcp-command">命令</label>
          <input
            id="settings-mcp-command"
            className={styles.input}
            placeholder="如 python"
            autoComplete="off"
            value={manualCommand}
            onChange={(e) => setManualCommand(e.target.value)}
          />
          <label htmlFor="settings-mcp-args">参数</label>
          <input
            id="settings-mcp-args"
            className={styles.input}
            placeholder="空格分隔"
            autoComplete="off"
            value={manualArgs}
            onChange={(e) => setManualArgs(e.target.value)}
          />
          <div className={styles.actionsRow}>
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => void handleAddManual()}
            >
              添加 / 更新
            </button>
          </div>
        </div>
      </details>

      <p id="settings-mcp-status" className={styles.fieldHint}>
        {statusOverride ?? defaultStatus}
      </p>
    </section>
  );
}
