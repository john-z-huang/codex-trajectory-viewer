import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { assertNetworkOutput, assertNoConsoleErrors } from "../cli-output.js";
import {
  INVALID_COMMAND,
  isolatedChildEnv,
  runCliStep,
  writeJson,
} from "../cli.js";
import {
  BROWSER_LOG_SCRIPT,
  SESSION_GROUP_SCRIPT,
  LOGS_PAGE_SCRIPT,
  checksFor,
} from "../page-checks.js";
import { JSONL_BODY, TARGET_SESSION_TITLE } from "../harness.js";
import { SUBAGENT_PAGE_SCRIPT } from "../subagent-checks.js";
import { AGGREGATE_PAGE_SCRIPT } from "../aggregate-checks.js";
import { TREE_PAGE_SCRIPT } from "../tree-checks.js";

const PLAYWRIGHT_PAGE_SCRIPT = `async page => {
  const targetTitle = ${JSON.stringify(TARGET_SESSION_TITLE)};
  const jsonlBody = ${JSON.stringify(JSONL_BODY)};

  await page.waitForFunction(
    () => document.querySelectorAll('.session-item, .session-group-toggle').length >= 2,
    null,
    { timeout: 20000 },
  );
  const listTitles = await page.evaluate(() =>
    [...document.querySelectorAll('.session-item strong, .session-group-toggle strong')]
      .map(node => node.textContent.trim()),
  );
  if (!listTitles.includes(targetTitle)) {
    throw new Error('Synthetic detail target missing from session list: ' + JSON.stringify(listTitles));
  }

  await page.evaluate(${SESSION_GROUP_SCRIPT});

  await page.evaluate(title => {
    const group = [...document.querySelectorAll('.session-group-toggle')]
      .find(node => node.querySelector('strong')?.textContent === title);
    if (group?.getAttribute('aria-expanded') === 'false') group.click();
  }, targetTitle);
  await page.waitForFunction(title => [...document.querySelectorAll('.session-item strong')]
    .some(node => node.textContent === title), targetTitle, { timeout: 20000 });
  const clicked = await page.evaluate(title => {
    const row = [...document.querySelectorAll('.session-item')]
      .find(node => node.innerText.includes(title));
    if (!row) return false;
    row.click();
    return true;
  }, targetTitle);
  if (!clicked) {
    throw new Error('Could not activate the synthetic detail target through DOM click');
  }
  await page.waitForFunction(title => {
    const panel = document.querySelector('.session-tab-panel:not([hidden])');
    return panel?.querySelector('.session-header h1')?.textContent.includes(title);
  }, targetTitle, { timeout: 20000 });
  await page.waitForFunction(body => {
    const panel = document.querySelector(
      '.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])',
    );
    return panel?.textContent.includes(body);
  }, jsonlBody, { timeout: 20000 });

  const jsonl = await page.evaluate(body => {
    const panel = document.querySelector(
      '.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])',
    );
    return {
      visible: Boolean(panel && !panel.hidden),
      hasBody: Boolean(panel?.textContent.includes(body)),
      hasBaseInstructions: Boolean(panel?.textContent.includes("合成基础指令正文") && panel?.textContent.includes("合成基础指令末尾")),
      panelId: panel?.id,
    };
  }, jsonlBody);
  if (!jsonl.visible || !jsonl.hasBody || !jsonl.hasBaseInstructions) {
    throw new Error('JSONL body was not rendered in the visible JSONL panel');
  }

  const api = await page.evaluate(async () => {
    const response = await fetch('/api/sessions', { cache: 'no-store' });
    const body = await response.json();
    return {
      status: response.status,
      ok: response.ok,
      sessionCount: Array.isArray(body) ? body.length : body.sessions?.length,
    };
  });
  if (!api.ok || api.status !== 200 || api.sessionCount < 2) {
    throw new Error('Synthetic API check failed: ' + JSON.stringify(api));
  }

  const clickedSqlite = await page.evaluate(() => {
    const panel = document.querySelector('.session-tab-panel:not([hidden])');
    const tab = panel?.querySelector('.session-source-tab[aria-controls$="-panel-sqlite"]');
    if (!tab) return false;
    tab.click();
    return true;
  });
  if (!clickedSqlite) throw new Error('SQLite source tab was not found');
  await page.waitForFunction(() => {
    const panel = document.querySelector('.session-tab-panel:not([hidden])');
    const tab = panel?.querySelector('.session-source-tab[aria-controls$="-panel-sqlite"]');
    const sourcePanel = panel?.querySelector('.session-source-panel:not([hidden])');
    return tab?.getAttribute('aria-selected') === 'true' &&
      sourcePanel?.querySelector('.sqlite-section');
  }, null, { timeout: 15000 });

  const sqlite = await page.evaluate(() => {
    const panel = document.querySelector('.session-tab-panel:not([hidden])');
    const sourcePanel = panel?.querySelector('.session-source-panel:not([hidden])');
    const jsonlTab = panel?.querySelector('.session-source-tab[aria-controls$="-panel-jsonl"]');
    const threadFields = [...(sourcePanel?.querySelector('.sqlite-source .sqlite-session-info-row')?.querySelectorAll('dt') ?? [])].map(node => node.textContent);
    const selectedThreadFields = JSON.stringify(threadFields) === JSON.stringify(['id', 'source', 'cwd', 'title', 'tokens_used', 'model']);
    const finalMessage = sourcePanel?.querySelector('.sqlite-turn-final-message');
    const boundedFinalMessage = Boolean(finalMessage && finalMessage.clientHeight > 0 && finalMessage.clientHeight <= 320 && finalMessage.scrollHeight > finalMessage.clientHeight && getComputedStyle(finalMessage).overflowY === 'auto' && finalMessage.textContent.includes('最终消息末尾'));
    if (finalMessage) finalMessage.scrollTop = 100;
    const scrollsFinalMessage = Boolean(finalMessage && finalMessage.scrollTop > 0);
    return {
      boundedFinalMessage, scrollsFinalMessage, selectedThreadFields,
      visible: Boolean(sourcePanel && !sourcePanel.hidden),
      jsonlHidden: jsonlTab?.getAttribute('aria-selected') === 'false',
      hasSection: Boolean(sourcePanel?.querySelector('.sqlite-section')),
      hasSource: sourcePanel?.textContent.includes('state_5.sqlite') ?? false,
      hasHeading: sourcePanel?.textContent.includes('会话说明与轮次记录') ?? false,
      hasTurnMessages: sourcePanel?.querySelector('.sqlite-turn-messages')?.textContent.includes('首条消息正文') && sourcePanel?.querySelector('.sqlite-turn-messages')?.textContent.includes('最终消息正文'),
      hidesRawTurn: !sourcePanel?.querySelector('.sqlite-turn-messages')?.textContent.includes('Synthetic browser smoke turn'),
    };
  });
  if (!sqlite.visible || !sqlite.jsonlHidden || !sqlite.hasSection || !sqlite.hasSource || !sqlite.hasHeading || !sqlite.hasTurnMessages || !sqlite.hidesRawTurn || !sqlite.boundedFinalMessage || !sqlite.scrollsFinalMessage || !sqlite.selectedThreadFields) {
    throw new Error('SQLite source tab did not render as the visible panel: ' + JSON.stringify(sqlite));
  }

  const subagents = await page.evaluate(${SUBAGENT_PAGE_SCRIPT});
  await page.screenshot({ path: 'sqlite-subagent.png' });
  const tree = await page.evaluate(${TREE_PAGE_SCRIPT});
  await page.screenshot({ path: 'session-tree.png' });
  const aggregate = await page.evaluate(${AGGREGATE_PAGE_SCRIPT});
  const activePanel = page.locator('.session-tab-panel:not([hidden])');
  await activePanel.getByRole('tab', {name:'聚合轨迹'}).click();
  await activePanel.locator('.session-aggregate').screenshot({path:'session-aggregate.png'});
  await activePanel.getByRole('button', {name:'并行泳道',exact:true}).click();
  await activePanel.locator('.lane-row[data-thread]').first().waitFor();
  await activePanel.locator('.session-aggregate').screenshot({path:'agent-swimlane.png'});
  await activePanel.getByRole('tab', {name:'会话树'}).click();
  const browserLogs = await page.evaluate(${BROWSER_LOG_SCRIPT});
  return JSON.stringify({
    smokePassed: true,
    listTitles,
    detailTitle: targetTitle,
    jsonl,
    sqlite,
    subagents,
    tree,
    aggregate,
    api,
    browserLogs,
  });
}`;

