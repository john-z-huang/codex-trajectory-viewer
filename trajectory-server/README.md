# 轨迹 Server

独立的本机 HTTP API，使用 Node.js 内置 SQLite 和编译后的 TypeScript ESM。Node.js 版本要求见 `package.json`；编译器固定为 TypeScript 6.0.3。

## 安装与运行

在仓库根目录执行：

```sh
npm --prefix shared ci
npm --prefix trajectory-server ci
npm --prefix trajectory-server run dev
```

本包显式依赖相邻的 `shared/` 本地包，不依赖仓库根目录的 `node_modules`。`build`、`typecheck` 和 `test` 先编译已安装依赖的 `shared/`，再使用本包的 TypeScript。开发启动统一由仓库根编排：本包 `dev` 委托根的 Server-only 协调器，顺序监听共享与 Server 编译，再启动 Node；因此开发需保留完整仓库和 `scripts/`。根 `npm run dev` 还会启动 Web。独立构建、测试及生产 `start` 不依赖根编排工具或根 node_modules。

```sh
npm --prefix trajectory-server run typecheck
npm --prefix trajectory-server test
npm --prefix trajectory-server run build
npm --prefix trajectory-server start
```

`start` 直接运行 `server-dist/index.js`，不使用 TypeScript loader。生产运行需要本包的已编译 JavaScript，以及已安装的 `@codex-trajectory/rollout-preview` 包公开的 `dist/` JavaScript；不需要 React 或前端源码。部署复制依赖时必须保留该本地包的 `package.json` 与 `dist/`，不能留下指向缺失共享目录的链接。

Server 默认只监听 `127.0.0.1:4317`，可通过 `PORT` 指定端口。端口已占用时会显示具体地址并以非零状态退出，不终止已有服务或自动换端口。默认静态目录是相邻的 `trajectory-web/dist/`；生产页面需先构建 Web。`createAppServer({ root })` 仍可显式覆盖包含 `dist/` 的 Web 根目录，API 运行不要求静态页面存在。

## 轨迹定位

会话列表只在 JSONL 开头 128 KiB 内检查前 64 行。回退文件名中的 `<线程 UUID>_<rollout UUID>` 以前一个 UUID 标识线程。若有多条会话元数据，优先选择与文件名匹配的一条，其次取首条有 ID 的元数据。预览只取这段记录中的初始消息或首轮请求，不跨入下一段会话元数据。初始消息和用户角色的响应中，开头完整的环境或指令块会从预览中去除，原文保持不变。

