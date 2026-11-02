# Codex 本地运行轨迹查看器

一个使用 React、Vite 和 Node.js 构建的本地只读查看器，用于浏览 Codex rollout JSONL 会话轨迹，并查看 SQLite 提供的会话元数据、分页历史和目标信息。

## 功能

- 发现活动与归档 JSONL 会话；按工作目录完整路径分组，支持搜索项目和会话。优先使用 SQLite `threads.cwd`，缺失时回退到 rollout `session_meta.cwd`；没有工作目录的会话归入“项目未知”。
- 显示子代理身份、父会话和执行状态；子代理可作为独立会话打开。Guardian 会话单独标识，不按子代理处理。
- 侧栏与会话详情独立滚动。每个会话在应用内只保留一个标签；再次从侧栏或会话详情打开时激活已有标签。已打开面板持续挂载，切换后保留会话内容与阅读位置，关闭标签后释放对应面板资源。
- 每个会话内提供「JSONL 轨迹 / SQLite 历史」来源标签，默认展示 JSONL；切换后保留两侧分页、搜索、展开状态和各自阅读位置，支持方向键与 Home/End 切换。
- SQLite 历史按用户消息、助手回复、推理、命令、文件变更和工具结果分类展示，并提供轮次、线程及目标摘要。未知类型和损坏内容保留可读提示与完整原始行入口。
- JSONL 与 SQLite 历史各自提供多级对话类型筛选：展开父类别可单选子项，父级勾选可批量控制全部后代，半选表示部分显示。JSONL 的事件细分为 Token 用量、推理、回合与项目、上下文、配置、代理通信等，消息、工具调用/结果和元数据也按实际记录结构细分；SQLite 按消息、思考、工具活动及 MCP/动态调用等自身类型分层，轮次、线程及目标摘要仍可访问。默认显示全部，可全显或全隐；两种来源独立保留选择并应用于后续翻页。筛选只改变每页展示，原始行号、原文查找和分页计数保持不变；空页会提示调整筛选或继续翻页。
- JSONL 与 SQLite 对话共用悬浮操作：复制完整可读正文、收起／展开、跳到会话首尾；SQLite 首尾定位支持跨历史分页。两种来源均使用「原始 JSON」折叠入口，关闭后保留原文分片位置。
- 按 JSONL 原始行序展示消息、工具调用、工具结果、未知事件和损坏行。用户/助手正文及已识别的工具文本项支持 Markdown；原始 JSON 和命令输出仍以纯文本呈现。
- 时间线和侧栏只挂载可见窗口。会话按 32 个物理行分页，支持首尾定位、原始行号跳转及区分大小写的原文查找；跨页保留折叠和阅读状态。
- 原始 JSON 展开后才读取当前片段，关闭后释放；超长内容可分段阅读或下载完整原文。“复制对话”保持完整可读文本，超长记录仅在点击复制时临时读取和渲染。
- Markdown 渲染禁用原始 HTML，过滤危险链接协议，图片只显示替代文本，不自动请求远程图片。
- 页面首次打开时读取本地快照。JSONL / SQLite 追加内容后，仍可翻页、查找、读取及复制当前快照内的内容；新内容通过手动点击「刷新」加载。已有历史被改写或删除时提示刷新，并保留已显示内容。

## 开发

需要 Node.js `^22.13.0` 或 `>=23.0.0`（内置只读 SQLite reader 与 Vite 8 的运行要求）。

服务端使用锁定版本的 TypeScript 6.x 编译为 Node ESM；React/Vite 展示端保持 JavaScript/JSX。服务端类型检查范围只覆盖 `server/`，构建产物放在 `server-dist/`，与前端 `dist/` 分开。

```sh
npm install
npm run dev
```

开发模式下，Vite 页面和 API 服务分别监听 `127.0.0.1`，浏览器访问 <http://127.0.0.1:5173>。API 服务默认端口为 `4317`，可用 `PORT` 覆盖。

```sh
npm run typecheck:server
npm test
npm run build
npm start
```

构建后，`npm start` 在 `http://127.0.0.1:4317` 同时提供静态页面与 API。可通过 `CODEX_HOME=/path/to/codex-home` 指定 rollout 数据目录；未设置时使用 `~/.codex`。SQLite 默认从同一目录读取，也可用 `CODEX_SQLITE_HOME=/path/to/sqlite-home` 单独指定。

## 通过 CLI 验证真实页面

