import { blobSource, shortBlobSource, sqliteRevision } from "./mcp-records.js";

const textFields = [
  {
    name: "thread_id",
    type: "text",
    byteLength: 8,
    value: "thread-1",
    encoding: "utf-8",
    truncated: false,
  },
  {
    name: "payload",
    type: "text",
    byteLength: 11,
    value: "hello world",
    encoding: "utf-8",
    truncated: true,
  },
];

export function sqlitePageResponse(params, mode) {
  const preview = mode === "blobPreviewBudget";
  const fields = preview
    ? [
        {
          name: "payload",
          type: "blob",
          byteLength: shortBlobSource.byteLength,
          value: shortBlobSource.toString("base64"),
          encoding: "base64",
          truncated: false,
        },
      ]
    : textFields;
  return {
    source: "sqlite",
    database: "thread_history_1.sqlite",
    table: params.get("table"),
    revision: preview ? "r".repeat(100) : sqliteRevision,
    totalRows: 1,
    rows: [
      {
        rowRef: preview ? "row-ref-blob-preview" : "row-ref-1",
        rowIndex: 1,
        fields,
        fieldsComplete: true,
      },
    ],
    nextCursor: null,
  };
}

export function sqliteValueResponse(params, mode) {
  const offset = Number(params.get("offset") ?? "0");
  const column = params.get("column") ?? "payload";
  const { zeroBudget, bytes, type, encoding, revision } = sqliteFixtureValue(
    mode,
    column,
  );
  // zeroSqlite 故意提供比 MCP 包装预算大的完整值，以验证零进度防护。
  const chunkBytes = zeroBudget
    ? bytes
    : bytes.subarray(
        offset,
        Math.min(
          bytes.length,
          offset + Number(params.get("maxBytes") ?? "2048"),
        ),
      );
  const nextOffset = offset + chunkBytes.length;
  return {
    source: "sqlite",
    database: "thread_history_1.sqlite",
    table: "thread_items",
    revision,
    rowRef: "row-ref-1",
    column,
    type,
    encoding,
    byteLength: bytes.length,
    offset,
    nextOffset,
    done: zeroBudget || nextOffset >= bytes.length,
    chunk: chunkBytes.toString(encoding),
  };
}

function sqliteFixtureValue(mode, column) {
  const zeroBudget = mode === "zeroSqlite";
  const blob = !zeroBudget && column === "blob";
  let bytes = Buffer.from("SQLite value 🙂", "utf8");
  if (zeroBudget) bytes = Buffer.from("😀".repeat(10));
  else if (blob) bytes = blobSource;
  return {
    zeroBudget,
    bytes,
    type: blob ? "blob" : "text",
    encoding: blob ? "base64" : "utf-8",
    revision: zeroBudget ? "r".repeat(100) : sqliteRevision,
  };
}
