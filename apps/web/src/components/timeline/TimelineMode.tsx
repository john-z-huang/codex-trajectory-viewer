import { useState } from "react";
import type { TimelineController } from "./controller.ts";
import { TurnHeading } from "./LogicalDetails.tsx";

export function TimelineMode({ context }: { context: TimelineController }) {
  const { model, props } = context;
  const { trajectory, progress } = props;
  if (!trajectory) return null;
  return (
    <>
      <div className="timeline-mode" role="group" aria-label="轨迹展示模式">
        <button
          type="button"
          aria-pressed={!model.raw}
          onClick={() => model.setRaw(false)}
        >
          逻辑活动
        </button>
        <button
          type="button"
          aria-pressed={model.raw}
          onClick={() => model.setRaw(true)}
        >
          原始记录
        </button>
        {!model.raw && (
          <small>按本页记录展示活动，查找与跳转会定位到原始记录。</small>
        )}
        {!model.raw && progress?.loadMore && (
          <button
            type="button"
            disabled={progress.loading}
            onClick={progress.loadMore}
          >
            {progress.loading ? "正在补全…" : "分批补全跨页活动"}（
            {progress.loaded} / {model.totalLines}）
          </button>
        )}
      </div>
      <Notes context={context} />
    </>
  );
}
function Notes({ context }: { context: TimelineController }) {
  const { model, props } = context;
  const { progress, trajectory } = props;
  if (!trajectory) return null;
  return (
    <>
      {progress?.error && (
        <p role="alert" className="warning">
          {progress.error}
        </p>
      )}
      {!model.raw && !!trajectory.warnings.length && (
        <details className="logical-warnings">
          <summary>来源与关联说明（{trajectory.warnings.length}）</summary>
          {trajectory.warnings.map((warning) => (
            <p key={warning}>{warning}</p>
          ))}
        </details>
      )}
      {!model.raw && props.source === "sqlite" && (
        <UnpagedTurns context={context} />
      )}
    </>
  );
}
function UnpagedTurns({ context }: { context: TimelineController }) {
  const [open, setOpen] = useState(!context.model.totalLines);
  const [limit, setLimit] = useState(32);
  const turns = context.props.trajectory!.turns.filter(
    (turn) => !turn.activities.length && turn.boundaries.length,
  );
  if (!turns.length) return null;
  return (
    <details
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="logical-warnings"
    >
      <summary>仅有轮次证据或条目尚未加载（{turns.length}）</summary>
      {open &&
        turns
          .slice(0, limit)
          .map((turn) => (
            <TurnHeading key={turn.id} turn={turn} source={context.props} />
          ))}
      {open && turns.length > limit && (
        <button type="button" onClick={() => setLimit((count) => count + 32)}>
          显示更多轮次
        </button>
      )}
    </details>
  );
}
