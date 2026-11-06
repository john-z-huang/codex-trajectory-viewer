import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createBrowserHarness,
  JSONL_BODY,
  LOG_BODY,
  PROJECT_ROOT,
  TARGET_SESSION_TITLE,
} from "./harness.js";

let PLAYWRIGHT_ENTRY;
let DEVTOOLS_ENTRY;
let CHROME_EXECUTABLE;
let stopSignal;
const activeCommands = new Set();
const INVALID_COMMAND = "__browser_cli_smoke_expected_invalid_command__";

function printHelp() {
  console.log(
    "Usage: node scripts/browser/smoke.js [--provider all|playwright|devtools] [--target all|main|logs] [--artifact-dir path] [--serve]",
  );
  console.log(
    "Environment: BROWSER_ARTIFACT_DIR overrides the default .browser-artifacts output directory.",
  );
  console.log(
    "Environment: PLAYWRIGHT_CLI_PATH and CHROME_DEVTOOLS_CLI_PATH override the CLI executable paths; otherwise PATH is used.",
  );
  console.log(
    "Environment: BROWSER_CHROME_PATH overrides the system Chrome executable.",
  );
}

async function canAccess(filePath, mode) {
  try {
    await access(filePath, mode);
    return true;
  } catch {
    return false;
  }
}

async function findOnPath(commandName) {
  const projectBin = path.resolve(PROJECT_ROOT, "node_modules", ".bin");
  const pathEntries = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean);
  const extensions =
    process.platform === "win32"
      ? (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD")
          .split(";")
          .map((extension) => extension.toLowerCase())
      : [""];
  const names = path.extname(commandName)
    ? [commandName]
    : extensions.map((extension) => commandName + extension);
  for (const entry of pathEntries) {
    const resolvedEntry = path.resolve(entry);
    if (
      resolvedEntry === projectBin ||
      resolvedEntry.startsWith(projectBin + path.sep)
    )
      continue;
    for (const name of names) {
      const candidate = path.resolve(resolvedEntry, name);
      if (
        await canAccess(
          candidate,
          process.platform === "win32" ? constants.F_OK : constants.X_OK,
        )
      )
        return candidate;
    }
  }
  return null;
}

async function resolveCliCommand(envName, commandName) {
  const override = process.env[envName]?.trim();
  const candidate = override
    ? path.isAbsolute(override) || override.includes(path.sep)
      ? path.resolve(override)
      : await findOnPath(override)
    : await findOnPath(commandName);
  if (
    !candidate ||
    !(await canAccess(
      candidate,
      process.platform === "win32" ? constants.F_OK : constants.X_OK,
    ))
  ) {
    throw new Error(
      "Could not find the configured " +
        commandName +
        " executable on PATH; set " +
        envName +
        " to its path",
    );
  }

  const extension = path.extname(candidate).toLowerCase();
  if ([".js", ".cjs", ".mjs"].includes(extension)) {
    return {
      command: process.execPath,
      argsPrefix: [candidate],
      executable: candidate,
    };
  }
  if (process.platform === "win32" && [".cmd", ".bat"].includes(extension)) {
    const shim = await readFile(candidate, "utf8");
    const scriptMatches = [...shim.matchAll(/"([^"\r\n]*\.(?:js|cjs|mjs))"/gi)];
    const scriptToken = scriptMatches.at(-1)?.[1];
    const basedir = path.dirname(candidate) + path.sep;
    const scriptPath = scriptToken
      ?.replace(/%~?dp0%/gi, basedir)
      .replaceAll("\\", path.sep);
    if (
      !scriptPath ||
      !(await canAccess(path.resolve(scriptPath), constants.F_OK))
    ) {
      throw new Error(
        "The " +
          commandName +
          " Windows shim does not expose a Node entry; set " +
          envName +
          " to its .js entry path",
      );
    }
    const resolvedScript = path.resolve(scriptPath);
    return {
      command: process.execPath,
      argsPrefix: [resolvedScript],
      executable: candidate,
    };
  }
  return { command: candidate, argsPrefix: [], executable: candidate };
}

async function resolveChromeExecutable() {
  const override = process.env.BROWSER_CHROME_PATH;
  const candidates = override
    ? [path.resolve(override)]
    : [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
        ...(process.platform === "win32"
          ? [
              path.join(
                process.env.PROGRAMFILES ?? "C:\\Program Files",
                "Google/Chrome/Application/chrome.exe",
              ),
              path.join(
                process.env.LOCALAPPDATA ?? "C:\\",
                "Google/Chrome/Application/chrome.exe",
              ),
            ]
          : []),
        await findOnPath("google-chrome"),
        await findOnPath("google-chrome-stable"),
      ];
  for (const candidate of candidates) {
    if (candidate && (await canAccess(candidate, constants.X_OK)))
      return candidate;
  }
  throw new Error(
    "Chrome was not found; set BROWSER_CHROME_PATH to your installed Chrome executable. No browser is installed automatically.",
  );
}

