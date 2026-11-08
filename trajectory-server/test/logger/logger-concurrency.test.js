import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createFileLogger } from "../../server-dist/logger.js";
import {
  makePaths,
  logFiles,
  recordsAt,
  exists,
} from "./fixtures/logger-helpers.js";

/**
 * 两个活动 logger 首次并发写入不丢记录或交错正文。
 */
test("两个活动 logger 首次并发写入不丢记录或交错正文", async (t) => {
  const paths = await makePaths(t);
  /**
   * 提供用例可控制的时钟，隔离真实时间推进。
   */
  const clock = () => new Date(2026, 9, 30, 12);
  const first = createFileLogger({
    ...paths,
    instanceId: "88888888888888888888888888888888",
    clock,
  });
  const second = createFileLogger({
    ...paths,
    instanceId: "99999999999999999999999999999999",
    clock,
  });
  t.after(() => Promise.all([first.close(), second.close()]));

  for (let i = 0; i < 25; i += 1) {
    first.emit("server_start");
    second.emit("server_shutdown");
  }
  await Promise.all([first.close(), second.close()]);

  assert.equal(
    first.status().healthy,
    true,
    `first logger must stay healthy: ${JSON.stringify(first.status())}`,
  );
  assert.equal(
    second.status().healthy,
    true,
    `second logger must stay healthy: ${JSON.stringify(second.status())}`,
  );
  assert.equal(first.status().lastErrorCode, null);
  assert.equal(second.status().lastErrorCode, null);
  const files = await logFiles(paths.root);
  assert.equal(files.length, 2);
  const records = await recordsAt(paths.root);
  assert.equal(records.length, 50);
  assert.equal(
    records.filter(
      (record) => record.instance_id === "88888888888888888888888888888888",
    ).length,
    25,
  );
  assert.equal(
    records.filter(
      (record) => record.instance_id === "99999999999999999999999999999999",
    ).length,
    25,
  );
  for (const file of files)
    assert.equal(
      (await readFile(file, "utf8")).trimEnd().split("\n").length,
      25,
    );
  assert.equal(
    await exists(path.join(paths.root, ".codex-trajectory-viewer.lock")),
    false,
    "the final owner must release the lock",
  );
});

/**
 * 两个 Node 进程向同一合成日志根串行写入。
 */
test("两个 Node 进程向同一合成日志根串行写入", async (t) => {
  const paths = await makePaths(t);
  const moduleUrl = new URL("../../server-dist/logger.js", import.meta.url)
    .href;
  const childScript = `
    import { createFileLogger } from ${JSON.stringify(moduleUrl)};
    const [root, home, sqliteHome, instanceId] = process.argv.slice(1);
    const logger = createFileLogger({ root, home, sqliteHome, instanceId, clock: () => new Date(2026, 9, 30, 12) });
    for (let i = 0; i < 25; i += 1) logger.emit("server_start");
    await logger.close();
    const status = logger.status();
    if (!status.healthy || status.dropped !== 0 || status.lastErrorCode !== null) process.exitCode = 1;
  `;
  /**
   * 启动本次用例的隔离 Node 子进程。
   */
  const runChild = (instanceId) =>
    new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          childScript,
          paths.root,
          paths.home,
          paths.sqliteHome,
          instanceId,
        ],
        {
          cwd: paths.base,
          env: { CODEX_HOME: paths.home, CODEX_SQLITE_HOME: paths.sqliteHome },
          stdio: ["ignore", "ignore", "pipe"],
        },
      );
      let stderr = "";
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.once("error", reject);
      child.once("close", (code, signal) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `synthetic logger process ${instanceId} exited with code ${code} signal ${signal}: ${stderr}`,
            ),
          );
      });
    });

  const firstId = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const secondId = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  await Promise.all([runChild(firstId), runChild(secondId)]);

  const files = await logFiles(paths.root);
  const records = await recordsAt(paths.root);
  assert.equal(files.length, 2);
  assert.equal(records.length, 50);
  assert.equal(
    records.filter((record) => record.instance_id === firstId).length,
    25,
  );
  assert.equal(
    records.filter((record) => record.instance_id === secondId).length,
    25,
  );
  for (const file of files)
    assert.equal(
      (await readFile(file, "utf8")).trimEnd().split("\n").length,
      25,
    );
  assert.equal(
    await exists(path.join(paths.root, ".codex-trajectory-viewer.lock")),
    false,
  );
});
