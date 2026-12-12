# 项目开发指引

## 项目目标与技术栈

- 本项目是 Codex 本地运行轨迹查看器：React + Vite 展示端和 Node.js 本地 HTTP 服务（TypeScript 6.x，ES modules）。
- JSONL rollout 是会话轨迹的规范来源；SQLite 仅提供线程元数据、分页历史与关联目标等补充信息。
- 服务仅绑定本机回环地址。会话数据不上传、不复制到远端，也不依赖远程服务。
- 项目分组按会话 cwd 的完整路径字符串进行。优先使用 SQLite `threads.cwd`，缺失时回退到 JSONL `session_meta.cwd`；无 cwd 的会话归入“项目未知”。同名目录必须能通过完整路径区分。只能使用记录中已有的路径字符串，不扫描项目目录、不读取 CODEX_HOME 以外的数据，也不通过 Git remote 推断项目。

## 子项目与 TypeScript 架构约定

- 用户已授权按 Issue #53 将两个 Web 各自的 `src/` 运行源码迁移为 TS/TSX；本决定替代此前前端固定 JS/JSX 的边界。保留现有组件、Hook 和纯逻辑职责，不改变业务行为。测试、浏览器脚本和 Vite 配置继续使用 JavaScript，CSS 保持原样。
- 用户已进一步确认轨迹应用拆为 `trajectory-server/` 与 `trajectory-web/`，与 `log-server/`、`log-web/` 对齐。四应用各自维护 package、lock、直接依赖、配置、构建和测试。根包仅保留编排脚本及仓库文档，不添加业务源码或业务依赖，也不以根 node_modules 为子包兜底。日志 Web 的生产静态宿主使用独立 Node TypeScript 配置。
- 客户端使用独立 strict/noEmit/DOM/Bundler 配置；迁移完成后不得依赖 allowJs、any 或忽略类型错误绕过检查。HTTP DTO 在各客户端维护，不直接导入服务端内部类型。
- `shared/` 是独立本地依赖包 `@codex-trajectory/rollout-preview`，两轨迹包显式依赖 `file:../shared`。仅保留最小纯预览逻辑，独立编译至 `shared/dist/`（JS 和声明）；Server 通过包默认入口消费 compiled JS，Web 通过 `/source` 子入口消费 TS。服务端 rootDir 不包含前端或共享 TS。部署须提供共享包编译产物与 manifest，不需要 TS loader。
- 服务端目标编译器固定为最新稳定的 TypeScript 6.x，不使用 TypeScript 7.x、预览版或 nightly。当前项目锁定 TypeScript 6.0.3；升级时选择当时最新稳定的 6.x 版本，并在 `package.json` 和 lockfile 中精确锁定版本。
- 服务端 TypeScript 使用独立的 `trajectory-server/tsconfig.server.json`，编译范围只包含本包 `server/`。保留 Node ESM：与 `"type": "module"` 和 `NodeNext` 模块解析一致；TS 源码中的相对 ESM 导入保留可运行时解析的 `.js` 扩展名。
- 服务端编译产物使用独立的 `trajectory-server/server-dist/`，不得与 Vite 的 `dist/` 混用。构建、开发、生产启动和测试须明确消费编译后的服务端 JavaScript；迁移完成后由 `npm start` 启动 `trajectory-server/server-dist/index.js`。
- 业务测试随所属包迁移；跨包回归放独立 `integration-tests/`，编排脚本回归放 `scripts/test/`，不在根恢复通用 `test/`。测试继续使用 JavaScript 和 Node 内置 `node:test`；前端纯函数测试通过精确锁定的 tsx 加载 TS，UI 测试继续通过 Vite SSR，服务端测试针对编译 JS。保留所有原行为断言，只适配路径和测试归属。
- 根目录提供 build:server、build:web、build:log-server、build:log-web 四个独立目标；build 保留主应用构建，build:all 聚合四个目标。独立目标不得生成或清理其他应用产物；主服务允许前置构建最小 shared 依赖。

## 项目结构与模块职责

