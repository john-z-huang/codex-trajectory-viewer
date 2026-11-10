import type { FragmentControlsProps, EventContentProps } from "./model.ts";
import {
  MAX_VISIBLE_CONTENT_CHARS,
  normalizedCursor,
  moveContentCursor,
  partCount,
  partAt,
} from "./content-model.ts";
import { getTextFragment } from "../../lib/text-fragments.ts";
import MarkdownContent from "../MarkdownContent.tsx";
import { SubagentActivityContent } from "./SubagentActivityContent.tsx";

export function FragmentControls({
  label,
  index,
  count,
  onPrevious,
  onNext,
}: FragmentControlsProps) {
  if (count < 2) return null;
  return (
    <nav className="event-fragment-controls" aria-label={label}>
      <span>
        第 {index + 1} / {count} 段
      </span>
      <button
        type="button"
        onClick={onPrevious}
        disabled={index <= 0}
        aria-label="查看上一段"
      >
        上一段
      </button>
      <button
        type="button"
        onClick={onNext}
        disabled={index >= count - 1}
        aria-label="查看下一段"
      >
        下一段
      </button>
    </nav>
  );
}

export function EventContent(props: EventContentProps) {
  if (props.entry.subagentActivity && !props.full && !props.summary.paged)
    return <SubagentActivityContent activity={props.entry.subagentActivity} />;
  if (!props.summary.visibleParts) return null;
  if (props.summary.paged && !props.full)
    return <PagedEventContent {...props} />;
  return <CompleteEventContent {...props} />;
}
function PagedEventContent({
  entry,
  entryId,
  summary,
  cursor,
  onBodyCursorChange,
}: EventContentProps) {
  const current = normalizedCursor(entry, cursor);

  const page = current.part
    ? getTextFragment(current.part.text, current.fragmentIndex)
    : "";

  return (
    <div className="event-content">
      {summary.hasMarkdown && (
        <small className="event-fragment-note">
          长记录按纯文本分段显示；每段最多 {MAX_VISIBLE_CONTENT_CHARS} 个 UTF-16
          代码单元（代理对边界可多 1 个），复制对话会处理完整 Markdown。
        </small>
      )}
      <pre className="event-text event-text-fragment">{page}</pre>
      <FragmentControls
        label={`第 ${entry.lineNumber} 条记录内容分段`}
        index={current.pageIndex}
        count={summary.pageCount}
        onPrevious={() =>
          onBodyCursorChange!(entryId, moveContentCursor(entry, current, -1))
        }
        onNext={() =>
          onBodyCursorChange!(entryId, moveContentCursor(entry, current, 1))
        }
      />
    </div>
  );
}
function CompleteEventContent({ entry }: EventContentProps) {
  const count = partCount(entry);

  const blocks = [];

  for (let index = 0; index < count; index += 1) {
    const part = partAt(entry, index);
    if (!part?.text) continue;
    blocks.push(
      <div className="event-content-block" key={part.key}>
        {part.label && <h4>{part.label}</h4>}
        {part.markdown ? (
          <MarkdownContent>{part.text}</MarkdownContent>
        ) : (
          <pre className="event-text tool-output-plain">{part.text}</pre>
        )}
      </div>,
    );
  }

  return <div className="event-content">{blocks}</div>;
}
