import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { type ExternalStore, useExternalStore } from "../bridge/store";
import styles from "./CommandPalette.module.css";

export const PALETTE_ID = "command-palette";

export interface PaletteCommandSpec {
  id: string;
  label: string;
  hint?: string;
  icon?: string;
  kbd?: string;
  themeId?: string;
  current?: boolean;
  keywords?: string[];
  priority?: number;
}

export interface PaletteConversationSpec {
  runId: string;
  title: string;
  workdir?: string | null;
  status?: string;
}

export interface PaletteItem {
  kind: string;
  group: "command" | "conversation";
  id: string;
  label: string;
  hint?: string;
  icon?: string;
  kbd?: string;
  themeId?: string;
  current?: boolean;
  runId?: string;
}

export interface PaletteShortcutSpec {
  keys: string;
  desc: string;
}

export interface CommandPaletteHost {
  getConversations?: () => PaletteConversationSpec[];
  getCurrentRun?: () => { runId: string; status?: string | null } | null;
  getTheme?: () => string;
  onOpenConversation?: (runId: string) => void;
  onNewChat?: () => void;
  onStopRun?: () => void;
  onContinueRun?: () => void;
  onFocusSearch?: () => void;
  onSelectTheme?: (theme: string) => void;
  onAnnounce?: (msg: string) => void;
}

export interface CommandPaletteLogic {
  SHORTCUTS: readonly PaletteShortcutSpec[];
  staticCommands: (ctx?: {
    currentRunId?: string | null;
    currentRunStatus?: string | null;
    currentTheme?: string;
  }) => PaletteCommandSpec[];
  listExternalCommands: () => PaletteCommandSpec[];
  buildPaletteItems: (input: {
    query: string;
    commands: PaletteCommandSpec[];
    conversations: PaletteConversationSpec[];
  }) => { items: PaletteItem[]; groups: { key: string; label: string; count: number }[] };
  clampActiveIndex: (index: number, length: number) => number;
  moveActiveIndex: (current: number, delta: number, length: number) => number;
  executeItem: (
    item: PaletteItem,
    host: CommandPaletteHost & { onToggleHelp: () => void },
  ) => boolean;
}

export interface CommandPaletteStoreState {
  open: boolean;
  revision: number;
}

export interface CommandPaletteProps {
  store: ExternalStore<CommandPaletteStoreState>;
  host: CommandPaletteHost;
  logic: CommandPaletteLogic;
  onClose: () => void;
}

/**
 * 命令面板（Ctrl/Cmd+K）— React 19 + CSS Modules 实现（Phase 3 Wave 1-A）。
 *
 * - 复用 `features/command-palette.js` 的纯函数层与外部命令注册表，零逻辑分叉；
 * - 声明式渲染 listbox、分组头、空态、快捷键帮助与焦点陷阱；
 * - 严格使用 `--surface-elevated` 等全局语义令牌，4 套主题下零白底穿帮。
 */
