# 轨迹 Web

React + Vite 展示端，独立维护依赖、类型检查、测试及静态构建。会话数据通过本机轨迹 API 读取；本包不直接打开 Codex 文件或 SQLite 数据库。

从仓库根目录执行

```bash
/bin/bash -c 'pnpm install --frozen-lockfile'
/bin/bash -c 'pnpm typecheck:client'
/bin/bash -c 'pnpm test:web'
/bin/bash -c 'pnpm build:web'
/bin/bash -c 'pnpm dev'
```

若已单独启动 [Server](../server/README.md)，可用 `pnpm dev:web` 只启动 Vite。浏览器通过相对路径 `/api` 访问回环代理，API 默认端口为 4317，两端的 `PORT` 需要相同。开发服务器的文件访问范围限于 Web、共享预览包和工作区依赖。

`build` 先严格检查完整 `src/`，再将静态文件输出到本包 `dist/`。`pnpm --filter @codex-trajectory/web preview` 可在本机预览构建结果。Web 使用 [共享预览包](../../packages/rollout-preview/README.md) 的 `/source` 导出，独立构建无需 Server 或共享包的编译产物。

测试保留 JavaScript、`node:test` 和 Vite SSR，以 `tsx` 加载 TypeScript helper，只使用隔离的合成输入。真实浏览器 CLI 验证由仓库根目录编排，证据写入忽略的 `.browser-artifacts/`。手动启动 API 时应遵守仓库的只读与合成数据验收约束。

## 逻辑轨迹模型

公共入口 [src/lib/trajectory/index.ts](src/lib/trajectory/index.ts) 导出纯函数 `buildTrajectory(input)`、`scopeTrajectory(model, scope)` 和模型类型。调用方负责读页、验证快照、按原始位置去重和取消请求。模型不发请求，也不依赖 React。

- `EvidenceInput.sessionId` 传服务端的不透明 `detail.id`，用于命名空间和原文读取。`threadId` 传 Codex 线程 ID，缺失时由调用方使用 `detail.sessionId`。每次构建只传一个会话的同版数据。
- `mode` 可选 `jsonl`、`sqlite` 或默认的 `both`。传入未筛选的 `entries`（JSONL 投影）和 `sources`（SQLite 表），历史时间线可用 `historyEntries` 和 `historyPageSize` 替换 `thread_items` 的投影。传入 `revision`、`supplementRevision` 和各自的 `rolloutComplete`、`historyComplete`，便于保留原文位置和提示缺页。
- 结果中的 `turns` 含轮次归属、`parentTurnId`、`rootTurnId`、边界 `boundaries` 和有序 `activities`。活动提供 `input`、`output`、`display`、`returned`、`executionEnded`、状态、起止时间、耗时及冲突提示。每条 `events` 证据保留来源、阶段、时间、展示投影和 `locator`。定位以 1 起算，JSONL 用物理行号，SQLite 用表内位置及历史页号。
- 同一线程和轮次内，按活动语义和明确的条目、调用、运行标识分组。关系分为重复表示 `representation`、生命周期阶段 `phase` 和因果 `cause`。时间、正文、目录均不能单独确定活动身份。无可靠归属时保留在 `unassigned`，来源和关联问题见 `warnings`。有明确 ID 时分页补全沿用活动 ID，歧义时各条证据独立展示。
- 同段 JSONL 中，先索引 `user_message` 和携带 `internal_chat_message_metadata_passthrough.turn_id` 的用户响应，再按去掉首尾空白后的正文逐一匹配。每对候选都必须唯一，轮次和条目标识必须相容。中间允许出现轮次上下文和用量记录。匹配后，同段中仅含已知环境或指令块的响应显示为上下文。缺页、重复候选或标识冲突会阻止按正文合并。
- 轮次中断时，尚无结束记录的执行中命令会显示「轮次已中断，命令结束未记录」。退出码、结束时间和耗时仍以命令记录为准。补齐迟到的结果后重新计算状态。
- `delegations` 按每次委派提供子线程和执行范围。将子会话模型和该范围传给 `scopeTrajectory`，仅投影可确认的子轮次和片段。缺少可靠边界时返回空片段。