```text
trajectory-web/src/
  main.tsx                     浏览器入口与根组件挂载
  components/
    SessionViewer.tsx          会话数据、刷新、标签状态与页面组合
    MarkdownContent.tsx         Markdown 安全渲染
    sidebar/                   侧栏外壳、会话搜索、项目分组、虚拟列表和键盘导航
      SessionSidebar.tsx
      SessionSearch.tsx
    workspace/                 工作区、会话标签、持续挂载面板与详情加载连接
      SessionWorkspace.tsx
      SessionPanel.tsx
    session-detail/            会话元数据、子代理与 JSONL/SQLite 来源切换
      SessionDetail.tsx
      SessionSourceTabs.tsx
    sqlite/                    SQLite 来源状态、会话说明和历史展示
      SqliteSupplement.tsx
      SqliteSessionInfo.tsx
    conversation/              对话操作控件与类型筛选
      ConversationControls.tsx
      ConversationTypeFilter.tsx
    timeline/                  时间线、对象卡片、阅读状态、正文和原文能力
      Timeline.tsx
      TimelineEventCard.tsx
      navigation/              查找、分页、键盘导航及焦点恢复
      raw/                     原文片段、下载预检和 SQLite 本地原文
  hooks/
    useSessionDetail.ts         会话详情读取与 SQLite 历史分页状态
  lib/
    formatters.ts               日期和子代理状态文案
    markdown-components.ts      Markdown 渲染节点
    markdown-content.ts         Rollout/MCP 文本项的 Markdown 判定
    projects.ts                 按完整 cwd 分组、排序和搜索会话
    rollout.ts                  JSONL 逐行解析及时间线模型
    session-identity.ts         子代理身份归一化、标题和会话类型
    session-tabs.ts             会话标签状态转换
  styles/
    *.css                       按基础、导航、工作区、时间线、SQLite、项目、
                                Markdown、布局、标签和响应式职责拆分的样式
  style.css                     样式模块入口；导入顺序影响 CSS 级联
trajectory-server/server/
  index.ts                      本地 HTTP 服务组合、启动及公开导出
  session-discovery.ts          rollout 发现、摘要和会话身份元数据
  session-api.ts                会话列表/详情 API 及响应组装
  static-files.ts               生产构建静态文件服务
  sqlite-reader.ts              只读 SQLite 元数据、历史和目标读取
  subagents.ts                  子代理发现、关联和活动状态
  types.ts                      服务端输入、会话和响应类型
shared/rollout-preview.ts        最小共享预览；独立包输出 dist JS/声明
log-server/                     独立只读日志 API（server-dist）
log-web/                        独立 TSX 页面（dist）与 TS 宿主（host-dist）
trajectory-web/src/types/      客户端 HTTP DTO 与来源投影，不导服务端内部类型
trajectory-web/test/           Web 合成单测与界面测试
trajectory-server/test/        Server 合成测试
shared/test/                   共享纯函数测试
integration-tests/test/        跨包回归（独立测试 package）
scripts/test/                  根编排脚本回归，非业务测试
```

- 新增或修改 UI 时优先放入 `components/` 中对应功能目录；跨功能引用通过该目录的 `index.ts`，目录内部直接引用实现文件，避免通过自身入口形成循环依赖。根目录保留页面组合和通用 Markdown 渲染。跨组件的详情/分页状态放在 hook，纯数据处理放在 `trajectory-web/src/lib/`。
- `trajectory-server/server/index.ts` 负责依赖组合和本地服务启动；路由数据处理、rollout 发现与静态文件服务分别维护在独立模块中。保持 `createAppServer`、`discoverSessions` 的现有导出。
- CSS 从 `trajectory-web/src/style.css` 统一导入。拆分或调整导入时须保留既有选择器、声明与级联结果。

## CODEX_HOME 只读红线

