import type { ContentPart } from "../../types/timeline.ts";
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
