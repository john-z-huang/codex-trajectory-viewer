import assert from "node:assert/strict";
import test from "node:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createAppServer } from "../../trajectory-server/server-dist/index.js";
import { createRolloutHome } from "../../trajectory-server/test/rollout/fixtures/rollout-reader.js";
import { buildTrajectory } from "../../trajectory-web/src/lib/trajectory/index.ts";
import {
  initialEvidenceData,
  appendRolloutPage,
} from "../../trajectory-web/src/components/session-evidence/data.ts";

test("同一只读快照的分页补齐工具活动，原文和搜索仍指向物理行", async (t) => {
  const { home, directory } = await createRolloutHome(t);
  const file = join(directory, "test.jsonl");
  const lines = [
    {
      type: "session_meta",
      payload: { id: "local-thread", cwd: "/synthetic" },
    },
    { type: "event_msg", payload: { type: "task_started", turn_id: "t" } },
    ...Array.from({ length: 29 }, () => ({ type: "future", payload: {} })),
    {
      type: "response_item",
      payload: {
        type: "function_call",
        call_id: "c",
        name: "exec_command",
        arguments: "{}",
      },
    },
    {
      type: "response_item",
      payload: {
        type: "function_call_output",
        call_id: "c",
        output: "return_marker",
      },
    },
    { type: "event_msg", payload: { type: "task_complete", turn_id: "t" } },
  ].map((value) => JSON.stringify(value));
  await writeFile(file, lines.join("\n") + "\n");
  const history = join(home, "thread_history_1.sqlite");
  const db = new DatabaseSync(history);
  try {
    db.exec(
      "CREATE TABLE thread_turns(thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,status TEXT); CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,rollout_ordinal INTEGER,item_id TEXT,item_json TEXT); INSERT INTO thread_turns VALUES ('local-thread','t',1,'completed')",
    );
    db.prepare(
      "INSERT INTO thread_items VALUES ('local-thread','t',1,'c',?)",
    ).run(
      JSON.stringify({
        type: "commandExecution",
        exitCode: 0,
        aggregatedOutput: "return_marker",
      }),
    );
  } finally {
    db.close();
  }
  const before = await readFile(history);
  const server = createAppServer({ home, sqliteHome: home });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/sessions`;
  const [summary] = await (await fetch(base)).json();
  assert.notEqual(summary.id, summary.sessionId);
  async function get(params) {
    const response = await fetch(
      `${base}/${summary.id}?${new URLSearchParams(params)}`,
    );
    assert.equal(response.status, 200);
    return response.json();
  }
  const detail = await get({ view: "window", line: 1 });
  const revision = detail.rollout.revision;
  const first = appendRolloutPage(
    initialEvidenceData(detail, detail.rollout),
    detail,
    summary.id,
  );
  const second = appendRolloutPage(
    first,
    await get({ view: "page", line: 33, revision }),
    summary.id,
  );
  const partial = buildTrajectory(first).turns[0].activities.at(-1);
  const turn = buildTrajectory(second).turns[0];
  const tool = turn.activities.at(-1);
  assert.equal(partial.id, tool.id);
  assert.equal(partial.returned, false);
  assert.equal(tool.returned, true);
  assert.equal(tool.status, "成功");
  assert.equal(tool.threadId, summary.sessionId);
  assert.deepEqual(
    tool.events.map((e) => e.locator.position),
    [32, 33, 1],
  );
  assert.equal(turn.boundaries.length, 3);
  const { lineNumber } = await get({
    view: "search",
    q: "return_marker",
    afterLine: 1,
    revision,
  });
  assert.equal(lineNumber, 33);
  assert.equal(
    (await get({ view: "raw", line: lineNumber, offset: 0, revision })).raw,
    lines[32],
  );
  assert.deepEqual(await readFile(history), before);
  assert.equal(await readFile(file, "utf8"), lines.join("\n") + "\n");
});
