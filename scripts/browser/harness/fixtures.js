import { createHash } from "node:crypto";
import { writeFile, readFile } from "node:fs/promises";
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
        agentRole: "worker",
        name: "CLI smoke child",
        historyMode: "paginated",
      }),
      thread("archived", { archived: true }),
    ]),
  );
  const sessions = JSON.parse(await readFile(file, "utf8"));
  return { sessions, client: history(sessions), sourceFiles: [file] };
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