[Web 逻辑轨迹模型](../trajectory-web/README.md#逻辑轨迹模型) 在读取后组合轮次与活动。HTTP 请求仍使用发现列表中的会话 ID，JSONL 页、搜索和原文使用原始行号及 `revision`，SQLite 历史使用原始分页位置及 `supplementRevision`。活动 ID 仅用于展示层关联。

### 会话树的继承历史

当选定的 `session_meta` 含有 `history_base` 时，`view=window` 增加可选的 `treeHistory`。[历史链解析](server/session-api/history-base.ts)用文件名的最后一个 UUID 匹配 `history_base.thread_id`，只在已发现的活动和归档 JSONL 中查询。双 UUID 文件的第一个 UUID 仍标识逻辑线程。只沿继承范围内的元数据向前追溯。

`prefixes` 从最早的文件开始排列。每段返回来源摘要 `source`、该文件的分页元数据 `rollout`、原始字节截止位置 `endByteOffset` 和最后一个保留的物理行号 `lineLimit`。截止位置不含该位置上的字节，按 UTF-8 字节和原换行符计算。偏移为零时不继承任何行。客户端按原文件 ID 和版本分页，最后一页可能跨过截止位置，投影前须裁掉多余的行。

每条链最多继承 12 个文件，累计截止偏移最多 64 MiB。该限制针对继承部分，建立原文件分页索引时仍可能扫描整份文件。当前发现范围仅含未压缩的 `.jsonl`。若基准缺失、重复、循环、无法读取、偏移越界或超限，保留已验证片段并返回 `treeHistory.warning`。当前文件仍可浏览。

### 聚合轨迹的 SQLite 降级

发现活动及归档会话时，保留 `session_meta.parent_thread_id` 中的明确父线程 ID，即使该记录没有代理角色、昵称或路径。Guardian 仍使用独立身份。父线程关系与身份字段相互冲突时，聚合页会提示并停止自动关联。

签发 SQLite 子线程读取令牌前，服务会核对历史行、活动内容和轮次归属中的线程、轮次、条目、调用及目标代理标识。若同一标识的多个字段值不一致，该记录不会产生令牌。委派事件自己的 `id` 与历史条目的 `item_id` 分别处理。

`view=window` 在已有的私有只读快照中查找 `threads.parent_thread_id` 或序列化 `source` 中明确指向当前线程的 `thread_spawn.parent_thread_id`，只附带直接后代的 ID（最多 257 个，供前端识别上限）。父线程 rollout 或历史页中的明确子代理活动也可提供关联。窗口和历史页可返回 `agentHistory`，其中每个缺失 rollout 的子线程对应一个由本进程签发的令牌。

读取时使用已发现祖先的 `/api/sessions/:id?view=history&agentToken=…`，首个响应提供子线程 ID、独立的 `supplementRevision`、补充来源和下一层关联。后续页须携带该版本和 `historyPage`。令牌绑定来源目录、祖先会话和直接父子线程，不能用任意线程 ID 或文件路径请求数据。身份冲突、令牌失效或已发现对应 rollout 时返回 409，刷新窗口后重新解析。只读范围仍限原有三个数据库，MCP 接口保持不变。

## 数据边界

`CODEX_HOME` 默认为 `~/.codex`，`CODEX_SQLITE_HOME` 未设置时沿用它。仅发现允许的会话目录和明确列出的 SQLite 文件，源 JSONL、数据库及伴随文件均保持只读。SQLite 查询在本机私有临时快照上执行，不对源数据库执行迁移、修复或 checkpoint。

查看器自己的诊断日志使用 `CTV_LOG_ROOT`；未设置时位于 `~/.local/state/codex-trajectory-viewer/logs`。日志目录不得与 Codex 源目录重叠。写锁使用永久的私有协调文件和 SQLite 内存日志模式，进程异常退出后由操作系统释放锁，不按 PID 或过期时间删除锁。旧 `.codex-trajectory-viewer.lock` 原样保留；升级后应重启全部旧版写入进程，再共用日志目录。

本包自动测试只使用临时合成 JSONL、SQLite 和日志，不读取真实用户记录。`test/runtime/compiled-loading.test.js` 将编译后的 Server 与共享包复制到独立临时运行目录，确认不需要前端、TypeScript 源码、loader 或 React 即可读取 API。另有不进入默认测试/CI 的 [MCP 手工真实数据验收](../integration-tests/README.md#显式手工-mcp-真实数据验收)，仅在显式授权和目标配置下自建隔离 Server，源数据写入禁令不变。

## 测试目录

`npm test` 编译 Server 后，通过带引号的 `test/**/*.test.js` 递归发现用例；仅执行 `.test.js` 文件，不把 fixtures 当作测试入口。新增用例应放入对应功能目录，模块专用的合成数据及辅助函数放在该目录的 `fixtures/`。

| 目录                | 覆盖范围                                                            |
| ------------------- | ------------------------------------------------------------------- |
| `test/sessions/`    | 会话发现、标题、子代理关联、详情、下载与路由校验                    |
| `test/rollout/`     | JSONL 读取、索引、扫描、版本及 HTTP 分页边界                        |
| `test/sqlite/`      | 元数据与历史投影、schema 降级、只读快照及容量边界                   |
| `test/logger/`      | 日志写入、保留策略、队列、并发与安全边界                            |
| `test/log-lock/`    | 写锁、跨进程互斥与文件安全                                          |
| `test/logging-api/` | 日志接收、查询、下载、健康状态与字段校验                            |
| `test/runtime/`     | 编译产物独立运行、启动与 MCP 宿主                                   |
| `test/analysis/`    | MCP 只读查询；继续按 sessions、rollout、conversation 和 SQLite 细分 |

真实回归默认读取 live 来源；可选 `--snapshot-sqlite` 仅为测试逐库捕获固定三库到私有临时只读来源，JSONL 仍直接读取原始来源，产品 API 行为不变。捕获成功后整轮复用，缺库 `SKIP`、其他捕获错误 `FAIL` 且不运行 suite；捕获与回归的写权限目录隔离，副本结束清理。报告用 `sourceMode: "frozen_sqlite"` 和逐库捕获状态明确标注，不能作为跨库/JSONL 原子快照或 live 并发测试结果，见 [固定输入说明](../integration-tests/README.md#可选固定-sqlite-输入)。

## MCP 只读 API

实现集中在 `server/analysis/`，公共 `index.ts` 仅暴露 API/query 处理器与组合选项类型。协调层负责 HTTP 参数、请求预算和错误响应；`sessions/` 组织列表与概览，`rollout/` 组织有界行读取及搜索，`conversation/` 组织分类与筛选，`sqlite/` 组织版本、关联、分页及字段读取，`sqlite/json/` 负责增量 JSON 校验。HTTP 到 SQLite 的适配放在上层 `sqlite-view.ts`，通过 `sqlite/index.ts` 交互，避免 SQLite 能力反向依赖 HTTP 请求上下文。

`server/index.ts` 继续提供 `createAppServer` 和 `discoverSessions`，并显式导出 `withSQLiteSnapshot`，供显式真实回归复用同一只读捕获机制。业务测试仍为包内 JavaScript，消费编译后的 `server-dist/`；模块目录调整不要求 TypeScript loader 或迁移无关 Web/日志模块。

维护的源码和测试提供中文文件职责说明，具名函数、类、方法与测试用例保留简短中文边界说明；协议字段和代码标识符继续使用英文。注释阶段已校验可执行 AST 不变，随后测试展示标题的中文化单独按描述元数据核验，详见 [审核记录](../docs/reviews/issue-54-readability.md)。

独立 [轨迹 MCP](../trajectory-mcp/README.md) 通过本机 HTTP 使用本服务，无需启动 Web。先完成 Server/MCP 构建，再由 MCP 客户端启动 `trajectory-mcp/dist/index.js` 的 stdio 进程；托管模式按需启动本包专用 `server-dist/mcp-host.js`，不注入 logger、不托管静态页面、不提供日志 API。MCP 也可复用外部 Server，但只停止自身启动的 child，不管理 Web/log 进程；外部模式则由用户先行启动本包。Server 不负责启动 MCP。新数据接口仅查询数据，不调用日志接口，不接受任意路径、数据库或 SQL。

| 路由 / view                                   | 用途                                                                                              |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `/api/mcp/sessions`                           | 有界列表，支持精确自然 `sessionId`、搜索、完整 cwd 和归档筛选；返回不透明 `sessionRef` 与继续游标 |
| `/api/mcp/sessions/:sessionRef?view=overview` | 轻量会话概览、JSONL 版本、SQLite 各表来源状态和版本、子代理摘要                                   |
| `view=page` / `view=raw` / `view=search`      | JSONL 物理行分页、UTF-8 原文分块和区分大小写的字面搜索                                            |
| `view=sqlite` / `view=sqlite-value`           | 固定表的有界记录/字段预览和类型明确的完整字段分块                                                 |
| `view=history-search`                         | `thread_items` 下一匹配位置；到末尾结束，不回绕                                                   |

合法长列名、cwd 或不透明引用在 URL 编码后可能超过 HTTP 请求头限制，因此另提供 `POST /api/mcp/query`：`Content-Type: application/json`，JSON body 为 `{ "sessionRef": "…", "params": { "view": "sqlite-value", "table": "thread_items", "revision": "…", "rowRef": "…", "column": "…" } }`。`params` 的值均为字符串；列表查询省略 `sessionRef`。请求体最多 512 KiB，超限返回 `413`；沿用同一固定会话路由与参数校验、响应 DTO 和只读边界。

POST 请求体必须为未压缩的 JSON；不支持的媒体类型或压缩编码返回 `415`，无效结构或参数返回 `400`。旧 GET 路由保留，HTTP header 上限不扩大。MCP 客户端在完整 GET URL 的 UTF-8 长度超过 8192 字节时，直接为该次查询选择 POST，不先发送失败的 GET。此通道是本机 HTTP 查询实现，不改变 MCP stdio 传输，也不新增监听端口或源数据写入。

`view=page`、`search`、`sqlite`、`history-search` 接受 `includeTypes` / `excludeTypes`，HTTP 参数值为 JSON 字符串数组，例如 `includeTypes=["user","assistant"]`（GET 需正常 URL 编码）；POST 的 `params` 中同样使用 JSON 数组字符串。省略包含条件表示全部，空包含数组表示无类型，排除优先；父组展开、未知 key 拒绝。`view=sqlite` 仅 `thread_items` 支持这两个参数，其他表传入任一个都返回 `invalid_input`。完整类型树和工具示例见 [MCP 类型筛选说明](../trajectory-mcp/README.md#按对话类型筛选)。

有筛选时返回标准化 `filters` 与 `scan: { scanned, scanLimit, scanLimited }`；JSONL 每次最多扫描 256 个物理行，SQLite 最多扫描 500 行。分页沿用原始位置，空结果不代表结束：JSONL 按 `nextLine`，SQLite 按 `nextCursor` 继续。搜索还返回 `done` 和 `nextAfterLine` / `nextAfterIndex`，没有匹配但未到结尾时需按该位置继续。SQLite 游标绑定有效筛选叶集合；修改筛选应重新从头读取。原文与字段分块不筛选，无筛选参数时保留旧行为。Web 的当前页类型显隐及旧 API 契约不变。

详情路由仅接受已发现的 opaque `sessionRef`。自然 Session ID 由 MCP 精确解析；重复 ID 必须选择候选，不静默选第一条。来源版本、游标和行引用必须与会话/来源对应；来源版本过期返回 `409`，无效游标/行引用返回 `400`。客户端重新读取概览或从当前分页入口取得有效引用后再继续。

新 SQLite 表级签名版本继承历史 rowid 边界与旧值摘要语义，并为 state/goals 提供独立校验。它与旧 Web `supplementRevision` 契约分离；已有 `/api/sessions` 接口及历史搜索回绕行为不变。JSONL 和 SQLite 不构成跨文件原子快照；服务重启使 SQLite 旧版本失效。

SQLite 分类遇到 JSON1 不接受的 TEXT `item_json` 时，以 16 KiB 分块增量验证完整 JSON，按最后一个顶层 `type` 分类，支持合法超深 JSON 和重复 key，不聚合巨大未知字符串；坏 JSON 回退到已有 `item_type`。容器栈上限为 100000 层（包含根容器），超限返回 `503 source_unavailable`，表示分类不可用，不表示源数据损坏或被修改；原文定位保留。分页有无筛选均可能因 `filterType` 触发校验，搜索仅校验需要分类的匹配候选。

这些接口限制返回体大小；MCP 另对最终结构化/文本工具结果执行字节预算，具体参数和续读流程见 MCP 文档。限制输出不保证恒定磁盘 I/O：会话发现、快照复制、JSONL 前缀和 SQLite 完整值摘要校验仍可能读取大量数据；同步 SQLite 阶段无法保证立即响应取消。
