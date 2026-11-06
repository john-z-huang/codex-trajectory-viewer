import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { compile } from "./compiler.js";

export async function verifyClientTypeAssertions(context) {
  await assertReadonlyCacheCopiesCompile(context);
  await assertReadonlyCacheMutationsFail(context);
  await assertClientTypeErrorsFail(context);
}

async function assertReadonlyCacheCopiesCompile(context) {
  const { root } = context;
  const source =
    cacheImports(root) +
    `const title: string = entry.title;
const text: string | undefined = entry.contentParts?.[0]?.text;
const changed = {
  ...entry,
  title: "copy",
  originalLocator: { ...entry.originalLocator, revision: "copy" },
} satisfies PagedRolloutEntry;
const drafts: PagedRolloutEntry[] = [];
drafts.push(changed);
cache.set("synthetic", 1, drafts);
`;
  const result = await compileFixture(context, "cache-positive", source);
  assert.equal(result.code, 0, result.output);
}

async function assertReadonlyCacheMutationsFail(context) {
  const { root } = context;
  const source =
    cacheImports(root) +
    `entry.title = "mutation";
entry.originalLocator.revision = "mutation";
if (entry.contentParts?.[0]) entry.contentParts[0].text = "mutation";
`;
  const result = await compileFixture(context, "cache-negative", source);
  assert.notEqual(result.code, 0);
  for (const field of ["title", "revision", "text"]) {
    assert.ok(
      result.output.includes(
        `Cannot assign to '${field}' because it is a read-only property`,
      ),
      result.output,
    );
  }
}

function cacheImports(root) {
  return `import { createRolloutPageCache } from ${JSON.stringify(path.join(root, "trajectory-web/src/lib/rollout-page-cache.ts"))};
import type { PagedRolloutEntry } from ${JSON.stringify(path.join(root, "trajectory-web/src/types/timeline.ts"))};
const cache = createRolloutPageCache<PagedRolloutEntry[]>();
const page = cache.get("synthetic", 1)!;
const entry = page[0]!;
`;
}

async function assertClientTypeErrorsFail(context) {
  const source = "const sentinel: string = 42;\nexport { sentinel };\n";
  const result = await compileFixture(context, "invalid-client-type", source);
  assert.notEqual(result.code, 0, "Client type errors must fail the command");
  assert.match(
    result.output,
    /Type 'number' is not assignable to type 'string'/,
  );
}

async function compileFixture(context, name, source) {
  const { tempRoot, clientConfig, compiler } = context;
  const sourcePath = path.join(tempRoot, name + ".ts");
  const configPath = path.join(tempRoot, name + ".json");
  await writeFile(sourcePath, source);
  await writeFile(
    configPath,
    JSON.stringify({
      extends: clientConfig,
      compilerOptions: { types: [] },
      include: [sourcePath],
    }),
  );
  return compile({ args: ["-p", configPath], compiler });
}
