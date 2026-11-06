const escapeCharacter = String.fromCharCode(0x1b);
// 显式构造 ESC，避免把终端控制字符嵌入正则字面量。
const ansiControlSequence = new RegExp(
  `${escapeCharacter}\\[[0-9;]*[A-Za-z]`,
  "g",
);

function forwardLines(stream, onLine) {
  let pending = "";
  stream.on("data", (chunk) => {
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/);
    pending = lines.pop();
    for (const line of lines) onLine(line);
  });
  stream.on("end", () => {
    if (pending) onLine(pending);
  });
}

export function signalDevelopmentChild(child, signal) {
  try {
    if (process.platform !== "win32" && child.pid)
      process.kill(-child.pid, signal);
    else if (child.exitCode === null && child.signalCode === null)
      child.kill(signal);
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

export class DevelopmentProcess {
  stageReady = false;
  finished = false;

  constructor(stage, session) {
    this.stage = stage;
    this.session = session;
    this.ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });
    this.closed = new Promise((resolve) => {
      this.resolveClosed = resolve;
    });
    this.child = session.options.spawnProcess(process.execPath, stage.args, {
      cwd: stage.cwd,
      env: session.options.environment,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.attachOutput();
    this.attachLifetime();
    if (!stage.readiness) this.markReady();
  }

  attachOutput() {
    forwardLines(this.child.stdout, (line) => this.outputLine(line, true));
    forwardLines(this.child.stderr, (line) => this.outputLine(line, false));
  }

  outputLine(value, fromStdout) {
    const destination = fromStdout
      ? this.session.options.stdout
      : this.session.options.stderr;
    destination.write(`[${this.stage.label}] ${value}\n`);
    this.session.readLine(
      this,
      value.replace(ansiControlSequence, "").trim(),
      fromStdout,
    );
  }

  markReady() {
    const wasReady = this.stageReady;
    this.stageReady = true;
    this.resolveReady();
    return wasReady;
  }

  attachLifetime() {
    this.child.once("error", () => {
      const message = `${this.stage.label} could not start`;
      this.rejectReady(new Error(message));
      this.session.fail(message);
    });
    this.child.once("exit", (code, signal) => {
      if (this.session.stopping) return;
      const message = `${this.stage.label} exited before development stopped (${signal ?? code})`;
      this.rejectReady(new Error(message));
      this.session.fail(message, code);
    });
    // close 表示子进程和其输出流均已收尾；Promise 在启动时创建，退出后不会重新订阅 exit。
    this.child.once("close", () => {
      this.finished = true;
      this.resolveClosed();
    });
  }
}
