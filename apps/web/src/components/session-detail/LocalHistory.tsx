import { useState } from "react";
import { pairRecords } from "../../lib/local-pairs.ts";
import { pretty, text } from "../../lib/history.ts";
import { isRecord } from "../../lib/json-fields.ts";
import type { Activity, LocalRecord, LocalHistory } from "../../types/api.ts";
import { localTitle, payload } from "../../lib/local-presentation.ts";
import { LocalContent } from "./LocalContent.tsx";
import { Disclosure, LocalFields, Value } from "./LocalFields.tsx";

const technical = new Set([
  "id",
  "thread_id",
  "turn_id",
  "session_id",
  "root_turn_id",
  "response_id",
  "internal_chat_message_metadata_passthrough",
  "turn_attribution",
  "comp_hash",
  "window_id",
  "first_window_id",
  "previous_window_id",
  "compaction_response_id",
]);
export function LocalBody({ item }: { item: Activity }) {
  const raw = isRecord(item.raw) ? item.raw : {};
  const data = payload(item);
  const fields = Object.entries(data).filter(([key]) => key !== "type");
  const main = Object.fromEntries(
    fields.filter(([key]) => !technical.has(key)),
  );
  const metadata = Object.fromEntries(
    fields.filter(([key]) => technical.has(key)),
  );
  return (
    <div className="local-record" data-event={text(item.event)}>
      <small>
        本地 JSONL · 第 {String(item.sequence)} 行 · {text(item.recordType)} /{" "}
        {text(item.event)} {text(item.timestamp)}
      </small>
      {isRecord(raw.payload) ? (
        <LocalContent event={text(item.event)} data={main} />
      ) : (
        <Value value={raw} />
      )}
      {Object.keys(metadata).length > 0 && (
        <Disclosure title="关联标识与元数据">
          <LocalFields data={metadata} />
        </Disclosure>
      )}
    </div>
  );
}
function PhaseJson({ item, phase }: { item: Activity; phase: string }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(pretty(item.raw));
      setFeedback("已复制");
    } catch {
      setFeedback("复制失败");
    }
  }
  return (
    <div className="phase-json">
      <button aria-expanded={open} onClick={() => setOpen(!open)}>
        {phase} JSON
      </button>
      <button onClick={copy}>复制{phase} JSON</button>
      <small role="status">{feedback}</small>
      {open && <pre>{pretty(item.raw)}</pre>}
    </div>
  );
}
export function LocalActivity({ item }: { item: Activity }) {
  const end = item.localEnd;
  if (!end) return <LocalBody item={item} />;
  return (
    <div className="local-pair-card">
      <div>
        <b>开始</b>
        <LocalBody item={item} />
        <PhaseJson key={item.id} phase="开始" item={item} />
      </div>
      <div>
        <b>结束 · {localTitle(end)}</b>
        <LocalBody item={end} />
        <PhaseJson key={end.id} phase="结束" item={end} />
      </div>
    </div>
  );
}
export function LocalRecords({ rows }: { rows?: LocalRecord[] }) {
  if (!rows?.length) return null;
  return (
    <details className="local-records">
      <summary>关联原始记录 · {rows.length}</summary>
      {rows.map((row) => (
        <section key={row.id}>
          <strong>{localTitle(row)}</strong> · {row.turnId || "未归属轮次"}
          <LocalActivity item={row} />
          {!row.localEnd && <PhaseJson phase="原始" item={row} />}
        </section>
      ))}
    </details>
  );
}
export function LocalStatus({ history }: { history?: LocalHistory }) {
  if (!history)
    return <p className="local-status">仅 App Server · 本地补充已关闭</p>;
  const state = history.status === "complete" ? "已读取" : history.reason;
  return (
    <section className="local-status">
      <span>本地历史补充 · {state}</span>
      {!!history.records.length && (
        <div>
          会话级记录（首轮前或未匹配轮次）
          <LocalRecords rows={pairRecords(history.records)(history.records)} />
        </div>
      )}
    </section>
  );
}
