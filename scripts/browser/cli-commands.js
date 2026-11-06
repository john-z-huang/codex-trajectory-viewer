import { constants } from "node:fs";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { PROJECT_ROOT } from "./harness.js";

export async function resolveBrowserCommands(providers) {
  const chromeExecutable = await resolveChromeExecutable();
  const playwrightEntry = providers.includes("playwright")
    ? await resolveCliCommand("PLAYWRIGHT_CLI_PATH", "playwright-cli")
    : null;
  const devtoolsEntry = providers.includes("devtools")
    ? await resolveCliCommand("CHROME_DEVTOOLS_CLI_PATH", "chrome-devtools")
    : null;

  return { chromeExecutable, playwrightEntry, devtoolsEntry };
}

async function resolveCliCommand(envName, commandName) {
  const override = process.env[envName]?.trim();
  const candidate = override
    ? await resolveOverride(override)
    : await findOnPath(commandName);
  await requireExecutable(candidate, envName, commandName);

  const extension = path.extname(candidate).toLowerCase();
  if ([".js", ".cjs", ".mjs"].includes(extension)) {
    return nodeCommand(candidate, candidate);
  }
  if (process.platform === "win32" && [".cmd", ".bat"].includes(extension)) {
    return resolveWindowsShim(candidate, envName, commandName);
  }
  return { command: candidate, argsPrefix: [], executable: candidate };
}

async function resolveOverride(override) {
  if (path.isAbsolute(override) || override.includes(path.sep)) {
    return path.resolve(override);
  }
  return findOnPath(override);
}

async function requireExecutable(candidate, envName, commandName) {
  const accessMode =
    process.platform === "win32" ? constants.F_OK : constants.X_OK;
  if (candidate && (await canAccess(candidate, accessMode))) return;

  throw new Error(
    "Could not find the configured " +
      commandName +
      " executable on PATH; set " +
      envName +
      " to its path",
  );
}

async function resolveWindowsShim(candidate, envName, commandName) {
  const shim = await readFile(candidate, "utf8");
  const matches = [...shim.matchAll(/"([^"\r\n]*\.(?:js|cjs|mjs))"/gi)];
  const token = matches.at(-1)?.[1];
  const basedir = path.dirname(candidate) + path.sep;
  const scriptPath = token
    ?.replace(/%~?dp0%/gi, basedir)
    .replaceAll("\\", path.sep);
  const resolvedScript = scriptPath ? path.resolve(scriptPath) : null;
  if (!resolvedScript || !(await canAccess(resolvedScript, constants.F_OK))) {
    throw new Error(
      "The " +
        commandName +
        " Windows shim does not expose a Node entry; set " +
        envName +
        " to its .js entry path",
    );
  }
  return nodeCommand(resolvedScript, candidate);
}

function nodeCommand(scriptPath, executable) {
  return {
    command: process.execPath,
    argsPrefix: [scriptPath],
    executable,
  };
}

async function findOnPath(commandName) {
  const projectBin = path.resolve(PROJECT_ROOT, "node_modules", ".bin");
  const pathEntries = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean);
  const names = commandNames(commandName);

  for (const entry of pathEntries) {
    const directory = path.resolve(entry);
    if (isProjectBin(directory, projectBin)) continue;

    for (const name of names) {
      const candidate = path.resolve(directory, name);
      if (await canAccess(candidate, executableAccessMode())) return candidate;
    }
  }
  return null;
}

function commandNames(commandName) {
  if (path.extname(commandName)) return [commandName];
  const extensions =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
          .split(";")
          .map((extension) => extension.toLowerCase())
      : [""];
  return extensions.map((extension) => commandName + extension);
}

function isProjectBin(directory, projectBin) {
  return (
    directory === projectBin || directory.startsWith(projectBin + path.sep)
  );
}

function executableAccessMode() {
  return process.platform === "win32" ? constants.F_OK : constants.X_OK;
}

async function canAccess(filePath, mode) {
  try {
    await access(filePath, mode);
    return true;
  } catch {
    return false;
  }
}

async function resolveChromeExecutable() {
  const override = process.env.BROWSER_CHROME_PATH;
  const candidates = override
    ? [path.resolve(override)]
    : await defaultChromeCandidates();
  for (const candidate of candidates) {
    if (candidate && (await canAccess(candidate, constants.X_OK)))
      return candidate;
  }
  throw new Error(
    "Chrome was not found; set BROWSER_CHROME_PATH to your installed Chrome executable. No browser is installed automatically.",
  );
}

async function defaultChromeCandidates() {
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  ];
  if (process.platform === "win32")
    candidates.push(...windowsChromeCandidates());
  candidates.push(await findOnPath("google-chrome"));
  candidates.push(await findOnPath("google-chrome-stable"));
  return candidates;
}

function windowsChromeCandidates() {
  return [
    path.join(
      process.env.PROGRAMFILES ?? "C:\\Program Files",
      "Google/Chrome/Application/chrome.exe",
    ),
    path.join(
      process.env.LOCALAPPDATA ?? "C:\\",
      "Google/Chrome/Application/chrome.exe",
    ),
  ];
}