export async function runPlaywrightSmoke(harness, options) {
  const session = await prepareSession(harness, options);
  let result;
  let failure;

  try {
    await openPage(session);
    result = await inspectPage(session);
  } catch (error) {
    failure = error;
  }

  if (session.openAttempted) {
    try {
      await closeSession(session);
    } catch (cleanupError) {
      failure = combineFailures(failure, cleanupError);
    }
  }
  if (failure) throw failure;

  return {
    provider: "playwright",
    sessionId: session.sessionId,
    chromeExecutable: session.chromeExecutable,
    network: result.network,
    checks: checksFor(harness.target),
  };
}

async function prepareSession(harness, options) {
  const sessionId = "issue43-pw-" + randomUUID().slice(0, 8);
  const outputDir = path.join(harness.artifactDir, "playwright-output");
  const configPath = path.join(harness.artifactDir, "playwright.config.json");
  const scriptPath = path.join(harness.artifactDir, "playwright-page-check.js");
  await mkdir(outputDir, { recursive: true });
  await writeJson(configPath, {
    browser: {
      browserName: "chromium",
      isolated: true,
      launchOptions: {
        headless: true,
        executablePath: options.chromeExecutable,
      },
      contextOptions: { viewport: { width: 1280, height: 900 } },
    },
    outputDir,
    outputMode: "stdout",
    console: { level: "error" },
    network: { allowedOrigins: [harness.origin] },
    timeouts: { action: 10000, navigation: 30000 },
  });
  await writeFile(scriptPath, pageScriptFor(harness) + "\n", "utf8");

  return {
    ...options,
    ...harness,
    state: options.state,
    sessionId,
    sessionArg: "-s=" + sessionId,
    outputDir,
    scriptPath,
    env: isolatedChildEnv(harness.tempRoot, {
      PLAYWRIGHT_CLI_SESSION: sessionId,
    }),
    openAttempted: false,
  };
}

