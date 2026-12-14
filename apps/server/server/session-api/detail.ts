import { readFile } from "node:fs/promises";
import {
  readSessionSupplement,
  readSessionSupplementSnapshot,
  readThreadSummaries,
} from "../sqlite-reader.js";
import { mergeThreadSummary } from "../session-discovery.js";
import { subagentActivityFromRollout } from "../subagents.js";
import type { RolloutMetadata } from "../rollout-reader.js";
import type { RolloutContext, SessionDetailContext } from "./context.js";
import { buildSubagentProjection } from "./projections.js";
import { sendJson } from "./http.js";
import { historyGrants } from "./agent-history.js";
import { readCodexHistoryBase } from "./history-base.js";

function withRolloutWarnings(rollout: RolloutMetadata) {
  const { summaryWarning, ...metadata } = rollout;
  return { ...metadata, warnings: summaryWarning ? [summaryWarning] : [] };
}

export async function sendWindow(context: RolloutContext, line: number) {
  const {
    reader,
    session,
    signal,
    sqliteHome,

    sqliteOptions,
    historyPage,
  } = context;
  const [window, threads, { supplement, supplementRevision }] =
    await Promise.all([
      reader.readWindow(
        session._path,
        line,
        signal,
        context.url.searchParams.get("previousRevision") ?? undefined,
      ),
      readThreadSummaries(
        sqliteHome,
        [session],

        sqliteOptions,
      ),
      readSessionSupplementSnapshot(
        sqliteHome,
        session,
        { historyPage, includeChildren: true },

        sqliteOptions,
      ),
    ]);
  const subagents = await buildSubagentProjection(context, window.activities);
  sendJson(context.response, 200, {
    ...mergeThreadSummary(session, threads.get(String(session.sessionId))),
    supplement,
    supplementRevision,
    ...historyGrants(context, supplement, {
      children: window.activities.map((a) => a.threadId),
    }),
    subagents,
    treeHistory: await readCodexHistoryBase(context),
    rollout: withRolloutWarnings(window.rollout),
    lines: window.lines,
  });
}

export async function sendLegacyDetail(context: SessionDetailContext) {
  const {
    session,
    sqliteHome,

    sqliteOptions,
    historyPage,
  } = context;
  const contents = await readFile(session._path, "utf8");
  const threads = await readThreadSummaries(
    sqliteHome,
    [session],

    sqliteOptions,
  );
  const subagents = await buildSubagentProjection(
    context,
    subagentActivityFromRollout(contents),
  );
  const supplement = await readSessionSupplement(
    sqliteHome,
    session,
    { historyPage },

    sqliteOptions,
  );
  sendJson(context.response, 200, {
    ...mergeThreadSummary(session, threads.get(String(session.sessionId))),
    contents,
    supplement,
    subagents,
  });
}
