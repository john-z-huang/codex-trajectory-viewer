import type { SessionMetadataDto } from "../../types/api.ts";
import type { OpenSession } from "../../types/session.ts";
import type { TimelineProps } from "../timeline/index.ts";
import type { ChildTask, TaskNode } from "../../lib/session-tree/types.ts";
export type {
  ChildTask,
  TaskNode,
  TaskTurn,
  TaskTreeModel,
} from "../../lib/session-tree/types.ts";

export interface TreeSelection {
  sessionId: string;
  instanceId: string;
  sessionTitle: string;
  revision?: string | number;
  supplementRevision?: string;
  path: readonly string[];
  node: TaskNode;
}
export interface TreeSessionProps {
  detail: SessionMetadataDto;
  rollout: TimelineProps["rollout"];
  active: boolean;
  expandAll?: boolean;
  onToggleReading?(): void;
  ancestors: readonly string[];
  instanceId: string;
  run?: ChildTask;
  onOpenSession?: OpenSession;
  lineLimit?: number;
  path: readonly string[];
  selection: TreeSelection | null;
  onSelect(selection: TreeSelection | null, trigger?: HTMLButtonElement): void;
}
