import type { ReactNode } from "react";
export type SessionSource = "jsonl" | "sqlite" | "unified";
export type SourceContent = ReactNode | ((active: boolean) => ReactNode);

export interface SessionSourceTabsProps {
  active?: boolean;
  tabId?: string;
  jsonl: SourceContent;
  sqlite: SourceContent;
  unified?: SourceContent;
}

export const SOURCES = [
  { id: "jsonl", label: "JSONL 轨迹" },
  { id: "sqlite", label: "SQLite 历史" },
  { id: "unified", label: "整合时间线" },
] as const;
