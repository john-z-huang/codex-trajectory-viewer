// 只识别开头的完整上下文块，保留正文中的引用和缺少结束标记的片段。
const setupBlock =
  /^(?:# AGENTS\.md instructions\b[^\r\n]*\r?\n\s*)?<(INSTRUCTIONS|environment_context|user_instructions|recommended_plugins|in-app-browser-context|external_codex_apps_open_page)(?:\s[^>]*)?>[\s\S]*?<\/\1>\s*/;

export function withoutSetupBlocks(text: string): string {
  let rest = text.trimStart();
  for (let match = setupBlock.exec(rest); match; match = setupBlock.exec(rest))
    rest = rest.slice(match[0].length);
  return rest;
}
