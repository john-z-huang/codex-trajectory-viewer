import { expect, LocalSkip, TABLES, TOOLS } from "../config/index.js";

export const protocolCases = {
  async "initialize.instructions_and_zero_http"(ctx) {
    const instructions = ctx.client.getInstructions();
    expect(
      typeof instructions === "string" &&
        instructions.length > 0 &&
        Buffer.byteLength(instructions) <= 4096,
      "initialization_instructions",
    );
    const listed = await ctx.client.listTools();
    expect(
      TOOLS.every((name) => listed.tools.some((tool) => tool.name === name)) &&
        ctx.bridge.state.requests === 0,
      "initialization_performed_http_read",
    );
  },
  async "protocol.eight_tools_and_schemas"(ctx) {
    const { tools } = await ctx.client.listTools();
    expect(
      TOOLS.every((name) => tools.some((tool) => tool.name === name)),
      "tool_set_mismatch",
    );
    for (const tool of tools.filter((tool) => TOOLS.includes(tool.name)))
      expect(
        tool.inputSchema &&
          tool.outputSchema &&
          tool.annotations?.readOnlyHint === true &&
          tool.annotations?.destructiveHint === false &&
          tool.annotations?.openWorldHint === false,
        "tool_contract_missing",
      );
    const by = new Map(tools.map((tool) => [tool.name, tool]));
    verifySchemaBounds(by);
    verifyRevisionInstructions(by);
  },
  async "filters.invalid_input_zero_http"(ctx, index, state) {
    for (const includeTypes of [
      ["unknown-type"],
      ["userMessage"],
      Array(65).fill("user"),
      "user",
      null,
    ]) {
      const before = ctx.bridge.state.requests;
      await ctx.expectError(
        "read_rollout",
        { ...ctx.jsonArgs(state), includeTypes },
        "mcp_input_validation",
      );
      expect(
        ctx.bridge.state.requests === before,
        "invalid_filter_reached_http",
      );
    }
  },
  async "sqlite.invalid_table_zero_http"(ctx, index, state) {
    const before = ctx.bridge.state.requests;
    await ctx.expectError(
      "read_sqlite",
      {
        sessionRef: state.session.sessionRef,
        table: "invalid_table",
        revision: state.rollout.revision,
      },
      "mcp_input_validation",
    );
    expect(ctx.bridge.state.requests === before, "invalid_table_reached_http");
  },
  async "versions.stale_error_and_recovery"(ctx, index, state) {
    const revision = state.rollout.revision;
    const changed =
      revision.slice(0, -1) + (revision.endsWith("a") ? "b" : "a");
    const result = await ctx.expectError(
      "read_rollout",
      { sessionRef: state.session.sessionRef, revision: changed, line: 1 },
      "stale_revision",
    );
    const error = JSON.parse(
      result.content.find((item) => item.type === "text").text,
    ).error;
    expect(
      typeof error.recovery === "string" &&
        error.recovery.includes("get_session"),
      "stale_recovery_missing",
    );
    const refreshed = await ctx.state(index, true);
    const page = await ctx.call("read_rollout", {
      ...ctx.jsonArgs(refreshed),
      line: 1,
      limit: 1,
      maxBytes: 65536,
    });
    expect(page.lines[0]?.lineNumber === 1, "stale_refresh_failed");
  },
  async "versions.cross_source_rejected"(ctx, index, state) {
    const source = state.sqlite.find(
      (entry) => entry.available && entry.revision,
    );
    if (!source) throw new LocalSkip("sqlite_revision_unavailable");
    await ctx.expectError(
      "read_rollout",
      {
        sessionRef: state.session.sessionRef,
        revision: source.revision,
        line: 1,
      },
      "stale_revision",
    );
    await ctx.expectError(
      "read_sqlite",
      {
        sessionRef: state.session.sessionRef,
        revision: state.rollout.revision,
        table: source.table,
      },
      "stale_revision",
    );
  },
};

for (const name of [
  "read_rollout",
  "search_rollout",
  "read_sqlite",
  "search_sqlite_history",
]) {
  protocolCases[`filters.ignored_${name}`] = async (ctx, index, state) => {
    const args = name.includes("sqlite")
      ? ctx.sqlArgs(state, "thread_items")
      : ctx.jsonArgs(state);
    if (name === "search_sqlite_history") delete args.table;
    const input = {
      ...args,
      includeTypes: [],
      ...(name.startsWith("search")
        ? { q: ctx.targets[index].sessionId }
        : { maxBytes: 65536 }),
    };
    ctx.bridge.setMode("strip_filters");
    try {
      await ctx.expectError(name, input, "invalid_server_response");
    } finally {
      ctx.bridge.setMode("normal");
    }
  };
}

function verifySchemaBounds(by) {
  for (const name of [
    "list_sessions",
    "search_rollout",
    "search_sqlite_history",
  ])
    expect(
      by.get(name).inputSchema.properties.q.maxLength === 256,
      "query_bound_schema",
    );
  expect(
    by.get("list_sessions").inputSchema.properties.cwd.maxLength === 65536,
    "cwd_bound_schema",
  );
  expect(
    by.get("read_sqlite_value").inputSchema.properties.column.maxLength ===
      65536 &&
      by.get("read_sqlite_value").inputSchema.properties.revision.maxLength ===
        16384,
    "field_bound_schema",
  );
  for (const name of ["read_sqlite", "read_sqlite_value"])
    expect(
      JSON.stringify(by.get(name).inputSchema.properties.table.enum) ===
        JSON.stringify(TABLES),
      "table_enum_schema",
    );
}

function verifyRevisionInstructions(by) {
  for (const name of ["read_rollout", "search_rollout", "read_raw_line"])
    expect(
      by
        .get(name)
        .inputSchema.properties.revision.description.includes(
          "rollout.revision",
        ),
      "jsonl_revision_instructions",
    );
  for (const name of [
    "read_sqlite",
    "search_sqlite_history",
    "read_sqlite_value",
  ])
    expect(
      by
        .get(name)
        .inputSchema.properties.revision.description.includes("sqlite[]"),
      "sqlite_revision_instructions",
    );
}
