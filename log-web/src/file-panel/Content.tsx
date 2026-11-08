import { downloadUrl } from "../api.ts";
import LogRecord from "../LogRecord.tsx";
import type { PanelModel } from "./useFilePanel.ts";
export function PanelHeading({ model }: { model: PanelModel }) {
  return (
    <div className="file-heading">
      <div>
        <h2>
          {model.file.source} · {model.file.date}
        </h2>
        <p className="filename">{model.file.name}</p>
      </div>
      <div className="heading-actions">
        <button onClick={model.reload} disabled={model.loading}>
          刷新此文件
        </button>
        {model.data && (
          <a
            className="button"
            href={downloadUrl(model.file.id, model.data.revision)}
            download
          >
            下载快照文件
          </a>
        )}
      </div>
    </div>
  );
}
export function PanelEntries({ model }: { model: PanelModel }) {
  const { data } = model;
  return (
    <div className="records">
      {data?.entries.map((entry) => (
        <LogRecord
          key={data.revision + ":" + entry.line}
          entry={entry}
          onCorrelate={(key, value) =>
            model.apply({ ...model.filters, [key]: value })
          }
        />
      ))}
      {data && !data.entries.length && (
        <p className="empty">没有匹配记录。可清空筛选、返回首页或手动刷新。</p>
      )}
    </div>
  );
}
