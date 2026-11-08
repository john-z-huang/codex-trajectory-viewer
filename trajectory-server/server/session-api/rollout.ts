import type { RolloutContext, SessionDetailContext } from "./context.js";
import { logReaderIndex, sendWindow } from "./detail.js";
import { sendLineDownload } from "./download.js";
import {
  queryInteger,
  readAbortContext,
  sendJson,
  sendReadError,
  validRevision,
} from "./http.js";

function requiredLine(context: RolloutContext, fallback?: number) {
  const line = queryInteger(context.url, "line", { minimum: 1, fallback });
  if (line == null) {
    sendJson(context.response, 400, {
      error: "line must be a positive safe integer",
      code: "invalid_line",
    });
  }
  return line;
}

async function sendRaw(
  context: RolloutContext,
  revision: string,
  line: number,
) {
  const offset = queryInteger(context.url, "offset", {
    minimum: 0,
    fallback: 0,
  });
  if (offset == null) {
    sendJson(context.response, 400, {
      error: "offset must be a non-negative safe integer",
      code: "invalid_offset",
    });
    return;
  }
  const result = await context.reader.readRawChunk(
    context.session._path,
    revision,
    line,
    offset,
    context.signal,
  );
  sendJson(context.response, 200, result);
}

async function sendSearch(context: RolloutContext, revision: string) {
  const query = context.url.searchParams.get("q");
  if (!query || query.length > 256) {
    sendJson(context.response, 400, {
      error: "q must contain 1 to 256 UTF-16 code units",
      code: "invalid_query",
    });
    return;
  }
  const afterLine = queryInteger(context.url, "afterLine", {
    minimum: 0,
    fallback: 0,
  });
  if (afterLine == null) {
    sendJson(context.response, 400, {
      error: "afterLine must be a non-negative safe integer",
      code: "invalid_after_line",
    });
    return;
  }
  const result = await context.reader.search(
    context.session._path,
    revision,
    query,
    afterLine,
    context.signal,
  );
  sendJson(context.response, 200, result);
}

async function sendVersionedView(context: RolloutContext, view: string) {
  const revision = validRevision(context.url);
  if (!revision) {
    sendJson(context.response, 400, {
      error: "revision is required",
      code: "invalid_revision",
    });
    return;
  }
  // 搜索不依赖 line；其余版本化视图先验证 line，再读取来源。
  if (view === "search") return sendSearch(context, revision);
  const line = requiredLine(context);
  if (line == null) return;
  if (view === "raw") return sendRaw(context, revision, line);
  if (view === "download") return sendLineDownload(context, revision, line);
  const page = await context.reader.readPage(
    context.session._path,
    revision,
    line,
    context.signal,
  );
  logReaderIndex(context, page.rollout);
  sendJson(context.response, 200, page);
}

async function dispatchRolloutView(context: RolloutContext, view: string) {
  if (view !== "window") return sendVersionedView(context, view);
  const line = requiredLine(context, 1);
  if (line != null) await sendWindow(context, line);
}

export async function sendRolloutView(
  context: SessionDetailContext,
  view: string,
) {
  const cancellation = readAbortContext(context.request, context.response);
  try {
    await dispatchRolloutView(
      { ...context, signal: cancellation.signal },
      view,
    );
  } catch (error) {
    if (context.response.headersSent) {
      if (!context.response.destroyed) context.response.destroy();
    } else {
      sendReadError(context, error);
    }
  } finally {
    cancellation.dispose();
  }
}
