import { mcpToolResultParts } from "../markdown-content.ts";
import { isPresent, property } from "../json-fields.ts";
import type { ContentPart, ProjectionField } from "../../types/timeline.ts";
import { TIMESTAMP_FIELDS } from "./catalog.ts";
export function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    const result = JSON.stringify(value, null, 2);
    return result === undefined ? String(value) : result;
  } catch {
    return String(value);
  }
}

export function ownValue<T>(
  record: Readonly<Record<string, T>>,
  key: string,
): T | undefined {
  return record && Object.hasOwn(record, key) ? record[key] : undefined;
}

export function statusText(value: unknown): string {
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return String(value);
  return "";
}

export function timestampValue(value: unknown, key: string): string | null {
  if (value == null || value === "") return null;
  if (key.endsWith("_ms") && Number.isFinite(Number(value))) {
    const date = new Date(Number(value));
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return String(value);
}

export function metadataField(
  label: string,
  value: unknown,
  key = "",
): ProjectionField | null {
  if (value == null || value === "") return null;
  if (
    typeof value !== "string" &&
    typeof value !== "number" &&
    typeof value !== "boolean"
  )
    return null;
  return {
    label,
    value: TIMESTAMP_FIELDS.has(key)
      ? timestampValue(value, key)
      : String(value),
  };
}

export function pushField(
  fields: ProjectionField[],
  value: unknown,
  { label, key = "" }: { label: string; key?: string },
): void {
  const field = metadataField(label, value, key);
  if (field) fields.push(field);
}

export function plainBlock(label: string, value: unknown): ContentPart | null {
  if (value == null || value === "") return null;
  return { label, kind: "plain", text: stringify(value) };
}

export function textBlocks(
  label: string,
  value: unknown,
  kind = "plain",
): ContentPart[] {
  if (value == null || value === "") return [];
  if (typeof value === "string") return [{ label, kind, text: value }];
  if (!Array.isArray(value))
    return [{ label, kind: "plain", text: stringify(value) }];
  return value.flatMap((item: unknown, index: number) => {
    if (typeof item === "string")
      return [
        {
          label: value.length > 1 ? `${label} ${index + 1}` : label,
          kind,
          text: item,
        },
      ];
    const itemLabel = value.length > 1 ? `${label} ${index + 1}` : label;
    return [plainBlock(itemLabel, item)].filter(isPresent);
  });
}

export function userContentBlocks(content: unknown): ContentPart[] {
  if (typeof content === "string")
    return textBlocks("消息正文", content, "markdown");
  if (!Array.isArray(content))
    return [plainBlock("消息内容", content)].filter(isPresent);
  return content.flatMap((item: unknown, index: number) => {
    const label = content.length > 1 ? `消息内容 ${index + 1}` : "消息正文";
    if (typeof item === "string")
      return [{ label, kind: "markdown", text: item }];
    const type = property(item, "type");
    const text = property(item, "text");
    if (
      item &&
      typeof item === "object" &&
      typeof type === "string" &&
      ["text", "inputText", "input_text"].includes(type) &&
      typeof text === "string"
    )
      return [{ label, kind: "markdown", text }];
    return [plainBlock(label, item)].filter(isPresent);
  });
}

export function toolResultBlocks(label: string, value: unknown): ContentPart[] {
  return mcpToolResultParts(value).map((part, index) => ({
    label: index ? `${label} ${index + 1}` : label,
    kind: part.kind === "markdown" ? "markdown" : "plain",
    text: part.text,
  }));
}
