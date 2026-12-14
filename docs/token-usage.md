# 聚合轨迹的 Token 统计口径

统计反映当前已加载、能核对到来源的逻辑用量。它不能换算为订阅额度、费用、推理时长或硬件计算量。仍在运行、缺页、确认不了归属或来源版本失效时，读数只代表当前样本，也不承诺是完整用量的下界。

## 怎样读数字

| 字段                      | 含义与处理                                                         |
| ------------------------- | ------------------------------------------------------------------ |
| `input_tokens`            | 输入，已包含缓存输入                                               |
| `cached_input_tokens`     | 缓存输入，是输入的子项                                             |
| `output_tokens`           | 输出，已包含推理输出                                               |
| `reasoning_output_tokens` | 推理输出，是输出的子项                                             |
| `total_tokens`            | 来源报告的总量。输入、输出与总量同时存在时，要求输入加输出等于总量 |

例如输入 100、缓存输入 60、输出 20、推理输出 8 时，总量为 120。不会再加上 60 和 8。只接受非负安全整数。明确记录的零保留为零。字段缺失不会用其他字段倒推。某个分项只要有一个已计入样本缺失，或其和超出安全整数范围，该项合计就显示未知。子项超过对应父项、总量矛盾或含非法数字的样本不计入合计。

## 来源与范围

1. **优先采用有身份的响应。** JSONL 的 `token_usage_record.usage` 对应一次有用量记录的响应，未完成的响应也可能产生用量。线程 ID 必须与轨迹所属线程一致。同线程的 `response_id` 在整个已加载版本内只统计一次，保留最早记录作为定位点。同一响应的轮次或用量互相矛盾时取消该响应的计入。缺省 `root_turn_id` 或 `session_id` 不构成冲突，但同一响应出现两个不同的明确根轮次或会话 ID 时，所有相关记录都标为冲突。不同线程可以有相同的本地 ID。复制自其他线程的记录以及缺少明确线程或响应 ID 的记录不计入。
2. **累计值单独展示。** `turn_token_usage` 与 `thread_token_usage` 分别累积轮次和线程用量，不与响应量相加。同一条响应内，已知分项应满足单次用量 ≤ 轮次累计 ≤ 线程累计。若数值矛盾，保留证据并排除该条的响应和快照。此约束不跨记录使用。每个线程按 JSONL 原始行号，分别选取筛选命中的最后一条有效 `thread_token_usage` 与 `token_count.info.total_token_usage` 快照。即使只选中一个轮次，快照仍属于整个线程，不能分摊到该轮、单次委派或所选时间段。SQLite `threads.tokens_used` 可由 `token_count` 投影而来，仅在来源元数据中核对。
3. **旧版记录只在能交叉验证时取差值。** 同一线程已有明确归属的响应记录时，所有 `token_count` 只作快照。否则，仅当相邻累计快照来自同一来源版本、同一逻辑轮次、同一根轮次与委派片段、同一上下文窗口，并且各字段差值都与当前 `last_token_usage` 相符，才把本次增量计为一个样本。增量需有输入、输出和正总量，缓存和推理字段可在三组数据中同时缺省。单独的 `last_token_usage` 不足以确认消费，额度变化可重复发布同一快照，本地上下文重估也会改变它。
4. **切换、恢复和重置。** 首个快照只作基线。轮次开始或结束、重新记录轮次上下文（即使模型相同）、出现会话元数据、配置或线程设置变更（`thread_settings_applied`）、回滚（`thread_rolled_back`）、压缩（`compacted` 或 `context_compacted`）、预览截断、损坏行时中断差分。若出现模型切换或改道（`model_reroute`）也中断。新的设置无法证明某条响应实际采用的模型。计数回退、差值无法对账时保留快照，以下一对可核实记录重新判断。已观察过的相同累计值不重复计入。
5. **继承与复制。** 子代理，或发现继承标记后，缺少本线程标识的累计记录仅展示快照。继承标记包括 `forked_from_id`、`parent_thread_id`、`history_base`、`forked_from_ordinal_exclusive`、`subagent_history_start_ordinal` 及与所在轨迹线程不同的 `session_meta.id`。父线程标识也可来自 `source.sub_agent.thread_spawn.parent_thread_id`，兼容 `subagent` 和 `subAgent` 两种拼写。这些字段不能单独证明哪一笔用量属于子线程。仍可按第一条规则计入有明确本线程身份的响应。压缩检查点内嵌的旧响应记录不作为新响应。