export function CommandPalette({ store, host, logic, onClose }: CommandPaletteProps) {
  const { open, revision } = useExternalStore(store);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [helpOpen, setHelpOpen] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<(HTMLLIElement | null)[]>([]);

  // 每次重新打开时重置查询、焦点与帮助态
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    setHelpOpen(false);
    inputRef.current?.focus();
  }, [open, revision]);

  const items = useMemo(() => {
    if (!open) return [];
    const currentRun = host.getCurrentRun?.() ?? null;
    const commands = [
      ...logic.staticCommands({
        currentRunId: currentRun?.runId ?? null,
        currentRunStatus: currentRun?.status ?? null,
        currentTheme: host.getTheme?.() ?? "auto",
      }),
      ...logic.listExternalCommands(),
    ];
    const conversations = host.getConversations?.() ?? [];
    return logic.buildPaletteItems({ query, commands, conversations }).items;
  }, [open, revision, query, host, logic]);

  const safeActive = items.length ? logic.clampActiveIndex(active < 0 ? 0 : active, items.length) : -1;

  useEffect(() => {
    if (!open || helpOpen || safeActive < 0) return;
    const el = optionRefs.current[safeActive];
    if (el && typeof el.scrollIntoView === "function") {
      el.scrollIntoView({ block: "nearest" });
    }
  }, [open, helpOpen, safeActive]);

  if (!open) return null;

  const toggleHelp = () => {
    setHelpOpen((prev) => {
      const next = !prev;
      if (next) host.onAnnounce?.("快捷键帮助已展开");
      return next;
    });
  };

  const runItem = (idx: number) => {
    const item = items[idx];
    if (!item) return;
    const consumed = logic.executeItem(item, {
      ...host,
      onToggleHelp: toggleHelp,
    });
    if (consumed) onClose();
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (helpOpen) return;
      setActive((prev) =>
        logic.moveActiveIndex(prev, event.key === "ArrowDown" ? 1 : -1, items.length),
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      if (!helpOpen && safeActive >= 0) runItem(safeActive);
    } else if (event.key === "Escape") {
      event.preventDefault();
      if (helpOpen) toggleHelp();
      else onClose();
    }
  };

  const handleOverlayKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const focusables = [inputRef.current, closeBtnRef.current].filter(
      (el): el is HTMLInputElement | HTMLButtonElement => Boolean(el),
    );
    if (!focusables.length) return;
    event.preventDefault();
    const at = focusables.indexOf(document.activeElement as HTMLInputElement | HTMLButtonElement);
    const step = event.shiftKey ? -1 : 1;
    const next = focusables[(at + step + focusables.length) % focusables.length];
    next?.focus();
  };

  return (
    <div
      id={PALETTE_ID}
      className={`${styles.overlay} palette-overlay`}
      data-island="command-palette"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={handleOverlayKeyDown}
    >
      <div
        className={`${styles.dialog} palette-dialog`}
        role="dialog"
        aria-modal="true"
        aria-label="命令面板"
      >
        <div className={`${styles.inputRow} palette-input-row`}>
          <i className={`ph ph-magnifying-glass ${styles.searchIcon}`} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className={`${styles.input} palette-input`}
            placeholder="输入命令或搜索对话…"
            aria-label="搜索命令或对话"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${PALETTE_ID}-list`}
            aria-autocomplete="list"
            aria-activedescendant={safeActive >= 0 ? `${PALETTE_ID}-opt-${safeActive}` : undefined}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={handleInputKeyDown}
          />
          <button
            ref={closeBtnRef}
            type="button"
            className={`${styles.closeBtn} palette-close`}
            aria-label="关闭命令面板"
            onClick={onClose}
          >
            <i className="ph ph-x" aria-hidden="true" />
          </button>
        </div>

        {!helpOpen && items.length > 0 ? (
          <ul
            id={`${PALETTE_ID}-list`}
            className={`${styles.list} palette-list`}
            role="listbox"
            aria-label="可用命令与对话"
          >
            {items.map((item, idx) => {
              const showGroup = idx === 0 || items[idx - 1]?.group !== item.group;
              const isActive = idx === safeActive;
              return (
                <Fragment key={item.id}>
                  {showGroup ? (
                    <li className={`${styles.group} palette-group`} role="presentation">
                      {item.group === "command" ? "命令" : "对话"}
                    </li>
                  ) : null}
                  <li
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    id={`${PALETTE_ID}-opt-${idx}`}
                    className={`${styles.item} ${isActive ? styles.itemActive : ""} palette-item${isActive ? " palette-item--active" : ""}`}
                    role="option"
                    aria-selected={isActive}
                    onPointerEnter={() => setActive(idx)}
                    onClick={() => runItem(idx)}
                  >
                    <i className={`ph ${item.icon ?? "ph-dot-outline"} ${styles.itemIcon}`} aria-hidden="true" />
                    <span className={`${styles.itemCopy} palette-item-copy`}>
                      <span className={`${styles.itemLabel} palette-item-label`}>{item.label}</span>
                      {item.hint ? (
                        <span className={`${styles.itemHint} palette-item-hint`}>{item.hint}</span>
                      ) : null}
                    </span>
                    {item.current ? (
                      <i className={`ph ph-check ${styles.itemCurrent} palette-item-current`} aria-hidden="true" />
                    ) : null}
                    {item.kbd ? <kbd className={`${styles.kbd} palette-kbd`}>{item.kbd}</kbd> : null}
                  </li>
                </Fragment>
              );
            })}
          </ul>
        ) : null}

        {!helpOpen && items.length === 0 ? (
          <div className={`${styles.empty} palette-empty`}>没有匹配的命令或对话</div>
        ) : null}

        {helpOpen ? (
          <div className={`${styles.help} palette-help`}>
            <h3 className={`${styles.helpTitle} palette-help-title`}>快捷键</h3>
            <dl className={`${styles.helpList} palette-help-list`}>
              {logic.SHORTCUTS.map((s, idx) => (
                <Fragment key={`${s.keys}-${idx}`}>
                  <dt>
                    <kbd className={`${styles.kbd} palette-kbd`}>{s.keys}</kbd>
                  </dt>
                  <dd>{s.desc}</dd>
                </Fragment>
              ))}
            </dl>
          </div>
        ) : null}

        {!helpOpen ? (
          <div className={`${styles.footer} palette-footer`}>
            <span className={`${styles.footerHint} palette-footer-hint`}>
              <kbd className={`${styles.kbd} palette-kbd`}>↑↓</kbd> 选择
            </span>
            <span className={`${styles.footerHint} palette-footer-hint`}>
              <kbd className={`${styles.kbd} palette-kbd`}>Enter</kbd> 执行
            </span>
            <span className={`${styles.footerHint} palette-footer-hint`}>
              <kbd className={`${styles.kbd} palette-kbd`}>Esc</kbd> 关闭
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
