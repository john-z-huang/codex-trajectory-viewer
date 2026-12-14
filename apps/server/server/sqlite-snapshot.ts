/** 固定三库的只读来源捕获入口；所有写入限于私有快照目录。 */
import {
  ALLOWED_SQLITE_DATABASES,
  type SQLiteSnapshotOptions,
  type SQLiteSourceIdentity,
} from "./sqlite-snapshot/model.js";
import { snapshotError } from "./sqlite-snapshot/errors.js";
import { acquireSnapshotSlot } from "./sqlite-snapshot/slots.js";
import { createSQLiteSnapshot } from "./sqlite-snapshot/capture.js";
export { ALLOWED_SQLITE_DATABASES } from "./sqlite-snapshot/model.js";
export type {
  SQLiteSnapshotOptions,
  SQLiteSourceIdentity,
} from "./sqlite-snapshot/model.js";
export async function withSQLiteSnapshot<T>(
  filename: string,
  options: SQLiteSnapshotOptions,
  read: (
    snapshotDatabasePath: string,
    identity: SQLiteSourceIdentity,
  ) => T | Promise<T>,
): Promise<{ value: T; identity: SQLiteSourceIdentity }> {
  if (!(ALLOWED_SQLITE_DATABASES as readonly string[]).includes(filename)) {
    throw snapshotError(
      "SQLITE_CANTOPEN",
      "SQLite database is not allowlisted",
    );
  }

  const releaseSnapshotSlot = await acquireSnapshotSlot();
  try {
    return await createSQLiteSnapshot(filename, options, read);
  } finally {
    releaseSnapshotSlot();
  }
}
