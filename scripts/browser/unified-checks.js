import { SUBAGENT_PAGE_SCRIPT } from "./subagent-checks.js";

export const UNIFIED_PAGE_SCRIPT = `async () => {
  const active = document.querySelector('.session-tab-panel:not([hidden])');
  const tab = active?.querySelector('.session-source-tab[aria-controls$="-panel-unified"]');
  if (!tab) throw new Error('Unified source tab was not found');
  tab.click();
  const deadline = Date.now() + 20000;
  let source;
  while (Date.now() < deadline) {
    source = active.querySelector('.session-source-panel:not([hidden])');
    if (source?.querySelector('.unified-event[data-source="sqlite"]') &&
        source?.querySelector('.unified-turn[data-turn-id="synthetic-turn-2"]')) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (tab.getAttribute('aria-selected') !== 'true' || !source?.querySelector('.unified-timeline')) {
    throw new Error('Unified timeline is not the active visible source');
  }
  const turns = [...source.querySelectorAll('.unified-turn[data-turn-id]')];
  const first = turns.findIndex(node => node.dataset.turnId === 'synthetic-turn-1');
  const second = turns.findIndex(node => node.dataset.turnId === 'synthetic-turn-2');
  const events = [...source.querySelectorAll('.unified-event')];
  const call = events.findIndex(node => node.dataset.source === 'jsonl' && node.textContent.includes('synthetic_lookup'));
  const result = events.findIndex(node => node.dataset.source === 'jsonl' && node.textContent.includes('Synthetic causal result'));
  if (first < 0 || second <= first || call < 0 || result <= call ||
      !events.some(node => node.dataset.source === 'sqlite') ||
      !source.textContent.includes('Synthetic second turn message')) {
    throw new Error('Unified timeline lost source records, turn order, or tool causality');
  }
  const relation = [...source.querySelectorAll('a.unified-relation')]
    .find(node => node.textContent.includes('调用'));
  const target = relation && document.getElementById(relation.getAttribute('href').slice(1));
  if (!target || !source.contains(target)) throw new Error('Tool relation does not point to a visible event');
  relation.click();
  if (location.hash !== relation.getAttribute('href')) throw new Error('Tool relation did not navigate to its event');
  const subagents = await (${SUBAGENT_PAGE_SCRIPT})();
  return { visible: true, bothSources: true, turnOrder: true, causalOrder: true, relationNavigation: true, subagents };
}`;
