import type { GroupLocation } from "../../types/session.ts";
import type { VisibleTurn } from "./useTurnFilters.ts";

interface Props {
  sections: VisibleTurn[];
  onLocate(location: GroupLocation): void;
}

export function GroupPicker({ sections, onLocate }: Props) {
  const options = sections.flatMap(({ turn, summary, groups }) =>
    groups.map((group) => ({
      value: JSON.stringify([turn.id, group.id]),
      location: { turnId: turn.id, groupId: group.id },
      prefix: sections.length > 1 ? `${summary.number} · ` : "",
      group,
    })),
  );
  return (
    <select
      className="group-picker"
      aria-label="定位活动组"
      disabled={!options.length}
      value=""
      onChange={(e) => {
        const option = options.find((o) => o.value === e.currentTarget.value);
        if (option) onLocate(option.location);
      }}
    >
      <option value="" disabled>
        定位活动组
      </option>
      {options.map(({ value, prefix, group }) => (
        <option key={value} value={value}>
          {prefix}第 {group.number} 组 · {group.category} · {group.items.length}{" "}
          项
        </option>
      ))}
    </select>
  );
}
