function property(value: unknown, key: string): unknown {
  // Optional property access preserves the legacy coercion of JSON primitives.
  return (value as Record<string, unknown> | null | undefined)?.[key];
}

// 只识别开头的完整上下文块，保留正文中的引用和缺少结束标记的片段。
const setupBlock =
  /^(?:# AGENTS\.md instructions\b[^\r\n]*\r?\n\s*)?<(INSTRUCTIONS|environment_context|user_instructions|recommended_plugins|in-app-browser-context|external_codex_apps_open_page)(?:\s[^>]*)?>[\s\S]*?<\/\1>\s*/;

export function withoutSetupBlocks(text: string): string {
  let rest = text.trimStart();
  for (let match = setupBlock.exec(rest); match; match = setupBlock.exec(rest))
    rest = rest.slice(match[0].length);
  return rest;
}

export function textFrom(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value))
    return value
      .map((item: unknown) =>
        typeof item === "string"
          ? item
          : (property(item, "text") ?? property(item, "content") ?? ""),
      )
      .filter(Boolean)
      .join("\n");
  return "";
}

export function previewFromRecord(record: unknown): string {
  const type = property(record, "type");
  const payload = property(record, "payload");
  if (type === "session_meta" || type === "session_meta_entry")
    return textFrom(property(payload, "initial_user_message"));
  if (
    type === "response_item" &&
    property(payload, "type") === "message" &&
    property(payload, "role") === "user"
  )
    return textFrom(property(payload, "content"));
  if (type !== "event_msg") return "";
  const message =
    property(payload, "type") === "user_message"
      ? payload
      : property(payload, "user_message");
  return textFrom(property(message, "message") ?? property(message, "content"));
}
