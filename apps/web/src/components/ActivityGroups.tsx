import type { ReactNode } from "react";
import type { ActivityGroup } from "../lib/activity-groups.ts";
import type { Activity } from "../types/api.ts";

import type { GroupLocation } from "../types/session.ts";

function GroupSummary({ group }: { group: ActivityGroup }) {
  const { number, title, items, total, counts, spanMs, failed } = group;
  return (
    <summary>
      <span className="group-number" title={`活动组 ID · ${group.id}`}>
        第 {number} 组
      </span>
      <strong>{title}</strong>
      {total > 1 && (
        <span>
          {items.length === total
            ? `${total} 项`
            : `匹配 ${items.length} / ${total} 项`}
        </span>
      )}
      {total > 1 &&
        Array.from(counts, ([name, count]) => (
          <span key={name}>
            {name} {count}
          </span>
        ))}
      {failed > 0 && <b className="group-failures">{failed} 项失败</b>}
      {items.length > 1 && (
        <span className="group-span">
          跨度 {spanMs == null ? "未知" : spanMs + " ms"}
        </span>
      )}
    </summary>
  );
}

interface Props {
  groups: ActivityGroup[];
  located?: GroupLocation;
  children: (item: Activity) => ReactNode;
}

export function ActivityGroups({ groups, children, located }: Props) {
  return groups.map((group) => (
    <details
      className="activity-group"
      open
      key={group.id}
      data-group-id={group.id}
      data-located={group.id === located?.groupId}
    >
      <GroupSummary group={group} />
      {group.items.map(children)}
    </details>
  ));
}
