import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readWebConfig } from "./host/config.ts";

const { webPort, apiPort } = readWebConfig();
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: webPort,
    strictPort: true,
    proxy: { "^/api/logs(?:/[^/?]+(?:/download)?)?(?:\\?.*)?$": "http://127.0.0.1:" + apiPort },
  },
});
