import { isRecord } from "../../lib/json-fields.ts";
import { stringValue, type Fields } from "../../lib/local-presentation.ts";
import { Disclosure, LocalFields, Value } from "./LocalFields.tsx";
const tokens = new Map(
  Object.entries({
    input_tokens: "输入",
    cached_input_tokens: "缓存命中",
    cache_write_input_tokens: "缓存写入",
    output_tokens: "输出",
    reasoning_output_tokens: "推理",
    total_tokens: "合计",
  }),
);
function Metrics({ value }: { value: unknown }) {
  if (!isRecord(value)) return <Value value={value} />;
  return (
    <div className="local-metrics">
      {Object.entries(value).map(([k, v]) => (
        <div key={k}>
          <small>{tokens.get(k) ?? k}</small>
          <strong>
            {typeof v === "number" ? (
              v.toLocaleString("zh-CN")
            ) : (
              <Value value={v} />
            )}
          </strong>
        </div>
      ))}
    </div>
  );
}
export function Usage({ data }: { data: Fields }) {
  const { info, usage, turn_token_usage, thread_token_usage, model, ...rest } =
    data;
  const { last_token_usage, total_token_usage, ...infoFields } = isRecord(info)
    ? info
    : {};
  return (
    <div className="local-section">
      <b>本次用量 · Token {stringValue(model)}</b>
      <Metrics value={usage ?? last_token_usage ?? null} />
      {turn_token_usage != null && (
        <Disclosure title="本轮累计">
          <Metrics value={turn_token_usage} />
        </Disclosure>
      )}
      {(thread_token_usage ?? total_token_usage) != null && (
        <Disclosure title="会话累计">
          <Metrics value={thread_token_usage ?? total_token_usage} />
        </Disclosure>
      )}
      <LocalFields data={{ ...infoFields, ...rest }} />
    </div>
  );
}
