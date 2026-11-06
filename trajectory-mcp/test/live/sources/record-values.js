import { expect } from "../config/index.js";
export function parsedLine(line) {
  if (typeof line.raw !== "string") return null;
  try {
    return JSON.parse(line.raw);
  } catch {
    return null;
  }
}

export function eventIdentity(record, eventType) {
  const payload = record.payload ?? {},
    nested = payload[eventType] ?? {};
  return {
    turn:
      [
        record.turn_id,
        record.turnId,
        payload.turn_id,
        payload.turnId,
        nested.turn_id,
      ].find((value) => value != null) ?? nested.turnId,
    call:
      [
        record.call_id,
        record.callId,
        record.tool_call_id,
        payload.call_id,
        payload.callId,
        nested.call_id,
        nested.callId,
      ].find((value) => value != null) ?? nested.tool_call_id,
  };
}

export function canonicalPreview(field, bytes) {
  if (field.type === "blob") {
    expect(
      field.encoding === "base64" &&
        Buffer.from(field.value, "base64").toString("base64") === field.value,
      "blob_preview_not_canonical",
    );
    expect(
      bytes
        .subarray(0, Buffer.from(field.value, "base64").length)
        .equals(Buffer.from(field.value, "base64")),
      "blob_preview_not_prefix",
    );
  } else if (typeof field.value === "string")
    expect(
      bytes.toString("utf8").startsWith(field.value),
      "text_preview_not_prefix",
    );
}
