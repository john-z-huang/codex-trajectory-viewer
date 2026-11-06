import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNetworkOutput, assertNoConsoleErrors } from "../browser/smoke.js";

const origin = "http://127.0.0.1:12345";

test("CLI console errors fail even when Playwright wraps its report in a result string", () => {
  const output = JSON.stringify({ result: "Total messages: 4 (Errors: 1, Warnings: 0)\n[ERROR] Failed to load resource: 503" });
  assert.throws(() => assertNoConsoleErrors(output, "Playwright"), /console\/runtime errors/);
  assert.throws(() => assertNoConsoleErrors(JSON.stringify({ consoleMessages: [{ type: "error", text: "failure" }] }), "DevTools"), /console\/runtime errors/);
  assert.doesNotThrow(() => assertNoConsoleErrors(JSON.stringify({ result: "Total messages: 2 (Errors: 0, Warnings: 0)" }), "Playwright"));
});

test("CLI network validation rejects HTTP errors and failed requests despite another API 200", () => {
  const ok = `[GET] ${origin}/api/sessions => [200] OK\n`;
  for (const failure of [
    `[POST] ${origin}/api/logs => [503] Service Unavailable`,
    `[GET] ${origin}/missing.js => [404] Not Found`,
    "net::ERR_CONNECTION_REFUSED",
  ]) assert.throws(() => assertNetworkOutput(JSON.stringify({ result: ok + failure }), origin, "CLI"), /failed browser request/);
});

test("CLI network validation counts successful requests and rejects non-local origins", () => {
  const line = `[GET] ${origin}/api/sessions => [200] OK`;
  const result = assertNetworkOutput(JSON.stringify({ result: line }), origin, "CLI");
  assert.equal(result.apiRequestCount, 1);
  assert.equal(result.parsedRequestCount, 1);
  assert.throws(() => assertNetworkOutput(JSON.stringify({ result: line + "\n[GET] https://example.invalid/a => [200] OK" }), origin, "CLI"), /non-local origin/);
  assert.throws(() => assertNetworkOutput("No network requests", origin, "CLI"), /did not show/);
  assert.throws(() => assertNetworkOutput(JSON.stringify({ result: "no requests were listed for /api/sessions; status 200 was shown elsewhere" }), origin, "CLI"), /did not show/);
});

test("log Web network acceptance requires its own successful API and rejects failed static assets", () => {
  const ok = `[GET] ${origin}/api/logs => [200] OK`;
  assert.equal(assertNetworkOutput(JSON.stringify({ result: ok }), origin, "logs", "/api/logs").apiRequestCount, 1);
  assert.throws(() => assertNetworkOutput(`[GET] ${origin}/api/sessions => [200] OK`, origin, "logs", "/api/logs"), /did not show/);
  assert.throws(() => assertNetworkOutput(ok + `\n[GET] ${origin}/assets/missing.js => [404] Not Found`, origin, "logs", "/api/logs"), /failed browser request/);
});
