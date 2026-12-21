import type { TurnSummary } from "../../lib/turn-summary.ts";

interface Props {
  choices: TurnSummary[];
  turnId: string;
  choose: (id: string) => void;
}

export function TurnPicker({ choices, turnId, choose }: Props) {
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
        <option value="">全部轮次（{choices.length}）</option>
        {choices.map(({ turn, option }) => (
          <option key={turn.id} value={turn.id}>
            {option}
          </option>
        ))}
      </select>
      {index >= 0 && (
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
