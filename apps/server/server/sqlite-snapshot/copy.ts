import { constants } from "node:fs";
import { copyFile, unlink, chmod, lstat } from "node:fs/promises";
import { errorCode, snapshotError } from "./errors.js";
function cloneUnsupported(error: unknown): boolean {
  return [
    "EINVAL",
    "ENOSYS",
    "ENOTSUP",
    "EOPNOTSUPP",
    "EXDEV",
    "ENOTTY",
  ].includes(errorCode(error) ?? "");
}

/**
 * 复制允许的源文件到私有临时路径。
 */
export async function copyPrivate(
  source: string,
  destination: string,
): Promise<void> {
  const exclusive = constants.COPYFILE_EXCL;
  try {
    await copyFile(source, destination, constants.COPYFILE_FICLONE | exclusive);
  } catch (error) {
    if (!cloneUnsupported(error))
      throw snapshotError(
        errorCode(error) ?? "SQLITE_CANTOPEN",
        "SQLite snapshot copy failed",
      );
    await unlink(destination).catch((removeError) => {
      if (errorCode(removeError) !== "ENOENT")
        throw snapshotError(
          errorCode(removeError) ?? "EACCES",
          "SQLite snapshot copy failed",
        );
    });
    await copyFile(source, destination, exclusive).catch((copyError) => {
      throw snapshotError(
        errorCode(copyError) ?? "SQLITE_CANTOPEN",
        "SQLite snapshot copy failed",
      );
    });
  }
  await chmod(destination, 0o600).catch((error) => {
    throw snapshotError(
      errorCode(error) ?? "EACCES",
      "SQLite snapshot file cannot be made private",
    );
  });
  const info = await lstat(destination, { bigint: true }).catch((error) => {
    throw snapshotError(
      errorCode(error) ?? "EACCES",
      "SQLite snapshot copy is unavailable",
    );
  });
  if (
    !info.isFile() ||
    info.isSymbolicLink() ||
    info.nlink !== 1n ||
    (info.mode & 0o777n) !== 0o600n ||
    (typeof process.getuid === "function" &&
      info.uid !== BigInt(process.getuid()))
  ) {
    throw snapshotError("EACCES", "SQLite snapshot copy is unsafe");
  }
}
