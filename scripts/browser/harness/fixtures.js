import { createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { history, thread } from "../../../apps/server/test/support/history.js";

export const TARGET_SESSION_TITLE = "CLI smoke detail target";
export async function createSyntheticFixtures(tempRoot) {
  const file = path.join(tempRoot, "app-server-threads.json");
  await writeFile(
    file,
    JSON.stringify([
      thread("parent", { name: TARGET_SESSION_TITLE, updatedAt: 1700000005 }),
      thread("child", {
        parentThreadId: "parent",
        preview: "",
        source: {
          subAgent: { thread_spawn: { parent_thread_id: "parent", depth: 1 } },
        },
        agentRole: "worker",
        name: "CLI smoke child",
        historyMode: "paginated",
      }),
      thread("guardian", {
        name: "Guardian review",
        parentThreadId: "parent",
        source: { subAgent: { other: "guardian" } },
        cwd: "/synthetic/review",
      }),
      thread("archived", { archived: true }),
    ]),
  );
  const sessions = JSON.parse(await readFile(file, "utf8"));
  const extra = thread("temporary", {
    cwd: "/synthetic/other",
    name: "Temporary conversation",
  });
  const configDir = path.join(tempRoot, "viewer-config");
  await mkdir(configDir, { recursive: true });
  await writeFile(
    path.join(configDir, "pinned-projects.json"),
    JSON.stringify({
      pinnedProjects: ["/synthetic/project", "/synthetic/review"],
    }),
  );
  return {
    sessions,
    configDir,
    client: history([...sessions, extra]),
    sourceFiles: [file],
  };
}
export async function sourceHashes(files) {
  return Promise.all(
    files.map(async (file) =>
      createHash("sha256")
        .update(await readFile(file))
        .digest("hex"),
    ),
  );
}
