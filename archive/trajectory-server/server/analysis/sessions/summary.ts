/**
 * 将已发现会话压缩为保留完整身份路径的摘要。
 */
import { boundedText } from "../protocol.js";
import type { SessionSummary } from "../../types.js";
export interface Summary {
  sessionRef: string;
  sessionId: string;
  title: string;
  preview: string;
  cwd: string;
  archived: boolean;
  timestamp: string;
  agent: SessionSummary["agent"];
}

/**
 * 生成面向客户端的受限会话摘要。
 */
export function summary(session: SessionSummary): Summary {
  const agent = session.agent;
  return {
    sessionRef: session.id,
    sessionId: session.sessionId,
    title: boundedText(session.title),
    preview: boundedText(session.preview),
    cwd: session.cwd,
    archived: session.archived,
    timestamp: session.timestamp,
    agent: agent
      ? {
          ...agent,
          agentPath: boundedText(agent.agentPath) || null,
          nickname: boundedText(agent.nickname) || null,
          role: boundedText(agent.role) || null,
        }
      : null,
  };
}
