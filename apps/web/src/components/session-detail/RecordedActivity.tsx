import type { Activity } from "../../types/api.ts";
import { pretty, text } from "../../lib/history.ts";
import { ProtocolFields, fieldValue } from "./ProtocolFields.tsx";
import { property } from "../../lib/json-fields.ts";

const fields = new Map<string, Record<string, string>>([
  ["webSearch", { query: "搜索词", action: "搜索操作", results: "搜索结果" }],
  [
    "collabAgentToolCall",
    {
      tool: "协作操作",
      senderThreadId: "发起线程",
      receiverThreadIds: "接收线程",
      prompt: "指令",
      model: "模型",
      reasoningEffort: "推理强度",
      agentsStates: "代理状态",
    },
  ],
  ["imageView", { path: "图片路径" }],
  ["sleep", { durationMs: "等待时间（毫秒）" }],
  ["enteredReviewMode", { review: "进入审查" }],
  ["exitedReviewMode", { review: "退出审查" }],
]);
function ImageGeneration({ item }: { item: Activity }) {
  const names = {
    revisedPrompt: "修订提示",
    generationId: "生成 ID",
    failure: "失败原因",
    savedPath: "保存路径",
    inputImages: "输入图片",
    imageMetadata: "图片元数据",
    transparentBackground: "透明背景",
  };
  return (
    <>
      <ProtocolFields data={item} labels={names} />
      {"fileId" in item ? (
        <p>文件 ID · {fieldValue(item.fileId)}</p>
      ) : (
        <details>
          <summary>生成结果（纯文本）</summary>
          <pre>{fieldValue(item.result)}</pre>
        </details>
      )}
    </>
  );
}
export function RecordedActivity({ item }: { item: Activity }) {
  if (item.type === "hookPrompt" && Array.isArray(item.fragments))
    return (
      <>
        {item.fragments.map((fragment, index) => (
          <div key={index}>
            <strong>钩子指令 · {text(property(fragment, "hookRunId"))}</strong>
            <pre>{text(property(fragment, "text"))}</pre>
          </div>
        ))}
      </>
    );
  if (item.type === "contextCompaction") return <p>此处发生了上下文压缩。</p>;
  if (item.type === "imageGeneration") return <ImageGeneration item={item} />;
  const labels = fields.get(item.type);
  return labels ? (
    <ProtocolFields data={item} labels={labels} />
  ) : (
    <pre>{pretty(item)}</pre>
  );
}
