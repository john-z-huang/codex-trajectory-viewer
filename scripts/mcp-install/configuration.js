import { InstallFailure, run } from "./cli.js";

export function sameConfiguration(actual, options, plan) {
  return (
    matchesServerSettings(actual, options.name) &&
    matchesStdioCommand(actual?.transport, plan) &&
    matchesManagedEnvironment(actual?.transport?.env, options.serverUrl) &&
    usesDefaultProcessSettings(actual?.transport)
  );
}

function matchesServerSettings(actual, name) {
  if (!actual) return false;
  return (
    actual.name === name &&
    actual.enabled === true &&
    actual.disabled_reason == null &&
    actual.enabled_tools == null &&
    actual.disabled_tools == null &&
    actual.startup_timeout_sec == null &&
    actual.tool_timeout_sec == null
  );
}

function matchesStdioCommand(transport, plan) {
  return (
    transport?.type === "stdio" &&
    transport.command === plan.node &&
    Array.isArray(transport.args) &&
    transport.args.length === 1 &&
    transport.args[0] === plan.entry
  );
}

function matchesManagedEnvironment(environment, serverUrl) {
  return (
    environment &&
    typeof environment === "object" &&
    !Array.isArray(environment) &&
    Object.keys(environment).length === 2 &&
    environment.CTV_MCP_SERVER_URL === serverUrl &&
    environment.CTV_MCP_MANAGE_SERVER === "1"
  );
}

function usesDefaultProcessSettings(transport) {
  return (
    (transport.env_vars == null ||
      (Array.isArray(transport.env_vars) && transport.env_vars.length === 0)) &&
    transport.cwd == null
  );
}

export async function readConfiguration(options, plan, execution) {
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

export function rejectConflict(actual, options, plan) {
  if (actual && !sameConfiguration(actual, options, plan))
    throw new InstallFailure(
      "configuration_conflict",
      `同名 MCP ${options.name} 已存在且配置不同，未覆盖。请换用 --name，或手动检查 codex mcp get ${options.name} --json 后处理。`,
    );
}