单来源时间线按物理位置筛选和分页，普通浏览保留最近四页投影，显式补全每批最多读取八页 JSONL 或一页 SQLite。未加载的缺口会截断隐式轮次归属。快照版本变化后重新构建，旧页不能补入新版本。原文模式继续使用原有读取、搜索、复制与下载流程。

## 会话树

首次进入标签时才加载[会话树](src/components/session-tree/)。[Codex 事件适配](src/lib/session-tree/codex-adapter.ts)先按线程、版本和调用标识定位迟到的命令结果及增量，再用公共模型处理轮次与活动。[执行树模型](src/lib/session-tree/model.ts)负责构建任务、尝试、原生轮次、执行节点和来源条目。只有明确的 `run_id` 和 `attempt_id` 才会合并相邻的同一任务或尝试。标识缺失的记录按原轮次展示。

### 阅读对话与查看证据

- 点击“展开并读取整棵树”后，右上角的“刷新”会在原处更新当前会话和展开的子任务。已读到末尾时跟随新增内容，中途阅读时保留当前位置。刷新不会关闭自动补全，也不会重新展开手动收起的轮次。
- [增量读取](src/components/session-evidence/resume.ts)沿用服务端确认未改变的 JSONL 前缀。上次尚未换行的末行会在新数据到达时替换。文件改写、截断或替换时重新读取该文件。SQLite 历史按自己的快照版本更新，读取失败时可以重试。
- 进入会话树后按轮次连续阅读。顶部的“跳转轮次”按请求摘要定位，限于当前会话的已加载轮次。点击轮次标题可以收起正文，仍可看到请求摘要、状态和耗时。展开时显示记录中的模型和推理强度。
- 用户请求靠右展示，长请求可展开和收起。助手消息在对话中渲染 Markdown。消息旁的“复制”复制正文原文，保留 Markdown 标记。超长正文沿用分段翻页。
- [对话分组](src/lib/session-tree/conversation.ts)在每次请求内单独判断最终答复。已完成答复前的思考、进度消息和工具活动可折叠查看。异步通知和简短收尾前的完整答复仍可直接阅读。失败、中断、交互请求、计划更新和子代理入口保留在对话里。耗时取自记录的时长或可确认的起止时间。
- [工作记录](src/lib/session-tree/work-log.ts)按逻辑调用计数。展开活动组可查看命令、文件路径、搜索词或工具名，继续展开单条记录可核对输入、输出和退出码。命令输出按纯文本显示。计划展开后逐项显示进度，子代理仍可从对应委派处展开。
- “轮次详情”收纳任务、尝试、轮次标识和上下文。点击“证据”可查看节点路径、原生标识、JSONL 行号或 SQLite 历史序号，再按需查看原文。按 Esc 关闭证据面板并返回触发按钮。会话树只回放历史，不发送消息、执行命令或恢复任务。

### 来源与归属

