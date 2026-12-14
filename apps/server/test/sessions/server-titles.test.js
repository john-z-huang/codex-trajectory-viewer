import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAppServer } from "../../server-dist/index.js";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";

/**
 * 创建本用例的隔离 SQLite fixture。
 */
function createDatabase(file, sql) {
  const db = new DatabaseSync(file);
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
}

/**
 * 验证会话标题按 SQLite 与 rollout 候选字段优先级解析，列表和详情保持一致。
 */
test("会话标题按 SQLite 与 rollout 候选字段优先级解析，列表和详情保持一致", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "codex-viewer-titles-"));
  const sessionRoot = path.join(home, "sessions", "2026", "10", "15");
  await mkdir(sessionRoot, { recursive: true });
  const fixtures = [
    {
      id: "title-name",
      metadata: {
        name: "Rollout name",
        title: "Rollout title",
        initial_user_message: "Rollout initial",
      },
      row: {
        name: "SQLite explicit name",
        title: "SQLite title",
        preview: "SQLite preview",
        first_user_message: "SQLite first message",
      },
    },
    {
      id: "title-db-title",
      metadata: { name: "Rollout name", title: "Rollout title" },
      row: {
        name: "",
        title: "SQLite best effort title",
        preview: "SQLite preview",
        first_user_message: "SQLite first message",
      },
    },
    {
      id: "title-rollout-name",
      metadata: { name: "JSONL name", title: "JSONL title" },
      row: {
        name: "",
        title: "",
        preview: "SQLite preview",
        first_user_message: "SQLite first message",
      },
    },
    {
      id: "title-preview",
      metadata: {},
      row: {
        name: "",
        title: "",
        preview: "SQLite preview",
        first_user_message: "SQLite first message",
      },
    },
    {
      id: "title-first-user",
      metadata: { initial_user_message: "Rollout initial" },
      row: {
        name: "",
        title: "",
        preview: "",
        first_user_message: "SQLite first user message",
      },
    },
    {
      id: "title-user-event",
      metadata: {},
      row: null,
      userMessage: "First user message from rollout",
    },
    {
      id: "title-initial-parts",
      metadata: {
        initial_user_message: [
          { text: "<environment_context>ctx</environment_context>" },
          { text: "保留请求中的 <environment_context> 引用" },
        ],
      },
      row: null,
    },
    {
      id: "title-injected",
      metadata: {},
      row: null,
      records: [
        {
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: "<environment_context>ctx</environment_context>",
              },
            ],
          },
        },
        ...Array(8).fill({ type: "other" }),
        {
          type: "event_msg",
          payload: { user_message: { message: "真正的请求" } },
        },
      ],
    },
    {
      id: "first-request",
      metadata: {},
      row: null,
      records: [
        {
          type: "response_item",
          payload: { type: "message", role: "user", content: "第一轮请求" },
        },
        {
          type: "response_item",
          payload: { type: "message", role: "assistant", content: "答复" },
        },
        {
          type: "event_msg",
          payload: { type: "user_message", message: "第二轮请求" },
        },
      ],
    },
    { id: "title-current-fallback", metadata: {}, row: null },
  ];
  const rolloutPaths = [];
  for (const fixture of fixtures) {
    const file = path.join(sessionRoot, `${fixture.id}.jsonl`);
    const records = [
      {
        type: "session_meta",
        timestamp: "2026-10-15T00:00:00Z",
        payload: {
          id: fixture.id,
          cwd: "/synthetic/titles",
          ...fixture.metadata,
        },
      },
    ];
    if (fixture.records) records.push(...fixture.records);
    if (fixture.userMessage)
      records.push({
        type: "event_msg",
        timestamp: "2026-10-15T00:00:01Z",
        payload: { type: "user_message", message: fixture.userMessage },
      });
    await writeFile(
      file,
      records.map((record) => JSON.stringify(record)).join("\n") + "\n",
    );
    rolloutPaths.push(file);
  }
  /**
   * 转义合成 SQL 字符串字面量，保留测试数据中的引号。
   */
  const quote = (value) => `'${String(value).replaceAll("'", "''")}'`;
  const rows = fixtures
    .filter((fixture) => fixture.row)
    .map(
      (fixture) =>
        `(${[fixture.id, fixture.row.name, fixture.row.title, fixture.row.preview, fixture.row.first_user_message].map(quote).join(", ")})`,
    )
    .join(",");
  const statePath = path.join(home, "state_5.sqlite");
  createDatabase(
    statePath,
    `CREATE TABLE threads(id TEXT, name TEXT, title TEXT, preview TEXT, first_user_message TEXT); INSERT INTO threads VALUES ${rows};`,
  );
  const files = [...rolloutPaths, statePath];
  const hashesBefore = new Map(
    await Promise.all(
      files.map(async (file) => [
        file,
        createHash("sha256")
          .update(await readFile(file))
          .digest("hex"),
      ]),
    ),
  );
  const app = createAppServer({ home });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => app.close(resolve));
    await rm(home, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${app.address().port}`;
  const sessions = await (await fetch(`${base}/api/sessions`)).json();
  const expectedTitles = new Map([
    ["title-name", "SQLite explicit name"],
    ["title-db-title", "SQLite best effort title"],
    ["title-rollout-name", "JSONL name"],
    ["title-preview", "SQLite preview"],
    ["title-first-user", "SQLite first user message"],
    ["title-user-event", "First user message from rollout"],
    ["title-initial-parts", "保留请求中的 <environment_context> 引用"],
    ["title-injected", "真正的请求"],
    ["first-request", "第一轮请求"],
    ["title-current-fallback", "无用户消息预览"],
  ]);
  for (const [sessionId, title] of expectedTitles) {
    const session = sessions.find((item) => item.sessionId === sessionId);
    assert.equal(
      session.title,
      title,
      `${sessionId} should use its highest-priority title candidate`,
    );
    const detail = await (
      await fetch(`${base}/api/sessions/${session.id}`)
    ).json();
    assert.equal(
      detail.title,
      title,
      `${sessionId} list and detail titles should match`,
    );
  }
  for (const [file, hash] of hashesBefore)
    assert.equal(
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
      hash,
      `${path.basename(file)} must remain unchanged`,
    );
});
