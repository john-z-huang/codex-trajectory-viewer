import { constants } from "node:fs";
import type { LogLevel, LogSource } from "../types.js";

export const SOURCES = new Set<LogSource>(["server", "http", "browser"]);

export const LEVELS = new Set<LogLevel>(["debug", "info", "warn", "error"]);

export const DATE_NAME = /^\d{4}-\d{2}-\d{2}$/;

export const LOG_NAME = /^(server|http|browser)-([a-f0-9]{32})-(\d+)\.jsonl$/;

export const DEFAULT_PAGE_SIZE = 100;

export const MAX_PAGE_SIZE = 100;

export const MAX_LINE_BYTES = 64 * 1024;

// The logger rotates at 10 MiB. Keep the reader bounded if a file was replaced
// or edited outside the logger's normal rotation policy.
export const MAX_LOG_BYTES = 10 * 1024 * 1024;

export const READ_CHUNK_BYTES = 64 * 1024;

export const MAX_SCAN_ENTRIES = 20_000;

export const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

export const READ_ONLY_NO_FOLLOW = constants.O_RDONLY | NO_FOLLOW;
