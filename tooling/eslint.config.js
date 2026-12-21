import js from "@eslint/js";
import { defineConfig } from "eslint/config";
import globals from "globals";
import tseslint from "typescript-eslint";

const code = ["**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}"];
const browser = ["apps/web/src/**/*.{ts,tsx}"];

export default defineConfig([
  {
    ignores: [
      "**/node_modules/**",
      "archive/**",
      ".pnpm-store/**",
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
    // 生产源码统一执行规模与复杂度约束。
    files: [
      "apps/server/server/**/*.ts",
      "apps/web/src/**/*.{ts,tsx}",
      "packages/*/*.ts",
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
]);
