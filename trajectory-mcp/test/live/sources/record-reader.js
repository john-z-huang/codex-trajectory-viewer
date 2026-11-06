import { LIMITS } from "../config/index.js";
import { expect, LocalSkip } from "../config/index.js";

function mergeSampleRow(merged, row) {
  const previous = merged.get(row.rowIndex);
  if (previous) {
    expect(
      previous.rowRef === row.rowRef,
      "row_reference_changed_within_revision",
    );
    expect(!previous.fieldsComplete, "complete_row_repeated");
    const names = new Set(previous.fields.map((field) => field.name));
    for (const field of row.fields) {
      expect(!names.has(field.name), "duplicate_partial_field");
      names.add(field.name);
    }
    previous.fields.push(...row.fields);
    previous.fieldsComplete = row.fieldsComplete;
  } else {
    expect(
      new Set(row.fields.map((field) => field.name)).size === row.fields.length,
      "duplicate_row_field",
    );
    expect(
      [...merged.values()].every((entry) => entry.fieldsComplete),
      "incomplete_row_skipped",
    );
    merged.set(row.rowIndex, { ...row, fields: [...row.fields] });
  }
}

export class RecordReader {
  constructor(context) {
    this.context = context;
    this.catalogs = new Map();
    this.rows = new Map();
  }
  clear(index) {
    if (index === undefined) {
      this.catalogs.clear();
      this.rows.clear();
      return;
    }
    this.catalogs.delete(index);
    for (const key of this.rows.keys())
      if (key.startsWith(index + ":")) this.rows.delete(key);
  }
  async catalog(index, state) {
    if (this.catalogs.has(index)) return this.catalogs.get(index);
    const lines = [];
    let nextLine = 1;
    for (
      let page = 0;
      page < LIMITS.pages &&
      nextLine !== null &&
      nextLine <= LIMITS.physicalLines;
      page++
    ) {
      const data = await this.context.call("read_rollout", {
        ...this.context.jsonArgs(state),
        line: nextLine,
        limit: Math.min(16, LIMITS.physicalLines - nextLine + 1),
        maxBytes: 65536,
      });
      expect(
        data.nextLine === null || data.nextLine > nextLine,
        "jsonl_page_did_not_progress",
      );
      lines.push(...data.lines);
      nextLine = data.nextLine;
    }
    const result = {
      lines,
      sampleComplete: nextLine === null,
      scannedLines: lines.length,
    };
    this.catalogs.set(index, result);
    return result;
  }

  async tableRows(index, state, table = "thread_items") {
    const key = `${index}:${table}`;
    if (this.rows.has(key)) return this.rows.get(key);
    const rows = await this.sampleTableRows(state, table);
    this.rows.set(key, rows);
    return rows;
  }

  async sampleTableRows(state, table) {
    const args = this.context.sqlArgs(state, table);
    const merged = new Map();
    const seenCursors = new Set();
    let cursor;
    let lastIndex = 0;
    for (let page = 0; page < LIMITS.pages; page++) {
      const data = await this.context.call("read_sqlite", {
        ...args,
        cursor,
        limit: 4,
        maxBytes: 65536,
      });
      for (const row of data.rows) {
        expect(row.rowIndex >= lastIndex, "sqlite_row_order_regressed");
        lastIndex = row.rowIndex;
        mergeSampleRow(merged, row);
      }
      if (data.nextCursor === null) {
        expect(
          [...merged.values()].every((entry) => entry.fieldsComplete),
          "eof_with_incomplete_fields",
        );
        break;
      }
      if (merged.size >= LIMITS.sqliteRows && data.rows.at(-1)?.fieldsComplete)
        break;
      expect(
        data.nextCursor !== cursor && !seenCursors.has(data.nextCursor),
        "sqlite_page_did_not_progress",
      );
      seenCursors.add(data.nextCursor);
      cursor = data.nextCursor;
      if (page + 1 === LIMITS.pages)
        throw new LocalSkip("sqlite_field_scan_limit");
    }
    return [...merged.values()];
  }

  async readRaw(state, line, budget = 16384) {
    let offset = 0;
    const parts = [];
    for (let index = 0; index < LIMITS.chunks; index++) {
      const value = await this.context.call("read_raw_line", {
        ...this.context.jsonArgs(state),
        line,
        offset,
        maxBytes: budget,
      });
      if (value.byteLength > LIMITS.valueBytes)
        throw new LocalSkip("raw_value_exceeds_reconstruction_limit");
      expect(
        value.offset === offset &&
          value.nextOffset === offset + Buffer.byteLength(value.raw),
        "raw_byte_offset_mismatch",
      );
      expect(value.done || value.nextOffset > offset, "raw_zero_progress");
      parts.push(value.raw);
      offset = value.nextOffset;
      if (value.done) {
        expect(offset === value.byteLength, "raw_incomplete_bytes");
        return { bytes: Buffer.from(parts.join("")), chunks: parts.length };
      }
    }
    throw new LocalSkip("raw_chunk_scan_limit");
  }

  async readValue(args, { row, field }, budget = 16384) {
    if (field.byteLength > LIMITS.valueBytes)
      throw new LocalSkip("sqlite_value_exceeds_reconstruction_limit");
    let offset = 0;
    const parts = [];
    for (let index = 0; index < LIMITS.chunks; index++) {
      const value = await this.context.call("read_sqlite_value", {
        ...args,
        rowRef: row.rowRef,
        column: field.name,
        offset,
        maxBytes: budget,
      });
      const bytes = Buffer.from(
        value.chunk,
        value.encoding === "base64" ? "base64" : "utf8",
      );
      if (value.encoding === "base64")
        expect(
          bytes.toString("base64") === value.chunk,
          "noncanonical_base64_chunk",
        );
      expect(
        value.offset === offset && value.nextOffset === offset + bytes.length,
        "sqlite_byte_offset_mismatch",
      );
      expect(value.done || value.nextOffset > offset, "sqlite_zero_progress");
      parts.push(bytes);
      offset = value.nextOffset;
      if (value.done) {
        expect(
          offset === value.byteLength && offset === field.byteLength,
          "sqlite_incomplete_bytes",
        );
        return { bytes: Buffer.concat(parts), chunks: parts.length };
      }
    }
    throw new LocalSkip("sqlite_chunk_scan_limit");
  }

  async selectedField(index, state, { type, nonempty = false }) {
    for (const table of [
      "thread_items",
      "threads",
      "thread_turns",
      "thread_goals",
    ]) {
      if (
        !state.sqlite.some(
          (source) => source.table === table && source.available,
        )
      )
        continue;
      const rows = await this.tableRows(index, state, table);
      const matches = rows.flatMap((row) =>
        row.fields
          .filter(
            (field) =>
              field.type === type &&
              field.byteLength <= LIMITS.valueBytes &&
              (!nonempty || field.byteLength > 0),
          )
          .map((field) => ({ row, field, table })),
      );
      const selected =
        matches.find(({ field }) => field.truncated) ?? matches[0];
      if (selected) return selected;
    }
    if (nonempty)
      throw new LocalSkip("nonempty_blob_not_observed_within_sample");
    if (type === "blob") throw new LocalSkip("blob_not_observed_within_sample");
    throw new LocalSkip("bounded_text_not_observed_within_sample");
  }
}
