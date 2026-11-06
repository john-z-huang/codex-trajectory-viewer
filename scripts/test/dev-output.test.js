import test from "node:test";
import assert from "node:assert/strict";
import { fixture, until } from "./dev/fixture.js";

const compiled = "Found 0 errors. Watching for file changes.\n";
const logListening = "Codex log server listening on http://127.0.0.1:49318\n";
const listening =
  "Codex trajectory viewer listening on http://127.0.0.1:49231\n";
const webUrl = "http://127.0.0.1:5174/";

test("Web 启动仅接受其 stdout 中的实际 URL，并正确处理 ANSI 格式", async (t) => {
  const context = await fixture(t);
  const { children, development } = context;
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  let ready = false;
  void development.ready.then(() => {
    ready = true;
  });
  children[3].stdout.write("Vite ready\n");
  assert.match(context.output(), /\[web\] Vite ready/);
  children[3].stdout.write("Port 5173 is in use, trying another one...\n");
  children[3].stderr.write(`Local: ${webUrl}\n`);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(
    ready,
    false,
    "Vite startup is ready only after its own stdout reports the real Local URL",
  );
  assert.doesNotMatch(context.output(), /Web 已就绪/);
  children[3].stdout.write(
    `  \x1b[32m➜\x1b[39m  \x1b[1mLocal:\x1b[22m   \x1b[36m${webUrl}\x1b[39m\n`,
  );
  await development.ready;
  assert.equal(
    context.lastOutput(),
    `[dev] 轨迹 Web 已就绪：${webUrl}`,
    "the final URL must use Vite's actual fallback port",
  );
});
test("API watch 重启后再次报告最近一次 Web URL", async (t) => {
  const context = await fixture(t);
  const { children, development } = context;
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(compiled);
  await until(() => children.length === 3);
  children[2].stdout.write(listening);
  await until(() => children.length === 4);
  children[3].stdout.write(`Local: ${webUrl}\n`);
  await development.ready;
  children[2].stdout.write("Restarting 'server-dist/index.js'\n" + listening);
  await until(
    () => context.lastOutput() === `[dev] 轨迹 Web 已就绪：${webUrl}`,
  );
  assert.equal(
    (context.output().match(/轨迹 Web 已就绪/g) ?? []).length,
    2,
    "an API restart must put the Web URL last again",
  );
  await development.stop();
  assert.equal(await development.done, 0);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});
test("日志 Web 或 API 重启后报告最新 Web URL", async (t) => {
  const context = await fixture(t, { logs: true });
  const { children, development } = context;
  children[0].stdout.write(compiled);
  await until(() => children.length === 2);
  children[1].stdout.write(logListening);
  await until(() => children.length === 3);
  const actualUrl = "http://127.0.0.1:5175/";
  children[2].stdout.write(
    `Port 5174 is in use, trying another one...\n  ➜  Local: ${actualUrl}\n`,
  );
  await development.ready;
  assert.equal(context.lastOutput(), `[dev] 日志 Web 已就绪：${actualUrl}`);
  const updatedUrl = "http://127.0.0.1:5176/";
  children[2].stdout.write(`  ➜  Local: ${updatedUrl}\n`);
  await until(
    () => context.lastOutput() === `[dev] 日志 Web 已就绪：${updatedUrl}`,
  );
  children[1].stdout.write(logListening);
  await until(
    () => context.lastOutput() === `[dev] 日志 Web 已就绪：${updatedUrl}`,
  );
  assert.equal((context.output().match(/日志 Web 已就绪/g) ?? []).length, 3);
  for (const child of children)
    assert.deepEqual(child.options.env, context.environment);
  await development.stop();
  assert.equal(await development.done, 0);
  for (const child of children) assert.deepEqual(child.signals, ["SIGTERM"]);
});