- [继承历史](../server/README.md#会话树的继承历史)按文件独立展开，保留各自的原始行号和版本。选择“查看旧分支”可跳到原文件中被截掉的第一行。文件内的 `thread_rolled_back.num_turns` 将对应轮次移到“已回退的轮次”。无法确认范围时保留原记录并提示。回退后只有 SQLite 证据的轮次单独列出，等同一轮 JSONL 加载后再确认归属。
- 在同一轮中，仅合并明确标记为 `final_answer`、已完成且正文相同的最终答复。节点详情保留所有条目 ID 和原始证据。普通答复与过程消息分别展示。`promptDropped` 提示只采用来源中的显式值。
- 命令缺少结束事件且轮次已中断、失败或取消时，节点标出推断状态和依据位置。后续加载到命令自身的结束记录后重新计算。子代理按原生线程登记，在对应委派位置展示明确的执行片段。多个候选无法区分时保留活动证据和说明。
- 每轮用量沿用[Token 用量规则](../../docs/token-usage.md)，在单个物理文件内先按线程校验和去重，再归到各轮。缓存输入与推理 Token 分别包含在输入与输出中。继承片段独立展示，不跨文件累加快照。

### T3 Code 代码来源

依据 T3 Code `ed917ee4b86d` 的 Codex 实现移植和改写。[MIT 许可](public/third-party/t3code-LICENSE.txt)随静态构建提供。服务端移植代码在源文件中保留许可。运行时只使用查看器的本地只读 API。

| T3 Code 源码                                                                                                              | 本项目中的用途                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `packages/client-runtime/src/state/threadHistoryMerge.ts` 与 `apps/web/src/components/chat/ReadOnlyThreadTimeline.tsx`    | 保留已加载记录，按校验过的物理行接续更新，在用户读到末尾时跟随新内容                                          |
| `apps/web/src/components/chat/MessagesTimeline.logic.ts`、`TimelineWorkGroupRows.tsx` 与 `WorkLog.tsx`                    | 将 macOS 桌面窗口使用的对话分组、过程折叠和活动展开规则适配为本地只读回放                                     |
| `apps/web/src/components/chat/TimelineUserMessageRow.tsx` 与 `TimelineAssistantRows.tsx`                                  | 对照长请求折叠、回复正文、时间和复制操作，实现[对话消息](src/components/session-tree/ConversationMessage.tsx) |
| `packages/shared/src/turnFoldReplies.ts` 与 `orchestrationV2Timeline.ts`                                                  | [保留答复](src/lib/session-tree/turn-replies.ts)时区分简短收尾、异步通知、进度说明和追加请求                  |
| `packages/client-runtime/src/work-log/{presentation,commandLabel}.ts` 与 `packages/shared/src/orchestrationTimingCopy.ts` | 按操作类型整理工具标签与摘要，显示有来源的耗时                                                                |
| `apps/server/src/project/AgentSessionScanner.ts`                                                                          | 复用 rollout 文件名匹配规则，改写历史基准追溯和用户消息的两遍识别                                             |
| `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`                                                             | 移植原生引用和后台命令摘要，按本地记录适配子代理注册、命令终态和最终答复追踪                                  |
| `apps/server/src/provider/CodexTurnTokenUsage.ts` 与 `Drivers/codexUsage.ts`                                              | 沿用线程基线、按轮归属和响应 ID 优先的设计，保留查看器已有的差值校验                                          |
| `packages/effect-codex-app-server/src/replay.ts`                                                                          | [合成回放测试](test/session-tree/codex-replay.js)复用稳定序列化并校验出站顺序，将轮次和条目通知映射为合成事件 |

[中断回放与乱序回归](test/session-tree/codex-execution.test.js)只在测试中运行。回放不会启动 Codex、录制真实会话或重新执行命令。

## 聚合轨迹

打开第四个来源标签才启动后代读取。选中子代理时先展示该线程及其后代，能从唯一的父线程链确认根会话时提供跳转。打开「代理与来源」可查看线程 ID、父线程、路径、角色、归档状态、关联依据、版本和单独的读取进度。线程信息与目标作为辅助资料展示。

[聚合模型](src/lib/trajectory/aggregate/) 按 Codex Thread ID 建图，使用发现列表、父子投影、SQLite 明确父关系和代理活动。重复身份、冲突、循环与截断会触发警告。每个线程复用一次同版本的 `buildTrajectory` 结果，证据、活动和轮次沿用带线程身份的引用。按父轮次、根轮次、完成记录指向的子轮次和委派片段关联，同一次运行中的追加交互按已记录的命令时间划分。缺少依据的活动保留在各代理的「未归属」组。

连续追加命令时，只有前后两条命令都能确认同一个子轮次，才将中间缺少独立轮次标识的命令关联到该轮次。下一条命令缺少时间时，不把后续活动全部归给上一条。中断后重新委派时，两次执行之间的记录可以保留已确认的父轮次，但不会链接到任一委派。

子代理跨多个根轮次执行时，孙代理按实际发出委派的片段归属。子代理向已知父线程发送的 `interacted` 回报保留为协作记录，不会把父线程当成它的后代。SQLite 活动的身份字段相互矛盾时，原始证据和警告仍可查看，该活动不能单独触发子线程读取。

父线程身份冲突会阻止读取该分支的后代，重试确认后恢复。没有 rollout 也没有 SQLite 历史的代理保留在来源列表中，不计入「已读完」。SQLite 返回的页码、行数或后续页标记不一致时，保留已读取的证据并提示刷新。刷新后筛选目标暂时缺失时，下拉框会保留所选项并显示「暂不可用」，可以清除筛选查看其他活动。

根轮次内保留线程局部顺序与确定的委派先后，再按可用时间稳定排列。缺失时间不会补写，冲突会提示。展开卡片可看起止阶段、正文与原始证据。有对应会话时可跳到单来源原始位置，定位会核对版本并显示目标类型。仅有 SQLite 的代理可在聚合卡片内核对原始行。

[读取与界面](src/components/session-aggregate/) 复用根窗口和全局请求调度器，最多同时执行两个详情请求。每轮取最多三个线程，每线程补至多两页 JSONL 和一页 SQLite。各线程独立固定 JSONL 与 SQLite 版本，任一来源失败仍继续读取可用来源。切换标签取消在途请求，回来后沿用已提交的页，关闭会话释放缓存。手动刷新会重建版本，禁止把新页拼进已过期的来源。

每个聚合页最多纳入 256 个代理（含入口）和 16 层后代。缓存预算为 50,000 条来源记录或 48 MiB 序列化投影和 SQLite 行，达到任一限制即停止补页并保留提示。虚拟列表最多同时挂载 60 项，长 JSONL 原文按需分块读取。分页期间排序与归属可能更新，各来源没有共同的原子快照。

### 并行泳道和执行统计

[分析模块](src/lib/trajectory/analysis/) 从同一次聚合投影构建区间与 Token 索引，沿用逻辑活动、根轮次和来源证据的 ID。时间线与泳道共用筛选、选中项和详情卡片。泳道按可见窗口挂载，滚动时不重新读取会话或重新汇总全部活动。详见[操作、公式与合成测量](../../docs/trajectory-analysis.md)和[Token 用量规则](../../docs/token-usage.md)。

## 测试目录

`pnpm test` 通过带引号的 `test/**/*.test.js` 递归发现用例，保留串行执行，避免 UI 测试的全局 DOM 环境相互干扰。仅执行 `.test.js` 文件，不把 fixtures 当作测试入口。

| 目录                      | 覆盖范围                                           |
| ------------------------- | -------------------------------------------------- |
| `test/session-list/`      | 项目分组、父会话聚合与侧栏搜索                     |
| `test/session-workspace/` | 会话标签、启动、刷新、详情生命周期及来源切换       |
| `test/trajectory/`        | 逻辑轮次、四种页面、跨页定位、聚合归属和百代理加载 |
| `test/session-evidence/`  | 双来源证据、分批读取和版本隔离                     |
| `test/session-tree/`      | 委派范围、树节点和详情联动                         |
| `test/timeline/`          | 时间线控件、分页游标、阅读状态与搜索生命周期       |
| `test/virtual-window/`    | 虚拟布局、列表测量、滚动锚点与侧栏窗口             |
| `test/rollout/`           | JSONL 投影、页面缓存与详情请求调度                 |
| `test/sqlite/`            | 历史投影、搜索、会话操作与补充来源界面             |
| `test/content/`           | Markdown、文本片段与对话类型筛选                   |
| `test/runtime/`           | Vite API 代理配置与请求转发                        |
| `test/fixtures/`          | 跨时间线、SQLite 与虚拟列表测试复用的合成 UI 环境  |

模块专用 fixtures 与用例就近维护，例如 `test/session-workspace/fixtures/` 和 `test/virtual-window/fixtures/`。新增测试应归入对应功能目录；单独运行时，可使用 `node --import tsx --test --test-concurrency=1 "test/session-list/*.test.js"`。
