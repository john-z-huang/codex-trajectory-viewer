import { isRecord, property } from "../json-fields.ts";
import { threadSpawn } from "../session-identity.ts";

export const fields = [
  "input",
  "cachedInput",
  "output",
  "reasoning",
  "total",
] as const;
export interface TokenValues {
  input: number | null;
  cachedInput: number | null;
  output: number | null;
  reasoning: number | null;
  total: number | null;
}
export interface TokenObservation {
  sessionId?: string;
  responseId?: string;
  usage?: TokenValues;
  cumulative?: TokenValues;
  last?: TokenValues;
  window?: number;
}

export function verifiedDelta(
  previous: TokenValues,
  current: TokenValues,
  last: TokenValues,
) {
  if (!last.total || last.input == null || last.output == null) return false;
  return fields.every((key) => {
    const a = previous[key],
      b = current[key],
      delta = last[key];
    if (a == null && b == null && delta == null) return true;
    return a != null && b != null && delta != null && b - a === delta;
  });
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}
function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0
    ? value
    : null;
}
function exceeds(part: number | null, total: number | null) {
  return part !== null && total !== null && part > total;
}
function exceedsUsage(part?: TokenValues, total?: TokenValues) {
  return part && total && fields.some((key) => exceeds(part[key], total[key]));
}
function coherent({
  input,
  cachedInput,
  output,
  reasoning,
  total,
}: TokenValues) {
  if (exceeds(cachedInput, input) || exceeds(reasoning, output)) return false;
  if (total == null) return true;
  if (input == null || output == null)
    return (input ?? cachedInput ?? 0) + (output ?? reasoning ?? 0) <= total;
  return input + output === total;
}
function usage(value: unknown): TokenValues | undefined {
  if (!isRecord(value)) return;
  let invalid = false;
  const field = (name: string) => {
    const n = count(value[name]);
    if (value[name] != null && n === null) invalid = true;
    return n;
  };
  const result = {
    input: field("input_tokens"),
    cachedInput: field("cached_input_tokens"),
    output: field("output_tokens"),
    reasoning: field("reasoning_output_tokens"),
    total: field("total_tokens"),
  };
  if (
    invalid ||
    !coherent(result) ||
    Object.values(result).every((n) => n === null)
  )
    return;
  return result;
}
function observed(
  type: string,
  payload: Record<string, unknown>,
): TokenObservation | undefined {
  if (type === "token_usage_record") {
    const reported = usage(payload.usage);
    const turn = usage(payload.turn_token_usage);
    const cumulative = usage(payload.thread_token_usage);
    // 同一次写入的快照由逐项相加得到，不能跨记录或跨重置比较大小。
    const inconsistent =
      exceedsUsage(reported, turn) ||
      exceedsUsage(reported, cumulative) ||
      exceedsUsage(turn, cumulative);
    return {
      sessionId: text(payload.session_id),
      responseId: text(payload.response_id),
      usage: inconsistent ? undefined : reported,
      cumulative: inconsistent ? undefined : cumulative,
    };
  }
  if (type === "token_count") {
    const info = payload.info;
    return {
      cumulative: usage(property(info, "total_token_usage")),
      last: usage(property(info, "last_token_usage")),
      window: count(property(info, "model_context_window")) ?? undefined,
    };
  }
}
export function isModelBoundary(type: string) {
  return type === "thread_settings_applied" || type === "model_reroute";
}
export function isSessionMeta(type: string) {
  return type === "session_meta" || type === "session_meta_entry";
}
function inheritedContext(payload: Record<string, unknown>) {
  return (
    !!text(property(threadSpawn(payload.source), "parent_thread_id")) ||
    !!(payload.forked_from_id || payload.parent_thread_id) ||
    payload.history_base != null ||
    payload.forked_from_ordinal_exclusive != null ||
    payload.subagent_history_start_ordinal != null
  );
}
/** 仅在既有证据投影中抽取小型数值字段，分析时不再解析记录正文。 */
export function tokenFields(type: string, payload: unknown) {
  if (!isRecord(payload)) {
    if (type === "token_count" || type === "token_usage_record")
      return { token: {} };
    return;
  }
  if (isSessionMeta(type))
    return { inheritedContext: inheritedContext(payload) };
  if (!["turn_context", "token_usage_record", "token_count"].includes(type))
    return;
  return {
    model: text(payload.model),
    reasoningEffort: text(payload.effort ?? payload.reasoning_effort),
    token: observed(type, payload),
  };
}
