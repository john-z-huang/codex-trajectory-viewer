import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const outputGroups = [
  ["trajectory-server/server-dist"],
  ["trajectory-web/dist"],
  ["log-server/server-dist"],
  ["log-web/dist", "log-web/host-dist"],
  ["trajectory-mcp/dist"],
];
const targets = ["server", "web", "log-server", "log-web", "mcp"];
const requiredOutputs = [
  ["trajectory-server/server-dist/index.js"],
  ["trajectory-web/dist/index.html"],
  ["log-server/server-dist/index.js"],
  ["log-web/dist/index.html", "log-web/host-dist/index.js"],
  ["trajectory-mcp/dist/index.js"],
];
const excluded = new Set([
  "node_modules",
  ".git",
  ".serena",
  ".browser-artifacts",
  ".playwright-cli",
  "server-dist",
  "shared-dist",
  "host-dist",
  "dist",
]);
const timedFetch = (url) => fetch(url, { signal: AbortSignal.timeout(2000) });

async function run(args, cwd, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.platform === "win32" ? "npm.cmd" : "npm",
      args,
      { cwd, env, stdio: ["ignore", "pipe", "pipe"] },
    );
    let output = "";
    const collect = (chunk) => {
      output = (output + chunk).slice(-16000);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve(output)
        : reject(
            new Error(
              `npm ${args.join(" ")} failed (${code}) in ${path.basename(cwd)}\n${output}`,
            ),
          ),
    );
  });
}

async function hashes(root, relative = "") {
  const result = {};
  for (const entry of await readdir(path.join(root, relative), {
    withFileTypes: true,
  }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  })) {
    const name = path.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(result, await hashes(root, name));
    else if (entry.isFile())
      result[name] = createHash("sha256")
        .update(await readFile(path.join(root, name)))
        .digest("hex");
    else throw new Error("Unexpected non-file build output: " + name);
  }
  return result;
}

async function listen(server) {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server.address().port;
}

