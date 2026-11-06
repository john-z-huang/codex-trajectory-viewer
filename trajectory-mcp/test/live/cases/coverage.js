// Stable names map the original mock contract to independently reported live cases.
// A case name is public metadata; source values must never become test names.
export const ORIGINAL_TESTS = [
  "SDK 初始化无需 HTTP 读取即可提供受预算限制的服务操作流程",
  "筛选工具拒绝静默忽略条件的服务，非法类型不发送 HTTP 请求",
  "SDK stdio 通过合成 HTTP 来源列出并调用八个只读工具",
  "过期版本返回可恢复的 isError，自然 ID 必须唯一解析",
  "HTTP 客户端拒绝远程、带凭据或包含路径的基础 URL",
  "拒绝重定向并保留预算错误码，正确分类正文超时和取消",
  "POST 正文在发出任何 HTTP 请求前检查本机大小上限",
  "HTTP 读取使用有限并发上限和有界等待队列",
  "小预算不得返回零进度 UTF-8 分块，BLOB 预览保持规范 base64",
];

const CASE_DESCRIPTIONS = {
  "initialize.instructions_and_zero_http":
    "初始化提供有界操作说明，且不发送 HTTP 读取",
  "filters.invalid_input_zero_http": "非法筛选参数在发送 HTTP 前被拒绝",
  "filters.ignored_read_rollout": "read_rollout 拒绝服务端忽略筛选条件的响应",
  "filters.ignored_search_rollout":
    "search_rollout 拒绝服务端忽略筛选条件的响应",
  "filters.ignored_read_sqlite": "read_sqlite 拒绝服务端忽略筛选条件的响应",
  "filters.ignored_search_sqlite_history":
    "search_sqlite_history 拒绝服务端忽略筛选条件的响应",
  "protocol.eight_tools_and_schemas": "八个只读工具均提供有效输入与输出 schema",
  "transport.get_and_post_query": "短查询走 GET，长查询通过 POST 保留完整参数",
  "identity.natural_and_opaque_reference":
    "自然 ID 与不透明引用解析到相同会话身份",
  "identity.subagent_parent": "子代理目标的父会话关联与配置一致",
  "rollout.page_continuation_and_filters":
    "rollout 筛选分页保持物理行位置并正确续读",
  "rollout.keyed_event_projection": "keyed 事件投影保留原事件身份与定位信息",
  "rollout.discriminator_event_projection":
    "discriminator 事件投影保留原事件身份与定位信息",
  "rollout.malformed_line_preserved": "损坏 JSON 行仍可读取且保留物理位置",
  "rollout.empty_line_preserved": "空物理行仍可读取且不会被丢弃",
  "rollout.budget_reduction_and_omission":
    "预算缩减仅省略预览，仍保留类型与续读位置",
  "rollout.literal_search_and_eof": "字面搜索按原始行命中，并在 EOF 停止",
  "rollout.full_raw_reconstruction": "原始行按连续字节偏移重建完整内容",
  "rollout.multibyte_chunk_boundaries": "多字节 UTF-8 原文分块不切断字符边界",
  "sqlite.rows_threads": "threads 分页返回所属会话的行和字段引用",
  "sqlite.rows_thread_turns": "thread_turns 分页返回所属会话的行和字段引用",
  "sqlite.rows_thread_items": "thread_items 分页返回所属会话的行和字段引用",
  "sqlite.rows_thread_goals": "thread_goals 分页返回所属会话的行和字段引用",
  "sqlite.split_fields_merge": "SQLite 字段跨页拆分后可按行引用完整合并",
  "sqlite.history_search_direct_read":
    "SQLite 历史搜索提供可直接读取命中行的游标",
  "sqlite.full_text_reconstruction": "SQLite 文本字段按源字节偏移重建完整正文",
  "sqlite.blob_reconstruction": "SQLite BLOB 分块解码后可重建原始字节",
  "sqlite.long_column_post": "真实长列名通过 POST 传递且不截断",
  "sqlite.invalid_table_zero_http": "非法 SQLite 表在发送 HTTP 前被拒绝",
  "versions.stale_error_and_recovery":
    "过期版本返回明确错误和刷新版本的恢复指引",
  "versions.cross_source_rejected": "JSONL 与 SQLite 版本不可跨来源混用",
  "identity.missing_natural_id": "不存在的自然 ID 返回 not_found",
  "identity.duplicate_natural_id": "重复自然 ID 返回歧义错误及候选引用",
  "transport.base_url_rejections":
    "本机 URL 校验拒绝远程、带凭据或包含路径的地址",
  "fault.redirect_rejected": "重定向故障被拒绝，客户端不跟随其他来源",
  "transport.real_budget_error_code":
    "真实超预算响应保留 budget_too_small 错误码",
  "fault.body_timeout": "正文传输持续不完整时返回超时分类",
  "fault.body_cancellation": "取消正文传输后返回取消分类且停止读取",
  "transport.post_body_bound_zero_http": "过大的 POST 正文在发送 HTTP 前被拒绝",
  "fault.finite_concurrency_and_queue": "传输故障期间仍遵守并发上限和有界队列",
  "budget.raw_forward_progress": "最小原文预算仍推进偏移，否则返回预算错误",
  "budget.sqlite_forward_progress":
    "最小 SQLite 字段预算仍推进偏移，否则返回预算错误",
  "budget.blob_preview_canonical": "小预算 BLOB 预览保持规范 base64 前缀",
  "budget.long_reference_boundary":
    "长来源引用在小预算边界仍保留可用定位或明确预算错误",
};

