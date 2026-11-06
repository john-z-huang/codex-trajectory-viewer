// Stable names map the original mock contract to independently reported live cases.
// A case name is public metadata; source values must never become test names.
export const ORIGINAL_TESTS = [
  "SDK initialization delivers a bounded server workflow without requiring an HTTP read",
  "filtered tools reject a server that silently ignores filters, and invalid types never reach HTTP",
  "SDK stdio lists and calls all eight read-only tools against synthetic HTTP fixtures",
  "stale revisions become actionable isError results and natural IDs must resolve uniquely",
  "HTTP client rejects remote, credentialed, and path-bearing base URLs",
  "redirects are rejected, HTTP budget errors retain their code, and body-read timeouts/cancellation are classified",
  "POST body size is checked locally before any HTTP request",
  "HTTP reads use a finite concurrency limit and bounded queue",
  "small byte budgets never return zero-progress UTF-8 chunks and BLOB previews stay canonical base64",
];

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
