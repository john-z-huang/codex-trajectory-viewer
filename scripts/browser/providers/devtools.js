import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertNetworkOutput,
  assertNoConsoleErrors,
  findPageId,
} from "../cli-output.js";
import { INVALID_COMMAND, isolatedChildEnv, runCliStep } from "../cli.js";
import {
  BROWSER_LOG_SCRIPT,
  SESSION_GROUP_SCRIPT,
  LOGS_PAGE_SCRIPT,
  checksFor,
} from "../page-checks.js";
import { JSONL_BODY, TARGET_SESSION_TITLE } from "../harness.js";
import { UNIFIED_PAGE_SCRIPT } from "../unified-checks.js";
import { SUBAGENT_PAGE_SCRIPT } from "../subagent-checks.js";
import { TREE_PAGE_SCRIPT } from "../tree-checks.js";

export async function runDevtoolsSmoke(harness, options) {
  const session = prepareSession(harness, options);
  let result;
  let failure;

  try {
    await startDaemon(session);
    result = await inspectPage(session);
  } catch (error) {
    failure = error;
  }

  if (session.daemonStartAttempted) {
    try {
      await stopDaemon(session);
    } catch (cleanupError) {
      failure = combineFailures(failure, cleanupError);
    }
  }
  if (failure) throw failure;

  return {
    provider: "devtools",
    sessionId: session.sessionId,
    pageId: result.pageId,
    network: result.network,
    checks: checksFor(harness.target),
  };
}

function prepareSession(harness, options) {
  const sessionId = randomUUID();
  const profileDir = path.join(harness.tempRoot, "chrome-user-data");
  const allowedPattern = harness.origin + "/*";
  const env = isolatedChildEnv(harness.tempRoot, {
    CD4A_INTERNAL_DAEMON_SESSION_ID: sessionId,
    CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1",
    CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1",
  });

  return {
    ...options,
    ...harness,
    state: options.state,
    sessionId,
    profileDir,
    allowedHttpPattern: allowedPattern,
    allowedWebSocketPattern: allowedPattern.replace("http:", "ws:"),
    env,
    daemonStartAttempted: false,
  };
}

async function startDaemon(session) {
  // 清理步骤只针对本次创建的 daemon session ID。
  session.daemonStartAttempted = true;
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-start",
    entry: session.devtoolsEntry,
    args: [
      "start",
      "--headless",
      "--executablePath=" + session.chromeExecutable,
      "--workspace=" + session.artifactDir,
      "--userDataDir=" + session.profileDir,
      "--no-usage-statistics",
      "--no-performance-crux",
      "--allowedUrlPattern=" + session.allowedHttpPattern,
      "--allowedUrlPattern=" + session.allowedWebSocketPattern,
      "--chromeArg=--disable-background-networking",
    ],
    env: session.env,
  });
}

async function inspectPage(session) {
  await openPage(session);
  const pageId = await identifyPage(session);
  await evaluatePage(session, pageId);
  await captureUnifiedPage(session, pageId);
  const consoleOutput = await readConsole(session, pageId);
  const network = await readNetwork(session, pageId);
  assertNoConsoleErrors(consoleOutput, "Chrome DevTools CLI");
  await checkExpectedCliFailure(session);
  return { pageId, network };
}

async function captureUnifiedPage(session, pageId) {
  if (session.target !== "main") return;
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-unified-screenshot",
    entry: session.devtoolsEntry,
    args: [
      "take_screenshot",
      String(pageId),
      "--filePath=" + path.join(session.artifactDir, "unified-timeline.png"),
    ],
    env: session.env,
  });
}

async function openPage(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-new-page",
    entry: session.devtoolsEntry,
    args: ["new_page", session.url, "--timeout=30000", "--output-format=json"],
    env: session.env,
  });
}

async function identifyPage(session) {
  const result = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-list-pages",
    entry: session.devtoolsEntry,
    args: ["list_pages", "--output-format=json"],
    env: session.env,
  });
  const pageId = findPageId(result.stdout + "\n" + result.stderr, session.url);
  if (pageId != null) return pageId;

  throw new Error("Chrome DevTools CLI did not report the synthetic page ID");
}

