import React from "react";
import { formatBytes } from "../api.ts";
import type { WorkspaceModel } from "./useWorkspace.ts";
function FileList({ model }: { model: WorkspaceModel }) {
  return (
    <nav aria-label="日志文件" className="file-list">
      {model.visible.map((file, index) => (
        <React.Fragment key={file.id}>
          {(index === 0 || model.visible[index - 1].date !== file.date) && (
            <h2 className="date-heading">{file.date}</h2>
          )}
          <button
            className={
              "file-item " + (model.activeId === file.id ? "selected" : "")
            }
            onClick={() => model.open(file)}
            title={file.name}
            aria-current={model.activeId === file.id ? "page" : undefined}
          >
            <span className="file-source">
              {file.source}
              <small>
                #{file.segment} · {formatBytes(file.size)}
              </small>
            </span>
            <code>{file.instanceId}</code>
          </button>
        </React.Fragment>
      ))}
    </nav>
  );
}
function ListFilters({ model }: { model: WorkspaceModel }) {
  return (
    <>
      <label>
        查找文件
        <input
          type="search"
          value={model.query}
          onChange={(event) => model.setQuery(event.target.value)}
          placeholder="日期、来源或实例 ID"
        />
      </label>
      <div className="sidebar-selects">
        <label>
          日期
          <select
            value={model.date}
            onChange={(event) => model.setDate(event.target.value)}
          >
            <option value="">全部日期</option>
            {model.dates.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
        <label>
          文件来源
          <select
            value={model.source}
            onChange={(event) => model.setSource(event.target.value)}
          >
            <option value="">全部来源</option>
            {["server", "http", "browser"].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </label>
      </div>
    </>
  );
}
function EmptyList({ model }: { model: WorkspaceModel }) {
  return (
    <>
      {!model.loading && !model.files.length && !model.error && (
        <p className="empty">
          尚无日志文件。启动轨迹查看器产生日志后，点击刷新。
        </p>
      )}
      {!model.loading && model.files.length > 0 && !model.filtered.length && (
        <p className="empty">没有匹配的文件。</p>
      )}
    </>
  );
}
export function Sidebar({ model }: { model: WorkspaceModel }) {
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-mark">≋</span>
        <div>
          <h1>Codex 日志查看器</h1>
          <p>本机诊断 · 只读浏览</p>
        </div>
      </div>
      <button
        className="primary refresh"
        disabled={model.loading}
        onClick={() => {
          void model.loadFiles();
          model.setRefreshKey((value) => value + 1);
        }}
      >
        {model.loading ? "刷新中…" : "刷新日志"}
      </button>
      <ListFilters model={model} />
      <p className="file-count">
        {model.filtered.length} 个文件
        {model.filtered.length > 500 && "，仅显示前 500 个，请筛选"}
      </p>
      {model.error && (
        <p className="error" role="alert">
          {model.error}
        </p>
      )}
      {model.warnings > 0 && (
        <p className="notice">
          {model.warnings} 个目录或文件无法读取或不符合安全要求。
        </p>
      )}
      <FileList model={model} />
      <EmptyList model={model} />
      <p className="local-note">仅连接本机日志服务。手动刷新获取新增记录。</p>
    </aside>
  );
}
