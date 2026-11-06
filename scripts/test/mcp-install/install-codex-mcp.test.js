import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  chmod,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  installCodexMcp,
  installationPlan,
  parseInstallArgs,
} from "../../install-codex-mcp.js";

const installer = fileURLToPath(
  new URL("../../install-codex-mcp.js", import.meta.url),
);
const secret = "PRIVATE_CONFIG_MUST_NOT_APPEAR";
const fakeCli = `#!${process.execPath}
import fs from "node:fs";
import path from "node:path";
const command=path.basename(process.argv[1]),args=process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_CALLS,JSON.stringify({command,args})+"\\n");
const file=path.join(process.env.CODEX_HOME,"fake-mcp.json");
const read=()=>JSON.parse(fs.readFileSync(file,"utf8"));
if(args[0]==="--version"){console.log("synthetic version");process.exit(0);}
if(command==="npm"){
 if(process.env.FAKE_SETUP_FAIL==="1"){console.error("${secret}");process.exit(1);}
 const pkg=args[1];
 if(args[2]==="ci"&&path.basename(pkg)==="trajectory-server"){const dest=path.join(pkg,"node_modules/@codex-trajectory/rollout-preview/dist");fs.mkdirSync(dest,{recursive:true});fs.writeFileSync(path.join(dest,"rollout-preview.js"),"// synthetic shared entry");}
 if(args[2]==="run"&&args[3]==="build"&&path.basename(pkg)==="trajectory-server"){fs.mkdirSync(path.join(pkg,"server-dist"),{recursive:true});fs.writeFileSync(path.join(pkg,"server-dist/mcp-host.js"),"// synthetic managed entry");}
 if(args[2]==="ci"&&path.basename(pkg)==="trajectory-mcp") for(const name of ["@modelcontextprotocol/sdk","zod"]){const dest=path.join(pkg,"node_modules",name);fs.mkdirSync(dest,{recursive:true});fs.writeFileSync(path.join(dest,"package.json"),"{}");}
 if(args[2]==="run"&&args[3]==="build"&&path.basename(pkg)==="trajectory-mcp"){
  fs.mkdirSync(path.join(pkg,"dist"),{recursive:true});fs.writeFileSync(path.join(pkg,"dist/index.js"),"// synthetic compiled entry\\n");
  if(process.env.FAKE_CONFLICT_DURING_SETUP==="1"){
   const state=read();state["codex-trajectory"]={name:"codex-trajectory",enabled:true,transport:{type:"stdio",command:"concurrent-command",env:{PRIVATE:"${secret}"}}};fs.writeFileSync(file,JSON.stringify(state));
  }
 }
 process.exit(0);
}
const name=args[2];
if(args[0]!=="mcp")process.exit(4);
if(args[1]==="get"){
 if(process.env.FAKE_GET_FAIL==="1"){console.error("${secret}");process.exit(1);}
 if(process.env.FAKE_GET_INVALID==="1"){console.log("not json ${secret}");process.exit(0);}
 const value=read()[name];if(!value){console.error("Error: No MCP server named '"+name+"' found.");process.exit(1);}
 console.log(JSON.stringify(value));process.exit(0);
}
if(args[1]==="add"){
 if(process.env.FAKE_ADD_FAIL==="1"){console.error("${secret}");process.exit(1);}
 const position=args.indexOf("--"),env={};for(let i=0;i<position;i++)if(args[i]==="--env"){const pair=args[++i],split=pair.indexOf("=");env[pair.slice(0,split)]=pair.slice(split+1);}
 const state=read();state[name]={name,enabled:true,disabled_reason:null,transport:{type:"stdio",command:args[position+1],args:args.slice(position+2),env,env_vars:[],cwd:null},enabled_tools:null,disabled_tools:null,startup_timeout_sec:null,tool_timeout_sec:null};
 if(process.env.FAKE_VERIFY_WRONG==="1")state[name].transport.args=["unexpected entry"];
 fs.writeFileSync(file,JSON.stringify(state));process.exit(0);
}
process.exit(4);
`;

