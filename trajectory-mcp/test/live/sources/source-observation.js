import path from "node:path";
import { DATABASES } from "../config/index.js";
import { inside } from "../config/index.js";

export async function observeSources(fs, config) {
  // Metadata only: never open a source SHM or hash an actively written database.
  const files = DATABASES.flatMap((name) =>
    ["", "-wal", "-shm"].map((suffix) =>
      path.join(config.sqliteHome, name + suffix),
    ),
  );
  const wanted = new Set(
    [config.targets.root, ...config.targets.subagents].map((t) => t.sessionId),
  );
  const walk = async (directory) => {
    let entries;
    try {
      const info = await fs.lstat(directory);
      if (!info.isDirectory() || info.isSymbolicLink()) return;
      const resolved = await fs.realpath(directory);
      if (!inside(resolved, config.home)) return;
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(file);
      else if (
        entry.isFile() &&
        [...wanted].some((id) => entry.name.endsWith(`-${id}.jsonl`))
      )
        files.push(file);
    }
  };
  for (const directory of ["sessions", "archived_sessions"])
    await walk(path.join(config.home, directory));
  const observations = new Map();
  for (const file of files) {
    try {
      const stat = await fs.lstat(file, { bigint: true });
      observations.set(
        file,
        [stat.dev, stat.ino, stat.size, stat.mtimeNs].map(String).join(":"),
      );
    } catch {
      observations.set(file, "missing");
    }
  }
  return observations;
}