async function evaluatePage(session, pageId) {
  const scriptPath = path.join(session.artifactDir, "devtools-page-check.js");
  await writeFile(scriptPath, pageScriptFor(session) + "\n", "utf8");
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-page-check",
    entry: session.devtoolsEntry,
    args: [
      "evaluate_script",
      "--sourcePath=" + scriptPath,
      "--pageId=" + pageId,
      "--output-format=json",
    ],
    env: session.env,
  });
}

function pageScriptFor(session) {
  return session.target === "logs" ? LOGS_PAGE_SCRIPT : DEVTOOLS_PAGE_SCRIPT;
}

async function readConsole(session, pageId) {
  const result = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-console",
    entry: session.devtoolsEntry,
    args: ["list_console_messages", String(pageId), "--output-format=json"],
    env: session.env,
  });
  return result.stdout + "\n" + result.stderr;
}

async function readNetwork(session, pageId) {
  const result = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-network",
    entry: session.devtoolsEntry,
    args: ["list_network_requests", String(pageId), "--output-format=json"],
    env: session.env,
  });
  const apiPath = session.target === "logs" ? "/api/logs" : "/api/sessions";
  return assertNetworkOutput(
    result.stdout + "\n" + result.stderr,
    session.origin,
    "Chrome DevTools CLI",
    apiPath,
  );
}

async function checkExpectedCliFailure(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-expected-cli-failure",
    entry: session.devtoolsEntry,
    args: [INVALID_COMMAND],
    env: session.env,
    expectFailure: true,
  });
}

async function stopDaemon(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "devtools-stop",
    entry: session.devtoolsEntry,
    args: ["stop"],
    env: session.env,
    timeoutMs: 30000,
  });
}

function combineFailures(primary, cleanup) {
  if (!primary) return cleanup;
  return new Error(
    (primary.message ?? String(primary)) +
      "; provider cleanup failed: " +
      (cleanup.message ?? String(cleanup)),
    { cause: primary },
  );
}

