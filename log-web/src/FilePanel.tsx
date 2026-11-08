import { useFilePanel } from "./file-panel/useFilePanel.ts";
import { PanelFilters } from "./file-panel/Filters.tsx";
import { PanelPagination } from "./file-panel/Pagination.tsx";
import { PanelHeading, PanelEntries } from "./file-panel/Content.tsx";
import type { FilePanelProps } from "./file-panel/model.ts";
export default function FilePanel(props: FilePanelProps) {
  const model = useFilePanel(props);
  return (
    <section
      id={"panel-" + props.file.id}
      role="tabpanel"
      aria-labelledby={"tab-" + props.file.id}
      hidden={!props.active}
      className="file-panel"
      aria-busy={model.loading}
    >
      <PanelHeading model={model} />
      <PanelFilters model={model} />
      <PanelPagination model={model} />
      {model.error && (
        <div role="alert" className="error">
          {model.error.status === 409
            ? "日志快照已变化，请刷新此文件。已显示内容仍保留。"
            : model.error.message}
        </div>
      )}
      <PanelEntries model={model} />
    </section>
  );
}
