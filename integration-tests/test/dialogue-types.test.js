import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { labels } from "../../apps/web/src/lib/history.ts";
import {
  inputKinds,
  outputKinds,
  dynamicKinds,
  notificationTypes,
} from "../../apps/web/src/lib/dialogue-types.ts";
function variants(file) {
  const url = new URL(
    "../../packages/codex-app-server-protocol/src/" + file + ".ts",
    import.meta.url,
  );
  return [...readFileSync(url, "utf8").matchAll(/"type"\s*:\s*"([^"]+)"/g)]
    .map((m) => m[1])
    .sort();
}
test("对照锁定协议的全部条目、输入、输出和原始通知类型", () => {
  assert.deepEqual(Object.keys(labels).sort(), variants("v2/ThreadItem"));

  assert.deepEqual(Object.keys(inputKinds).sort(), variants("v2/UserInput"));
  assert.deepEqual(
    Object.keys(outputKinds).sort(),
    variants("FunctionCallOutputContentItem"),
  );
  assert.deepEqual(
    Object.keys(dynamicKinds).sort(),
    variants("v2/DynamicToolCallOutputContentItem"),
  );
  assert.deepEqual([...notificationTypes].sort(), variants("ResponseItem"));
});
