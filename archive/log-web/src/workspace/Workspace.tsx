import FilePanel from "../FilePanel.tsx";
import type { WorkspaceModel } from "./useWorkspace.ts";
function WorkspaceTabs({ model }: { model: WorkspaceModel }) {
  return (
    <div role="tablist" aria-label="已打开日志" className="tabs">
      {model.tabs.map((file, index) => (
        <div
          className={"tab " + (model.activeId === file.id ? "active" : "")}
          key={file.id}
        >
          <button
            id={"tab-" + file.id}
            role="tab"
            aria-selected={model.activeId === file.id}
            aria-controls={"panel-" + file.id}
            tabIndex={model.activeId === file.id ? 0 : -1}
            onClick={() => model.dispatch({ type: "activate", id: file.id })}
            onKeyDown={(event) => model.tabKey(event, index)}
          >
            {file.source} · {file.date} · #{file.segment}
          </button>
          <button
            className="close-tab"
            aria-label={"关闭 " + file.name}
            onClick={() => model.close(file.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
export function Workspace({ model }: { model: WorkspaceModel }) {
  return (
    <main className="workspace">
      <div className="workspace-heading">
        <span>日志工作区</span>
        <span>{model.tabs.length} / 8 个文件</span>
      </div>
      <WorkspaceTabs model={model} />
      {model.tabNotice && (
        <p className="notice" role="status">
          {model.tabNotice}
        </p>
      )}
      {!model.tabs.length && (
        <div className="welcome">
          <span className="welcome-icon">≋</span>
          <h2>选择一个日志文件</h2>
          <p>按日期与来源浏览，使用操作 ID 或请求 ID 定位关联记录。</p>
          <p>支持原文、复制和下载；日志源始终只读。</p>
        </div>
      )}
      {model.tabs.map((file) => (
        <FilePanel
          key={file.id}
          file={file}
          active={model.activeId === file.id}
          refreshKey={model.refreshKey}
        />
      ))}
    </main>
  );
}