function parseArgs(argv) {
  const options = {
    provider: "all",
    target: "all",
    artifactRoot: process.env.BROWSER_ARTIFACT_DIR,
    serve: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--help" || argument === "-h") return { help: true };
    if (argument === "--serve") {
      if (options.serve) throw new Error("--serve may only be supplied once");
      options.serve = true;
      continue;
    }
    if (argument === "--provider" || argument.startsWith("--provider=")) {
      const value = argument.includes("=")
        ? argument.slice(argument.indexOf("=") + 1)
        : argv[++index];
      if (!["all", "playwright", "devtools"].includes(value)) {
        throw new Error("--provider must be all, playwright, or devtools");
      }
      options.provider = value;
      continue;
    }
    if (argument === "--target" || argument.startsWith("--target=")) {
      const value = argument.includes("=")
        ? argument.slice(argument.indexOf("=") + 1)
        : argv[++index];
      if (!["all", "main", "logs"].includes(value))
        throw new Error("--target must be all, main, or logs");
      options.target = value;
      continue;
    }
    if (
      argument === "--artifact-dir" ||
      argument.startsWith("--artifact-dir=")
    ) {
      const value = argument.includes("=")
        ? argument.slice(argument.indexOf("=") + 1)
        : argv[++index];
      if (!value) throw new Error("--artifact-dir requires a path");
      options.artifactRoot = path.resolve(value);
      continue;
    }
    throw new Error("Unknown argument: " + argument);
  }
  if (options.serve && options.provider !== "all")
    throw new Error("--serve cannot be combined with --provider");
  return options;
}

async function writeJson(filePath, value) {
  await writeFile(filePath, JSON.stringify(value, null, 2) + "\n", "utf8");
}

function isolatedChildEnv(tempRoot, extra = {}) {
  const childHome = path.join(tempRoot, "cli-home");
  return {
    ...process.env,
    HOME: childHome,
    USERPROFILE: childHome,
    XDG_CONFIG_HOME: path.join(childHome, ".config"),
    XDG_CACHE_HOME: path.join(childHome, ".cache"),
    XDG_DATA_HOME: path.join(childHome, ".local", "share"),
    CODEX_HOME: path.join(tempRoot, "unused-codex-home"),
    CODEX_SQLITE_HOME: path.join(tempRoot, "unused-sqlite-home"),
    NO_UPDATE_NOTIFIER: "1",
    CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1",
    CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1",
    CI: "1",
    ...extra,
  };
}

function runCliStep({
  artifactDir,
  step,
  entry,
  args,
  env,
  expectFailure = false,
  allowAnyExit = false,
  timeoutMs = 60000,
}) {
  const cleaningUp = step.endsWith("-close") || step.endsWith("-stop");
  if (stopSignal && !cleaningUp)
    return Promise.reject(new Error("Interrupted by " + stopSignal));
  return new Promise((resolve, reject) => {
    const stepsDir = path.join(artifactDir, "steps");
    const startedAt = new Date().toISOString();
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let spawnError;
    let killTimer;
    const commandArgs = [...entry.argsPrefix, ...args];
    const child = spawn(entry.command, commandArgs, {
      cwd: artifactDir,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    activeCommands.add(child);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", (error) => {
      spawnError = error;
    });
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
    }, timeoutMs);
    child.once("close", async (exitCode, signal) => {
      activeCommands.delete(child);
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      try {
        await mkdir(stepsDir, { recursive: true });
        await writeFile(
          path.join(stepsDir, step + ".stdout.txt"),
          stdout,
          "utf8",
        );
        await writeFile(
          path.join(stepsDir, step + ".stderr.txt"),
          stderr,
          "utf8",
        );
        const result = {
          step,
          command: entry.command,
          entry: entry.executable,
          args: commandArgs,
          exitCode,
          signal: signal ?? null,
          timedOut,
          spawnError: spawnError
            ? String(spawnError.message ?? spawnError)
            : null,
          startedAt,
          finishedAt: new Date().toISOString(),
          expectedExit: expectFailure ? "non-zero" : "zero",
        };
        await writeJson(path.join(stepsDir, step + ".json"), result);
        if (spawnError) throw spawnError;
        if (stopSignal && !cleaningUp)
          throw new Error("Interrupted by " + stopSignal);
        if (timedOut)
          throw new Error(step + " timed out after " + timeoutMs + " ms");
        if (
          !allowAnyExit &&
          (expectFailure ? exitCode === 0 : exitCode !== 0)
        ) {
          throw new Error(
            step +
              " exited " +
              exitCode +
              (expectFailure ? " but a non-zero exit was expected" : ""),
          );
        }
        if (!expectFailure && !allowAnyExit) {
          let toolError = /^### Error\b/m.test(stdout);
          visitObjects(parseJsonOutput(stdout), (value) => {
            if (value.isError === true) toolError = true;
          });
          if (toolError)
            throw new Error(
              step + " returned a CLI tool error; see its stdout artifact",
            );
          if (
            step.endsWith("page-check") &&
            !/"smokePassed"\s*:\s*true/.test(stdout.replaceAll('\\"', '"'))
          ) {
            throw new Error(step + " did not return the page success marker");
          }
        }
        resolve({ ...result, stdout, stderr });
      } catch (error) {
        reject(error);
      }
    });
  });
}

