import test from "node:test";
import assert from "node:assert/strict";
import { classifyMcpFailure, safeCallContext } from "../../manual/mcp-local.js";
const secret = "PRIVATE_SOURCE_VALUE_AND_PATH_/synthetic/secret.jsonl";
const textError = (text) => ({
  isError: true,
  content: [{ type: "text", text }],
});

test("SDK 输入校验错误仅保留固定诊断类别", () => {
  const failures = [
    textError(
      `Input validation error: Invalid arguments for tool read_sqlite: ${secret}`,
    ),
    textError(`MCP error -32602: Input validation error: ${secret}`),
    textError(`Invalid arguments for tool ${secret}`),
  ];
  for (const failure of failures) {
    assert.equal(classifyMcpFailure(failure), "mcp_input_validation");
  }
});

test("SDK 输出校验错误仅保留固定诊断类别", () => {
  const failures = [
    textError(
      `Output validation error: Invalid structured content for tool read_sqlite: ${secret}`,
    ),
    new Error(
      `Structured content does not match the tool's output schema: ${secret}`,
    ),
    new Error(`Failed to validate structured content: ${secret}`),
    new Error(
      `Tool ${secret} has an output schema but did not return structured content`,
    ),
  ];
  for (const failure of failures) {
    assert.equal(classifyMcpFailure(failure), "mcp_output_validation");
  }
});

test("未知 SDK 与应用错误不得泄露任意错误码或来源值", () => {
  const cases = [
    [
      textError(
        JSON.stringify({
          error: { code: secret, message: secret, details: secret },
        }),
      ),
      "tool_error",
    ],
    [textError(secret), "tool_error"],
    [{ code: -32602, message: secret, data: secret }, "rpc_error"],
    [{ code: secret, message: secret, stack: secret }, "sdk_request_failed"],
    [{ code: "-32602", message: secret }, "sdk_request_failed"],
    [null, "sdk_request_failed"],
  ];
  for (const [failure, expected] of cases) {
    const actual = classifyMcpFailure(failure);
    assert.equal(actual, expected);
    assert.equal(JSON.stringify({ code: actual }).includes(secret), false);
  }
});

test("允许列出的应用错误保留错误码，同时丢弃详情与调用栈", () => {
  for (const code of [
    "stale_revision",
    "invalid_cursor",
    "internal_error",
    "busy",
    "request_too_large",
    "query_too_large",
    "redirect_rejected",
    "server_read_error",
  ]) {
    const failure = textError(
      JSON.stringify({ error: { code, message: secret, details: { secret } } }),
    );
    assert.equal(classifyMcpFailure(failure), code);
    assert.equal(
      classifyMcpFailure({ code, message: secret, stack: secret }),
      code,
    );
  }
});

test("诊断上下文仅返回允许的标签和长度，不包含来源值", () => {
  const q = `${secret}😀`;
  const context = safeCallContext(
    "search_sqlite_history",
    {
      q,
      column: secret,
      rowRef: secret,
      sessionRef: secret,
      revision: secret,
      table: secret,
      includeTypes: [secret, secret],
      excludeTypes: [secret],
    },
    "search",
  );
  assert.deepEqual(context, {
    tool: "search_sqlite_history",
    stage: "search",
    qUtf16Length: q.length,
    columnNameLength: secret.length,
    rowRefLength: secret.length,
    filterCount: 3,
  });
  assert.equal(JSON.stringify(context).includes(secret), false);
});

test("未知诊断标签和非字符串输入仅生成空的安全计数", () => {
  assert.deepEqual(safeCallContext(secret, null, secret), {
    tool: "unknown_tool",
    stage: "tool_call",
    qUtf16Length: 0,
    columnNameLength: 0,
    rowRefLength: 0,
    filterCount: 0,
  });
  assert.deepEqual(
    safeCallContext(
      "read_sqlite_value",
      {
        q: { private: secret },
        column: 42,
        rowRef: [secret],
        includeTypes: secret,
        excludeTypes: null,
      },
      "value",
    ),
    {
      tool: "read_sqlite_value",
      stage: "value",
      qUtf16Length: 0,
      columnNameLength: 0,
      rowRefLength: 0,
      filterCount: 0,
    },
  );
});
