import { execFile } from "node:child_process";
import { lstat, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
export const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const forbidden = new Set([
  "node_modules",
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
  const outputs = await Promise.all(
    queries.map((args) =>
      exec("git", ["-C", root, ...args], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      }),
    ),
  );
  const files = [
    ...new Set(
      outputs.flatMap((result) => result.stdout.split("\0").filter(Boolean)),
    ),
  ].sort();
  const accepted = [];
  for (const relative of files) {
    if (
      path.isAbsolute(relative) ||
      relative
        .split(/[\\/]/)
        .some((part) => part === ".." || forbidden.has(part))
    )
      continue;
    if (sourceDataExtension.test(relative)) continue;
    const file = path.join(root, relative);
    const info = await lstat(file).catch((error) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (info?.isFile() && !info.isSymbolicLink()) accepted.push(relative);
  }
  return accepted;
}

export async function runQuality(mode, { root = repositoryRoot } = {}) {
  const isLint = mode === "lint" || mode === "lint:fix";
  const isFormat = [
    "format",
    "format:check",
    "format:all",
    "format:check:all",
  ].includes(mode);
  if (!isLint && !isFormat)
    throw new Error(
      "Expected lint, lint:fix, format, format:check, format:all or format:check:all.",
    );
  if (isLint) {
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
    const output = await (
      await eslint.loadFormatter("stylish")
    ).format(results);
    if (output) process.stdout.write(output);
    const failed = results.some(
      (result) => result.errorCount > 0 || result.warningCount > 0,
    );
    process.stdout.write(`ESLint checked ${files.length} code files.\n`);
    return failed ? 1 : 0;
  }
  const { prettier } = await import("../tooling/runtime.js");
  const { default: options } = await import("../tooling/prettier.config.js");
  const files = await collectQualityFiles({ all: mode.endsWith(":all"), root });
  const write = mode === "format" || mode === "format:all";
  let checked = 0,
    failed = 0;
  for (const relative of files) {
    const file = path.join(root, relative);
    const info = await prettier.getFileInfo(file, { resolveConfig: false });
    if (!info.inferredParser) continue;
    checked += 1;
    const source = await readFile(file, "utf8");
    const config = { ...options, filepath: file };
    if (write) {
      const formatted = await prettier.format(source, config);
      if (formatted !== source) {
        await writeFile(file, formatted);
        process.stdout.write(`Formatted ${relative}\n`);
      }
    } else if (!(await prettier.check(source, config))) {
      failed += 1;
      process.stdout.write(`Needs formatting: ${relative}\n`);
    }
  }
  process.stdout.write(
    `Prettier checked ${checked} supported files (${mode.endsWith(":all") ? "all tracked/untracked" : "changed since HEAD"}).\n`,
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
