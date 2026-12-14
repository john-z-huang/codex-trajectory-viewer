/**
 * 提取工具结果中的文本项并保留未知内容的原始表示。
 */
import { property, type ContentPart } from "./model.js";
/**
 * 把未知结构保留为可读原始表示。
 */
export function stringify(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}
/**
 * 按内容原序提取文本项，非文本结构保留原始表示。
 */
export function textPartsFromArray(items: unknown[], depth = 0): ContentPart[] {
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
/**
 * 识别工具文本内容而不把整个参数对象当作 Markdown。
 */
export function partsFromToolText(value: unknown, depth = 0): ContentPart[] {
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
/**
 * 投影工具输出中的已识别文本和原始内容。
 */
export function toolOutputParts(value: unknown): ContentPart[] {
  if (Array.isArray(value)) return textPartsFromArray(value);
  if (typeof value === "string") return partsFromToolText(value);
  return [{ kind: "plain", text: stringify(value) }];
}
/**
 * 按 MCP content 顺序提取文本并保留非文本项。
 */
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
