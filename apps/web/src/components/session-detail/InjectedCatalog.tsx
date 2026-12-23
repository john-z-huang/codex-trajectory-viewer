import type { Catalog } from "../../lib/injected-catalog.ts";
import { Disclosure, useSearchMatch } from "./LocalFields.tsx";
function EntryList({
  title,
  entries,
}: {
  title: string;
  entries: Catalog["entries"];
}) {
  const match = useSearchMatch(entries);
  if (!entries.length) return null;
  return (
    <details className="injected-list" open={match}>
      <summary>
        {title} · {entries.length} 项
      </summary>
      <ul>
        {entries.map((entry, i) => (
          <li key={i}>
            <div>
              <strong>{entry.name}</strong>
              <small>{entry.source}</small>
            </div>
            {entry.description && <p>{entry.description}</p>}
            {entry.path && <code>{entry.path}</code>}
          </li>
        ))}
      </ul>
    </details>
  );
}
export function InjectedCatalog({
  catalog,
  raw,
}: {
  catalog: Catalog;
  raw: string;
}) {
  const { kind, entries } = catalog;
  return (
    <div className="injected-catalog">
      {kind === "skills" ? (
        <EntryList title="可用 Skills" entries={entries} />
      ) : (
        <>
          {catalog.change && <b>{catalog.change}工具命名空间</b>}
          <EntryList
            title="MCP 服务命名空间"
            entries={entries.filter((e) => e.name.startsWith("mcp__"))}
          />
          <EntryList
            title="其他工具命名空间"
            entries={entries.filter((e) => !e.name.startsWith("mcp__"))}
          />
        </>
      )}
      <Disclosure
        title={kind === "skills" ? "Skills 指令原文" : "工具声明原文"}
      >
        <pre>{raw}</pre>
      </Disclosure>
    </div>
  );
}