浏览器验证调用命令行中已安装并配置好的 `@playwright/cli`（`playwright-cli`）与 `chrome-devtools-mcp`（`chrome-devtools`）。两个命令须在当前 shell 的 `PATH` 中可用；项目不会安装或更新它们。两条路线都以无头模式运行真实浏览器，通过命令读取 DOM、console 和网络证据，不需要 computer use、browser use 或手动操作浏览器。

需要可用的 Google Chrome（无头运行）；可通过 `BROWSER_CHROME_PATH` 指定 Chrome 可执行文件。验证脚本使用独立的临时浏览器资料。

```sh
playwright-cli --version
chrome-devtools --version
npm ci
npm run test:browser
npm run test:browser:playwright
npm run test:browser:devtools
```

脚本默认从 `PATH` 查找命令；也可通过 `PLAYWRIGHT_CLI_PATH` 和 `CHROME_DEVTOOLS_CLI_PATH` 指定已有 CLI 的可执行文件路径。

浏览器 smoke 与 `npm test` 的合成 DOM/Node 测试互补：前者检查真实 Vite 页面和 HTTP API，后者继续负责细粒度回归。前端行为或界面变更完成后，运行相关 Node 测试、浏览器 smoke 和生产构建。

验证脚本创建独立的合成会话目录、浏览器资料和回环服务端口；不使用当前环境中的真实 `CODEX_HOME` / `CODEX_SQLITE_HOME`，也不连接个人浏览器。DevTools 的 usage statistics、CrUX 查询和更新检查均关闭。页面加载异常、断言失败、console error 或请求失败使命令以非零状态退出。正常结束与失败时均清理本次创建的浏览器、服务和临时数据；验证证据保留在忽略的 `.browser-artifacts/<本次运行>/`：`summary.json` 保存结果与清理状态，`steps/` 保存各 CLI 命令、退出状态及 stdout/stderr。可用 `BROWSER_ARTIFACT_DIR` 或 `--artifact-dir` 调整输出目录。

需要继续通过命令行排查时，运行 `npm run browser:serve`。它打印隔离页面 URL 和 `manual.json` 路径；用两个 CLI 访问该 loopback URL，并使用其中的独立会话 ID 和临时资料路径。结束时先关闭自己创建的 CLI 会话，再对服务按 Ctrl-C；服务会关闭 Vite/API 并移除合成数据。自动 smoke 会自行完成这些清理。

本次已验证的 CLI 版本为 Playwright CLI `0.1.22`、Chrome DevTools CLI `1.12.0`。脚本直接调用 `PATH` 中的命令，不使用 `npx` 或项目内包作隐式回退。CLI 调用形状和输出格式随版本变化；更新命令行工具后应重新验证两条路线。不要把启动 MCP server 的 `chrome-devtools-mcp` 命令当作面向终端的 `chrome-devtools` CLI。

若受限执行环境中 Chrome 以 `SIGABRT` / `EPERM` 退出，先查看 `steps/*stderr.txt`，再按该环境的审批机制在允许启动 Chrome 的执行环境中重跑。本次两条路线均在获准的执行环境中通过；脚本不会因启动失败自动安装工具或浏览器。

