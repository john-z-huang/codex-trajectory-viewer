import { attachSqlite, groupJsonl } from "./groups.ts";
import { jsonlEvidence, sqliteEvents } from "./records.ts";
import { orderGroup, relateEvents } from "./relations.ts";
import { sourceWarnings } from "./warnings.ts";
import type { EvidenceInput } from "./types.ts";
export type {
  EvidenceEvent,
  EvidenceGroup,
  EvidenceInput,
  EvidenceRelation,
} from "./types.ts";

/** 轮次以 JSONL 顺序为准，SQLite 仅通过已有明确 ID 补充证据。 */
export function buildSessionEvidence(input: EvidenceInput) {
  const jsonl = [...input.entries]
    .sort((left, right) => left.lineNumber - right.lineNumber)
    .map(jsonlEvidence);
  const sqlite = sqliteEvents(input.sources);
  const warnings: string[] = [];
  const groups = attachSqlite(groupJsonl(jsonl), sqlite);
  if (!input.rolloutComplete || !input.historyComplete)
    warnings.push("当前仅关联已加载记录；加载更多后将继续补全轮次与因果关系。");
  relateEvents([...jsonl, ...sqlite], warnings);
  warnings.push(...sourceWarnings(input.sources));
  groups.forEach(orderGroup);
  return { groups, warnings: [...new Set(warnings)] };
}
