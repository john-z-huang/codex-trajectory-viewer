import { access, stat } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { repositoryRoot, parseInstallArgs, installationPlan } from "./plan.js";
import { InstallFailure, run } from "./cli.js";
import {
  readConfiguration,
  rejectConflict,
  sameConfiguration,
} from "./configuration.js";

export { parseInstallArgs, installationPlan } from "./plan.js";
export { InstallFailure } from "./cli.js";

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
  if (options.dryRun) return printDryRun(options, plan, output);
  const execution = { root, environment };
  await requirePrerequisites(plan, execution);
  const previous = await readConfiguration(options, plan, execution);
  rejectConflict(previous, options, plan);
  await runSetup(plan, execution, output);
  await requireRuntime(plan);
  const alreadyRegistered = await registerAndVerify(options, plan, execution);
  output(
    `MCP ${options.name} ${alreadyRegistered ? "已是相同配置" : "登记成功"}（stdio）；未启动 HTTP Server。`,
  );
  output(
    "数据工具首次调用时自动启动本机轨迹分析服务，无需手动运行 npm start。可用 status_trajectory_server / stop_trajectory_server 查看或关闭本 MCP 创建的服务。",
  );
  output(
    `回读：${JSON.stringify(["codex", ...plan.verify.args])}；打开 Codex 后用 /mcp 检查工具连接。`,
  );
  return { dryRun: false, alreadyRegistered };
}

function printDryRun(options, plan, output) {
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

async function requirePrerequisites(plan, execution) {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (!(major >= 23 || (major === 22 && minor >= 13)))
    throw new InstallFailure(
      "node_version",
      "需要 Node.js ^22.13.0 或 >=23.0.0。",
    );
  await access(plan.node, constants.X_OK).catch(() => {
    throw new InstallFailure("node_missing", "当前 Node 可执行文件不可用。");
  });
  const probes = [
    { command: "codex", args: ["--version"] },
    ...(plan.setup.length > 0 ? [{ command: "npm", args: ["--version"] }] : []),
  ];
  for (const probe of probes) {
    if ((await run(probe.command, probe.args, execution)).code !== 0)
      throw new InstallFailure(
        "command_unavailable",
        `${probe.command} --version 失败，请先确认本机命令可运行。`,
      );
  }
}

async function runSetup(plan, execution, output) {
  for (const step of plan.setup) {
    output(`准备依赖/构建：${JSON.stringify([step.command, ...step.args])}`);
    if ((await run(step.command, step.args, execution)).code !== 0)
      throw new InstallFailure(
        "setup_failed",
        "依赖安装或构建失败；尚未登记 MCP。请先单独修复上方命令后重试。",
      );
  }
}

async function requireRuntime(plan) {
  const files = [
    plan.entry,
    path.join(
      plan.root,
      "trajectory-mcp/node_modules/@modelcontextprotocol/sdk/package.json",
    ),
    path.join(plan.root, "trajectory-mcp/node_modules/zod/package.json"),
    path.join(plan.root, "trajectory-server/server-dist/mcp-host.js"),
    path.join(
      plan.root,
      "trajectory-server/node_modules/@codex-trajectory/rollout-preview/dist/rollout-preview.js",
    ),
  ];
  for (const file of files) {
    const info = await stat(file).catch(() => null);
    if (!info?.isFile())
      throw new InstallFailure(
        "runtime_not_ready",
        "MCP 编译入口或运行依赖缺失；请先运行安装/构建，或移除 --skip-setup 后重试。",
      );
  }
}

async function registerAndVerify(options, plan, execution) {
  // 在官方 CLI 写配置前再次回读，拒绝覆盖安装过程中出现的同名冲突。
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
  return Boolean(current);
}
