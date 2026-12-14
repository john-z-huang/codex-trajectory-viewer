import assert from "node:assert/strict";
import {
  chmod,
  link,
  lstat,
  readFile,
  readdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { LOG_LOCK_FILE, withLogWriteLock } from "../../server-dist/log-lock.js";
import { createFileLogger } from "../../server-dist/logger.js";
import {
  sidecars,
  paths,
  emptyCoordination,
  sameIdentity,
  snapshot,
} from "./fixtures/log-lock-helpers.js";

/**
 * 不安全协调入口及现有伴随文件均被拒绝且源不变。
 */
test("不安全协调入口及现有伴随文件均被拒绝且源不变", async (t) => {
  for (const suffix of ["", ...sidecars]) {
    for (const variant of [
      "symlink",
      "hardlink",
      "mode",
      ...(suffix ? ["regular"] : []),
    ]) {
      /**
       * 验证当前协调入口或伴随文件的不安全形式被拒绝，且保护源保持不变。
       */
      await t.test(
        `${suffix ? `协调伴随文件 ${suffix}` : "协调主文件"}拒绝${{ symlink: "符号链接", hardlink: "硬链接", mode: "非私有权限", regular: "既有普通文件" }[variant]}，且保护源不变`,
        async (t) => {
          const fixture = await paths(t);
          if (suffix)
            await withLogWriteLock(fixture.root, 1000, async () => {});
          const artifact = path.join(fixture.root, LOG_LOCK_FILE + suffix);
          const target = path.join(fixture.base, "synthetic-protected-source");
          await writeFile(
            target,
            "synthetic protected source must remain unchanged\n",
            { mode: 0o600 },
          );
          if (variant === "symlink") await symlink(target, artifact);
          else if (variant === "hardlink") await link(target, artifact);
          else {
            await writeFile(artifact, "", { mode: 0o600 });
            if (variant === "mode") await chmod(artifact, 0o644);
          }
          const before = await snapshot(fixture.root);
          const targetInfo = await lstat(target);
          const content = await readFile(target);
          let calls = 0;
          await assert.rejects(
            withLogWriteLock(fixture.root, 100, async () => {
              calls += 1;
            }),
          );
          assert.equal(calls, 0);
          assert.deepEqual(await snapshot(fixture.root), before);
          sameIdentity(targetInfo, await lstat(target));
          assert.deepEqual(await readFile(target), content);
        },
      );
    }
  }
  for (const variant of ["corrupt", "foreign SQLite database"]) {
    /**
     * 验证损坏内容或外来数据库不能被当作本应用协调文件使用。
     */
    await t.test(
      variant === "corrupt"
        ? "损坏的非 SQLite 协调内容被拒绝且保持不变"
        : "含外来表的 SQLite 协调文件被拒绝且保持不变",
      async (t) => {
        const fixture = await paths(t);
        const artifact = path.join(fixture.root, LOG_LOCK_FILE);
        if (variant === "corrupt")
          await writeFile(artifact, "synthetic non-SQLite data", {
            mode: 0o600,
          });
        else {
          const database = new DatabaseSync(artifact);
          try {
            database.exec(
              "CREATE TABLE synthetic_foreign_data(value TEXT); INSERT INTO synthetic_foreign_data VALUES ('preserve');",
            );
          } finally {
            database.close();
          }
          await chmod(artifact, 0o600);
        }
        const before = await snapshot(fixture.root);
        let calls = 0;
        await assert.rejects(
          withLogWriteLock(fixture.root, 100, async () => {
            calls += 1;
          }),
        );
        assert.equal(calls, 0);
        assert.deepEqual(await snapshot(fixture.root), before);
      },
    );
  }
});

/**
 * 旧锁文件内容被忽略并保持原有文件身份。
 */
test("旧锁文件内容被忽略并保持原有文件身份", async (t) => {
  for (const [variant, contents] of [
    ["empty", ""],
    [
      "live PID metadata",
      JSON.stringify({
        pid: process.pid,
        instanceId: "abcdef0123456789abcdef0123456789",
      }),
    ],
    ["malformed metadata", "{synthetic malformed legacy metadata\n"],
  ]) {
    /**
     * 验证当前旧锁内容不影响新日志协议，且旧文件内容和身份保持不变。
     */
    await t.test(
      {
        empty: "空旧锁文件不影响日志且保持身份",
        "live PID metadata": "含存活 PID 的旧锁元数据不影响日志且保持身份",
        "malformed metadata": "损坏的旧锁元数据不影响日志且保持身份",
      }[variant],
      async (t) => {
        const fixture = await paths(t);
        const oldLock = path.join(
          fixture.root,
          ".codex-trajectory-viewer.lock",
        );
        await writeFile(oldLock, contents, { mode: 0o600 });
        const oldIdentity = await lstat(oldLock);
        const oldContent = await readFile(oldLock);
        const logger = createFileLogger({
          root: fixture.root,
          home: fixture.home,
          sqliteHome: fixture.sqliteHome,
          /**
           * 提供用例可控制的时钟，隔离真实时间推进。
           */
          clock: () => new Date(2026, 10, 6, 12),
        });
        logger.emit("server_start");
        await logger.close();
        assert.equal(logger.status().lastErrorCode, null);
        const records = [];
        for (const day of await readdir(fixture.root, {
          withFileTypes: true,
        })) {
          if (!day.isDirectory()) continue;
          for (const name of await readdir(path.join(fixture.root, day.name))) {
            if (!name.endsWith(".jsonl")) continue;
            const text = await readFile(
              path.join(fixture.root, day.name, name),
              "utf8",
            );
            records.push(
              ...text
                .split("\n")
                .filter(Boolean)
                .map((line) => JSON.parse(line)),
            );
          }
        }
        assert.ok(records.some((record) => record.event === "server_start"));
        sameIdentity(oldIdentity, await lstat(oldLock));
        assert.deepEqual(await readFile(oldLock), oldContent);
        await emptyCoordination(fixture.root);
      },
    );
  }
});
