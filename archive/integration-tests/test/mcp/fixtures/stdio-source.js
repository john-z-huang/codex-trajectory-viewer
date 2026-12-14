import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createAppServer } from "../../../../trajectory-server/server-dist/index.js";

const entry = fileURLToPath(
  new URL("../../../../trajectory-mcp/dist/index.js", import.meta.url),
);

async function hashSources(source) {
  const hashes = {};
  for (const directory of [
    source.home,
    path.join(source.home, "sessions"),
    source.sqliteHome,
  ]) {
    hashes[directory] = (await readdir(directory)).sort();
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(directory, entry.name);
      hashes[file] = createHash("sha256")
        .update(await readFile(file))
        .digest("hex");
    }
  }
  return hashes;
}

async function callTool(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, undefined, JSON.stringify(result));
  assert.ok(result.structuredContent);
  assert.ok(
    Buffer.byteLength(JSON.stringify(result)) <= (args.maxBytes ?? 16384),
  );
  return result.structuredContent;
}

export async function connectSource(t, source) {
  const app = createAppServer({
    home: source.home,
    sqliteHome: source.sqliteHome,
  });
  await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${app.address().port}`;
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: { ...process.env, CTV_MCP_SERVER_URL: baseUrl },
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (chunk) => {
    stderr += chunk;
  });
  const client = new Client({
    name: "synthetic-integration",
    version: "1.0.0",
  });
  t.after(async () => {
    await client.close();
    await new Promise((resolve) => app.close(resolve));
    await source.cleanup();
  });
  const before = await hashSources(source);
  await client.connect(transport);
  return {
    client,
    baseUrl,
    before,
    hashSources: () => hashSources(source),
    call: (name, args) => callTool(client, name, args),
    get stderr() {
      return stderr;
    },
  };
}