- 只能读取并展示 Codex 执行记录；绝不修改任何已有记录。
- 严禁对 `CODEX_HOME` 下任何文件执行写入、追加、删除、截断、重命名、移动、替换或迁移，包括 JSONL、SQLite 数据库及 SQLite 伴随文件。
- 仅用户明确要求安装或移除 MCP 配置时，可通过官方 `codex mcp add` / `codex mcp remove` 登记或移除指定服务项；这一配置例外不适用于服务运行、真实手工验收、执行记录、SQLite、伴随文件或 migrations。安装脚本的自动化验收仍仅使用隔离 `CODEX_HOME`，不得自行登记到真实用户配置。
- SQLite 必须以只读模式打开。禁止运行 Codex migrations，禁止写事务、建表、修复、压缩、checkpoint 或其他可能改变数据库及伴随文件的操作。
- 服务只从配置的 `CODEX_HOME` 会话目录发现 JSONL（`sessions`、`archived_sessions`），并只打开明确列出的数据库：`state_5.sqlite`、`thread_history_1.sqlite`、`goals_1.sqlite`。不要按扩展名扫描数据库；首版不要读取日志、记忆和队列库。
- SQLite 文件位置来自 `CODEX_SQLITE_HOME`（未设置时使用 `CODEX_HOME`），不得由请求参数指定路径。会话详情只接受当前发现列表中的不透明 ID，不提供任意文件读取接口。
- 缺少数据库、表、字段或遇到 schema 漂移时应返回可读状态并优雅降级，不能因此阻断可用的 JSONL 轨迹。
- 测试只能使用隔离的合成 JSONL / SQLite fixtures。不得读取真实本机 Codex transcripts 或数据库 rows；验证只读行为时比较合成文件读取前后的内容或哈希。
- 上述测试数据限制默认适用于自动化和 CI。仅用户明确授权本机指定 Root 及关联子代理后，可通过独立 `test:mcp:real` 入口执行真实 MCP 回归（`test:mcp:local` 兼容转发至同一套件）：必须传 `--allow-real-data` 和源目录外的显式 Session/Thread 目标配置，禁止真实数据 CI 调用；Node 文件写权限仅覆盖私有临时目录，临时 Server 不注入 logger，MCP 使用 external 模式。原模拟测试保持独立，真实套件逐项映射原用例并报告各目标 PASS/FAIL/SKIP；真实来源未在明确扫描上限内提供 BLOB、重复 ID 等前提时标记 SKIP，不能伪造记录补齐。仅本机 analysis 路由的传输故障注入必须与真实来源断言分开标记。固定三库、私有只读快照与所有源写禁令继续生效；不得提交或上传真实正文、目标配置或原始结果，只保留私有临时目录内的脱敏报告。运行中 Codex 自身的追加仅作并发观察，不能替代合成数据的只读哈希断言。

## 通过本地 MCP Client CLI 调用服务

- 本机通过 `uv tool` 安装的包为 `dev-agent-toolkit-mcp-client`，实测版本为 `0.2.0`，可执行文件为 `dev_agent_toolkit_mcp_client_cli`。用 `/bin/bash -c 'uv tool list'` 核对安装，用 `/bin/bash -c 'dev_agent_toolkit_mcp_client_cli call --help'` 核对子命令参数。详细说明见 `~/.agents/skills/dev-agent-toolkit/references/mcp-tools.md` 的「通过本地 MCP Client 调用」。
- 先用 `registry list` 查客户端已登记的本地 stdio 服务，使用 `result.servers` 返回的服务 ID。必要时用 `registry get <服务 ID>` 核对启动程序、参数和工作目录，避免泄露私有配置。指定独立注册表时，将 `--registry <文件路径>` 放在子命令之前。安装了服务程序或已在 Codex 登记，均不能保证它已在此客户端登记。
- 从目标工作树内按顺序查看服务信息、列出工具短名、核对 `inputSchema` 和工具注解，再调用。以下示例使用已登记的 `dev-agent-toolkit-tools`，其中两条命令用 `jq` 精简输出。仓库工具的 `repo_path` 应指向当前工作树的绝对根路径。示例工具只检查暂存区的空白错误，不检查未暂存内容。

```bash
/bin/bash -c 'exec dev_agent_toolkit_mcp_client_cli registry list'
/bin/bash -c 'set -o pipefail; dev_agent_toolkit_mcp_client_cli server info "$1" | jq ".result.serverInfo"' _ 'dev-agent-toolkit-tools'
/bin/bash -c 'set -o pipefail; dev_agent_toolkit_mcp_client_cli request "$1" tools/list | jq -r ".result.tools[].name"' _ 'dev-agent-toolkit-tools'
/bin/bash -c 'exec dev_agent_toolkit_mcp_client_cli request "$1" tools/schema --json "$2"' _ 'dev-agent-toolkit-tools' '{"name":"check_staged_changes"}'
/bin/bash -c 'root=$(git rev-parse --show-toplevel) && exec dev_agent_toolkit_mcp_client_cli call "$1" "$2" --arg repo_path "$root"' _ 'dev-agent-toolkit-tools' 'check_staged_changes'
```

- `call <服务 ID> <工具短名>` 的 `--arg 名称 值` 可重复使用，只传字符串。数字、布尔值、数组和嵌套对象使用 `--json`、`--stdin` 或 `--file` 传完整参数对象，三者与 `--arg` 互斥。调用后核对进程退出状态、顶层 `ok`、`result.isError` 及工具业务字段。上例应有 `result.structuredContent.passed=true`。没有结构化输出时查看 `result.content`。
- `request` 和 `call` 默认每次新建连接。需保留项目绑定或多步操作状态时，用 `session open <服务 ID>` 取得 `result.session_id`，后续对同一服务的 `request` 或 `call` 带上 `--session <ID>`，结束后用 `session close <ID>` 关闭本次会话。
- 缺少客户端、服务程序或注册项时说明具体缺口，继续可独立完成的工作。未经授权不得安装、改注册表或执行写操作。本客户端调用仍遵守上文的只读与合成数据限制，真实轨迹回归沿用 `test:mcp:real` 的授权要求。浏览器验收仍使用下文的两个专用 CLI。

