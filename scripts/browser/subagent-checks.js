const ACTIVITY_READABILITY_SCRIPT = `(source, card) => {
  const body = card.querySelector('.subagent-activity');
  const label = body.querySelector('.subagent-activity-label');
  const path = body.querySelector('.subagent-activity-path');
  const labelFontSize = parseFloat(getComputedStyle(label).fontSize);
  const pathStyle = getComputedStyle(path);
  const pathFontSize = parseFloat(pathStyle.fontSize);
  if (!(labelFontSize >= 15 && pathFontSize >= 14)) {
    throw new Error('Subagent activity body text is too small: ' + JSON.stringify({ labelFontSize, pathFontSize }));
  }
  if ([card, body, path].some(node => node.scrollWidth > node.clientWidth + 1)) {
    throw new Error('Subagent activity body has horizontal overflow');
  }
  const wrapsPath = ['anywhere', 'break-word'].includes(pathStyle.overflowWrap) || pathStyle.wordBreak === 'break-all';
  if (!wrapsPath || ['nowrap', 'pre'].includes(pathStyle.whiteSpace)) {
    throw new Error('Subagent activity path cannot wrap long values');
  }
  const genericFields = [...source.querySelectorAll('.sqlite-history-fields')];
  if (genericFields.some(field => getComputedStyle(field).fontSize !== '9px' || getComputedStyle(field).display !== 'flex')) {
    throw new Error('Ordinary SQLite entry fields did not retain their compact 9px flex layout');
  }
  return { labelFontSize, pathFontSize, wrapsLongPaths: true, horizontalOverflow: false, genericFieldsChecked: genericFields.length };
}`;

const ACTIVITY_CARD_SCRIPT = `async (source, target) => {
  const selector = ".event-card";
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const card = [...source.querySelectorAll(selector)].find(node =>
      node.querySelector('.subagent-activity[data-activity-kind="' + target.kind + '"]') &&
      (!target.id || node.querySelector('.subagent-activity-id')?.textContent.includes(target.id)));
    if (card) return card;
    const input = source.querySelector('input[aria-label="跳转到记录序号"]');
    if (!input) throw new Error('SQLite record navigation was not found');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(target.line));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.form.requestSubmit();
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('SQLite subagent activity card was not rendered for ' + target.kind);
}`;

export const SUBAGENT_PAGE_SCRIPT = `async () => {
  const source = document.querySelector('.session-tab-panel:not([hidden]) .session-source-panel:not([hidden])');
  const end = source?.querySelector('button[aria-label="跳转到会话末尾"]');
  if (!end) throw new Error('SQLite timeline end navigation was not found');
  const modes = source.querySelector('.timeline-mode');
  end.click();
  const deadline = Date.now() + 3000;
  const delegation = () => source.querySelector('.event-card[data-logical-kind="delegation"]');
  while (!delegation() && Date.now() < deadline) {
    source.querySelector('.virtual-timeline')?.scrollIntoView({ block: 'end', behavior: 'instant' });
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const merged = delegation();
  if (modes?.querySelector('[aria-pressed="true"]')?.textContent !== '逻辑活动' ||
      !merged?.textContent.includes('2 条证据') || !merged.textContent.includes('已完成')) {
    throw new Error('SQLite logical delegation unavailable: ' + JSON.stringify({
      mode: modes?.querySelector('[aria-pressed="true"]')?.textContent,
      cards: [...source.querySelectorAll('.event-card')].map(card => [card.dataset.logicalKind, card.dataset.lineNumber]),
      status: merged?.querySelector('.logical-life')?.textContent,
      labels: [...(merged?.querySelectorAll('summary') ?? [])].map(node=>node.textContent),
    }));
  }
  modes.querySelector('[aria-pressed="false"]').click();
  await new Promise(resolve => requestAnimationFrame(resolve));
  if (modes.querySelector('[aria-pressed="true"]')?.textContent !== '原始记录') {
    throw new Error('SQLite raw record mode was not activated');
  }
  end.click();
  if (source?.textContent.includes('未知类型：subAgentActivity')) {
    throw new Error('SQLite subAgentActivity was rendered as an unknown type');
  }
  const expected = {
    thread: 'synthetic-agent-thread',
    path: '/root/synthetic-browser-worker',
    model: 'synthetic-agent-model',
    effort: 'high',
  };
  const reports = [];
  for (const target of [{ kind: 'started', label: '已启动', line: 3, id: 'synthetic-subagent-started' }, { kind: 'completed', label: '已完成', line: 4, id: 'subagent-completed-child-turn' }]) {
    const card = await (${ACTIVITY_CARD_SCRIPT})(source, target);
    card.scrollIntoView({ block: 'center', behavior: 'instant' });
    await new Promise(resolve => requestAnimationFrame(resolve));
    const body = card.querySelector('.subagent-activity');
    if (card.querySelector('.sqlite-history-fields') || !card.textContent.includes('子代理活动') ||
        !body.querySelector('.subagent-activity-label')?.textContent.includes(target.label) ||
        !body.querySelector('.subagent-activity-id')?.textContent.includes(target.id) ||
        !Object.entries(expected).every(([name, value]) => body.querySelector('.subagent-activity-' + name)?.textContent.includes(value))) {
      throw new Error('SQLite subagent activity did not render its dedicated body for ' + target.kind);
    }
    reports.push((${ACTIVITY_READABILITY_SCRIPT})(source, card));
  }
  const first = await (${ACTIVITY_CARD_SCRIPT})(source, { kind: 'started', line: 3 });
  first.scrollIntoView({ block: 'center', behavior: 'instant' });
  return { subagentActivity: true, started: true, completed: true, protocolFields: true, readability: reports };
}`;
