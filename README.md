# Codex 本地运行轨迹查看器

一个使用 React、Vite 和 Node.js 构建的本地只读查看器，用于浏览 Codex rollout JSONL 会话轨迹，并查看 SQLite 提供的会话元数据、分页历史和目标信息。

## 功能

- 发现活动与归档 JSONL 会话；先按父会话 ID 聚合，再按根会话的完整工作目录分组，支持搜索项目和会话。根目录优先使用 SQLite `threads.cwd`，缺失时回退到 rollout `session_meta.cwd`；根目录未知或父记录缺失的会话链归入“项目未知”。
- 显示子代理身份、父会话和执行状态；子代理可作为独立会话打开。普通子代理与 Guardian 均按明确的父会话 ID 归入对应聚合项，即使双方记录的 cwd 不同，也不会拆分项目。每条会话自身的 cwd 保留用于详情展示；Guardian 保留专属标识。
- 打开主页时显示会话列表和选择提示，点击具体会话后加载轨迹内容。侧栏与会话详情独立滚动。每个会话在应用内只保留一个标签；再次从侧栏或会话详情打开时激活已有标签。已打开面板持续挂载，切换后保留会话内容与阅读位置，关闭标签后释放对应面板资源。
- 每个会话内提供「JSONL 轨迹 / SQLite 历史 / 会话树 / 聚合轨迹」来源标签，默认展示 JSONL；切换后保留各侧分页、搜索、展开状态和各自阅读位置，支持方向键与 Home/End 切换。
- JSONL 轨迹和 SQLite 历史默认按「逻辑活动」阅读，各自只使用本来源的证据。轮次标题归纳开始、结束、中断和耗时，展开「轮次证据」可核对原文。同一次工具调用的参数、执行、输出与退出码集中在一张卡片中。「结果已返回」「执行已结束」和执行状态分别判断，缺少证据时显示未记录。
- 切换到「原始记录」可逐行浏览。查找和跳转自动定位到原始行或历史条目。翻页和类型筛选沿用原始位置，活动在包含其证据的页面上显示，展开「阶段与原始 JSON」可按来源和时间核对每条记录。跨度较大时，点击「分批补全跨页活动」继续读取同一快照。
- [会话树](trajectory-web/README.md#会话树)按任务、尝试和 Codex 轮次查看执行过程。可展开继承的历史片段、回退的轮次和子代理委派，查看每轮 Token 用量以及命令状态的推断依据。选中节点可核对原生标识和 JSONL／SQLite 原始记录。
- 「会话树」参考 Pi 查看器的紧凑树节点、委派位置展开和分支路径展示：每次父代理启动或发送命令，分别挂载对应的子代理执行片段，至返回结果或停止；同一子代理后续任务在新的委派位置展示，不展开完整历史。通过完成活动 ID `subagent-completed-{turn_id}` 或 `task_started.turn_attribution.parent_turn_id` 确定子轮次；同一运行中的追加消息再按已记录的命令时间切片。无法明确关联时显示说明，不回退到整个子代理会话；孙代理也只保留当前片段中的委派。节点显示时间、JSONL 行号及 JSONL／SQLite 来源；选择后可沿任务路径查看正文与各来源原文。调用和结果、跨来源同一条目只在标识明确时合成一个节点，保留独立证据。展开子任务才读取其 JSONL／SQLite，支持分批加载和节点展示；缺失轨迹、循环、深度上限及关系冲突均有提示。轮次状态只采用已记录的状态或完成事件，不根据子代理完成推断整个任务成功。Codex 没有 Pi 的逐消息 `parentId`，因此不臆造消息分叉，也不依据目录或时间接近猜测父子关系。
- 打开「聚合轨迹」后，按根轮次查看当前会话及其后代的协作过程。可以按代理、事件类型和根轮次筛选，沿委派链接回到父代理，展开活动核对跨来源证据，或直接定位到单会话原始行。无法确认轮次的活动按代理列在「未归属」中。
- 切换到「并行泳道」比较各线程的轮次、独立委派、工具、Hook 和明确等待。缩放、平移后用「选取当前窗口」限定统计范围，或输入精确选区。点击标记可查看证据并在全局时间线定位同一活动。
- 展开「统计分解、口径与证据」，按代理、根轮次、模型、推理强度或工具类型核对观察范围、可测耗时、子代理并行峰值和逻辑 Token 用量。详见[执行统计说明](docs/trajectory-analysis.md)与[Token 口径](docs/token-usage.md)。
- 「代理与来源」列出各线程的读取进度、版本、元数据和关联警告。缺少 rollout 时可凭已确认的关系读取 SQLite 历史。各来源独立采集，分页中、来源缺失或达到上限时会提示部分结果。可以暂停、继续或重试失败的代理，版本过期时请手动刷新。详见[聚合范围与限制](trajectory-web/README.md#聚合轨迹)。
- SQLite 历史按用户消息、助手回复、推理、命令、文件变更和工具结果分类展示，并提供轮次、线程及目标摘要。未知类型和损坏内容保留可读提示与完整原始行入口。
- SQLite 历史和会话树使用「子代理活动」正文展示 `subAgentActivity`，突出启动、交互、中断或完成事件与代理路径，线程身份、模型及推理强度作为辅助信息，活动 ID 和原始 JSON 保留。旧记录缺少可选字段仍可展示；活动类型不被解释为执行成功与否。复制或超长内容分段使用等价的纯文本活动摘要。
- JSONL 与 SQLite 历史各自提供多级对话类型筛选：展开父类别可单选子项，父级勾选可批量控制全部后代，半选表示部分显示。JSONL 的事件细分为 Token 用量、推理、回合与项目、上下文、配置、代理通信等，消息、工具调用/结果和元数据也按实际记录结构细分；SQLite 按消息、思考、工具活动及 MCP/动态调用等自身类型分层，轮次、线程及目标摘要仍可访问。默认显示全部，可全显或全隐；两种来源独立保留选择并应用于后续翻页。筛选只改变每页展示，原始行号、原文查找和分页计数保持不变；空页会提示调整筛选或继续翻页。
- JSONL 与 SQLite 对话共用悬浮操作：复制完整可读正文、收起／展开、跳到会话首尾；SQLite 首尾定位支持跨历史分页。两种来源均使用「原始 JSON」折叠入口，关闭后保留原文分片位置。
- 按 JSONL 原始行序展示消息、工具调用、工具结果、未知事件和损坏行。用户/助手正文及已识别的工具文本项支持 Markdown；原始 JSON 和命令输出仍以纯文本呈现。
- 时间线和侧栏只挂载可见窗口。会话按 32 个物理行分页，支持首尾定位、原始行号跳转及区分大小写的原文查找；跨页保留折叠和阅读状态。
- 原始 JSON 展开后才读取当前片段，关闭后释放；超长内容可分段阅读或下载完整原文。“复制对话”保持完整可读文本，超长记录仅在点击复制时临时读取和渲染。
- Markdown 渲染禁用原始 HTML，过滤危险链接协议，图片只显示替代文本，不自动请求远程图片。
- 页面首次打开时读取本地快照。JSONL / SQLite 追加内容后，仍可翻页、查找、读取及复制当前快照内的内容；新内容通过手动点击「刷新」加载。已有历史被改写或删除时提示刷新，并保留已显示内容。

## 开发

需要 Node.js `^22.13.0` 或 `>=23.0.0`（内置只读 SQLite reader 与 Vite 8 的运行要求）。

根包只编排安装、开发、构建和验证，不持有业务源码、前端/服务端配置或业务依赖。`trajectory-web/`、`trajectory-server/`、`trajectory-mcp/`、`log-web/`、`log-server/` 分别维护自己的 package、lockfile、直接依赖和测试。各包使用锁定的 TypeScript 6.0.3；Web 为严格 TS/TSX，测试与 Vite 配置保持 JavaScript。服务端只编译本包 `server/` 到本包 `server-dist/`，客户端配置为 DOM/Bundler/noEmit，Web 与 MCP 构建输出各自的 `dist/`。

最小预览逻辑位于独立本地包 `shared/`，由两轨迹包显式声明 `file:../shared` 依赖。`build:shared` 输出 `shared/dist/` 中的 JS 和声明，Server 通过包默认入口导入编译 JS，Web 通过 `/source` 子入口消费 TS；Server 构建、类型检查和测试先准备共享产物。开发入口依次等待共享模块和服务端 watch 首次编译成功，再启动 Node watch；API 确认监听后才启动 Vite。后续改动保持监听，退出时清理本次启动的进程。`npm run dev:server` 使用相同顺序，仅启动后端。生产启动需要先完成构建，不使用 TS loader。

```sh
npm run install:all
npm run dev
```

开发模式下，Vite 页面和 API 服务分别监听 `127.0.0.1`，浏览器访问 <http://127.0.0.1:5173>。API 服务默认端口为 `4317`，可用 `PORT` 覆盖。

`npm run dev` 等到 Vite 就绪后，最后打印 `[dev] 轨迹 Web 已就绪：http://127.0.0.1:实际端口/`，复制该地址打开页面。若 Vite 自动使用了其他端口，提示跟随实际端口；API 热重启后也会再次打印 Web 地址。端口冲突不会自动终止已有服务，请在原终端停止旧实例后重试；Server 的监听地址用于 API，不是开发页面入口。

```sh
npm run typecheck:server
npm run typecheck:client
npm test
npm run build
npm start
```

构建后，根 `npm start` 委托 `trajectory-server` 启动，在 `http://127.0.0.1:4317` 同时提供兄弟目录 `trajectory-web/dist` 中的静态页面与 API。可通过 `CODEX_HOME=/path/to/codex-home` 指定 rollout 数据目录；未设置时使用 `~/.codex`。SQLite 默认从同一目录读取，也可用 `CODEX_SQLITE_HOME=/path/to/sqlite-home` 单独指定。

各包也可独立使用 `npm --prefix <目录> run build`、`npm --prefix <目录> test` 等入口；轨迹 Server 的共享依赖需先在 `shared/` 安装。`npm test` 汇总各包、`integration-tests/` 的跨项目回归，以及 `scripts/test/` 的编排脚本回归。`build` 保留轨迹 Server/Web 构建，`build:all` 构建五个应用。子包详细入口见 [轨迹 Web](trajectory-web/README.md)、[轨迹 Server](trajectory-server/README.md)、[轨迹 MCP](trajectory-mcp/README.md) 和 [共享预览](shared/README.md)。

根目录 `npm run clean` 汇总清理所有子包的构建产物；单包使用 `npm --prefix <目录> run clean`。仅删除该包的 `dist/`、`server-dist/` 或 `host-dist/`，依赖、源码、日志和浏览器证据不清理。`integration-tests` 不生成构建产物，其 `clean` 仅打印说明；重复清理缺失产物仍会成功。

## 代码质量检查

`tooling/` 独立维护 ESLint、TypeScript ESLint 和 Prettier 的精确版本及 lockfile，根包保持零依赖。`npm run install:all` 同时安装工具包；也可单独运行 `npm --prefix tooling ci`。完整开发质量工具需要 Node.js `^22.13.0` 或 `>=24`，Node 23 不在此 ESLint 版本的支持范围；各应用运行要求仍以各自 `package.json` 为准。

```sh
npm run lint              # 全仓受支持的 JS/TS 静态检查
npm run lint:fix          # 对同一范围应用可自动修复规则
npm run format:check      # 检查本次改动的格式
npm run format            # 格式化本次改动
npm run check             # lint + format:check
```

默认格式化范围是相对 Git `HEAD` 的改动（包含已暂存与未暂存内容）及未被忽略的未跟踪文件，只处理 Prettier 支持的文件。它修改工作区文件，不自动暂存；提交前应检查 diff，必要时重新暂存。默认范围避免重排无关旧文件；只有明确需要全仓整理时才执行 `npm run format:all`，全仓只读检查为 `npm run format:check:all`。生成产物、依赖、本地记忆、浏览器证据及 JSONL/SQLite 源数据排除在外。

ESLint 使用 flat config 与 JavaScript/TypeScript recommended 规则；类型正确性仍由 `npm run typecheck` 验证。`check` 不运行类型检查、业务测试或构建。范围和配置见 [质量工具说明](tooling/README.md)。

## 通过 MCP 读取轨迹

安装到 Codex 的一步脚本、配置确认与卸载方法见 [INSTALL.md](INSTALL.md)。

`trajectory-mcp/` 通过 stdio 向 Codex 等 MCP 客户端提供八个只读数据工具：会话列表、精确身份解析、JSONL 分页/搜索/原文分块，以及 SQLite 分页/历史搜索/字段分块。托管模式另提供启动、状态和停止三个工具，并在首次数据调用时按需启动轨迹 Server；已有外部服务可复用，只停止自己启动的 child，不管理 Web 或日志应用。MCP 通过本机 HTTP 访问 Server，不直接读取 JSONL 或数据库，也不内置分析模型 API 或密钥配置。

```sh
npm run install:all
npm run build:server
npm run build:mcp
# 在 MCP 客户端中启动 stdio 进程，无需预先手动启动 HTTP Server 或 Web
```

在 MCP 客户端中配置 stdio 进程：命令为 `node`，参数为编译后 `trajectory-mcp/dist/index.js` 的绝对路径。`CTV_MCP_SERVER_URL` 默认 `http://127.0.0.1:4317`，端口需与 Server 一致。不要用会打印 npm 启动横幅的 `npm run start:mcp` 作为协议命令；该脚本仅便于终端手动启动。安装、工具参数、版本续读与排障见 [轨迹 MCP 使用说明](trajectory-mcp/README.md)。

MCP 的 JSONL 读取/搜索和 SQLite 历史读取/搜索支持 Web 完整类型树的 `includeTypes` / `excludeTypes`，可排除 Token 用量、上下文、推理、元数据，或仅取消息和工具活动。Web 只控制当前页显隐；MCP 按原始位置跨页有界扫描并组合类型与正文搜索，空扫描窗可按返回位置继续。默认全显，原文分块入口保持可用；完整类型和示例见 [MCP 类型筛选](trajectory-mcp/README.md#按对话类型筛选)。

默认测试和 CI 继续只使用合成数据。需对明确授权的本机 Root/子代理记录做独立真实回归时，使用 `test:mcp:real`（`test:mcp:local` 为兼容入口），强制 opt-in、显式目标配置和 Node.js >=24；它将原九个 mock 测试的契约拆为真实读取、回环故障注入及本地校验细项，报告仅留私有 `/tmp`。换机器必须改为该机已有 Session/Thread ID 和正确源目录；真实数据未满足子场景前提应标记 `SKIP`，完整步骤见 [真实回归说明](integration-tests/README.md#显式手工-mcp-真实数据验收)。

真实回归默认 `live`；可选 `--snapshot-sqlite` 以权限隔离的私有临时三库捕获作为固定 SQLite 输入，报告标记 `frozen_sqlite`，JSONL 仍为 live。缺库跳过，捕获失败则失败且不运行 suite；它不承诺跨库/JSONL 原子快照，也不替代 live 模式的并发证据。方法和清理边界见 [固定 SQLite 输入](integration-tests/README.md#可选固定-sqlite-输入)。

## 通过 CLI 验证真实页面

浏览器验证调用命令行中已安装并配置好的 `@playwright/cli`（`playwright-cli`）与 `chrome-devtools-mcp`（`chrome-devtools`）。两个命令须在当前 shell 的 `PATH` 中可用；项目不会安装或更新它们。两条路线都以无头模式运行真实浏览器，通过命令读取 DOM、console 和网络证据，不需要 computer use、browser use 或手动操作浏览器。

需要可用的 Google Chrome（无头运行）；可通过 `BROWSER_CHROME_PATH` 指定 Chrome 可执行文件。验证脚本使用独立的临时浏览器资料。

```sh
playwright-cli --version
chrome-devtools --version
npm run install:all
npm run test:browser
npm run test:browser:playwright
npm run test:browser:devtools
```

脚本默认从 `PATH` 查找命令；也可通过 `PLAYWRIGHT_CLI_PATH` 和 `CHROME_DEVTOOLS_CLI_PATH` 指定已有 CLI 的可执行文件路径。

浏览器 smoke 与 `npm test` 的合成 DOM/Node 测试互补：主页面通过真实 Vite 页面检查 JSONL/SQLite 来源；日志页面通过独立生产静态宿主和 API 代理检查可见日志、激活标签及未知/损坏行。默认组合两页面与两种 CLI，使用 `-- --target main` 或 `-- --target logs` 可定位页面。前端行为或界面变更后运行相关 Node 测试、浏览器 smoke 和生产构建。

验证脚本创建独立的合成会话目录、浏览器资料和回环服务端口；不使用当前环境中的真实 `CODEX_HOME` / `CODEX_SQLITE_HOME`，也不连接个人浏览器。DevTools 的 usage statistics、CrUX 查询和更新检查均关闭。页面加载异常、断言失败、console error 或请求失败使命令以非零状态退出。正常结束与失败时均清理本次创建的浏览器、服务和临时数据；验证证据保留在忽略的 `.browser-artifacts/<本次运行>/`：`summary.json` 保存结果与清理状态，`steps/` 保存各 CLI 命令、退出状态及 stdout/stderr。可用 `BROWSER_ARTIFACT_DIR` 或 `--artifact-dir` 调整输出目录。

需要继续通过命令行排查时，运行 `npm run browser:serve`。它打印隔离页面 URL 和 `manual.json` 路径；用两个 CLI 访问该 loopback URL，并使用其中的独立会话 ID 和临时资料路径。结束时先关闭自己创建的 CLI 会话，再对服务按 Ctrl-C；服务会关闭 Vite/API 并移除合成数据。自动 smoke 会自行完成这些清理。

手工日志页面可用 `npm run browser:serve -- --target logs`。工作区位于 `~/.codex` 内时，默认证据目录会被原有只读保护拒绝；指定独立目录，例如 `BROWSER_ARTIFACT_DIR=/private/tmp/ctv-browser/.browser-artifacts npm run test:browser`。Chrome 或 Node watch 在受限沙箱中无法启动时，应使用宿主批准的同一隔离入口，不放宽数据保护规则。

本次已验证的 CLI 版本为 Playwright CLI `0.1.22`、Chrome DevTools CLI `1.12.0`。脚本直接调用 `PATH` 中的命令，不使用 `npx` 或项目内包作隐式回退。CLI 调用形状和输出格式随版本变化；更新命令行工具后应重新验证两条路线。不要把启动 MCP server 的 `chrome-devtools-mcp` 命令当作面向终端的 `chrome-devtools` CLI。

若受限执行环境中 Chrome 以 `SIGABRT` / `EPERM` 退出，先查看 `steps/*stderr.txt`，再按该环境的审批机制在允许启动 Chrome 的执行环境中重跑。本次两条路线均在获准的执行环境中通过；脚本不会因启动失败自动安装工具或浏览器。

官方命令参考：[Playwright CLI](https://github.com/microsoft/playwright-cli)、[Chrome DevTools CLI](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/cli.md)。项目脚本与本机已安装版本的 `--help` 为本项目可执行用法的依据。

## 本地运行日志

启动入口默认将诊断日志写入 `~/.local/state/codex-trajectory-viewer/logs/YYYY-MM-DD`。可用 `CTV_LOG_ROOT` 指定日志根目录；主服务写入端与独立日志读取端均支持该变量，空值使用默认目录。日期使用运行主机的默认时区，月和日补零；持续运行跨午夜时切换目录。浏览器事件按服务端接收日期归档，另外保留客户端发生时间与序号。

日志采用 UTF-8 JSONL，每行一个 JSON 对象，分为三类：

| 来源      | 内容                                                                           |
| --------- | ------------------------------------------------------------------------------ |
| `server`  | 服务生命周期、会话发现摘要、数据源降级与恢复、内部异常及日志健康状态           |
| `http`    | API 请求的路由类别、关联 ID、状态、耗时、字节数和发送或中断结果                |
| `browser` | 刷新、标签与来源切换、筛选和定位、原文操作、复制与下载的可观察结果、浏览器错误 |

每个服务实例使用独立的随机实例 ID 与分片序号。记录包含格式版本、带时区偏移的时间、级别、来源、事件及序号；`operation_id` 关联一次操作中的多个请求，`request_id` 关联浏览器与服务端。默认记录 `info` 及以上级别；主动取消、缓存和调度细节属于 `debug`。快照过期单独分类，来源异常按状态变化聚合。下载只记录预检、发起和服务端发送结果，不代表用户已保存文件。

需要取消与调度细节时，可用 `CTV_LOG_LEVEL=debug npm start` 启动；级别支持 `debug`、`info`、`warn`、`error`，无效值回退为 `info`。浏览器日志也按接收端的级别过滤。

默认每个日志文件最多 **10 MiB**，保留最近 **14 个自然日**，日志根目录总预算为 **512 MiB**。清理只处理本系统生成且已关闭的旧分片，不跟随符号链接，不删除活跃或未知文件。目录权限为 `0700`，文件权限为 `0600`。写入使用有界异步队列；超限优先丢弃低级记录并统计，写入失败会限频报告降级，不阻断会话浏览。正常退出会限时排空，进程崩溃或页面关闭时不保证日志必达。

并发写入通过日志根下 `.codex-trajectory-viewer-coordination.sqlite` 的 SQLite 独占事务协调。同进程先异步排队，跨进程竞争也采用异步限时重试。这个文件固定为空，仅承载操作系统文件锁；连接使用内存 journal、禁用页面溢出，只回滚、不提交或写入 SQL 数据。正常结束在 `finally` 中释放；即使进程被强杀，操作系统也会释放锁，下一进程可以直接复用文件。协调文件长期保留，不能通过删除它来“解锁”。未知的非空内容、符号链接、硬链接或磁盘 journal/WAL/SHM 仍会被保留并拒绝使用。此机制只访问应用自己的日志目录，不打开 Codex 数据库。

旧 `.codex-trajectory-viewer.lock` 不再参与协调，遗留的空文件或损坏内容可以原样保留，不会继续阻塞新版本。升级时须停止并重启所有旧版轨迹 Server，避免新旧写入协议同时运行；独立日志读取服务不受影响。

浏览器通过本地 `POST /api/logs` 分批发送日志。每 2 秒或累计 20 条触发发送，每批最多 50 条、64 KiB；浏览器队列最多 200 条、256 KiB。发送器独立于会话详情调度器，采用有限重试和事件去重；日志上报不会递归记录自身。接口校验来源、主机、JSON 类型、字段白名单、大小和频率，日志文件路径及归档时间由服务端决定。

日志不保存会话正文、工具参数和结果、SQLite 行内容、搜索词及其哈希、标题、工作目录、文件路径、完整 URL、请求头、原始版本信息或原始异常。只保留动作、数量、位置、受限错误分类和关联信息；需要会话引用时使用服务端本次运行内的匿名标识。日志写入、轮转和清理均避开 `CODEX_HOME` 与 `CODEX_SQLITE_HOME`，路径重叠或符号链接不安全时拒绝日志写入。诊断数据不发送到远端服务。

原生 SQLite 的只读连接仍可能更新活跃 WAL 数据库的共享内存文件。为保证源文件及伴随文件完全只读，SQLite 查询仅打开本机私有临时快照：复制允许的数据库及其 WAL，校验复制前后源文件身份和修改状态一致，再读取副本并清理。源 `-shm` 不复制或打开；不执行源数据库修复、迁移或 checkpoint。快照位于独立临时目录，权限为 `0700`／`0600`，不进入日志目录或远端；源文件持续变化或临时存储不可用时，SQLite 来源降级，JSONL 仍可浏览。这会增加本地磁盘 I/O。

`createAppServer` 支持注入日志接收器，默认不持久化；真实文件日志由启动入口创建。日志测试使用临时目录、注入时钟和隔离合成数据，不写入真实日志目录或真实 Codex 数据。

## 独立日志查看器

日志写入由轨迹 Server（默认 4317）负责：轨迹 Web 向它的 `POST /api/logs` 上报，Server 自身直接写本地日志。下述独立日志 API（4318）仅供读取，关闭它不会影响轨迹应用写日志。开发代理保留浏览器的 Host，以通过轨迹 Server 的严格同源校验。

`log-server/` 提供只读日志 API（4318），`log-web/` 提供 React Web 和独立生产宿主（5174），访问 `http://127.0.0.1:5174`。支持日期/文件导航、标签、筛选、关联 ID 查询、原文与快照下载。两个包拥有独立依赖、构建与启动进程，无需启动轨迹查看器。Web 的开发和生产入口都将现有 `/api/logs` 路由代理至本机 API，不开放跨域读取。

```sh
npm --prefix log-server ci
npm --prefix log-web ci
# 一键启动日志 API 和 Web 的开发模式
npm run dev:logs

# 单独启动开发服务
npm run dev:log-server
npm run dev:log-web

# 生产模式分别构建、启动；验收时 CTV_LOG_ROOT 必须指向隔离的合成日志
npm run build:log-server
npm run build:log-web
npm --prefix log-server start
npm --prefix log-web start
```

`npm run dev:logs` 等待日志 Server 首次编译和监听成功，再启动日志 Web；最后打印 `[dev] 日志 Web 已就绪：http://127.0.0.1:实际端口/`，API 热重启后仍以 Web 地址收尾。默认 Web 端口为 `5174`，被占用时直接报错；需要另一组端口时，可运行 `CTV_LOG_VIEWER_PORT=4328 CTV_LOG_WEB_PORT=5184 npm run dev:logs`。

独立开发、测试与部署见 [日志 API](log-server/README.md) 与 [日志 Web](log-web/README.md)。API 端口保留 `CTV_LOG_VIEWER_PORT`，Web 端口使用 `CTV_LOG_WEB_PORT`。根目录 `build:server`、`build:web`、`build:mcp`、`build:log-server`、`build:log-web` 分别构建五个目标；`build` 构建轨迹 Server/Web，`build:all` 构建全部目标。`npm run test:isolation` 在临时副本验证独立构建、安装、测试、启动和生产代理。

`npm run test:types` 验证共享模块干净构建、watch 与 Node 重启、合成 HTTP/SQLite 响应和客户端 DTO 的编译契约、MCP/HTTP 集成契约，以及类型错误的非零退出。`test:isolation` 也包含 MCP 独立构建与编译后 stdio 启动。重构需求见 [Issue #53](https://github.com/john-z-huang/codex-trajectory-viewer/issues/53)。

## HTTP API

MCP 使用独立的只读 `GET /api/mcp/sessions` 和 `GET /api/mcp/sessions/:sessionRef?view=...`，提供有界列表及 `overview`、`page`、`raw`、`search`、`sqlite`、`sqlite-value`、`history-search` 视图。长输入通过同一 Server 的 `POST /api/mcp/query` 承载相同只读查询，详见 [Server 的 MCP API 说明](trajectory-server/README.md#mcp-只读-api)。它们不属于日志接口；以下 `/api/sessions` Web API 保持原有契约。

- `POST /api/logs` 接收经过校验的浏览器诊断事件，唯一写入目标是查看器自己的日志目录；会话与 SQLite 数据接口保持只读。
- `GET /api/logs/health` 返回日志是否可用、排队数量、丢弃数量和受限错误分类，不返回日志正文、文件路径或会话内容。

- `GET /api/sessions` 返回从允许的会话目录发现并补充 SQLite 元数据的会话摘要。
- `GET /api/sessions/:id` 返回已发现会话的详情、JSONL 原文、SQLite 补充数据和关联子代理。`:id` 是不透明会话 ID，不接受文件路径。
- `GET /api/sessions/:id?view=history&historyPage=1&supplementRevision=...` 不读取或返回完整 JSONL。正式页面携带窗口返回的不透明 `supplementRevision`，只返回原始会话范围内的 `thread_history_1.sqlite` 分页数据，并标记 `historyOnly: true`；客户端合并该来源，保留原窗口中的线程及目标元数据。追加历史、其他会话写入和线程元数据更新不阻断翻页；已有历史变更时返回 `409`。省略版本参数保留返回全部 SQLite 补充来源的旧 API 兼容。`historyPage` 默认第 1 页，每页 50 条；兼容详情接口也接受该参数。
- `GET /api/sessions/:id?view=history-search&q=...&afterIndex=0&supplementRevision=...` 在同一只读快照内搜索全部历史对话，按原始记录 JSON 和文本字段进行区分大小写的字面匹配（1–256 个 UTF-16 代码单元），返回下一个匹配的 `rowIndex`、`page` 与 `totalRows`；到末尾后回绕，不匹配会话说明或轮次记录。已有历史变化时返回 `409`，由用户手动刷新。
- `GET /api/sessions/:id?view=window&line=1` 返回会话元数据、SQLite 补充数据、子代理摘要，以及包含目标行的 32 行窗口。响应中的 `rollout` 提供版本 `revision`、总行数和当前行范围；超长行保留定位信息，原文另行读取。
- `GET /api/sessions/:id?view=page&revision=...&line=33` 只返回该版本的行窗口。每行最多返回 64 KiB 原始 UTF-8 内容，超限行通过原文接口访问；JSON 转义后的响应字节数可能更大。
- `GET /api/sessions/:id?view=raw&revision=...&line=1&offset=0` 返回最多 16 KiB、保持 UTF-8 字符完整的原文片段。`offset` 是行内字节偏移，后续请求使用响应的 `nextOffset`；`view=download&revision=...&line=1` 流式下载完整单行原文。
- `GET /api/sessions/:id?view=search&revision=...&q=...&afterLine=0` 在原始行中进行区分大小写的字面量查找，返回下一条匹配行号；查询最多 256 个 UTF-16 code units，不跨行匹配。

分页、原文和查找接口都只接受已发现会话的 ID。JSONL 版本绑定文件身份、原始字节边界和前缀摘要；纯追加后可继续读取旧范围，未换行的尾行也保持原来的长度，索引被淘汰后可按版本重建。SQLite 历史版本绑定当前会话原有行的 `rowid` 边界与完整值摘要，在只读事务中校验和分页；低 `rollout_ordinal` 的新行同样不会进入旧页。历史改写、删除、截断、替换或不兼容 schema 变化使旧版本失效，接口返回 `409`；客户端保留当前已加载内容，等待用户点击「刷新」，不自动获取新窗口。SQLite 版本由当前服务进程签名，服务重启后需要重新刷新窗口。

版本只携带边界及校验元数据，不保存整份轨迹或数据库副本，也不长期持有 SQLite 读事务。JSONL 变化后会校验原始前缀，SQLite 翻页会逐行校验会话原有历史，可能增加磁盘读取；索引与读取缓冲仍受现有预算约束，不写入 Codex 数据目录。

正式页面使用窗口接口；旧完整详情接口保留兼容。每个标签的展示页缓存最多保留 4 页、4 MiB 序列化 UTF-8 数据，被淘汰的页可重新读取。该预算不等于浏览器总堆上限；已打开标签的元数据和阅读状态仍会保留，显式完整复制也会产生临时占用。详情、翻页、查找、原文片段和复制请求共享最多 2 个并发请求，刷新优先处理活动标签并覆盖全部已打开标签。完整原文下载启动前，通过同一调度器读取最多 16 KiB 的原文片段，检查版本和可读性；失败时在页面显示具体错误，版本过期时提示手动刷新。检查成功后交由浏览器流式下载，不在 JavaScript 中构造完整文件 Blob。检查后发生的文件变化或传输中断仍可能导致浏览器下载失败。

升级服务后请重新加载页面，再刷新会话，避免沿用旧版页面保留的版本信息；旧下载管理器中的失败链接不会自动更新。

## 数据边界

- 服务只扫描 `CODEX_HOME/sessions` 与 `CODEX_HOME/archived_sessions` 下的 `.jsonl` 文件，不跟随符号链接。
- SQLite 仅从 `CODEX_SQLITE_HOME` 根目录获取 `state_5.sqlite`、`thread_history_1.sqlite`、`goals_1.sqlite` 及对应 WAL，在私有临时快照上以 SQLite 原生只读模式查询。不会探测或打开日志、记忆、队列等其他数据库，也不会打开源共享内存文件。
- SQLite 查询前先检查表和列。只读取 `threads`、`thread_turns`、`thread_items`、`thread_goals`；按会话 ID / 轮次 ID 参数化关联，schema 缺失或变更会以来源状态显示。
- SQLite 的会话标题、工作目录、模型、`tokens_used`、来源与更新时间补充到 JSONL 已发现的会话摘要中；归档状态以 rollout 所在目录为准。数据库缺失、损坏或无法匹配时继续展示 JSONL 数据。
- SQLite 页面分为两个容器：上方集中展示 `state_5.sqlite`、`goals_1.sqlite` 的会话说明及 `thread_history_1.sqlite` 的轮次记录；每条记录保留默认折叠的“原始 JSON”入口。`sandbox_policy` 正文仅显示沙箱类型或简短预览，完整内容可在原始 JSON 中查看，其余说明字段完整展示。
- 下方历史对话实际复用 JSONL 的 `Timeline` 与 `TimelineEventCard`：上下工具栏、全历史搜索、序号跳转、分页、类型筛选、键盘导航、虚拟化、正文分段、完整复制及取消、收起与阅读位置状态共用。SQLite 原始行已完整到达浏览器，使用相同原文控件在本地分片和下载，不另发 JSONL 原文请求。
- `thread_turns` 与 `thread_items` 通过 `historyPage` 参数每页读取 50 行。服务端完整读取并返回每条 SQLite 记录的字段，不截断对话正文、`item_json` 或其他长文本；二进制字段以完整字节数组表示。浏览器端沿用共享时间线的展示边界：长正文按约 16 Ki 个 UTF-16 代码单元分段，原文按 64 KiB 分片；完整原文仅在展开后序列化。只有已识别的消息正文和工具文本使用安全 Markdown，命令、参数、diff、会话说明和未知结构保持纯文本。
- 服务绑定 IPv4 回环地址 `127.0.0.1`。JSONL 源文件不写入或复制；SQLite 仅使用前述本机私有临时快照。源数据及临时副本均不上传，也不连接远程服务。
- 每一行单独解析。未知记录保留完整原始 JSON；无效 JSON 行保留原文并显示解析错误，不会中断整份会话。
- 查看器保持 JSONL 物理行序，不按时间戳重排；空行、无时间戳记录及损坏行均可按原始行号定位。复杂或超长记录的预览可以降级为说明，完整原文仍可访问。

## 主要目录结构

```text
package.json                   仅安装、构建、启动与验证编排
trajectory-web/
  src/                         轨迹 React/TSX、Hooks、纯逻辑、DTO 和 CSS
    components/               页面组合、通用 Markdown 及按功能分组的组件
      SessionViewer.tsx       会话数据、刷新、标签状态与页面组合
      MarkdownContent.tsx     通用安全 Markdown 渲染
      sidebar/                侧栏外壳、会话搜索、项目分组与键盘导航
      workspace/              会话标签、持续挂载面板与详情加载连接
      session-detail/         会话元数据、子代理及 JSONL/SQLite 来源切换
      sqlite/                 SQLite 会话说明、来源状态与历史展示
      conversation/           对话卡片控件与类型筛选
      timeline/               时间线、卡片、阅读状态、虚拟窗口、正文和复制
        index.ts              Timeline、TimelineEventCard 及既有公开类型
        navigation/           查找、分页、键盘导航及焦点恢复
        raw/                  原文片段、下载预检和 SQLite 本地原文
  test/                        Web 单元与界面合成测试
  vite.config.js               Vite 开发与严格同源 API 代理
  tsconfig.client.json         客户端独立类型配置
  dist/                        Web 构建产物（忽略）
trajectory-server/
  server/                      会话/SQLite API、只读快照、静态托管与日志
    analysis/                  MCP 数据入口及会话、rollout、SQLite、分类子能力
    analysis/sqlite-view.ts    HTTP 参数到 SQLite 公共能力的协调适配
    logger.ts                  日志公共接口及文件接收器组合
    logger/                    事件白名单、脱敏、浏览器接纳、队列与文件轮转
    rollout-reader.ts          JSONL 读取公共接口，保留既有位置参数
    rollout-reader/            物理行、索引预算、快照校验、搜索与原文读取
    sqlite-reader.ts           SQLite 补充读取兼容入口，保留既有位置参数
    sqlite-reader/             表结构与会话关联、事务内分页/搜索、版本及摘要
  test/                        服务端合成测试
  tsconfig.server.json         NodeNext 服务端独立配置
  server-dist/                 Node ESM 编译产物（忽略）
shared/                        独立预览依赖包、dist JS/声明及合成测试
trajectory-mcp/
  src/index.ts                 stdio 进程入口与退出清理
  src/mcp-server.ts            SDK Server 与功能模块组合
  src/trajectory/              会话、JSONL、SQLite 工具与 HTTP/DTO/预算
  src/lifecycle/               轨迹 Server 身份、所有权及进程生命周期
  src/shared/                  跨功能复用的错误、回环校验和结果封装
  test/trajectory/             八个数据工具的 JS 合成回归与 fixtures
  test/lifecycle/              托管服务的 JS 合成回归
  test/live/                   显式真实回归与安全护栏
  dist/                        Node ESM 编译产物（忽略）
tooling/                       独立 ESLint/Prettier 依赖、锁文件与配置
log-server/                    独立只读日志 API
  server/log-reader.ts         日志读取公共接口与快照协调
  server/log-reader/           安全发现、文件身份、签名版本和有界行扫描
log-web/                       独立日志 Web、生产静态宿主与固定代理
integration-tests/             跨包代理、下载和子代理身份回归
scripts/                       双 CLI、开发协调器及类型/隔离验证
  dev.js                       开发命令与公开 startDevelopment 入口
  dev/                         开发会话就绪顺序、子进程与退出清理
  browser/                     参数、CLI 输出、两种 provider 与手工模式
    harness/                   合成 workspace/fixtures/runtime/lifecycle
  mcp-install/                 MCP 安装计划、目标配置检查与 CLI 执行
  isolation/                   独立构建、包运行、MCP 协议与日志代理验收
  type-pipeline/               shared watch、HTTP/DTO 与类型断言三个阶段
  test/                        编排脚本本身的 Node 测试
```

## 仓库文档与本地记忆

Issue #54 的模块边界、兼容例外和评审顺序见 [可读性审核记录](docs/reviews/issue-54-readability.md)。测试继续放在各包 `test/` 并按功能映射源码；编译运行与 JavaScript 测试边界保持项目既有约定。

开发与验收命令保留根公开入口，内部按会话、浏览器、安装、隔离构建和类型契约组织。静态规模检查使用去空行/纯注释后的有效行数及真实控制流；认知负担另通过人工追踪状态、副作用和跨模块跳转核查。普通 lint 或模块图通过不代表全部历史代码已符合规模阈值，存量仍按规范第 9 节渐进治理。

`AGENTS.md` 是面向仓库贡献者的项目开发指引，可随项目代码公开。`.serena/` 保存本地 Serena 项目状态与记忆，可能包含本机路径和维护记录，由 `.gitignore` 排除。
