import { SessionHeader, AgentContext } from "./SessionHeader.tsx";
import { SubagentList } from "./SubagentList.tsx";
import { DetailSources } from "./DetailSources.tsx";
import type { SessionDetailProps } from "./detail-model.ts";
export type { SessionDetailProps } from "./detail-model.ts";
export function SessionDetail(props: SessionDetailProps) {
  return (
    <>
      <SessionHeader
        detail={props.detail}
        rollout={props.rollout}
        timeline={props.timeline}
      />
      <AgentContext detail={props.detail} />
      <SubagentList detail={props.detail} onOpenSession={props.onOpenSession} />
      <DetailSources {...props} />
    </>
  );
}
