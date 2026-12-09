import type { Page } from "playwright";

export interface AuditCheck {
  name: string;
  ok: boolean;
  detail?: string;
}

export const AUDIT_VIEWPORTS = [
  { name: "desktop-1440", width: 1440, height: 900 },
  { name: "tablet-900", width: 900, height: 720 },
  { name: "mobile-640", width: 640, height: 800 },
] as const;

export const AUDIT_THEMES = ["light", "dark", "graphite", "contrast"] as const;

export type AuditTheme = (typeof AUDIT_THEMES)[number];

/**
 * 解析 CSS `rgb(r, g, b)` / `rgba(r, g, b, a)` 为相对亮度（0 = 黑，1 = 白）。
 * 解析失败返回 null。
 */
export function cssColorLuminance(color: string): number | null {
  const m = String(color ?? "").match(
    /rgba?\(\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/i,
  );
  if (!m) return null;
  const r = Number(m[1]) / 255;
  const g = Number(m[2]) / 255;
  const b = Number(m[3]) / 255;
  if (![r, g, b].every(Number.isFinite)) return null;
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function isDarkTheme(theme: AuditTheme): boolean {
  return theme !== "light";
}

async function inspectViewportState(page: Page) {
  return page.evaluate(() => {
    const docEl = document.documentElement;
    const bodyStyle = getComputedStyle(document.body);
    const rootStyle = getComputedStyle(docEl);
    const overflowPx = Math.max(0, Math.round(docEl.scrollWidth - window.innerWidth));

    // ARIA check: no visible role="listbox" without role="option"
    const emptyListboxes: string[] = [];
    for (const lb of document.querySelectorAll<HTMLElement>('[role="listbox"]')) {
      if (lb.hidden || lb.offsetParent === null) continue;
      if (!lb.querySelector('[role="option"]')) {
        emptyListboxes.push(lb.id || lb.className || "listbox");
      }
    }

    return {
      overflowPx,
      innerWidth: window.innerWidth,
      scrollWidth: docEl.scrollWidth,
      bodyBg: bodyStyle.backgroundColor,
      colorScheme: rootStyle.colorScheme,
      emptyListboxes,
    };
  });
}

/**
 * Phase 4 浏览器回归门禁：
 * 在真实 Chromium 下巡检 1440 / 900 / 640 × 4 主题的视口溢出、暗色域表面亮度、
 * React 19 Island 挂载与核心浮层（命令面板 / 设置 / 指挥中心 / 产物）交互。
 */
export async function runUiLayoutThemesAudit(
  page: Page,
  baseUrl: string,
): Promise<AuditCheck[]> {
  const checks: AuditCheck[] = [];
  const pageErrors: string[] = [];
  const onPageError = (err: Error) => {
    pageErrors.push(err.message);
  };
  page.on("pageerror", onPageError);

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(baseUrl, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#task-input", { timeout: 15_000 });

    // Wait briefly for async React 19 Islands (/web/islands.js) to mount
    await page
      .waitForSelector('[data-island-host="settings"]', { state: "attached", timeout: 10_000 })
      .catch(() => {});

    const mountedIslands = await page.evaluate(() =>
      Array.from(document.querySelectorAll<HTMLElement>("[data-island-host]"))
        .map((el) => el.dataset.islandHost ?? "")
        .filter(Boolean)
        .sort(),
    );
    const expectedIslands = [
      "action-dock",
      "artifacts",
      "command-center",
      "command-palette",
      "file-preview",
      "global-search",
      "memory-panel",
      "notifications",
      "queue-chips",
      "schedules",
      "settings",
      "starter-gallery",
    ];
    const missingIslands = expectedIslands.filter((k) => !mountedIslands.includes(k));
    checks.push({
      name: "React 19 Islands 全部就绪（无旧版降级缺失）",
      ok: missingIslands.length === 0,
      ...(missingIslands.length > 0
        ? { detail: `缺失=${missingIslands.join(", ")} 已挂载=${mountedIslands.join(", ")}` }
        : {}),
    });

    // 3 Viewports × 4 Themes matrix
    const matrixFailures: string[] = [];
    for (const vp of AUDIT_VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const theme of AUDIT_THEMES) {
        await page.evaluate((t) => {
          try {
            localStorage.setItem("agent-ui-theme", t);
          } catch {
            /* ignore */
          }
          document.documentElement.dataset.theme = t;
        }, theme);
        await page.waitForTimeout(40);
        const state = await inspectViewportState(page);
        if (state.overflowPx > 1) {
          matrixFailures.push(
            `${vp.name}/${theme}: 水平溢出 ${state.overflowPx}px (${state.scrollWidth}>${state.innerWidth})`,
          );
        }
        const lum = cssColorLuminance(state.bodyBg);
        if (isDarkTheme(theme) && lum !== null && lum > 0.25) {
          matrixFailures.push(
            `${vp.name}/${theme}: 暗色主题背景过亮 bg=${state.bodyBg} lum=${lum.toFixed(2)}`,
          );
        }
        if (!isDarkTheme(theme) && lum !== null && lum < 0.5) {
          matrixFailures.push(
            `${vp.name}/${theme}: 浅色主题背景过暗 bg=${state.bodyBg} lum=${lum.toFixed(2)}`,
          );
        }
        if (state.emptyListboxes.length > 0) {
          matrixFailures.push(
            `${vp.name}/${theme}: 空 listbox 违规 (${state.emptyListboxes.join(", ")})`,
          );
        }
      }
    }
    checks.push({
      name: "1440 / 900 / 640 × 4 主题零水平溢出、色域正确且无空 listbox",
      ok: matrixFailures.length === 0,
      ...(matrixFailures.length > 0 ? { detail: matrixFailures.slice(0, 6).join(" | ") } : {}),
    });

    // Interactive overlays in dark theme at desktop & mobile widths
    const overlayFailures: string[] = [];
    for (const vp of [AUDIT_VIEWPORTS[0], AUDIT_VIEWPORTS[2]]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.evaluate(() => {
        document.documentElement.dataset.theme = "dark";
      });

      // 1) Command Palette via Ctrl+K
      await page.keyboard.press("Control+k");
      await page.waitForSelector("#command-palette:not([hidden])", { timeout: 5_000 }).catch(() => {});
      const paletteState = await page.evaluate(() => {
        const el = document.getElementById("command-palette");
        const box = el?.querySelector<HTMLElement>(".palette-box") ?? el;
        return {
          visible: Boolean(el && !el.hidden),
          bg: box ? getComputedStyle(box).backgroundColor : "",
          overflowPx: Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth)),
        };
      });
      if (!paletteState.visible) {
        overlayFailures.push(`${vp.name}/palette: 未打开`);
      } else {
        const lum = cssColorLuminance(paletteState.bg);
        if (lum !== null && lum > 0.35) {
          overlayFailures.push(`${vp.name}/palette: 暗色下背景过亮 ${paletteState.bg}`);
        }
        if (paletteState.overflowPx > 1) {
          overlayFailures.push(`${vp.name}/palette: 水平溢出 ${paletteState.overflowPx}px`);
        }
      }
      await page.keyboard.press("Escape");

      // 2) Hash views: Settings, Command Center, Artifacts, Schedules
      for (const [hash, selector, label] of [
        ["#/settings", "#settings-view:not([hidden])", "settings"],
        ["#/board", "#command-center-view:not([hidden])", "board"],
        ["#/artifacts", "#artifacts-view:not([hidden])", "artifacts"],
        ["#/schedules", "#schedules-view:not([hidden])", "schedules"],
      ] as const) {
        await page.evaluate((h) => {
          location.hash = h;
        }, hash);
        const visible = await page
          .waitForSelector(selector, { timeout: 5_000 })
          .then(() => true)
          .catch(() => false);
        const st = await inspectViewportState(page);
        if (!visible) overlayFailures.push(`${vp.name}/${label}: 视图未显示`);
        if (st.overflowPx > 1) overlayFailures.push(`${vp.name}/${label}: 水平溢出 ${st.overflowPx}px`);
      }

      // Return to home
      await page.evaluate(() => {
        location.hash = "";
      });
      await page.waitForTimeout(50);
    }

    checks.push({
      name: "暗色主题下命令面板 / 设置 / 指挥中心 / 产物在桌面与移动视口正常打开且零溢出",
      ok: overlayFailures.length === 0,
      ...(overlayFailures.length > 0 ? { detail: overlayFailures.join(" | ") } : {}),
    });

    checks.push({
      name: "巡检全程零未捕获 pageerror",
      ok: pageErrors.length === 0,
      ...(pageErrors.length > 0 ? { detail: pageErrors.slice(0, 5).join(" | ") } : {}),
    });
  } finally {
    page.off("pageerror", onPageError);
  }

  return checks;
}
