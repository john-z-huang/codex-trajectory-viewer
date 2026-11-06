import assert from "node:assert/strict";
import { cp, lstat } from "node:fs/promises";
import path from "node:path";
import { verifyMcpStdio } from "./mcp-stdio.js";
import {
  EXCLUDED_COPY_PATHS,
  launchAndCheck,
  reservePort,
  runNpm,
  timedFetch,
} from "./support.js";

const ISOLATED_PACKAGES = [
  "trajectory-server",
  "trajectory-web",
  "log-server",
  "log-web",
  "trajectory-mcp",
];

const SHARED_PACKAGES = new Set(["trajectory-server", "trajectory-web"]);

export async function verifyIsolatedPackages(context) {
  const isolatedPaths = {};
  for (const packageName of ISOLATED_PACKAGES) {
    const isolated = await preparePackage(packageName, context);
    isolatedPaths[packageName] = isolated;
    await verifyPackageRuntime(packageName, isolated, context);
  }
  return isolatedPaths;
}

async function preparePackage(packageName, context) {
  const isolated = path.join(
    context.tempRoot,
    "isolated-" + packageName,
    packageName,
  );
  await cp(path.join(context.projectRoot, packageName), isolated, {
    recursive: true,
    filter: (source) => !EXCLUDED_COPY_PATHS.has(path.basename(source)),
  });

  if (SHARED_PACKAGES.has(packageName)) {
    await prepareSharedDependency(isolated, context);
  } else {
    await runNpm({
      args: ["ci"],
      cwd: isolated,
      environment: context.environment,
    });
  }

  await runPackageChecks(isolated, context);
  return isolated;
}

async function prepareSharedDependency(isolated, context) {
  const shared = path.join(path.dirname(isolated), "shared");
  await cp(path.join(context.projectRoot, "shared"), shared, {
    recursive: true,
    filter: (source) => !EXCLUDED_COPY_PATHS.has(path.basename(source)),
  });
  await runNpm({ args: ["ci"], cwd: shared, environment: context.environment });
  await runNpm({
    args: ["run", "typecheck"],
    cwd: shared,
    environment: context.environment,
  });
  await runNpm({
    args: ["test"],
    cwd: shared,
    environment: context.unitEnvironment,
  });
  await runNpm({
    args: ["run", "build"],
    cwd: shared,
    environment: context.environment,
  });

  await runNpm({
    args: ["ci"],
    cwd: isolated,
    environment: context.environment,
  });
  const installedPackage = path.join(
    isolated,
    "node_modules/@codex-trajectory/rollout-preview",
  );
  await lstat(installedPackage);
  if (!context.evidence.packages.includes("shared")) {
    context.evidence.packages.push("shared");
  }
}

async function runPackageChecks(isolated, context) {
  await runNpm({
    args: ["run", "typecheck"],
    cwd: isolated,
    environment: context.environment,
  });
  await runNpm({
    args: ["test"],
    cwd: isolated,
    environment: context.unitEnvironment,
  });
  await runNpm({
    args: ["run", "build"],
    cwd: isolated,
    environment: context.environment,
  });
}

async function verifyPackageRuntime(packageName, isolated, context) {
  if (packageName === "trajectory-mcp") {
    await verifyMcpRuntime(isolated, context);
    return;
  }
  if (packageName === "trajectory-server") {
    await verifyTrajectoryServer(isolated, context);
    return;
  }
  if (packageName === "trajectory-web") {
    await verifyTrajectoryWeb(isolated, context);
    return;
  }
  if (packageName === "log-server" || packageName === "log-web") {
    await verifyIsolatedLogPackage(packageName, isolated, context);
    return;
  }
  throw new Error("Unexpected isolated package: " + packageName);
}

async function verifyMcpRuntime(isolated, context) {
  await verifyMcpStdio(isolated, {
    ...context.environment,
    CTV_MCP_SERVER_URL: "http://127.0.0.1:4317",
  });
  context.evidence.packages.push("trajectory-mcp");
  console.log("Isolated MCP compiled stdio startup passed: trajectory-mcp");
}

async function verifyTrajectoryServer(isolated, context) {
  const port = await reservePort();
  const logRoot = path.join(context.tempRoot, "isolated-server-owned-logs");
  await launchAndCheck({
    cwd: isolated,
    environment: {
      ...context.environment,
      PORT: String(port),
      CTV_LOG_ROOT: logRoot,
    },
    check: () => verifyTrajectoryServerRoutes(port),
  });
  context.evidence.packages.push("trajectory-server");
  console.log("Isolated package passed: trajectory-server");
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
    args: ["run", "preview", "--", "--port", String(port), "--strictPort"],
    check: () => verifyTrajectoryWebAssets(port),
  });
  context.evidence.packages.push("trajectory-web");
  console.log("Isolated package preview passed: trajectory-web");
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

async function verifyIsolatedLogPackage(packageName, isolated, context) {
  const checkPort = await reservePort();
  const serverPort =
    packageName === "log-server" ? checkPort : await reservePort();
  const webPort = packageName === "log-web" ? checkPort : await reservePort();
  const environment = {
    ...context.environment,
    CTV_LOG_VIEWER_PORT: String(serverPort),
    CTV_LOG_WEB_PORT: String(webPort),
  };

  await launchAndCheck({
    cwd: isolated,
    environment,
    check: () => verifyLogPackageRoutes(packageName, checkPort, context),
  });
  context.evidence.packages.push(packageName);
  console.log("Isolated package passed:", packageName);
}

async function verifyLogPackageRoutes(packageName, webPort, context) {
  const base = "http://127.0.0.1:" + webPort;
  const route = packageName === "log-server" ? "/api/logs" : "/";
  const response = await timedFetch(base + route);
  assert.equal(response.status, 200);

  if (packageName === "log-web") {
    await assertOfflineLogWeb(base, response);
    return;
  }
  await assertLogServerFixture(base, context);
}

async function assertOfflineLogWeb(base, response) {
  assert.match(await response.text(), /<div id="root"><\/div>/);
  assert.equal(
    (await timedFetch(base + "/api/logs")).status,
    502,
    "offline API should be a readable proxy error",
  );
}

async function assertLogServerFixture(base, context) {
  const list = await (await timedFetch(base + "/api/logs")).json();
  const file = list.files.find((item) => item.name === context.fixtureName);
  assert.ok(file, "Isolated server must discover the synthetic log");

  const pageResponse = await timedFetch(
    base + "/api/logs/" + encodeURIComponent(file.id),
  );
  assert.equal(pageResponse.status, 200);
  const page = await pageResponse.json();
  assert.ok(
    page.entries.some((entry) => entry.raw.includes("isolation_fixture")),
  );
  await assertLogDownload(
    base,
    { fileId: file.id, revision: page.revision },
    context.fixtureBody,
  );
}

async function assertLogDownload(base, downloadRequest, expectedBody) {
  const download = await timedFetch(
    base +
      "/api/logs/" +
      encodeURIComponent(downloadRequest.fileId) +
      "/download?revision=" +
      encodeURIComponent(downloadRequest.revision),
  );
  assert.equal(download.status, 200);
  assert.equal(await download.text(), expectedBody);
}
