import { LIMITS } from "../config/index.js";
import { expect, expectBudgetFailure, LocalSkip } from "../config/index.js";
import { canonicalPreview } from "../sources/index.js";

export const budgetCases = {
  async "budget.raw_forward_progress"(ctx, index, state) {
    const sampled = (await ctx.records.catalog(index, state)).lines;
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
    const { row, field, table } = await ctx.records.selectedField(
      index,
      state,
      { type: "text" },
    );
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
    const selected = await ctx.records.selectedField(index, state, {
      type: "blob",
      ...{
        nonempty: true,
      },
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
        const bytes = await ctx.records.readValue(args, {
          row: selected.row,
          field: selected.field,
        });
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
    await budgetCases["budget.raw_forward_progress"](ctx, index, state);
  },
};
