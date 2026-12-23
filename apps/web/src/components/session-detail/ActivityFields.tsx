import { useState } from "react";
import type { Activity } from "../../types/api.ts";
import { ProtocolFields } from "./ProtocolFields.tsx";

const names: Record<string, string> = {
  id: "活动 ID",
  type: "活动类型",
  startedAtMs: "开始时间（毫秒）",
  completedAtMs: "结束时间（毫秒）",
  durationMs: "耗时（毫秒）",
  clientId: "客户端 ID",
  status: "状态",
  model: "模型",
  reasoningEffort: "推理强度",
  moderation: "审核",
  phase: "消息阶段",
  memoryCitation: "记忆引用",
  delivery: "投递信息",
  questions: "问题",
  namespace: "命名空间",
  pluginId: "插件 ID",
  scriptPath: "脚本路径",
  processId: "进程 ID",
  source: "来源",
  commandActions: "命令操作",
  exitCode: "退出码",
  environmentId: "环境 ID",
  appContext: "应用上下文",
  mcpAppResourceUri: "资源 URI",
  mcpAppUi: "应用界面",
  readOnlyHint: "只读提示",
  result: "结果",
  error: "错误",
  success: "成功",
  senderThreadId: "发送线程",
  receiverThreadIds: "接收线程",
  prompt: "提示",
  agentsStates: "代理状态",
  query: "查询",
  action: "操作",
  results: "搜索结果",
  savedPath: "保存路径",
  inputImages: "输入图片",
  transparentBackground: "透明背景",
  imageMetadata: "图片元数据",
  failure: "失败原因",
  generationId: "生成 ID",
  revisedPrompt: "修订提示",
  tool: "工具",
  command: "命令",
  cwd: "工作目录",
  arguments: "参数",
  contentItems: "输出项",
  aggregatedOutput: "命令输出",
  content: "内容",
  text: "正文",
  summary: "摘要",
  output: "输出",
  changes: "改动",
  agentPath: "代理路径",
  agentThreadId: "代理线程",
  kind: "类别",
  fragments: "片段",
  review: "审查",
  path: "路径",
  server: "服务",
  name: "名称",
};
const optional: Record<string, string[]> = {
  mcpToolCall: ["mcpAppResourceUri"],
  imageGeneration: [
    "transparentBackground",
    "savedPath",
    "inputImages",
    "imageMetadata",
  ],
};
export function ActivityFields({ item }: { item: Activity }) {
  const [open, setOpen] = useState(false);
  const keys = [
    "id",
    "type",
    "startedAtMs",
    "completedAtMs",
    ...Object.keys(item),
    ...(Object.hasOwn(optional, item.type) ? optional[item.type] : []),
  ];
  return (
    <details
      className="activity-fields"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>活动详情</summary>
      {open && (
        <ProtocolFields
          data={item}
          labels={Object.fromEntries(
            keys.map((k) => [k, Object.hasOwn(names, k) ? names[k] : k]),
          )}
        />
      )}
    </details>
  );
}
