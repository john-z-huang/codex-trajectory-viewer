// 只识别开头的完整上下文块，保留正文中的引用和缺少结束标记的片段。
const setupBlock =
  /^(?:# AGENTS\.md instructions\b[^\r\n]*\r?\n\s*)?<(INSTRUCTIONS|developer_instructions|skills_instructions|world_state|environment_context|user_instructions|recommended_plugins|in-app-browser-context|external_codex_apps_open_page)(?:\s[^>]*)?>[\s\S]*?<\/\1>\s*/;

export function splitSetupBlocks(text: string) {
  const blocks: { tag: string; body: string }[] = [];
  let rest = text.trimStart();
  for (
    let match = setupBlock.exec(rest);
    match;
    match = setupBlock.exec(rest)
  ) {
    blocks.push({ tag: match[1], body: match[0] });
    rest = rest.slice(match[0].length);
  }
  return { blocks, rest };
}
export function withoutSetupBlocks(text: string) {
  return splitSetupBlocks(text).rest;
}
