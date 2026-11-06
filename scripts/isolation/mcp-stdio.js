import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

function sendMessage(child, message) {
  child.stdin.write(JSON.stringify(message) + "\n");
}

function initialize(child) {
  sendMessage(child, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "isolation", version: "1.0.0" },
    },
  });
}

function acceptProtocolResponse(child, message) {
  if (message.id === 1) {
    assert.ok(message.result?.serverInfo);
    sendMessage(child, { jsonrpc: "2.0", method: "notifications/initialized" });
    sendMessage(child, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    return false;
  }
  if (message.id !== 2) return false;
  assert.equal(message.result.tools.length, 8);
  assert.ok(
    message.result.tools.every((tool) => tool.annotations?.readOnlyHint),
  );
  return true;
}

function readProtocolLines(stream, { onMessage, onError }) {
  let pending = "";
  const onData = (chunk) => {
    pending += chunk;
    try {
      let newline;
      while ((newline = pending.indexOf("\n")) >= 0) {
        const message = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        onMessage(message);
      }
    } catch (error) {
      onError(error);
    }
  };
  stream.on("data", onData);
  return () => stream.removeListener("data", onData);
}

function waitForTools(child, readStderr) {
  return new Promise((resolve, reject) => {
    const finish = (error) => {
      clearTimeout(timer);
      removeReader();
      child.removeListener("error", finish);
      child.removeListener("exit", onExit);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(
      () =>
        finish(
          new Error(
            "Isolated MCP initialize/tools-list timed out: " + readStderr(),
          ),
        ),
      10000,
    );
    const onExit = (code) =>
      finish(
        new Error("Isolated MCP exited early (" + code + "): " + readStderr()),
      );
    const removeReader = readProtocolLines(child.stdout, {
      onMessage: (message) => {
        if (acceptProtocolResponse(child, message)) finish();
      },
      onError: finish,
    });
    child.once("error", finish);
    child.once("exit", onExit);
    initialize(child);
  });
}

async function stopChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null)
    return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
  await exited;
  clearTimeout(timeout);
}

export async function verifyMcpStdio(directory, env) {
  const manifest = JSON.parse(
    await readFile(path.join(directory, "package.json"), "utf8"),
  );
  assert.equal(manifest.scripts.start, "node dist/index.js");
  const child = spawn(process.execPath, ["dist/index.js"], {
    cwd: directory,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  try {
    await waitForTools(child, () => stderr);
    assert.equal(stderr, "");
  } finally {
    // 即使协议断言失败也必须回收本次创建的进程；超时后升级为 SIGKILL。
    await stopChild(child);
  }
}
