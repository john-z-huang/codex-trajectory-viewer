import { execFile } from "node:child_process";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const forbidden = new Set([
  "node_modules",
  ".pnpm-store",
  "archive",
  "pnpm-lock.yaml",
  "dist",
  "server-dist",
  "host-dist",
  ".git",
  ".serena",
  ".browser-artifacts",
  ".playwright-cli",
]);
const codeExtension = /\.(?:[cm]?[jt]s|[jt]sx)$/i;
const sourceDataExtension =
  /\.(?:jsonl|ndjson|sqlite|db)(?:-(?:wal|shm|journal))?$/i;

/** Git -z output preserves spaces/newlines without shell interpolation. */
export async function collectQualityFiles({
  all = false,
  root = repositoryRoot,
} = {}) {
  const files = await gitCandidatePaths(root, all);
  const accepted = [];
  for (const relative of files) {
    if (!isAllowedSourcePath(relative)) continue;
    if (await isRegularFile(path.join(root, relative))) accepted.push(relative);
  }
  return accepted;
}

async function gitCandidatePaths(root, all) {
  const queries = all
    ? [["ls-files", "-z", "--cached", "--others", "--exclude-standard"]]
    : [
        ["diff", "--name-only", "--diff-filter=ACMR", "-z", "HEAD", "--"],
        [
          "diff",
          "--cached",
          "--name-only",
          "--diff-filter=ACMR",
          "-z",
          "HEAD",
          "--",
        ],
        ["ls-files", "--others", "--exclude-standard", "-z"],
      ];
  // -z 保留路径中的空格与换行；execFile 不经 shell 插值。
  const outputs = await Promise.all(
    queries.map((args) =>
      exec("git", ["-C", root, ...args], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      }),
    ),
  );
  return [
    ...new Set(
      outputs.flatMap((result) => result.stdout.split("\0").filter(Boolean)),
    ),
  ].sort();
}

function isAllowedSourcePath(relative) {
  if (
    relative.startsWith("packages/codex-app-server-protocol/src/") ||
    relative ===
      "apps/server/server/codex-app-server-protocol-impl/responses.ts"
  )
    return false;
  if (path.isAbsolute(relative) || sourceDataExtension.test(relative))
    return false;
  return !relative
    .split(/[\\/]/)
    .some((part) => part === ".." || forbidden.has(part));
}

async function isRegularFile(file) {
  const info = await lstat(file).catch((error) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  return info?.isFile() && !info.isSymbolicLink();
}

export async function runQuality(mode, { root = repositoryRoot } = {}) {
  if (mode === "lint" || mode === "lint:fix") return runLint(mode, root);
  if (
    ["format", "format:check", "format:all", "format:check:all"].includes(mode)
  )
    return runFormatting(mode, root);
  throw new Error(
    "Expected lint, lint:fix, format, format:check, format:all or format:check:all.",
  );
}

async function runLint(mode, root) {
  const { ESLint } = await import("../tooling/runtime.js");
  const eslint = new ESLint({
    cwd: root,
    overrideConfigFile: path.join(repositoryRoot, "tooling/eslint.config.js"),
    fix: mode === "lint:fix",
  });
  const files = (await collectQualityFiles({ all: true, root })).filter(
    (file) => codeExtension.test(file),
  );
  const results = files.length ? await eslint.lintFiles(files) : [];
  if (mode === "lint:fix") await ESLint.outputFixes(results);
  const output = await (await eslint.loadFormatter("stylish")).format(results);
  if (output) process.stdout.write(output);
  const failed = results.some(
    (result) => result.errorCount > 0 || result.warningCount > 0,
  );
  process.stdout.write(`ESLint checked ${files.length} code files.\n`);
  return failed ? 1 : 0;
}

async function processFormatFile(relative, context) {
  const { root, prettier, options, write } = context;
  const file = path.join(root, relative);
  const info = await prettier.getFileInfo(file, { resolveConfig: false });
  if (!info.inferredParser) return { checked: 0, failed: 0 };
  const source = await readFile(file, "utf8");
  const config = { ...options, filepath: file };
  if (write) {
    const formatted = await prettier.format(source, config);
    if (formatted !== source) {
      await writeFile(file, formatted);
      process.stdout.write(`Formatted ${relative}\n`);
    }
    return { checked: 1, failed: 0 };
  }
  const valid = await prettier.check(source, config);
  if (!valid) process.stdout.write(`Needs formatting: ${relative}\n`);
  return { checked: 1, failed: valid ? 0 : 1 };
}

// 目录迁移在暂存前显示为删除和未跟踪。仅当文件名和 Git 内容都相同时保留原格式。
async function unchangedMoves(root, files) {
  const { stdout } = await exec(
    "git",
    [
      "-C",
      root,
      "diff",
      "--raw",
      "--no-abbrev",
      "-z",
      "--no-renames",
      "--diff-filter=D",
      "HEAD",
      "--",
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  const entries = stdout.split("\0");
  const removed = new Set();
  for (let i = 0; i + 1 < entries.length; i += 2) {
    const hash = entries[i].split(" ")[2];
    const oldPath = entries[i + 1];
    if (isAllowedSourcePath(oldPath))
      removed.add(hash + "/" + path.basename(oldPath));
  }
  const moved = new Set();
  if (!removed.size) return moved;
  for (let start = 0; start < files.length; start += 100) {
    const group = files.slice(start, start + 100);
    const { stdout: hashes } = await exec("git", [
      "-C",
      root,
      "hash-object",
      "--no-filters",
      "--",
      ...group,
    ]);
    hashes
      .trim()
      .split("\n")
      .forEach((hash, index) => {
        const file = group[index];
        if (removed.delete(hash + "/" + path.basename(file))) moved.add(file);
      });
  }
  return moved;
}

async function runFormatting(mode, root) {
  const { prettier } = await import("../tooling/runtime.js");
  const { default: options } = await import("../tooling/prettier.config.js");
  const all = mode.endsWith(":all");
  const files = await collectQualityFiles({ all, root });
  const moved = all ? new Set() : await unchangedMoves(root, files);
  const context = {
    root,
    prettier,
    options,
    write: mode === "format" || mode === "format:all",
  };
  let checked = 0;
  let failed = 0;
  for (const relative of files) {
    if (moved.has(relative)) continue;
    const result = await processFormatFile(relative, context);
    checked += result.checked;
    failed += result.failed;
  }
  process.stdout.write(
    `Prettier checked ${checked} supported files (${all ? "all tracked/untracked" : "changed since HEAD"}).\n`,
  );
  return failed ? 1 : 0;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  runQuality(process.argv[2])
    .then((code) => {
      process.exitCode = code;
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
