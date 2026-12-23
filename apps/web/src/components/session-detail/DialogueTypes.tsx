import { useMemo } from "react";
import type { HistoryPage } from "../../types/api.ts";
import { dialogueTypes, notificationTypes } from "../../lib/dialogue-types.ts";
import { absent } from "./ProtocolFields.tsx";

type Props = {
  detail: HistoryPage;
  loading: boolean;
  pageError?: string;
  cancelled?: boolean;
};
function pending({ detail, loading, pageError, cancelled }: Props) {
  if (pageError) return "查询失败，无法确认";
  if (loading) return "正在加载，待确认";
  if (cancelled) return "已取消读取，待确认";
  if (detail.nextCursor) return "尚未读完，待确认";
  if (!detail.localHistory) return "本地补充已关闭，无法确认";
  if (detail.localHistory.status !== "complete")
    return detail.localHistory.reason + "，无法确认";
  return "";
}
function TypeList({
  group,
  status,
}: {
  group: ReturnType<typeof dialogueTypes>["focus"];
  status: string;
}) {
  const { names, counts, title } = group;
  const entries = [...counts];
  const focus = title === "重点内容";
  const missing = focus ? "历史中未见，无法确认" : absent;
  return (
    <section>
      <h3>{title}</h3>
      <dl>
        {[
          ...entries.filter(([, n]) => n),
          ...entries.filter(([, n]) => !n),
        ].map(([key, n]) => (
          <div key={key} data-dialogue-type={key} data-count={n}>
            <dt>
              {Object.hasOwn(names, key) ? names[key] : "扩展类型"}{" "}
              {!focus && names[key] !== key && <code>{key}</code>}
            </dt>
            <dd>{n ? n + " 项" : status || missing}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
export function DialogueTypes(props: Props) {
  const { turns, localHistory } = props.detail;
  const { groups, focus, local } = useMemo(
    () => dialogueTypes(turns, localHistory?.records),
    [turns, localHistory],
  );
  const status = pending(props);
  const count = [...groups[0].counts.values()].filter(Boolean).length;
  return (
    <details className="dialogue-types">
      <summary>
        对话类型 · 已见 {count} 类历史条目 · {status || "已读完"}
      </summary>
      <p>
        统计当前会话的全部已读轮次，不受搜索和筛选影响。缺失提示仅指可回放的历史记录。
      </p>
      <TypeList group={focus} status={status || localHistory?.reason || ""} />
      {localHistory && (
        <TypeList
          group={local}
          status={status || localHistory.reason || "未见补充记录，无法确认"}
        />
      )}
      <details className="dialogue-limits">
        <summary>历史接口无法确认的内容</summary>
        <p>
          本地补充只展示已持久化并能确认所属线程的内容。无法由消息文本确认是否来自
          Codex 或 ChatGPT Desktop。
        </p>
        <p>
          Skills 和 MCP Server
          查询仅展示已记录的调用或结果。技能引用不代表查询，当前服务清单不能还原历史请求。
        </p>
        <p>
          原始通知 rawResponseItem/completed 的下列 ResponseItem
          类型没有对应的原始历史查询。即使存在同名历史条目，也不能据此还原原始事件。
        </p>
        <code>{notificationTypes.join(" · ")}</code>
      </details>
      {groups.map((group) => (
        <TypeList key={group.title} group={group} status={status} />
      ))}
    </details>
  );
}