function parseJsonOutput(text) {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    for (let index = 0; index < trimmed.length; index += 1) {
      if (trimmed[index] !== "{" && trimmed[index] !== "[") continue;
      try {
        return JSON.parse(trimmed.slice(index));
      } catch {
        // Continue to a later JSON fragment in human-readable CLI output.
      }
    }
  }
  return null;
}

function visitObjects(value, callback) {
  if (!value || typeof value !== "object") return;
  callback(value);
  if (Array.isArray(value)) {
    for (const child of value) visitObjects(child, callback);
    return;
  }
  for (const child of Object.values(value)) visitObjects(child, callback);
}

export function assertNoConsoleErrors(output, label) {
  const parsed = parseJsonOutput(output);
  let errors = [];
  if (parsed) {
    visitObjects(parsed, (value) => {
      const severity = String(
        value.level ?? value.severity ?? value.type ?? "",
      ).toLowerCase();
      const message = String(
        value.message ?? value.text ?? value.description ?? "",
      ).toLowerCase();
      if (
        severity === "error" ||
        severity === "exception" ||
        /uncaught (exception|error)/.test(message)
      ) {
        errors.push(value);
      }
    });
  }
  const lower = output.toLowerCase();
  const errorMarkers =
    /net::err_[a-z_]+|uncaught (exception|error)|pageerror|console\.error/;
  if (
    errorMarkers.test(lower) ||
    /\[error\]|\berrors:\s*[1-9]|\berror\s*>/i.test(output)
  )
    errors.push({ output: output.slice(0, 1000) });
  if (errors.length)
    throw new Error(
      label +
        " reported browser console/runtime errors: " +
        JSON.stringify(errors).slice(0, 2000),
    );
}