官方命令参考：[Playwright CLI](https://github.com/microsoft/playwright-cli)、[Chrome DevTools CLI](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/cli.md)。项目脚本与本机已安装版本的 `--help` 为本项目可执行用法的依据。

## 本地运行日志

启动入口将诊断日志写入 `~/.local/state/codex-trajectory-viewer/logs/YYYY-MM-DD`。日期使用运行主机的默认时区，月和日补零；持续运行跨午夜时切换目录。浏览器事件按服务端接收日期归档，另外保留客户端发生时间与序号。

日志采用 UTF-8 JSONL，每行一个 JSON 对象，分为三类：

| 来源 | 内容 |
| --- | --- |
| `server` | 服务生命周期、会话发现摘要、数据源降级与恢复、内部异常及日志健康状态 |
| `http` | API 请求的路由类别、关联 ID、状态、耗时、字节数和发送或中断结果 |
| `browser` | 刷新、标签与来源切换、筛选和定位、原文操作、复制与下载的可观察结果、浏览器错误 |

每个服务实例使用独立的随机实例 ID 与分片序号。记录包含格式版本、带时区偏移的时间、级别、来源、事件及序号；`operation_id` 关联一次操作中的多个请求，`request_id` 关联浏览器与服务端。默认记录 `info` 及以上级别；主动取消、缓存和调度细节属于 `debug`。快照过期单独分类，来源异常按状态变化聚合。下载只记录预检、发起和服务端发送结果，不代表用户已保存文件。

需要取消与调度细节时，可用 `CTV_LOG_LEVEL=debug npm start` 启动；级别支持 `debug`、`info`、`warn`、`error`，无效值回退为 `info`。浏览器日志也按接收端的级别过滤。

默认每个日志文件最多 **10 MiB**，保留最近 **14 个自然日**，日志根目录总预算为 **512 MiB**。清理只处理本系统生成且已关闭的旧分片，不跟随符号链接，不删除活跃或未知文件。目录权限为 `0700`，文件权限为 `0600`。写入使用有界异步队列；超限优先丢弃低级记录并统计，写入失败会限频报告降级，不阻断会话浏览。正常退出会限时排空，进程崩溃或页面关闭时不保证日志必达。

浏览器通过本地 `POST /api/logs` 分批发送日志。每 2 秒或累计 20 条触发发送，每批最多 50 条、64 KiB；浏览器队列最多 200 条、256 KiB。发送器独立于会话详情调度器，采用有限重试和事件去重；日志上报不会递归记录自身。接口校验来源、主机、JSON 类型、字段白名单、大小和频率，日志文件路径及归档时间由服务端决定。

日志不保存会话正文、工具参数和结果、SQLite 行内容、搜索词及其哈希、标题、工作目录、文件路径、完整 URL、请求头、原始版本信息或原始异常。只保留动作、数量、位置、受限错误分类和关联信息；需要会话引用时使用服务端本次运行内的匿名标识。日志写入、轮转和清理均避开 `CODEX_HOME` 与 `CODEX_SQLITE_HOME`，路径重叠或符号链接不安全时拒绝日志写入。诊断数据不发送到远端服务。

原生 SQLite 的只读连接仍可能更新活跃 WAL 数据库的共享内存文件。为保证源文件及伴随文件完全只读，SQLite 查询仅打开本机私有临时快照：复制允许的数据库及其 WAL，校验复制前后源文件身份和修改状态一致，再读取副本并清理。源 `-shm` 不复制或打开；不执行源数据库修复、迁移或 checkpoint。快照位于独立临时目录，权限为 `0700`／`0600`，不进入日志目录或远端；源文件持续变化或临时存储不可用时，SQLite 来源降级，JSONL 仍可浏览。这会增加本地磁盘 I/O。

`createAppServer` 支持注入日志接收器，默认不持久化；真实文件日志由启动入口创建。日志测试使用临时目录、注入时钟和隔离合成数据，不写入真实日志目录或真实 Codex 数据。

## 独立日志查看器

`log-viewer/` 提供独立的日志 Server 和 React Web Client，默认访问 `http://127.0.0.1:4318`。它只读现有日志目录，支持日期/文件导航、标签、筛选、关联 ID 查询、原文与快照下载；拥有独立的依赖、构建产物和启动进程，无需启动轨迹查看器。

```sh
npm --prefix log-viewer ci
npm --prefix log-viewer run build
npm --prefix log-viewer start
```

独立开发、测试与部署方式见 [日志查看器说明](log-viewer/README.md)。主项目与日志查看器的构建和测试分别执行。

## HTTP API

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
src/
  main.jsx                     前端入口
  components/                  侧栏、工作区、标签面板、详情和内容展示
  hooks/useSessionDetail.js    有界轨迹页、手动刷新、查找与历史分页状态
  hooks/useVirtualWindow.js    动态高度窗口、滚动定位与测量清理
  lib/                         Rollout 解析、项目分组、会话身份、标签及 Markdown 处理
  styles/                      按界面职责拆分的样式
  style.css                    样式模块入口
server/
  index.ts                     本地 HTTP 服务组合与启动
  session-discovery.ts         会话发现与摘要
  session-api.ts               会话列表和详情 API
  rollout-reader.ts            有界行窗口、稀疏索引、版本校验、原文与查找
  static-files.ts              生产静态文件服务
  sqlite-reader.ts             只读 SQLite 读取
  sqlite-snapshot.ts           私有临时 SQLite 快照及源文件一致性校验
  logger.ts                    日志字段白名单、有界写入、分片及保留策略
  log-receiver.ts              浏览器日志收集校验和健康状态
  subagents.ts                 子代理识别与关联
  types.ts                     服务端输入、会话和响应类型
test/                            使用隔离合成数据的 Node 内置测试
```

## 仓库文档与本地记忆

`AGENTS.md` 是面向仓库贡献者的项目开发指引，可随项目代码公开。`.serena/` 保存本地 Serena 项目状态与记忆，可能包含本机路径和维护记录，由 `.gitignore` 排除。
