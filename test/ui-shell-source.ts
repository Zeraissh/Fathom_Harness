import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const UI_PUBLIC_DIR = join(HERE, "..", "ui", "public");
export const UI_INDEX_HTML_PATH = join(UI_PUBLIC_DIR, "index.html");
export const UI_SHELL_MAIN_PATH = join(UI_PUBLIC_DIR, "shell", "main.js");

/** 同步读取完整的 Web UI 壳源码（index.html 骨架 + 抽离出的 shell/main.js 主控制器）。 */
export function readUiShellSourceSync(): string {
  return (
    readFileSync(UI_INDEX_HTML_PATH, "utf-8") +
    "\n" +
    readFileSync(UI_SHELL_MAIN_PATH, "utf-8")
  );
}

/** 异步读取完整的 Web UI 壳源码（index.html 骨架 + 抽离出的 shell/main.js 主控制器）。 */
export async function readUiShellSource(): Promise<string> {
  const [html, main] = await Promise.all([
    readFile(UI_INDEX_HTML_PATH, "utf-8"),
    readFile(UI_SHELL_MAIN_PATH, "utf-8"),
  ]);
  return `${html}\n${main}`;
}

/** 同步读取抽离出的壳主控制器脚本 ui/public/shell/main.js。 */
export function readUiShellScriptSync(): string {
  return readFileSync(UI_SHELL_MAIN_PATH, "utf-8");
}

export const UI_STYLES_CSS_PATH = join(UI_PUBLIC_DIR, "styles.css");

/**
 * 同步读取完整 UI 样式表：按 `ui/public/styles.css` 的 `@import url("./styles/...")`
 * 顺序内联展开全部样式模块，保证静态对比度/断点/令牌审计与浏览器级联顺序一致。
 */
export function readUiStylesSync(): string {
  const entry = readFileSync(UI_STYLES_CSS_PATH, "utf-8");
  return entry.replace(/@import\s+url\(["']\.\/(styles\/[^"']+)["']\)\s*;/g, (_m, rel: string) =>
    readFileSync(join(UI_PUBLIC_DIR, rel), "utf-8"),
  );
}

/** 异步读取完整 UI 样式表（展开 @import 模块）。 */
export async function readUiStyles(): Promise<string> {
  return readUiStylesSync();
}