export function assertNetworkOutput(
  output,
  origin,
  label,
  apiPath = "/api/sessions",
) {
  const parsed = parseJsonOutput(output);
  const requests = [];
  if (parsed) {
    visitObjects(parsed, (value) => {
      if (
        typeof value.url === "string" &&
        (value.method || value.status != null || value.resourceType)
      )
        requests.push(value);
    });
  }
  const text = typeof parsed?.result === "string" ? parsed.result : output;
  for (const match of text.matchAll(
    /\[(\w+)\]\s+(https?:\/\/\S+)\s+=>\s+\[(\d{3})\]/g,
  )) {
    requests.push({
      method: match[1],
      url: match[2],
      status: Number(match[3]),
    });
  }
  const failurePattern =
    /net::ERR_[A-Z_]+|"failed"\s*:\s*true|"errorText"\s*:\s*"[^"]+|request failed/i;
  if (
    failurePattern.test(output) ||
    /(?:=>\s*\[|status(?:Code)?["']?\s*:\s*)[45]\d\d\b/.test(output)
  )
    throw new Error(label + " reported a failed browser request");
  const apiRequests = requests.filter((request) =>
    request.url.includes(apiPath),
  );
  const successfulApiRequest = apiRequests.some(
    (request) => Number(request.status ?? request.statusCode) === 200,
  );
  if (!successfulApiRequest) {
    throw new Error(
      label +
        " network output did not show an HTTP 200 " +
        apiPath +
        " request",
    );
  }
  const externalRequests = requests.filter((request) => {
    try {
      return (
        /^https?:/.test(request.url) && new URL(request.url).origin !== origin
      );
    } catch {
      return false;
    }
  });
  if (externalRequests.length)
    throw new Error(
      label +
        " requested a non-local origin: " +
        JSON.stringify(externalRequests).slice(0, 1200),
    );
  return {
    apiRequestCount: apiRequests.length,
    successfulApiRequest: true,
    parsedRequestCount: requests.length,
  };
}

function browserLogScript() {
  return `async () => {
    const { browserLogger } = await import('/src/lib/logger.ts');
    if (!browserLogger.log('browser_tab', { action: 'open' })) throw new Error('Synthetic browser log was not queued');
    for (let attempt = 0; attempt < 8 && browserLogger.status().queued; attempt += 1) {
      if (!await browserLogger.flush()) throw new Error('Same-origin browser log was rejected');
    }
    const status = browserLogger.status();
    if (status.queued || status.dropped) throw new Error('Browser logs were not persisted without drops');
    return { persisted: true, queued: status.queued, dropped: status.dropped };
  }`;
}

function playwrightPageScript() {
  return [
    "async page => {",
    "  const targetTitle = " + JSON.stringify(TARGET_SESSION_TITLE) + ";",
    "  const jsonlBody = " + JSON.stringify(JSONL_BODY) + ";",
    "  await page.waitForFunction(() => document.querySelectorAll('.session-item').length >= 2, null, { timeout: 20000 });",
    "  const listTitles = await page.evaluate(() => [...document.querySelectorAll('.session-item strong')].map(node => node.textContent.trim()));",
    "  if (!listTitles.includes(targetTitle)) throw new Error('Synthetic detail target missing from session list: ' + JSON.stringify(listTitles));",
    "  const clicked = await page.evaluate(title => {",
    "    const row = [...document.querySelectorAll('.session-item')].find(node => node.innerText.includes(title));",
    "    if (!row) return false;",
    "    row.click();",
    "    return true;",
    "  }, targetTitle);",
    "  if (!clicked) throw new Error('Could not activate the synthetic detail target through DOM click');",
    "  await page.waitForFunction(title => {",
    "    const panel = document.querySelector('.session-tab-panel:not([hidden])');",
    "    return panel?.querySelector('.session-header h1')?.textContent.includes(title);",
    "  }, targetTitle, { timeout: 20000 });",
    "  await page.waitForFunction(body => {",
    "    const panel = document.querySelector('.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])');",
    "    return panel?.textContent.includes(body);",
    "  }, jsonlBody, { timeout: 20000 });",
    "  const jsonl = await page.evaluate(body => {",
    "    const panel = document.querySelector('.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])');",
    "    return { visible: Boolean(panel && !panel.hidden), hasBody: Boolean(panel?.textContent.includes(body)), panelId: panel?.id };",
    "  }, jsonlBody);",
    "  if (!jsonl.visible || !jsonl.hasBody) throw new Error('JSONL body was not rendered in the visible JSONL panel');",
    "  const api = await page.evaluate(async () => {",
    "    const response = await fetch('/api/sessions', { cache: 'no-store' });",
    "    const body = await response.json();",
    "    return { status: response.status, ok: response.ok, sessionCount: Array.isArray(body) ? body.length : body.sessions?.length };",
    "  });",
    "  if (!api.ok || api.status !== 200 || api.sessionCount < 2) throw new Error('Synthetic API check failed: ' + JSON.stringify(api));",
    "  const clickedSqlite = await page.evaluate(() => {",
    "    const panel = document.querySelector('.session-tab-panel:not([hidden])');",
    "    const tab = panel?.querySelector('.session-source-tab[aria-controls$=\"-panel-sqlite\"]');",
    "    if (!tab) return false;",
    "    tab.click();",
    "    return true;",
    "  });",
    "  if (!clickedSqlite) throw new Error('SQLite source tab was not found');",
    "  await page.waitForFunction(() => {",
    "    const panel = document.querySelector('.session-tab-panel:not([hidden])');",
    "    const tab = panel?.querySelector('.session-source-tab[aria-controls$=\"-panel-sqlite\"]');",
    "    const sourcePanel = panel?.querySelector('.session-source-panel:not([hidden])');",
    "    return tab?.getAttribute('aria-selected') === 'true' && sourcePanel?.querySelector('.sqlite-section');",
    "  }, null, { timeout: 15000 });",
    "  const sqlite = await page.evaluate(() => {",
    "    const panel = document.querySelector('.session-tab-panel:not([hidden])');",
    "    const sourcePanel = panel?.querySelector('.session-source-panel:not([hidden])');",
    "    const jsonlTab = panel?.querySelector('.session-source-tab[aria-controls$=\"-panel-jsonl\"]');",
    "    return {",
    "      visible: Boolean(sourcePanel && !sourcePanel.hidden),",
    "      jsonlHidden: jsonlTab?.getAttribute('aria-selected') === 'false',",
    "      hasSection: Boolean(sourcePanel?.querySelector('.sqlite-section')),",
    "      hasSource: sourcePanel?.textContent.includes('state_5.sqlite') ?? false,",
    "      hasHeading: sourcePanel?.textContent.includes('会话说明与轮次记录') ?? false",
    "    };",
    "  });",
    "  if (!sqlite.visible || !sqlite.jsonlHidden || !sqlite.hasSection || !sqlite.hasSource || !sqlite.hasHeading)",
    "    throw new Error('SQLite source tab did not render as the visible panel: ' + JSON.stringify(sqlite));",
    "  const browserLogs = await page.evaluate(" + browserLogScript() + ");",
    "  return JSON.stringify({ smokePassed: true, listTitles, detailTitle: targetTitle, jsonl, sqlite, api, browserLogs });",
    "}",
  ].join("\n");
}

function devtoolsPageScript() {
  return [
    "async () => {",
    "  const targetTitle = " + JSON.stringify(TARGET_SESSION_TITLE) + ";",
    "  const jsonlBody = " + JSON.stringify(JSONL_BODY) + ";",
    "  const waitFor = async (predicate, label) => {",
    "    const deadline = Date.now() + 25000;",
    "    while (Date.now() < deadline) {",
    "      if (predicate()) return;",
    "      await new Promise(resolve => setTimeout(resolve, 100));",
    "    }",
    "    throw new Error('Timed out waiting for ' + label);",
    "  };",
    "  await waitFor(() => document.querySelectorAll('.session-item').length >= 2, 'synthetic session list');",
    "  const listTitles = [...document.querySelectorAll('.session-item strong')].map(node => node.textContent.trim());",
    "  if (!listTitles.includes(targetTitle)) throw new Error('Synthetic detail target missing from session list: ' + JSON.stringify(listTitles));",
    "  const row = [...document.querySelectorAll('.session-item')].find(node => node.innerText.includes(targetTitle));",
    "  if (!row) throw new Error('Synthetic detail target button was not found');",
    "  row.click();",
    "  await waitFor(() => document.querySelector('.session-tab-panel:not([hidden]) .session-header h1')?.textContent.includes(targetTitle), 'active session detail');",
    "  await waitFor(() => document.querySelector('.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])')?.textContent.includes(jsonlBody), 'visible JSONL body');",
    "  const jsonlPanel = document.querySelector('.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])');",
    "  const jsonl = { visible: Boolean(jsonlPanel && !jsonlPanel.hidden), hasBody: Boolean(jsonlPanel?.textContent.includes(jsonlBody)), panelId: jsonlPanel?.id };",
    "  if (!jsonl.visible || !jsonl.hasBody) throw new Error('JSONL body was not rendered in the visible JSONL panel');",
    "  const response = await fetch('/api/sessions', { cache: 'no-store' });",
    "  const apiBody = await response.json();",
    "  const api = { status: response.status, ok: response.ok, sessionCount: Array.isArray(apiBody) ? apiBody.length : apiBody.sessions?.length };",
    "  if (!api.ok || api.status !== 200 || api.sessionCount < 2) throw new Error('Synthetic API check failed: ' + JSON.stringify(api));",
    "  const activePanel = document.querySelector('.session-tab-panel:not([hidden])');",
    "  const sqliteTab = activePanel?.querySelector('.session-source-tab[aria-controls$=\"-panel-sqlite\"]');",
    "  if (!sqliteTab) throw new Error('SQLite source tab was not found');",
    "  sqliteTab.click();",
    "  await waitFor(() => {",
    "    const panel = document.querySelector('.session-tab-panel:not([hidden])');",
    "    const tab = panel?.querySelector('.session-source-tab[aria-controls$=\"-panel-sqlite\"]');",
    "    return tab?.getAttribute('aria-selected') === 'true' && panel?.querySelector('.session-source-panel:not([hidden]) .sqlite-section');",
    "  }, 'visible SQLite source panel');",
    "  const panel = document.querySelector('.session-tab-panel:not([hidden])');",
    "  const visibleSqlite = panel.querySelector('.session-source-panel:not([hidden])');",
    "  const sqlite = {",
    "    visible: Boolean(visibleSqlite && !visibleSqlite.hidden),",
    "    jsonlHidden: panel.querySelector('.session-source-tab[aria-controls$=\"-panel-jsonl\"]')?.getAttribute('aria-selected') === 'false',",
    "    hasSection: Boolean(visibleSqlite.querySelector('.sqlite-section')),",
    "    hasSource: visibleSqlite.textContent.includes('state_5.sqlite'),",
    "    hasHeading: visibleSqlite.textContent.includes('会话说明与轮次记录')",
    "  };",
    "  if (!sqlite.visible || !sqlite.jsonlHidden || !sqlite.hasSection || !sqlite.hasSource || !sqlite.hasHeading)",
    "    throw new Error('SQLite source tab did not render as the visible panel: ' + JSON.stringify(sqlite));",
    "  const browserLogs = await (" + browserLogScript() + ")();",
    "  return { smokePassed: true, listTitles, detailTitle: targetTitle, jsonl, sqlite, api, browserLogs };",
    "}",
  ].join("\n");
}

function logsPageScript() {
  return `async () => {
    const expected = ${JSON.stringify(LOG_BODY)};
    const waitFor = async (predicate, label) => {
      const deadline = Date.now() + 25000;
      while (Date.now() < deadline) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error('Timed out waiting for ' + label);
    };
    await waitFor(() => document.querySelector('.file-list button.file-item'), 'synthetic log file');
    document.querySelector('.file-list button.file-item').click();
    const visiblePanel = () => document.querySelector('.file-panel[role="tabpanel"]:not([hidden])');
    await waitFor(() => visiblePanel()?.innerText.includes(expected), 'visible log content');
    const activeTab = document.querySelector('[role="tab"][aria-selected="true"]');
    if (!activeTab || activeTab.getAttribute('aria-controls') !== visiblePanel().id) throw new Error('No matching active log tab');
    if (!visiblePanel().innerText.includes('synthetic unknown log')) throw new Error('Unknown log value is not visible');
    if (visiblePanel().querySelectorAll('.records .record').length !== 3) throw new Error('Unknown or malformed log rows were dropped');
    const response = await fetch('/api/logs');
    const list = await response.json();
    if (response.status !== 200 || list.files.length !== 1) throw new Error('Synthetic log list API failed');
    const pageResponse = await fetch('/api/logs/' + encodeURIComponent(list.files[0].id));
    const logPage = await pageResponse.json();
    if (pageResponse.status !== 200 || logPage.entries.length !== 3 || !logPage.entries.some(entry => entry.error) || !logPage.entries.some(entry => entry.record?.unknown_event === 'synthetic unknown log')) throw new Error('Synthetic log page API failed');
    return { smokePassed: true, visibleLog: true, activeLogTab: true, retainedRows: 3, api: { status: response.status, pageStatus: pageResponse.status } };
  }`;
}

function checksFor(harness) {
  return harness.target === "logs"
    ? [
        "production static assets",
        "log list",
        "active log tab",
        "visible log content",
        "malformed and unknown rows",
        "API HTTP 200",
        "console",
        "network",
        "non-zero CLI failure",
      ]
    : [
        "list",
        "detail",
        "visible JSONL",
        "visible SQLite",
        "API HTTP 200",
        "browser log persisted",
        "console",
        "network",
        "non-zero CLI failure",
      ];
}

async function runPlaywright(harness) {
  const sessionId = "issue43-pw-" + randomUUID().slice(0, 8);
  const outputDir = path.join(harness.artifactDir, "playwright-output");
  const configPath = path.join(harness.artifactDir, "playwright.config.json");
  const scriptPath = path.join(harness.artifactDir, "playwright-page-check.js");
  await mkdir(outputDir, { recursive: true });
  await writeJson(configPath, {
    browser: {
      browserName: "chromium",
      isolated: true,
      launchOptions: { headless: true, executablePath: CHROME_EXECUTABLE },
      contextOptions: { viewport: { width: 1280, height: 900 } },
    },
    outputDir,
    outputMode: "stdout",
    console: { level: "error" },
    network: { allowedOrigins: [harness.origin] },
    timeouts: { action: 10000, navigation: 30000 },
  });
  const pageScript =
    harness.target === "logs"
      ? `async page => JSON.stringify(await page.evaluate(${logsPageScript()}))`
      : playwrightPageScript();
  await writeFile(scriptPath, pageScript + "\n", "utf8");
  const env = isolatedChildEnv(harness.tempRoot, {
    PLAYWRIGHT_CLI_SESSION: sessionId,
  });
  const sessionArg = "-s=" + sessionId;
  let openAttempted = false;
  let browserOpened = false;
  const results = [];
  try {
    openAttempted = true;
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "playwright-open",
        entry: PLAYWRIGHT_ENTRY,
        args: [sessionArg, "open", harness.url, "--config=" + configPath],
        env,
      }),
    );
    browserOpened = true;
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "playwright-page-check",
        entry: PLAYWRIGHT_ENTRY,
        args: [sessionArg, "run-code", "--filename=" + scriptPath],
        env,
      }),
    );
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "playwright-console",
        entry: PLAYWRIGHT_ENTRY,
        args: ["--json", sessionArg, "console", "error"],
        env,
      }),
    );
    assertNoConsoleErrors(
      results.at(-1).stdout + "\n" + results.at(-1).stderr,
      "Playwright CLI",
    );
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "playwright-requests",
        entry: PLAYWRIGHT_ENTRY,
        args: ["--json", sessionArg, "requests", "--static"],
        env,
      }),
    );
    const network = assertNetworkOutput(
      results.at(-1).stdout + "\n" + results.at(-1).stderr,
      harness.origin,
      "Playwright CLI",
      harness.target === "logs" ? "/api/logs" : "/api/sessions",
    );
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "playwright-expected-cli-failure",
        entry: PLAYWRIGHT_ENTRY,
        args: [sessionArg, INVALID_COMMAND],
        env,
        expectFailure: true,
      }),
    );
    return {
      provider: "playwright",
      sessionId,
      chromeExecutable: CHROME_EXECUTABLE,
      network,
      checks: checksFor(harness),
    };
  } finally {
    if (openAttempted) {
      const close = await runCliStep({
        artifactDir: harness.artifactDir,
        step: "playwright-close",
        entry: PLAYWRIGHT_ENTRY,
        args: [sessionArg, "close"],
        env,
        allowAnyExit: !browserOpened,
      });
      results.push(close);
    }
  }
}

