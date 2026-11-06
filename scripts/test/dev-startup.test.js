import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fixture, until } from "./dev/fixture.js";

const compiled = "Found 0 errors. Watching for file changes.\n";
const listening =
  "Codex trajectory viewer listening on http://127.0.0.1:49231\n";
const logListening = "Codex log server listening on http://127.0.0.1:49318\n";
const webUrl = "http://127.0.0.1:5174/";

test("开发模式等待 shared 与 Server watch 编译成功后才启动编译后的 API", async (t) => {
  const context = await fixture(t);
  const { children } = context;
  assert.equal(children.length, 1);
  assert.ok(children[0].args.includes("tsconfig.json"));
  assert.equal(children[0].options.cwd, path.join(context.root, "shared"));
  assert.equal(
    children[0].args[0],
    path.join(context.root, "shared/node_modules/typescript/bin/tsc"),
  );
  children[0].stdout.write("Found 1 error. Watching for file changes.\n");
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    children.length,
    1,
    "an initial compiler error must keep downstream stages stopped",
  );
  children[0].stdout.write("Found 0 errors. Watching for ");
  assert.equal(children.length, 1);
  children[0].stdout.write("file changes.\n");
  await until(() => children.length === 2);
  assert.ok(children[1].args.includes("tsconfig.server.json"));
  assert.equal(
    children[1].options.cwd,
    path.join(context.root, "trajectory-server"),
  );
  children[0].stdout.write(compiled);
  assert.equal(
    children.length,
    2,
    "later watch results must not launch another server compiler",
  );
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  assert.deepEqual(children[2].args, [
    "--watch",
    "--watch-preserve-output",
    "server-dist/index.js",
  ]);
});
test("仅 API 的 stdout 监听提示可启动 Vite，各子进程保留自身环境", async (t) => {
  const context = await fixture(t);
  const { children } = context;
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stderr.write(listening);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    children.length,
    3,
    "only this API process's stdout listener notice opens the Vite gate",
  );
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  assert.equal(children.length, 4);
  assert.match(children[3].args[0], /vite[/\\]bin[/\\]vite\.js$/);
  assert.deepEqual(children[3].args.slice(1), ["--host", "127.0.0.1"]);
  for (const child of children)
    assert.deepEqual(child.options.env, context.environment);
  assert.match(context.output(), /\[shared\] Found 0 errors/);
  assert.match(context.output(), /\[server-types\] Found 0 errors/);
  assert.match(context.output(), /\[api\] Codex trajectory viewer listening/);
});

