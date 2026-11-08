import { useId } from "react";
import { ConversationTypeFilter } from "../ConversationTypeFilter.tsx";
import type { TimelineToolbarProps } from "./model.ts";

function ToolbarHeading({ props }: { props: TimelineToolbarProps }) {
  const sqlite = props.source === "sqlite";
  return (
    <div className="timeline-heading">
      <h2>{sqlite ? "历史对话" : "运行记录"}</h2>
      <span>
        {sqlite ? "按 SQLite 记录顺序" : "按 JSONL 物理行顺序"} ·{" "}
        {props.totalLines} {sqlite ? "条" : "行"} · 第 {props.currentPage} /{" "}
        {props.totalPages} 页
      </span>
    </div>
  );
}

function EdgeButton({
  props,
  edge,
}: {
  props: TimelineToolbarProps;
  edge: "first" | "last";
}) {
  const first = edge === "first";
  return (
    <button
      type="button"
      disabled={!props.totalLines || props.pageLoading}
      aria-label={first ? "回到会话开始处" : "跳转到会话末尾"}
      onClick={() =>
        props.onNavigateLine(first ? 1 : props.totalLines, {
          align: first ? "start" : "end",
          action: "jump",
        })
      }
    >
      {first ? "↑ 开始" : "↓ 末尾"}
    </button>
  );
}

function PageButton({
  props,
  direction,
}: {
  props: TimelineToolbarProps;
  direction: number;
}) {
  const previous = direction < 0;
  const disabled =
    !props.totalLines ||
    props.pageLoading ||
    (previous ? props.currentPage <= 1 : props.currentPage >= props.totalPages);
  const line = previous
    ? Math.max(1, props.startLine - props.pageSize)
    : Math.min(props.totalLines, props.startLine + props.pageSize);
  return (
    <button
      type="button"
      onClick={() => props.onNavigateLine(line, { action: "page" })}
      disabled={disabled}
      aria-label={previous ? "上一页" : "下一页"}
    >
      {previous ? "上一页" : "下一页"}
    </button>
  );
}

function JumpForm({ props, id }: { props: TimelineToolbarProps; id: string }) {
  const sqlite = props.source === "sqlite";
  return (
    <form className="timeline-jump" onSubmit={props.onJumpSubmit}>
      <label htmlFor={id}>{sqlite ? "记录序号" : "原始行号"}</label>
      <input
        id={id}
        type="number"
        min="1"
        max={props.totalLines}
        value={props.jumpValue}
        onChange={(event) => props.onJumpValueChange(event.target.value)}
        aria-label={sqlite ? "跳转到记录序号" : "跳转到原始行号"}
      />
      <button type="submit" disabled={!props.totalLines || props.pageLoading}>
        跳转
      </button>
    </form>
  );
}

function FindForm({ props, id }: { props: TimelineToolbarProps; id: string }) {
  return (
    <form className="timeline-find" onSubmit={props.onFindSubmit}>
      <label htmlFor={id}>
        {props.source === "sqlite" ? "查找历史对话" : "查找轨迹内容"}
        （区分大小写，最多256字符）
      </label>
      <input
        id={id}
        type="search"
        maxLength={256}
        value={props.findQuery}
        onChange={props.onFindQueryChange}
        placeholder="原文文本（区分大小写）"
      />
      <button
        type="submit"
        disabled={!props.totalLines || props.pageLoading || props.searchLoading}
      >
        {props.searchLoading ? "查找中…" : "查找下一个"}
      </button>
    </form>
  );
}

export function TimelineToolbar(props: TimelineToolbarProps) {
  const id = useId();
  return (
    <div className="timeline-label timeline-toolbar">
      <ToolbarHeading props={props} />
      <div className="timeline-navigation" aria-label="时间线导航">
        <EdgeButton props={props} edge="first" />
        <PageButton props={props} direction={-1} />
        <PageButton props={props} direction={1} />
        <EdgeButton props={props} edge="last" />
        <JumpForm props={props} id={`timeline-ordinal-${id}`} />
        <FindForm props={props} id={`timeline-find-${id}`} />
        <span
          className="timeline-navigation-status"
          role="status"
          aria-live="polite"
        >
          {props.findStatus}
        </span>
      </div>
      <ConversationTypeFilter {...props.filterProps} />
    </div>
  );
}
