import type {
  GroupLocation,
  RelatedTurnDestination,
} from "../types/session.ts";
import type { TurnSummary } from "./turn-summary.ts";
import type { Activity } from "../types/api.ts";
import { referencesThread, rootTurnId } from "./related-turns.ts";

export interface LocatedGroup extends GroupLocation {
  fallback?: boolean;
}

type Group = GroupLocation & { items: Activity[] };

function returnGroup(
  groups: Group[],
  from: GroupLocation,
  source: RelatedTurnDestination["source"],
): LocatedGroup {
  // 只有原轮次中存在唯一且指向当前代理的同一调用，才用它覆盖来路。
  if (source?.itemId) {
    const matches = groups.filter((g) =>
      g.items.some(
        (i) => i.id === source.itemId && referencesThread(i, source.threadId),
      ),
    );
    if (matches.length === 1) return locationOf(matches[0]);
  }
  if (groups.some((g) => g.groupId === from.groupId)) return from;
  return firstGroup(groups);
}

// 组 ID 只在所属轮次内定位。跨线程先限定根轮次，再核对来路和活动标识。
export function locateRelatedGroup(
  summaries: readonly TurnSummary[],
  link: RelatedTurnDestination,
): LocatedGroup | undefined {
  const { source, returnTo } = link;
  const turns = summaries.filter((s) => rootTurnId(s.turn) === link.rootTurnId);
  const groups = turns.flatMap(({ turn, groups }) =>
    groups.map((group) => ({
      turnId: turn.id,
      groupId: group.id,
      items: group.items,
    })),
  );
  if (!groups.length) return;
  if (returnTo) {
    const original = groups.filter((g) => g.turnId === returnTo.turnId);
    if (original.length) return returnGroup(original, returnTo, source);
  }
  if (source) {
    const candidates = [
      groups.filter((g) => g.items.some((i) => i.id === source.itemId)),
      groups.filter((g) => g.groupId === source.groupId),
      groups.filter((g) =>
        g.items.some((i) => referencesThread(i, source.threadId)),
      ),
    ];
    for (const matches of candidates) {
      if (matches.length === 1) return locationOf(matches[0]);
    }
  }
  return firstGroup(groups);
}

function locationOf({ turnId, groupId }: GroupLocation) {
  return { turnId, groupId };
}

function firstGroup(groups: readonly GroupLocation[]): LocatedGroup {
  return { ...locationOf(groups[0]), fallback: true };
}
