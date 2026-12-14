import { toolOutputParts } from "../markdown-content.ts";
import { isPresent, property } from "../json-fields.ts";
import type { ContentPart, ProjectionField } from "../../types/timeline.ts";
import {
  pushField,
  plainBlock,
  textBlocks,
  userContentBlocks,
  toolResultBlocks,
} from "./fields.ts";
function projectUserMessage(payload: unknown): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  blocks.push(...userContentBlocks(property(payload, "content")));
  return blocks;
}
function projectAgentMessage(
  payload: unknown,
  fields: ProjectionField[],
): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  pushField(fields, property(payload, "phase"), { label: "阶段" });
  blocks.push(...textBlocks("回复正文", property(payload, "text"), "markdown"));
  return blocks;
}
function projectReasoning(payload: unknown): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  blocks.push(...textBlocks("摘要", property(payload, "summary")));
  blocks.push(...textBlocks("内容", property(payload, "content")));
  return blocks;
}
function projectCommandExecution(
  payload: unknown,
  fields: ProjectionField[],
): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  pushField(fields, property(payload, "status"), { label: "状态" });
  pushField(fields, property(payload, "exitCode"), { label: "退出码" });
  pushField(
    fields,
    property(payload, "durationMs") == null
      ? null
      : `${property(payload, "durationMs")} ms`,
    { label: "耗时" },
  );
  blocks.push(plainBlock("命令", property(payload, "command")));
  blocks.push(plainBlock("工作目录", property(payload, "cwd")));
  blocks.push(plainBlock("命令输出", property(payload, "aggregatedOutput")));
  return blocks;
}
function projectFileChange(
  payload: unknown,
  fields: ProjectionField[],
): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  pushField(fields, property(payload, "status"), { label: "状态" });
  const changeValue = property(payload, "changes");
  const changes = Array.isArray(changeValue) ? changeValue : [];
  blocks.push(
    ...changes.flatMap((change: unknown, index: number) => {
      const path =
        property(change, "path") ??
        property(change, "filePath") ??
        `变更 ${index + 1}`;
      const parts: (ContentPart | null)[] = [];
      const label = `文件：${String(path)}`;
      if (property(change, "diff") != null)
        parts.push(plainBlock(label, property(change, "diff")));
      else parts.push(plainBlock(label, change));
      return parts.filter(isPresent);
    }),
  );
  if (!changes.length)
    blocks.push(
      plainBlock(
        "变更",
        property(payload, "changes") ?? property(payload, "diff"),
      ),
    );
  return blocks;
}
function projectMcpToolCall(
  payload: unknown,
  fields: ProjectionField[],
): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  pushField(fields, property(payload, "server"), { label: "服务" });
  pushField(fields, property(payload, "tool"), { label: "工具" });
  pushField(
    fields,
    property(payload, "status") ?? (property(payload, "error") ? "失败" : null),
    { label: "状态" },
  );
  blocks.push(plainBlock("参数", property(payload, "arguments")));
  if (property(payload, "result") != null)
    blocks.push(...toolResultBlocks("工具结果", property(payload, "result")));
  blocks.push(plainBlock("错误", property(payload, "error")));
  return blocks;
}
function projectDynamicToolCall(
  payload: unknown,
  fields: ProjectionField[],
): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  pushField(fields, property(payload, "tool") ?? property(payload, "name"), {
    label: "工具",
  });
  pushField(fields, property(payload, "status"), { label: "状态" });
  blocks.push(plainBlock("参数", property(payload, "arguments")));
  if (Array.isArray(property(payload, "contentItems"))) {
    blocks.push(
      ...toolResultBlocks("工具结果", {
        content: property(payload, "contentItems"),
      }),
    );
  } else {
    blocks.push(plainBlock("工具结果", property(payload, "contentItems")));
  }
  return blocks;
}
function projectFunctionCallOutput(payload: unknown): (ContentPart | null)[] {
  const blocks: (ContentPart | null)[] = [];
  blocks.push(
    ...toolOutputParts(property(payload, "output")).map((part, index) => ({
      label: index ? `工具结果 ${index + 1}` : "工具结果",
      kind: part.kind === "markdown" ? "markdown" : "plain",
      text: part.text,
    })),
  );
  return blocks;
}
export function itemContent(
  type: string,
  payload: unknown,
  fields: ProjectionField[],
): (ContentPart | null)[] {
  switch (type) {
    case "userMessage":
      return projectUserMessage(payload);
    case "agentMessage":
      return projectAgentMessage(payload, fields);
    case "reasoning":
      return projectReasoning(payload);
    case "commandExecution":
      return projectCommandExecution(payload, fields);
    case "fileChange":
      return projectFileChange(payload, fields);
    case "mcpToolCall":
      return projectMcpToolCall(payload, fields);
    case "dynamicToolCall":
      return projectDynamicToolCall(payload, fields);
    case "functionCallOutput":
      return projectFunctionCallOutput(payload);
    default:
      return [
        {
          label: "内容状态",
          kind: "plain",
          text: `尚不支持“${type}”类型；可打开原始行查看全部字段。`,
        },
      ];
  }
}
