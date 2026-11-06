import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { InstallFailure } from "./cli.js";

export const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const DEFAULT_SERVER_URL = "http://127.0.0.1:4317";

function readOptionValues(argv) {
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
  return values;
}

export function parseInstallArgs(argv) {
  const values = readOptionValues(argv);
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
