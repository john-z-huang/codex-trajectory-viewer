import type { LogFilters } from "../types.ts";
import { EMPTY_FILTERS, type PanelModel } from "./useFilePanel.ts";
function SelectFilter({
  model,
  name,
  label,
  values,
}: {
  model: PanelModel;
  name: keyof LogFilters;
  label: string;
  values: string[];
}) {
  return (
    <label>
      {label}
      <select
        value={model.draft[name]}
        onChange={(event) => model.field(name, event.target.value)}
      >
        <option value="">全部{label}</option>
        {values.map((value) => (
          <option key={value}>{value}</option>
        ))}
      </select>
    </label>
  );
}
function TextFilter({
  model,
  name,
  label,
  placeholder,
}: {
  model: PanelModel;
  name: keyof LogFilters;
  label: string;
  placeholder?: string;
}) {
  return (
    <label className={name === "q" ? "query-field" : undefined}>
      {label}
      <input
        value={model.draft[name]}
        maxLength={256}
        onChange={(event) => model.field(name, event.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}
export function PanelFilters({ model }: { model: PanelModel }) {
  return (
    <form
      className="filters"
      onSubmit={(event) => {
        event.preventDefault();
        model.apply({ ...model.draft });
      }}
    >
      <SelectFilter
        model={model}
        name="level"
        label="级别"
        values={["debug", "info", "warn", "error"]}
      />
      <SelectFilter
        model={model}
        name="source"
        label="来源"
        values={["server", "http", "browser"]}
      />
      <TextFilter
        model={model}
        name="q"
        label="文本或事件"
        placeholder="区分大小写的原文字面查找"
      />
      <TextFilter model={model} name="operationId" label="操作 ID" />
      <TextFilter model={model} name="requestId" label="请求 ID" />
      <button type="submit">应用筛选</button>
      <button type="button" onClick={() => model.apply({ ...EMPTY_FILTERS })}>
        清空筛选
      </button>
    </form>
  );
}
