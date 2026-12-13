import {
  readSessionSupplement,
  readSessionSupplementSnapshot,
  searchSessionHistory,
} from "../sqlite-reader.js";
import type { SessionDetailContext } from "./context.js";
import { queryInteger, sendJson, sendReadError } from "./http.js";
import { historyGrants, sendAgentHistory } from "./agent-history.js";

export async function sendHistory(context: SessionDetailContext) {
  const {
    url,
    response,
    sqliteHome,
    session,
    historyPage,
    logger,
    requestContext,
    sqliteOptions,
  } = context;
  try {
    const agentToken = url.searchParams.get("agentToken");
    if (agentToken !== null) return await sendAgentHistory(context, agentToken);
    const revision = url.searchParams.get("supplementRevision");
    const supplement =
      revision === null
        ? await readSessionSupplement(
            sqliteHome,
            session,
            { historyPage },
            logger,
            requestContext,
            sqliteOptions,
          )
        : (
            await readSessionSupplementSnapshot(
              sqliteHome,
              session,
              { historyPage, revision },
              logger,
              requestContext,
              sqliteOptions,
            )
          ).supplement;
    sendJson(response, 200, {
      supplement,
      ...historyGrants(context, supplement),
      ...(revision !== null ? { historyOnly: true } : {}),
    });
  } catch (error) {
    sendReadError(context, error);
  }
}

export async function sendHistorySearch(context: SessionDetailContext) {
  const {
    url,
    response,
    sqliteHome,
    session,
    logger,
    requestContext,
    sqliteOptions,
  } = context;
  const query = url.searchParams.get("q");
  const revision = url.searchParams.get("supplementRevision");
  const afterIndex = queryInteger(url, "afterIndex", {
    minimum: 0,
    fallback: 0,
  });
  if (!query || query.length > 256 || !revision || afterIndex == null) {
    sendJson(response, 400, {
      error:
        "q (1–256 UTF-16 code units), supplementRevision and a non-negative afterIndex are required",
      code: "invalid_history_search",
    });
    return;
  }
  try {
    const result = await searchSessionHistory(
      sqliteHome,
      session,
      revision,
      query,
      afterIndex,
      logger,
      requestContext,
      sqliteOptions,
    );
    sendJson(response, 200, result);
  } catch (error) {
    sendReadError(context, error);
  }
}
