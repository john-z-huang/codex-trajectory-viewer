import type { TimelineProps } from "../timeline/index.ts";
import type { EvidenceData } from "./data.ts";

// 参考 T3 Code ed917ee4b86d 的 packages/client-runtime/src/state/threadHistoryMerge.ts。
// 本地轨迹按已验证的连续物理行接续，未写完的尾行等替换页到达后再移除。
function resumeRollout(
  previous: EvidenceData,
  next: EvidenceData,
  rollout: TimelineProps["rollout"],
) {
  if (!previous.loadedLines || previous.loadedLines > next.totalLines) return;
  let recheckLastLine = previous.recheckLastLine;
  if (previous.revision !== next.revision) {
    const prefix = rollout?.continuation;
    if (!prefix || prefix.revision !== previous.revision) return;
    if (previous.rolloutComplete) recheckLastLine = prefix.recheckLastLine;
  }
  return {
    entries: previous.entries,
    loadedLines: previous.loadedLines,
    recheckLastLine,
    rolloutComplete:
      !recheckLastLine && previous.loadedLines === next.totalLines,
  };
}

export function resumeEvidence(
  previous: EvidenceData,
  next: EvidenceData,
  rollout: TimelineProps["rollout"],
): EvidenceData {
  if (
    previous.sessionId !== next.sessionId ||
    previous.threadId !== next.threadId
  )
    return next;
  const history = previous.sources.find(
    (source) => source.database === "thread_history_1.sqlite",
  );
  const sameHistory =
    history &&
    previous.supplementRevision &&
    previous.supplementRevision === next.supplementRevision;
  return {
    ...next,
    ...resumeRollout(previous, next, rollout),
    ...(sameHistory && {
      sources: next.sources.map((source) =>
        source.database === history.database ? history : source,
      ),
      nextHistoryPage: previous.nextHistoryPage,
      historyComplete: previous.historyComplete,
    }),
  };
}
