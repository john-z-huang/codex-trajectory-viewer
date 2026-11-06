import { LIMITS } from "./context.js";
import { expect, expectBudgetFailure, LocalSkip, TABLES } from "./safety.js";

function parsedLine(line) {
  if (typeof line.raw !== "string") return null;
  try {
    return JSON.parse(line.raw);
  } catch {
    return null;
  }
}

function eventIdentity(record, eventType) {
  const payload = record.payload ?? {},
    nested = payload[eventType] ?? {};
  return {
    turn:
      record.turn_id ??
      record.turnId ??
      payload.turn_id ??
      payload.turnId ??
      nested.turn_id ??
      nested.turnId,
    call:
      record.call_id ??
      record.callId ??
      record.tool_call_id ??
      payload.call_id ??
      payload.callId ??
      nested.call_id ??
      nested.callId ??
      nested.tool_call_id,
  };
}

function canonicalPreview(field, bytes) {
  if (field.type === "blob") {
    expect(
      field.encoding === "base64" &&
        Buffer.from(field.value, "base64").toString("base64") === field.value,
      "blob_preview_not_canonical",
    );
    expect(
      bytes
        .subarray(0, Buffer.from(field.value, "base64").length)
        .equals(Buffer.from(field.value, "base64")),
      "blob_preview_not_prefix",
    );
  } else if (typeof field.value === "string")
    expect(
      bytes.toString("utf8").startsWith(field.value),
      "text_preview_not_prefix",
    );
}

async function reconstruction(ctx, index, state, type) {
  const selected = await ctx.selectedField(index, state, type);
  const args = ctx.sqlArgs(state, selected.table);
  const first = await ctx.readValue(args, selected.row, selected.field, 65536);
  const second = await ctx.readValue(args, selected.row, selected.field, 8192);
  expect(
    first.bytes.equals(second.bytes),
    "value_chunk_reconstruction_mismatch",
  );
  canonicalPreview(selected.field, second.bytes);
  return selected;
}

