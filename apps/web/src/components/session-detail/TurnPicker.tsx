import type { TurnSummary } from "../../lib/turn-summary.ts";
import type { GroupLocation } from "../../types/session.ts";
import { GroupPicker } from "./GroupPicker.tsx";
import type { useTurnFilters } from "./useTurnFilters.ts";

export function TurnNavigation({
  filters,
  locate,
}: {
  filters: ReturnType<typeof useTurnFilters>;
  locate(group?: GroupLocation): void;
}) {
  return (
    <div className="history-pickers">
      <TurnPicker
        choices={filters.choices}
        turnId={filters.turnId}
        linked={!!filters.scopeLink}
        choose={(id) => {
          locate();
          filters.choose(id);
        }}
      />
      <GroupPicker sections={filters.sections} onLocate={locate} />
    </div>
  );
}

interface Props {
  choices: TurnSummary[];
  turnId: string;
  linked: boolean;
  choose: (id: string) => void;
}

function TurnPicker({ choices, turnId, choose, linked }: Props) {
  const index = choices.findIndex(({ turn }) => turn.id === turnId);
  return (
    <div className="turn-picker" role="group" aria-label="轮次筛选">
      <select
        aria-label="会话轮次"
        value={turnId}
        disabled={!choices.length}
        title={choices[index]?.option ?? "筛选已加载的轮次"}
        onChange={(e) => choose(e.target.value)}
      >
        {(!linked || choices.length !== 1) && (
          <option value="">
            {linked ? "关联轮次" : "全部轮次"}（{choices.length}）
          </option>
        )}
        {choices.map(({ turn, option }) => (
          <option key={turn.id} value={turn.id}>
            {option}
          </option>
        ))}
      </select>
      {index >= 0 && (!linked || choices.length > 1) && (
        <>
          <button
            aria-label="上一轮"
            title="上一轮"
            disabled={!index}
            onClick={() => choose(choices[index - 1].turn.id)}
          >
            ‹
          </button>
          <button
            aria-label="下一轮"
            title="下一轮"
            disabled={index === choices.length - 1}
            onClick={() => choose(choices[index + 1].turn.id)}
          >
            ›
          </button>
        </>
      )}
    </div>
  );
}
