function property(value: unknown, key: string): unknown {
  // Optional property access preserves the legacy coercion of JSON primitives.
  return (value as Record<string, unknown> | null | undefined)?.[key];
}

export function textFrom(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item: unknown) => typeof item === "string" ? item : property(item, "text") ?? property(item, "content") ?? "").filter(Boolean).join("\n");
  return "";
}

export function previewFromRecord(record: unknown): string {
  const type = property(record, "type");
  const payload = property(record, "payload");
  if (type === "session_meta") return textFrom(property(payload, "initial_user_message"));
  if (type === "response_item" && property(payload, "type") === "message" && property(payload, "role") === "user") return textFrom(property(payload, "content"));
  if (type === "event_msg") {
    if (property(payload, "type") === "user_message") return textFrom(property(payload, "message") ?? property(payload, "content"));
    const message = property(payload, "user_message");
    if (message) return textFrom(property(message, "message") ?? property(message, "content"));
  }
  return "";
}
