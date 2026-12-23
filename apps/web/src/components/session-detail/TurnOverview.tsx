import { absent, fieldValue } from "./ProtocolFields.tsx";
import { pretty } from "../../lib/history.ts";
import type { TurnSummary } from "../../lib/turn-summary.ts";

function timestamp(seconds: number | null) {
  if (seconds == null) return fieldValue(seconds);
  const date = new Date(seconds * 1000);
  return Number.isNaN(date.getTime())
    ? "未知"
    : date.toLocaleString("zh-CN", { hour12: false });
}

function Metadata({ summary }: { summary: TurnSummary }) {
  const { turn, paths } = summary;
  return (
    <details className="turn-details">
      <summary>轮次详情</summary>
      <dl>
        <dt>轮次 ID</dt>
        <dd>
          <code>{turn.id}</code>
        </dd>
        <dt>根轮次 ID</dt>
        <dd>
          <code>{fieldValue(turn.rootTurnId)}</code>
        </dd>
        <dt>客户端轮次 ID</dt>
        <dd>
          <code>{fieldValue(turn.clientTurnId)}</code>
        </dd>
        <dt>活动加载状态</dt>
        <dd>{fieldValue(turn.itemsView)}</dd>
        <dt>轮次错误</dt>
        <dd>{fieldValue(turn.error)}</dd>
        <dt>开始时间</dt>
        <dd>{timestamp(turn.startedAt)}</dd>
        <dt>结束时间</dt>
        <dd>{timestamp(turn.completedAt)}</dd>
        {!paths.length && (
          <>
            <dt>改动文件</dt>
            <dd>{absent}</dd>
          </>
        )}
        {paths.length > 0 && (
          <>
            <dt>改动文件</dt>
            <dd>
              {paths.map((path) => (
                <code key={path}>{path}</code>
              ))}
            </dd>
          </>
        )}
      </dl>
      <details>
        <summary>轮次元数据 JSON</summary>
        <pre>{pretty({ ...turn, items: undefined })}</pre>
      </details>
    </details>
  );
}

function Messages({ summary }: { summary: TurnSummary }) {
  const { prompt, reply, final, title } = summary;
  return (
    <div className="turn-messages">
      {prompt && (
        <p>
          <b>用户</b>
          {prompt}
        </p>
      )}
      {reply && (
        <p>
          <b>{final ? "最终答复" : "助手消息"}</b>
          {reply}
        </p>
      )}
      {!prompt && !reply && <p>{title}</p>}
    </div>
  );
}

export function TurnOverview({
  summary,
  shown,
}: {
  summary: TurnSummary;
  shown: number;
}) {
  const { turn, number, status, counts, failed, paths } = summary;
  return (
    <header className="turn-overview">
      <div className="turn-heading">
        <h2>{number}</h2>
        <span className="turn-status" data-status={turn.status}>
          {status}
        </span>
        <span>{timestamp(turn.startedAt)}</span>
        <span>
          {turn.durationMs == null
            ? "耗时 · " + fieldValue(turn.durationMs)
            : turn.durationMs + " ms"}
        </span>
      </div>
      <Messages summary={summary} />
      <div className="turn-metrics">
        <strong>整轮 {turn.items.length} 项活动</strong>
        {summary.groups.length > 0 && (
          <span>{summary.groups.length} 个活动组</span>
        )}
        {shown !== turn.items.length && <strong>匹配 {shown} 项</strong>}
        {Array.from(counts, ([name, count]) => (
          <span key={name}>
            {name} {count}
          </span>
        ))}
        {paths.length > 0 && <span>改动 {paths.length} 个文件</span>}
        {failed > 0 && (
          <strong className="turn-failures">{failed} 项失败</strong>
        )}
      </div>
      <Metadata summary={summary} />
    </header>
  );
}
