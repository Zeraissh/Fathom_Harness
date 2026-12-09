import { useEffect, useId, useRef, useState } from "react";
import styles from "./SettingsView.module.css";

export interface SelectOption {
  value: string;
  label: string;
}

export interface ThemedSelectProps {
  id: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  disabled?: boolean;
}

/**
 * 纯 React 19 自绘主题下拉：
 * 彻底规避 Windows 原生 <select> 弹出层在暗色主题下白底浅字的问题，
 * 同时不依赖命令式 DOM 改写（upgradeSelects），保持与 React 虚拟 DOM 完全一致。
 */
export function ThemedSelect({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
}: ThemedSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState<number>(-1);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  const selectedOption = options.find((o) => o.value === value) ?? options[0] ?? null;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const handleToggle = () => {
    if (disabled) return;
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        const idx = Math.max(0, options.findIndex((o) => o.value === value));
        setActiveIdx(idx);
      }
      return next;
    });
  };

  const handleSelect = (nextValue: string) => {
    setOpen(false);
    if (nextValue !== value) onChange(nextValue);
  };

  const handleTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled || options.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIdx(Math.max(0, options.findIndex((o) => o.value === value)));
      } else {
        setActiveIdx((prev) => (prev + 1) % options.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        setActiveIdx(Math.max(0, options.findIndex((o) => o.value === value)));
      } else {
        setActiveIdx((prev) => (prev - 1 + options.length) % options.length);
      }
    } else if (event.key === "Enter" && open && activeIdx >= 0 && options[activeIdx]) {
      event.preventDefault();
      handleSelect(options[activeIdx].value);
    }
  };

  return (
    <div ref={wrapRef} className={styles.selectWrap}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        className={styles.selectTrigger}
        onClick={handleToggle}
        onKeyDown={handleTriggerKeyDown}
      >
        <span>{selectedOption?.label ?? ""}</span>
        <i className="ph ph-caret-down" aria-hidden="true" />
      </button>
      {open && (
        <div id={menuId} role="listbox" className={styles.selectMenu}>
          {options.map((opt, idx) => {
            const selected = opt.value === value;
            const active = idx === activeIdx;
            return (
              <button
                key={`${opt.value}-${idx}`}
                type="button"
                role="option"
                aria-selected={selected}
                className={[
                  styles.selectOption,
                  active ? styles.selectOptionActive : "",
                  selected ? styles.selectOptionSelected : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => handleSelect(opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
