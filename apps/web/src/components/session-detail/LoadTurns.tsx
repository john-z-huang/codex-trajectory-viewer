import type { ViewProps } from "./SessionDetail.tsx";
export function LoadTurns({
  view,
  props: { detail, loading, cancel, loadMore },
}: ViewProps) {
  if (loading) return <button onClick={cancel}>取消读取</button>;
  if (!detail.nextCursor) return null;
  const { query, kind, turnId, scopeLink } = view;
  const searching = turnId ? "" : query.trim();
  const action = searching ? "在更早的轮次中查找" : "加载更早的轮次";
  return (
    <>
      <button
        onClick={() =>
          void loadMore({ query: searching, kind, allPages: !!scopeLink })
        }
      >
        {scopeLink ? "继续查找关联轮次" : action}
      </button>
      {!scopeLink && (
        <button onClick={() => void loadMore({ allPages: true })}>
          加载全部更早轮次
        </button>
      )}
    </>
  );
}
