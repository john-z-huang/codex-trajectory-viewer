import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiPort = Number(process.env.PORT || 4317);

export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    // 工作区根包含归档和服务端源码，开发页面仅需 Web、预览包与 pnpm 依赖。
    fs: {
      allow: [".", "../../packages/session-preview", "../../node_modules"].map(
        (directory) => fileURLToPath(new URL(directory, import.meta.url)),
      ),
    },
    proxy: {
      "/api": { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false },
    },
  },
});
