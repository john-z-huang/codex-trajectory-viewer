# Web

React + Vite 展示本地只读轨迹。[HTTP 类型](src/types/api.ts) 独立于服务端内部类型。详情通过 [useSessionDetail](src/hooks/useSessionDetail.ts) 加载，每个标签保留阅读位置，刷新和关闭会中止旧请求。调度器限制同时读取的详情响应体数量。

## 置顶项目与搜索

[项目下拉框](src/components/sidebar/ProjectPicker.tsx) 在用户展开时读取全部项目。选中项目与置顶列表共用根会话分组，默认收起。展开后主会话排在首位，子代理与 Guardian 审查会话按直接父级逐层展示。项目内会话行还显示线程 ID，搜索命中子会话时保留其父级和手动展开状态。切换时取消旧请求并清空筛选，点击「返回置顶」恢复原有置顶和全局搜索入口，已打开的标签仍可阅读。

侧栏按配置顺序列出置顶项目，每个项目可整体收起，内部会话的展开状态保留。通过「修改」添加完整工作目录或从搜索结果中选取，保存后只刷新列表。配置格式见[置顶项目](../../README.md#置顶项目)。

输入时先筛选已加载项目，停顿 300 毫秒后查询其他项目，并取消过期请求。临时搜索结果拥有独立的虚拟列表，清空搜索不会关闭已打开的会话。

## 会话轨迹

[会话详情](src/components/session-detail/SessionDetail.tsx) 的“全部轮次”下拉框按时间顺序列出已加载的轮次。选择一轮后可以前后切换，也能结合活动类型与文本查找。输入完整轮次 ID 可定位该轮。展开“轮次详情”查看轮次 ID、起止时间、改动文件和协议元数据。

下拉框和详情标题从已加载的最早一轮开始，按“第 1 轮、第 2 轮……”正向编号。加载更早的记录后，序号随之更新，已选轮次按 ID 保留。筛选不会重新编号。选中单轮时，每次只加载一页更早记录。选择全部轮次后，向前查找会逐页读取，遇到匹配页、结束或用户取消时停止。历史版本变化或重复游标会提示刷新。原始协议 JSON 可展开或复制。消息使用安全 Markdown，命令、输出、参数、diff 和未知条目保持纯文本。

每轮按协议条目的先后顺序显示[活动组](src/lib/activity-groups.ts)。会话轨迹和会话树的顶部工具栏将“定位活动组”放在轮次筛选框旁，向下滚动时两个控件保持可见。定位列表只包含当前可见的组，同时显示多轮时会标明轮次。选择后自动展开该组并聚焦组标题，保留当前筛选条件。点击组标题可以折叠或展开记录。筛选后组号不变，多项组会标出本组匹配数量。

在活动类型中选择“代理活动”可查看 `subAgentActivity` 记录。两个视图都显示[活动类型](src/lib/agent-activity.ts)的中文名称和协议原值，支持按启动、交互、中断、完成或对应的英文值查找。每条记录展示代理路径、关联线程 ID，以及协议中实际记录的模型和推理强度。协作工具调用仍可通过“代理协作”单独筛选。

## 会话树

[会话树](src/components/session-tree/SessionTree.tsx) 按轮次、活动组和条目展示记录，支持查看工具耗时、重叠区间和有明确 ID 的关联线程。两种视图共享分组与筛选条件，按轮次和条目 ID 互相定位。[分析规则](../../docs/trajectory-analysis.md) 说明分组边界、缺失指标及过滤范围。

在代理活动下点击“查看关联会话”，子代理详情只显示与点击位置属于同一根轮次的记录，并定位到关联活动组的开头。也可以先在会话树中选择轮次或定位活动组，再点击顶部的关联会话。直接从侧栏打开会话不会新增筛选。

[关联定位](src/lib/group-location.ts) 在同一根轮次内依次核对活动 ID、关联条目 ID 和对方线程引用。多次交互时，如果只有一组中的单条活动完整覆盖了交互时段，也能定位到该组。仍无法唯一确定时，页面会停在匹配轮次的第一组并显示提示。返回父会话时，优先定位到原轮次中唯一匹配的同一调用，否则尝试返回来时的组。将鼠标悬停在组号上可以查看组 ID。

仅匹配一轮时自动选中该轮，多轮时可以从“关联轮次”中继续选择。查找会自动向前翻页，可以取消或继续。点击“清除筛选”恢复所有已加载的轮次。

### T3 Code 代码来源

参考 T3 Code `ed917ee4b86d` 的 `packages/client-runtime/src/work-log/threadFeed.ts`、`apps/web/src/components/chat/` 和 `packages/shared/src/turnFoldReplies.ts` 中的活动展示与文本处理。轮次预览参考其中的 `apps/web/src/components/chat/timelineMinimapItems.ts`，以用户消息和助手答复识别轮次。[MIT 许可](public/third-party/t3code-LICENSE.txt) 随静态构建提供。运行时无需访问同级仓库。

## 测试

[test](test/) 使用合成协议数据。真实 Vite 页面验收见[浏览器验证](../../README.md#通过-cli-验证真实页面)。

## 会话查询与展示对照（协议 0.179.0）

| 只读查询                 | 返回字段                                                                                                                                                                                                                                                                                                       | 页面位置                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `thread/list`            | data 中的线程 ID、会话 ID、名称、预览、cwd、更新时间、来源与代理关系                                                                                                                                                                                                                                           | 项目与会话列表、关联会话导航。归档状态来自查询范围                                      |
| `thread/read`            | thread 的 id、sessionId、name、preview、status、historyMode、ephemeral、createdAt、updatedAt、recencyAt、projectId、cwd、path、section、sectionEnteredAt、gitInfo、modelProvider、model、reasoningEffort、cliVersion、originator、source、threadSource、parentThreadId、forkedFromId、agentNickname、agentRole | 线程信息与原始线程 JSON。父子和分支链接在两种视图共用的关联会话区。turns 由轮次查询提供 |
| `thread/goal/get`        | goal 的 threadId、objective、status、tokenBudget、tokensUsed、timeUsedSeconds、createdAt、updatedAt                                                                                                                                                                                                            | 会话目标及目标 JSON                                                                     |
| `thread/attachment/list` | data 中的 id、attachmentType、identityKey、payload、createdAt                                                                                                                                                                                                                                                  | 会话附件及附件 JSON                                                                     |
| `thread/turns/list`      | itemsRevision，data 中的 id、clientTurnId、rootTurnId、itemsView、status、error、startedAt、completedAt、durationMs、items                                                                                                                                                                                     | 线程信息中的历史修订、轮次概览和轮次详情、轨迹和会话树                                  |
| `thread/items/list`      | turnId、startedAtMs、completedAtMs、item 的 id、type 及对应类型的所有字段                                                                                                                                                                                                                                      | 对应轮次的活动卡片、活动详情和协议 JSON。外层时间用于展示，保留条目原值                 |

列表和附件、活动沿 nextCursor 读完。轮次可逐页或一次加载全部更早记录，支持取消。backwardsCursor 是反向翻页控制信息。附件所有者反查、运行中线程清单和全局分区目录不属于按当前线程读取的历史内容。

明确为空的项目保留位置并显示“当前会话没有该内容”。未返回的信息显示未知，目标或附件查询失败单独提示，未读完的轮次显示加载范围。附件和活动元数据按纯文本展示，不访问其中的地址或文件。

## 对话类型与历史可见性（Issue #86）

“对话类型”按当前线程全部已读轮次统计。仅在分页读完后对可回放类型标注“当前会话没有该内容”。切换到会话树、查找文字和选择轮次均不改变统计。未知扩展条目保留原类型和 JSON。

“重点内容”按明确的前置块、钩子及方法名计数，同一条目的官方投影与关联原文合并计数。没有匹配时不判断事件是否发生。开发者和系统指令中的 Skills 及 MCP 注入清单按包含清单的消息数单独统计。卡片显示每份清单的声明数量，展开可查看技能路径、说明和命名空间。仅将 `mcp__` 前缀计入 MCP，其余工具另列。来源标记依据路径及命名空间，不推断作者、当前可用性或是否实际执行查询。

### 可回放条目

下表每一行的查询入口相同。旧历史从 `thread/turns/list` 的完整 items 读取，分页历史按 turnId 由 `thread/items/list` 补齐。条目在会话轨迹按顺序展示，会话树节点可跳回对应卡片。每张卡片保留协议 JSON。[合成渲染测试](test/content/dialogue-types.test.js) 的 samples 以表中每个协议类型为用例键，并与生成的协议定义逐项比较。

| ThreadItem          | 轨迹卡片的可见内容                             |
| ------------------- | ---------------------------------------------- |
| userMessage         | 正文、按原顺序排列的上下文块及媒体、技能与提及 |
| hookPrompt          | 每段钩子指令原文及 hookRunId                   |
| agentMessage        | 助手正文，分组保留消息阶段                     |
| functionCallOutput  | 命名空间、函数名和结果，命令结果保持纯文本     |
| reasoning           | 可见推理摘要和内容                             |
| plan                | 计划正文                                       |
| commandExecution    | 命令、目录、退出码、输出                       |
| fileChange          | 文件路径和改动                                 |
| mcpToolCall         | 服务、工具、参数、内容、结构化结果或错误       |
| dynamicToolCall     | 命名空间、工具名、参数与有序结果               |
| collabAgentToolCall | 协作操作、发送与接收线程、指令和代理状态       |
| subAgentActivity    | 代理活动类别、线程、路径和已知模型             |
| webSearch           | 搜索词、操作与返回结果                         |
| imageView           | 图片路径                                       |
| imageGeneration     | 修订提示、文件 ID 或生成结果、失败原因与元数据 |
| sleep               | 等待时长                                       |
| enteredReviewMode   | 审查任务                                       |
| exitedReviewMode    | 审查结论                                       |
| contextCompaction   | 压缩发生位置，历史条目不提供压缩前的原文       |

清单还核对 UserInput 的 text、image、localImage、audio、localAudio、skill、mention，函数输出的字符串及 input_text、input_image、input_audio、encrypted_content，动态工具输出的 inputText、inputImage、inputAudio。媒体和加密字段只显示文本，不下载或解密。MCP result.content 是开放的 JSON 数组，按实际返回顺序展示，不假设存在有限的缺失类型集合。见[工具结果测试](test/content/markdown.test.js)。

### 原始通知与四类缺口

官方条目与本地补充分别统计。同一线程和轮次内，能够按标识唯一配对的开始和结束记录在轨迹及树中共用开始位置。卡片可分别展开、复制两端的原始 JSON，搜索结果也能定位到开始卡片。缺少标识、顺序异常或存在歧义时保留独立记录。展开会话信息查看首轮前及未匹配的本地记录，轮次内可在轨迹和树中查看补充条目。已匹配原文附在官方卡片下。本地消息按角色展示，用户和助手正文沿用安全 Markdown，注入指令、代码和混合输出保持纯文本。工具请求与结果按字段呈现，世界状态区分快照和增量，用量按输入、缓存、输出和合计展示。嵌套列表、关联标识和加密内容按需展开，可核对来源、行号和原始 JSON。仅对已加载范围计数，官方分页读完后可确认官方类型是否缺失。本地补充失败的原因仅在顶部提示，未读完、部分可读、读取失败和关闭补充均有单独提示。完整读取后，重点查询没有匹配时显示“未发现相关查询记录”，本地事件按精确名称显示“本地历史中未发现该类型记录”。

完成事件 `item_completed` 的内层条目单列统计，例如 `CommandExecution` 可作为相关证据，但不会增加 `local_shell_call` 的数量。SQLite 仅用于定位 JSONL，未实现额外对话查询。完整原始通知流没有历史回查接口。页面在“查询范围”中区分这两项限制。

以下 ResponseItem 由 `rawResponseItem/completed` 通知携带，只读历史接口无法回放原始通知。可从本地 response_item 中读取已保存的内容，未保存的通知无法恢复。类型完整性由[协议对照测试](../../integration-tests/test/dialogue-types.test.js)核验。

| 原始类型                                                                                                             | 历史中能核对的内容和限制                                                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| message、agent_message、additional_tools                                                                             | 原始角色、Codex 或 ChatGPT Desktop 注入来源、附加工具未必保留。展示 hookPrompt 和 userMessage 中实际返回的完整前置指令块，标记来自文本，不能证明发送者身份             |
| tool_search_call、tool_search_output、function_call、function_call_output、custom_tool_call、custom_tool_call_output | Skills 查询和 MCP Server 发现可能仅有原始请求或通知。展示记录下来的调用、参数、结果及技能引用。单个输出不推断请求，不用当前 skills/list 或 mcpServerStatus/list 补历史 |
| configuration_update                                                                                                 | 世界状态可能只存在于环境上下文或配置通知。按出现顺序展示已返回的 environment_context、world_state 等完整前置块。线程详情的工作目录和模型只代表查询到的快照             |
| reasoning、local_shell_call、web_search_call、image_generation_call                                                  | 以历史条目的可见投影为准，不补造原始参数、隐藏内容或调用关系                                                                                                           |
| compaction、compaction_trigger、context_compaction、other                                                            | 只展示实际回放的条目，不推断压缩触发原因或未知事件                                                                                                                     |

[官方服务隔离测试](../../integration-tests/test/app-server-readonly.test.js) 在 0.179.0 的合成旧历史中加入开发者消息、环境上下文、工具搜索请求和结果标记。thread/read（含轮次）和 thread/turns/list 均未返回这些原始标记。此结论仅针对该样本。另用[浏览器合成数据](../../scripts/browser/harness/fixtures.js)验证历史确实返回上下文、钩子和查询内容时的页面行为。[分页生命周期测试](test/session-workspace/session-detail-lifecycle-ui.test.js)覆盖取消、继续和迟到响应。

### 本地记录与页面位置

| 本地来源                          | 映射与可恢复范围                                                                                                                       | 验证                                                                                                           |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| session_meta、首轮前消息          | 会话级记录保留原角色、基础指令和可见配置。无法确定注入方时显示未知                                                                     | [合并测试](../server/test/app-server/history-compat.test.js)、[页面检查](../../scripts/browser/page-checks.js) |
| response_item                     | 上表各类按原始类型呈现。合成测试中的开发者指令、环境、工具搜索请求和结果在开启补充后均可查看。查询名称有明确证据时才计入 Skills 或 MCP | [双模式对照](../../integration-tests/test/app-server-readonly.test.js)                                         |
| event_msg                         | 已匹配的消息、命令事件附在相应卡片。其他事件按行号保留。item/started、item/completed 等实时通知只有被持久化的字段可核对                | [合并测试](../server/test/app-server/history-compat.test.js)                                                   |
| turn_context、compacted、未知记录 | 运行环境、工作目录、压缩信息或未知字段按原文展示。无法对应官方轮次的记录在会话级单列                                                   | [合并测试](../server/test/app-server/history-compat.test.js)、[页面检查](../../scripts/browser/page-checks.js) |