async function fixture(t, extra = {}) {
  const temp = await mkdtemp(path.join(os.tmpdir(), "ctv-install-mcp-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, "checkout with spaces"),
    bin = path.join(temp, "bin"),
    home = path.join(temp, "synthetic-codex");
  for (const directory of [root, bin, home]) await mkdir(directory);
  await createFakeCommands(bin, temp);
  const { stateFile, callsFile, other } = await createConfigState(home, temp);
  const output = [],
    environment = {
      ...process.env,
      PATH: bin,
      CODEX_HOME: home,
      FAKE_CALLS: callsFile,
      ...extra,
    };
  delete environment.NODE_OPTIONS;
  delete environment.NODE_PATH;
  const run = (args) =>
    installCodexMcp(args, {
      root,
      environment,
      output: (line) => output.push(line),
    });
  const calls = async () =>
    (await readFile(callsFile, "utf8"))
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  const state = async () => JSON.parse(await readFile(stateFile, "utf8"));
  return {
    root,
    bin,
    home,
    run,
    calls,
    state,
    stateFile,
    output,
    environment,
    other,
  };
}

function matchingEntry(
  root,
  name = "codex-trajectory",
  url = "http://127.0.0.1:4317",
) {
  return {
    name,
    enabled: true,
    transport: {
      type: "stdio",
      command: process.execPath,
      args: [path.join(root, "trajectory-mcp/dist/index.js")],
      env: { CTV_MCP_SERVER_URL: url, CTV_MCP_MANAGE_SERVER: "1" },
      env_vars: [],
      cwd: null,
    },
  };
}
async function readyRuntime(root) {
  for (const file of [
    "trajectory-mcp/dist/index.js",
    "trajectory-mcp/node_modules/@modelcontextprotocol/sdk/package.json",
    "trajectory-mcp/node_modules/zod/package.json",
    "trajectory-server/server-dist/mcp-host.js",
    "trajectory-server/node_modules/@codex-trajectory/rollout-preview/dist/rollout-preview.js",
  ]) {
    const full = path.join(root, file);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, "{}");
  }
}

test("安装参数严格限定本机HTTP与名称，dry-run无CLI调用和配置读取/写入", async (t) => {
  const f = await fixture(t);
  for (const args of [
    ["--unknown"],
    ["positional"],
    ["--name", "../bad"],
    ["--name", "-bad"],
    ["--name", ""],
    ["--server-url", "https://127.0.0.1:4317"],
    ["--server-url", "http://localhost:4317"],
    ["--server-url", "http://127.0.0.1:0"],
    ["--server-url", "http://127.0.0.1:65536"],
    ["--server-url", "http://user:pass@127.0.0.1"],
    ["--server-url", "http://127.0.0.1/path"],
    ["--server-url", "http://127.0.0.1?x=1"],
    ["--server-url", "http://127.0.0.1#fragment"],
    ["--name", "first", "--name", "second"],
  ])
    assert.throws(() => parseInstallArgs(args));
  const before = await readFile(f.stateFile, "utf8");
  await f.run(["--dry-run"]);
  assert.deepEqual(await f.calls(), []);
  assert.equal(await readFile(f.stateFile, "utf8"), before);
  const plan = JSON.parse(f.output[0]);
  assert.equal(plan.setup.length, 5);
  assert.equal(plan.register.args.includes("--url"), false);
  assert.equal(plan.register.args.at(-2), process.execPath);
  assert.equal(
    plan.register.args.at(-1),
    path.join(f.root, "trajectory-mcp/dist/index.js"),
  );
  const child = spawnSync(
    process.execPath,
    [installer, "--dry-run", "--skip-setup"],
    {
      env: {
        ...f.environment,
        PATH: "/private/tmp/nonexistent-cli",
        CODEX_HOME: "/private/tmp/nonexistent-unread-config",
      },
      encoding: "utf8",
    },
  );
  assert.equal(child.status, 0, child.stderr);
  assert.equal(JSON.parse(child.stdout).setup.length, 0);
});

test("默认先三包ci和构建再stdio登记，支持空格路径并回读验证/保留其他MCP配置", async (t) => {
  const f = await fixture(t);
  const result = await f.run([]);
  assert.equal(result.alreadyRegistered, false);
  const calls = await f.calls(),
    npm = calls.filter(
      (call) => call.command === "npm" && call.args[0] !== "--version",
    );
  assert.deepEqual(
    npm.map((call) => call.args),
    installationPlan(parseInstallArgs([]), f.root).setup.map(
      (step) => step.args,
    ),
  );
  const add = calls.findIndex(
    (call) => call.command === "codex" && call.args[1] === "add",
  );
  assert.ok(add > calls.findLastIndex((call) => call.command === "npm"));
  const register = calls[add];
  assert.deepEqual(register.args, [
    "mcp",
    "add",
    "codex-trajectory",
    "--env",
    "CTV_MCP_SERVER_URL=http://127.0.0.1:4317",
    "--env",
    "CTV_MCP_MANAGE_SERVER=1",
    "--",
    process.execPath,
    path.join(f.root, "trajectory-mcp/dist/index.js"),
  ]);
  assert.equal(calls.at(-1).args[1], "get");
  assert.deepEqual((await f.state())["keep-other"], f.other);
  assert.equal(f.output.join("\n").includes(secret), false);
});

test("已存在相同配置幂等，skip-setup只登记并支持自定义名称/规范URL", async (t) => {
  const f = await fixture(t);
  await readyRuntime(f.root);
  const name = "custom_mcp-2",
    entry = matchingEntry(f.root, name, "http://127.0.0.1:5432");
  await writeFile(
    f.stateFile,
    JSON.stringify({ "keep-other": f.other, [name]: entry }),
  );
  const before = await readFile(f.stateFile, "utf8");
  const result = await f.run([
    "--skip-setup",
    "--name",
    name,
    "--server-url",
    "http://127.0.0.1:5432/",
  ]);
  assert.equal(result.alreadyRegistered, true);
  assert.ok(
    (await f.calls()).every(
      (call) => call.command === "codex" && call.args[1] !== "add",
    ),
  );
  assert.equal(await readFile(f.stateFile, "utf8"), before);
});

test("skip-setup 在配置不存在时登记，不调用 npm", async (t) => {
  const f = await fixture(t);
  await readyRuntime(f.root);
  const result = await f.run(["--skip-setup"]);
  assert.equal(result.alreadyRegistered, false);
  const calls = await f.calls();
  assert.equal(
    calls.some((call) => call.command === "npm"),
    false,
  );
  assert.equal(
    calls.filter((call) => call.command === "codex" && call.args[1] === "add")
      .length,
    1,
  );
  const registered = (await f.state())["codex-trajectory"];
  assert.equal(registered.enabled, true);
  assert.deepEqual(registered.transport, matchingEntry(f.root).transport);
});

test("构建期间出现同名冲突时登记前重检并拒绝覆盖", async (t) => {
  const f = await fixture(t, { FAKE_CONFLICT_DURING_SETUP: "1" });
  await assert.rejects(
    f.run([]),
    (error) =>
      error.code === "configuration_conflict" &&
      !error.message.includes(secret),
  );
  const calls = await f.calls();
  assert.equal(
    calls.filter((call) => call.command === "codex" && call.args[1] === "get")
      .length,
    2,
  );
  assert.equal(
    calls.some((call) => call.command === "codex" && call.args[1] === "add"),
    false,
  );
  const state = await f.state();
  assert.equal(
    state["codex-trajectory"].transport.command,
    "concurrent-command",
  );
  assert.deepEqual(state["keep-other"], f.other);
  assert.equal(f.output.join("\n").includes(secret), false);
});

test("同名不同配置及不可读/坏JSON配置拒绝覆盖，不泄露原始配置/错误", async (t) => {
  for (const fault of [
    "conflict",
    "disabled",
    "extra-env",
    "FAKE_GET_FAIL",
    "FAKE_GET_INVALID",
  ]) {
    const f = await fixture(
      t,
      fault.startsWith("FAKE_") ? { [fault]: "1" } : {},
    );
    await readyRuntime(f.root);
    const entry = matchingEntry(f.root);
    if (fault === "conflict") entry.transport.command = secret;
    if (fault === "disabled") entry.enabled = false;
    if (fault === "extra-env") entry.transport.env.PRIVATE = secret;
    await writeFile(
      f.stateFile,
      JSON.stringify({ "keep-other": f.other, "codex-trajectory": entry }),
    );
    const before = await readFile(f.stateFile, "utf8");
    await assert.rejects(f.run(["--skip-setup"]), (error) => {
      assert.ok(!error.message.includes(secret));
      return true;
    });
    assert.equal(await readFile(f.stateFile, "utf8"), before);
    assert.equal(
      (await f.calls()).some((call) => call.args[1] === "add"),
      false,
    );
  }
});

test("构建/登记/校验失败及缺CLI/产物均非零，不提前写Codex配置", async (t) => {
  for (const [fault, expected] of [
    ["FAKE_SETUP_FAIL", "setup_failed"],
    ["FAKE_ADD_FAIL", "registration_failed"],
    ["FAKE_VERIFY_WRONG", "registration_verification_failed"],
  ]) {
    const f = await fixture(t, { [fault]: "1" });
    await assert.rejects(
      f.run([]),
      (error) => error.code === expected && !error.message.includes(secret),
    );
    assert.deepEqual((await f.state())["keep-other"], f.other);
    if (fault === "FAKE_SETUP_FAIL")
      assert.equal(
        (await f.calls()).some((call) => call.args[1] === "add"),
        false,
      );
  }
  const f = await fixture(t);
  await assert.rejects(
    f.run(["--skip-setup"]),
    (error) => error.code === "runtime_not_ready",
  );
  await rm(path.join(f.bin, "codex"));
  await assert.rejects(f.run([]), (error) => error.code === "codex_missing");
  const missingNpm = await fixture(t);
  await rm(path.join(missingNpm.bin, "npm"));
  await assert.rejects(
    missingNpm.run([]),
    (error) => error.code === "npm_missing",
  );
  const cli = spawnSync(process.execPath, [installer, "--invalid"], {
    env: f.environment,
    encoding: "utf8",
  });
  assert.notEqual(cli.status, 0);
  assert.match(cli.stderr, /invalid_arguments/);
});

async function createFakeCommands(bin, temp) {
  for (const command of ["npm", "codex"]) {
    const file = path.join(bin, command);
    await writeFile(file, fakeCli);
    await chmod(file, 0o700);
  }
  // 独立声明 ESM，确保合成 CLI 不受被测 checkout 的 package 类型影响。
  await writeFile(path.join(temp, "package.json"), '{"type":"module"}');
}

async function createConfigState(home, temp) {
  const stateFile = path.join(home, "fake-mcp.json"),
    callsFile = path.join(temp, "calls.jsonl");
  const other = {
    name: "keep-other",
    enabled: true,
    transport: {
      type: "stdio",
      command: "unrelated",
      env: { PRIVATE: secret },
    },
  };
  await writeFile(stateFile, JSON.stringify({ "keep-other": other }));
  await writeFile(callsFile, "");
  return { stateFile, callsFile, other };
}
