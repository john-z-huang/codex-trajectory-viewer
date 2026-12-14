/**
 * 限制对话投影的结构、文本与序列化规模。
 */
import {
  isRecord,
  type ContentPart,
  type RecordView,
  type NormalizedRecordView,
} from "./model.js";

export const MAX_PROJECTION_DEPTH = 32;

export const MAX_PROJECTION_NODES = 4096;

export const MAX_PROJECTION_BYTES = 64 * 1024;

export const MAX_PROJECTION_TITLE_LENGTH = 256;

export const MAX_LOCATOR_FIELD_LENGTH = 512;

export const projectionEncoder = new TextEncoder();

/**
 * 按 UTF-8 字节计算预览预算。
 */
export function byteLengthOf(value: string): number {
  return projectionEncoder.encode(value).byteLength;
}

/**
 * 在深度和节点预算内检查未知 JSON 结构。
 */
export function treeExceedsProjectionLimits(root: unknown): boolean {
  const pending: { value: unknown; depth: number }[] = [
    { value: root, depth: 0 },
  ];
  let nodes = 0;
  while (pending.length) {
    const { value, depth } = pending.pop()!;
    nodes += 1;
    if (nodes > MAX_PROJECTION_NODES || depth > MAX_PROJECTION_DEPTH)
      return true;
    if (value && typeof value === "object") {
      const children = Array.isArray(value) ? value : Object.values(value);
      for (const child of children)
        pending.push({ value: child, depth: depth + 1 });
    }
  }
  return false;
}

/**
 * 判断字段是否属于可直接展示的标量类型。
 */
function displayScalar(value: unknown): boolean {
  return ["string", "number", "boolean"].includes(typeof value);
}
/**
 * 检查投影形状，避免复杂字段进入轻量展示。
 */
function validView(view: RecordView): boolean {
  if (!isRecord(view)) return false;
  if (typeof view.kind !== "string" || !displayScalar(view.title)) return false;
  if (view.text !== undefined && !displayScalar(view.text)) return false;
  if (view.markdown !== undefined && typeof view.markdown !== "boolean")
    return false;
  return view.contentParts === undefined || Array.isArray(view.contentParts);
}
/**
 * 限制标题投影长度，保留可读类型提示。
 */
function boundedTitle(title: string) {
  if (title.length <= MAX_PROJECTION_TITLE_LENGTH)
    return { title, titleTruncated: false };
  let end = MAX_PROJECTION_TITLE_LENGTH - 1;
  const last = title.charCodeAt(end - 1),
    next = title.charCodeAt(end);
  if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff)
    end -= 1;
  return { title: `${title.slice(0, end)}…`, titleTruncated: true };
}
/**
 * 规范化文本内容项并限制累计规模。
 */
function normalizedParts(
  parts: ContentPart[] | undefined,
): ContentPart[] | null | undefined {
  if (!parts) return undefined;
  const result: ContentPart[] = [];
  for (const part of parts) {
    if (
      !part ||
      typeof part !== "object" ||
      Array.isArray(part) ||
      typeof part.text !== "string"
    )
      return null;
    if (part.kind !== undefined && typeof part.kind !== "string") return null;
    result.push({
      ...(part.kind === undefined ? {} : { kind: part.kind }),
      text: part.text,
    });
  }
  return result;
}
/**
 * 将分类结果收窄为有界且可安全序列化的视图。
 */
export function normalizeProjectionView(
  view: RecordView,
): NormalizedRecordView | null {
  if (!validView(view)) return null;
  const { title, titleTruncated } = boundedTitle(String(view.title));
  const contentParts = normalizedParts(view.contentParts);
  if (contentParts === null) return null;
  return {
    kind: view.kind,
    title,
    ...(titleTruncated ? { titleTruncated: true } : {}),
    ...(view.text === undefined ? {} : { text: String(view.text) }),
    ...(contentParts === undefined ? {} : { contentParts }),
    ...(view.markdown === undefined ? {} : { markdown: view.markdown }),
  };
}