响应中的 `session_id` 是根线程和后代共享的标识。入口已确认为根会话时，明确标注其他会话的记录既不计入响应增量，也不作为当前线程的累计快照。直接打开子代理或无法确认根会话时，不把入口线程 ID 当作会话标识。同一线程的已加载 JSONL 证据包含不同版本时，暂停该线程的统计，其他线程和 SQLite 的版本不参与这项检查。

例如同一轮次的连续累计总量为 100、130、130、12，第二条最近用量为 30，各分项也能对账。本段只能确认 30。首条是基线，第三条是重复投影，最后一条发生计数回退。最新快照仍可显示 12。

## 筛选与证据

先在完整的已加载模型里校验与去重，再按筛选命中的活动统计。时间范围选择的是记录落点，不按持续时间比例切分用量。差分样本使用后一条快照作为落点，前一条仅提供核对基线。增量样本数包含独立响应与经差值验证的样本。快照、重复记录和无法核实的记录保留可追溯的聚合活动 ID，可通过活动证据查看来源、行号、版本和原文。后续分页补齐或手动刷新可能改变结论。不同线程与数据库的版本彼此独立。

## 语义核对依据

本次核对本地 Codex 源码版本 `c7005a3d84c3f5ede86f7131c9621ebf1537259a`。下列路径相对其 `codex-rs/` 目录。

| 位置                                                                                                                   | 确认的行为                                       |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `protocol/src/protocol.rs` 中的 `TokenUsageRecord`、`TokenUsageInfo` 和 `TokenUsage::add_assign`                       | 单响应结构、累计更新、上下文窗口填充值           |
| `codex-api/src/sse/responses.rs` 中的 `From<ResponseCompletedUsage>`                                                   | 缓存、推理字段分别来自输入、输出的明细           |
| `core/src/state/session.rs` 中的 `record_token_usage`                                                                  | 每次响应更新轮次及线程累计                       |
| `core/src/session/session.rs` 中的 `session_id` 与 `core/src/session/mod.rs` 中的 `record_response_token_usage`        | 根线程与子线程共享的会话标识写入独立响应         |
| `core/src/session/mod.rs` 中的 `last_token_usage_record_from_rollout`、`record_token_usage_info`、`update_rate_limits` | 恢复检查点、累计与最近用量可能分开更新、重复发布 |
| `core/src/agent/history.rs` 中的 `keep_forked_rollout_item`                                                            | 子代理继承上下文时过滤响应计数记录               |
| `core/src/session/mod.rs` 中的 `record_incomplete_response_usage`                                                      | 未完成的响应可单独记账                           |
| `rollout/src/policy.rs` 中的 `persisted_event_msg`                                                                     | 线程设置、回滚与旧版压缩事件的持久化范围         |
| `protocol/src/protocol.rs` 中的 `SessionMeta` 和 `rollout/src/list.rs` 中的 `saw_session_meta` 判断                    | 继承的历史前缀、分叉边界和复制的会话元数据       |
| `state/src/extract.rs` 中的 `apply_event_msg`                                                                          | 线程元数据从累计 Token 事件投影                  |

实现见[字段投影](../trajectory-web/src/lib/trajectory/token-fields.ts)、[索引与差分](../trajectory-web/src/lib/trajectory/analysis/token-index.ts)、[按范围统计](../trajectory-web/src/lib/trajectory/analysis/token-usage.ts)和[合成回归用例](../trajectory-web/test/trajectory/token-usage.test.js)。
