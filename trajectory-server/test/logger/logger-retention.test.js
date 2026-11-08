import assert from "node:assert/strict";
import { test } from "node:test";
import { link, lstat, readFile, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createFileLogger } from "../../server-dist/logger.js";
import {
  makePaths,
  regularFileBytes,
  findLogForInstance,
  exists,
  waitForAsync,
} from "./fixtures/logger-helpers.js";

/**
 * 保留策略只清理自有关闭分段，保留未知、链接和活动文件。
 */
test("保留策略只清理自有关闭分段，保留未知、链接和活动文件", async (t) => {
  const paths = await makePaths(t);
  const oldDate = new Date(2026, 4, 17, 12);
  const cutoffDate = new Date(2026, 4, 19, 12);
  const today = new Date(2026, 4, 20, 12);
  const retention = { retentionDays: 2 };

  const oldLogger = createFileLogger({
    ...paths,
    instanceId: "11111111111111111111111111111111",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => oldDate,
    limits: retention,
  });
  oldLogger.emit("server_start");
  await oldLogger.close();
  const oldOwnedFile = await findLogForInstance(
    paths.root,
    "11111111111111111111111111111111",
  );
  assert.ok(oldOwnedFile);

  const boundaryLogger = createFileLogger({
    ...paths,
    instanceId: "22222222222222222222222222222222",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => cutoffDate,
    limits: retention,
  });
  boundaryLogger.emit("server_start");
  await boundaryLogger.close();
  const boundaryFile = await findLogForInstance(
    paths.root,
    "22222222222222222222222222222222",
  );
  assert.ok(boundaryFile);

  const activeLogger = createFileLogger({
    ...paths,
    instanceId: "33333333333333333333333333333333",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => oldDate,
    limits: retention,
  });
  t.after(() => activeLogger.close());
  activeLogger.emit("server_start");
  await waitForAsync(
    () => findLogForInstance(paths.root, "33333333333333333333333333333333"),
    "active segment was not created",
  );
  const activeFile = await findLogForInstance(
    paths.root,
    "33333333333333333333333333333333",
  );
  assert.ok(activeFile);

  const oldDirectory = path.dirname(oldOwnedFile);
  const unknownFile = path.join(oldDirectory, `http-${"d".repeat(32)}-9.jsonl`);
  const hardlinkFile = path.join(
    oldDirectory,
    `server-${"e".repeat(32)}-9.jsonl`,
  );
  const symlinkFile = path.join(
    oldDirectory,
    `browser-${"f".repeat(32)}-9.jsonl`,
  );
  const hardlinkTarget = path.join(paths.base, "outside-hardlink-target.txt");
  const symlinkTarget = path.join(paths.base, "outside-symlink-target.txt");
  await writeFile(unknownFile, "unknown but must remain\n");
  await writeFile(hardlinkTarget, "hardlink target must remain\n");
  await link(hardlinkTarget, hardlinkFile);
  await writeFile(symlinkTarget, "symlink target must remain\n");
  await symlink(symlinkTarget, symlinkFile);

  const currentLogger = createFileLogger({
    ...paths,
    instanceId: "44444444444444444444444444444444",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => today,
    limits: retention,
  });
  t.after(() => currentLogger.close());
  currentLogger.emit("server_start");
  await currentLogger.close();

  assert.equal(
    await exists(oldOwnedFile),
    false,
    "old, owned, closed log segment should be removed",
  );
  assert.equal(
    await exists(
      path.join(
        path.dirname(oldOwnedFile),
        `.owner-${path.basename(oldOwnedFile)}`,
      ),
    ),
    false,
  );
  assert.equal(
    await exists(activeFile),
    true,
    "an active segment from another logger must remain",
  );
  assert.equal(
    await exists(
      path.join(
        path.dirname(activeFile),
        `.active-${path.basename(activeFile)}`,
      ),
    ),
    true,
  );
  assert.equal(
    await exists(boundaryFile),
    true,
    "the first retained calendar day must remain",
  );
  assert.equal(
    await exists(unknownFile),
    true,
    "a matching filename without owner metadata must remain",
  );
  assert.equal(
    (await lstat(hardlinkFile)).nlink,
    2,
    "a hard-linked log must not be removed",
  );
  assert.equal(
    (await lstat(symlinkFile)).isSymbolicLink(),
    true,
    "a symlinked log must not be followed or removed",
  );
  assert.equal(
    await readFile(symlinkTarget, "utf8"),
    "symlink target must remain\n",
  );
  assert.equal(
    await readFile(hardlinkTarget, "utf8"),
    "hardlink target must remain\n",
  );
});

/**
 * 总量预算优先回收最早关闭分段且不触碰活动分段。
 */
test("总量预算优先回收最早关闭分段且不触碰活动分段", async (t) => {
  const paths = await makePaths(t);
  const day = new Date(2026, 6, 15, 12);
  const oldLogger = createFileLogger({
    ...paths,
    instanceId: "55555555555555555555555555555555",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => day,
  });
  for (let i = 0; i < 20; i += 1) oldLogger.emit("server_start");
  await oldLogger.close();
  const oldFile = await findLogForInstance(
    paths.root,
    "55555555555555555555555555555555",
  );
  assert.ok(oldFile);

  const activeLogger = createFileLogger({
    ...paths,
    instanceId: "66666666666666666666666666666666",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => day,
  });
  t.after(() => activeLogger.close());
  activeLogger.emit("server_start");
  await waitForAsync(
    () => findLogForInstance(paths.root, "66666666666666666666666666666666"),
    "active budget fixture was not created",
  );
  const activeFile = await findLogForInstance(
    paths.root,
    "66666666666666666666666666666666",
  );
  assert.ok(activeFile);

  const budget = 2048;
  assert.ok(
    (await regularFileBytes(paths.root)) > budget,
    "fixture should exceed the injected shared root budget",
  );
  const boundedLogger = createFileLogger({
    ...paths,
    instanceId: "77777777777777777777777777777777",
    /**
     * 提供用例可控制的时钟，隔离真实时间推进。
     */
    clock: () => day,
    limits: { maxTotalBytes: budget },
  });
  t.after(() => boundedLogger.close());
  boundedLogger.emit("server_shutdown");
  await boundedLogger.close();

  assert.equal(
    await exists(oldFile),
    false,
    "oldest closed segment should be reclaimed to satisfy the budget",
  );
  assert.equal(
    await exists(activeFile),
    true,
    "an active segment cannot be reclaimed",
  );
  assert.ok(
    await findLogForInstance(paths.root, "77777777777777777777777777777777"),
  );
});
