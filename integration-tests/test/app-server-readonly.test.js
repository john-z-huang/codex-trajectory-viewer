import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { createInterface } from "node:readline";
import {
  mkdtemp,
  readFile,
  writeFile,
  mkdir,
  rm,
  access,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const threadId = "01990000-1234-7111-8123-456789abcdef";
const workerId = "01990000-1234-7111-8123-456789abcde1";
const guardianId = "01990000-1234-7111-8123-456789abcde2";
const worktreeWorkerId = "01990000-1234-7111-8123-456789abcde3";
const timestamp = "2026-01-02T00:00:00.000Z";
async function fixture(home) {
  const dir = join(home, "sessions/2026/01/02");
  await mkdir(dir, { recursive: true });
  const row = (type, payload) => JSON.stringify({ timestamp, type, payload });
  const event = (type, data) => row("event_msg", { type, ...data });
  const lines = [
    row("session_meta", {
      id: threadId,
      timestamp,
      cwd: home,
      originator: "codex_cli_rs",
      cli_version: "0.179.0",
      source: "cli",
      model_provider: "openai",
    }),
    event("task_started", {
      turn_id: "01990000-1234-7111-8123-456789abcde0",
      started_at: 1767312000,
      collaboration_mode_kind: "default",
      model_context_window: 128000,
    }),
    // 仅存在于原始响应中的标记，验证固定版本历史投影的可见边界。
    row("response_item", {
      type: "message",
      role: "developer",
      content: [{ type: "input_text", text: "synthetic-developer-86" }],
    }),
    row("response_item", {
      type: "message",
      role: "user",
      content: [
        {
          type: "input_text",
          text: "<environment_context>synthetic-world-86</environment_context>",
        },
      ],
    }),
    row("response_item", {
      type: "tool_search_call",
      call_id: "search-86",
      status: "completed",
      execution: "client",
      arguments: { query: "synthetic-skills-86" },
    }),
    row("response_item", {
      type: "tool_search_output",
      call_id: "search-86",
      status: "completed",
      execution: "client",
      tools: [{ type: "function", name: "synthetic-mcp-86" }],
    }),
    event("user_message", {
      message: "synthetic question",
      images: [],
      local_images: [],
      text_elements: [],
    }),
    row("response_item", {
      type: "function_call",
      name: "exec_command",
      call_id: "call-1",
      arguments: JSON.stringify({ cmd: "touch " + join(home, "executed") }),
    }),
    event("exec_command_begin", {
      started_at_ms: 1767312000000,
      call_id: "call-1",
      turn_id: "01990000-1234-7111-8123-456789abcde0",
      command: ["touch", join(home, "executed")],
      cwd: new URL("file://" + home).href,
      parsed_cmd: [],
      source: "agent",
    }),
    event("exec_command_end", {
      completed_at_ms: 1767312000001,
      call_id: "call-1",
      turn_id: "01990000-1234-7111-8123-456789abcde0",
      command: ["touch", join(home, "executed")],
      cwd: new URL("file://" + home).href,
      parsed_cmd: [],
      source: "agent",
      exit_code: 0,
      stdout: "synthetic output",
      stderr: "",
      aggregated_output: "synthetic output",
      duration: { secs: 0, nanos: 1000000 },
      formatted_output: "synthetic output",
      status: "completed",
    }),
    row("response_item", {
      type: "function_call_output",
      call_id: "call-1",
      output: "synthetic output",
    }),
    event("item_completed", {
      thread_id: threadId,
      turn_id: "01990000-1234-7111-8123-456789abcde0",
      started_at_ms: 1767312000000,
      completed_at_ms: 1767312000001,
      item: {
        type: "FunctionCallOutput",
        id: "call-1",
        name: "exec_command",
        output: "synthetic output",
      },
    }),
    event("agent_message", {
      message: "synthetic response",
      phase: "final_answer",
    }),
    event("task_complete", {
      turn_id: "01990000-1234-7111-8123-456789abcde0",
      last_agent_message: "synthetic response",
      completed_at: 1767312001,
    }),
  ];
  const files = [join(dir, `rollout-2026-01-02T00-00-00-${threadId}.jsonl`)];
  await writeFile(files[0], lines.join("\n") + "\n");
  // 子代理没有用户消息，普通列表不会返回它。Guardian 则需单独查询父线程。
  const worktree = join(home, "worktree");
  await mkdir(worktree);
  for (const [id, subagent, cwd = home] of [
    [
      workerId,
      {
        thread_spawn: {
          parent_thread_id: threadId,
          depth: 1,
          agent_path: "/root/worker",
        },
      },
    ],
    [
      worktreeWorkerId,
      {
        thread_spawn: {
          parent_thread_id: threadId,
          depth: 1,
          agent_path: "/root/secondary",
        },
      },
      worktree,
    ],
    [guardianId, { other: "guardian" }],
  ]) {
    const metadata = row("session_meta", {
      id,
      timestamp,
      cwd,
      originator: "codex_cli_rs",
      cli_version: "0.179.0",
      model_provider: "openai",
      source: { subagent },
      parent_thread_id: threadId,
      thread_source: id === guardianId ? "guardian_review" : "subagent",
    });
    const file = join(dir, `rollout-2026-01-02T00-00-00-${id}.jsonl`);
    await writeFile(file, metadata + "\n");
    files.push(file);
  }
  return files;
}
test(
  "官方服务只读取合成历史，不启动智能体",
  { skip: !process.env.VIEWER_TEST_CODEX, timeout: 30000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), "viewer-history-"));
    const requests = [];
    const mock = createServer((req, res) => {
      requests.push(req.url);
      res.writeHead(404).end();
    });
    mock.listen(0, "127.0.0.1");
    await once(mock, "listening");
    t.after(async () => {
      mock.close();
      await rm(home, { recursive: true, force: true });
    });
    const files = await fixture(home);
    const sources = () => Promise.all(files.map((file) => readFile(file)));
    const original = await sources();
    const base = "http://127.0.0.1:" + mock.address().port;
    await writeFile(
      join(home, "config.toml"),
      `openai_base_url = "${base}/v1"\nchatgpt_base_url = "${base}"\n`,
    );
    const child = spawn(
      process.env.VIEWER_TEST_CODEX,
      [
        "app-server",
        "--stdio",
        "-c",
        "analytics.enabled=false",
        "-c",
        "features.plugins=false",
        "-c",
        "features.statsig_gates=false",
      ],
      {
        cwd: home,
        env: {
          PATH: process.env.PATH,
          HOME: home,
          CODEX_HOME: home,
          CODEX_SQLITE_HOME: home,
          CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED: "1",
          OPENAI_BASE_URL: base + "/v1",
          OPENAI_API_KEY: "synthetic",
          HTTPS_PROXY: base,
          HTTP_PROXY: base,
          NO_PROXY: "127.0.0.1",
        },
      },
    );
    let errors = "";
    child.stderr.on("data", (b) => {
      errors += b.toString().slice(-500);
    });
    const closed = once(child, "close");
    let id = 0;
    const lines = createInterface({ input: child.stdout })[
      Symbol.asyncIterator
    ]();
    const send = (m) => child.stdin.write(JSON.stringify(m) + "\n");
    const notifications = [];
    let expectedItems;
    async function rpc(method, params) {
      send({ method, id: ++id, params });
      for (;;) {
        const line = await lines.next();
        assert.ok(!line.done, errors.slice(-600));
        const msg = JSON.parse(line.value);
        if (msg.method) {
          notifications.push(msg.method);
          continue;
        }
        assert.equal(msg.id, id);
        assert.ok(!msg.error, JSON.stringify(msg.error));
        return msg.result;
      }
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
    try {
      await rpc("initialize", {
        clientInfo: { name: "trajectory_viewer_test", version: "1.0.0" },
      });
      send({ method: "initialized" });
      assert.deepEqual((await rpc("thread/loaded/list", {})).data, []);
      const list = await rpc("thread/list", { modelProviders: [] });
      assert.equal(list.data[0]?.id, threadId);
      const { thread } = await rpc("thread/read", {
        threadId,
        includeTurns: false,
      });
      assert.equal(thread.status.type, "notLoaded");
      const full = await rpc("thread/read", { threadId, includeTurns: true });

      const turns = await rpc("thread/turns/list", {
        threadId,
        itemsView: "full",
      });
      const items = turns.data.flatMap((turn) => turn.items);
      assert.equal(thread.status.type, "notLoaded");
      assert.equal(full.thread.status.type, "notLoaded");
      assert.deepEqual(
        items,
        full.thread.turns.flatMap((t) => t.items),
      );
      assert.doesNotMatch(
        JSON.stringify(items),
        /synthetic-(developer|world|skills|mcp)-86/,
      );
      assert.equal(items[0].content[0].text, "synthetic question");
      assert.equal(
        items.find(
          (i) => i.type === "functionCallOutput" && i.name === "exec_command",
        )?.output,
        "synthetic output",
      );
      expectedItems = items;
      assert.equal(items.at(-1).text, "synthetic response");
      assert.deepEqual((await rpc("thread/loaded/list", {})).data, []);
      assert.ok(
        !notifications.some((m) => /^(thread|turn|item)\/started/.test(m)),
      );
    } finally {
      child.stdin.end();
      const [code] = await closed;
      clearTimeout(timer);
      assert.equal(code, 0, errors.slice(-600));
    }
    const { createAppServer } = await import("@codex-trajectory/server");
    const configDir = join(home, "viewer-config");
    await mkdir(configDir);
    await writeFile(
      join(configDir, "pinned-projects.json"),
      JSON.stringify({ pinnedProjects: [home] }),
    );
    const official = createAppServer({
      configDir,
      home,
      historyCompat: false,
      binary: process.env.VIEWER_TEST_CODEX,
    });
    official.listen(0, "127.0.0.1");
    await once(official, "listening");
    try {
      const url =
        "http://127.0.0.1:" + official.address().port + "/api/sessions";
      const sessions = await (await fetch(url)).json();
      const session = sessions.find((s) => s.threadId === threadId);
      const detail = await (await fetch(url + "/" + session.id)).json();
      assert.equal(detail.localHistory, undefined);
      assert.deepEqual(
        detail.turns.flatMap((turn) => turn.items),
        expectedItems,
      );
    } finally {
      await new Promise((resolve) => official.close(resolve));
    }
    const app = createAppServer({
      historyCompat: true,
      configDir,
      home,
      binary: process.env.VIEWER_TEST_CODEX,
    });
    app.listen(0, "127.0.0.1");
    await once(app, "listening");
    try {
      const api = "http://127.0.0.1:" + app.address().port + "/api/sessions";
      const directory = new URL("/api/projects", api);
      const projects = await (await fetch(directory)).json();
      assert.equal(projects.length, 1);
      assert.equal(projects[0].sessionCount, 4);
      assert.equal(projects[0].rootSessionCount, 1);
      const projectUrl = directory.href + "/" + projects[0].id + "/sessions";
      const rows = await (await fetch(projectUrl)).json();
      assert.deepEqual(
        rows.map((row) => row.threadId).sort(),
        [threadId, workerId, guardianId, worktreeWorkerId].sort(),
      );
      assert.ok(rows.every((row) => row.projectCwd === projects[0].cwd));
      assert.ok(rows.every((row) => row.title && row.id));
      const list = await (await fetch(api)).json();
      const byId = new Map(list.map((s) => [s.threadId, s]));
      assert.deepEqual(
        list.map((s) => s.threadId).sort(),
        [threadId, workerId, guardianId, worktreeWorkerId].sort(),
      );
      assert.equal(byId.get(workerId).agent.agentPath, "/root/worker");
      assert.equal(
        byId.get(worktreeWorkerId).agent.agentPath,
        "/root/secondary",
      );
      assert.equal(byId.get(guardianId).guardian, true);
      assert.equal(byId.get(guardianId).agent, null);
      for (const id of [workerId, worktreeWorkerId, guardianId]) {
        const session = byId.get(id);
        assert.equal(session.parentThreadId, threadId);
        const result = await (await fetch(api + "/" + session.id)).json();
        assert.equal(result.thread?.id, id);
        assert.equal(result.thread.status.type, "notLoaded");
      }
      const detail = await (
        await fetch(api + "/" + byId.get(threadId).id)
      ).json();
      assert.equal(
        detail.thread?.status.type,
        "notLoaded",
        JSON.stringify(detail),
      );
      assert.deepEqual(detail.attachments, []);
      assert.equal(detail.goal, null);
      assert.deepEqual(
        detail.turns.flatMap((turn) =>
          turn.items.filter((i) => i.type !== "localHistory"),
        ),
        expectedItems,
      );
      assert.equal(
        detail.localHistory.status,
        "complete",
        detail.localHistory.reason,
      );
      const local = detail.turns.flatMap((turn) =>
        turn.items.filter((i) => i.type === "localHistory"),
      );
      for (const name of ["developer", "world", "skills", "mcp"])
        assert.ok(
          JSON.stringify(local).includes("synthetic-" + name + "-86"),
          name,
        );
      assert.equal(
        local.filter(
          (i) => i.event === "user_message" || i.event === "agent_message",
        ).length,
        0,
      );
    } finally {
      await new Promise((resolve) => app.close(resolve));
    }
    assert.ok(!requests.some((url) => /responses|completions/.test(url)));
    assert.deepEqual(await sources(), original);
    await assert.rejects(access(join(home, "executed")), { code: "ENOENT" });
  },
);