const DEVTOOLS_PAGE_SCRIPT = `async () => {
  const targetTitle = ${JSON.stringify(TARGET_SESSION_TITLE)};
  const jsonlBody = ${JSON.stringify(JSONL_BODY)};

  const waitFor = async (predicate, label) => {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Timed out waiting for ' + label);
  };

  await waitFor(
    () => document.querySelectorAll('.session-item, .session-group-toggle').length >= 2,
    'synthetic session list',
  );
  const listTitles = [...document.querySelectorAll('.session-item strong, .session-group-toggle strong')]
    .map(node => node.textContent.trim());
  if (!listTitles.includes(targetTitle)) {
    throw new Error('Synthetic detail target missing from session list: ' + JSON.stringify(listTitles));
  }

  await (${SESSION_GROUP_SCRIPT})();

  const targetGroup = [...document.querySelectorAll('.session-group-toggle')]
    .find(node => node.querySelector('strong')?.textContent === targetTitle);
  if (targetGroup?.getAttribute('aria-expanded') === 'false') targetGroup.click();
  await waitFor(() => [...document.querySelectorAll('.session-item strong')]
    .some(node => node.textContent === targetTitle), 'expanded detail target');
  const row = [...document.querySelectorAll('.session-item')]
    .find(node => node.innerText.includes(targetTitle));
  if (!row) throw new Error('Synthetic detail target button was not found');
  row.click();
  await waitFor(
    () => document.querySelector(
      '.session-tab-panel:not([hidden]) .session-header h1',
    )?.textContent.includes(targetTitle),
    'active session detail',
  );
  await waitFor(
    () => document.querySelector(
      '.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])',
    )?.textContent.includes(jsonlBody),
    'visible JSONL body',
  );

  const jsonlPanel = document.querySelector(
    '.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])',
  );
  const jsonl = {
    visible: Boolean(jsonlPanel && !jsonlPanel.hidden),
    hasBody: Boolean(jsonlPanel?.textContent.includes(jsonlBody)),
      hasBaseInstructions: Boolean(jsonlPanel?.textContent.includes("合成基础指令正文") && jsonlPanel?.textContent.includes("合成基础指令末尾")),
    panelId: jsonlPanel?.id,
  };
  if (!jsonl.visible || !jsonl.hasBody || !jsonl.hasBaseInstructions) {
    throw new Error('JSONL body was not rendered in the visible JSONL panel');
  }

  const response = await fetch('/api/sessions', { cache: 'no-store' });
  const apiBody = await response.json();
  const api = {
    status: response.status,
    ok: response.ok,
    sessionCount: Array.isArray(apiBody) ? apiBody.length : apiBody.sessions?.length,
  };
  if (!api.ok || api.status !== 200 || api.sessionCount < 2) {
    throw new Error('Synthetic API check failed: ' + JSON.stringify(api));
  }

  const activePanel = document.querySelector('.session-tab-panel:not([hidden])');
  const sqliteTab = activePanel?.querySelector('.session-source-tab[aria-controls$="-panel-sqlite"]');
  if (!sqliteTab) throw new Error('SQLite source tab was not found');
  sqliteTab.click();
  await waitFor(() => {
    const panel = document.querySelector('.session-tab-panel:not([hidden])');
    const tab = panel?.querySelector('.session-source-tab[aria-controls$="-panel-sqlite"]');
    return tab?.getAttribute('aria-selected') === 'true' &&
      panel?.querySelector('.session-source-panel:not([hidden]) .sqlite-section');
  }, 'visible SQLite source panel');

  const panel = document.querySelector('.session-tab-panel:not([hidden])');
  const visibleSqlite = panel.querySelector('.session-source-panel:not([hidden])');
  const threadFields = [...(visibleSqlite?.querySelector('.sqlite-source .sqlite-session-info-row')?.querySelectorAll('dt') ?? [])].map(node => node.textContent);
    const selectedThreadFields = JSON.stringify(threadFields) === JSON.stringify(['id', 'source', 'cwd', 'title', 'tokens_used', 'model']);
    const finalMessage = visibleSqlite?.querySelector('.sqlite-turn-final-message');
    const boundedFinalMessage = Boolean(finalMessage && finalMessage.clientHeight > 0 && finalMessage.clientHeight <= 320 && finalMessage.scrollHeight > finalMessage.clientHeight && getComputedStyle(finalMessage).overflowY === 'auto' && finalMessage.textContent.includes('最终消息末尾'));
    if (finalMessage) finalMessage.scrollTop = 100;
    const scrollsFinalMessage = Boolean(finalMessage && finalMessage.scrollTop > 0);
    const sqlite = {
    boundedFinalMessage, scrollsFinalMessage, selectedThreadFields,
    visible: Boolean(visibleSqlite && !visibleSqlite.hidden),
    jsonlHidden: panel.querySelector('.session-source-tab[aria-controls$="-panel-jsonl"]')?.getAttribute('aria-selected') === 'false',
    hasSection: Boolean(visibleSqlite.querySelector('.sqlite-section')),
    hasSource: visibleSqlite.textContent.includes('state_5.sqlite'),
    hasHeading: visibleSqlite?.textContent.includes('会话说明与轮次记录') ?? false,
      hasTurnMessages: visibleSqlite?.querySelector('.sqlite-turn-messages')?.textContent.includes('首条消息正文') && visibleSqlite?.querySelector('.sqlite-turn-messages')?.textContent.includes('最终消息正文'),
      hidesRawTurn: !visibleSqlite?.querySelector('.sqlite-turn-messages')?.textContent.includes('Synthetic browser smoke turn'),
  };
  if (!sqlite.visible || !sqlite.jsonlHidden || !sqlite.hasSection || !sqlite.hasSource || !sqlite.hasHeading || !sqlite.hasTurnMessages || !sqlite.hidesRawTurn || !sqlite.boundedFinalMessage || !sqlite.scrollsFinalMessage || !sqlite.selectedThreadFields) {
    throw new Error('SQLite source tab did not render as the visible panel: ' + JSON.stringify(sqlite));
  }

  const subagents = await (${SUBAGENT_PAGE_SCRIPT})();
  const unified = await (${UNIFIED_PAGE_SCRIPT})();
  const tree = await (${TREE_PAGE_SCRIPT})();
  const browserLogs = await (${BROWSER_LOG_SCRIPT})();
  return { smokePassed: true, listTitles, detailTitle: targetTitle, jsonl, sqlite, subagents, unified, tree, api, browserLogs };
}`;
