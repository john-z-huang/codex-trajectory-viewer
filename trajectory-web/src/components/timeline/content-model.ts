import type {
  TimelineDisplayFields,
  BodyCursor,
} from "../../types/timeline.ts";
import type { ContentSummary } from "./model.ts";
import { getTextFragmentCount } from "../../lib/text-fragments.ts";

export const MAX_VISIBLE_CONTENT_PARTS = 32;

export const MAX_VISIBLE_CONTENT_CHARS = 16 * 1024;

export function renderedText(element: HTMLElement | null | undefined): string {
  return element?.innerText ?? element?.textContent ?? "";
}

export function partCount(entry: TimelineDisplayFields): number {
  return (
    entry.contentParts?.length ||
    (entry.text == null || entry.text === "" ? 0 : 1)
  );
}

export function partAt(entry: TimelineDisplayFields, index: number) {
  if (entry.contentParts?.length) {
    const part = entry.contentParts[index];
    if (!part) return null;
    return {
      key: `part-${index}`,
      text: typeof part.text === "string" ? part.text : String(part.text ?? ""),
      markdown: part.kind === "markdown",
      label: part.label,
    };
  }
  if (index !== 0 || entry.text == null || entry.text === "") return null;
  return {
    key: "text",
    text:
      typeof entry.text === "string"
        ? entry.text
        : JSON.stringify(entry.text, null, 2),
    markdown: Boolean(entry.markdown),
  };
}

export function contentSummary(entry: TimelineDisplayFields): ContentSummary {
  let visibleParts = 0;
  let characters = 0;
  let pageCount = 0;
  let hasMarkdown = false;
  const count = partCount(entry);
  for (let index = 0; index < count; index += 1) {
    const part = partAt(entry, index);
    if (!part?.text) continue;
    if (visibleParts) characters += 1; // Keep a separator between separate tool content items.
    visibleParts += 1;
    characters += part.text.length;
    pageCount += getTextFragmentCount(part.text);
    hasMarkdown ||= part.markdown;
  }
  return {
    visibleParts,
    characters,
    pageCount: Math.max(1, pageCount),
    hasMarkdown,
    paged:
      characters > MAX_VISIBLE_CONTENT_CHARS ||
      visibleParts > MAX_VISIBLE_CONTENT_PARTS,
  };
}

export function normalizedCursor(
  entry: TimelineDisplayFields,
  cursor?: Partial<BodyCursor>,
) {
  const count = partCount(entry);
  let index = Math.max(
    0,
    Math.min(
      count - 1,
      Number.isInteger(cursor?.partIndex) ? cursor!.partIndex! : 0,
    ),
  );
  while (index < count) {
    const part = partAt(entry, index);
    if (part?.text) {
      const fragments = getTextFragmentCount(part.text);
      const fragmentIndex = Math.max(
        0,
        Math.min(
          fragments - 1,
          Number.isInteger(cursor?.fragmentIndex) ? cursor!.fragmentIndex! : 0,
        ),
      );
      return {
        pageIndex: Math.max(
          0,
          Number.isInteger(cursor?.pageIndex) ? cursor!.pageIndex! : 0,
        ),
        partIndex: index,
        fragmentIndex,
        part,
      };
    }
    index += 1;
  }
  return { pageIndex: 0, partIndex: 0, fragmentIndex: 0, part: null };
}

export function moveContentCursor(
  entry: TimelineDisplayFields,
  cursor: BodyCursor,
  direction: number,
): BodyCursor {
  const current = normalizedCursor(entry, cursor);
  if (!current.part) return current;
  return direction > 0
    ? nextContentCursor(entry, current)
    : previousContentCursor(entry, current);
}
function nextContentCursor(
  entry: TimelineDisplayFields,
  current: ReturnType<typeof normalizedCursor>,
): BodyCursor {
  if (!current.part) return current;
  const partFragments = getTextFragmentCount(current.part.text);

  if (current.fragmentIndex + 1 < partFragments) {
    return {
      pageIndex: current.pageIndex + 1,
      partIndex: current.partIndex,
      fragmentIndex: current.fragmentIndex + 1,
    };
  }

  for (
    let index = current.partIndex + 1;
    index < partCount(entry);
    index += 1
  ) {
    const part = partAt(entry, index);
    if (part?.text)
      return {
        pageIndex: current.pageIndex + 1,
        partIndex: index,
        fragmentIndex: 0,
      };
  }

  return current;
}
function previousContentCursor(
  entry: TimelineDisplayFields,
  current: ReturnType<typeof normalizedCursor>,
): BodyCursor {
  if (current.fragmentIndex > 0) {
    return {
      pageIndex: Math.max(0, current.pageIndex - 1),
      partIndex: current.partIndex,
      fragmentIndex: current.fragmentIndex - 1,
    };
  }

  for (let index = current.partIndex - 1; index >= 0; index -= 1) {
    const part = partAt(entry, index);
    if (part?.text) {
      return {
        pageIndex: Math.max(0, current.pageIndex - 1),
        partIndex: index,
        fragmentIndex: getTextFragmentCount(part.text) - 1,
      };
    }
  }

  return current;
}

export function copyableEntry(
  entry: TimelineDisplayFields | null | undefined,
): TimelineDisplayFields | null {
  if (!entry || typeof entry !== "object") return null;
  const result: TimelineDisplayFields = {
    lineNumber: entry.lineNumber,
    timestamp: entry.timestamp ?? null,
    kind: typeof entry.kind === "string" ? entry.kind : "event",
    title: typeof entry.title === "string" ? entry.title : "记录",
  };
  if (typeof entry.text === "string") result.text = entry.text;
  if (typeof entry.markdown === "boolean") result.markdown = entry.markdown;
  if (Array.isArray(entry.contentParts)) {
    result.contentParts = entry.contentParts
      .filter((part) => part && typeof part.text === "string")
      .map((part) => ({
        ...(typeof part.kind === "string" ? { kind: part.kind } : {}),
        ...(typeof part.label === "string" ? { label: part.label } : {}),
        text: part.text,
      }));
  }
  return result;
}
