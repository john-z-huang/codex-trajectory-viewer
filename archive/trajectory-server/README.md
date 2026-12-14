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
