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
