import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const compilerReady = /Found 0 errors\. Watching for file changes\./;
const serverReady =
  /^Codex trajectory viewer listening on http:\/\/127\.0\.0\.1:\d+$/;
const logServerReady =
  /^Codex log server listening on http:\/\/127\.0\.0\.1:\d+$/;
const webReady = /\bLocal:\s+(http:\/\/127\.0\.0\.1:\d+\/\S*)/;

function terminate(child, signal) {
  try {
    if (process.platform !== "win32" && child.pid)
      process.kill(-child.pid, signal);
    else if (child.exitCode === null && child.signalCode === null)
      child.kill(signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

/** Start only this invocation's watchers, then expose their startup and lifetime. */
export function startDevelopment({
  root = projectRoot,
  serverOnly = false,
  logs = false,
  environment = process.env,
  spawnProcess = spawn,
  signalSource = process,
  stdout = process.stdout,
  stderr = process.stderr,
} = {}) {
  const children = [];
  const serverRoot = path.join(root, logs ? "log-server" : "trajectory-server");
  const webRoot = path.join(root, logs ? "log-web" : "trajectory-web");
  const sharedRoot = path.join(root, "shared");
  const apiLabel = logs ? "logs-api" : "api";
  const webLabel = logs ? "logs-web" : "web";
  let webUrl;
  let stopping = false;
  let stopPromise;
  let resolveReady;
  let rejectReady;
  let resolveDone;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  const done = new Promise((resolve) => {
    resolveDone = resolve;
  });
  // A stop during startup is observable through ready without becoming an
  // unhandled rejection for callers that only need the lifetime promise.
  ready.catch(() => {});

  const signalHandlers = new Map();
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    const handler = () => {
      void stop(signal, code);
    };
    signalHandlers.set(signal, handler);
    signalSource.on(signal, handler);
  }

  async function stop(signal = "SIGTERM", exitCode = 0) {
    if (stopPromise) return stopPromise;
    stopping = true;
    rejectReady(new Error("Development startup stopped"));
    for (const child of children)
      child.rejectReady(new Error("Development startup stopped"));
    stopPromise = (async () => {
      for (const record of children) {
        try {
          if (!record.finished) terminate(record.child, signal);
        } catch {
          stderr.write(`[dev] Could not signal ${record.label}\n`);
        }
      }
      const timeout = setTimeout(() => {
        for (const record of children) {
          try {
            if (!record.finished) terminate(record.child, "SIGKILL");
          } catch {
            stderr.write(`[dev] Could not stop ${record.label}\n`);
          }
        }
      }, 3000);
      await Promise.all(children.map((record) => record.closed));
      clearTimeout(timeout);
      for (const [signal, handler] of signalHandlers)
        signalSource.removeListener(signal, handler);
      resolveDone(exitCode);
    })();
    return stopPromise;
  }

  function fail(message, code = 1) {
    if (stopping) return;
    stderr.write(`[dev] ${message}\n`);
    rejectReady(new Error(message));
    void stop("SIGTERM", code || 1);
  }

  function announceWeb() {
    if (!stopping && webUrl)
      stdout.write(`[dev] ${logs ? "日志" : "轨迹"} Web 已就绪：${webUrl}\n`);
  }

  function launch(label, args, readiness, cwd = root) {
    if (stopping)
      return Promise.reject(new Error("Development startup stopped"));
    const child = spawnProcess(process.execPath, args, {
      cwd,
      env: environment,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    let resolveStage;
    let rejectStage;
    let resolveClosed;
    let stageReady = false;
    const stage = new Promise((resolve, reject) => {
      resolveStage = resolve;
      rejectStage = reject;
    });
    const closed = new Promise((resolve) => {
      resolveClosed = resolve;
    });
    const record = {
      child,
      label,
      closed,
      rejectReady: rejectStage,
      finished: false,
    };
    children.push(record);
    function forward(stream, destination, canBeReady) {
      let pending = "";
      function line(value) {
        destination.write(`[${label}] ${value}\n`);
        const ansiControlSequence = new RegExp(
          String.fromCharCode(27) + "\\[[0-9;]*[A-Za-z]",
          "g",
        );
        const plain = value.replace(ansiControlSequence, "").trim();
        if (
          label === apiLabel &&
          !stageReady &&
          /^Failed running\b/.test(plain)
        ) {
          rejectStage(new Error(`${apiLabel} failed before listening`));
          fail(`${apiLabel} failed before listening`);
        }
        const match = canBeReady && readiness?.exec(plain);
        if (match) {
          const wasReady = stageReady;
          stageReady = true;
          if (label === webLabel) {
            webUrl = match[1];
            if (wasReady) announceWeb();
          } else if (label === apiLabel) announceWeb();
          resolveStage();
        }
      }
      stream.on("data", (chunk) => {
        pending += chunk.toString();
        const lines = pending.split(/\r?\n/);
        pending = lines.pop();
        for (const value of lines) line(value);
      });
      stream.on("end", () => {
        if (pending) line(pending);
      });
    }
    forward(child.stdout, stdout, true);
    forward(child.stderr, stderr, false);
    child.once("error", () => {
      rejectStage(new Error(`${label} could not start`));
      fail(`${label} could not start`);
    });
    child.once("exit", (code, signal) => {
      if (!stopping) {
        const message = `${label} exited before development stopped (${signal ?? code})`;
        rejectStage(new Error(message));
        fail(message, code);
      }
    });
    child.once("close", () => {
      record.finished = true;
      resolveClosed();
    });
    if (!readiness) {
      stageReady = true;
      resolveStage();
    }
    return stage;
  }

  const watch = (config, project = serverRoot) => [
    path.join(project, "node_modules/typescript/bin/tsc"),
    "-p",
    config,
    "--watch",
    "--preserveWatchOutput",
    "--pretty",
    "false",
    "--locale",
    "en",
  ];
  void (async () => {
    try {
      if (!logs)
        await launch(
          "shared",
          watch("tsconfig.json", sharedRoot),
          compilerReady,
          sharedRoot,
        );
      await launch(
        logs ? "logs-types" : "server-types",
        watch("tsconfig.server.json"),
        compilerReady,
        serverRoot,
      );
      await launch(
        apiLabel,
        ["--watch", "--watch-preserve-output", "server-dist/index.js"],
        logs ? logServerReady : serverReady,
        serverRoot,
      );
      if (!serverOnly)
        await launch(
          webLabel,
          [
            path.join(webRoot, "node_modules/vite/bin/vite.js"),
            "--host",
            "127.0.0.1",
          ],
          webReady,
          webRoot,
        );
      announceWeb();
      resolveReady();
    } catch (error) {
      if (!stopping) fail(error.message);
    }
  })();

  return { ready, done, stop };
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const args = process.argv.slice(2);
  if (
    args.some((argument) => !["--server-only", "--logs"].includes(argument)) ||
    new Set(args).size !== args.length
  ) {
    console.error("Usage: node scripts/dev.js [--server-only] [--logs]");
    process.exitCode = 1;
  } else {
    const development = startDevelopment({
      serverOnly: args.includes("--server-only"),
      logs: args.includes("--logs"),
    });
    void development.done.then((code) => {
      process.exitCode = code;
    });
  }
}
