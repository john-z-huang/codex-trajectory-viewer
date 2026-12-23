import { createContext, useContext, useState, type ReactNode } from "react";
export const LocalSearch = createContext("");
export function useSearchMatch(value: unknown) {
  const query = useContext(LocalSearch);
  return !!query && !!JSON.stringify(value)?.toLowerCase().includes(query);
}
import { isRecord } from "../../lib/json-fields.ts";
import {
  structured,
  stringValue,
  type Fields,
} from "../../lib/local-presentation.ts";

const labels = new Map(
  Object.entries({
    name: "名称",
    role: "角色",
    type: "类型",
    status: "状态",
    description: "说明",
    query: "查询",
    text: "正文",
    message: "消息",
    summary: "摘要",
    content: "内容",
    input: "输入",
    output: "输出",
    result: "结果",
    arguments: "参数",
    tools: "工具",
    skills: "技能",
    host_skills: "宿主技能",
    top_level_tools: "顶层工具",
    server: "服务",
    namespace: "命名空间",
    parameters: "参数定义",
    properties: "字段",
    required: "必填项",
    items: "元素",
    cwd: "工作目录",
    runtime_workspace_roots: "工作区根目录",
    shell: "终端",
    model: "模型",
    model_provider: "模型提供方",
    model_provider_id: "模型提供方",
    reasoning_effort: "推理强度",
    effort: "推理强度",
    reasoning_summary: "推理摘要",
    personality: "风格",
    service_tier: "服务等级",
    approval_policy: "审批策略",
    approvals_reviewer: "审批方",
    permission_profile: "权限配置",
    sandbox_policy: "沙箱策略",
    permissions: "权限",
    collaboration_mode: "协作模式",
    collaboration_mode_kind: "协作模式",
    multi_agent_mode: "多代理模式",
    multi_agent_usage_hint: "多代理提示",
    environments: "环境",
    agents_md: "项目指令",
    additional_context: "附加上下文",
    managed_developer_instructions: "托管开发者指令",
    model_catalog: "模型目录",
    model_catalog_change: "模型目录变更",
    context_window_guidance: "上下文窗口提示",
    persistent_mode: "持久模式",
    realtime: "实时模式",
    command_sessions: "命令会话",
    apps_instructions: "应用指令",
    plugins_instructions: "插件指令",
    environments_instructions: "环境指令",
    git_attribution: "Git 归属",
    base_instructions: "基础指令",
    developer_instructions: "开发者指令",
    instructions: "指令",
    cli_version: "CLI 版本",
    source: "来源",
    originator: "客户端",
    history_mode: "历史模式",
    git: "Git 信息",
    branch: "分支",
    repository_url: "仓库地址",
    commit_hash: "提交",
    started_at: "开始时间",
    completed_at: "结束时间",
    duration_ms: "耗时（ms）",
    time_to_first_token_ms: "首个 Token（ms）",
    model_context_window: "上下文窗口",
    last_agent_message: "最终回复",
    call_id: "调用 ID",
    turn_id: "轮次 ID",
    turn_attribution: "轮次归属",
    thread_id: "线程 ID",
    root_turn_id: "根轮次 ID",
    replacement_history: "替换历史",
    retained_context: "保留上下文",
    resume_metadata: "恢复信息",
    rate_limits: "速率限制",
    error: "错误",
    exit_code: "退出码",
    command: "命令",
    path: "路径",
    enabled: "已启用",
    mode: "模式",
    provenance: "来源依据",
    version: "版本",
    window_number: "窗口序号",
    encrypted_content: "加密内容",
  }),
);
export function fieldTitle(k: string) {
  return labels.get(k) ?? k;
}
export function Disclosure({
  title,
  children,
  match = false,
}: {
  title: ReactNode;
  children: ReactNode;
  match?: boolean;
}) {
  const [opened, setOpened] = useState(false);
  return (
    <details
      open={match}
      className="local-fold"
      onToggle={(e) => setOpened(e.currentTarget.open)}
    >
      <summary>{title}</summary>
      {(opened || match) && children}
    </details>
  );
}
function scalar(value: unknown) {
  if (value === null) return "未设置";
  if (value === "") return "空字符串";
  if (typeof value === "boolean") return value ? "是" : "否";
  return String(value);
}
function EntryList({ values }: { values: unknown[] }) {
  return (
    <ol className="local-list">
      {values.map((v, i) => {
        const title = isRecord(v)
          ? stringValue(v.name) || stringValue(v.type)
          : "";
        return (
          <li key={i}>
            {title ? (
              <Disclosure title={title}>
                <Value value={v} />
              </Disclosure>
            ) : (
              <Value value={v} />
            )}
          </li>
        );
      })}
    </ol>
  );
}
export function Value({ value }: { value: unknown }) {
  if (Array.isArray(value))
    return value.length ? <EntryList values={value} /> : <>空列表</>;
  if (isRecord(value))
    return Object.keys(value).length ? (
      <LocalFields data={value} />
    ) : (
      <>空对象</>
    );
  return <span className="local-value">{scalar(value)}</span>;
}
function fieldSize(value: unknown) {
  if (Array.isArray(value)) return value.length;
  return isRecord(value) ? Object.keys(value).length : 0;
}
function displayField(name: string, value: unknown) {
  if (
    (name === "started_at" || name === "completed_at") &&
    typeof value === "number"
  ) {
    const date = new Date(value * 1000);
    if (!Number.isNaN(date.getTime()))
      return date.toLocaleString("zh-CN", { hour12: false });
  }
  if (
    [
      "arguments",
      "output",
      "result",
      "parameters",
      "state",
      "metadata",
      "structuredContent",
    ].includes(name)
  )
    return structured(value);
  return value;
}
function Field({ name, value: raw }: { name: string; value: unknown }) {
  const value = displayField(name, raw);
  const title = fieldTitle(name);
  const size = fieldSize(value);
  const match = useSearchMatch([name, value]);
  if (
    size ||
    name === "encrypted_content" ||
    (typeof value === "string" && value.length > 450)
  )
    return (
      <div className="local-wide">
        <Disclosure
          match={match}
          title={
            title +
            " · " +
            (size ? size + " 项" : String(value).length + " 字符")
          }
        >
          <Value value={value} />
        </Disclosure>
      </div>
    );
  return (
    <dl className="local-pair">
      <dt>{title}</dt>
      <dd>
        <Value value={value} />
      </dd>
    </dl>
  );
}
export function LocalFields({ data }: { data: Fields }) {
  return (
    <div className="local-fields">
      {Object.entries(data).map(([name, value]) => (
        <Field key={name} name={name} value={value} />
      ))}
    </div>
  );
}
