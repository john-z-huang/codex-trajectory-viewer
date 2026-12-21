import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function createPinDirectory(
  t,
  pinnedProjects = ["/synthetic/project"],
) {
  const directory = await mkdtemp(join(tmpdir(), "viewer-pins-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  if (pinnedProjects)
    await writeFile(
      join(directory, "pinned-projects.json"),
      JSON.stringify({ pinnedProjects }),
    );
  return directory;
}
