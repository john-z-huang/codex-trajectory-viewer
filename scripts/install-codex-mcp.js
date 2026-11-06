import { spawn } from "node:child_process";
import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const DEFAULT_SERVER_URL = "http://127.0.0.1:4317";
const MAX_COMMAND_OUTPUT = 2 * 1024 * 1024;

class InstallFailure extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function parseInstallArgs(argv) {
  let values, tokens;
  try {
    ({ values, tokens } = parseArgs({
      args: argv,
      strict: true,
      allowPositionals: false,
      tokens: true,
      options: {
        name: { type: "string", default: "codex-trajectory" },
        "server-url": { type: "string", default: DEFAULT_SERVER_URL },
        "skip-setup": { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
      },
    }));
    for (const name of ["name", "server-url"])
      if (
        tokens.filter((token) => token.kind === "option" && token.name === name)
          .length > 1
      )
        throw new Error();
  } catch {
    throw new InstallFailure(
      "invalid_arguments",
      "参数无效。支持 --name、--server-url、--skip-setup、--dry-run。",
    );
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(values.name))
    throw new InstallFailure(
      "invalid_name",
      "--name 必须是 1–64 个 ASCII 字母、数字、下划线或连字符，并以字母或数字开头。",
    );
  const match = /^http:\/\/127\.0\.0\.1(?::(\d{1,5}))?\/?$/.exec(
    values["server-url"],
  );
  if (
    !match ||
    (match[1] !== undefined &&
      (Number(match[1]) < 1 || Number(match[1]) > 65535))
  )
    throw new InstallFailure(
      "invalid_server_url",
      "--server-url 仅支持无凭据、路径、查询和片段的 http://127.0.0.1:PORT。",
    );
  return {
    name: values.name,
    serverUrl: new URL(values["server-url"]).origin,
    skipSetup: values["skip-setup"],
    dryRun: values["dry-run"],
  };
}

export function installationPlan(
  options,
  root = repositoryRoot,
  node = process.execPath,
) {
  const entry = path.join(root, "trajectory-mcp/dist/index.js");
  const setup = options.skipSetup
    ? []
    : [
        ...["shared", "trajectory-server", "trajectory-mcp"].map((pkg) => ({
          command: "npm",
          args: ["--prefix", path.join(root, pkg), "ci"],
        })),
        ...["trajectory-server", "trajectory-mcp"].map((pkg) => ({
          command: "npm",
          args: ["--prefix", path.join(root, pkg), "run", "build"],
        })),
      ];
  return {
    root,
    entry,
    node,
    setup,
    register: {
      command: "codex",
      args: [
        "mcp",
        "add",
        options.name,
        "--env",
        `CTV_MCP_SERVER_URL=${options.serverUrl}`,
        "--env",
        "CTV_MCP_MANAGE_SERVER=1",
        "--",
        node,
        entry,
      ],
    },
    verify: { command: "codex", args: ["mcp", "get", options.name, "--json"] },
  };
}

function run(command, args, { root, environment }) {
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

function sameConfiguration(actual, options, plan) {
  const transport = actual?.transport;
  const env = transport?.env;
  return (
    actual?.name === options.name &&
    actual.enabled === true &&
    actual.disabled_reason == null &&
    actual.enabled_tools == null &&
    actual.disabled_tools == null &&
    actual.startup_timeout_sec == null &&
    actual.tool_timeout_sec == null &&
    transport?.type === "stdio" &&
    transport.command === plan.node &&
    Array.isArray(transport.args) &&
    transport.args.length === 1 &&
    transport.args[0] === plan.entry &&
    env &&
    typeof env === "object" &&
    !Array.isArray(env) &&
    Object.keys(env).length === 2 &&
    env.CTV_MCP_SERVER_URL === options.serverUrl &&
    env.CTV_MCP_MANAGE_SERVER === "1" &&
    (transport.env_vars == null ||
      (Array.isArray(transport.env_vars) && transport.env_vars.length === 0)) &&
    transport.cwd == null
  );
}

async function readConfiguration(options, plan, execution) {
  const result = await run(plan.verify.command, plan.verify.args, execution);
  if (result.code !== 0) {
    const missing = `No MCP server named '${options.name}' found.`;
    if ([missing, `Error: ${missing}`].includes(result.stderr.trim()))
      return null;
    throw new InstallFailure(
      "configuration_read_failed",
      "无法安全读取该名称的 Codex MCP 配置；未尝试登记或覆盖，请先检查 codex mcp get。原始配置和错误输出不会打印。",
    );
  }
  try {
    const value = JSON.parse(result.stdout);
    if (
      !value ||
      typeof value !== "object" ||
      Array.isArray(value) ||
      value.name !== options.name
    )
      throw new Error();
    return value;
  } catch {
    throw new InstallFailure(
      "invalid_configuration_response",
      "codex mcp get 未返回可识别的 JSON；未尝试覆盖配置。",
    );
  }
}

function rejectConflict(actual, options, plan) {
  if (actual && !sameConfiguration(actual, options, plan))
    throw new InstallFailure(
      "configuration_conflict",
      `同名 MCP ${options.name} 已存在且配置不同，未覆盖。请换用 --name，或手动检查 codex mcp get ${options.name} --json 后处理。`,
    );
}

export async function installCodexMcp(
  argv,
  {
    root = repositoryRoot,
    environment = process.env,
    output = (line) => process.stdout.write(line + "\n"),
  } = {},
) {
  const options = parseInstallArgs(argv);
  const plan = installationPlan(options, root);
  if (options.dryRun) {
    output(
      JSON.stringify(
        {
          dryRun: true,
          name: options.name,
          serverUrl: options.serverUrl,
          setup: plan.setup,
          inspect: plan.verify,
          register: plan.register,
          verify: plan.verify,
          note: "仅显示计划；不调用 npm/codex，不读取或写入 Codex 配置，不启动 HTTP Server。",
        },
        null,
        2,
      ),
    );
    return { dryRun: true };
  }
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (!(major >= 23 || (major === 22 && minor >= 13)))
    throw new InstallFailure(
      "node_version",
      "需要 Node.js ^22.13.0 或 >=23.0.0。",
    );
  const execution = { root, environment };
  await access(plan.node, constants.X_OK).catch(() => {
    throw new InstallFailure("node_missing", "当前 Node 可执行文件不可用。");
  });
  const probes = [
    { command: "codex", args: ["--version"] },
    ...(!options.skipSetup ? [{ command: "npm", args: ["--version"] }] : []),
  ];
  for (const probe of probes)
    if ((await run(probe.command, probe.args, execution)).code !== 0)
      throw new InstallFailure(
        "command_unavailable",
        `${probe.command} --version 失败，请先确认本机命令可运行。`,
      );
  const previous = await readConfiguration(options, plan, execution);
  rejectConflict(previous, options, plan);
  for (const step of plan.setup) {
    output(`准备依赖/构建：${JSON.stringify([step.command, ...step.args])}`);
    if ((await run(step.command, step.args, execution)).code !== 0)
      throw new InstallFailure(
        "setup_failed",
        "依赖安装或构建失败；尚未登记 MCP。请先单独修复上方命令后重试。",
      );
  }
  for (const file of [
    plan.entry,
    path.join(
      root,
      "trajectory-mcp/node_modules/@modelcontextprotocol/sdk/package.json",
    ),
    path.join(root, "trajectory-mcp/node_modules/zod/package.json"),
    path.join(root, "trajectory-server/server-dist/mcp-host.js"),
    path.join(
      root,
      "trajectory-server/node_modules/@codex-trajectory/rollout-preview/dist/rollout-preview.js",
    ),
  ]) {
    const info = await stat(file).catch(() => null);
    if (!info?.isFile())
      throw new InstallFailure(
        "runtime_not_ready",
        "MCP 编译入口或运行依赖缺失；请先运行安装/构建，或移除 --skip-setup 后重试。",
      );
  }
  // Recheck immediately before the official CLI mutation; never overwrite an observed conflicting entry.
  const current = await readConfiguration(options, plan, execution);
  rejectConflict(current, options, plan);
  if (
    !current &&
    (await run(plan.register.command, plan.register.args, execution)).code !== 0
  )
    throw new InstallFailure(
      "registration_failed",
      "codex mcp add 失败；配置可能已部分写入，请手动回读检查。本脚本不自动回滚或覆盖其他设置。",
    );
  const verified = await readConfiguration(options, plan, execution);
  if (!sameConfiguration(verified, options, plan))
    throw new InstallFailure(
      "registration_verification_failed",
      "登记后回读未通过；请运行 codex mcp get 检查。本脚本不自动回滚配置。",
    );
  output(
    `MCP ${options.name} ${current ? "已是相同配置" : "登记成功"}（stdio）；未启动 HTTP Server。`,
  );
  output(
    "数据工具首次调用时自动启动本机轨迹分析服务，无需手动运行 npm start。可用 status_trajectory_server / stop_trajectory_server 查看或关闭本 MCP 创建的服务。",
  );
  output(
    `回读：${JSON.stringify(["codex", ...plan.verify.args])}；打开 Codex 后用 /mcp 检查工具连接。`,
  );
  return { dryRun: false, alreadyRegistered: Boolean(current) };
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  installCodexMcp(process.argv.slice(2)).catch((error) => {
    const failure =
      error instanceof InstallFailure
        ? error
        : new InstallFailure(
            "installation_failed",
            "安装未完成；外部命令或文件不可用，未打印原始配置和错误。",
          );
    process.stderr.write(`${failure.code}: ${failure.message}\n`);
    process.exitCode = 1;
  });
}
