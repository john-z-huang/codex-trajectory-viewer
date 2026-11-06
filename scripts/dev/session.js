import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DevelopmentProcess, signalDevelopmentChild } from "./process.js";

const projectRoot = fileURLToPath(new URL("../../", import.meta.url));
const compilerReady = /Found 0 errors\. Watching for file changes\./;
const serverReady =
  /^Codex trajectory viewer listening on http:\/\/127\.0\.0\.1:\d+$/;
const logServerReady =
  /^Codex log server listening on http:\/\/127\.0\.0\.1:\d+$/;
const webReady = /\bLocal:\s+(http:\/\/127\.0\.0\.1:\d+\/\S*)/;

function compilerStage(cwd, label, config) {
  return {
    kind: "compiler",
    label,
    cwd,
    readiness: compilerReady,
    args: [
      path.join(cwd, "node_modules/typescript/bin/tsc"),
      "-p",
      config,
      "--watch",
      "--preserveWatchOutput",
      "--pretty",
      "false",
      "--locale",
      "en",
    ],
  };
}

class DevelopmentSession {
  children = [];
  stopping = false;
  signalHandlers = new Map();

  constructor(options) {
    this.options = options;
    this.serverRoot = path.join(
      options.root,
      options.logs ? "log-server" : "trajectory-server",
    );
    this.webRoot = path.join(
      options.root,
      options.logs ? "log-web" : "trajectory-web",
    );
    this.sharedRoot = path.join(options.root, "shared");
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.done = new Promise((resolve) => {
      this.resolveDone = resolve;
    });
    // 只等待 done 的调用者也不会因启动期停止产生未处理 rejection；ready 仍保留原失败。
    this.ready.catch(() => {});
    this.listenForSignals();
  }

  async start() {
    const { logs, serverOnly } = this.options;
    try {
      if (!logs)
        await this.launch(
          compilerStage(this.sharedRoot, "shared", "tsconfig.json"),
        );
      await this.launch(
        compilerStage(
          this.serverRoot,
          logs ? "logs-types" : "server-types",
          "tsconfig.server.json",
        ),
      );
      await this.launch({
        kind: "api",
        label: logs ? "logs-api" : "api",
        cwd: this.serverRoot,
        readiness: logs ? logServerReady : serverReady,
        args: ["--watch", "--watch-preserve-output", "server-dist/index.js"],
      });
      if (!serverOnly)
        await this.launch({
          kind: "web",
          label: logs ? "logs-web" : "web",
          cwd: this.webRoot,
          readiness: webReady,
          args: [
            path.join(this.webRoot, "node_modules/vite/bin/vite.js"),
            "--host",
            "127.0.0.1",
          ],
        });
      this.announceWeb();
      this.resolveReady();
    } catch (error) {
      if (!this.stopping) this.fail(error.message);
    }
  }

  launch(stage) {
    if (this.stopping)
      return Promise.reject(new Error("Development startup stopped"));
    const child = new DevelopmentProcess(stage, this);
    this.children.push(child);
    return child.ready;
  }

  readLine(record, line, fromStdout) {
    if (
      record.stage.kind === "api" &&
      !record.stageReady &&
      /^Failed running\b/.test(line)
    ) {
      const message = `${record.stage.label} failed before listening`;
      record.rejectReady(new Error(message));
      this.fail(message);
    }
    const match = fromStdout && record.stage.readiness?.exec(line);
    if (!match) return;
    const wasReady = record.markReady();
    if (record.stage.kind === "web") {
      this.webUrl = match[1];
      if (wasReady) this.announceWeb();
    } else if (record.stage.kind === "api") this.announceWeb();
  }

  announceWeb() {
    if (!this.stopping && this.webUrl)
      this.options.stdout.write(
        `[dev] ${this.options.logs ? "日志" : "轨迹"} Web 已就绪：${this.webUrl}\n`,
      );
  }

  fail(message, code = 1) {
    if (this.stopping) return;
    this.options.stderr.write(`[dev] ${message}\n`);
    this.rejectReady(new Error(message));
    void this.stop("SIGTERM", code || 1);
  }

  listenForSignals() {
    for (const [signal, code] of [
      ["SIGINT", 130],
      ["SIGTERM", 143],
    ]) {
      const handler = () => {
        void this.stop(signal, code);
      };
      this.signalHandlers.set(signal, handler);
      this.options.signalSource.on(signal, handler);
    }
  }

  async stop(signal = "SIGTERM", exitCode = 0) {
    if (this.stopPromise) return this.stopPromise;
    this.stopping = true;
    this.rejectReady(new Error("Development startup stopped"));
    for (const child of this.children)
      child.rejectReady(new Error("Development startup stopped"));
    this.stopPromise = this.closeChildren(signal, exitCode);
    return this.stopPromise;
  }

  signalChildren(signal, action) {
    for (const record of this.children) {
      try {
        if (!record.finished) signalDevelopmentChild(record.child, signal);
      } catch {
        this.options.stderr.write(
          `[dev] Could not ${action} ${record.stage.label}\n`,
        );
      }
    }
  }

  async closeChildren(signal, exitCode) {
    this.signalChildren(signal, "signal");
    const timeout = setTimeout(
      () => this.signalChildren("SIGKILL", "stop"),
      3000,
    );
    await Promise.all(this.children.map((record) => record.closed));
    clearTimeout(timeout);
    for (const [name, handler] of this.signalHandlers)
      this.options.signalSource.removeListener(name, handler);
    this.resolveDone(exitCode);
  }
}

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
  const session = new DevelopmentSession({
    root,
    serverOnly,
    logs,
    environment,
    spawnProcess,
    signalSource,
    stdout,
    stderr,
  });
  void session.start();
  return {
    ready: session.ready,
    done: session.done,
    stop: session.stop.bind(session),
  };
}
