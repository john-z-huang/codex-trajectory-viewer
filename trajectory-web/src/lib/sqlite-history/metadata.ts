import { isPresent, property } from "../json-fields.ts";
import type {
  ContentPart,
  ProjectionField,
  SqliteProjection,
} from "../../types/timeline.ts";
import { ownValue, pushField, plainBlock, statusText } from "./fields.ts";
import { SUMMARY_FIELDS, TABLE_LABELS } from "./catalog.ts";
export function summaryProjection(
  table: string,
  row: unknown,
): SqliteProjection {
  const fields: ProjectionField[] = [];
  const blocks: (ContentPart | null)[] = [];
  const preferred = ownValue(SUMMARY_FIELDS, table) ?? [
    "thread_id",
    "turn_id",
    "goal_id",
    "item_id",
    "id",
    "title",
    "status",
    "created_at_ms",
    "updated_at_ms",
  ];
  for (const key of preferred) {
    if (!Object.hasOwn(row ?? {}, key)) continue;
    const label = key.replaceAll("_", " ");
    pushField(fields, property(row, key), { label: label, key: key });
  }
  if (
    table === "thread_goals" &&
    property(row, "objective") != null &&
    property(row, "objective") !== ""
  ) {
    blocks.push(plainBlock("目标正文", property(row, "objective")));
  }
  return {
    title:
      ownValue(TABLE_LABELS, table) ??
      (typeof table === "string" ? table : "SQLite 记录"),
    actor: "SQLite 元数据",
    status: statusText(property(row, "status")),
    fields,
    blocks: blocks.filter(isPresent),
    warning: "",
  };
}