function pageScriptFor(harness) {
  if (harness.target === "logs")
    return `async page => page.evaluate(${LOGS_PAGE_SCRIPT})`;
  return PLAYWRIGHT_PAGE_SCRIPT;
}

async function openPage(session) {
  session.openAttempted = true;
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-open",
    entry: session.playwrightEntry,
    args: [
      session.sessionArg,
      "open",
      session.url,
      "--config=" + path.join(session.artifactDir, "playwright.config.json"),
    ],
    env: session.env,
  });
}

async function inspectPage(session) {
  await runPageCheck(session);
  await captureTreePage(session);
  await checkConsole(session);
  const network = await checkNetwork(session);
  await checkExpectedCliFailure(session);
  return { network };
}

async function captureTreePage(session) {
  if (session.target !== "main") return;
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-tree-screenshot",
    entry: session.playwrightEntry,
    args: [
      session.sessionArg,
      "screenshot",
      "--filename=" + path.join(session.artifactDir, "session-tree.png"),
    ],
    env: session.env,
  });
}

async function runPageCheck(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-page-check",
    entry: session.playwrightEntry,
    args: [session.sessionArg, "run-code", "--filename=" + session.scriptPath],
    env: session.env,
  });
}

async function checkConsole(session) {
  const output = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-console",
    entry: session.playwrightEntry,
    args: ["--json", session.sessionArg, "console", "error"],
    env: session.env,
  });
  assertNoConsoleErrors(output.stdout + "\n" + output.stderr, "Playwright CLI");
}

async function checkNetwork(session) {
  const output = await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-requests",
    entry: session.playwrightEntry,
    args: ["--json", session.sessionArg, "requests", "--static"],
    env: session.env,
  });
  const apiPath = session.target === "logs" ? "/api/logs" : "/api/sessions";
  return assertNetworkOutput(
    output.stdout + "\n" + output.stderr,
    session.origin,
    "Playwright CLI",
    apiPath,
  );
}

async function checkExpectedCliFailure(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-expected-cli-failure",
    entry: session.playwrightEntry,
    args: [session.sessionArg, INVALID_COMMAND],
    env: session.env,
    expectFailure: true,
  });
}

async function closeSession(session) {
  await runCliStep({
    state: session.state,
    artifactDir: session.artifactDir,
    step: "playwright-close",
    entry: session.playwrightEntry,
    args: [session.sessionArg, "close"],
    env: session.env,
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