## Rollout 解析要求

- 每行独立解析，保留原始顺序及原始 JSON。未知事件和损坏行应显示为可读记录/告警，不得丢弃或中断整份会话。
- 兼容 Codex rollout 中 `event_msg` 的 keyed event 和 `payload.type` discriminator 结构。
- SQLite `thread_history_1.sqlite` 是分页历史投影，不替代 JSONL 规范轨迹。关联依赖已发现会话的 thread/session ID；历史通过 `thread_id`、`turn_id` 关联。
- 缺少或无法识别的字段不应触发修复真实数据库的尝试。
- user/assistant 正文以及工具结果中已识别的文本项可以按 CommonMark 渲染。工具结果若为 JSON 内容列表，按原顺序抽取文本对象的 `text`；图像、音频、加密、未知项及非文本结构保留纯文本/原始 JSON 视图。
- MCP `result.content` 的文本项适用相同规则。不要把工具调用参数、shell stdout/stderr、元数据或整个 JSON 对象自动当作 Markdown；原始 JSON 始终保留为纯文本查看。
- Markdown 使用 React 节点渲染，禁用原始 HTML；链接须过滤脚本类和 `data:` 等危险协议。Markdown 图片只显示替代文本，不自动请求外部资源。新增解析和渲染验收使用合成数据。

## 浏览器真实页面验证

### 先查本地 CLI 文档

- 首次使用任一 CLI 前，先读 `~/.agents/skills/libs-local-docs-skill/SKILL.md` 的「查阅 Playwright CLI 和 Chrome DevTools CLI 资料」，再按 `docs/sources.md` 定位并查阅下面两份 CLI 说明。以下路径相对于该 Skill 的 `docs/` 目录。
- Playwright CLI 先读 `playwright-cli/README.md`，重点看 Sessions、DevTools 和 Configuration file。按需查 `playwright-cli/skills/playwright-cli/references/`，官网 CLI 手册从 `playwright-cli-web/agent-cli/introduction.mdx` 进入。注意区分 Agent CLI 与 Playwright Test 运行器。
- Chrome DevTools CLI 先读 `chrome-devtools-mcp/docs/cli.md`，重点看命令参数、输出格式和会话隔离。工具参数查同目录的 `tool-reference.md`，启动选项查 `configuration.md`，排错查 `troubleshooting.md`。终端命令名为 `chrome-devtools`，`chrome-devtools-mcp` 是提供该命令的包名。
- 可用以下命令定位相关段落并核对实际可执行文件的版本。缓存跟踪上游开发分支，遇到差异时检查各缓存的 `package.json` 和 Git 提交，再对照本机子命令的 `--help` 与 `scripts/browser/providers/`。验收 #71 时，Playwright CLI 本机为 `0.1.22`、缓存为 `0.1.25`，DevTools CLI 本机为 `1.15.0`、缓存为 `1.14.0`。这些版本仅供排查差异。

```bash
/bin/bash -c 'cd "$HOME/.agents/skills/libs-local-docs-skill/docs" && rg -n "Sessions|run-code|requests --static|evaluate_script|pageId|output-format" playwright-cli/README.md chrome-devtools-mcp/docs/cli.md'
/bin/bash -c 'export CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS=1 CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1; "${PLAYWRIGHT_CLI_PATH:-playwright-cli}" --version && "${CHROME_DEVTOOLS_CLI_PATH:-chrome-devtools}" --version'
```

### 隔离验收