export const recordCases = {
  async "rollout.page_continuation_and_filters"(ctx, index, state) {
    const args = ctx.jsonArgs(state);
    const first = await ctx.call("read_rollout", {
      ...args,
      line: 1,
      limit: 4,
      maxBytes: 65536,
    });
    expect(
      first.lines.length > 0 && first.lines[0].lineNumber === 1,
      "first_physical_line_missing",
    );
    expect(
      first.lines.every(
        (line, i) =>
          line.rawAvailable &&
          line.rawRef.lineNumber === line.lineNumber &&
          line.rawRef.offset === 0 &&
          (!i || line.lineNumber === first.lines[i - 1].lineNumber + 1),
      ),
      "physical_line_order",
    );
    expect(
      first.nextLine === null || first.nextLine === first.endLine + 1,
      "next_line_mismatch",
    );
    if (first.nextLine !== null) {
      const next = await ctx.call("read_rollout", {
        ...args,
        line: first.nextLine,
        limit: 4,
        maxBytes: 65536,
      });
      expect(
        next.lines[0]?.lineNumber === first.nextLine,
        "continuation_repeated_or_skipped_line",
      );
    }
    let filtered = await ctx.call("read_rollout", {
      ...args,
      includeTypes: [],
      line: 1,
      limit: 4,
      maxBytes: 65536,
    });
    expect(
      filtered.lines.length === 0 && filtered.filters && filtered.scan,
      "empty_include_filter_ignored",
    );
    if (filtered.nextLine !== null) {
      const start = filtered.nextLine;
      filtered = await ctx.call("read_rollout", {
        ...args,
        includeTypes: [],
        line: start,
        limit: 4,
        maxBytes: 65536,
      });
      expect(
        filtered.lines.length === 0 &&
          (filtered.nextLine === null || filtered.nextLine > start),
        "empty_filtered_page_did_not_continue",
      );
    }
    const excluded = await ctx.call("read_rollout", {
      ...args,
      includeTypes: ["metadata", "user"],
      excludeTypes: ["metadata"],
      line: 1,
      limit: 4,
      maxBytes: 65536,
    });
    expect(
      excluded.lines.every((line) => line.filterType?.startsWith("user/")),
      "exclude_did_not_win",
    );
  },
  async "rollout.keyed_event_projection"(ctx, index, state) {
    const { lines } = await ctx.catalog(index, state);
    const metadataKeys = new Set([
      "turn_id",
      "turnId",
      "call_id",
      "callId",
      "thread_id",
      "threadId",
      "id",
    ]);
    for (const line of lines) {
      const record = parsedLine(line);
      if (
        record?.type !== "event_msg" ||
        !record.payload ||
        record.payload.type
      )
        continue;
      const eventType = Object.keys(record.payload).find(
        (key) => !metadataKeys.has(key),
      );
      const ids = eventIdentity(record, eventType);
      if (ids.turn == null || ids.call == null) continue;
      expect(
        line.kind === "event" &&
          line.eventType === eventType &&
          line.turnId === ids.turn &&
          line.callId === ids.call,
        "keyed_projection_mismatch",
      );
      return;
    }
    throw new LocalSkip("keyed_event_with_ids_not_observed_within_sample");
  },
  async "rollout.discriminator_event_projection"(ctx, index, state) {
    for (const line of (await ctx.catalog(index, state)).lines) {
      const record = parsedLine(line);
      if (typeof record?.payload?.type !== "string") continue;
      const ids = eventIdentity(record, record.payload.type);
      if (ids.turn == null || ids.call == null) continue;
      expect(
        line.kind === "event" &&
          line.eventType === record.payload.type &&
          line.turnId === ids.turn &&
          line.callId === ids.call,
        "discriminator_projection_mismatch",
      );
      return;
    }
    throw new LocalSkip("discriminator_with_ids_not_observed_within_sample");
  },
  async "rollout.malformed_line_preserved"(ctx, index, state) {
    const line = (await ctx.catalog(index, state)).lines.find(
      (entry) => entry.kind === "malformed_json",
    );
    if (!line) throw new LocalSkip("malformed_line_not_observed_within_sample");
    expect(
      typeof line.parseError === "string" && line.rawAvailable,
      "malformed_locator_missing",
    );
    const raw = await ctx.readRaw(state, line.rawRef.lineNumber);
    expect(raw.bytes.toString("utf8") === line.raw, "malformed_raw_mismatch");
  },
  async "rollout.empty_line_preserved"(ctx, index, state) {
    const line = (await ctx.catalog(index, state)).lines.find(
      (entry) => entry.kind === "empty_line",
    );
    if (!line) throw new LocalSkip("empty_line_not_observed_within_sample");
    const raw = await ctx.readRaw(state, line.lineNumber);
    expect(
      raw.bytes.length === 0 && line.byteLength === 0,
      "empty_line_changed",
    );
  },
  async "rollout.budget_reduction_and_omission"(ctx, index, state) {
    const args = {
      ...ctx.jsonArgs(state),
      line: 1,
      limit: 32,
      maxBytes: 16384,
    };
    const page = await ctx.call("read_rollout", args);
    expect(
      page.requestedLimit === 32 && page.lines.length <= 32,
      "requested_limit_lost",
    );
    if (
      !page.limitReducedForMcpBudget ||
      !page.lines.some((line) => line.rawOmittedForMcpBudget)
    )
      throw new LocalSkip("budget_reduction_and_omission_not_observed");
    expect(
      page.lines.length > 0 &&
        page.pageSize < 32 &&
        page.lines.every((line) => line.rawRef?.lineNumber === line.lineNumber),
      "budget_reduction_lost_locator",
    );
    if (page.nextLine !== null) {
      expect(
        page.nextLine === page.endLine + 1,
        "budget_continuation_mismatch",
      );
      const next = await ctx.call("read_rollout", {
        ...args,
        line: page.nextLine,
      });
      expect(
        next.lines[0]?.lineNumber === page.nextLine,
        "budget_continuation_skipped_line",
      );
    }
  },
  async "rollout.literal_search_and_eof"(ctx, index, state) {
    const args = { ...ctx.jsonArgs(state), q: ctx.targets[index].sessionId };
    const found = await ctx.call("search_rollout", {
      ...args,
      afterLine: 0,
    });
    expect(found.lineNumber === 1, "metadata_search_not_found");
    const page = await ctx.call("read_rollout", {
      ...ctx.jsonArgs(state),
      line: found.lineNumber,
      limit: 1,
      maxBytes: 65536,
    });
    expect(
      page.lines[0]?.lineNumber === found.lineNumber,
      "search_hit_not_readable",
    );
    const leaf = page.lines[0].filterType;
    expect(typeof leaf === "string" && leaf.length > 0, "search_leaf_missing");
    const filtered = await ctx.call("search_rollout", {
      ...args,
      afterLine: 0,
      includeTypes: [leaf],
    });
    expect(
      filtered.lineNumber === 1 && filtered.filterType === leaf,
      "metadata_leaf_search_not_found",
    );
    const exhausted = await ctx.call("search_rollout", {
      ...args,
      afterLine: state.rollout.totalLines,
    });
    expect(
      exhausted.lineNumber === null && exhausted.done === true,
      "search_wrapped_at_eof",
    );
    let empty = await ctx.call("search_rollout", {
      ...args,
      includeTypes: [],
      afterLine: 0,
    });
    expect(empty.lineNumber === null, "empty_search_filter_ignored");
    if (!empty.done) {
      const afterLine = empty.nextAfterLine;
      expect(afterLine > 0, "search_scan_did_not_progress");
      empty = await ctx.call("search_rollout", {
        ...args,
        includeTypes: [],
        afterLine,
      });
      expect(
        empty.done || empty.nextAfterLine > afterLine,
        "search_empty_continuation_stalled",
      );
    }
  },
  async "rollout.full_raw_reconstruction"(ctx, index, state) {
    const candidates = (await ctx.catalog(index, state)).lines
      .filter((line) => line.byteLength <= LIMITS.valueBytes)
      .sort((a, b) => b.byteLength - a.byteLength);
    if (!candidates.length)
      throw new LocalSkip("bounded_raw_line_not_observed");
    const line = candidates[0];
    const first = await ctx.readRaw(state, line.lineNumber, 65536);
    const second = await ctx.readRaw(state, line.lineNumber, 8192);
    expect(
      first.bytes.equals(second.bytes) &&
        second.bytes.length === line.byteLength,
      "raw_reconstruction_mismatch",
    );
    if (line.raw !== undefined && !line.rawOmittedForMcpBudget)
      expect(second.bytes.toString("utf8") === line.raw, "page_raw_mismatch");
  },
  async "rollout.multibyte_chunk_boundaries"(ctx, index, state) {
    const line = (await ctx.catalog(index, state)).lines.find(
      (entry) =>
        typeof entry.raw === "string" &&
        [...entry.raw].some((character) => character.codePointAt(0) > 127) &&
        entry.byteLength <= LIMITS.valueBytes &&
        entry.byteLength > 2048,
    );
    if (!line)
      throw new LocalSkip("multibyte_chunked_line_not_observed_within_sample");
    const bytes = await ctx.readRaw(state, line.lineNumber, 4096);
    expect(
      bytes.chunks > 1 && bytes.bytes.toString("utf8") === line.raw,
      "multibyte_boundary_corrupted",
    );
  },
  async "sqlite.split_fields_merge"(ctx, index, state) {
    const args = ctx.sqlArgs(state, "thread_items");
    let first;
    for (const maxBytes of [2048, 4096, 8192]) {
      const result = await ctx.rawCall("read_sqlite", {
        ...args,
        limit: 1,
        maxBytes,
      });
      if (result.isError) {
        expectBudgetFailure(result);
        continue;
      }
      if (result.structuredContent.rows[0]?.fieldsComplete === false) {
        first = { page: result.structuredContent, maxBytes };
        break;
      }
    }
    if (!first)
      throw new LocalSkip("split_fields_not_observed_at_supported_budgets");
    const row = first.page.rows[0];
    const names = new Set(row.fields.map((field) => field.name));
    let cursor = first.page.nextCursor,
      completed = false;
    for (let attempt = 0; attempt < LIMITS.pages && cursor; attempt++) {
      const next = await ctx.call("read_sqlite", {
        ...args,
        cursor,
        limit: 1,
        maxBytes: 65536,
      });
      const part = next.rows[0];
      expect(
        part?.rowIndex === row.rowIndex && part.rowRef === row.rowRef,
        "partial_row_not_continued",
      );
      for (const field of part.fields) {
        expect(!names.has(field.name), "duplicate_partial_field");
        names.add(field.name);
      }
      if (part.fieldsComplete) {
        completed = true;
        break;
      }
      expect(
        next.nextCursor && next.nextCursor !== cursor,
        "partial_field_cursor_stalled",
      );
      cursor = next.nextCursor;
    }
    if (!completed) throw new LocalSkip("partial_field_merge_page_limit");
    const full = (await ctx.tableRows(index, state)).find(
      (candidate) => candidate.rowIndex === row.rowIndex,
    );
    expect(
      full &&
        JSON.stringify([...names].sort()) ===
          JSON.stringify(full.fields.map((field) => field.name).sort()),
      "partial_fields_lost",
    );
  },
  async "sqlite.history_search_direct_read"(ctx, index, state) {
    const args = ctx.sqlArgs(state, "thread_items");
    const rows = await ctx.tableRows(index, state);
    const row = rows.find((candidate) =>
      candidate.fields.some(
        (field) =>
          field.type === "text" &&
          typeof field.value === "string" &&
          field.value.length,
      ),
    );
    if (!row) throw new LocalSkip("text_history_not_observed_within_sample");
    const field = row.fields.find(
      (candidate) =>
        candidate.type === "text" &&
        typeof candidate.value === "string" &&
        candidate.value.length,
    );
    const q = [...field.value].slice(0, 64).join("");
    const filters = { includeTypes: [row.filterType] };
    const searchArgs = {
      sessionRef: args.sessionRef,
      revision: args.revision,
      q,
    };
    for (const selectedFilters of [{}, filters]) {
      const found = await ctx.call("search_sqlite_history", {
        ...searchArgs,
        ...selectedFilters,
        afterIndex: Math.max(0, row.rowIndex - 1),
      });
      expect(
        found.rowIndex === row.rowIndex && typeof found.readCursor === "string",
        "history_match_locator",
      );
      const direct = await ctx.call("read_sqlite", {
        ...args,
        ...selectedFilters,
        cursor: found.readCursor,
        limit: 1,
        maxBytes: 65536,
      });
      expect(
        direct.rows[0]?.rowIndex === found.rowIndex,
        "history_direct_read_mismatch",
      );
      if (selectedFilters.includeTypes)
        await ctx.expectError(
          "read_sqlite",
          {
            ...args,
            cursor: found.readCursor,
            includeTypes: [],
            maxBytes: 65536,
          },
          "invalid_cursor",
        );
    }
    const source = state.sqlite.find((entry) => entry.table === "thread_items");
    const exhausted = await ctx.call("search_sqlite_history", {
      ...searchArgs,
      afterIndex: source.totalRows,
    });
    expect(
      exhausted.rowIndex === null && exhausted.done,
      "history_search_wrapped",
    );
    const empty = await ctx.call("read_sqlite", {
      ...args,
      includeTypes: [],
      maxBytes: 65536,
    });
    expect(empty.rows.length === 0, "sqlite_empty_filter_ignored");
    if (empty.nextCursor) {
      const next = await ctx.call("read_sqlite", {
        ...args,
        includeTypes: [],
        cursor: empty.nextCursor,
        maxBytes: 65536,
      });
      expect(
        next.rows.length === 0 && next.nextCursor !== empty.nextCursor,
        "sqlite_empty_filter_stalled",
      );
    }
  },
  async "sqlite.full_text_reconstruction"(ctx, index, state) {
    await reconstruction(ctx, index, state, "text");
  },
  async "sqlite.blob_reconstruction"(ctx, index, state) {
    await reconstruction(ctx, index, state, "blob");
  },
  async "sqlite.long_column_post"(ctx, index, state) {
    for (const table of TABLES) {
      if (
        !state.sqlite.some(
          (source) => source.table === table && source.available,
        )
      )
        continue;
      for (const row of await ctx.tableRows(index, state, table))
        for (const field of row.fields) {
          if (encodeURIComponent(field.name).length < 8192) continue;
          await ctx.call("read_sqlite_value", {
            ...ctx.sqlArgs(state, table),
            rowRef: row.rowRef,
            column: field.name,
            offset: 0,
            maxBytes: 65536,
          });
          const request = ctx.bridge.state.lastRequest;
          expect(
            request.method === "POST" &&
              request.post &&
              JSON.stringify(request.bodyKeys) === '["params","sessionRef"]',
            "long_column_not_posted",
          );
          return;
        }
    }
    throw new LocalSkip("long_column_not_observed_in_real_schema_sample");
  },
  async "budget.raw_forward_progress"(ctx, index, state) {
    const sampled = (await ctx.catalog(index, state)).lines;
    const line = [...sampled].sort(
      (left, right) => right.byteLength - left.byteLength,
    )[0];
    const result = await ctx.rawCall("read_raw_line", {
      ...ctx.jsonArgs(state),
      line: line?.lineNumber ?? 1,
      offset: 0,
      maxBytes: 2048,
    });
    expect(
      Buffer.byteLength(JSON.stringify(result)) <= 2048,
      "small_raw_result_over_budget",
    );
    if (result.isError) {
      expectBudgetFailure(result);
      return;
    }
    const value = result.structuredContent;
    expect(
      value.done
        ? value.nextOffset === value.byteLength
        : value.raw.length > 0 && value.nextOffset > value.offset,
      "small_raw_zero_progress",
    );
    expect(
      value.nextOffset - value.offset === Buffer.byteLength(value.raw),
      "small_raw_byte_offset",
    );
  },
  async "budget.sqlite_forward_progress"(ctx, index, state) {
    const { row, field, table } = await ctx.selectedField(index, state, "text");
    const result = await ctx.rawCall("read_sqlite_value", {
      ...ctx.sqlArgs(state, table),
      rowRef: row.rowRef,
      column: field.name,
      offset: 0,
      maxBytes: 2048,
    });
    expect(
      Buffer.byteLength(JSON.stringify(result)) <= 2048,
      "small_value_result_over_budget",
    );
    if (result.isError) {
      expectBudgetFailure(result);
      return;
    }
    const value = result.structuredContent;
    expect(
      value.done
        ? value.nextOffset === value.byteLength
        : value.chunk.length > 0 && value.nextOffset > value.offset,
      "small_value_zero_progress",
    );
    expect(
      value.nextOffset - value.offset === Buffer.byteLength(value.chunk),
      "small_value_byte_offset",
    );
  },
  async "budget.blob_preview_canonical"(ctx, index, state) {
    const selected = await ctx.selectedField(index, state, "blob", {
      nonempty: true,
    });
    const args = ctx.sqlArgs(state, selected.table);
    let cursor;
    const seen = new Set();
    for (let page = 0; page < LIMITS.pages; page++) {
      const result = await ctx.rawCall("read_sqlite", {
        ...args,
        cursor,
        limit: 1,
        maxBytes: 2048,
      });
      expect(
        Buffer.byteLength(JSON.stringify(result)) <= 2048,
        "blob_preview_result_over_budget",
      );
      if (result.isError) {
        expectBudgetFailure(result);
        throw new LocalSkip("blob_preview_minimum_budget_unavailable");
      }
      const data = result.structuredContent;
      const field = data.rows
        .find((row) => row.rowIndex === selected.row.rowIndex)
        ?.fields.find((entry) => entry.name === selected.field.name);
      if (field) {
        const bytes = await ctx.readValue(args, selected.row, selected.field);
        expect(
          typeof field.value === "string" && field.value.length > 0,
          "empty_nonempty_blob_preview",
        );
        canonicalPreview(field, bytes.bytes);
        return;
      }
      if (!data.nextCursor) break;
      expect(!seen.has(data.nextCursor), "blob_preview_cursor_cycle");
      seen.add(data.nextCursor);
      cursor = data.nextCursor;
    }
    throw new LocalSkip("blob_preview_not_observed_within_page_limit");
  },
  async "budget.long_reference_boundary"(ctx, index, state) {
    if (state.session.sessionRef.length < 469)
      throw new LocalSkip("long_reference_not_present_for_target");
    await recordCases["budget.raw_forward_progress"](ctx, index, state);
  },
};

for (const table of TABLES)
  recordCases[`sqlite.rows_${table}`] = async (ctx, index, state) => {
    const args = ctx.sqlArgs(state, table);
    const first = await ctx.call("read_sqlite", {
      ...args,
      limit: 1,
      maxBytes: 65536,
    });
    expect(
      first.rows.every(
        (row) =>
          row.rowIndex > 0 &&
          row.rowRef &&
          row.fields.every(
            (field) => typeof field.name === "string" && field.byteLength >= 0,
          ),
      ),
      "sqlite_row_field_shape",
    );
    if (first.nextCursor) {
      const next = await ctx.call("read_sqlite", {
        ...args,
        cursor: first.nextCursor,
        limit: 1,
        maxBytes: 65536,
      });
      expect(next.nextCursor !== first.nextCursor, "sqlite_cursor_stalled");
      if (first.rows.length && next.rows.length)
        expect(
          next.rows[0].rowIndex >= first.rows[0].rowIndex,
          "sqlite_row_order_regressed",
        );
    }
  };
