import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

const code = ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"];
const browser = [
  "trajectory-web/src/**/*.{ts,tsx}",
  "log-web/src/**/*.{ts,tsx}",
];

export default defineConfig([
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/server-dist/**",
      "**/host-dist/**",
      "**/.serena/**",
      "**/.browser-artifacts/**",
      "**/.playwright-cli/**",
    ],
  },
  {
    files: code,
    extends: [js.configs.recommended],
    languageOptions: { ecmaVersion: "latest", sourceType: "module" },
  },
  { files: code, ignores: browser, languageOptions: { globals: globals.node } },
  { files: browser, languageOptions: { globals: globals.browser } },
  {
    files: ["**/*.{ts,mts,cts,tsx}"],
    extends: [tseslint.configs.recommended],
    rules: {
      "@typescript-eslint/ban-ts-comment": [
        "error",
        {
          "ts-ignore": true,
          "ts-nocheck": true,
          "ts-expect-error": "allow-with-description",
          minimumDescriptionLength: 10,
        },
      ],
    },
  },
  {
    // 生产源码统一执行规模与复杂度约束；下方仅保留已确认的公开签名例外。
    files: [
      "trajectory-server/server/**/*.ts",
      "trajectory-web/src/**/*.{ts,tsx}",
      "log-server/server/**/*.ts",
      "log-web/src/**/*.{ts,tsx}",
      "trajectory-mcp/src/**/*.ts",
      "shared/*.ts",
    ],
    rules: {
      "max-lines": [
        "error",
        { max: 300, skipBlankLines: true, skipComments: true },
      ],
      "max-lines-per-function": [
        "error",
        { max: 50, skipBlankLines: true, skipComments: true },
      ],
      complexity: ["error", 10],
      "max-depth": ["error", 3],
      "max-params": ["error", 3],
      "max-statements": ["error", 15],
      "max-nested-callbacks": ["error", 3],
      "no-nested-ternary": "error",
      "no-self-compare": "error",
    },
  },
  {
    // 保留详情完成回调的既有四参数公开契约，内部操作使用请求对象。
    files: [
      "trajectory-web/src/hooks/session-detail/model.ts",
      "trajectory-web/src/components/session-refresh/callbacks.ts",
    ],
    rules: { "max-params": ["error", 4] },
  },
  {
    // MCP 客户端及错误构造函数保留既有调用签名，避免破坏跨包公开契约。
    files: ["trajectory-mcp/src/trajectory/api-client.ts"],
    rules: { "max-params": ["error", 8] },
  },
  {
    files: ["trajectory-mcp/src/shared/errors.ts"],
    rules: { "max-params": ["error", 4] },
  },
  {
    // 四个旧公共方法保留位置参数契约；内部模块仍使用三参数上限。
    files: ["trajectory-server/server/rollout-reader.ts"],
    rules: { "max-params": ["error", 5] },
  },
  {
    // 四个 SQLite 兼容入口保留原有位置参数；内部读取使用请求对象。
    files: ["trajectory-server/server/sqlite-reader.ts"],
    rules: { "max-params": ["error", 8] },
  },
  {
    // readLogPage/openLogDownload 保留既有四参数签名。
    files: ["log-server/server/log-reader.ts"],
    rules: { "max-params": ["error", 4] },
  },
  {
    // 保留 TimelineEventCard 的 onToggleCollapse 四参数公开回调契约。
    files: [
      "trajectory-web/src/components/timeline/model.ts",
      "trajectory-web/src/components/timeline/useTimelineReading.ts",
    ],
    rules: { "max-params": ["error", 4] },
  },
]);
