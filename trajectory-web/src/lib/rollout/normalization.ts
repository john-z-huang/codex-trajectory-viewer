import type { ContentPart } from "../../types/timeline.ts";
import type { RecordView, NormalizedRecordView } from "./model.ts";

function isDisplayScalar(value: unknown): value is string | number | boolean {
  return (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  );
}

function truncatedTitle(value: unknown) {
  const title = String(value);
  if (title.length <= 256) return { title };
  let end = 255;
  const lastIncluded = title.charCodeAt(end - 1);
  const firstExcluded = title.charCodeAt(end);
  if (
    lastIncluded >= 0xd800 &&
    lastIncluded <= 0xdbff &&
    firstExcluded >= 0xdc00 &&
    firstExcluded <= 0xdfff
  )
    end -= 1;
  return { title: `${title.slice(0, end)}…`, titleTruncated: true };
}

function normalizedParts(parts: ContentPart[]): ContentPart[] | null {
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

function validView(view: RecordView): boolean {
  if (!view || typeof view !== "object" || Array.isArray(view)) return false;
  if (typeof view.kind !== "string" || !isDisplayScalar(view.title))
    return false;
  if (view.text !== undefined && !isDisplayScalar(view.text)) return false;
  return validOptionalFields(view);
}

export function normalizeProjectionView(
  view: RecordView,
): NormalizedRecordView | null {
  if (!validView(view)) return null;
  const contentParts = view.contentParts
    ? normalizedParts(view.contentParts)
    : undefined;
  if (contentParts === null) return null;
  return {
    kind: view.kind,
    ...truncatedTitle(view.title),
    ...(view.text === undefined ? {} : { text: String(view.text) }),
    ...(contentParts === undefined ? {} : { contentParts }),
    ...(view.markdown === undefined ? {} : { markdown: view.markdown }),
  };
}

function validOptionalFields(view: RecordView): boolean {
  if (view.markdown !== undefined && typeof view.markdown !== "boolean")
    return false;
  return view.contentParts === undefined || Array.isArray(view.contentParts);
}