test("仅服务端模式跳过 Vite，且只向本次调用的子进程转发终止信号", async (t) => {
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

test("watcher 意外失败会中断启动，并清理仍运行的同伴进程", async (t) => {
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

test("首次编译期间停止开发模式，不再启动后续阶段", async (t) => {
  const { children, development } = await fixture(t);
  const stopped = development.stop();
  children[0].stdout.write(compiled);
  await stopped;
  assert.equal(await development.done, 0);
  await assert.rejects(development.ready, /startup stopped/);
  assert.equal(children.length, 1);
});

test("Node watch 首次运行失败时，不会因包装进程仍存活而一直等待启动", async (t) => {
  const { children, development } = await fixture(t);
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stderr.write(
    "Failed running 'server-dist/index.js'. Waiting for file changes before restarting...\n",
  );
  await assert.rejects(development.ready, /api failed before listening/);
  assert.equal(await development.done, 1);
  assert.equal(children.length, 3);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});
test("日志开发模式使用独立工具路径，且拒绝主 API 的监听提示", async (t) => {
  const context = await fixture(t, { logs: true });
  const { children, root } = context;
  const serverRoot = path.join(root, "log-server");
  const webRoot = path.join(root, "log-web");
  assert.equal(children.length, 1);
  assert.equal(children[0].options.cwd, serverRoot);
  assert.equal(
    children[0].args[0],
    path.join(serverRoot, "node_modules/typescript/bin/tsc"),
  );
  assert.ok(children[0].args.includes("tsconfig.server.json"));
  assert.ok(!children[0].args.includes("tsconfig.json"));
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  assert.equal(children[1].options.cwd, serverRoot);
  assert.deepEqual(children[1].args, [
    "--watch",
    "--watch-preserve-output",
    "server-dist/index.js",
  ]);
  children[1].stdout.write(listening);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    children.length,
    2,
    "a main API notice must not satisfy the logs API gate",
  );
  children[1].stdout.write(logListening);
  await until(() => children.length === 3);
  assert.equal(children[2].options.cwd, webRoot);
  assert.equal(
    children[2].args[0],
    path.join(webRoot, "node_modules/vite/bin/vite.js"),
  );
  assert.doesNotMatch(context.output(), /Web 已就绪/);
});

test("Vite 首次启动失败会拒绝就绪状态，并停止本次编译器和 API 子进程", async (t) => {
  const { children, development } = await fixture(t);
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  children[3].stderr.write(
    "error when starting dev server: synthetic Vite failure\n",
  );
  children[3].finish(1);
  await assert.rejects(development.ready, /web.*exited/);
  assert.equal(await development.done, 1);
  assert.equal(children.length, 4);
  for (const child of children.slice(0, 3))
    assert.deepEqual(child.signals, ["SIGTERM"]);
});
test("自有子进程尚未关闭时，重复终止信号共享同一次清理", async (t) => {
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
    child.kill = (signal) => {
      child.signals.push(signal);
      return true;
    };
  }
  let finished = false;
  void development.done.then(() => {
    finished = true;
  });
  try {
    signalSource.emit("SIGTERM");
    assert.equal(signalSource.listenerCount("SIGTERM"), 1);
    assert.equal(signalSource.listenerCount("SIGINT"), 1);
    for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
    signalSource.emit("SIGTERM");
    signalSource.emit("SIGINT");
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(
      finished,
      false,
      "shutdown must wait for this invocation's children to close",
    );
    assert.equal(signalSource.listenerCount("SIGTERM"), 1);
    assert.equal(signalSource.listenerCount("SIGINT"), 1);
    for (const child of children)
      assert.deepEqual(
        child.signals,
        ["SIGTERM"],
        "repeated signals must share the initial cleanup",
      );
  } finally {
    for (const child of children) child.finish(null, "SIGTERM");
    await development.done;
  }
});
test("首次终止信号决定退出状态，子进程关闭后才移除监听", async (t) => {
  const { children, development, signalSource } = await fixture(t);
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  children[3].stdout.write(`Local: ${webUrl}\n`);
  await development.ready;
  signalSource.emit("SIGTERM");
  signalSource.emit("SIGINT");
  for (const child of children) child.finish(null, "SIGTERM");
  assert.equal(
    await development.done,
    143,
    "the first shutdown signal determines the exit status",
  );
  assert.equal(signalSource.listenerCount("SIGTERM"), 0);
  assert.equal(signalSource.listenerCount("SIGINT"), 0);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});

test("watcher 的 spawn 错误会拒绝启动，并仅关闭本次调用的子进程", async (t) => {
  const { children, development, signalSource } = await fixture(t);
  children[0].emit("error", new Error("synthetic spawn event"));
  await assert.rejects(development.ready, /shared could not start/);
  assert.equal(await development.done, 1);
  assert.equal(children.length, 1);
  assert.deepEqual(children[0].signals, ["SIGTERM"]);
  assert.equal(signalSource.listenerCount("SIGINT"), 0);
  assert.equal(signalSource.listenerCount("SIGTERM"), 0);
});

test("同步 spawn 失败会拒绝启动，不创建或向其他进程发送信号", async (t) => {
  const { children, development, signalSource } = await fixture(t, {
    spawnProcess() {
      throw new Error("synthetic spawn failure");
    },
  });
  await assert.rejects(development.ready, /synthetic spawn failure/);
  assert.equal(await development.done, 1);
  assert.equal(children.length, 0);
  assert.equal(signalSource.listenerCount("SIGINT"), 0);
  assert.equal(signalSource.listenerCount("SIGTERM"), 0);
});
