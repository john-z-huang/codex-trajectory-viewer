import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// 官方请求联合未导出对应的响应映射。按参数名推导，并按 common.rs 核实例外。
const special = new Map(
  Object.entries({
    "account/gatewayOAuth/cancel": "GatewayOAuthCancelResponse",
    "modelProvider/default/set": "ConfigWriteResponse",
    "config/mcpServer/reload": "McpServerRefreshResponse",
    "windowsSandbox/readiness": "WindowsSandboxReadinessResponse",
    "account/logout": "LogoutAccountResponse",
    "account/securitySetup/read": "GetAccountSecuritySetupResponse",
    "account/workspaceMessages/read": "GetWorkspaceMessagesResponse",
    "externalAgentConfig/import/readHistories":
      "ExternalAgentConfigImportHistoriesReadResponse",
    "config/value/write": "ConfigWriteResponse",
    "config/batchWrite": "ConfigWriteResponse",
    "configRequirements/read": "ConfigRequirementsReadResponse",
  }),
);
export function responses(root) {
  const lines = [
    "// 由协议更新脚本生成。完整映射官方请求，禁止手改。",
    'import type * as API from "@codex-trajectory/codex-app-server-protocol";',
    'import type * as V2 from "@codex-trajectory/codex-app-server-protocol/v2";',
  ];
  for (const side of ["Client", "Server"]) {
    const data = readFileSync(join(root, side + "Request.ts"), "utf8");
    const all = [
      ...data.matchAll(/"method":\s*"([^"]+)"[^}]*?params\??:\s*(\w+)/g),
    ];
    if (!all.length || all.length !== data.match(/"method":/g)?.length)
      throw Error(side + " 请求结构变化，请核对协议");
    lines.push("export interface " + side + "Responses {");
    for (const [, method, param] of all) {
      const type = special.get(method) ?? param.replace(/Params$/, "Response");
      const ns = existsSync(join(root, type + ".ts"))
        ? "API"
        : existsSync(join(root, "v2", type + ".ts"))
          ? "V2"
          : null;
      if (!ns || !type.endsWith("Response"))
        throw Error("请核对响应类型 " + method);
      lines.push("  " + JSON.stringify(method) + ": " + ns + "." + type + ";");
    }
    lines.push("}");
  }
  return lines.join("\n") + "\n";
}
