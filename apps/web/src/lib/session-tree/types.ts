import type { SubagentDto } from "../../types/api.ts";
import type {
  LogicalActivity,
  LogicalTurn,
  ChildRunScope,
  EvidenceEvent,
} from "../trajectory/index.ts";
import type { TokenSummary } from "../trajectory/analysis/token-usage.ts";

export type NativeRef = {
  driver: "codex";
  nativeId: string;
  strength: "strong";
};
export interface TaskNode {
  id: string;
  kind: "request" | "reasoning" | "tool" | "activity" | "answer" | "context";
  title: string;
  preview: string;
  activity?: LogicalActivity;
  events: EvidenceEvent[];
  ordinal: number;
  nativeThreadRef?: NativeRef;
  nativeTurnRef?: NativeRef;
  nativeItemRefs: NativeRef[];
  callIds: string[];
  inference?: LogicalActivity["inference"];
  replayed?: number;
  backgroundCommand?: boolean;
  children: ChildTask[];
}
export interface TaskTurn {
  model: LogicalTurn;
  boundary?: TaskNode;
  id: string;
  turnId: string | null;
  title: string;
  status: string;
  rootTurnId: string | null;
  parentTurnId: string | null;
  runId?: string;
  attemptId?: string;
  nodes: TaskNode[];
  usage?: TokenSummary;
  promptDropped: boolean;
}
export interface ChildTask {
  id: string;
  link: SubagentDto;
  label: string;
  turnKey: string | null;
  nodeId: string | null;
  events: EvidenceEvent[];
  scope: ChildRunScope;
}
export interface Attempt {
  id: string;
  turns: TaskTurn[];
}
export interface ExecutionRun {
  id: string;
  nativeId?: string;
  attempts: Attempt[];
}
export interface TaskTreeModel {
  turns: TaskTurn[];
  runs: ExecutionRun[];
  rolledBack: TaskTurn[];
  supplemental: TaskTurn[];
  children: ChildTask[];
  context: TaskNode[];
  warnings: string[];
  notice?: string;
}
