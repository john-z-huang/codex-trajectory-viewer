import assert from "node:assert/strict";
import test from "node:test";
import { createMcpFixture, toolError } from "./fixtures/mcp-client.js";
import {
  sessionRef,
  rolloutRevision,
  longRolloutRevision,
  longSource,
} from "./fixtures/mcp-records.js";

test("rollout 分页保留 keyed 与 discriminator 身份、损坏 JSON 和空行", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const rollout = await client.callTool({
    name: "read_rollout",
    arguments: { sessionRef, revision: rolloutRevision, limit: 4 },
  });
  assert.equal(rollout.structuredContent.lines[0].eventType, "user_message");
  assert.equal(rollout.structuredContent.lines[0].turnId, "turn-keyed");
  assert.equal(rollout.structuredContent.lines[0].callId, "call-keyed");
  assert.equal(rollout.structuredContent.lines[1].eventType, "agent_message");
  assert.equal(rollout.structuredContent.lines[1].turnId, "turn-discriminator");
  assert.equal(rollout.structuredContent.lines[1].callId, "call-discriminator");
  assert.equal(rollout.structuredContent.lines[2].kind, "malformed_json");
  assert.equal(rollout.structuredContent.lines[3].kind, "empty_line");
  assert.equal(rollout.structuredContent.nextLine, null);
});
test("大型 rollout 页面为满足 MCP 预算降低请求行数并省略原文", async (t) => {
  const fixture = await createMcpFixture(t, "largePage");
  const { client } = fixture;
  const largePage = await client.callTool({
    name: "read_rollout",
    arguments: {
      sessionRef,
      revision: longRolloutRevision,
      line: 1,
      limit: 32,
    },
  });
  assert.equal(largePage.isError, undefined);
  assert.equal(largePage.structuredContent.revision, longRolloutRevision);
  assert.ok(largePage.structuredContent.lines.length > 0);
  assert.ok(largePage.structuredContent.lines.length <= 32);
  assert.equal(largePage.structuredContent.limitReducedForMcpBudget, true);
  assert.ok(largePage.structuredContent.pageSize < 32);
  assert.ok(
    Buffer.byteLength(
      JSON.stringify({
        content: largePage.content,
        structuredContent: largePage.structuredContent,
      }),
      "utf8",
    ) <= 16384,
  );
});
test("缩减后的 rollout 页面保留定位信息，并从下一物理行继续读取", async (t) => {
  const fixture = await createMcpFixture(t, "largePage");
  const { client } = fixture;
  const largePage = await client.callTool({
    name: "read_rollout",
    arguments: {
      sessionRef,
      revision: longRolloutRevision,
      line: 1,
      limit: 32,
    },
  });
  assert.equal(
    largePage.structuredContent.nextLine,
    largePage.structuredContent.endLine + 1,
  );
  assert.equal(largePage.structuredContent.lines[0].lineNumber, 1);
  assert.ok(
    largePage.structuredContent.lines.some(
      (line) => line.rawOmittedForMcpBudget,
    ),
  );
  const continued = await client.callTool({
    name: "read_rollout",
    arguments: {
      sessionRef,
      revision: longRolloutRevision,
      line: largePage.structuredContent.nextLine,
      limit: 32,
    },
  });
  assert.equal(
    continued.structuredContent.lines[0].lineNumber,
    largePage.structuredContent.nextLine,
  );
});
test("rollout 字面搜索返回命中后到达 EOF，不循环搜索", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const found = await client.callTool({
    name: "search_rollout",
    arguments: {
      sessionRef,
      revision: rolloutRevision,
      q: "needle",
      afterLine: 0,
    },
  });
  assert.equal(found.structuredContent.lineNumber, 2);
  assert.equal(found.structuredContent.done, false);
  const exhausted = await client.callTool({
    name: "search_rollout",
    arguments: {
      sessionRef,
      revision: rolloutRevision,
      q: "no-match",
      afterLine: 2,
    },
  });
  assert.equal(exhausted.structuredContent.lineNumber, null);
  assert.equal(exhausted.structuredContent.done, true);
});
test("原始 UTF-8 读取遵守预算，并在完整字符边界续读", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  const raw = await client.callTool({
    name: "read_raw_line",
    arguments: {
      sessionRef,
      revision: rolloutRevision,
      line: 1,
      maxBytes: 4096,
    },
  });
  assert.ok(raw.structuredContent.raw.length > 0);
  assert.equal(raw.structuredContent.done, false);
  assert.equal(
    raw.structuredContent.nextOffset,
    Buffer.byteLength(raw.structuredContent.raw, "utf8"),
  );
  assert.ok(
    Buffer.byteLength(
      JSON.stringify({
        content: raw.content,
        structuredContent: raw.structuredContent,
      }),
      "utf8",
    ) <= 4096,
  );
  const resumed = await client.callTool({
    name: "read_raw_line",
    arguments: {
      sessionRef,
      revision: rolloutRevision,
      line: 1,
      offset: raw.structuredContent.nextOffset,
      maxBytes: 8192,
    },
  });
  assert.ok(resumed.structuredContent.raw.startsWith("🙂"));
});
test("小块原文按字节偏移续读，可重建完整 UTF-8 来源", async (t) => {
  const fixture = await createMcpFixture(t, "normal");
  const { client } = fixture;
  let offset = 0;
  let assembled = "";
  for (let page = 0; page < 20; page += 1) {
    const piece = await client.callTool({
      name: "read_raw_line",
      arguments: {
        sessionRef,
        revision: rolloutRevision,
        line: 1,
        offset,
        maxBytes: 2048,
      },
    });
    const value = piece.structuredContent;
    assert.ok(
      Buffer.byteLength(
        JSON.stringify({ content: piece.content, structuredContent: value }),
        "utf8",
      ) <= 2048,
    );
    assert.equal(value.offset, offset);
    assert.equal(
      value.nextOffset,
      offset + Buffer.byteLength(value.raw, "utf8"),
    );
    assembled += value.raw;
    offset = value.nextOffset;
    if (value.done) break;
  }
  assert.equal(assembled, longSource);
});
test("最小原文预算仍须前进，否则返回 budget_too_small", async (t) => {
  const fixture = await createMcpFixture(t, "zeroRaw");
  const { client } = fixture;
  const raw = await client.callTool({
    name: "read_raw_line",
    arguments: {
      sessionRef: "s".repeat(721),
      revision: "r".repeat(100),
      line: 1,
      maxBytes: 2048,
    },
  });
  if (raw.isError) {
    assert.equal(toolError(raw).code, "budget_too_small");
  } else {
    assert.ok(raw.structuredContent.raw.length > 0);
    assert.ok(raw.structuredContent.nextOffset > raw.structuredContent.offset);
  }
});
