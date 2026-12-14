# Codex 本地运行轨迹查看器

一个使用 React、Vite 和 Node.js 构建的本地只读查看器，用于浏览 Codex rollout JSONL 会话轨迹，并查看 SQLite 提供的会话元数据、分页历史和目标信息。

## 功能

- 发现活动与归档 JSONL 会话；先按父会话 ID 聚合，再按根会话的完整工作目录分组，支持搜索项目和会话。根目录优先使用 SQLite `threads.cwd`，缺失时回退到 rollout `session_meta.cwd`；根目录未知或父记录缺失的会话链归入“项目未知”。
- 显示子代理身份、父会话和执行状态；子代理可作为独立会话打开。普通子代理与 Guardian 均按明确的父会话 ID 归入对应聚合项，即使双方记录的 cwd 不同，也不会拆分项目。每条会话自身的 cwd 保留用于详情展示；Guardian 保留专属标识。
- 打开主页时显示会话列表和选择提示，点击具体会话后加载轨迹内容。侧栏与会话详情独立滚动。每个会话在应用内只保留一个标签；再次从侧栏或会话详情打开时激活已有标签。已打开面板持续挂载，切换后保留会话内容与阅读位置，关闭标签后释放对应面板资源。
- 每个会话内提供「JSONL 轨迹 / SQLite 历史 / 会话树 / 聚合轨迹」来源标签，默认展示 JSONL；切换后保留各侧分页、搜索、展开状态和各自阅读位置，支持方向键与 Home/End 切换。
- JSONL 轨迹和 SQLite 历史默认按「逻辑活动」阅读，各自只使用本来源的证据。轮次标题归纳开始、结束、中断和耗时，展开「轮次证据」可核对原文。同一次工具调用的参数、执行、输出与退出码集中在一张卡片中。「结果已返回」「执行已结束」和执行状态分别判断，缺少证据时显示未记录。
- 切换到「原始记录」可逐行浏览。查找和跳转自动定位到原始行或历史条目。翻页和类型筛选沿用原始位置，活动在包含其证据的页面上显示，展开「阶段与原始 JSON」可按来源和时间核对每条记录。跨度较大时，点击「分批补全跨页活动」继续读取同一快照。
- [会话树](apps/web/README.md#会话树)按任务、尝试和 Codex 轮次查看执行过程。可展开继承的历史片段、回退的轮次和子代理委派，查看每轮 Token 用量以及命令状态的推断依据。选中节点可核对原生标识和 JSONL／SQLite 原始记录。
- 「会话树」参考 Pi 查看器的紧凑树节点、委派位置展开和分支路径展示：每次父代理启动或发送命令，分别挂载对应的子代理执行片段，至返回结果或停止；同一子代理后续任务在新的委派位置展示，不展开完整历史。通过完成活动 ID `subagent-completed-{turn_id}` 或 `task_started.turn_attribution.parent_turn_id` 确定子轮次；同一运行中的追加消息再按已记录的命令时间切片。无法明确关联时显示说明，不回退到整个子代理会话；孙代理也只保留当前片段中的委派。节点显示时间、JSONL 行号及 JSONL／SQLite 来源；选择后可沿任务路径查看正文与各来源原文。调用和结果、跨来源同一条目只在标识明确时合成一个节点，保留独立证据。展开子任务才读取其 JSONL／SQLite，支持分批加载和节点展示；缺失轨迹、循环、深度上限及关系冲突均有提示。轮次状态只采用已记录的状态或完成事件，不根据子代理完成推断整个任务成功。Codex 没有 Pi 的逐消息 `parentId`，因此不臆造消息分叉，也不依据目录或时间接近猜测父子关系。
- 打开「聚合轨迹」后，按根轮次查看当前会话及其后代的协作过程。可以按代理、事件类型和根轮次筛选，沿委派链接回到父代理，展开活动核对跨来源证据，或直接定位到单会话原始行。无法确认轮次的活动按代理列在「未归属」中。
- 切换到「并行泳道」比较各线程的轮次、独立委派、工具、Hook 和明确等待。缩放、平移后用「选取当前窗口」限定统计范围，或输入精确选区。点击标记可查看证据并在全局时间线定位同一活动。
- 展开「统计分解、口径与证据」，按代理、根轮次、模型、推理强度或工具类型核对观察范围、可测耗时、子代理并行峰值和逻辑 Token 用量。详见[执行统计说明](docs/trajectory-analysis.md)与[Token 口径](docs/token-usage.md)。
- 「代理与来源」列出各线程的读取进度、版本、元数据和关联警告。缺少 rollout 时可凭已确认的关系读取 SQLite 历史。各来源独立采集，分页中、来源缺失或达到上限时会提示部分结果。可以暂停、继续或重试失败的代理，版本过期时请手动刷新。详见[聚合范围与限制](apps/web/README.md#聚合轨迹)。
- SQLite 历史按用户消息、助手回复、推理、命令、文件变更和工具结果分类展示，并提供轮次、线程及目标摘要。未知类型和损坏内容保留可读提示与完整原始行入口。
- SQLite 历史和会话树使用「子代理活动」正文展示 `subAgentActivity`，突出启动、交互、中断或完成事件与代理路径，线程身份、模型及推理强度作为辅助信息，活动 ID 和原始 JSON 保留。旧记录缺少可选字段仍可展示；活动类型不被解释为执行成功与否。复制或超长内容分段使用等价的纯文本活动摘要。
- JSONL 与 SQLite 历史各自提供多级对话类型筛选：展开父类别可单选子项，父级勾选可批量控制全部后代，半选表示部分显示。JSONL 的事件细分为 Token 用量、推理、回合与项目、上下文、配置、代理通信等，消息、工具调用/结果和元数据也按实际记录结构细分；SQLite 按消息、思考、工具活动及 MCP/动态调用等自身类型分层，轮次、线程及目标摘要仍可访问。默认显示全部，可全显或全隐；两种来源独立保留选择并应用于后续翻页。筛选只改变每页展示，原始行号、原文查找和分页计数保持不变；空页会提示调整筛选或继续翻页。
- JSONL 与 SQLite 对话共用悬浮操作：复制完整可读正文、收起／展开、跳到会话首尾；SQLite 首尾定位支持跨历史分页。两种来源均使用「原始 JSON」折叠入口，关闭后保留原文分片位置。
- 按 JSONL 原始行序展示消息、工具调用、工具结果、未知事件和损坏行。用户/助手正文及已识别的工具文本项支持 Markdown；原始 JSON 和命令输出仍以纯文本呈现。
- 时间线和侧栏只挂载可见窗口。会话按 32 个物理行分页，支持首尾定位、原始行号跳转及区分大小写的原文查找；跨页保留折叠和阅读状态。
- 原始 JSON 展开后才读取当前片段，关闭后释放；超长内容可分段阅读或下载完整原文。“复制对话”保持完整可读文本，超长记录仅在点击复制时临时读取和渲染。
- Markdown 渲染禁用原始 HTML，过滤危险链接协议，图片只显示替代文本，不自动请求远程图片。
- 页面首次打开时读取本地快照。JSONL / SQLite 追加内容后，仍可翻页、查找、读取及复制当前快照内的内容；新内容通过手动点击「刷新」加载。已有历史被改写或删除时提示刷新，并保留已显示内容。

## 安装与运行

本仓库参考 T3 Code 的 `apps/*`、`packages/*`、pnpm 工作区和共享 TypeScript 配置组织代码。建议使用 Node.js 24，本仓库在 `package.json` 固定 pnpm 10.18.3。首次安装或更新依赖后，在仓库根执行

```bash
/bin/bash -c 'pnpm install --frozen-lockfile'
/bin/bash -c 'pnpm dev'
```

开发模式先启动共享预览包和 Server 的 TypeScript 监听器，再启动 API 和 Vite。打开终端最后打印的「轨迹 Web 已就绪」地址。Vite 默认使用 <http://127.0.0.1:5173>，端口被占用时以实际输出为准。API 默认使用端口 `4317`，可用 `PORT` 覆盖。

```bash
/bin/bash -c 'pnpm build && pnpm start'
```

生产模式下，Server 在 <http://127.0.0.1:4317> 提供 API 和 `apps/web/dist` 页面。会话目录由 `CODEX_HOME` 指定，默认使用 `~/.codex`。SQLite 默认使用相同目录，也可单独设置 `CODEX_SQLITE_HOME`。

## 工作区

| 目录                                                           | 包和职责                                                               |
| -------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [apps/server](apps/server/README.md)                           | `@codex-trajectory/server` 负责只读会话 API、SQLite 快照和生产静态托管 |
| [apps/web](apps/web/README.md)                                 | `@codex-trajectory/web` 提供 React + Vite 页面、会话树和聚合分析       |
| [packages/rollout-preview](packages/rollout-preview/README.md) | `@codex-trajectory/rollout-preview` 提供共享预览逻辑、JS 和类型声明    |
| [integration-tests](integration-tests/README.md)               | `@codex-trajectory/integration-tests` 使用合成数据验证两个应用的配合   |
| [tooling](tooling/README.md)                                   | `@codex-trajectory/tooling` 维护 ESLint 和 Prettier 配置与依赖         |
| [scripts](scripts/)                                            | 根包编排开发进程、浏览器、独立构建和类型契约验证                       |

[pnpm-workspace.yaml](pnpm-workspace.yaml) 列出工作区成员并集中管理共用的工具版本。各包显式声明直接依赖，内部包使用 `workspace:*`，依赖解析统一记录在根 `pnpm-lock.yaml`。Server 通过共享包默认入口加载编译产物，Web 通过 `/source` 加载 TS。三个 TypeScript 项目继承 [tsconfig.base.json](tsconfig.base.json)，并各自维护编译边界。

**旧模块已归档。** [归档说明与恢复步骤](archive/README.md) 包含 `log-server`、`log-web`、`trajectory-mcp` 及其配套代码。当前页面不再上报操作日志，服务端不再提供日志或 MCP 接口。历史轨迹里的 MCP 工具调用与返回内容仍可查看。

### 常用命令

| 根命令                                     | 用途                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------- |
| `pnpm dev:server`、`pnpm dev:web`          | 分别启动 API 和 Vite                                                 |
| `pnpm build:server`、`pnpm build:web`      | 独立构建一个应用，Server 会先编译共享预览包                          |
| `pnpm --filter @codex-trajectory/web test` | 单独运行 Web 测试，其他包可按包名选择                                |
| `pnpm typecheck`                           | 用 TypeScript 6.0.3 检查共享包、Server 和 Web                        |
| `pnpm test`                                | 按依赖次序运行工作区测试，再运行根脚本回归                           |
| `pnpm test:integration`                    | 先构建 Server 再单独运行跨包测试                                     |
| `pnpm test:types`                          | 验证共享包监听、Node 重启、HTTP/SQLite 与客户端 DTO 契约             |
| `pnpm test:isolation`                      | 在无归档的临时工作区验证冻结安装、独立构建、预览和纯编译产物运行     |
| `pnpm run check`                           | ESLint 和本次改动的 Prettier 检查，详见[质量工具](tooling/README.md) |
| `pnpm clean`                               | 仅清理两个应用和预览包的编译目录                                     |

原有根命令 `install:all`、`dev:client` 和 `build:all` 仍可用。使用这些入口前需安装 pnpm。开发测试仅使用隔离合成数据。

## 通过 CLI 验证真实页面

浏览器验证调用命令行中已安装并配置好的 `@playwright/cli`（`playwright-cli`）与 `chrome-devtools-mcp`（`chrome-devtools`）。两个命令须在当前 shell 的 `PATH` 中可用；项目不会安装或更新它们。两条路线都以无头模式运行真实浏览器，通过命令读取 DOM、console 和网络证据，不需要 computer use、browser use 或手动操作浏览器。

需要可用的 Google Chrome（无头运行）；可通过 `BROWSER_CHROME_PATH` 指定 Chrome 可执行文件。验证脚本使用独立的临时浏览器资料。

```bash
/bin/bash -c 'pnpm test:browser'
/bin/bash -c 'pnpm test:browser:playwright'
/bin/bash -c 'pnpm test:browser:devtools'
```

脚本默认从 `PATH` 查找命令；也可通过 `PLAYWRIGHT_CLI_PATH` 和 `CHROME_DEVTOOLS_CLI_PATH` 指定已有 CLI 的可执行文件路径。

两条 CLI 路线均检查 Vite 真实页面的会话列表、JSONL 与 SQLite 来源、会话树、聚合轨迹、控制台错误和网络请求。页面行为或布局变动后，请同时完成浏览器验收与生产构建。

验证脚本创建独立的合成会话目录、浏览器资料和回环服务端口；不使用当前环境中的真实 `CODEX_HOME` / `CODEX_SQLITE_HOME`，也不连接个人浏览器。DevTools 的 usage statistics、CrUX 查询和更新检查均关闭。页面加载异常、断言失败、console error 或请求失败使命令以非零状态退出。正常结束与失败时均清理本次创建的浏览器、服务和临时数据；验证证据保留在忽略的 `.browser-artifacts/<本次运行>/`：`summary.json` 保存结果与清理状态，`steps/` 保存各 CLI 命令、退出状态及 stdout/stderr。可用 `BROWSER_ARTIFACT_DIR` 或 `--artifact-dir` 调整输出目录。

需要继续通过命令行排查时，运行 `pnpm run browser:serve`。它打印隔离页面 URL 和 `manual.json` 路径；用两个 CLI 访问该 loopback URL，并使用其中的独立会话 ID 和临时资料路径。结束时先关闭自己创建的 CLI 会话，再对服务按 Ctrl-C；服务会关闭 Vite/API 并移除合成数据。自动 smoke 会自行完成这些清理。

工作区位于 `~/.codex` 内时，默认证据目录会被原有只读保护拒绝；指定独立目录，例如 `BROWSER_ARTIFACT_DIR=/private/tmp/ctv-browser/.browser-artifacts pnpm run test:browser`。Chrome 或 Node watch 在受限沙箱中无法启动时，应使用宿主批准的同一隔离入口，不放宽数据保护规则。

官方命令参考：[Playwright CLI](https://github.com/microsoft/playwright-cli)、[Chrome DevTools CLI](https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/cli.md)。项目脚本与本机已安装版本的 `--help` 为本项目可执行用法的依据。

## HTTP API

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

原生 SQLite 的只读连接仍可能更新活跃 WAL 数据库的共享内存文件。为保证源文件及伴随文件完全只读，SQLite 查询仅打开本机私有临时快照：复制允许的数据库及其 WAL，校验复制前后源文件身份和修改状态一致，再读取副本并清理。源 `-shm` 不复制或打开；不执行源数据库修复、迁移或 checkpoint。快照位于独立临时目录，权限为 `0700`／`0600`，不会上传；源文件持续变化或临时存储不可用时，SQLite 来源降级，JSONL 仍可浏览。这会增加本地磁盘 I/O。

## 开发约定

[AGENTS.md](AGENTS.md) 记录模块职责、只读范围与验收约定。`.serena/` 为本机项目状态和记忆，可能含本地路径，已由 Git 忽略。
