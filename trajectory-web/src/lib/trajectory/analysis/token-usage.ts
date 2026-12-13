import type { AggregateRow } from "../aggregate/model.ts";
import type { TokenValues } from "../token-fields.ts";
import {
  fields,
  type TokenIndex,
  type TokenSnapshot,
  type Contribution,
} from "./token-index.ts";

export {
  buildTokenIndex,
  type TokenIndex,
  type TokenSnapshot,
} from "./token-index.ts";

export interface TokenSummary extends TokenValues {
  samples: number;
  inferred: number;
  unknown: number;
  duplicates: number;
  evidenceIds: string[];
  warnings: string[];
  snapshots: TokenSnapshot[];
}
function empty(): TokenSummary {
  return {
    input: null,
    cachedInput: null,
    output: null,
    reasoning: null,
    total: null,
    samples: 0,
    inferred: 0,
    unknown: 0,
    duplicates: 0,
    evidenceIds: [],
    warnings: [],
    snapshots: [],
  };
}
function add(
  summary: TokenSummary,
  sample: TokenValues,
  warnings: Set<string>,
) {
  for (const key of fields) {
    const before = summary.samples ? summary[key] : 0;
    const value = sample[key];
    if (value === null || before === null) {
      summary[key] = null;
      warnings.add("部分样本缺少字段，对应合计未知。");
    } else if (!Number.isSafeInteger(before + value)) {
      summary[key] = null;
      warnings.add("合计超过安全整数范围，无法准确显示。");
    } else summary[key] = before + value;
  }
  summary.samples++;
}
function accumulate(
  state: {
    summary: TokenSummary;
    warnings: Set<string>;
    evidence: Set<string>;
  },
  item: Contribution,
) {
  const { summary, warnings, evidence } = state;
  if (item.warning) {
    warnings.add(item.warning);
    summary.unknown++;
  }
  if (item.duplicate) summary.duplicates++;
  if (item.sample) add(summary, item.sample, warnings);
  if (item.basis) {
    summary.inferred++;
    evidence.add(item.basis);
  }
}
function rememberSnapshot(
  index: TokenIndex,
  latest: Map<string, TokenSnapshot>,
  item: Contribution,
) {
  const snapshot = item.snapshot;
  if (!snapshot) return;
  const key = JSON.stringify([snapshot.threadId, snapshot.source]);
  const prior = latest.get(key);
  if (!prior || index.get(prior.rowId)!.position < item.position)
    latest.set(key, snapshot);
}
function contribution(
  index: TokenIndex,
  row: AggregateRow,
): Contribution | undefined {
  const item = index.get(row.id);
  if (!item || item.revision === row.activity?.events[0]?.locator.revision)
    return item;
  return {
    position: item.position,
    warning: "Token 索引与证据版本不同，未累计。",
  };
}
/** 仅累计选中的活动。基线仅作佐证，快照不参与任何汇总。 */
export function tokenUsage(
  index: TokenIndex,
  rows: Iterable<AggregateRow>,
): TokenSummary {
  const summary = empty();
  const warnings = new Set<string>();
  const selected = new Set<string>();
  const evidence = new Set<string>();
  const latest = new Map<string, TokenSnapshot>();
  for (const row of rows) {
    const item = contribution(index, row);
    if (!item || selected.has(row.id)) continue;
    selected.add(row.id);
    evidence.add(row.id);
    accumulate({ summary, warnings, evidence }, item);
    rememberSnapshot(index, latest, item);
  }
  return {
    ...summary,
    evidenceIds: [...evidence],
    warnings: [...warnings],
    snapshots: [...latest.values()],
  };
}
