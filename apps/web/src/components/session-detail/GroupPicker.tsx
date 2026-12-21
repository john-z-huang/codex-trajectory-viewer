import type { ActivityGroup } from "../../lib/activity-groups.ts";

interface Props {
  groups: ActivityGroup[];
  onLocate(id: string): void;
}

export function GroupPicker({ groups, onLocate }: Props) {
  if (!groups.length) return null;
  return (
    <select
      className="group-picker"
      aria-label="定位活动组"
      value=""
      onChange={(e) => onLocate(e.target.value)}
    >
      <option value="" disabled>
        定位活动组
      </option>
      {groups.map((group) => (
        <option key={group.id} value={group.id}>
          第 {group.number} 组 · {group.category} · {group.items.length} 项
        </option>
      ))}
    </select>
  );
}
