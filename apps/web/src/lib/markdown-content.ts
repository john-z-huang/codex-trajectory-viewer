import { property } from "./json-fields.ts";
export interface ContentPart {
  kind?: string;
  label?: string;
  text?: string;
}

function stringify(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function textPartsFromArray(items: unknown[], depth = 0): ContentPart[] {
  const textItems = items.some(
    (item: unknown) =>
      item &&
      typeof item === "object" &&
      typeof property(item, "text") === "string",
  );
  if (!textItems) return [{ kind: "plain", text: stringify(items) }];

  return items.flatMap((item: unknown) => {
    const text = property(item, "text");
    if (item && typeof item === "object" && typeof text === "string") {
      return partsFromToolText(text, depth + 1);
    }
    return [{ kind: "plain", text: stringify(item) }];
  });
}

function partsFromToolText(value: unknown, depth = 0): ContentPart[] {
  if (typeof value !== "string")
    return [{ kind: "plain", text: stringify(value) }];
  if (depth < 3 && value.trimStart().startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.some(
          (item: unknown) =>
            item &&
            typeof item === "object" &&
            typeof property(item, "text") === "string",
        )
          ? textPartsFromArray(parsed, depth + 1)
          : [{ kind: "plain", text: value }];
      }
    } catch {
      return [{ kind: "plain", text: value }];
    }
  }
  return [{ kind: "markdown", text: value }];
}

/** Convert tool output text or content-item arrays into safe display segments. */
export function toolOutputParts(value: unknown): ContentPart[] {
  if (Array.isArray(value)) return textPartsFromArray(value);
  if (typeof value === "string") return partsFromToolText(value);
  return [{ kind: "plain", text: stringify(value) }];
}

/** Extract only textual MCP result items; preserve other structures as plain data. */
export function mcpToolResultParts(result: unknown): ContentPart[] {
  const body = property(result, "Ok") ?? property(result, "ok") ?? result;
  const content = property(body, "content");
  const resultContent = property(property(body, "result"), "content");
  if (body && typeof body === "object" && Array.isArray(content))
    return textPartsFromArray(content);
  if (body && typeof body === "object" && Array.isArray(resultContent))
    return textPartsFromArray(resultContent);
  if (typeof body === "string") return [{ kind: "plain", text: body }];
  return [{ kind: "plain", text: stringify(result) }];
}

/** Keep relative links and permit only web/email schemes for absolute links. */
export function safeMarkdownUrl(value: unknown): string {
  if (typeof value !== "string") return "";
  const url = value.trim();
  const normalizedForSchemeCheck = [...url]
    .filter((character) => character > " " && character !== "\u007f")
    .join("");
  const scheme = normalizedForSchemeCheck
    .match(/^([a-z][a-z\d+.-]*):/i)?.[1]
    ?.toLowerCase();
  if (scheme && !["http", "https", "mailto"].includes(scheme)) return "";
  return url;
}
