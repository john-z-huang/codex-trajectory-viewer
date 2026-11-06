/**
 * 适配 JSONL 分页、原文分块与搜索请求。
 */
import {
  budgetError,
  integerParam,
  jsonBytes,
  requiredParam,
  utf8Prefix,
} from "../protocol.js";
import { jsonlFilterType, parseTypeFilters } from "../conversation/index.js";
import { readFilteredRollout, searchFilteredRollout } from "./filtered.js";
import { boundRolloutPage } from "./page.js";
import type { AnalysisSessionContext } from "../http.js";
import type { RolloutRawChunk } from "../../rollout-reader.js";

/**
 * 根据请求选择普通行窗口或有界筛选扫描。
 */
export async function rolloutPage(context: AnalysisSessionContext) {
  const { url, reader, session, maxBytes, signal } = context;
  const revision = requiredParam(url, "revision");
  const line = integerParam(url, "line", {
    fallback: 1,
    min: 1,
    max: Number.MAX_SAFE_INTEGER,
  });
  const limit = integerParam(url, "limit", { fallback: 32, min: 1, max: 32 });
  const filters = parseTypeFilters(url, "jsonl");
  if (filters)
    return readFilteredRollout(
      {
        reader,
        filePath: session._path,
        sessionId: session.id,
        revision,
        signal,
      },
      { line, limit, maxBytes, filters },
    );
  const page = await reader.readPage(session._path, revision, line, signal);
  return boundRolloutPage(page, {
    revision,
    sessionId: session.id,
    line,
    limit,
    maxBytes,
  });
}
/**
 * 组装完整 UTF-8 原文片段及对应字节偏移。
 */
function rawBody(raw: RolloutRawChunk, bytes: Buffer, length: number) {
  const prefix = utf8Prefix(bytes, length);
  const nextOffset = raw.offset + prefix.length;
  return {
    ...raw,
    raw: prefix.toString("utf8"),
    nextOffset,
    done: nextOffset >= raw.byteLength,
  };
}
/**
 * 读取原始行并按实际 JSON 响应预算缩小片段。
 */
export async function rolloutRaw(context: AnalysisSessionContext) {
  const { url, reader, session, signal, maxBytes } = context;
  const raw = await reader.readRawChunk(
    session._path,
    requiredParam(url, "revision"),
    integerParam(url, "line", {
      fallback: 1,
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    }),
    integerParam(url, "offset", {
      fallback: 0,
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    }),
    signal,
  );
  const bytes = Buffer.from(raw.raw);
  let low = 0,
    high = bytes.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (jsonBytes(rawBody(raw, bytes, middle)) <= maxBytes) low = middle;
    else high = middle - 1;
  }
  const bounded = rawBody(raw, bytes, low);
  if (!bounded.done && bounded.nextOffset === bounded.offset)
    throw budgetError();
  return bounded;
}
/**
 * 读取命中物理行的公开分类而不重新编号。
 */
async function hitFilterType(
  context: AnalysisSessionContext,
  revision: string,
  line: number,
) {
  let filterType: string | undefined;
  await context.reader.scanWindow(
    {
      filePath: context.session._path,
      revision,
      window: { firstLine: line, limit: 1 },
      signal: context.signal,
    },
    ({ line: record }) => {
      filterType = jsonlFilterType(record, {
        revision,
        sessionId: context.session.id,
      });
      return "stop";
    },
  );
  return filterType;
}
/**
 * 组合字面搜索和可选类型筛选，保持原始行定位。
 */
export async function rolloutSearch(context: AnalysisSessionContext) {
  const { url, reader, session, signal } = context;
  const revision = requiredParam(url, "revision");
  const query = requiredParam(url, "q", 256);
  const afterLine = integerParam(url, "afterLine", {
    fallback: 0,
    min: 0,
    max: Number.MAX_SAFE_INTEGER,
  });
  const filters = parseTypeFilters(url, "jsonl");
  if (filters)
    return searchFilteredRollout(
      {
        reader,
        filePath: session._path,
        sessionId: session.id,
        revision,
        signal,
      },
      { query, afterLine, filters },
    );
  const match = await reader.search(
    session._path,
    revision,
    query,
    afterLine,
    signal,
  );
  const filterType =
    match.lineNumber === null
      ? undefined
      : await hitFilterType(context, revision, match.lineNumber);
  return { ...match, ...(filterType ? { filterType } : {}) };
}
