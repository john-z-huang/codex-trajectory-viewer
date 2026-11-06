import { LIMITS } from "../config/index.js";
import {
  expect,
  expectBudgetFailure,
  LocalSkip,
  TABLES,
} from "../config/index.js";
import { canonicalPreview } from "../sources/index.js";
async function reconstruction(ctx, index, state, type) {
  const selected = await ctx.records.selectedField(index, state, {
    type: type,
  });
  const args = ctx.sqlArgs(state, selected.table);
  const first = await ctx.records.readValue(
    args,
    { row: selected.row, field: selected.field },
    65536,
  );
  const second = await ctx.records.readValue(
    args,
    { row: selected.row, field: selected.field },
    8192,
  );
  expect(
    first.bytes.equals(second.bytes),
    "value_chunk_reconstruction_mismatch",
  );
  canonicalPreview(selected.field, second.bytes);
  return selected;
}
export const sqliteCases = {
  async "sqlite.split_fields_merge"(ctx, index, state) {
    const args = ctx.sqlArgs(state, "thread_items");
    const first = await findSplitPage(ctx, args);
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
    const full = (await ctx.records.tableRows(index, state)).find(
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
    const rows = await ctx.records.tableRows(index, state);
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
    await verifyDirectHistoryReads(ctx, { args, searchArgs, filters, row });
    const source = state.sqlite.find((entry) => entry.table === "thread_items");
    const exhausted = await ctx.call("search_sqlite_history", {
      ...searchArgs,
      afterIndex: source.totalRows,
    });
    expect(
      exhausted.rowIndex === null && exhausted.done,
      "history_search_wrapped",
    );
    await verifyEmptySqlitePages(ctx, args);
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
      const rows = await ctx.records.tableRows(index, state, table);
      const selected = findLongColumn(rows);
      if (!selected) continue;
      await ctx.call("read_sqlite_value", {
        ...ctx.sqlArgs(state, table),
        rowRef: selected.row.rowRef,
        column: selected.field.name,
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
    throw new LocalSkip("long_column_not_observed_in_real_schema_sample");
  },
};

for (const table of TABLES)
  sqliteCases[`sqlite.rows_${table}`] = async (ctx, index, state) => {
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

async function findSplitPage(ctx, args) {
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
  return first;
}

async function verifyDirectHistoryReads(
  ctx,
  { args, searchArgs, filters, row },
) {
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
}

async function verifyEmptySqlitePages(ctx, args) {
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
}

function findLongColumn(rows) {
  for (const row of rows) {
    const field = row.fields.find(
      (field) => encodeURIComponent(field.name).length >= 8192,
    );
    if (field) return { row, field };
  }
  return null;
}
