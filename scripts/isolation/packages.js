import assert from "node:assert/strict";
import { cp, realpath } from "node:fs/promises";
import path from "node:path";
import {
  EXCLUDED_COPY_PATHS,
  launchAndCheck,
  reservePort,
  runPnpm,
  timedFetch,
} from "./support.js";

const preview = "packages/session-preview";

// 从相同锁文件安装最小工作区，确保两个应用单独构建时无需兄弟应用、工具包和归档。
export async function verifyIsolatedPackages(context) {
  for (const name of ["server", "web"]) {
    const root = path.join(context.tempRoot, "isolated-" + name);
    const app = "apps/" + name;
    const isolated = path.join(root, app);
    for (const file of [
      "package.json",
      "pnpm-workspace.yaml",
      "pnpm-lock.yaml",
      "tsconfig.base.json",
      preview,
      ...(name === "server" ? ["packages/codex-app-server-protocol"] : []),
      app,
    ]) {
      await cp(path.join(context.projectRoot, file), path.join(root, file), {
        recursive: true,
        filter: (source) => !EXCLUDED_COPY_PATHS.has(path.basename(source)),
      });
    }
    await runPnpm({
      args: ["install", "--frozen-lockfile"],
      cwd: root,
      environment: context.environment,
    });
    assert.equal(
      await realpath(
        path.join(isolated, "node_modules/@codex-trajectory/session-preview"),
      ),
      await realpath(path.join(root, preview)),
    );
    if (name === "server") {
      await runPackageChecks(path.join(root, preview), context);
      context.evidence.packages.push(preview);
    }
    await runPackageChecks(isolated, context);
    if (name === "server") await verifyTrajectoryServer(isolated, context);
    else await verifyTrajectoryWeb(isolated, context);
  }
}

async function runPackageChecks(isolated, context) {
  await runPnpm({
    args: ["run", "typecheck"],
    cwd: isolated,
    environment: context.environment,
  });
  await runPnpm({
    args: ["test"],
    cwd: isolated,
    environment: context.unitEnvironment,
  });
  await runPnpm({
    args: ["run", "build"],
    cwd: isolated,
    environment: context.environment,
  });
}

async function verifyTrajectoryServer(isolated, context) {
  const port = await reservePort();
  await launchAndCheck({
    cwd: isolated,
    environment: {
      ...context.environment,
      PORT: String(port),
    },
    check: () => verifyTrajectoryServerRoutes(port),
  });
  context.evidence.packages.push("apps/server");
  console.log("Isolated package passed: apps/server");
}

async function verifyTrajectoryServerRoutes(port) {
  const base = "http://127.0.0.1:" + port;
  const response = await timedFetch(base + "/api/sessions");
  assert.equal(response.status, 200);
  const sessions = await response.json();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].preview, "synthetic production startup");
  assert.equal(
    (await timedFetch(base + "/")).status,
    404,
    "The standalone API must run without Web assets",
  );
}

async function verifyTrajectoryWeb(isolated, context) {
  const port = await reservePort();
  await launchAndCheck({
    cwd: isolated,
    environment: context.environment,
    args: ["run", "preview", "--port", String(port), "--strictPort"],
    check: () => verifyTrajectoryWebAssets(port),
  });
  context.evidence.packages.push("apps/web");
  console.log("Isolated package preview passed: apps/web");
}

async function verifyTrajectoryWebAssets(port) {
  const base = "http://127.0.0.1:" + port;
  const response = await timedFetch(base);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /<div id="root"><\/div>/);
  const asset = html.match(/src="(\/assets\/[^"?#]+\.js)"/)?.[1];
  assert.ok(asset);
  assert.equal((await timedFetch(base + asset)).status, 200);
}
