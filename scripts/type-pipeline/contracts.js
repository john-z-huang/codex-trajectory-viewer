import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { once } from "node:events";
import path from "node:path";
import { compile } from "./compiler.js";
import { history } from "../../apps/server/test/support/history.js";
import { createAppServer } from "../../apps/server/server-dist/index.js";

export async function verifyWireContracts({
  root,
  tempRoot,
  clientConfig,
  compiler,
}) {
  const server = createAppServer({ client: history() });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = "http://127.0.0.1:" + server.address().port + "/api/sessions";
    async function read(suffix) {
      const res = await fetch(base + suffix);
      assert.equal(res.status, 200);
      return res.json();
    }
    const sessions = await read("");
    const pages = await Promise.all(sessions.map((row) => read("/" + row.id)));
    assert.deepEqual(
      new Set(pages.map((p) => p.thread.historyMode)),
      new Set(["paginated", "legacy"]),
    );
    const file = path.join(tempRoot, "contracts.ts");
    const types = JSON.stringify(path.join(root, "apps/web/src/types/api.ts"));
    await writeFile(
      file,
      [
        "import type {SessionSummaryDto,HistoryPage} from " + types + ";",
        "const list=" +
          JSON.stringify(sessions) +
          "; const rows:SessionSummaryDto[]=list;",
        "const historyPages=" +
          JSON.stringify(pages) +
          "; const details:HistoryPage[]=historyPages;",
      ].join("\n"),
    );
    const config = path.join(tempRoot, "contracts.json");
    await writeFile(
      config,
      JSON.stringify({
        extends: clientConfig,
        compilerOptions: { types: [] },
        include: [file],
      }),
    );
    const result = await compile({ args: ["-p", config], compiler });
    assert.equal(result.code, 0, result.output);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
