import { LIMITS } from "../config/index.js";
import { expect, LocalSkip } from "../config/index.js";
import { parsedLine, eventIdentity } from "../sources/index.js";

export const rolloutCases = {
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
    await verifyEmptyAndExcludedPages(ctx, args);
  },
  async "rollout.keyed_event_projection"(ctx, index, state) {
    const { lines } = await ctx.records.catalog(index, state);
    for (const line of lines) {
      const record = parsedLine(line);
      const eventType = keyedEventType(record);
      if (eventType === null) continue;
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
    for (const line of (await ctx.records.catalog(index, state)).lines) {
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
    const line = (await ctx.records.catalog(index, state)).lines.find(
      (entry) => entry.kind === "malformed_json",
    );
    if (!line) throw new LocalSkip("malformed_line_not_observed_within_sample");
    expect(
      typeof line.parseError === "string" && line.rawAvailable,
      "malformed_locator_missing",
    );
    const raw = await ctx.records.readRaw(state, line.rawRef.lineNumber);
    expect(raw.bytes.toString("utf8") === line.raw, "malformed_raw_mismatch");
  },
  async "rollout.empty_line_preserved"(ctx, index, state) {
    const line = (await ctx.records.catalog(index, state)).lines.find(
      (entry) => entry.kind === "empty_line",
    );
    if (!line) throw new LocalSkip("empty_line_not_observed_within_sample");
    const raw = await ctx.records.readRaw(state, line.lineNumber);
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
    await verifyEmptySearchContinuation(ctx, args);
  },
  async "rollout.full_raw_reconstruction"(ctx, index, state) {
    const candidates = (await ctx.records.catalog(index, state)).lines
      .filter((line) => line.byteLength <= LIMITS.valueBytes)
      .sort((a, b) => b.byteLength - a.byteLength);
    if (!candidates.length)
      throw new LocalSkip("bounded_raw_line_not_observed");
    const line = candidates[0];
    const first = await ctx.records.readRaw(state, line.lineNumber, 65536);
    const second = await ctx.records.readRaw(state, line.lineNumber, 8192);
    expect(
      first.bytes.equals(second.bytes) &&
        second.bytes.length === line.byteLength,
      "raw_reconstruction_mismatch",
    );
    if (line.raw !== undefined && !line.rawOmittedForMcpBudget)
      expect(second.bytes.toString("utf8") === line.raw, "page_raw_mismatch");
  },
  async "rollout.multibyte_chunk_boundaries"(ctx, index, state) {
    const line = (await ctx.records.catalog(index, state)).lines.find(
      (entry) =>
        typeof entry.raw === "string" &&
        [...entry.raw].some((character) => character.codePointAt(0) > 127) &&
        entry.byteLength <= LIMITS.valueBytes &&
        entry.byteLength > 2048,
    );
    if (!line)
      throw new LocalSkip("multibyte_chunked_line_not_observed_within_sample");
    const bytes = await ctx.records.readRaw(state, line.lineNumber, 4096);
    expect(
      bytes.chunks > 1 && bytes.bytes.toString("utf8") === line.raw,
      "multibyte_boundary_corrupted",
    );
  },
};

async function verifyEmptyAndExcludedPages(ctx, args) {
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
}

async function verifyEmptySearchContinuation(ctx, args) {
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
}

const metadataKeys = new Set([
  "turn_id",
  "turnId",
  "call_id",
  "callId",
  "thread_id",
  "threadId",
  "id",
]);

function keyedEventType(record) {
  if (record?.type !== "event_msg" || !record.payload || record.payload.type)
    return null;
  return Object.keys(record.payload).find((key) => !metadataKeys.has(key));
}
