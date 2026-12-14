import type { PanelModel } from "./useFilePanel.ts";
function pageStatus(model: PanelModel): string {
  if (model.loading) return "读取中…";
  if (model.data)
    return (
      "匹配 " +
      model.data.matchedLines +
      " / 共 " +
      model.data.totalLines +
      " 行"
    );
  return "尚未读取";
}
export function PanelPagination({ model }: { model: PanelModel }) {
  return (
    <div className="page-bar">
      <span role="status">{pageStatus(model)}</span>
      <button
        disabled={model.loading || !model.data}
        onClick={() => model.navigate({ afterLine: 0 })}
      >
        首页
      </button>
      <button
        disabled={model.loading || !model.history.length}
        onClick={model.previous}
      >
        上一页
      </button>
      <button
        disabled={model.loading || !model.data?.hasMore}
        onClick={() => {
          if (model.data)
            model.navigate({ afterLine: model.data.nextAfterLine });
        }}
      >
        下一页
      </button>
      <button
        disabled={model.loading || !model.data}
        onClick={() => model.navigate({ line: "last" })}
      >
        末页
      </button>
      <JumpToLine model={model} />
    </div>
  );
}

function JumpToLine({ model }: { model: PanelModel }) {
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const line = Number(model.jump);
        if (Number.isSafeInteger(line) && line > 0) model.navigate({ line });
      }}
    >
      <label>
        原始行号
        <input
          type="number"
          min="1"
          step="1"
          value={model.jump}
          onChange={(event) => model.setJump(event.target.value)}
        />
      </label>
      <button disabled={model.loading}>跳转</button>
    </form>
  );
}
