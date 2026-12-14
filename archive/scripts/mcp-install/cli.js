import { spawn } from "node:child_process";
import path from "node:path";

const MAX_COMMAND_OUTPUT = 2 * 1024 * 1024;

export class InstallFailure extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function run(command, args, { root, environment }) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: environment,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [],
      stderr = [];
    let size = 0,
      overflow = false;
    const collect = (target) => (chunk) => {
      size += chunk.length;
      if (size > MAX_COMMAND_OUTPUT) {
        overflow = true;
        child.kill("SIGTERM");
      } else target.push(chunk);
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    child.once("error", (error) =>
      reject(
        new InstallFailure(
          error.code === "ENOENT"
            ? `${path.basename(command)}_missing`
            : "command_failed",
          `无法执行 ${path.basename(command)}；请确认命令已安装并可从 PATH 运行。`,
        ),
      ),
    );
    child.once("close", (code, signal) => {
      if (overflow)
        reject(
          new InstallFailure(
            "command_output_limit",
            "外部命令输出超出上限，已停止本次命令。",
          ),
        );
      else
        resolve({
          code: signal ? 1 : (code ?? 1),
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
        });
    });
  });
}
