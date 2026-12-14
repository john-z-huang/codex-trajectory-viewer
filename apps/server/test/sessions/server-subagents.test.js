import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createAppServer } from "../../server-dist/index.js";
import { createHash } from "node:crypto";

/**
 * 验证在父会话中关联并读取子代理 rollout，缺失与冲突记录显示状态且不改写文件。
 */
test("在父会话中关联并读取子代理 rollout，缺失与冲突记录显示状态且不改写文件", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "codex-viewer-subagents-"));
  const root = path.join(home, "sessions", "2026", "10", "15");
  await mkdir(root, { recursive: true });
  const parentThreadId = "parent-1111";
  const childThreadId = "22222222-2222-4222-8222-222222222222";
  const secondChildThreadId = "child-5555";
  const conflictedThreadId = "child-3333";
  const parentPath = path.join(root, "rollout-parent.jsonl");
  const childPath = path.join(
    root,
    `rollout-2026-10-15T00-00-01-${childThreadId}.jsonl`,
  );
  const secondChildPath = path.join(root, "rollout-second-child.jsonl");
  const conflictPath = path.join(root, "rollout-conflict.jsonl");
  const parentContents =
    [
      {
        timestamp: "2026-10-15T00:00:00Z",
        type: "session_meta",
        payload: {
          id: parentThreadId,
          cwd: "/synthetic/project",
          initial_user_message: "Parent conversation title",
        },
      },
      {
        timestamp: "2026-10-15T00:01:00Z",
        type: "event_msg",
        payload: {
          type: "sub_agent_activity",
          agent_thread_id: childThreadId,
          agent_path: ["research"],
          kind: "completed",
        },
      },
      {
        timestamp: "2026-10-15T00:02:00Z",
        type: "event_msg",
        payload: {
          type: "sub_agent_activity",
          agent_thread_id: "missing-4444",
          agent_path: ["missing"],
          kind: "started",
        },
      },
      {
        timestamp: "2026-10-15T00:03:00Z",
        type: "event_msg",
        payload: {
          type: "sub_agent_activity",
          agent_thread_id: conflictedThreadId,
          agent_path: ["conflict"],
          kind: "started",
        },
      },
    ]
      .map((record) => JSON.stringify(record))
      .join("\n") + "\n";
  const secondChildContents =
    [
      {
        timestamp: "2026-10-15T00:00:04Z",
        type: "session_meta",
        payload: {
          id: secondChildThreadId,
          parent_thread_id: parentThreadId,
          source: "vscode",
          agent_path: ["writer"],
        },
      },
      {
        timestamp: "2026-10-15T00:00:05Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "input_text", text: "第二个子代理合成内容" }],
        },
      },
    ]
      .map((record) => JSON.stringify(record))
      .join("\n") + "\n";
  const childContents =
    [
      {
        timestamp: "2026-10-15T00:00:01Z",
        type: "session_meta",
        payload: {
          id: childThreadId,
          parent_thread_id: parentThreadId,
          source: {
            sub_agent: {
              thread_spawn: {
                parent_thread_id: parentThreadId,
                depth: 1,
                agent_path: ["research"],
              },
            },
          },
          agent_nickname: "Bluebird",
          agent_role: "explorer",
          cwd: "/synthetic/project",
        },
      },
      {
        timestamp: "2026-10-15T00:00:01.500Z",
        type: "session_meta",
        payload: {
          id: parentThreadId,
          cwd: "/synthetic/parent",
          initial_user_message:
            "Later parent metadata must not replace child identity",
        },
      },
      {
        timestamp: "2026-10-15T00:00:02Z",
        type: "response_item",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "input_text", text: "子代理合成执行内容" }],
        },
      },
    ]
      .map((record) => JSON.stringify(record))
      .join("\n") + "\n损坏的合成子代理行\n";
  const conflictContents =
    [
      {
        timestamp: "2026-10-15T00:00:03Z",
        type: "session_meta",
        payload: {
          id: conflictedThreadId,
          parent_thread_id: "different-parent",
          source: {
            sub_agent: {
              thread_spawn: {
                parent_thread_id: parentThreadId,
                depth: 1,
                agent_path: ["conflict"],
              },
            },
          },
        },
      },
    ]
      .map((record) => JSON.stringify(record))
      .join("\n") + "\n";
  await Promise.all([
    writeFile(parentPath, parentContents),
    writeFile(childPath, childContents),
    writeFile(secondChildPath, secondChildContents),
    writeFile(conflictPath, conflictContents),
  ]);
  const originalHashes = new Map(
    await Promise.all(
      [parentPath, childPath, secondChildPath, conflictPath].map(
        async (file) => [
          file,
          createHash("sha256")
            .update(await readFile(file))
            .digest("hex"),
        ],
      ),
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
  const parent = sessions.find(
    (session) => session.sessionId === parentThreadId,
  );
  const child = sessions.find((session) => session.sessionId === childThreadId);
  assert.ok(parent);
  assert.ok(child);
  assert.equal(child.sessionId, childThreadId);
  assert.equal(child.preview, "无用户消息预览");
  assert.equal(child.title, "无用户消息预览");
  assert.equal(child.agent.agentPath, "research");
  assert.equal(child.agent.parentThreadId, parentThreadId);
  assert.equal(child.agent.parentSessionId, parent.id);
  assert.equal(child.agent.parentTitle, "Parent conversation title");
  assert.equal(child.cwd, "/synthetic/project");
  const secondChild = sessions.find(
    (session) => session.sessionId === secondChildThreadId,
  );
  assert.equal(secondChild.cwd, "");
  assert.equal(secondChild.projectCwd, "/synthetic/project");

  const detail = await (
    await fetch(`${base}/api/sessions/${parent.id}`)
  ).json();
  const childLink = detail.subagents.find(
    (item) => item.threadId === childThreadId,
  );
  assert.equal(childLink.available, true);
  assert.equal(childLink.id, child.id);
  assert.equal(childLink.agent.nickname, "Bluebird");
  assert.equal(childLink.activityStatus, "completed");
  const secondChildLink = detail.subagents.find(
    (item) => item.threadId === secondChildThreadId,
  );
  assert.equal(secondChildLink.available, true);
  assert.equal(secondChildLink.agent.agentPath, "writer");
  const missingLink = detail.subagents.find(
    (item) => item.threadId === "missing-4444",
  );
  assert.equal(missingLink.available, false);
  assert.match(missingLink.reason, /没有发现可读取/);
  const conflictLink = detail.subagents.find(
    (item) => item.threadId === conflictedThreadId,
  );
  assert.equal(conflictLink.available, false);
  assert.match(conflictLink.reason, /标识不一致/);

  const childDetailResponse = await fetch(
    `${base}/api/sessions/${childLink.id}`,
  );
  assert.equal(childDetailResponse.status, 200);
  const childDetail = await childDetailResponse.json();
  assert.match(childDetail.contents, /子代理合成执行内容/);
  assert.match(childDetail.contents, /损坏的合成子代理行/);
  assert.equal(
    (
      await fetch(
        `${base}/api/sessions/${encodeURIComponent(Buffer.from("../../outside/secret.jsonl").toString("base64url"))}`,
      )
    ).status,
    404,
  );
  for (const [file, hash] of originalHashes)
    assert.equal(
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
      hash,
    );
});
