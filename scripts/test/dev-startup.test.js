import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startDevelopment } from "../dev.js";

const compiled = "Found 0 errors. Watching for file changes.\n";
const listening = "Codex trajectory viewer listening on http://127.0.0.1:49231\n";
const logListening = "Codex log server listening on http://127.0.0.1:49318\n";
const webUrl = "http://127.0.0.1:5174/";

async function until(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "development stage did not settle");
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

async function fixture(t, options = {}) {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "ctv-dev-startup-"));
  const environment = {
    HOME: path.join(root, "synthetic-user-home"),
    USERPROFILE: path.join(root, "synthetic-user-home"),
    CODEX_HOME: path.join(root, "synthetic-codex"),
    CODEX_SQLITE_HOME: path.join(root, "synthetic-sqlite"),
    CTV_LOG_ROOT: path.join(root, "synthetic-logs"),
  };
  for (const directory of new Set(Object.values(environment))) await mkdir(directory);
  const children = [];
  const signalSource = new EventEmitter();
  let output = "";
  let errors = "";
  function spawnProcess(command, args, spawnOptions) {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.exitCode = null;
    child.signalCode = null;
    child.signals = [];
    child.command = command;
    child.args = args;
    child.options = spawnOptions;
    child.finish = (code, signal = null) => {
      child.exitCode = code;
      child.signalCode = signal;
      child.emit("exit", code, signal);
      child.stdout.end();
      child.stderr.end();
      child.emit("close", code, signal);
    };
    child.kill = signal => {
      child.signals.push(signal);
      queueMicrotask(() => child.finish(null, signal));
      return true;
    };
    children.push(child);
    return child;
  }
  const development = startDevelopment({
    root,
    environment,
    spawnProcess,
    signalSource,
    stdout: { write: chunk => { output += chunk; } },
    stderr: { write: chunk => { errors += chunk; } },
    ...options,
  });
  t.after(async () => { await development.stop(); await rm(root, { recursive: true, force: true }); });
  return {
    root, development, children, signalSource, environment,
    output: () => output,
    lastOutput: () => output.trimEnd().split(/\r?\n/).at(-1),
    errors: () => errors,
  };
}

test("development waits for both first watch builds and its own API listener before starting Vite", async t => {
  const context = await fixture(t);
  const { children, development } = context;
  assert.equal(children.length, 1);
  assert.ok(children[0].args.includes("tsconfig.json"));
  assert.equal(children[0].options.cwd, path.join(context.root, "shared"));
  assert.equal(children[0].args[0], path.join(context.root, "shared/node_modules/typescript/bin/tsc"));
  children[0].stdout.write("Found 1 error. Watching for file changes.\n");
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(children.length, 1, "an initial compiler error must keep downstream stages stopped");
  children[0].stdout.write("Found 0 errors. Watching for ");
  assert.equal(children.length, 1);
  children[0].stdout.write("file changes.\n");
  await until(() => children.length === 2);
  assert.ok(children[1].args.includes("tsconfig.server.json"));
  assert.equal(children[1].options.cwd, path.join(context.root, "trajectory-server"));
  children[0].stdout.write(compiled);
  assert.equal(children.length, 2, "later watch results must not launch another server compiler");
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  assert.deepEqual(children[2].args, ["--watch", "--watch-preserve-output", "server-dist/index.js"]);
  children[2].stderr.write(listening);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(children.length, 3, "only this API process's stdout listener notice opens the Vite gate");
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  assert.equal(children.length, 4);
  assert.match(children[3].args[0], /vite[/\\]bin[/\\]vite\.js$/);
  assert.deepEqual(children[3].args.slice(1), ["--host", "127.0.0.1"]);
  for (const child of children) assert.deepEqual(child.options.env, context.environment);
  assert.match(context.output(), /\[shared\] Found 0 errors/);
  assert.match(context.output(), /\[server-types\] Found 0 errors/);
  assert.match(context.output(), /\[api\] Codex trajectory viewer listening/);
  let ready = false;
  void development.ready.then(() => { ready = true; });
  children[3].stdout.write("Vite ready\n");
  assert.match(context.output(), /\[web\] Vite ready/);
  children[3].stdout.write("Port 5173 is in use, trying another one...\n");
  children[3].stderr.write(`Local: ${webUrl}\n`);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(ready, false, "Vite startup is ready only after its own stdout reports the real Local URL");
  assert.doesNotMatch(context.output(), /Web 已就绪/);
  children[3].stdout.write(`  \x1b[32m➜\x1b[39m  \x1b[1mLocal:\x1b[22m   \x1b[36m${webUrl}\x1b[39m\n`);
  await development.ready;
  assert.equal(context.lastOutput(), `[dev] 轨迹 Web 已就绪：${webUrl}`, "the final URL must use Vite's actual fallback port");
  children[2].stdout.write("Restarting 'server-dist/index.js'\n" + listening);
  await until(() => context.lastOutput() === `[dev] 轨迹 Web 已就绪：${webUrl}`);
  assert.equal((context.output().match(/轨迹 Web 已就绪/g) ?? []).length, 2, "an API restart must put the Web URL last again");
  await development.stop();
  assert.equal(await development.done, 0);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});