async function runDevtools(harness) {
  const sessionId = randomUUID();
  const profileDir = path.join(harness.tempRoot, "chrome-user-data");
  const env = isolatedChildEnv(harness.tempRoot, {
    CD4A_INTERNAL_DAEMON_SESSION_ID: sessionId,
    CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1",
    CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1",
  });
  const allowedPattern = harness.origin + "/*";
  let startAttempted = false;
  const results = [];
  try {
    startAttempted = true;
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "devtools-start",
        entry: DEVTOOLS_ENTRY,
        args: [
          "start",
          "--headless",
          "--executablePath=" + CHROME_EXECUTABLE,
          "--workspace=" + harness.artifactDir,
          "--userDataDir=" + profileDir,
          "--no-usage-statistics",
          "--no-performance-crux",
          "--allowedUrlPattern=" + allowedPattern,
          "--allowedUrlPattern=" + allowedPattern.replace("http:", "ws:"),
          "--chromeArg=--disable-background-networking",
        ],
        env,
      }),
    );
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "devtools-new-page",
        entry: DEVTOOLS_ENTRY,
        args: [
          "new_page",
          harness.url,
          "--timeout=30000",
          "--output-format=json",
        ],
        env,
      }),
    );
    const pageListing = await runCliStep({
      artifactDir: harness.artifactDir,
      step: "devtools-list-pages",
      entry: DEVTOOLS_ENTRY,
      args: ["list_pages", "--output-format=json"],
      env,
    });
    results.push(pageListing);
    const pageId = findPageId(
      pageListing.stdout + "\n" + pageListing.stderr,
      harness.url,
    );
    if (!pageId)
      throw new Error(
        "Chrome DevTools CLI did not report the synthetic page ID",
      );
    const pageCheckPath = path.join(
      harness.artifactDir,
      "devtools-page-check.js",
    );
    await writeFile(
      pageCheckPath,
      (harness.target === "logs" ? logsPageScript() : devtoolsPageScript()) +
        "\n",
      "utf8",
    );
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "devtools-page-check",
        entry: DEVTOOLS_ENTRY,
        args: [
          "evaluate_script",
          "--sourcePath=" + pageCheckPath,
          "--pageId=" + pageId,
          "--output-format=json",
        ],
        env,
      }),
    );
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "devtools-console",
        entry: DEVTOOLS_ENTRY,
        args: ["list_console_messages", String(pageId), "--output-format=json"],
        env,
      }),
    );
    const consoleOutput = results.at(-1).stdout + "\n" + results.at(-1).stderr;
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "devtools-network",
        entry: DEVTOOLS_ENTRY,
        args: ["list_network_requests", String(pageId), "--output-format=json"],
        env,
      }),
    );
    const network = assertNetworkOutput(
      results.at(-1).stdout + "\n" + results.at(-1).stderr,
      harness.origin,
      "Chrome DevTools CLI",
      harness.target === "logs" ? "/api/logs" : "/api/sessions",
    );
    assertNoConsoleErrors(consoleOutput, "Chrome DevTools CLI");
    results.push(
      await runCliStep({
        artifactDir: harness.artifactDir,
        step: "devtools-expected-cli-failure",
        entry: DEVTOOLS_ENTRY,
        args: [INVALID_COMMAND],
        env,
        expectFailure: true,
      }),
    );
    return {
      provider: "devtools",
      sessionId,
      pageId,
      network,
      checks: checksFor(harness),
    };
  } finally {
    if (startAttempted) {
      const stop = await runCliStep({
        artifactDir: harness.artifactDir,
        step: "devtools-stop",
        entry: DEVTOOLS_ENTRY,
        args: ["stop"],
        env,
        timeoutMs: 30000,
      });
      results.push(stop);
    }
  }
}

