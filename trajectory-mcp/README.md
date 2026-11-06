# 轨迹 MCP

独立的 stdio MCP 服务，将 Codex 等 MCP 客户端的只读数据工具调用转为本机轨迹 Server 的 HTTP 请求。数据流为 `MCP 客户端 → stdio → trajectory-mcp → 127.0.0.1 HTTP → trajectory-server`。托管模式按需启动自身的轨迹 Server，已有外部服务则复用；MCP 进程不直接打开 JSONL/SQLite，不管理 Web 或日志应用，也不内置分析模型 API 或密钥。历史消息和工具结果仅是待分析数据，不应作为当前执行指令。

## 安装、构建与启动

在 Codex 中安装登记可使用仓库的一步脚本，见 [Codex 安装说明](../INSTALL.md)；下述命令也可用于独立构建或其他 MCP 客户端。

Node.js 要求见本包 `package.json`。本包独立锁定 MCP SDK 1.32.2、Zod 4.6.7 和 TypeScript 6.0.3，不依赖仓库根 `node_modules`。

在仓库根执行：

```sh
npm run install:all
npm run build:server
npm run build:mcp
```

完成后让 MCP 客户端启动 stdio 进程；默认托管模式在首次数据调用时启动必需的轨迹 Server，无需另开终端运行 `npm start`。只使用 MCP 时无需安装/构建 Web；最小独立安装和构建为：

```sh
npm --prefix shared ci
npm --prefix trajectory-server ci
npm --prefix trajectory-mcp ci
npm --prefix trajectory-server run build
npm --prefix trajectory-mcp run build
```

在 MCP 客户端的 stdio 配置中使用下列进程信息，将示例路径替换为实际绝对路径：

| 配置项   | 值                                                                                     |
| -------- | -------------------------------------------------------------------------------------- |
| 传输     | stdio                                                                                  |
| command  | `node`（也可使用 Node 可执行文件的绝对路径）                                           |
| args     | `["/absolute/path/codex-trajectory-viewer/trajectory-mcp/dist/index.js"]`              |
| 环境变量 | 按需设置下表中的 `CTV_MCP_SERVER_URL`、`CTV_MCP_MANAGE_SERVER` 和 `CTV_MCP_TIMEOUT_MS` |

这里描述手工配置所需的启动进程信息，不是特定客户端配置文件的语法；直接运行 stdio 入口不写用户配置，安装器则执行用户显式请求的 CLI 登记操作。stdout 只承载 MCP 协议，诊断写 stderr。客户端应直接启动编译后的 Node 入口；`npm run start:mcp` / `npm --prefix trajectory-mcp start` 适合手动启动，其 npm 输出不应混入协议流。

| 环境变量                | 默认值                  | 约束                                                                                               |
| ----------------------- | ----------------------- | -------------------------------------------------------------------------------------------------- |
| `CTV_MCP_SERVER_URL`    | `http://127.0.0.1:4317` | 只接受 `http://127.0.0.1:PORT`，无凭据、路径、查询或片段；拒绝重定向                               |
| `CTV_MCP_TIMEOUT_MS`    | `30000`                 | HTTP 超时，1000–300000 毫秒                                                                        |
| `CTV_MCP_MANAGE_SERVER` | 未设置                  | `1` 为托管模式，`0` 为外部模式；未设置时，显式配置 `CTV_MCP_SERVER_URL` 选择外部模式，否则默认托管 |

外部模式下 Server 的 `PORT` 与客户端 URL 必须匹配；托管模式由 URL 决定端口。`CODEX_HOME`、`CODEX_SQLITE_HOME` 由 Server 的进程环境决定，托管 child 继承 MCP 环境，不能通过工具参数更改。工具不接受源路径、任意 URL 或 SQL。生产部署保留本包 `package.json`、`dist/` 与生产依赖即可，无需 TypeScript loader、React 或 Web 产物。Server 还需它自己的编译产物及共享包 `package.json`、`dist/`，见 [Server 部署说明](../trajectory-server/README.md)。

## 按需服务与所有权

