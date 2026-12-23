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
  return "";
}
function coverage(history: HistoryPage["localHistory"]) {
  if (!history) return "本地补充已关闭";
  if (history.status === "complete") return "本地补充已读取";
  return history.status === "partial" ? "本地补充部分可用" : "本地补充不可用";
}
function TypeList({
  group,
  status,
  source,
}: {
  group: ReturnType<typeof dialogueTypes>["focus"];
  status: string;
  source: string;
}) {
  const { names, counts, title } = group;
  const entries = [...counts];
  const focus = title === "重点内容";
  const missing = status || absent;
  return (
    <section>
      <h3>
        {title} <small>{source}</small>
      </h3>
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
            <dd>{n ? n + " 项" : missing}</dd>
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
  const official = status ? "App Server · 已读部分" : "App Server · 已读完";
  const localScope = coverage(localHistory);
  const unknown = status ? "待确认" : "无法确认";
  const count = [...groups[0].counts.values()].filter(Boolean).length;
  return (
    <details className="dialogue-types">
      <summary>
        对话类型 · 已见 {count} 类历史条目 · App Server {status || "已读完"}
      </summary>
      <p>
        统计当前会话的全部已读轮次，不受搜索和筛选影响。缺失提示仅指可回放的历史记录。
      </p>
      <TypeList
        group={focus}
        source={official + " · " + localScope}
        status={unknown}
      />
      {localHistory && (
        <TypeList
          group={local}
          source={localScope + (status ? " · 已读部分" : "")}
          status={unknown}
        />
      )}
      <DialogueLimits />
      {groups.map((group) => (
        <TypeList
          key={group.title}
          group={group}
          source={official}
          status={status ? "待确认" : ""}
        />
      ))}
    </details>
  );
}

function DialogueLimits() {
  return (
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
  );
}
