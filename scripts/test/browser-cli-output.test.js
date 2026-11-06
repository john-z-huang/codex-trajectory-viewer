import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertNetworkOutput,
  assertNoConsoleErrors,
  findPageId,
} from "../browser/cli-output.js";
import {
  assertNetworkOutput as assertNetworkOutputFromEntry,
  assertNoConsoleErrors as assertNoConsoleErrorsFromEntry,
} from "../browser/smoke.js";

const origin = "http://127.0.0.1:12345";

test("浏览器 smoke 入口保留两个输出校验导出，导入时不启动运行", () => {
  assert.equal(assertNetworkOutputFromEntry, assertNetworkOutput);
  assert.equal(assertNoConsoleErrorsFromEntry, assertNoConsoleErrors);
});

test("即使 Playwright 将报告包在 result 字符串中，控制台错误仍导致失败", () => {
  const output = JSON.stringify({
    result:
      "Total messages: 4 (Errors: 1, Warnings: 0)\n[ERROR] Failed to load resource: 503",
  });
  assert.throws(
    () => assertNoConsoleErrors(output, "Playwright"),
    /console\/runtime errors/,
  );
  assert.throws(
    () =>
      assertNoConsoleErrors(
        JSON.stringify({
          consoleMessages: [{ type: "error", text: "failure" }],
        }),
        "DevTools",
      ),
    /console\/runtime errors/,
  );
  assert.doesNotThrow(() =>
    assertNoConsoleErrors(
      JSON.stringify({ result: "Total messages: 2 (Errors: 0, Warnings: 0)" }),
      "Playwright",
    ),
  );
});

test("即使另有 API 请求成功，CLI 网络校验仍拒绝 HTTP 错误和请求失败", () => {
  const ok = `[GET] ${origin}/api/sessions => [200] OK\n`;
  for (const failure of [
    `[POST] ${origin}/api/logs => [503] Service Unavailable`,
    `[GET] ${origin}/missing.js => [404] Not Found`,
    "net::ERR_CONNECTION_REFUSED",
  ])
    assert.throws(
      () =>
        assertNetworkOutput(
          JSON.stringify({ result: ok + failure }),
          origin,
          "CLI",
        ),
      /failed browser request/,
    );
});

test("CLI 网络校验统计成功请求，并拒绝非本机来源", () => {
  const line = `[GET] ${origin}/api/sessions => [200] OK`;
  const result = assertNetworkOutput(
    JSON.stringify({ result: line }),
    origin,
    "CLI",
  );
  assert.equal(result.apiRequestCount, 1);
  assert.equal(result.parsedRequestCount, 1);
  assert.throws(
    () =>
      assertNetworkOutput(
        JSON.stringify({
          result: line + "\n[GET] https://example.invalid/a => [200] OK",
        }),
        origin,
        "CLI",
      ),
    /non-local origin/,
  );
  assert.throws(
    () => assertNetworkOutput("No network requests", origin, "CLI"),
    /did not show/,
  );
  assert.throws(
    () =>
      assertNetworkOutput(
        JSON.stringify({
          result:
            "no requests were listed for /api/sessions; status 200 was shown elsewhere",
        }),
        origin,
        "CLI",
      ),
    /did not show/,
  );
});

test("日志 Web 验收要求自身 API 成功，且拒绝失败的静态资源请求", () => {
  const ok = `[GET] ${origin}/api/logs => [200] OK`;
  assert.equal(
    assertNetworkOutput(
      JSON.stringify({ result: ok }),
      origin,
      "logs",
      "/api/logs",
    ).apiRequestCount,
    1,
  );
  assert.throws(
    () =>
      assertNetworkOutput(
        `[GET] ${origin}/api/sessions => [200] OK`,
        origin,
        "logs",
        "/api/logs",
      ),
    /did not show/,
  );
  assert.throws(
    () =>
      assertNetworkOutput(
        ok + `\n[GET] ${origin}/assets/missing.js => [404] Not Found`,
        origin,
        "logs",
        "/api/logs",
      ),
    /failed browser request/,
  );
});

test("网络校验精确匹配请求的 API 路径，并允许查询字符串", () => {
  const apiRequest = `[GET] ${origin}/api/sessions?limit=10 => [200] OK`;
  assert.equal(
    assertNetworkOutput(apiRequest, origin, "CLI").apiRequestCount,
    1,
  );
  assert.throws(
    () =>
      assertNetworkOutput(
        `[GET] ${origin}/api/sessions-extra => [200] OK`,
        origin,
        "CLI",
      ),
    /did not show/,
  );
  assert.throws(
    () =>
      assertNetworkOutput(
        `[GET] ${origin}/other?next=/api/sessions => [200] OK`,
        origin,
        "CLI",
      ),
    /did not show/,
  );
});

test("CLI 解析器识别人类提示前缀之后的嵌套页面 ID 和请求", () => {
  const pageUrl = origin + "/synthetic-page";
  const output =
    "Connecting to browser...\n" +
    JSON.stringify({
      result: {
        pages: [{ id: 17, url: pageUrl }],
        session: {
          network: {
            requests: [
              { method: "GET", url: origin + "/api/sessions", status: 200 },
            ],
          },
        },
      },
    });

  assert.equal(findPageId(output, pageUrl), 17);
  assert.deepEqual(assertNetworkOutput(output, origin, "CLI"), {
    apiRequestCount: 1,
    successfulApiRequest: true,
    parsedRequestCount: 1,
  });
});
