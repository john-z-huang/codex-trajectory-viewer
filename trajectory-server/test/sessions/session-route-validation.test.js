import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { createAppServer } from "../../server-dist/index.js";
import { createRolloutHome } from "../rollout/fixtures/rollout-reader.js";

async function sessionApi(t) {
  const { home, directory } = await createRolloutHome(t);
  await writeFile(
    path.join(directory, "validation.jsonl"),
    JSON.stringify({
      type: "session_meta",
      payload: { id: "validation-thread", cwd: "/synthetic/validation" },
    }) + "\n",
  );
  const server = createAppServer({ home, sqliteHome: home });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  );
  const base = `http://127.0.0.1:${server.address().port}`;
  const sessions = await (await fetch(`${base}/api/sessions`)).json();
  return { base, detail: `${base}/api/sessions/${sessions[0].id}` };
}

test("未知会话先返回 404，不受非法 view 和 revision 影响", async (t) => {
  const { base } = await sessionApi(t);
  const response = await fetch(`${base}/api/sessions/unknown?view=unsupported`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Session not found" });
});

test("已发现会话先拒绝非法 view，再校验读取参数", async (t) => {
  const { detail } = await sessionApi(t);
  const response = await fetch(`${detail}?view=unsupported&line=-1`);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "Unsupported session view",
    code: "invalid_view",
  });
});

test("page 先校验 revision，再校验 line", async (t) => {
  const { detail } = await sessionApi(t);
  const response = await fetch(`${detail}?view=page&line=-1`);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "revision is required",
    code: "invalid_revision",
  });
});

test("window 默认从首行读取且无需 revision", async (t) => {
  const { detail } = await sessionApi(t);
  const response = await fetch(`${detail}?view=window`);
  const window = await response.json();
  assert.equal(response.status, 200);
  assert.equal(window.lines[0].lineNumber, 1);
  assert.equal(typeof window.rollout.revision, "string");
  assert.deepEqual(window.rollout.warnings, []);
});

test("raw 先校验 line，再校验 offset 和来源版本", async (t) => {
  const { detail } = await sessionApi(t);
  const response = await fetch(
    `${detail}?view=raw&revision=synthetic&line=01&offset=-1`,
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "line must be a positive safe integer",
    code: "invalid_line",
  });
});

test("raw 的合法 line 不允许负 offset", async (t) => {
  const { detail } = await sessionApi(t);
  const response = await fetch(
    `${detail}?view=raw&revision=synthetic&line=1&offset=-1`,
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "offset must be a non-negative safe integer",
    code: "invalid_offset",
  });
});

test("search 不校验 line，先校验查询文本再校验 afterLine", async (t) => {
  const { detail } = await sessionApi(t);
  const response = await fetch(
    `${detail}?view=search&revision=synthetic&line=-1&afterLine=-1`,
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "q must contain 1 to 256 UTF-16 code units",
    code: "invalid_query",
  });
});

test("history-search 校验独立的 supplementRevision 和 afterIndex", async (t) => {
  const { detail } = await sessionApi(t);
  const response = await fetch(
    `${detail}?view=history-search&q=needle&revision=synthetic&afterIndex=-1`,
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error:
      "q (1–256 UTF-16 code units), supplementRevision and a non-negative afterIndex are required",
    code: "invalid_history_search",
  });
});