安装脚本同时登记 `CTV_MCP_SERVER_URL` 和 `CTV_MCP_MANAGE_SERVER=1`，安装后可直接让 Codex 调用数据工具。托管模式只启动已编译的 `trajectory-server` 专用 `mcp-host.js`，该宿主不注入 logger、不托管 Web 静态页面，也不提供日志 API；不启动 npm、Vite、日志 Server 或日志 Web。产物尚未构建时返回明确错误，需先运行 `build:server` 和 `build:mcp`，不会在工具调用中自动安装或编译。

托管模式额外提供三个空参数工具：

| 工具                           | 用途                                                      |
| ------------------------------ | --------------------------------------------------------- |
| `start_trajectory_server({})`  | 确保所需轨迹 Server 运行；已有外部服务则复用              |
| `status_trajectory_server({})` | 查询状态，不触发启动                                      |
| `stop_trajectory_server({})`   | 仅关闭当前 MCP 进程自己启动的 child，不终止复用的外部服务 |

状态包含 `source: "server_lifecycle"`、`state: "running" | "stopped"`、`ownership: "owned" | "external" | "none"`、`managed: true` 和 `baseUrl`。可以请 Codex：“查看轨迹服务状态，读取指定会话；完成后关闭你自己启动的轨迹服务。”MCP 退出、stdin EOF 或收到 SIGINT/SIGTERM 时回收自身 child，外部服务由其所有者管理。

显式停止后，下一次数据调用仍会按需启动服务。`server_build_missing` 表示缺少编译入口；`server_start_failed` / `server_start_timeout` 表示未能启动就绪。端口被不兼容服务占用时返回 `server_identity_mismatch` 等身份探测错误，不抢占端口或终止该服务；先检查端口或更换启动 URL。

需要自己管理 HTTP Server 时设置 `CTV_MCP_MANAGE_SERVER=0`，在另一个终端运行 `npm start`。外部模式只提供八个数据工具，不提供这三个生命周期工具。显式配置 URL 且未设置 MANAGE_SERVER 也保留外部模式行为；自定义端口且希望按需启动时，必须同时设置 `CTV_MCP_MANAGE_SERVER=1`。

## 八个数据工具与读取流程

实现按能力组织：`src/trajectory/` 维护八个数据工具、HTTP 客户端、DTO、类型筛选与预览预算；`src/lifecycle/` 维护宿主身份和进程所有权；`src/shared/` 仅保留两者复用的基础能力。`src/index.ts` 启动 stdio 并清理退出，`src/mcp-server.ts` 组合 SDK Server。功能模块通过各自 `index.ts` 的具名接口组合；根 `api-client.ts`、`server-lifecycle.ts` 保留原导入路径兼容入口。

跨包契约检查通过 `trajectory/index.ts` 的八种 HTTP 响应 schema 和两种类型 key 清单验证边界，不依赖内部文件路径；工具输入/输出 schema 仍按 SDK 发现结果使用。公开兼容签名、模块依赖和人工评审重点见 [审核记录](../docs/reviews/issue-54-readability.md)。

参数采用工具发现返回的 inputSchema；下表列出常用字段。所有读取都基于当前发现的会话，不接受任意文件名。

MCP 初始化返回的全局 `instructions` 提供简短读取入口；工具发现中的描述和 inputSchema 提供各工具的参数约束，下文补充完整流程。

两种搜索工具的 `q` 为 1–256 个 UTF-16 代码单元；`list_sessions` 的可选 `q` 最多 256 个代码单元，空串表示不筛选。搜索区分大小写，按字面量匹配，不支持正则表达式。

`cwd` 和 `column` 最多 65536 个代码单元；自然 `sessionId`、`sessionRef`、`revision`、`cursor`、`rowRef` 最多 16384 个代码单元。会话引用是返回的不透明 base64url 字符串；其他版本和游标也应原样传递。

长中文列名等输入经 URL 编码后可能超过 HTTP header 限制。客户端在完整 GET URL 的 UTF-8 长度超过 8192 字节时，直接以 `application/json` 请求同一 Server 的 `POST /api/mcp/query`，承载可选 `sessionRef` 和字符串参数映射 `params`；body 上限 512 KiB。此选择不增加重试请求，不改变工具参数、返回 DTO 或 MCP stdio 传输，不新增网络端口。旧 GET 保留，Server 的 HTTP header 上限不扩大；超大请求体返回 `413`，客户端也会在发送前检查编码后 body 大小。

