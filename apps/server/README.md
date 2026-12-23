# Server

[入口](server/index.ts) 组合 HTTP 路由、查询对象和受管进程，保留 `createAppServer`、`discoverSessions` 导出。NodeNext 只编译 server 目录，运行时加载 server-dist、共享预览包和固定版本的 effect 4.2.0。协议包只在编译时参与。

## Codex App Server Protocol Impl

[协议实现](server/codex-app-server-protocol-impl/index.ts) 按官方 ClientRequest、ClientNotification、ServerRequest、ServerNotification 原样收发。请求对象包含官方方法、参数和 ID，使用 ID 匹配乱序响应。双向请求和响应类型的键集合在编译时校验。传输及消息处理器由调用方注入。此层无查看器字段、查询白名单、分页或 HTTP 逻辑。

[响应映射](server/codex-app-server-protocol-impl/responses.ts) 由 [生成脚本](../../scripts/protocol-responses.js) 生成。它为官方请求联合补充类型级的返回值关联，不添加线上方法。升级步骤见[协议包](../../packages/codex-app-server-protocol/README.md)。

## Codex App Server Protocol Impl Warp

[组合层](server/codex-app-server-protocol-impl-warp/index.ts) 实现查看器语义。[客户端](server/codex-app-server-protocol-impl-warp/client.ts) 在首次请求时启动专属 stdio 子进程，一次握手后复用，拒绝审批和工具请求。断开后拒绝未完成请求，下一次读取建立新连接。退出时先关闭标准输入，必要时终止自己创建的子进程。查询超时默认 30 秒。

| 方法                    | 使用范围                                                                                                                |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| initialize、initialized | 初始化连接                                                                                                              |
| thread/list             | [会话发现](server/codex-app-server-protocol-impl-warp/discovery.ts) 按完整 cwd 限定活动、归档和后代查询，按线程 ID 去重 |
| thread/read             | 只取元数据，includeTurns 为 false                                                                                       |
| thread/turns/list       | legacy 请求 full，paginated 请求 notLoaded                                                                              |
| thread/items/list       | 逐轮按升序补齐条目，Effect.forEach 限制每页同时读取两轮，返回顺序固定                                                   |
| thread/attachment/list  | 首屏按线程读取全部附件页，按 ID 去重，失败时不返回不完整的附件列表                                                      |
| thread/goal/get         | 首屏可选查询，失败不影响轨迹                                                                                            |

Codex CLI 0.179.0 的普通活动列表会略过没有预览的子代理。Warp 在握手时声明 `experimentalApi`，对每个根线程使用 `thread/list` 的实验参数 `ancestorThreadId` 分页补查活动后代，仍按返回的直接父线程建立层级。Guardian 和其他缺少父线程的代理只补查 `thread/read` 元数据。两阶段各最多并发 4 个查询。

打开会话或加载更早轮次时，Warp 从本页 `subAgentActivity` 和当前线程发起的 `collabAgentToolCall` 收集代理 ID。已有关联直接复用，缺少关联时只请求 `thread/read` 元数据。核实 ID 和直接父级后，详情通过 `relatedSessions` 返回摘要并允许查看器按不透明 ID 打开。只从元数据发现的会话归档状态为 `null`。服务不支持关系筛选或索引遗漏时，未加载的轮次里独有的代理要等读到对应页才会出现。不会按标题、同树 ID 或工作目录推断父级。

HTTP 使用[固定路由](server/http/app-handler.ts)。唯一允许写入的是[查看器自己的置顶配置](server/pinned-projects.ts)。浏览器不能指定配置文件位置。配置缺失时创建空列表，读取失败时报告错误，空列表不触发历史查询。测试通过 `configDir` 指定隔离目录。

`GET /api/projects` 独立于置顶配置，按需分页读取本地活动和归档索引，再按现有规则补齐后代。[项目目录](server/codex-app-server-protocol-impl-warp/projects.ts) 按线程 ID 去重后的摘要统计，沿明确父级归入根项目。父级缺失时归入未知项目，冲突和环保留各自目录。标题依次取线程名称、去除环境说明的预览、线程 ID。仅在完整读取成功后替换内存中的目录。`GET /api/projects/{id}/sessions` 只接受当前目录返回的项目 ID，复用该批摘要并登记详情 ID，不读取轮次。

置顶和完整路径查询在普通列表和归档列表的每一页传入 `cwd`。活动后代查询只按已发现的根线程 ID 限定范围，使用 `useStateDbOnly` 读取索引。收齐各页后，沿直接父级逐层确认归属，这样在其他工作目录中运行的子代理也能归入根项目。普通关键词搜索只在用户输入后执行。协议的 `searchTerm` 只匹配标题，因此服务端用 `useStateDbOnly` 逐页匹配索引中的路径、标题和预览等信息，只为命中的未置顶目录查询关系。清空搜索不撤销已发现的详情 ID。

代理归属冲突会保留双方 ID，禁用不确定的关联。分页外层时间独立存放在 itemTimes，原始条目可直接核对。仅当本地历史有对应记录时才补充缺失的事件。

### 本地历史补充

[兼容模块](server/codex-app-server-history-compat/index.ts) 仅处理已发现线程。优先使用官方线程路径，缺失时通过只读、不可变的 SQLite 连接在 CODEX_SQLITE_HOME（默认 CODEX_HOME）的 state_5.sqlite 中按 threads.id 查 rollout_path。有 WAL 或回滚日志时跳过索引。只接受 CODEX_HOME 下 sessions 或 archived_sessions 中独立、无符号链接的 `.jsonl` 或 `.jsonl.zst` 文件，并校验会话身份。索引不提供消息正文。关闭补充时不访问这些文件。

[Warp 合并](server/codex-app-server-protocol-impl-warp/history-merge.ts) 保留官方条目。按轮次、条目类型和 ID 或同角色同正文的出现次序匹配，关联原文放入 matchedRecords。独立补充使用 localHistory，保留来源、行号和原始 JSON。按已匹配条目定位，缺少锚点时仅保证各来源内部顺序。首轮前记录随第一页返回，未匹配轮次在末页返回。普通文件分页复用按文件版本建立的字节范围索引。两种路径均优先读取普通文件，仅当其不存在时尝试同名压缩文件。压缩文件使用 Node.js 内置 Zstandard 流逐页从头解码，校验全部行的线程归属，只保留本页记录，不生成解压副本。文件版本变化需要刷新。解析不完整、文件缺失及无法安全读取时保留官方数据并报告原因。

## 测试与参考

[test/app-server](test/app-server) 覆盖协议、进程生命周期、查询错误和分页。实际 CLI 测试仅在[隔离的合成目录](../../integration-tests/test/app-server-readonly.test.js)运行。

参考 T3 Code `ed917ee4b86d` 的 `packages/effect-codex-app-server/src/client.ts`、`apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts` 与 `apps/server/src/provider/CodexThreadRevert.ts` 的请求、初始化和游标处理。采用相同版本的 Effect，未使用 T3 的 effect/ai MCP Events 补丁。参见 [T3 Code MIT 许可](../web/public/third-party/t3code-LICENSE.txt)。