- 前端行为、页面交互或布局变更应在既有 Node 合成测试之外，运行 `npm run test:browser` 验证真实 Vite 页面；可用 `test:browser:playwright` / `test:browser:devtools` 单独定位问题。生产构建仍须通过。
- 开发流程通过命令行中已配置的 `@playwright/cli` 的 `playwright-cli` 和 `chrome-devtools-mcp` 的 `chrome-devtools` 命令执行无头验证。不得改用 computer use、browser use、浏览器 MCP 工具或 GUI 操作替代 CLI 验收。
- 优先使用 `scripts/browser/` 的隔离入口；其合成 CODEX_HOME、SQLite 目录、临时浏览器资料和服务端口不得改成真实用户数据。手工排查使用 `npm run browser:serve`，只访问它输出的 loopback URL，结束后按该入口的提示清理。
- 验证至少检查真实渲染 DOM、当前激活来源、console/runtime error 和 API/资源请求状态，CLI/断言失败必须以非零退出。证据放入忽略的 `.browser-artifacts/`，不得提交浏览器资料、真实会话或敏感日志。
- DevTools 遥测、CrUX 与更新检查必须关闭；CLI 会话和 daemon 使用本次独有 ID，只关闭本次创建的实例，不用 `kill-all` 或终止其他开发者的会话。更新全局 CLI 后重跑两条路线；具体操作见 README 的浏览器验证说明。

### CLI 使用与排错经验

- 工作树位于 `~/.codex/` 内时，为验收和手工排查入口设置保护范围外的 `BROWSER_ARTIFACT_DIR`，例如 `/private/tmp/ctv-browser/.browser-artifacts`。自动验收默认覆盖主 Web 和日志 Web，单独排查可追加 `-- --target main` 或 `-- --target logs`。手工排查沿用 `manual.json` 中的 URL、会话 ID 和临时资料目录，先关闭本次 CLI 会话，再用 Ctrl-C 结束服务。
- Playwright 的 `open`、`run-code`、`console`、`requests`、`close` 均传相同的 `-s=<id>`。多行检查用 `run-code --filename=<文件>` 避免多层引号展开。用 `--json` 读取控制台和网络结果，`requests --static` 包含成功的静态资源请求。
- DevTools 从 `start` 到 `stop` 沿用同一隔离环境，参照 `scripts/browser/providers/devtools.js`。打开页面后用 `list_pages --output-format=json` 按隔离 URL 找到实际页面 ID，不能假定为 1。当前脚本的 `evaluate_script` 使用 `--sourcePath` 和 `--pageId`，`list_console_messages` 与 `list_network_requests` 则将页面 ID 作为位置参数。
- 失败先查本次目录的 `summary.json`，再看 `steps/<步骤名>.json`、`.stdout.txt` 和 `.stderr.txt`。Playwright 的 `playwright-open` 启动错误可能写入 stderr，DevTools 的 `devtools-new-page` 报错 `Target closed` 和两条路线的页面断言错误可能写入 stdout。若确认沙箱阻止 Chrome 启动，按宿主审批流程在允许启动 Chrome 的环境重跑同一隔离入口，保留原有数据保护与网络限制。
- 虚拟时间线只挂载可见范围及邻近卡片。先限定当前可见的会话和来源面板，核对 `aria-pressed` 对应的展示模式。长回复可能把目标挤出窗口，跳到末尾后仍需在有超时上限的循环中滚动列表并重新查询 DOM。参照 `scripts/browser/subagent-checks.js`，先在逻辑模式核对委派卡片的状态和两条证据，再切回原始记录逐条核对启动与完成。超时记录模式、已挂载卡片类型和行号，避免仅凭一次查询判定记录缺失。

## 本地开发与验证

- Node.js 版本要求见 `package.json` 的 `engines`；先运行根 `npm run install:all` 安装各包（根 npm ci 只校验无依赖编排包），再运行 `npm run dev`，本地 API 和 Vite 均绑定回环地址。`npm run typecheck:server` 只检查服务端；`npm run build:server` 将服务端 ESM JavaScript 编译到 `trajectory-server/server-dist/`；`npm run build` 同时构建轨迹 Server 和 Web；`npm start` 委托轨迹 Server 启动并托管相邻 Web 产物。
- `npm test` 运行 Node 内置测试，执行前构建服务端；测试文件保持 JavaScript，并通过编译后的服务端模块运行。测试数据必须来自隔离的合成 fixtures。
- `typecheck:client` 严格检查整个 `trajectory-web/src/`；各包分别执行自身的 `typecheck`、`test` 与 `build`，根测试入口汇总各包、集成与编排回归。`test:isolation` 验证四个独立构建、共享依赖与各包启动/编译后运行，`test:types` 验证共享 watch/Node 重启和合成 HTTP/DTO 契约。浏览器默认验收主 Web 与生产日志 Web 两页面；`.codex` 内 worktree 须指定保护范围外的 `.browser-artifacts` 目录。
- 涉及行为或界面变更时，增加/调整隔离合成数据覆盖对应需求，再运行相关测试和生产构建。不得为测试方便而接入真实 CODEX_HOME。
- 保持 API/前端本地数据流，不引入上传或遥测会话内容的能力。
