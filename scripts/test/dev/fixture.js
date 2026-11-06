import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startDevelopment } from "../../dev.js";

export async function until(predicate) {
  const deadline = Date.now() + 1000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "development stage did not settle");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function syntheticChild(command, args, options) {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.signalCode = null;
  child.signals = [];
  child.command = command;
  child.args = args;
  child.options = options;
  child.finish = (code, signal = null) => {
    child.exitCode = code;
    child.signalCode = signal;
    child.emit("exit", code, signal);
    child.stdout.end();
    child.stderr.end();
    child.emit("close", code, signal);
  };
  child.kill = (signal) => {
    child.signals.push(signal);
    queueMicrotask(() => child.finish(null, signal));
    return true;
  };
  return child;
}

async function syntheticEnvironment(root) {
  const environment = {
    HOME: path.join(root, "synthetic-user-home"),
    USERPROFILE: path.join(root, "synthetic-user-home"),
    CODEX_HOME: path.join(root, "synthetic-codex"),
    CODEX_SQLITE_HOME: path.join(root, "synthetic-sqlite"),
    CTV_LOG_ROOT: path.join(root, "synthetic-logs"),
  };
  for (const directory of new Set(Object.values(environment)))
    await mkdir(directory);
  return environment;
}

export async function fixture(t, options = {}) {
  const root = await mkdtemp(
    path.join(await realpath(os.tmpdir()), "ctv-dev-startup-"),
  );
  const environment = await syntheticEnvironment(root);
  const children = [];
  const signalSource = new EventEmitter();
  let output = "";
  let errors = "";
  const development = startDevelopment({
    root,
    environment,
    signalSource,
    spawnProcess(command, args, spawnOptions) {
      const child = syntheticChild(command, args, spawnOptions);
      children.push(child);
      return child;
    },
    stdout: {
      write: (chunk) => {
        output += chunk;
      },
    },
    stderr: {
      write: (chunk) => {
        errors += chunk;
      },
    },
    ...options,
  });
  t.after(async () => {
    await development.stop();
    await rm(root, { recursive: true, force: true });
  });
  return {
    root,
    development,
    children,
    signalSource,
    environment,
    output: () => output,
    lastOutput: () => output.trimEnd().split(/\r?\n/).at(-1),
    errors: () => errors,
  };
}