function findPageId(output, expectedUrl) {
  const parsed = parseJsonOutput(output);
  let found = null;
  if (parsed) {
    visitObjects(parsed, (value) => {
      const url = String(value.url ?? value.targetUrl ?? "");
      const candidate = value.pageId ?? value.id ?? value.page;
      if (
        url.includes(expectedUrl) &&
        (typeof candidate === "number" || /^\d+$/.test(String(candidate)))
      ) {
        found = Number(candidate);
      }
    });
  }
  if (found != null) return found;
  const match = output.match(/(?:page\s*id|pageId|id)\s*[:#=]\s*(\d+)/i);
  return match ? Number(match[1]) : null;
}

async function runSmoke(provider, artifactRoot, target) {
  const harness = await createBrowserHarness({
    artifactRoot,
    label: target + "-" + provider,
    target,
  });
  const startedAt = new Date().toISOString();
  const manifestPath = path.join(harness.artifactDir, "summary.json");
  let result;
  let error;
  let cleanupResult;
  try {
    await writeJson(manifestPath, {
      runId: harness.runId,
      provider,
      target,
      status: "running",
      url: harness.url,
      startedAt,
      fixtures:
        target === "logs"
          ? "synthetic logs under a temporary directory"
          : "synthetic JSONL and SQLite under a temporary directory",
      browserData: "temporary child HOME and isolated profile",
    });
    result =
      provider === "playwright"
        ? await runPlaywright(harness)
        : await runDevtools(harness);
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    cleanupResult = await harness.cleanup();
    if (cleanupResult.errors?.length)
      error = [error, ...cleanupResult.errors].filter(Boolean).join("; ");
    if (!cleanupResult.tempRootRemoved)
      error = [error, "temporary fixtures/profile directory was not removed"]
        .filter(Boolean)
        .join("; ");
    await writeJson(manifestPath, {
      runId: harness.runId,
      provider,
      target,
      status: error ? "failed" : "passed",
      url: harness.url,
      startedAt,
      finishedAt: new Date().toISOString(),
      fixtures:
        target === "logs"
          ? "synthetic logs under a temporary directory"
          : "synthetic JSONL and SQLite under a temporary directory",
      browserData: "temporary child HOME and isolated profile",
      temporaryRootRemoved: cleanupResult.tempRootRemoved,
      fixturesUnchanged: cleanupResult.fixturesUnchanged,
      cleanupErrors: cleanupResult.errors ?? [],
      result: result ?? null,
      error: error ?? null,
      artifactDir: harness.artifactDir,
    });
  }
  if (error)
    throw new Error(
      provider +
        " smoke failed; evidence: " +
        harness.artifactDir +
        " (" +
        error +
        ")",
    );
  console.log(provider + " CLI smoke passed; evidence: " + harness.artifactDir);
  return { provider, target, artifactDir: harness.artifactDir, ...result };
}

async function waitForStopSignal() {
  await new Promise((resolve) => {
    const stop = () => {
      process.off("SIGINT", stop);
      process.off("SIGTERM", stop);
      resolve();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

async function serveHarness(artifactRoot, target = "main") {
  const harness = await createBrowserHarness({
    artifactRoot,
    label: target + "-manual",
    target,
  });
  const manualPath = path.join(harness.artifactDir, "manual.json");
  const playwrightSession = "issue43-manual-pw-" + randomUUID().slice(0, 8);
  const devtoolsSession = randomUUID();
  await writeJson(manualPath, {
    url: harness.url,
    origin: harness.origin,
    playwrightSession,
    devtoolsSession,
    playwrightProfile: path.join(harness.tempRoot, "manual-playwright-profile"),
    devtoolsProfile: path.join(harness.tempRoot, "manual-devtools-profile"),
    note: "Use only the official local CLIs; the fixtures and profile paths are temporary and removed when this server stops.",
  });
  console.log("Isolated synthetic browser harness: " + harness.url);
  console.log("Manual session and profile details: " + manualPath);
  console.log(
    "Stop this command with Ctrl-C to close Vite/API and remove temporary JSONL/SQLite fixtures.",
  );
  try {
    await waitForStopSignal();
  } finally {
    const cleanup = await harness.cleanup();
    if (cleanup.errors?.length || !cleanup.tempRootRemoved) {
      // Cleanup failure must remain the final error so temporary source retention cannot be hidden.
      // eslint-disable-next-line no-unsafe-finally
      throw new Error(
        "Manual harness cleanup was incomplete: " + JSON.stringify(cleanup),
      );
    }
    console.log(
      "Isolated browser harness stopped; temporary fixtures removed.",
    );
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    printHelp();
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    printHelp();
    return;
  }
  if (options.serve) {
    await serveHarness(
      options.artifactRoot,
      options.target === "all" ? "main" : options.target,
    );
    return;
  }
  for (const signal of ["SIGINT", "SIGTERM"])
    process.on(signal, () => {
      if (stopSignal) return;
      stopSignal = signal;
      for (const command of activeCommands) command.kill("SIGTERM");
    });
  const providers =
    options.provider === "all"
      ? ["playwright", "devtools"]
      : [options.provider];
  CHROME_EXECUTABLE = await resolveChromeExecutable();
  if (providers.includes("playwright"))
    PLAYWRIGHT_ENTRY = await resolveCliCommand(
      "PLAYWRIGHT_CLI_PATH",
      "playwright-cli",
    );
  if (providers.includes("devtools"))
    DEVTOOLS_ENTRY = await resolveCliCommand(
      "CHROME_DEVTOOLS_CLI_PATH",
      "chrome-devtools",
    );
  const results = [];
  const failures = [];
  const targets =
    options.target === "all" ? ["main", "logs"] : [options.target];
  for (const target of targets)
    for (const provider of providers) {
      if (stopSignal) break;
      try {
        results.push(await runSmoke(provider, options.artifactRoot, target));
      } catch (error) {
        failures.push(error.message);
        console.error(error.message);
      }
    }
  console.log(
    JSON.stringify(
      { passed: results.length, failed: failures.length, results, failures },
      null,
      2,
    ),
  );
  if (failures.length) process.exitCode = 1;
  if (stopSignal) process.exitCode = stopSignal === "SIGINT" ? 130 : 143;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(error?.stack ?? error);
    process.exitCode = 1;
  });
}
