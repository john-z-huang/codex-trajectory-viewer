import MarkdownContent from "../MarkdownContent.tsx";
import { projectSqliteRow } from "../../lib/sqlite-history.ts";
import type { SqliteTableDto } from "../../types/api.ts";

function TurnMessage({
  label,
  item,
  scrollable = false,
}: {
  label: string;
  item: Record<string, unknown> | null | undefined;
  scrollable?: boolean;
}) {
  const blocks = item ? projectSqliteRow("thread_items", item).blocks : [];
  return (
    <div className="sqlite-turn-message">
      <dt>{label}</dt>
      <dd
        className={scrollable ? "sqlite-turn-final-message" : undefined}
        role={scrollable ? "region" : undefined}
        aria-label={scrollable ? label : undefined}
        tabIndex={scrollable ? 0 : undefined}
      >
        {blocks.length ? (
          blocks.map((block, index) =>
            block.kind === "markdown" ? (
              <MarkdownContent key={index}>{block.text}</MarkdownContent>
            ) : (
              <pre key={index}>{block.text}</pre>
            ),
          )
        ) : (
          <span className="source-note">未找到关联消息或消息内容不可用</span>
        )}
      </dd>
    </div>
  );
}

export function SqliteTurnMessages({
  messages,
}: {
  messages: NonNullable<SqliteTableDto["turnMessages"]>[number] | undefined;
}) {
  return (
    <dl className="sqlite-session-info-row sqlite-turn-messages">
      <TurnMessage label="首条用户消息" item={messages?.firstUserItem} />
      <TurnMessage
        label="最终助手消息"
        item={messages?.finalAgentItem}
        scrollable
      />
    </dl>
  );
}
