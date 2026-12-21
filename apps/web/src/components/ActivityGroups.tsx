import type { ReactNode } from "react";
import type { ActivityGroup } from "../lib/activity-groups.ts";
import type { Activity } from "../types/api.ts";
import type { LocatedGroup } from "../lib/group-location.ts";

function LocationNotice({ location }: { location?: LocatedGroup }) {
  if (location?.byTime) return <span role="status">按交互时间定位</span>;
  if (!location?.fallback) return null;
  return (
    <span className="group-notice" role="status">
      无法唯一关联活动组，已定位到本轮第一组
    </span>
  );
}

function GroupSummary({
  group,
  location,
}: {
  group: ActivityGroup;
  location?: LocatedGroup;
}) {
  const { number, category, items, total, counts, spanMs, failed } = group;
  return (
    <summary>
      <span className="group-number" title={`活动组 ID · ${group.id}`}>
        第 {number} 组
      </span>
      <span className="group-category">{category}</span>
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
      <LocationNotice location={location} />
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
  located?: LocatedGroup;
  children: (item: Activity, group: ActivityGroup) => ReactNode;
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
      <GroupSummary
        group={group}
        location={group.id === located?.groupId ? located : undefined}
      />
      {group.items.map((item) => children(item, group))}
    </details>
  ));
}
