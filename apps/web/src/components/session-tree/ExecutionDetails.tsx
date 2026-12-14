import type { TaskNode, TaskTurn } from "./types.ts";

export function NativeEvidence({ node }: { node: TaskNode }) {
  const fields = [
    ["线程", node.nativeThreadRef?.nativeId],
    ["轮次", node.nativeTurnRef?.nativeId],
    ["条目", node.nativeItemRefs.map((r) => r.nativeId).join(" · ")],
    ["调用", node.callIds.join(" · ")],
  ].filter(([, value]) => value);
  return (
    <>
      {!!fields.length && (
        <dl className="task-native-refs">
          {fields.map(([key, value]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>
                <code>{value}</code>
              </dd>
            </div>
          ))}
        </dl>
      )}
      {node.inference && (
        <p className="task-tree-inference">
          根据轮次终态推断 · {node.inference.status}（
          {node.inference.basis
            .map((e) =>
              e.source === "jsonl"
                ? "JSONL L" + e.locator.position
                : "SQLite #" + e.locator.position,
            )
            .join("、")}
          ）
        </p>
      )}
      {node.replayed && (
        <p>已合并 {node.replayed} 次重复的最终答复，原始记录均保留。</p>
      )}
    </>
  );
}

export function TurnUsage({ turn }: { turn: TaskTurn }) {
  const usage = turn.usage;
  if (!usage) return null;
  return (
    <details className="task-tree-usage">
      <summary>
        {usage.total == null
          ? "Token 总量待确认"
          : usage.total.toLocaleString("zh-CN") + " Token"}{" "}
        · {usage.samples} 个有效样本
      </summary>
      <p>
        输入 {usage.input ?? "未知"}（含缓存 {usage.cachedInput ?? "未知"}） ·
        输出 {usage.output ?? "未知"}（含推理 {usage.reasoning ?? "未知"}）
      </p>
      <p>
        快照差值 {usage.inferred} · 重复 {usage.duplicates} · 未计入{" "}
        {usage.unknown}
      </p>
      {usage.warnings.map((w) => (
        <p key={w}>{w}</p>
      ))}
    </details>
  );
}
