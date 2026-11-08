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
    // 按已治理的业务模块启用规模约束，存量模块继续渐进整理。
    files: [
      "trajectory-server/server/index.ts",
      "trajectory-server/server/http/**/*.ts",
      "trajectory-server/server/session-api.ts",
      "trajectory-server/server/session-api/**/*.ts",
      "trajectory-server/server/logger.ts",
      "trajectory-server/server/logger/**/*.ts",
      "trajectory-server/server/rollout-reader.ts",
      "trajectory-server/server/rollout-reader/**/*.ts",
      "trajectory-server/server/sqlite-reader.ts",
      "trajectory-server/server/sqlite-reader/**/*.ts",
      "log-server/server/log-reader.ts",
      "log-server/server/log-reader/**/*.ts",
      "trajectory-web/src/components/timeline/**/*.{ts,tsx}",
      "trajectory-web/src/lib/logger.ts",
      "trajectory-web/src/lib/logger/**/*.ts",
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
    },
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
