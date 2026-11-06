import assert from "node:assert/strict";
import test from "node:test";
import { createMcpFixture, toolError } from "./fixtures/mcp-client.js";
import {
  sessionRef,
  sqliteRevision,
  blobSource,
  shortBlobSource,
} from "./fixtures/mcp-records.js";

test("SQLite 页面提供行引用和截断字段预览", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const sqlite = await client.callTool({
    name: "read_sqlite",
    arguments: {
      sessionRef,
      table: "thread_items",
      revision: sqliteRevision,
    },
  });
  assert.equal(sqlite.structuredContent.rows[0].rowRef, "row-ref-1");
  assert.equal(sqlite.structuredContent.rows[0].fields[1].truncated, true);
});
test("SQLite 历史搜索提供可直接读取的行索引", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const history = await client.callTool({
    name: "search_sqlite_history",
    arguments: {
      sessionRef,
      revision: sqliteRevision,
      q: "hello",
      afterIndex: 0,
    },
  });
  assert.equal(history.structuredContent.rowIndex, 1);
});
test("SQLite 字段续读返回完整 UTF-8 正文", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const value = await client.callTool({
    name: "read_sqlite_value",
    arguments: {
      sessionRef,
      table: "thread_items",
      revision: sqliteRevision,
      rowRef: "row-ref-1",
      column: "payload",
    },
  });
  assert.equal(value.structuredContent.chunk, "SQLite value 🙂");
  assert.equal(value.structuredContent.done, true);
});
test("较长 SQLite 列名通过 POST 查询封装传递，且不会截断", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const longColumn = "名".repeat(2000);
  const longColumnRequestIndex = fixture.requests.length;
  const longColumnValue = await client.callTool({
    name: "read_sqlite_value",
    arguments: {
      sessionRef,
      table: "thread_items",
      revision: sqliteRevision,
      rowRef: "row-ref-1",
      column: longColumn,
      maxBytes: 65536,
    },
  });
  assert.equal(longColumnValue.isError, undefined);
  assert.equal(longColumnValue.structuredContent.column, longColumn);
  const longColumnRequest = fixture.requests[longColumnRequestIndex];
  assert.equal(longColumnRequest.method, "POST");
  assert.equal(longColumnRequest.pathname, "/api/mcp/query");
  assert.equal(longColumnRequest.contentType, "application/json");
  assert.deepEqual(Object.keys(longColumnRequest.body).sort(), [
    "params",
    "sessionRef",
  ]);
  assert.equal(longColumnRequest.body.sessionRef, sessionRef);
  assert.equal(longColumnRequest.body.params.column, longColumn);
});
test("SQLite BLOB 分块按 base64 源字节偏移重建完整内容", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  let blobOffset = 0;
  const blobChunks = [];
  for (let page = 0; page < 20; page += 1) {
    const result = await client.callTool({
      name: "read_sqlite_value",
      arguments: {
        sessionRef,
        table: "thread_items",
        revision: sqliteRevision,
        rowRef: "row-ref-1",
        column: "blob",
        offset: blobOffset,
        maxBytes: 2048,
      },
    });
    const current = result.structuredContent;
    assert.equal(current.encoding, "base64");
    assert.equal(current.offset, blobOffset);
    const bytes = Buffer.from(current.chunk, "base64");
    assert.equal(current.nextOffset, blobOffset + bytes.byteLength);
    blobChunks.push(bytes);
    blobOffset = current.nextOffset;
    if (current.done) break;
  }
  assert.deepEqual(Buffer.concat(blobChunks), blobSource);
});
test("工具 schema 拒绝 SQLite 表名注入", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const invalidTable = await client.callTool({
    name: "read_sqlite",
    arguments: {
      sessionRef,
      table: "thread_items; DROP TABLE",
      revision: sqliteRevision,
    },
  });
  assert.equal(invalidTable.isError, true);
  assert.match(invalidTable.content[0].text, /table/i);
});
test("最小 SQLite 字段预算仍须前进，否则返回 budget_too_small", async (t) => {
  const fixture = await createMcpFixture(t, "zeroSqlite");
  const { client } = fixture;
  const value = await client.callTool({
    name: "read_sqlite_value",
    arguments: {
      sessionRef: "s".repeat(601),
      table: "thread_items",
      revision: "r".repeat(100),
      rowRef: "row-ref-1",
      column: "payload",
      maxBytes: 2048,
    },
  });
  if (value.isError) {
    assert.equal(toolError(value).code, "budget_too_small");
  } else {
    assert.ok(value.structuredContent.chunk.length > 0);
    assert.ok(
      value.structuredContent.nextOffset > value.structuredContent.offset,
    );
  }
});
test("最小 SQLite 页面预算仍保留规范的 BLOB 预览前缀", async (t) => {
  const fixture = await createMcpFixture(t, "blobPreviewBudget");
  const { client } = fixture;
  const page = await client.callTool({
    name: "read_sqlite",
    arguments: {
      sessionRef: "s".repeat(469),
      table: "thread_items",
      revision: "r".repeat(100),
      maxBytes: 2048,
    },
  });
  assert.equal(page.isError, undefined);
  const field = page.structuredContent.rows[0].fields[0];
  assert.equal(field.encoding, "base64");
  assert.ok(field.value.length > 0);
  assert.equal(
    Buffer.from(field.value, "base64").toString("base64"),
    field.value,
  );
  assert.deepEqual(
    Buffer.from(field.value, "base64"),
    shortBlobSource.subarray(0, Buffer.from(field.value, "base64").byteLength),
  );
});
