import { fileURLToPath } from "node:url";
import { createAnalysisBridge } from "./proxy.js";
import {
  classifyMcpFailure,
  cleanEnvironment,
  expect,
  LocalFailure,
  LocalSkip,
  TOOLS,
} from "./safety.js";

export const LIMITS = Object.freeze({
  physicalLines: 64,
  sqliteRows: 16,
  pages: 32,
  chunks: 256,
  valueBytes: 1024 * 1024,
  staleAttempts: 3,
});
let currentContext;
export function setLiveContext(context) {
  currentContext = context;
}
export function getLiveContext() {
  expect(currentContext, "live_runner_required");
  return currentContext;
}

export class LiveContext {
  constructor(config, base) {
    this.config = config;
    this.base = base;
    this.targets = [config.targets.root, ...config.targets.subagents];
    this.states = new Map();
    this.catalogs = new Map();
    this.rows = new Map();
    this.checks = [];
    this.retryCount = 0;
    this.calls = Object.fromEntries(TOOLS.map((name) => [name, 0]));
  }

  async open() {
    const [
      { createAppServer },
      { Client },
      { StdioClientTransport },
      { TrajectoryApiClient },
    ] = await Promise.all([
      import("../../../trajectory-server/server-dist/index.js"),
      import("@modelcontextprotocol/sdk/client/index.js"),
      import("@modelcontextprotocol/sdk/client/stdio.js"),
      import("../../dist/api-client.js"),
    ]);
    this.ApiClient = TrajectoryApiClient;
    this.app = createAppServer({
      home: this.config.home,
      sqliteHome: this.config.sqliteHome,
    });
    await new Promise((resolve, reject) => {
      this.app.once("error", reject);
      this.app.listen(0, "127.0.0.1", resolve);
    });
    this.bridge = await createAnalysisBridge(
      `http://127.0.0.1:${this.app.address().port}`,
    );
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        "--permission",
        "--allow-fs-read=*",
        fileURLToPath(new URL("../../dist/index.js", import.meta.url)),
      ],
      env: {
        ...cleanEnvironment(),
        TMPDIR: `${this.base}/runtime`,
        CTV_MCP_MANAGE_SERVER: "0",
        CTV_MCP_SERVER_URL: this.bridge.url,
        CTV_MCP_TIMEOUT_MS: "300000",
      },
      stderr: "pipe",
    });
    transport.stderr?.resume();
    this.client = new Client({
      name: "explicit-real-regression",
      version: "1.0.0",
    });
    await this.client.connect(transport);
  }

  async close() {
    await this.client?.close().catch(() => undefined);
    await this.bridge?.close().catch(() => undefined);
    this.app?.closeAllConnections();
    if (this.app?.listening)
      await new Promise((resolve) => this.app.close(resolve));
    this.states.clear();
    this.catalogs.clear();
    this.rows.clear();
  }

  async rawCall(name, args) {
    expect(Object.hasOwn(this.calls, name), "unknown_test_tool");
    this.calls[name] += 1;
    try {
      return await this.client.callTool({ name, arguments: args }, undefined, {
        timeout: 300000,
      });
    } catch (error) {
      throw new LocalFailure(classifyMcpFailure(error));
    }
  }

  async call(name, args) {
    const result = await this.rawCall(name, args);
    if (result.isError) throw new LocalFailure(classifyMcpFailure(result));
    expect(result.structuredContent, "missing_structured_content");
    expect(
      Buffer.byteLength(JSON.stringify(result)) <= (args.maxBytes ?? 16384),
      "mcp_response_over_budget",
    );
    const text = result.content.find((item) => item.type === "text");
    expect(
      text &&
        JSON.stringify(JSON.parse(text.text)) ===
          JSON.stringify(result.structuredContent),
      "text_structured_mismatch",
    );
    return result.structuredContent;
  }

  async expectError(name, args, code) {
    const result = await this.rawCall(name, args);
    expect(
      result.isError === true && !result.structuredContent,
      "expected_tool_error",
    );
    expect(classifyMcpFailure(result) === code, "unexpected_tool_error_code");
    return result;
  }

  async state(index, refresh = false) {
    if (refresh || !this.states.has(index)) {
      const state = await this.call("get_session", {
        sessionId: this.targets[index].sessionId,
        maxBytes: 65536,
      });
      expect(
        state.session.sessionId === this.targets[index].sessionId,
        "session_identity_mismatch",
      );
      this.states.set(index, state);
      this.catalogs.delete(index);
      for (const key of this.rows.keys())
        if (key.startsWith(`${index}:`)) this.rows.delete(key);
    }
    return this.states.get(index);
  }

  async withState(index, fn) {
    for (let attempt = 0; attempt < LIMITS.staleAttempts; attempt++) {
      try {
        return await fn(await this.state(index));
      } catch (error) {
        if (
          error.code !== "stale_revision" ||
          attempt + 1 === LIMITS.staleAttempts
        )
          throw error;
        this.retryCount += 1;
        await this.state(index, true);
      }
    }
    throw new LocalFailure("stale_retry_exhausted");
  }

  jsonArgs(state) {
    return {
      sessionRef: state.session.sessionRef,
      revision: state.rollout.revision,
    };
  }
  sqlArgs(state, table) {
    const source = state.sqlite.find((item) => item.table === table);
    if (!source?.available || !source.revision)
      throw new LocalSkip("sqlite_source_unavailable");
    return {
      sessionRef: state.session.sessionRef,
      revision: source.revision,
      table,
    };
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
      const data = await this.call("read_rollout", {
        ...this.jsonArgs(state),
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
    const args = this.sqlArgs(state, table);
    const merged = new Map();
    const seenCursors = new Set();
    let cursor;
    let lastIndex = 0;
    for (let page = 0; page < LIMITS.pages; page++) {
      const data = await this.call("read_sqlite", {
        ...args,
        cursor,
        limit: 4,
        maxBytes: 65536,
      });
      for (const row of data.rows) {
        expect(row.rowIndex >= lastIndex, "sqlite_row_order_regressed");
        lastIndex = row.rowIndex;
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
            new Set(row.fields.map((field) => field.name)).size ===
              row.fields.length,
            "duplicate_row_field",
          );
          expect(
            [...merged.values()].every((entry) => entry.fieldsComplete),
            "incomplete_row_skipped",
          );
          merged.set(row.rowIndex, { ...row, fields: [...row.fields] });
        }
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
    const rows = [...merged.values()];
    this.rows.set(key, rows);
    return rows;
  }

  async readRaw(state, line, budget = 16384) {
    let offset = 0;
    const parts = [];
    for (let index = 0; index < LIMITS.chunks; index++) {
      const value = await this.call("read_raw_line", {
        ...this.jsonArgs(state),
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

  async readValue(args, row, field, budget = 16384) {
    if (field.byteLength > LIMITS.valueBytes)
      throw new LocalSkip("sqlite_value_exceeds_reconstruction_limit");
    let offset = 0;
    const parts = [];
    for (let index = 0; index < LIMITS.chunks; index++) {
      const value = await this.call("read_sqlite_value", {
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

  async selectedField(index, state, type, { nonempty = false } = {}) {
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
    throw new LocalSkip(
      nonempty
        ? "nonempty_blob_not_observed_within_sample"
        : type === "blob"
          ? "blob_not_observed_within_sample"
          : "bounded_text_not_observed_within_sample",
    );
  }
}