async function launchAndCheck(cwd, env, check, args = ["start"]) {
  const child = spawn(process.platform === "win32" ? "npm.cmd" : "npm", args, {
    cwd,
    env,
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const stop = (signal) => {
    try {
      if (process.platform === "win32") child.kill(signal);
      else process.kill(-child.pid, signal);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  };
  let output = "";
  child.stdout.on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.on("data", (chunk) => {
    output += chunk;
  });
  try {
    const deadline = Date.now() + 15000;
    while (true) {
      if (child.exitCode != null)
        throw new Error("Isolated start exited: " + output);
      try {
        await check();
        break;
      } catch (error) {
        if (Date.now() > deadline)
          throw new Error(
            "Isolated start check timed out: " + String(error) + "\n" + output,
            { cause: error },
          );
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
  } finally {
    if (child.exitCode == null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      stop("SIGTERM");
      const timeout = setTimeout(() => stop("SIGKILL"), 3000);
      await exited;
      clearTimeout(timeout);
    }
  }
}

async function reservePort() {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function verifyMcpStdio(directory, env) {
  const manifest = JSON.parse(
    await readFile(path.join(directory, "package.json"), "utf8"),
  );
  assert.equal(manifest.scripts.start, "node dist/index.js");
  const child = spawn(process.execPath, ["dist/index.js"], {
    cwd: directory,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let pending = "",
    stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-4000);
  });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              "Isolated MCP initialize/tools-list timed out: " + stderr,
            ),
          ),
        10000,
      );
      const fail = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      child.once("error", fail);
      child.once("exit", (code) =>
        fail(new Error("Isolated MCP exited early (" + code + "): " + stderr)),
      );
      child.stdout.on("data", (chunk) => {
        pending += chunk;
        try {
          let newline;
          while ((newline = pending.indexOf("\n")) >= 0) {
            const message = JSON.parse(pending.slice(0, newline));
            pending = pending.slice(newline + 1);
            if (message.id === 1) {
              assert.ok(message.result?.serverInfo);
              child.stdin.write(
                JSON.stringify({
                  jsonrpc: "2.0",
                  method: "notifications/initialized",
                }) + "\n",
              );
              child.stdin.write(
                JSON.stringify({
                  jsonrpc: "2.0",
                  id: 2,
                  method: "tools/list",
                  params: {},
                }) + "\n",
              );
            }
            if (message.id === 2) {
              assert.equal(message.result.tools.length, 8);
              assert.ok(
                message.result.tools.every(
                  (tool) => tool.annotations?.readOnlyHint,
                ),
              );
              clearTimeout(timer);
              child.removeListener("error", fail);
              resolve();
            }
          }
        } catch (error) {
          fail(error);
        }
      });
      child.stdin.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "isolation", version: "1.0.0" },
          },
        }) + "\n",
      );
    });
    assert.equal(stderr, "");
  } finally {
    if (child.pid && child.exitCode === null && child.signalCode === null) {
      const exited = new Promise((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
      await exited;
      clearTimeout(timeout);
    }
  }
}

async function assertOrchestrationRoot(checkout) {
  const manifest = JSON.parse(
    await readFile(path.join(checkout, "package.json"), "utf8"),
  );
  for (const field of [
    "dependencies",
    "devDependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    assert.equal(
      Object.keys(manifest[field] ?? {}).length,
      0,
      "The orchestration root must not declare " + field,
    );
  }
  const lock = JSON.parse(
    await readFile(path.join(checkout, "package-lock.json"), "utf8"),
  );
  assert.deepEqual(
    Object.keys(lock.packages ?? {}).filter((name) =>
      name.startsWith("node_modules/"),
    ),
    [],
    "The root lockfile must not retain application dependencies",
  );
  const entries = await readdir(checkout);
  const forbidden = entries.filter(
    (name) =>
      [
        "src",
        "server",
        "test",
        "config",
        "index.html",
        "node_modules",
      ].includes(name) ||
      /^tsconfig(?:\..+)?\.json$/.test(name) ||
      /^vite\.config\./.test(name),
  );
  assert.deepEqual(
    forbidden,
    [],
    "Application source, test, config and dependencies must belong to their packages",
  );
}

async function main() {
  const tempRoot = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-issue53-isolation-"),
  );
  const syntheticUserHome = path.join(tempRoot, "synthetic-user-home");
  await mkdir(syntheticUserHome);
  const env = {
    ...process.env,
    HOME: syntheticUserHome,
    USERPROFILE: syntheticUserHome,
    NODE_PATH: "",
    NODE_OPTIONS: "",
    PATH: (process.env.PATH ?? "")
      .split(path.delimiter)
      .filter((entry) => !entry.startsWith(projectRoot))
      .join(path.delimiter),
    CODEX_HOME: path.join(tempRoot, "synthetic-codex"),
    CODEX_SQLITE_HOME: path.join(tempRoot, "synthetic-sqlite"),
    CTV_LOG_ROOT: path.join(tempRoot, "synthetic-logs"),
  };
  const unitEnv = { ...env };
  delete unitEnv.CODEX_HOME;
  delete unitEnv.CODEX_SQLITE_HOME;
  const evidence = {
    targets: [],
    packages: [],
    rootIsOrchestrationOnly: false,
    syntheticSourcesUnchanged: false,
  };
  try {
    const checkout = path.join(tempRoot, "checkout");
    await cp(projectRoot, checkout, {
      recursive: true,
      filter: (source) => !excluded.has(path.basename(source)),
    });
    await assertOrchestrationRoot(checkout);
    await run(["run", "install:all"], checkout, env);
    await assertOrchestrationRoot(checkout);
    evidence.rootIsOrchestrationOnly = true;
    for (const pkg of ["trajectory-server", "trajectory-web"]) {
      const manifest = JSON.parse(
        await readFile(path.join(checkout, pkg, "package.json"), "utf8"),
      );
      assert.equal(
        manifest.dependencies?.["@codex-trajectory/rollout-preview"],
        "file:../shared",
        pkg + " must declare its shared package dependency",
      );
    }
    for (let target = 0; target < targets.length; target += 1) {
      for (const group of outputGroups)
        for (const output of group) {
          await rm(path.join(checkout, output), {
            recursive: true,
            force: true,
          });
          if (!outputGroups[target].includes(output)) {
            await mkdir(path.join(checkout, output), { recursive: true });
            await writeFile(
              path.join(checkout, output, ".isolation-sentinel"),
              output,
            );
          }
        }
      const before = await Promise.all(
        outputGroups.map((group) =>
          Promise.all(
            group.map((output) => hashes(path.join(checkout, output))),
          ),
        ),
      );
      await run(["run", "build:" + targets[target]], checkout, env);
      for (const required of requiredOutputs[target])
        assert.ok(
          (await readFile(path.join(checkout, required))).length > 0,
          "Missing build output: " + required,
        );
      if (
        target === 0 &&
        (await readFile(path.join(checkout, "shared/rollout-preview.ts")).catch(
          () => null,
        ))
      ) {
        for (const file of ["rollout-preview.js", "rollout-preview.d.ts"])
          assert.ok(
            (await readFile(path.join(checkout, "shared/dist", file))).length >
              0,
          );
      }
      for (const output of outputGroups[target].filter((output) =>
        /(?:trajectory-web|log-web)\/dist$/.test(output),
      )) {
        const html = await readFile(
          path.join(checkout, output, "index.html"),
          "utf8",
        );
        const assets = [
          ...html.matchAll(/(?:src|href)="(\/assets\/[^"?#]+)/g),
        ].map((match) => match[1]);
        assert.ok(
          assets.some((asset) => asset.endsWith(".js")),
          "Built HTML must reference a JavaScript asset",
        );
        for (const asset of assets)
          assert.ok(
            (await readFile(path.join(checkout, output, asset))).length > 0,
          );
      }
      for (let other = 0; other < targets.length; other += 1) {
        if (other === target) continue;
        const after = await Promise.all(
          outputGroups[other].map((output) =>
            hashes(path.join(checkout, output)),
          ),
        );
        assert.deepEqual(
          after,
          before[other],
          targets[target] + " changed another application's output",
        );
      }
      evidence.targets.push(targets[target]);
      console.log("Independent build passed:", targets[target]);
    }
    await run(["run", "build"], checkout, env);
    const mainRuntime = path.join(tempRoot, "main-runtime");
    const serverRuntime = path.join(mainRuntime, "trajectory-server");
    await mkdir(serverRuntime, { recursive: true });
    for (const item of ["server-dist", "package.json"])
      await cp(
        path.join(checkout, "trajectory-server", item),
        path.join(serverRuntime, item),
        { recursive: true },
      );
    await cp(
      path.join(checkout, "trajectory-web/dist"),
      path.join(mainRuntime, "trajectory-web/dist"),
      { recursive: true },
    );
    const runtimeShared = path.join(
      serverRuntime,
      "node_modules/@codex-trajectory/rollout-preview",
    );
    await mkdir(runtimeShared, { recursive: true });
    for (const item of ["package.json", "dist"])
      await cp(
        path.join(checkout, "shared", item),
        path.join(runtimeShared, item),
        { recursive: true },
      );
    const runtimeFiles = Object.keys(await hashes(mainRuntime));
    assert.ok(
      runtimeFiles.every(
        (file) => !/\.(?:tsx?|jsx)$/.test(file) || file.endsWith(".d.ts"),
      ),
      "Compiled runtime must not contain TypeScript or JSX source",
    );
    assert.ok(
      !runtimeFiles.some((file) =>
        /node_modules\/(?:typescript|react(?:-dom)?)\//.test(file),
      ),
      "Compiled runtime must not require compiler or React packages",
    );
    assert.deepEqual(await readdir(path.join(serverRuntime, "node_modules")), [
      "@codex-trajectory",
    ]);
    assert.deepEqual((await readdir(runtimeShared)).sort(), [
      "dist",
      "package.json",
    ]);
    await mkdir(path.join(env.CODEX_HOME, "sessions"), { recursive: true });
    const rolloutSource = path.join(env.CODEX_HOME, "sessions/startup.jsonl");
    const rolloutBody =
      [
        {
          type: "session_meta",
          payload: {
            id: "synthetic-startup",
            timestamp: "2026-11-06T00:00:00Z",
            cwd: "/synthetic/startup",
          },
        },
        {
          type: "event_msg",
          payload: {
            type: "user_message",
            message: "synthetic production startup",
          },
        },
      ]
        .map((record) => JSON.stringify(record))
        .join("\n") + "\n";
    await writeFile(rolloutSource, rolloutBody);
    const mainPort = await reservePort();
    const mainLogRoot = path.join(tempRoot, "main-owned-log-output");
    await launchAndCheck(
      serverRuntime,
      { ...env, PORT: String(mainPort), CTV_LOG_ROOT: mainLogRoot },
      async () => {
        const base = "http://127.0.0.1:" + mainPort;
        const html = await timedFetch(base);
        assert.equal(html.status, 200);
        assert.match(await html.text(), /<div id="root"><\/div>/);
        const list = await (await timedFetch(base + "/api/sessions")).json();
        assert.equal(list.length, 1);
        assert.equal(list[0].preview, "synthetic production startup");
        const window = await timedFetch(
          base + "/api/sessions/" + list[0].id + "?view=window",
        );
        assert.equal(window.status, 200);
        const health = await (
          await timedFetch(base + "/api/logs/health")
        ).json();
        assert.equal(health.logging.healthy, true);
        assert.equal(health.logging.last_error_code, null);
        assert.ok(
          Object.entries(await hashes(mainLogRoot)).some(([file]) =>
            file.endsWith(".jsonl"),
          ),
          "Main logger must write in its configured synthetic root",
        );
      },
    );
    assert.equal(await readFile(rolloutSource, "utf8"), rolloutBody);
    evidence.mainCompiledRuntime = true;
    console.log(
      "Compiled main npm start passed with only its declared compiled shared package and Web assets",
    );
    // Each isolated family contains only its application and its declared shared dependency.
    await mkdir(env.CTV_LOG_ROOT);
    const dateDir = path.join(env.CTV_LOG_ROOT, "2026-11-06");
    await mkdir(dateDir);
    const fixtureName = "server-" + "a".repeat(32) + "-1.jsonl";
    const fixture = path.join(dateDir, fixtureName);
    const fixtureBody =
      JSON.stringify({ event: "isolation_fixture", level: "info" }) + "\n";
    await writeFile(fixture, fixtureBody);
    const initialSources = await hashes(env.CTV_LOG_ROOT);
    const isolatedPaths = {};
    for (const pkg of [
      "trajectory-server",
      "trajectory-web",
      "log-server",
      "log-web",
      "trajectory-mcp",
    ]) {
      const isolated = path.join(tempRoot, "isolated-" + pkg, pkg);
      isolatedPaths[pkg] = isolated;
      await cp(path.join(projectRoot, pkg), isolated, {
        recursive: true,
        filter: (source) => !excluded.has(path.basename(source)),
      });
      if (["trajectory-server", "trajectory-web"].includes(pkg)) {
        const isolatedShared = path.join(path.dirname(isolated), "shared");
        await cp(path.join(projectRoot, "shared"), isolatedShared, {
          recursive: true,
          filter: (source) => !excluded.has(path.basename(source)),
        });
        for (const args of [
          ["ci"],
          ["run", "typecheck"],
          ["test"],
          ["run", "build"],
        ])
          await run(args, isolatedShared, args[0] === "test" ? unitEnv : env);
        const dependency = path.join(
          isolated,
          "node_modules/@codex-trajectory/rollout-preview",
        );
        await run(["ci"], isolated, env);
        assert.ok(
          await lstat(dependency),
          pkg + " must install its declared shared package locally",
        );
        if (!evidence.packages.includes("shared"))
          evidence.packages.push("shared");
      } else await run(["ci"], isolated, env);
      for (const args of [["run", "typecheck"], ["test"], ["run", "build"]])
        await run(args, isolated, args[0] === "test" ? unitEnv : env);
      if (pkg === "trajectory-mcp") {
        await verifyMcpStdio(isolated, {
          ...env,
          CTV_MCP_SERVER_URL: "http://127.0.0.1:4317",
        });
        evidence.packages.push(pkg);
        console.log("Isolated MCP compiled stdio startup passed:", pkg);
        continue;
      }
      const port = await reservePort();
      if (pkg === "trajectory-server") {
        await launchAndCheck(
          isolated,
          {
            ...env,
            PORT: String(port),
            CTV_LOG_ROOT: path.join(tempRoot, "isolated-server-owned-logs"),
          },
          async () => {
            const base = "http://127.0.0.1:" + port;
            const response = await timedFetch(base + "/api/sessions");
            assert.equal(response.status, 200);
            const sessions = await response.json();
            assert.equal(sessions.length, 1);
            assert.equal(sessions[0].preview, "synthetic production startup");
            assert.equal(
              (await timedFetch(base + "/")).status,
              404,
              "The standalone API must run without Web assets",
            );
          },
        );
        evidence.packages.push(pkg);
        console.log("Isolated package passed:", pkg);
        continue;
      }
      if (pkg === "trajectory-web") {
        await launchAndCheck(
          isolated,
          env,
          async () => {
            const base = "http://127.0.0.1:" + port;
            const response = await timedFetch(base);
            assert.equal(response.status, 200);
            const html = await response.text();
            assert.match(html, /<div id="root"><\/div>/);
            const asset = html.match(/src="(\/assets\/[^"?#]+\.js)"/)?.[1];
            assert.ok(asset);
            assert.equal((await timedFetch(base + asset)).status, 200);
          },
          ["run", "preview", "--", "--port", String(port), "--strictPort"],
        );
        evidence.packages.push(pkg);
        console.log("Isolated package preview passed:", pkg);
        continue;
      }
      const startEnv = {
        ...env,
        CTV_LOG_VIEWER_PORT: String(
          pkg === "log-server" ? port : await reservePort(),
        ),
        CTV_LOG_WEB_PORT: String(port),
      };
      await launchAndCheck(isolated, startEnv, async () => {
        const base = "http://127.0.0.1:" + port;
        const response = await timedFetch(
          base + (pkg === "log-server" ? "/api/logs" : "/"),
        );
        assert.equal(response.status, 200);
        if (pkg === "log-web") {
          assert.match(await response.text(), /<div id="root"><\/div>/);
          assert.equal(
            (await timedFetch(base + "/api/logs")).status,
            502,
            "offline API should be a readable proxy error",
          );
        } else {
          const list = await response.json();
          const file = list.files.find((item) => item.name === fixtureName);
          assert.ok(file, "Isolated server must discover the synthetic log");
          const pageResponse = await timedFetch(
            base + "/api/logs/" + encodeURIComponent(file.id),
          );
          assert.equal(pageResponse.status, 200);
          const page = await pageResponse.json();
          assert.ok(
            page.entries.some((entry) =>
              entry.raw.includes("isolation_fixture"),
            ),
          );
          const download = await timedFetch(
            base +
              "/api/logs/" +
              encodeURIComponent(file.id) +
              "/download?revision=" +
              encodeURIComponent(page.revision),
          );
          assert.equal(download.status, 200);
          assert.equal(await download.text(), fixtureBody);
        }
      });
      evidence.packages.push(pkg);
      console.log("Isolated package passed:", pkg);
    }
    const apiPort = await reservePort();
    let webPort = await reservePort();
    while (webPort === apiPort) webPort = await reservePort();
    const onlineEnv = {
      ...env,
      CTV_LOG_VIEWER_PORT: String(apiPort),
      CTV_LOG_WEB_PORT: String(webPort),
    };
    await launchAndCheck(isolatedPaths["log-server"], onlineEnv, async () => {
      assert.equal(
        (await timedFetch("http://127.0.0.1:" + apiPort + "/api/logs")).status,
        200,
      );
      await launchAndCheck(isolatedPaths["log-web"], onlineEnv, async () => {
        const base = "http://127.0.0.1:" + webPort;
        const html = await (await timedFetch(base)).text();
        const asset = html.match(/src="(\/assets\/[^"?#]+\.js)"/)?.[1];
        assert.ok(asset);
        assert.equal((await timedFetch(base + asset)).status, 200);
        const list = await (await timedFetch(base + "/api/logs")).json();
        const file = list.files.find((item) => item.name === fixtureName);
        assert.ok(file);
        const page = await (
          await timedFetch(base + "/api/logs/" + encodeURIComponent(file.id))
        ).json();
        assert.ok(
          page.entries.some((entry) => entry.raw.includes("isolation_fixture")),
        );
        const download = await timedFetch(
          base +
            "/api/logs/" +
            encodeURIComponent(file.id) +
            "/download?revision=" +
            encodeURIComponent(page.revision),
        );
        assert.equal(download.status, 200);
        assert.equal(await download.text(), fixtureBody);
      });
    });
    evidence.productionProxy = true;
    assert.deepEqual(await hashes(env.CTV_LOG_ROOT), initialSources);
    evidence.syntheticSourcesUnchanged = true;
    console.log(JSON.stringify(evidence, null, 2));
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
