# 代码质量工具

本包独立维护 ESLint、TypeScript ESLint、Prettier 和配置，所有直接依赖精确锁定。根包只通过 `scripts/quality.js` 编排，不安装业务或工具依赖。本包需要 Node.js `^22.13.0` 或 `>=24`；Node 23 不在此 ESLint 版本的支持范围。此要求适用于开发质量工具，各应用运行要求仍以各自 `package.json` 为准。

在仓库根执行 `pnpm install --frozen-lockfile`，之后可从根目录运行以下命令。

| 根命令                      | 范围与作用                                        |
| --------------------------- | ------------------------------------------------- |
| `pnpm run lint`             | 全仓已跟踪及未被忽略的未跟踪 JS/TS 文件，静态检查 |
| `pnpm run lint:fix`         | 同上，写入 ESLint 可自动修复项                    |
| `pnpm run format:check`     | 检查相对 HEAD 的改动及未跟踪文件的格式            |
| `pnpm run format`           | 格式化同一本次改动范围                            |
| `pnpm run format:check:all` | 显式检查全仓受支持文件的格式                      |
| `pnpm run format:all`       | 显式格式化全仓受支持文件                          |
| `pnpm run check`            | 顺序运行 `lint` 和 `format:check`                 |

默认格式化通过 Git HEAD diff 选取当前工作区相对 HEAD 有变化的文件，包含 staged 和 unstaged 的修改，并加入未被忽略的 untracked 文件；仅处理 Prettier 能识别的文件类型。删除文件和符号链接不处理。仅目录发生变化、文件名与 Git 内容均未变的文件保留原有格式。全仓格式检查仍会检查这些文件。格式化操作写工作区文件，不自动更新暂存区；部分暂存的文件应先检查改动，再按需要暂存。

默认只格式化本次改动，避免大面积重排无关旧文件。全仓格式化只应在明确需要统一整理时使用。已提交后的文件不再属于 HEAD diff，可用显式全仓只读命令检查。

文件选择排除 `archive/`、`pnpm-lock.yaml`、依赖和构建目录、`.git`、`.serena`、浏览器证据与 CLI 资料，以及 JSONL/NDJSON/SQLite/DB 数据和对应伴随文件。固定版本的协议源码目录 `packages/codex-app-server-protocol/src/` 和生成的响应映射 `apps/server/server/codex-app-server-protocol-impl/responses.ts` 由 `pnpm run protocol:check` 单独校验。质量入口处理仓库文件，不扫描真实 Codex 会话目录。

`eslint.config.js` 使用 flat config、JavaScript recommended 与 TypeScript recommended 规则，区分浏览器源码和 Node 环境，并限制绕过类型检查的注释。ESLint 不替代各包独立 TypeScript 配置。`prettier.config.js` 定义统一格式；没有把历史格式差异作为运行行为测试。

`apps/server/server/`、`apps/web/src/` 和共享包启用 TS/JS 规范的规模规则：文件最多 300 行、函数最多 50 行（均排除空行和纯注释），圈复杂度最多 10、控制流与回调嵌套最多 3 层、参数最多 3 个、函数语句最多 15 条，并禁止嵌套三元表达式。认知复杂度仍需人工核对状态变化、资源所有权及跨文件跳转；这些自动指标不代表全仓历史代码已达标。

检查不符合规则或执行失败时返回非零；`lint:fix` 后仍需处理无法自动修复的问题。`check` 只聚合静态规则和默认范围格式检查，不包含 `typecheck`、业务测试、浏览器验收或生产构建，相关验收仍按根 README 执行。
