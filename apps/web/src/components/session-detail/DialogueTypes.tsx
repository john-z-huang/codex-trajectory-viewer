import { useMemo } from "react";
import type { HistoryPage } from "../../types/api.ts";
import { dialogueTypes } from "../../lib/dialogue-types.ts";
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
type Group = ReturnType<typeof dialogueTypes>["focus"];
function emptyValue(group: Group, key: string, props: Props) {
  if (props.pageError) return "读取失败";
  if (pending(props)) return "待确认";
  if (group.source === "official") return absent;
  const local = props.detail.localHistory;
  if (!local) return "本地补充已关闭";
  if (local.status === "unavailable") return "本地读取失败";
  if (local.status !== "complete") return "仅部分可读，待确认";
  if (group.source === "local") return "本地历史中未发现该类型记录";
  return emptyFocus(key);
}
function emptyFocus(key: string) {
  if (key === "skillCatalog" || key === "mcpCatalog") return "未发现注入清单";
  return key === "skills" || key === "mcp"
    ? "未发现相关查询记录"
    : "未发现相关记录";
}
function TypeList({
  group,
  props,
  source,
}: {
  group: Group;
  props: Props;
  source: string;
}) {
  const { names, counts, title } = group;
  const entries = [...counts];
  const focus = group.source === "focus";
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
          <div
            key={key}
            data-source={group.source}
            data-dialogue-type={key}
            data-count={n}
          >
            <dt>
              {Object.hasOwn(names, key) ? names[key] : <code>{key}</code>}{" "}
              {!focus && Object.hasOwn(names, key) && names[key] !== key && (
                <code>{key}</code>
              )}
            </dt>
            <dd>{n ? n + " 项" : emptyValue(group, key, props)}</dd>
            {group.related.has(key) && <small>{group.related.get(key)}</small>}
          </div>
        ))}
      </dl>
    </section>
  );
}
export function DialogueTypes(props: Props) {
  const { turns, localHistory } = props.detail;
  const { groups, focus, local, nested } = useMemo(
    () => dialogueTypes(turns, localHistory?.records),
    [turns, localHistory],
  );
  const status = pending(props);
  const official = status ? "App Server · 已读部分" : "App Server · 已读完";
  const localScope = coverage(localHistory);
  const scope = localScope + (status ? " · 已读部分" : "");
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
        props={props}
      />
      {nested.counts.size > 0 && (
        <TypeList
          group={nested}
          source={"item_completed · " + scope}
          props={props}
        />
      )}
      {localHistory && (
        <TypeList group={local} source={"JSONL · " + scope} props={props} />
      )}
      <DialogueLimits />
      {groups.map((group) => (
        <TypeList
          key={group.title}
          group={group}
          source={official}
          props={props}
        />
      ))}
    </details>
  );
}

function DialogueLimits() {
  return (
    <details className="dialogue-limits">
      <summary>查询范围 · 未支持与无法回查的内容</summary>
      <dl>
        <div>
          <dt>SQLite 额外对话查询</dt>
          <dd>暂未支持该类型查询</dd>
        </div>
        <div>
          <dt>完整原始通知流 rawResponseItem/completed</dt>
          <dd>历史接口未提供该内容</dd>
        </div>
        <div>
          <dt>注入指令来源（Codex 或 ChatGPT Desktop）</dt>
          <dd>无法从消息正文判定</dd>
        </div>
      </dl>
      <p>
        SQLite 仅在缺少文件路径时用于定位
        JSONL。本地补充按记录的事件名统计，完成事件内的条目单列，不计入同名原始记录。
      </p>
      <p>
        Skills 和 MCP
        注入清单按包含清单的消息计数，反映会话当时收到的声明。查询与服务发现仅识别已记录的方法。技能引用和普通工具调用不代表查询，未发现记录也不能证明查询从未发生。
      </p>
    </details>
  );
}