test("server-only development skips Vite and forwards termination only to this invocation's children", async t => {
  const context = await fixture(t, { serverOnly: true });
  const { children, development, signalSource } = context;
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stdout.write(listening);
  await development.ready;
  assert.equal(children.length, 3);
  assert.doesNotMatch(context.output(), /Web 已就绪/);
  signalSource.emit("SIGINT");
  assert.equal(await development.done, 130);
  for (const child of children) assert.deepEqual(child.signals, ["SIGINT"]);
  assert.equal(signalSource.listenerCount("SIGINT"), 0);
  assert.equal(signalSource.listenerCount("SIGTERM"), 0);
  assert.equal(context.errors(), "");
});

test("an unexpected watcher failure aborts startup and cleans up its active sibling", async t => {
  const context = await fixture(t);
  const { children, development } = context;
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].finish(17);
  await assert.rejects(development.ready, /server-types exited/);
  assert.equal(await development.done, 17);
  assert.equal(children.length, 2);
  assert.deepEqual(children[0].signals, ["SIGTERM"]);
  assert.match(context.errors(), /\[dev\] server-types exited/);
});

test("stopping during the first compile never starts a later stage", async t => {
  const { children, development } = await fixture(t);
  const stopped = development.stop();
  children[0].stdout.write(compiled);
  await stopped;
  assert.equal(await development.done, 0);
  await assert.rejects(development.ready, /startup stopped/);
  assert.equal(children.length, 1);
});

test("an initial Node watch runtime failure cannot leave startup waiting on a live wrapper", async t => {
  const { children, development } = await fixture(t);
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stderr.write("Failed running 'server-dist/index.js'. Waiting for file changes before restarting...\n");
  await assert.rejects(development.ready, /api failed before listening/);
  assert.equal(await development.done, 1);
  assert.equal(children.length, 3);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});

test("logs development waits for its independent API and Web and uses each package's own tools", async t => {
  const context = await fixture(t, { logs: true });
  const { children, development, root } = context;
  const serverRoot = path.join(root, "log-server");
  const webRoot = path.join(root, "log-web");
  assert.equal(children.length, 1);
  assert.equal(children[0].options.cwd, serverRoot);
  assert.equal(children[0].args[0], path.join(serverRoot, "node_modules/typescript/bin/tsc"));
  assert.ok(children[0].args.includes("tsconfig.server.json"));
  assert.ok(!children[0].args.includes("tsconfig.json"));
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  assert.equal(children[1].options.cwd, serverRoot);
  assert.deepEqual(children[1].args, ["--watch", "--watch-preserve-output", "server-dist/index.js"]);
  children[1].stdout.write(listening);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(children.length, 2, "a main API notice must not satisfy the logs API gate");
  children[1].stdout.write(logListening);
  await until(() => children.length === 3);
  assert.equal(children[2].options.cwd, webRoot);
  assert.equal(children[2].args[0], path.join(webRoot, "node_modules/vite/bin/vite.js"));
  assert.doesNotMatch(context.output(), /Web 已就绪/);
  const actualUrl = "http://127.0.0.1:5175/";
  children[2].stdout.write(`Port 5174 is in use, trying another one...\n  ➜  Local: ${actualUrl}\n`);
  await development.ready;
  assert.equal(context.lastOutput(), `[dev] 日志 Web 已就绪：${actualUrl}`);
  const updatedUrl = "http://127.0.0.1:5176/";
  children[2].stdout.write(`  ➜  Local: ${updatedUrl}\n`);
  await until(() => context.lastOutput() === `[dev] 日志 Web 已就绪：${updatedUrl}`);
  children[1].stdout.write(logListening);
  await until(() => context.lastOutput() === `[dev] 日志 Web 已就绪：${updatedUrl}`);
  assert.equal((context.output().match(/日志 Web 已就绪/g) ?? []).length, 3);
  for (const child of children) assert.deepEqual(child.options.env, context.environment);
  await development.stop();
  assert.equal(await development.done, 0);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});

test("an initial Vite failure rejects readiness and stops this invocation's compiler and API children", async t => {
  const { children, development } = await fixture(t);
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  children[3].stderr.write("error when starting dev server: synthetic Vite failure\n");
  children[3].finish(1);
  await assert.rejects(development.ready, /web.*exited/);
  assert.equal(await development.done, 1);
  assert.equal(children.length, 4);
  for (const child of children.slice(0, 3)) assert.deepEqual(child.signals, ["SIGTERM"]);
});

test("repeated shutdown signals keep their handlers until delayed child cleanup finishes", async t => {
  const { children, development, signalSource } = await fixture(t);
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  children[3].stdout.write(`Local: ${webUrl}\n`);
  await development.ready;
  for (const child of children) {
    child.kill = signal => { child.signals.push(signal); return true; };
  }
  let finished = false;
  void development.done.then(() => { finished = true; });
  try {
    signalSource.emit("SIGTERM");
    assert.equal(signalSource.listenerCount("SIGTERM"), 1);
    assert.equal(signalSource.listenerCount("SIGINT"), 1);
    for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
    signalSource.emit("SIGTERM");
    signalSource.emit("SIGINT");
    await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(finished, false, "shutdown must wait for this invocation's children to close");
    assert.equal(signalSource.listenerCount("SIGTERM"), 1);
    assert.equal(signalSource.listenerCount("SIGINT"), 1);
    for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"], "repeated signals must share the initial cleanup");
  } finally {
    for (const child of children) child.finish(null, "SIGTERM");
    await development.done;
  }
  assert.equal(await development.done, 143, "the first shutdown signal determines the exit status");
  assert.equal(signalSource.listenerCount("SIGTERM"), 0);
  assert.equal(signalSource.listenerCount("SIGINT"), 0);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});
