import { LOG_BODY } from "./harness.js";

export function checksFor(target) {
  if (target === "logs") {
    return [
      "production static assets",
      "log list",
      "active log tab",
      "visible log content",
      "malformed and unknown rows",
      "API HTTP 200",
      "console",
      "network",
      "non-zero CLI failure",
    ];
  }

  return [
    "list",
    "empty initial workspace",
    "manual session opening",
    "detail",
    "visible JSONL",
    "visible SQLite",
    "SQLite subagent activity protocol fields",
    "visible unified timeline",
    "unified turn and causal order",
    "unified relation navigation",
    "unified subagent activity protocol fields",
    "session task tree and nested subagents",
    "tree nodes with JSONL and SQLite evidence",
    "API HTTP 200",
    "browser log persisted",
    "console",
    "network",
    "non-zero CLI failure",
  ];
}

export const BROWSER_LOG_SCRIPT = `async () => {
  const { browserLogger } = await import('/src/lib/logger.ts');
  if (!browserLogger.log('browser_tab', { action: 'open' })) {
    throw new Error('Synthetic browser log was not queued');
  }
  for (let attempt = 0; attempt < 8 && browserLogger.status().queued; attempt += 1) {
    if (!await browserLogger.flush()) throw new Error('Same-origin browser log was rejected');
  }
  const status = browserLogger.status();
  if (status.queued || status.dropped) {
    throw new Error('Browser logs were not persisted without drops');
  }
  return { persisted: true, queued: status.queued, dropped: status.dropped };
}`;

export const LOGS_PAGE_SCRIPT = `async () => {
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
  if (!activeTab || activeTab.getAttribute('aria-controls') !== visiblePanel().id) {
    throw new Error('No matching active log tab');
  }
  if (!visiblePanel().innerText.includes('synthetic unknown log')) {
    throw new Error('Unknown log value is not visible');
  }
  if (visiblePanel().querySelectorAll('.records .record').length !== 3) {
    throw new Error('Unknown or malformed log rows were dropped');
  }

  const response = await fetch('/api/logs');
  const list = await response.json();
  if (response.status !== 200 || list.files.length !== 1) {
    throw new Error('Synthetic log list API failed');
  }
  const pageResponse = await fetch('/api/logs/' + encodeURIComponent(list.files[0].id));
  const logPage = await pageResponse.json();
  if (pageResponse.status !== 200 || logPage.entries.length !== 3 ||
    !logPage.entries.some(entry => entry.error) ||
    !logPage.entries.some(entry => entry.record?.unknown_event === 'synthetic unknown log')) {
    throw new Error('Synthetic log page API failed');
  }

  return {
    smokePassed: true,
    visibleLog: true,
    activeLogTab: true,
    retainedRows: 3,
    api: { status: response.status, pageStatus: pageResponse.status },
  };
}`;

// 两条 CLI 路线复用相同的真实 DOM 聚合验收。
export const SESSION_GROUP_SCRIPT = `async () => {
  const waitFor = async (predicate, label) => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw new Error('Timed out waiting for session grouping: ' + label);
  };
  const list = document.querySelector('.session-list');
  const toggle = () => list.querySelector('.session-toggle');
  const child = () => [...list.querySelectorAll('.session-item strong')]
    .find(node => node.textContent === 'cli-worker');
  const guardian = () => [...list.querySelectorAll('.session-item strong')]
    .find(node => node.textContent === 'CLI smoke Guardian review');
  const parent = () => [...list.querySelectorAll('.session-item strong')]
    .find(node => node.textContent === 'CLI smoke primary row');
  if (document.querySelector('.session-tab-panel') || document.querySelector('.session-tabs [role="tab"]') ||
      document.querySelector('.welcome h1')?.textContent !== '选择一个会话') {
    throw new Error('Homepage automatically opened a session instead of showing the welcome state');
  }
  const assertNoOpenSession = () => {
    if (document.querySelector('.session-tabs [role="tab"]')) {
      throw new Error('Aggregation click opened or switched the session');
    }
  };
  await waitFor(() => toggle(), 'aggregate row');
  if (!toggle() || toggle().getAttribute('aria-expanded') !== 'false' || child()) {
    throw new Error('Child session was not initially collapsed under its parent');
  }
  toggle().click();
  await waitFor(() => child(), 'expanded child');
  await waitFor(() => parent(), 'parent session inside aggregate');
  assertNoOpenSession();
  if (toggle().querySelector('strong')?.textContent !== parent().textContent) {
    throw new Error('Aggregation title differs from parent session title');
  }
  if (toggle().classList.contains('session-item')) throw new Error('Aggregate is an open-session button');
  await waitFor(() => guardian(), 'Guardian grouped under parent');
  const guardianRow = guardian().closest('.project-group-row');
  if (guardianRow.style.paddingInlineStart !== '14px' || !guardianRow.textContent.includes('Guardian会话')) {
    throw new Error('Guardian identity or parent grouping missing');
  }
  const row = child().closest('.project-group-row');
  if (row.style.paddingInlineStart !== '14px') throw new Error('Child indentation missing');
  if (!row.textContent.includes('父会话：CLI smoke primary row')) throw new Error('Parent identity missing');
  toggle().click();
  await waitFor(() => !child(), 'collapsed child');
  if (parent()) throw new Error('Parent session did not collapse into aggregate');
  assertNoOpenSession();
  if (guardian()) throw new Error('Guardian did not collapse with parent');
  const input = document.querySelector('.search-box input');
  const setQuery = value => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  setQuery('cli-worker');
  await waitFor(() => input.value === 'cli-worker' && toggle(), 'filtered aggregate');
  if (child() || parent() || toggle().getAttribute('aria-expanded') !== 'false') {
    throw new Error('Search automatically expanded aggregate');
  }
  toggle().click();
  await waitFor(() => child() && parent(), 'manual search result expansion');
  assertNoOpenSession();
  if (![...list.querySelectorAll('.session-item strong')].some(node => node.textContent === 'CLI smoke primary row')) {
    throw new Error('Search result lost parent context');
  }
  toggle().click();
  await waitFor(() => !child() && !parent(), 'manual search result collapse');
  setQuery('');
  await waitFor(() => !child() && toggle()?.getAttribute('aria-expanded') === 'false', 'restored collapse state');
  await waitFor(() => [...list.querySelectorAll('.session-group-toggle')]
    .some(node => node.querySelector('strong')?.textContent === 'CLI smoke standalone row'), 'single Root aggregate');
  const soloGroup = [...list.querySelectorAll('.session-group-toggle')]
    .find(node => node.querySelector('strong')?.textContent === 'CLI smoke standalone row');
  if (!soloGroup || soloGroup.getAttribute('aria-expanded') !== 'false' || !soloGroup.textContent.includes('1 个会话')) {
    throw new Error('Single Root Agent session is not a collapsed aggregate');
  }
  soloGroup.click();
  await waitFor(() => [...list.querySelectorAll('.session-item strong')]
    .some(node => node.textContent === 'CLI smoke standalone row'), 'expanded single Root session');
  assertNoOpenSession();
  soloGroup.click();
  await waitFor(() => ![...list.querySelectorAll('.session-item strong')]
    .some(node => node.textContent === 'CLI smoke standalone row'), 'collapsed single Root session');
  assertNoOpenSession();
  if (performance.getEntriesByType('resource').some(entry => new URL(entry.name).pathname.startsWith('/api/sessions/'))) {
    throw new Error('Homepage requested session content before a session was opened');
  }
  return { sessionGroupingPassed: true, singleRootGroupingPassed: true, emptyInitialWorkspace: true };
}`;