const item = (
  id,
  original,
  scope,
  mode = "real_backend",
  prerequisite = null,
) => ({
  id,
  original,
  scope,
  mode,
  prerequisite,
  description: CASE_DESCRIPTIONS[id],
});

export const LIVE_CASES = [
  item("initialize.instructions_and_zero_http", 0, "global"),
  item("filters.invalid_input_zero_http", 1, "target"),
  ...[
    "read_rollout",
    "search_rollout",
    "read_sqlite",
    "search_sqlite_history",
  ].map((tool) =>
    item(
      `filters.ignored_${tool}`,
      1,
      "target",
      "fault_injection",
      tool.includes("sqlite") ? "available_thread_items" : null,
    ),
  ),
  item("protocol.eight_tools_and_schemas", 2, "global"),
  item("transport.get_and_post_query", 2, "target"),
  item("identity.natural_and_opaque_reference", 2, "target"),
  item(
    "identity.subagent_parent",
    2,
    "target",
    "real_backend",
    "subagent_target",
  ),
  item("rollout.page_continuation_and_filters", 2, "target"),
  item(
    "rollout.keyed_event_projection",
    2,
    "target",
    "real_backend",
    "keyed_event_in_bounded_sample",
  ),
  item(
    "rollout.discriminator_event_projection",
    2,
    "target",
    "real_backend",
    "discriminator_event_in_bounded_sample",
  ),
  item(
    "rollout.malformed_line_preserved",
    2,
    "target",
    "real_backend",
    "malformed_line_in_bounded_sample",
  ),
  item(
    "rollout.empty_line_preserved",
    2,
    "target",
    "real_backend",
    "empty_line_in_bounded_sample",
  ),
  item(
    "rollout.budget_reduction_and_omission",
    2,
    "target",
    "real_backend",
    "budget_reduced_page_in_bounded_sample",
  ),
  item("rollout.literal_search_and_eof", 2, "target"),
  item("rollout.full_raw_reconstruction", 2, "target"),
  item(
    "rollout.multibyte_chunk_boundaries",
    2,
    "target",
    "real_backend",
    "multibyte_line_in_bounded_sample",
  ),
  ...["threads", "thread_turns", "thread_items", "thread_goals"].map((table) =>
    item(
      `sqlite.rows_${table}`,
      2,
      "target",
      "real_backend",
      "available_sqlite_table",
    ),
  ),
  item(
    "sqlite.split_fields_merge",
    2,
    "target",
    "real_backend",
    "split_fields_page_at_supported_budget",
  ),
  item(
    "sqlite.history_search_direct_read",
    2,
    "target",
    "real_backend",
    "nonempty_text_history",
  ),
  item(
    "sqlite.full_text_reconstruction",
    2,
    "target",
    "real_backend",
    "bounded_text_field",
  ),
  item(
    "sqlite.blob_reconstruction",
    2,
    "target",
    "real_backend",
    "bounded_blob_field_in_sample",
  ),
  item(
    "sqlite.long_column_post",
    2,
    "target",
    "real_backend",
    "long_column_in_real_schema",
  ),
  item("sqlite.invalid_table_zero_http", 2, "target"),
  item("versions.stale_error_and_recovery", 3, "target"),
  item(
    "versions.cross_source_rejected",
    3,
    "target",
    "real_backend",
    "available_sqlite_revision",
  ),
  item("identity.missing_natural_id", 3, "global"),
  item(
    "identity.duplicate_natural_id",
    3,
    "target",
    "real_backend",
    "duplicate_target_natural_id",
  ),
  item("transport.base_url_rejections", 4, "global", "local_validation"),
  item("fault.redirect_rejected", 5, "global", "fault_injection"),
  item(
    "transport.real_budget_error_code",
    5,
    "target",
    "real_backend",
    "real_response_exceeds_minimum_budget",
  ),
  item("fault.body_timeout", 5, "global", "fault_injection"),
  item("fault.body_cancellation", 5, "global", "fault_injection"),
  item("transport.post_body_bound_zero_http", 6, "target", "local_validation"),
  item("fault.finite_concurrency_and_queue", 7, "global", "fault_injection"),
  item("budget.raw_forward_progress", 8, "target"),
  item(
    "budget.sqlite_forward_progress",
    8,
    "target",
    "real_backend",
    "bounded_text_field",
  ),
  item(
    "budget.blob_preview_canonical",
    8,
    "target",
    "real_backend",
    "blob_field_in_real_sample",
  ),
  item(
    "budget.long_reference_boundary",
    8,
    "target",
    "real_backend",
    "naturally_long_reference",
  ),
];

export function expectedCoverage(targetCount) {
  const labels = Array.from({ length: targetCount }, (_, index) =>
    index ? `subagent-${index}` : "root",
  );
  return LIVE_CASES.flatMap((entry) =>
    (entry.scope === "global" ? ["all"] : labels).map((target) => ({
      case: entry.id,
      target,
      original: entry.original + 1,
      mode: entry.mode,
      prerequisite: entry.prerequisite,
    })),
  );
}

export function originalTestTitles(source) {
  return [...source.matchAll(/^test\("((?:[^"\\]|\\.)*)"\s*,/gm)].map((match) =>
    JSON.parse(`"${match[1]}"`),
  );
}
