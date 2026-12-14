import assert from "node:assert/strict";
import { launchAndCheck, hashes, reservePort, timedFetch } from "./support.js";

export async function verifyProductionLogProxy(context) {
  const apiPort = await reservePort();
  let webPort = await reservePort();
  while (webPort === apiPort) webPort = await reservePort();
  const environment = {
    ...context.environment,
    CTV_LOG_VIEWER_PORT: String(apiPort),
    CTV_LOG_WEB_PORT: String(webPort),
  };

  await launchAndCheck({
    cwd: context.isolatedPaths["log-server"],
    environment,
    check: async () => {
      await assertLogApiReady(apiPort);
      await launchConnectedLogWeb(context, environment, webPort);
    },
  });

  context.evidence.productionProxy = true;
  await assertSyntheticLogsUnchanged(context);
}

async function assertLogApiReady(apiPort) {
  const response = await timedFetch(
    "http://127.0.0.1:" + apiPort + "/api/logs",
  );
  assert.equal(response.status, 200);
}

async function launchConnectedLogWeb(context, environment, webPort) {
  await launchAndCheck({
    cwd: context.isolatedPaths["log-web"],
    environment,
    check: () => verifyConnectedWebRoutes(context, webPort),
  });
}

async function verifyConnectedWebRoutes(context, webPort) {
  const base = "http://127.0.0.1:" + webPort;
  await assertWebAssets(base);
  const file = await findSyntheticLog(base + "/api/logs", context.fixtureName);
  const page = await requestLogPage(base, file.id);
  assert.ok(
    page.entries.some((entry) => entry.raw.includes("isolation_fixture")),
  );
  await assertLogDownload(
    base,
    { fileId: file.id, revision: page.revision },
    context.fixtureBody,
  );
}

async function assertWebAssets(base) {
  const response = await timedFetch(base);
  const html = await response.text();
  const asset = html.match(/src="(\/assets\/[^"?#]+\.js)"/)?.[1];
  assert.ok(asset);
  assert.equal((await timedFetch(base + asset)).status, 200);
}

async function findSyntheticLog(url, fixtureName) {
  const response = await timedFetch(url);
  const list = await response.json();
  const file = list.files.find((item) => item.name === fixtureName);
  assert.ok(file, "Connected Web must reach the synthetic log list");
  return file;
}

async function requestLogPage(base, fileId) {
  const response = await timedFetch(
    base + "/api/logs/" + encodeURIComponent(fileId),
  );
  assert.equal(response.status, 200);
  return response.json();
}

async function assertLogDownload(base, download, expectedBody) {
  const response = await timedFetch(
    base +
      "/api/logs/" +
      encodeURIComponent(download.fileId) +
      "/download?revision=" +
      encodeURIComponent(download.revision),
  );
  assert.equal(response.status, 200);
  assert.equal(await response.text(), expectedBody);
}

async function assertSyntheticLogsUnchanged(context) {
  const current = await hashes(context.environment.CTV_LOG_ROOT);
  assert.deepEqual(
    current,
    context.initialLogHashes,
    "Log server and Web reads must not modify synthetic source files",
  );
}
