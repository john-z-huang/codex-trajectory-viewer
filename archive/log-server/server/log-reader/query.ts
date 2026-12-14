import { LogReadError } from "./errors.js";
import { LEVELS, SOURCES, DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "./limits.js";
import type { LogLevel, LogSource } from "../types.js";
import type { Filters, PageSelection } from "./model.js";

export function parseBoundedString(
  params: URLSearchParams,
  name: string,
): string | undefined {
  const value = params.get(name);
  if (value === null || value === "") return undefined;
  if (value.length > 256)
    throw new LogReadError(
      400,
      "invalid_query",
      `The ${name} filter is too long.`,
    );
  return value;
}

export function parsePositiveInteger(
  value: string,
  name: string,
  allowZero = false,
): number {
  if (!/^(0|[1-9]\d*)$/.test(value))
    throw new LogReadError(
      400,
      "invalid_query",
      `The ${name} value is invalid.`,
    );
  const number = Number(value);
  if (!Number.isSafeInteger(number) || (!allowZero && number < 1))
    throw new LogReadError(
      400,
      "invalid_query",
      `The ${name} value is invalid.`,
    );
  return number;
}

export function parsePageSelection(params: URLSearchParams): PageSelection {
  const limitValue = params.get("limit");
  const limit =
    limitValue === null
      ? DEFAULT_PAGE_SIZE
      : parsePositiveInteger(limitValue, "limit");
  if (limit > MAX_PAGE_SIZE)
    throw new LogReadError(
      400,
      "invalid_query",
      `The limit cannot exceed ${MAX_PAGE_SIZE}.`,
    );

  const lineValue = params.get("line");
  if (lineValue === "last") return { limit, afterLine: 0, lastPage: true };
  if (lineValue !== null)
    return {
      limit,
      afterLine: parsePositiveInteger(lineValue, "line") - 1,
      lastPage: false,
    };

  const afterLineValue = params.get("afterLine");
  const afterLine =
    afterLineValue === null
      ? 0
      : parsePositiveInteger(afterLineValue, "afterLine", true);
  return { limit, afterLine, lastPage: false };
}

function isLevel(value: string): value is LogLevel {
  return [...LEVELS].some((level) => level === value);
}

function isSource(value: string): value is LogSource {
  return [...SOURCES].some((source) => source === value);
}

export function parseFilters(params: URLSearchParams): Filters {
  const level = parseBoundedString(params, "level");
  const source = parseBoundedString(params, "source");
  if (level !== undefined && !isLevel(level))
    throw new LogReadError(
      400,
      "invalid_query",
      "The level filter is invalid.",
    );
  if (source !== undefined && !isSource(source))
    throw new LogReadError(
      400,
      "invalid_query",
      "The source filter is invalid.",
    );
  return {
    level,
    source,
    q: parseBoundedString(params, "q"),
    operationId: parseBoundedString(params, "operationId"),
    requestId: parseBoundedString(params, "requestId"),
  };
}
