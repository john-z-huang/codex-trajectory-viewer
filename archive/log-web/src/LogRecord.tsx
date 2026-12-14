import React, { useState, type ReactElement } from "react";
import type { CorrelationFilter, LogEntry } from "./types.ts";
interface LogRecordProps {
  entry: LogEntry;
  onCorrelate: (key: CorrelationFilter, value: string) => void;
}

const ERROR_TEXT: Record<string, string> = {
  invalid_json: "此行不是有效 JSON，原文仍可查看。",
  invalid_record: "此行不是日志对象，原文仍可查看。",
  line_too_large: "此行超过预览上限。",
};
const CORRELATIONS = [
  ["operation_id", "操作"],
  ["request_id", "请求"],
] as const;

function recordText(
  record: LogEntry["record"],
  key: string,
  fallback: string,
): string {
  const value = record?.[key];
  return typeof value === "string" ? value : fallback;
}
function recordLevel(record: LogEntry["record"]): string {
  const value = record?.level;
  return typeof value === "string" &&
    ["debug", "info", "warn", "error"].includes(value)
    ? value
    : "unknown";
}
function RecordHeader({ entry }: { entry: LogEntry }) {
  const record = entry.record;
  return (
    <header className="record-header">
      <span className="line-number">行 {entry.line}</span>
      <span className="level-badge">
        {recordText(record, "level", "未知级别")}
      </span>
      <time>{recordText(record, "time", "无时间")}</time>
      <strong>{recordText(record, "event", "未知事件")}</strong>
      <span>{recordText(record, "source", "未知来源")}</span>
    </header>
  );
}
function Correlations({ entry, onCorrelate }: LogRecordProps) {
  return (
    <div className="correlations">
      {CORRELATIONS.map(([field, label]) => {
        const value = entry.record?.[field];
        return (
          typeof value === "string" && (
            <button
              key={field}
              onClick={() =>
                onCorrelate(
                  field === "operation_id" ? "operationId" : "requestId",
                  value,
                )
              }
              title={"筛选相同" + label + " ID"}
            >
              {label} <code>{value}</code>
            </button>
          )
        );
      })}
    </div>
  );
}
function RecordFields({ entry }: { entry: LogEntry }) {
  const fields = entry.record
    ? Object.entries(entry.record).filter(
        ([key]) =>
          ![
            "time",
            "level",
            "source",
            "event",
            "operation_id",
            "request_id",
          ].includes(key),
      )
    : [];
  return (
    <>
      {entry.record && (
        <dl className="record-fields">
          {fields.slice(0, 24).map(([key, value]) => (
            <React.Fragment key={key}>
              <dt>{key}</dt>
              <dd>
                {typeof value === "string" ? value : JSON.stringify(value)}
              </dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      {fields.length > 24 && (
        <p className="notice">
          另有 {fields.length - 24} 个字段，请查看原始 JSON。
        </p>
      )}
    </>
  );
}
export default function LogRecord({
  entry,
  onCorrelate,
}: LogRecordProps): ReactElement {
  const [copyState, setCopyState] = useState("");
  const errorText =
    entry.error === null ? null : (ERROR_TEXT[entry.error] ?? entry.error);
  async function copy() {
    try {
      await navigator.clipboard.writeText(entry.raw);
      setCopyState("已复制");
    } catch {
      setCopyState("复制失败，请展开原文手动复制");
    }
  }
  return (
    <article className={"record level-" + recordLevel(entry.record)}>
      <RecordHeader entry={entry} />
      {errorText && <p className="notice">{errorText}</p>}
      {entry.truncated && (
        <p className="notice">此行预览已截断；下载文件可查看完整原文。</p>
      )}
      <Correlations entry={entry} onCorrelate={onCorrelate} />
      <RecordFields entry={entry} />
      <div className="record-actions">
        <details>
          <summary>原始 JSON</summary>
          <pre>{entry.raw}</pre>
        </details>
        <button onClick={copy}>复制{entry.truncated ? "预览" : "原文"}</button>
        <span role="status">{copyState}</span>
      </div>
    </article>
  );
}
