import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));

test("pnpm 仅发现活动包，应用和集成测试通过本地工作区链接解析依赖", async () => {
  const command = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
  const { stdout } = await promisify(execFile)(
    command,
    ["list", "--recursive", "--depth=-1", "--json"],
    { cwd: root },
  );
  const paths = Object.fromEntries(
    JSON.parse(stdout).map((pkg) => [pkg.name, path.relative(root, pkg.path)]),
  );
  assert.deepEqual(paths, {
    "codex-trajectory-viewer": "",
    "@codex-trajectory/server": "apps/server",
    "@codex-trajectory/codex-app-server-protocol":
      "packages/codex-app-server-protocol",
    "@codex-trajectory/web": "apps/web",
    "@codex-trajectory/session-preview": "packages/session-preview",
    "@codex-trajectory/integration-tests": "integration-tests",
    "@codex-trajectory/tooling": "tooling",
  });
  for (const [consumer, dependency] of [
    ["apps/server", "session-preview"],
    ["apps/server", "codex-app-server-protocol"],
    ["apps/web", "session-preview"],
    ["integration-tests", "server"],
    ["integration-tests", "web"],
  ]) {
    const name = "@codex-trajectory/" + dependency;
    assert.equal(
      await realpath(path.join(root, consumer, "node_modules", name)),
      await realpath(path.join(root, paths[name])),
    );
  }
});
