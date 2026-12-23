import type { HistoryPage } from "../../types/api.ts";
import { pretty } from "../../lib/history.ts";
import { absent, ProtocolFields } from "./ProtocolFields.tsx";

const threadFields = {
  id: "线程 ID",
  sessionId: "会话 ID",
  name: "名称",
  preview: "预览",
  status: "线程状态",
  historyMode: "历史模式",
  ephemeral: "临时会话",
  createdAt: "创建时间（秒）",
  updatedAt: "更新时间（秒）",
  recencyAt: "最近活动（秒）",
  projectId: "项目 ID",
  cwd: "工作目录",
  path: "历史路径",
  section: "分区",
  sectionEnteredAt: "进入分区（秒）",
  gitInfo: "Git 信息",
  modelProvider: "模型提供方",
  model: "模型",
  reasoningEffort: "推理强度",
  cliVersion: "CLI 版本",
  originator: "发起方",
  source: "会话来源",
  threadSource: "线程来源",
  parentThreadId: "父线程 ID",
  forkedFromId: "分支来源 ID",
  agentNickname: "代理昵称",
  agentRole: "代理角色",
};
const goalFields = {
  threadId: "所属线程",
  objective: "目标内容",
  status: "目标状态",
  tokenBudget: "Token 预算",
  tokensUsed: "已用 Token",
  timeUsedSeconds: "已用时间（秒）",
  createdAt: "创建时间（秒）",
  updatedAt: "更新时间（秒）",
};
const attachmentFields = {
  id: "附件 ID",
  attachmentType: "附件类型",
  identityKey: "标识键",
  createdAt: "创建时间（秒）",
  payload: "附件内容",
};
export function SessionInfo({ detail }: { detail: HistoryPage }) {
  const { thread, goal, attachments, itemsRevision } = detail;
  return (
    <div className="session-info">
      <details>
        <summary>线程信息</summary>
        <ProtocolFields
          data={{ ...thread, itemsRevision }}
          labels={{ ...threadFields, itemsRevision: "历史修订" }}
        />
        <details>
          <summary>原始线程 JSON</summary>
          <pre>{pretty(thread)}</pre>
        </details>
      </details>
      <GoalInfo goal={goal} />
      <details>
        <summary>
          会话附件 ·{" "}
          {attachments === undefined
            ? "附件查询失败或不可用"
            : attachments.length || absent}
        </summary>
        {attachments?.map((a) => (
          <ProtocolFields key={a.id} data={a} labels={attachmentFields} />
        ))}
        {!!attachments?.length && (
          <details>
            <summary>附件 JSON</summary>
            <pre>{pretty(attachments)}</pre>
          </details>
        )}
      </details>
    </div>
  );
}
function GoalInfo({ goal }: { goal: HistoryPage["goal"] }) {
  const title =
    goal === undefined ? "目标查询失败或不可用" : (goal?.objective ?? absent);
  return (
    <details>
      <summary>会话目标 · {title}</summary>
      {goal && (
        <>
          <ProtocolFields data={goal} labels={goalFields} />
          <details>
            <summary>目标 JSON</summary>
            <pre>{pretty(goal)}</pre>
          </details>
        </>
      )}
    </details>
  );
}
