import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { spawn } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { serveHarness } from "../browser/manual.js";

test("手工 serve 接收子进程中的 SIGINT 或 SIGTERM，并等待启动清理完成", async (t) => {
  for (const [signal, expectedCode] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    const root = await makeFixture(t);
    const cleanupMarker = path.join(root, "startup-cleanup.txt");
    const child = spawn(
      process.execPath,
      ["--input-type=module", "-e", manualSignalScript()],
      {
        cwd: root,
        env: {
          ...process.env,
          HOME: root,
          CODEX_HOME: path.join(root, "unused-codex-home"),
          TEST_CLEANUP_MARKER: cleanupMarker,
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const captured = captureChild(child);
    const timeout = setTimeout(() => child.kill("SIGKILL"), 5000);

    try {
      await captured.waitForText("factory-started");
      child.kill(signal);
      const result = await captured.exit;
      assert.equal(result.code, expectedCode, captured.output);
      assert.equal(result.signal, null, captured.output);
      assert.equal(await readFile(cleanupMarker, "utf8"), signal);
      assert.match(captured.output, /temporary fixtures removed/);
    } finally {
      clearTimeout(timeout);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await captured.exit;
      }
    }
  }
});

test("手工 serve 清理已返回的 harness，并同时保留写入与清理错误", async (t) => {
  const root = await makeFixture(t);
  const blockedArtifactPath = path.join(root, "artifact-file");
  await writeFile(blockedArtifactPath, "not a directory");
  const processApi = new EventEmitter();
  let cleanupCalls = 0;
  const harness = {
    ...makeHarness(root, async () => {
      cleanupCalls += 1;
      return {
        tempRootRemoved: false,
        fixturesUnchanged: true,
        errors: ["synthetic server close failure"],
      };
    }),
    artifactDir: blockedArtifactPath,
  };

  await assert.rejects(
    serveHarness(root, "main", {
      processApi,
      createHarness: async () => harness,
    }),
    (error) => {
      assert.match(error.message, /ENOTDIR|not a directory/i);
      assert.match(error.message, /synthetic server close failure/);
      assert.match(
        error.message,
        /temporary fixtures\/profile directory was not removed/,
      );
      return true;
    },
  );
  assert.equal(cleanupCalls, 1);
  assert.equal(processApi.exitCode, undefined);
  assert.equal(processApi.listenerCount("SIGINT"), 0);
  assert.equal(processApi.listenerCount("SIGTERM"), 0);
});

test("实际 harness 保留启动 AbortError，并删除临时目录", async (t) => {
  const root = await makeFixture(t);
  const label = "abort-" + randomUUID();
  const prefix = "codex-trajectory-viewer-" + label + "-";
  const temporaryRoot = path.join(root, "temporary");
  const resultPath = path.join(root, "startup-result.json");
  await mkdir(temporaryRoot);
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", harnessAbortScript()],
    {
      cwd: root,
      env: {
        ...process.env,
        HOME: root,
        CODEX_HOME: path.join(root, "unused-codex-home"),
        TMPDIR: temporaryRoot,
        TEST_ROOT: root,
        TEST_HARNESS_LABEL: label,
        TEST_RESULT_PATH: resultPath,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const captured = captureChild(child);
  const timeout = setTimeout(() => child.kill("SIGKILL"), 5000);

  try {
    const result = await captured.exit;
    assert.equal(result.code, 143, captured.output);
    assert.equal(result.signal, null, captured.output);
    assert.deepEqual(JSON.parse(await readFile(resultPath, "utf8")), {
      name: "AbortError",
      message: "synthetic startup cancellation",
    });
    assert.deepEqual(
      (await readdir(temporaryRoot)).filter((entry) =>
        entry.startsWith(prefix),
      ),
      [],
    );
  } finally {
    clearTimeout(timeout);
    if (child.exitCode === null && child.signalCode === null) {
      child.kill("SIGKILL");
      await captured.exit;
    }
  }
});

async function makeFixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "ctv-browser-manual-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function makeHarness(root, cleanup) {
  return {
    artifactDir: root,
    tempRoot: path.join(root, "fixtures"),
    url: "http://127.0.0.1:12345",
    origin: "http://127.0.0.1:12345",
    cleanup,
  };
}

function manualSignalScript() {
  const moduleUrl = new URL("../browser/manual.js", import.meta.url).href;
  return [
    "import { serveHarness } from " + JSON.stringify(moduleUrl) + ";",
    "const marker = process.env.TEST_CLEANUP_MARKER;",
    'await serveHarness(process.cwd(), "main", {',
    "  createHarness: async ({ signal }) => new Promise((resolve, reject) => {",
    "    const keepAlive = setInterval(() => {}, 1000);",
    '    signal.addEventListener("abort", async () => {',
    "      clearInterval(keepAlive);",
    '      await import("node:fs/promises").then(({ writeFile }) => writeFile(marker, signal.reason.message.endsWith("SIGINT") ? "SIGINT" : "SIGTERM"));',
    "      reject(signal.reason);",
    "    }, { once: true });",
    '    console.log("factory-started");',
    "  })",
    "});",
  ].join("\n");
}

function harnessAbortScript() {
  const moduleUrl = new URL("../browser/harness.js", import.meta.url).href;
  return [
    'import { readdir, writeFile } from "node:fs/promises";',
    'import path from "node:path";',
    "import { createBrowserHarness } from " + JSON.stringify(moduleUrl) + ";",
    "const label = process.env.TEST_HARNESS_LABEL;",
    'const prefix = "codex-trajectory-viewer-" + label + "-";',
    'const reason = new Error("synthetic startup cancellation");',
    'reason.name = "AbortError";',
    "const controller = new AbortController();",
    'process.on("SIGTERM", () => controller.abort(reason));',
    "let monitoring = true;",
    "async function interruptAfterTemporaryRootExists() {",
    "  while (monitoring) {",
    "    const entries = await readdir(process.env.TMPDIR);",
    "    if (entries.some((entry) => entry.startsWith(prefix))) {",
    '      process.kill(process.pid, "SIGTERM");',
    "      return;",
    "    }",
    "    await new Promise((resolve) => setTimeout(resolve, 1));",
    "  }",
    "}",
    "const monitor = interruptAfterTemporaryRootExists();",
    "try {",
    "  await createBrowserHarness({",
    '    artifactRoot: path.join(process.env.TEST_ROOT, "artifacts"),',
    "    label,",
    "    signal: controller.signal,",
    "  });",
    '  await writeFile(process.env.TEST_RESULT_PATH, JSON.stringify({ name: "unexpected-success" }));',
    "  process.exitCode = 2;",
    "} catch (error) {",
    "  await writeFile(process.env.TEST_RESULT_PATH, JSON.stringify({ name: error.name, message: error.message }));",
    "  process.exitCode = error === reason ? 143 : 1;",
    "} finally {",
    "  monitoring = false;",
    "  await monitor;",
    "}",
  ].join("\n");
}

function captureChild(child) {
  let output = "";
  let exitResult;
  const outputWaiters = new Set();
  const exit = new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      exitResult = { code, signal };
      resolve(exitResult);
      for (const waiter of outputWaiters) {
        waiter.reject(
          new Error("Child exited before producing expected output: " + output),
        );
      }
      outputWaiters.clear();
    });
  });

  const capture = (chunk) => {
    output += chunk;
    for (const waiter of outputWaiters) {
      if (output.includes(waiter.text)) {
        waiter.resolve(output);
        outputWaiters.delete(waiter);
      }
    }
  };
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", capture);
  child.stderr.on("data", capture);

  return {
    get output() {
      return output;
    },
    exit,
    waitForText(text) {
      if (output.includes(text)) return Promise.resolve(output);
      if (exitResult) {
        return Promise.reject(
          new Error("Child exited before producing expected output: " + output),
        );
      }
      return new Promise((resolve, reject) =>
        outputWaiters.add({ text, resolve, reject }),
      );
    },
  };
}
