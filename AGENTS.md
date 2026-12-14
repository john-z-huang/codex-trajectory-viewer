# 项目开发指引

本项目是本地只读的 Codex 轨迹查看器，由 React + Vite Web 和 Node.js HTTP 服务组成。

## 开发前先查 T3 Code

**T3 Code 源码是本项目优先级最高的实现参考，尤其是 Codex 和 Codex App Server 相关代码。** 新增功能、修复问题、调整交互或重构等任何改动，都先查 T3 Code 是否已有相应实现，再确定本项目的改动方案。

1. 先在同级仓库 `../t3code/` 按功能名、协议方法、事件名或字段名搜索。若源码位于其他目录，使用实际路径。沿调用链查阅相关实现和测试，按需追溯它们依赖的共享模块。
2. 有对应实现时，优先复用或移植适用的代码和测试。无法直接复用时，仍优先参考 T3 Code 的字段映射、状态转换、交互和异常处理，适配本项目的本地只读模型。回放时只使用记录中的证据，不启动 Codex App Server，不执行轨迹中的命令。
3. 确认没有对应实现后，沿用本项目已有模式。若源码不可访问，说明查阅限制，基于已核实的本地实现继续可独立完成的工作。
4. 移植代码时注明来源文件和参考提交，保留许可与归属说明。已有映射见 [T3 Code 代码来源](apps/web/README.md#t3-code-代码来源)。保持查看器可独立构建和运行，不依赖本机的 T3 Code 目录。

按任务选择查阅入口，以下路径相对于 T3 Code 仓库根目录。

| 任务                                        | 优先查阅                                                                                                                                              |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Codex App Server 协议、请求、通知和回放     | `packages/effect-codex-app-server/src/` 下的 `protocol.ts`、`schema.ts`、`client.ts`、`replay.ts`                                                     |
| Codex 线程、轮次、工具调用、子代理和中断    | `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`、`apps/server/src/provider/Drivers/CodexDriver.ts`                                      |
| 会话发现、rollout 解析和 Token 用量         | `apps/server/src/project/AgentSessionScanner.ts`、`apps/server/src/provider/CodexTurnTokenUsage.ts`、`apps/server/src/provider/Drivers/codexUsage.ts` |
| macOS 与 Web 共用的消息展示、折叠和工作记录 | `apps/web/src/components/chat/`、`packages/shared/src/turnFoldReplies.ts`、`packages/client-runtime/src/work-log/`                                    |

## 本地数据与只读边界

- API 和 Vite 只绑定本机回环地址。会话内容、原文及临时副本不得上传、发送到远端或用于遥测。查看器运行不依赖远程服务。
- 禁止写入、删除、移动或替换真实 `CODEX_HOME`、`CODEX_SQLITE_HOME` 中的文件，包括 SQLite 伴随文件。只从 `CODEX_HOME` 下的 `sessions/` 和 `archived_sessions/` 发现 JSONL。详情接口只接受已发现会话的不透明 ID，不接受任意文件路径。
- SQLite 目录取自 `CODEX_SQLITE_HOME`，未设置时使用 `CODEX_HOME`。仅允许 `state_5.sqlite`、`thread_history_1.sqlite`、`goals_1.sqlite`。使用现有私有临时快照机制，只读查询快照，不打开或复制源 `-shm`，禁止迁移、修复、写事务和 checkpoint。数据库或字段不可用时显示来源状态，继续提供 JSONL 轨迹。
- 按完整工作目录字符串分组，依次取 `threads.cwd`、`session_meta.cwd`，缺失时归入“项目未知”。不扫描工作目录，不通过 Git remote 推断项目。

## 轨迹解析与展示

- JSONL rollout 是规范来源。按物理行序独立解析，保留行号和原文。兼容 `event_msg` 的键名事件和 `payload.type` 两种结构。未知事件、空行和损坏行均可定位，单行错误不阻断后续记录。
- SQLite 只补充元数据、分页历史和目标。按已发现的会话及 `thread_id`、`turn_id` 关联。合并逻辑活动时保留每条来源证据，明确区分记录值和推断状态。
- 仅用户和助手正文、工具结果及 MCP `result.content` 中明确的文本项可按 CommonMark 渲染，保留原顺序。参数、命令输出、diff、元数据、非文本项和原始 JSON 保持纯文本。
- Markdown 使用 React 节点，禁用原始 HTML，过滤脚本类和 `data:` 等危险链接。图片只显示替代文本，不发起外部请求。

## 工作区与代码边界

- Node.js 和 pnpm 版本以根 [package.json](package.json) 为准。各包声明直接依赖，内部依赖用 `workspace:*`，共用根 `pnpm-lock.yaml` 和 `tsconfig.base.json`。保持严格类型检查，不用 `any`、`allowJs` 或忽略类型错误绕过检查。升级 TypeScript 时精确锁定最新稳定的 6.x 版本。
- [Web](apps/web/README.md) 的 `apps/web/src/` 使用 TS/TSX。组件按功能放入 `components/`，跨功能通过各目录的 `index.ts` 引用，目录内直接引用实现。跨组件的详情和分页状态放在 `hooks/`，纯逻辑放在 `lib/`。HTTP DTO 在 `types/` 独立维护，不导入服务端内部类型。CSS 由 `style.css` 按级联顺序导入。
- [Server](apps/server/README.md) 的 `apps/server/server/index.ts` 负责组合和启动，保留 `createAppServer`、`discoverSessions` 导出。使用 NodeNext ESM，相对导入保留 `.js` 扩展名。只编译本包 `server/`，开发、测试和生产使用 `server-dist/` 的 JavaScript。
- [共享预览包](packages/rollout-preview/README.md) 仅放纯预览逻辑。Server 通过默认入口使用编译产物，Web 通过 `/source` 使用 TS。部署包含共享包清单和 `dist/`。两个应用独立构建，不生成或清理对方的产物。
- `archive/` 不参与工作区安装、构建、测试和质量检查。活动包不得引用归档代码。历史 MCP 事件仍由 Web 解析和展示。

## 验证

- 自动化、CI 和手工验收只用隔离的合成 JSONL 与 SQLite 数据，不读取真实会话或数据库行。验证只读行为时比较合成源文件读取前后的内容或哈希。
- 测试使用 JavaScript 和 `node:test`，覆盖关键函数及跨函数流程，保留已有行为断言。业务测试随包放在 `test/`，跨包测试放在 `integration-tests/test/`，根脚本测试放在 `scripts/test/`。Web 纯函数测试用 `tsx`，组件测试用 Vite SSR。
- 从仓库根按改动范围运行[工作区脚本](README.md#常用命令)。行为变更补充合成用例，运行相关测试和生产构建。常规检查包括 `check`、`typecheck`、`test`、`build`。涉及构建隔离或类型契约时分别运行 `test:isolation`、`test:types`。
- 前端行为、交互或布局变化还须运行 `/bin/bash -c 'pnpm run test:browser'`。首次使用前按 `libs-local-docs-skill` 查阅两套 CLI 文档。使用 `playwright-cli` 和 `chrome-devtools` 无头验证真实 Vite 页面，不以 GUI、浏览器 MCP 或其他自动化入口替代。
- 使用 `scripts/browser/` 的独立资料、会话 ID 和回环服务，关闭遥测、CrUX 和更新检查。核对 DOM、激活来源、控制台及网络请求，失败须非零退出。只清理本次创建的实例，证据留在忽略的 `.browser-artifacts/`。详见[浏览器验收与排错](README.md#通过-cli-验证真实页面)。
