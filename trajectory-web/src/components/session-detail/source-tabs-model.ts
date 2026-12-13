import type { ReactNode } from "react";
export type SessionSource = "jsonl" | "sqlite" | "tree" | "aggregate";
export type SourceContent = ReactNode | ((active: boolean) => ReactNode);

export interface SessionSourceTabsProps {
  active?: boolean;
  tabId?: string;
  jsonl: SourceContent;
  sqlite: SourceContent;
  tree?: SourceContent;
  aggregate?: SourceContent;
  destination?: import("../../types/session.ts").SessionDestination;
}

export const SOURCES = [
  { id: "jsonl", label: "JSONL 轨迹" },
  { id: "sqlite", label: "SQLite 历史" },
  { id: "tree", label: "会话树" },
  { id: "aggregate", label: "聚合轨迹" },
] as const;
