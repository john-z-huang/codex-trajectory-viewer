import { withoutSetupBlocks } from "@codex-trajectory/rollout-preview/source";
import type { Activity, HistoryTurn } from "../types/api.ts";
import { activityCounts, groupItems } from "./activity-groups.ts";
import { label, text } from "./history.ts";
import { property } from "./json-fields.ts";
import { rootTurnId } from "./related-turns.ts";

const statuses = new Map([
  ["completed", "已完成"],
  ["failed", "失败"],
  ["interrupted", "已中断"],
  ["inProgress", "进行中"],
]);

function excerpt(value: string, limit: number) {
  const line = value.trim().replace(/\s+/gu, " ");
  if (line.length <= limit) return line;
  return line.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function messageExcerpt(value: string) {
  // 下拉框和摘要都用纯文本。仅清理常见标题和成对加粗标记，不改原始消息。
  return excerpt(
    value.replace(/^#{1,6}[ \t]+/gm, "").replace(/\*\*([^*\r\n]+)\*\*/g, "$1"),
    160,
  );
}

function inputText(item: Activity) {
  if (!Array.isArray(item.content)) return "";
  const parts = item.content.flatMap((part: unknown) => {
    const type = property(part, "type");
    if (type === "text")
      return withoutSetupBlocks(text(property(part, "text")));
    if (type === "image" || type === "localImage") return "[图片]";
    if (type === "audio" || type === "localAudio") return "[音频]";
    if (type === "mention" || type === "skill")
      return text(property(part, "name"));
    return [];
  });
  return messageExcerpt(parts.join(" "));
}

function messages(items: Activity[]) {
  let prompt = "";
  let last = "";
  let final = "";
  for (const item of items) {
    if (!prompt && item.type === "userMessage") prompt = inputText(item);
    if (item.type !== "agentMessage") continue;
    const body = text(item.text).trim();
    if (!body) continue;
    last = body;
    if (item.phase === "final_answer") final = body;
  }
  return { prompt, reply: messageExcerpt(final || last), final: !!final };
}

function changedPaths(items: Activity[]) {
  const paths = new Set<string>();
  for (const item of items) {
    if (
      item.type !== "fileChange" ||
      item.status !== "completed" ||
      !Array.isArray(item.changes)
    )
      continue;
    for (const change of item.changes) {
      const path = text(property(change, "path"));
      if (path) paths.add(path);
    }
  }
  return [...paths];
}

function fallback(turn: HistoryTurn) {
  const error = text(property(turn.error, "message"));
  if (error) return excerpt(error, 120);
  const first = turn.items[0];
  if (!first) return "本轮未记录活动";
  const description =
    text(first.command) || text(first.tool) || text(first.text);
  return excerpt([label(first), description].filter(Boolean).join(" · "), 120);
}

function position(index: number, length: number, hasEarlier: boolean) {
  if (!hasEarlier) return `第 ${index + 1} 轮`;
  return index === length - 1 ? "最新一轮" : `倒数第 ${length - index} 轮`;
}

// 序号只用于展示。翻页会前插记录，筛选和跨视图定位始终使用协议 ID。
export function turnSummaries(
  turns: HistoryTurn[],
  hasEarlier: boolean,
  linkedRootId?: string,
) {
  return turns.flatMap((turn, index) => {
    // 沿用子会话原序号，只为匹配轮次计算活动组和摘要。
    if (linkedRootId && rootTurnId(turn) !== linkedRootId) return [];
    const { prompt, reply, final } = messages(turn.items);
    const title = prompt || reply || fallback(turn);
    const number = position(index, turns.length, hasEarlier);
    const status = statuses.get(turn.status) ?? (turn.status || "状态未知");
    return {
      turn,
      number,
      status,
      title,
      prompt,
      reply,
      final,
      option: `${number} · ${excerpt(title, 42)} · ${status} · ${turn.items.length} 项`,
      paths: changedPaths(turn.items),
      groups: groupItems(turn.items),
      ...activityCounts(turn.items),
    };
  });
}

export type TurnSummary = ReturnType<typeof turnSummaries>[number];
