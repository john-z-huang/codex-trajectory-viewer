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
]);
