import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { compile } from "./compiler.js";

export async function verifyClientTypeAssertions(context) {
  const types = JSON.stringify(
    path.join(context.root, "apps/web/src/types/api.ts"),
  );
  const source =
    "import type {HistoryPage} from " +
    types +
    "; declare const historyPage:HistoryPage;";
  const valid = await compileFixture(
    context,
    "history-positive",
    source + "const next:string|null=historyPage.nextCursor;",
  );
  assert.equal(valid.code, 0, valid.output);
  await verifyAgentActivityKinds(context);
  const invalid = await compileFixture(
    context,
    "history-negative",
    source +
      "const next:number=historyPage.nextCursor; historyPage.turns[0]!.items[0]!.type=7;",
  );
  assert.notEqual(invalid.code, 0);
  assert.match(invalid.output, /not assignable to type 'number'/);
  assert.match(invalid.output, /not assignable to type 'string'/);
  await assertClientTypeErrorsFail(context);
  await verifyProtocolTypes(context);
}

async function verifyAgentActivityKinds(context) {
  const client = path.join(context.root, "apps/web/src/lib/agent-activity.ts");
  const protocol = path.join(
    context.root,
    "packages/codex-app-server-protocol/src/v2/SubAgentActivityKind.ts",
  );
  // Web 独立构建无需协议包，在此检查新增、遗漏及拼写不一致的枚举值。
  const result = await compileFixture(
    context,
    "agent-activity-kinds",
    [
      `import type { AgentActivityKind } from ${JSON.stringify(client)};`,
      `import type { SubAgentActivityKind } from ${JSON.stringify(protocol)};`,
      "type Kinds = `${AgentActivityKind}`;",
      "type AssertEmpty<T extends never> = T;",
      "type Missing = AssertEmpty<Exclude<SubAgentActivityKind, Kinds>>;",
      "type Extra = AssertEmpty<Exclude<Kinds, SubAgentActivityKind>>;",
    ].join("\n"),
  );
  assert.equal(result.code, 0, result.output);
}

async function verifyProtocolTypes({ root, tempRoot, compiler }) {
  const server = path.join(root, "apps/server");
  const impl = path.join(
    server,
    "server/codex-app-server-protocol-impl/index.js",
  );
  const warp = path.join(
    server,
    "server/codex-app-server-protocol-impl-warp/index.js",
  );
  const file = path.join(tempRoot, "protocol.mts");
  const config = path.join(tempRoot, "tsconfig.protocol.json");
  await writeFile(
    config,
    JSON.stringify({
      extends: path.join(server, "tsconfig.server.json"),
      compilerOptions: {
        noEmit: true,
        rootDir: path.parse(root).root,
        typeRoots: [path.join(server, "node_modules/@types")],
      },
      files: [file],
      include: [],
    }),
  );
  const declarations = [
    "import type {CodexAppServerProtocolImpl,Params} from " +
      JSON.stringify(impl) +
      ";",
    "import type {Queries} from " + JSON.stringify(warp) + ";",
    'declare const full:CodexAppServerProtocolImpl, reader:Queries, start:Params<"turn/start">;',
  ];
  const check = async (lines) => {
    await writeFile(file, [...declarations, ...lines].join("\n"));
    return compile({ args: ["-p", config], compiler });
  };
  const positive = await check([
    'full.request({method:"turn/start",id:1,params:start});',
    'reader.request("thread/read",{threadId:"synthetic"}).then(r=>r.thread.id);',
  ]);
  assert.equal(positive.code, 0, positive.output);
  const negative = await check([
    'reader.request("turn/start",start);',
    'reader.request("thread/read",{threadId:123});',
    'full.request({method:"viewer/custom",id:1,params:{}});',
  ]);
  assert.notEqual(negative.code, 0);
  assert.match(negative.output, /turn\/start/);
  assert.match(negative.output, /number.*not assignable to type 'string'/);
  assert.match(negative.output, /viewer\/custom/);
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