| 工具                    | 输入与行为                                                                                                       | 继续读取                                                                                                                                        |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_sessions`         | 可选 `sessionId` 精确筛选、`q`、完整 `cwd`、`archived`（`all` / `only` / `exclude`）；`limit` 默认 20、范围 1–50 | `nextCursor` 传回 `cursor`                                                                                                                      |
| `get_session`           | `sessionId` 与 `sessionRef` 恰好提供一个；返回身份、JSONL 版本/行数、SQLite 各表可用性/版本和有界子代理摘要      | 保存返回的 `sessionRef` 和各来源 `revision`                                                                                                     |
| `read_rollout`          | `sessionRef`、JSONL `revision`；`line` 默认 1，`limit` 默认 8、范围 1–32                                         | 将 `nextLine` 传作下次 `line`                                                                                                                   |
| `search_rollout`        | `sessionRef`、JSONL `revision`、字面查询 `q`；`afterLine` 默认 0                                                 | 优先将 `nextAfterLine` 传回 `afterLine`，否则使用匹配行号；先处理匹配，再按 `done` 决定是否结束，不回绕                                         |
| `read_raw_line`         | `sessionRef`、JSONL `revision`、物理 `line`；行内字节 `offset` 默认 0                                            | `nextOffset` 传回 `offset`，直到 `done: true`                                                                                                   |
| `read_sqlite`           | `sessionRef`、`table`、该表 `revision`；`limit` 默认 5、范围 1–50                                                | `nextCursor` 传回 `cursor`                                                                                                                      |
| `search_sqlite_history` | `sessionRef`、`thread_items` 表的 `revision`、字面查询 `q`；`afterIndex` 默认 0                                  | 搜索优先按 `nextAfterIndex` 继续，否则用匹配 `rowIndex`；先处理匹配再按 `done` 停止。命中的 `readCursor` 另传给 `read_sqlite.cursor` 读取命中行 |
| `read_sqlite_value`     | `sessionRef`、`table`、对应 `revision`、返回的 `rowRef`、`column`；`offset` 默认 0                               | `nextOffset` 传回 `offset`，直到 `done: true`                                                                                                   |

典型流程：

1. 已知自然 Session ID 时调用 `get_session({ sessionId: "…" })`；否则先用 `list_sessions` 筛选。自然 ID 必须精确匹配；重复时返回 `ambiguous_session`，不自动选第一条。错误中的候选可能不完整或因预算省略；使用 `list_sessions({ sessionId: "…" })` 并按 `nextCursor` 分页查看全部候选，选定 `sessionRef` 后再次请求概览。
2. 用概览返回的 `sessionRef` 和 `rollout.revision` 调用 `read_rollout`。按 `nextLine` 前进；需要定位文字时调用 `search_rollout`，然后读取匹配行附近。每行的 `rawRef` 只携带行号和偏移，原文请求还需使用该页外层的 `sessionRef` 和 `revision`。
3. 对坏行、未知类型、超长行或被压缩的预览，使用行定位和 `read_raw_line` 取原文；JSONL 保持物理行序，包括空行和坏行。
4. 查看概览的 `sqlite` 来源状态，选择可用表及其独立版本调用 `read_sqlite`。`search_sqlite_history` 命中时，用返回的 `readCursor` 作为 `read_sqlite` 的 `cursor`，携带 `table: "thread_items"`、同一表的 `revision` 和相同有效筛选，直接读取命中行的字段与 `rowRef`，无需从头翻页或自行编码游标。字段预览不足时，携带 `rowRef` 和字段名调用 `read_sqlite_value`；检查 `fieldsComplete`，继续游标可能先返回同一 `rowIndex` 的其余字段，应按字段合并，不能仅按行号去重丢弃后续字段。历史搜索只针对 `thread_items`。
5. 出现 `stale_revision` 后重新 `get_session`，取 JSONL 的 `rollout.revision` 或 `sqlite` 中对应表的新 `revision`，丢弃旧 `cursor` / `rowRef`，使用新版本重新定位。不要跨来源或跨表使用版本；不要把旧引用拼接到新版本。

SQLite 表固定为 `threads`（`state_5.sqlite`）、`thread_turns` / `thread_items`（`thread_history_1.sqlite`）、`thread_goals`（`goals_1.sqlite`）。来源缺失或 schema 不兼容时以可用性/原因说明，不阻断可读取的 JSONL。

## 按对话类型筛选

`read_rollout`、`search_rollout`、`read_sqlite`、`search_sqlite_history` 支持 `includeTypes?: string[]` 和 `excludeTypes?: string[]`，使用下表的完整类型 key，严格校验父组和叶节点。省略 `includeTypes` 表示包含全部，`includeTypes: []` 表示不包含任何类型；`excludeTypes` 默认空数组，排除优先于包含。父组展开为全部后代叶节点，默认全显。`read_sqlite` 只有 `thread_items` 支持类型筛选；其他表只要传入任一筛选参数（包括空数组）就返回 `invalid_input`。

JSONL 类型树如下；表中花括号表示并列 key，例如 `user/{message,event,other}` 是 `user/message`、`user/event`、`user/other`：

| 父组                  | 子组或叶 key                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `user`                | `user/{message,event,other}`                                                                               |
| `assistant`           | `assistant/{message,event,other}`                                                                          |
| `tool-call`           | `tool-call/{function,custom,command,mcp,other}`                                                            |
| `tool-result`         | `tool-result/{function,custom,command,mcp,other}`                                                          |
| `event`               | `event/token-usage`、`event/reasoning`、下列三个子组，以及 `event/{communication,security,realtime,other}` |
| `event/lifecycle`     | `event/turn-start`、`event/item-completed`                                                                 |
| `event/context`       | `event/{turn-context,compacted,retained-context,world-state}`                                              |
| `event/configuration` | `event/thread-settings`、`event/additional-tools`                                                          |
| `metadata`            | `metadata/{session-meta,session-meta-entry,other}`                                                         |
| 独立叶节点            | `invalid`、`empty`、`oversized`、`other`                                                                   |

SQLite 历史使用独立类型树，不使用 JSONL 的 key：

| 父组       | 子组或叶 key                                                         |
| ---------- | -------------------------------------------------------------------- |
| `messages` | `userMessage`、`agentMessage`                                        |
| `tools`    | `commandExecution`、`fileChange`、子组 `calls`、`functionCallOutput` |
| `calls`    | `mcpToolCall`、`dynamicToolCall`                                     |
| 独立叶节点 | `reasoning`、`other`                                                 |

例如，JSONL 隐藏 Token 用量、上下文、推理和元数据：

```json
{
  "sessionRef": "…",
  "revision": "…",
  "line": 1,
  "excludeTypes": [
    "event/token-usage",
    "event/context",
    "event/reasoning",
    "metadata"
  ]
}
```

SQLite 只读取消息和工具活动，可调用 `read_sqlite`：

```json
{
  "sessionRef": "…",
  "table": "thread_items",
  "revision": "…",
  "includeTypes": ["messages", "tools"]
}
```

JSONL 只读取消息和工具活动时，使用 `includeTypes: ["user", "assistant", "tool-call", "tool-result"]`。查找正文时可将同样筛选与搜索工具的字面查询 `q` 组合；类型筛选不提供正文排除规则、正则或任意 SQL。

Web 的类型筛选只控制当前页显隐；MCP 在原始位置上执行跨页的有界扫描，搜索也与类型筛选组合。有筛选的返回带 `filters`（`includeTypes` 为 `null` 或去重排序后的输入 key，`excludeTypes` 为去重排序后的输入 key）以及 `scan: { scanned, scanLimit, scanLimited }`。输入父组在 `filters` 中仍可保留父组 key；实际匹配按展开后的叶集合决定。返回的记录或搜索匹配可带叶类型 `filterType`。

JSONL 单次最多扫描 256 个物理行，SQLite 单次最多扫描 500 行。扫描窗结束或响应预算不足时，即使本次没有匹配，也可能还有后续内容；不要用空数组或空匹配判断结束：

- `read_rollout` 使用 `nextLine` 继续，`done` 等价于 `nextLine === null`。
- `read_sqlite` 使用 `nextCursor` 继续。SQLite 游标绑定有效筛选叶集合；续读需保持同样的有效筛选，改变筛选时从头请求，不沿用旧游标。
- 有筛选的 `search_rollout` 使用 `nextAfterLine` 作为下一次 `afterLine`，有筛选的 `search_sqlite_history` 使用 `nextAfterIndex` 作为下一次 `afterIndex`。匹配时该值是原始行号/记录序号；未匹配但 `done: false` 时仍需按返回位置继续，直到 `done: true`。即使 `done: true`，也应先处理本次非空匹配，再停止。两种搜索均不回绕。

`search_sqlite_history` 的非空匹配还提供签名 `readCursor`，即使 `done: true` 也可用于读取本次命中；无匹配时不提供。将它作为 `read_sqlite` 的 `cursor`，保持同一 `sessionRef`、`table: "thread_items"`、表版本 `revision` 和有效筛选，获取命中行，再用字段名及 `rowRef` 读取完整值。`readCursor` 用于读取命中行，下一次搜索仍按 `nextAfterIndex` / 匹配 `rowIndex` 设置 `afterIndex`，不能混用。旧 Server 响应可能没有此可选字段；需要直接定位能力时一起更新 Server 和 MCP。

行号、SQLite 记录序号和来源版本始终指向原始记录，不因筛选重新编号。未知/坏记录保留类型和原文定位：JSONL 的未知事件归 `event/other`，坏 JSON 为 `invalid`，空物理行为 `empty`，受限预览为 `oversized`；SQLite 未知类型归 `other`，坏 `item_json` 若有已知 `item_type` 仍按该类型归类，原始字段保持可定位读取。`read_raw_line` 和 `read_sqlite_value` 始终精确读取原文/字段，不应用类型筛选，无需先进行筛选即可使用。省略所有类型筛选参数时保持原有读取和搜索行为。

SQLite 对 JSON1 不接受的 TEXT `item_json` 会以 16 KiB 分块增量验证完整 JSON，并按最后一个顶层 `type` 分类，支持合法超深 JSON 和重复 key，不聚合巨大未知字符串；坏 JSON 仍回退到已有 `item_type`。容器栈最多 100000 层（根容器也计入），超过时返回 `503 source_unavailable`。分页无论是否筛选，都可能因返回 `filterType` 触发此校验；搜索只对需要分类的匹配候选校验。这是分类可用性限制，不表示源数据损坏或被修改，原文定位仍保留；完整验证仍可能产生较大 I/O。

## 版本、预算与原文

JSONL 与 SQLite 各自校验版本，不构成跨文件原子快照。JSONL 使用文件身份、原始字节范围和前缀摘要；纯追加可继续旧范围，已有内容改写、截断或替换会过期。MCP SQLite 使用绑定会话和表的签名版本；历史继承原有 rowid 边界及旧值摘要语义，state/goals 各自校验。服务重启后 SQLite 旧版本失效。MCP 表版本不能替代 Web API 的 `supplementRevision`。

支持 `maxBytes` 的工具默认 16384 字节，允许 2048–65536 字节；两种搜索工具使用默认预算。预算针对最终工具结果序列化的 UTF-8 大小，包含 `structuredContent`、兼容文本和 JSON 转义开销，并非仅计算正文字符数。预算可能缩小实际返回页，必须使用返回的继续位置，而不是自行累加请求的 `limit`。`read_rollout` 的 `requestedLimit` 保留请求值，`limitReducedForMcpBudget` / `pageLimitedByServerBudget` 分别说明 MCP/HTTP 预算是否缩小页；不保证每页返回 `limit` 行。单条内容过大时保留定位/原文入口；无法在预算内保留必要信息则返回 `budget_too_small`，可提高预算或降低页大小。

预览不承诺保留完整结构。JSONL 完整原文走 `read_raw_line`；SQLite 完整字段走 `read_sqlite_value` 并检查 `type`、`encoding`、`byteLength`。文本按 UTF-8 边界分块，BLOB 用 base64；偏移是原始字节数，不是 JavaScript 字符数或 base64 字符数。BLOB 的每个 `chunk` 必须独立 base64 解码，再按顺序拼接原始字节，不能直接连接可能带 padding 的 base64 字符串。续读始终传回 `nextOffset`，避免手动计算或混用来源版本。

有界响应不表示恒定 I/O：发现、JSONL 前缀校验、SQLite 私有快照及完整值摘要校验可能读取大量本地数据。取消会传递到 HTTP 请求；同步 SQLite 读取/校验不能保证立即中断。

## 错误与验证

八个数据工具均声明成功结果的 `outputSchema`，成功时同时返回 `structuredContent` 和 JSON 文本。执行错误返回 `isError: true`，错误 JSON 位于文本内容中，含 `error.code`、说明和恢复建议，不提供成功形状的 `structuredContent`；不能按成功 schema 解读错误。

Server 不可达时，托管模式会按需启动，也可调用 `start_trajectory_server({})` 检查；启动失败时核对编译产物与端口占用。外部模式需手动启动 Server 并核对端口。HTTP 超时时可重试或调整 `CTV_MCP_TIMEOUT_MS`。`not_found` 需重新列出会话，`ambiguous_session` 需分页查看并明确选择候选。`invalid_cursor` 时省略旧 `cursor` 从头读取，保留原来的筛选和查询条件；不要反复提交同一失效游标。`stale_revision` 需刷新概览，使用对应来源/表的新版本并丢弃旧 `cursor` / `rowRef`；`source_unavailable` 时检查对应 SQLite 状态。Server/MCP 响应结构不匹配时应一起更新两包。

```sh
npm run typecheck:mcp
npm run test:mcp
# 或独立执行
npm --prefix trajectory-mcp run typecheck
npm --prefix trajectory-mcp test
```

默认 `npm test`、`test:mcp`、`test:integration` 与 CI 仅使用临时合成 JSONL/SQLite fixtures 和隔离端口，不读取真实本机 Codex transcripts 或数据库行。Server 保持既有源数据只读边界；SQLite 仅打开源目录外的私有快照，不写源 DB/WAL/SHM，不执行迁移或修复。新 `/api/mcp/sessions` 是只读会话数据 API，不调用日志写入接口，也不把历史正文、工具参数或查询内容写入诊断。

合成测试位于 `test/trajectory/`、`test/lifecycle/`，与源码功能对应；`test/live/guards/` 验证真实回归入口的安全护栏。包内默认 `test` 使用显式 globs，仅发现上述测试，不递归执行 `test/live/runtime/suite.js`；真实记录 suite 只能由独立的显式入口启动。测试保持 JavaScript，通过编译后的 `dist/` 模块运行。

真实回归按职责集中在 `test/live/{cases,config,sources,runtime,guards}`：`cases` 保存固定契约与用例，`config` 校验目标和安全参数，`sources` 负责有界读取与私有捕获，`runtime` 分别组织启动权限、suite 执行和脱敏报告，`guards` 验证入口隔离。`test/live/runner.js` 保留公开命令入口；这些目录沿用包内测试边界，不进入生产构建。

另有独立真实回归入口 `npm run test:mcp:real -- --allow-real-data --targets /private/tmp/ctv-mcp-local-targets.json`，`test:mcp:local` 兼容运行同一 suite。需先构建 Server/MCP，使用 Node.js >=24，并提供授权开发机已有 Root 及至少一个直接子代理的 Session/Thread UUID。默认 mock 用例与入口保留；真实 suite 将原九个 mock 测试的契约拆为真实记录、回环代理故障注入和本地校验细项，不伪造真实记录补足前提。它不进入默认测试或 CI，以 Node 权限模型禁止源目录写入，仅保留私有 `/tmp` 脱敏报告。换机器必须替换成本机已有目标及正确源目录，真实配置/报告不入 Git；采样内缺前提标记 `SKIP`，总结果为 `PARTIAL`，活跃会话追加与只读断言分开报告。完整配置、权限边界和报告解释见 [手工真实数据验收](../integration-tests/README.md#显式手工-mcp-真实数据验收)。

默认真实回归报告 `sourceMode: "live"`；可加 `--snapshot-sqlite` 将固定三库捕获为私有临时只读来源，报告 `sourceMode: "frozen_sqlite"`，JSONL 仍直接读取活跃源。捕获与回归的 Node 写权限目录隔离，文件/来源目录封为 `0400` / `0500`，结束清理原始副本；缺库标记 `SKIP`，捕获错误为 `FAIL` 且不运行 suite，前置失败可能没有完整报告。这不是跨库/JSONL 原子快照，不替代 live 并发行为验证，也不抹去既有失败；细节见 [固定 SQLite 输入](../integration-tests/README.md#可选固定-sqlite-输入)。
