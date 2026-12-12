import type { SessionMetadataDto, SubagentDto } from "../../types/api.ts";
import type { TimelineProps } from "../timeline/index.ts";
import type { SessionEvidenceEvent } from "../session-evidence/index.ts";
import type {
  LogicalActivity,
  LogicalTurn,
  ChildRunScope,
} from "../../lib/trajectory/index.ts";

export interface TaskNode {
  activity?: LogicalActivity;
  id: string;
  kind: "request" | "reasoning" | "tool" | "activity" | "answer" | "context";
  title: string;
  preview: string;
  events: SessionEvidenceEvent[];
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
  nodes: TaskNode[];
}
export interface ChildTask {
  id: string;
  link: SubagentDto;
  label: string;
  turnKey: string | null;
  nodeId: string | null;
  events: SessionEvidenceEvent[];
  scope: ChildRunScope;
}
export interface TaskTreeModel {
  turns: TaskTurn[];
  children: ChildTask[];
  context: TaskNode[];
  notice?: string;
}
export interface TreeSelection {
  sessionId: string;
  instanceId: string;
  sessionTitle: string;
  revision?: string | number;
  path: readonly string[];
  node: TaskNode;
}
export interface TreeSessionProps {
  detail: SessionMetadataDto;
  rollout: TimelineProps["rollout"];
  active: boolean;
  tabId?: string;
  expandAll?: boolean;
  ancestors: readonly string[];
  instanceId: string;
  run?: ChildTask;
  path: readonly string[];
  selection: TreeSelection | null;
  onSelect(selection: TreeSelection | null): void;
}
