/**
 * 使用隔离合成数据验证编译产物独立加载及无前端依赖运行。
 */
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  cp,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";

/**
 * 枚举本次临时部署目录以确认运行依赖范围。
 */
async function filesUnder(directory, relative = "") {
  const files = [];
  for (const entry of await readdir(path.join(directory, relative), {
    withFileTypes: true,
  })) {
    const name = path.join(relative, entry.name);
    assert.equal(
      entry.isSymbolicLink(),
      false,
      "the runtime fixture must contain real compiled files",
    );
    if (entry.isDirectory()) files.push(...(await filesUnder(directory, name)));
    else files.push(name);
  }
  return files;
}

/**
 * 编译后的 Server 无前端源码和生产 TypeScript loader 仍可独立加载。
 */
test("编译后的 Server 无前端源码和生产 TypeScript loader 仍可独立加载", async () => {
  const temp = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-compiled-loading-"),
  );
  try {
    const runtime = path.join(temp, "runtime");
    const shared = path.join(
      runtime,
      "node_modules",
      "@codex-trajectory",
      "rollout-preview",
    );
    await mkdir(shared, { recursive: true });
    await writeFile(path.join(runtime, "package.json"), '{"type":"module"}');
    await cp(
      new URL("../../server-dist", import.meta.url),
      path.join(runtime, "server-dist"),
      { recursive: true },
    );
    await cp(
      new URL(
        "../../../../packages/rollout-preview/package.json",
        import.meta.url,
      ),
      path.join(shared, "package.json"),
    );
    await cp(
      new URL("../../../../packages/rollout-preview/dist", import.meta.url),
      path.join(shared, "dist"),
      { recursive: true },
    );
    const effect = path.join(runtime, "node_modules/effect");
    await mkdir(effect);
    for (const entry of ["package.json", "dist"])
      await cp(
        new URL("../../node_modules/effect/" + entry, import.meta.url),
        path.join(effect, entry),
        { recursive: true },
      );
    const files = await filesUnder(runtime);
    assert.ok(
      files.includes(
        path.join(
          "node_modules",
          "@codex-trajectory",
          "rollout-preview",
          "dist",
          "rollout-preview.js",
        ),
      ),
    );
    assert.equal(
      files.some(
        (file) => /\.(?:ts|tsx|jsx)$/.test(file) && !file.endsWith(".d.ts"),
      ),
      false,
    );
    assert.equal(
      files.some((file) =>
        file
          .split(path.sep)
          .some((part) =>
            ["src", "web", "react", "typescript", "tsx"].includes(part),
          ),
      ),
      false,
    );
    assert.deepEqual(await readdir(path.join(runtime, "node_modules")), [
      "@codex-trajectory",
      "effect",
    ]);
    assert.deepEqual(
      await readdir(path.join(runtime, "node_modules", "@codex-trajectory")),
      ["rollout-preview"],
    );
    const home = path.join(temp, "synthetic-codex");
    const userHome = path.join(temp, "synthetic-user-home");
    await mkdir(path.join(home, "sessions"), { recursive: true });
    await mkdir(userHome);
    const script = `import assert from "node:assert/strict";
      import { createAppServer } from ${JSON.stringify(pathToFileURL(path.join(runtime, "server-dist/index.js")).href)};
      assert.ok(import.meta.resolve("@codex-trajectory/rollout-preview").endsWith("/dist/rollout-preview.js"));
      await assert.rejects(import("react"), { code: "ERR_MODULE_NOT_FOUND" });
      const home = process.env.CODEX_HOME;
      const server = createAppServer({client:{async request(){return {data:[],nextCursor:null}}}, home, sqliteHome: home, root: ${JSON.stringify(runtime)} });
      try {
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
        const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/sessions", {signal: AbortSignal.timeout(3000)});
        assert.equal(response.status, 200);
        assert.deepEqual(await response.json(), []);
      } finally { await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }); }`;
    await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", script],
      {
        timeout: 10000,
        cwd: runtime,
        env: {
          ...process.env,
          NODE_OPTIONS: "",
          HOME: userHome,
          USERPROFILE: userHome,
          CODEX_HOME: home,
          CODEX_SQLITE_HOME: home,
        },
      },
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
