/**
 * 定义对话投影结构及安全字段读取边界。
 */
import { isJsonRecord } from "../../types.js";

export const isRecord = isJsonRecord;

/**
 * 仅从对象值读取字段，避免直接访问不可信输入。
 */
export const property = (value: unknown, key: unknown): unknown =>
  value !== null && typeof value === "object" && typeof key === "string"
    ? Reflect.get(value, key)
    : undefined;

export interface ContentPart {
  kind?: string;
  text?: string;
}

export interface ProjectionContext {
  revision?: unknown;
  sessionId?: unknown;
}

export interface RolloutLocator {
  lineNumber: number;
  revision?: string | number;
  sessionId?: string;
}

export interface PagedRolloutEntry {
  lineNumber: number;
  kind: string;
  filterType?: string;
  timestamp: string | number | null;
  originalLocator: RolloutLocator;
  [key: string]: unknown;
}

export interface RecordView {
  kind: string;
  title: unknown;
  text?: unknown;
  markdown?: boolean;
  contentParts?: ContentPart[];
}

export interface NormalizedRecordView extends Omit<
  RecordView,
  "title" | "text"
> {
  title: string;
  text?: string;
  titleTruncated?: boolean;
}
