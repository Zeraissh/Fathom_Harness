import { resolve } from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const ROOT = resolve(import.meta.dirname);
const PUBLIC_OUT = resolve(ROOT, "../public/web");
const PROXY_TARGET = process.env.AGENT_UI_PROXY_TARGET ?? "http://127.0.0.1:4173";

/**
 * Phase 1 渐进迁移构建配置（Strangler Fig / Island 模式）：
 *
 * - 生产构建（`npm run ui:build`）：把 `ui/web/src/islands.tsx` 打包成标准 ES 模块
 *   `ui/public/web/islands.js` + `ui/public/web/islands.css`，由 `ui/server.ts` 原样静态托管。
 * - 开发态（`npm run ui:dev`）：Vite HMR 服务，将 `/api`、`/vendor` 与旧静态资源代理到
 *   本机宿主（默认 `http://127.0.0.1:4173`）。
 */
export default defineConfig({
  root: ROOT,
  plugins: [react()],
  define: {
    "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV ?? "production"),
  },
  build: {
    outDir: PUBLIC_OUT,
    emptyOutDir: true,
    sourcemap: true,
    lib: {
      entry: resolve(ROOT, "src/islands.tsx"),
      formats: ["es"],
      fileName: () => "islands.js",
    },
    rollupOptions: {
      output: {
        assetFileNames: (assetInfo) =>
          assetInfo.names?.some((n) => n.endsWith(".css")) ? "islands.css" : "assets/[name]-[hash][extname]",
      },
    },
  },
  server: {
    port: 5174,
    proxy: {
      "/api": { target: PROXY_TARGET, changeOrigin: true },
      "/vendor": { target: PROXY_TARGET, changeOrigin: true },
    },
  },
});
