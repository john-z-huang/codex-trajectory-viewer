/**
 * 使用隔离合成数据验证 analysis rollout versions 的协议边界。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { writeFile, appendFile } from "node:fs/promises";
import { fixture } from "../fixtures/api-fixture.js";
/**
 * 验证旧JSONL版本允许追加而拒绝改写，其他源保持只读。
 */
test("旧JSONL版本允许追加而拒绝改写，其他源保持只读", async (t) => {
  const f = await fixture(t),
    revision = f.overview.rollout.revision;
  const before = await f.hashes();
  await appendFile(f.source, '{"append":true}\n');
  assert.equal(
    (await f.get(f.ref, { view: "page", revision, line: 67 })).body.rollout
      .totalLines,
    68,
  );
  await writeFile(f.source, '{"changed":true}\n');
  assert.equal(
    (await f.get(f.ref, { view: "page", revision, line: 1 })).status,
    409,
  );
  const after = await f.hashes();
  delete before[f.source];
  delete after[f.source];
  assert.deepEqual(after, before);
});
