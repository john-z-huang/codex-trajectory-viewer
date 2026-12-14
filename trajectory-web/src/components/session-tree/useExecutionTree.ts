import { useMemo } from "react";
import type { useSessionEvidence } from "../session-evidence/index.ts";
import { buildTreeEvidence } from "../../lib/session-tree/codex-adapter.ts";
import { buildTaskTree, scopeTaskTree } from "../../lib/session-tree/model.ts";
import type { TreeSessionProps } from "./types.ts";

export function useExecutionTree(
  data: ReturnType<typeof useSessionEvidence>,
  session: TreeSessionProps,
) {
  const timeline = useMemo(
    () =>
      buildTreeEvidence(
        session.lineLimit === undefined ? data : { ...data, mode: "jsonl" },
      ),
    [
      data.entries,
      data.sources,
      data.rolloutComplete,
      data.historyComplete,
      data.threadId,
      data.sessionId,
      data.revision,
      data.supplementRevision,
      session.lineLimit,
    ],
  );
  return useMemo(
    () =>
      session.run
        ? scopeTaskTree(timeline, session.run.scope, session.detail.subagents)
        : buildTaskTree(timeline, session.detail.subagents, {
            inherited: Boolean(
              session.detail.agent ||
              session.detail.guardian ||
              session.lineLimit,
            ),
            hasHistoryBase: !!session.detail.treeHistory,
          }),
    [timeline, session.detail, session.run?.scope, session.lineLimit],
  );
}
