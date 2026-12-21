import { useEffect, useRef, useState } from "react";
import { savePinnedProjects } from "../../lib/project-requests.ts";
import { projectName } from "../../lib/projects.ts";

interface Props {
  paths: string[];
  suggestions: string[];
  close(): void;
  onSaved(): void;
}

function useDraft(props: Props) {
  const [paths, setPaths] = useState(props.paths);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  function add(input: string) {
    const path = input.trim();
    if (!path.startsWith("/")) {
      setError("请输入完整绝对路径，例如 /Users/me/projects/demo");
      return;
    }
    const next = [...new Set([...paths, path])];
    setPaths(next);
    setValue("");
    setError("");
    return next;
  }
  async function save() {
    const updated = value.trim() ? add(value) : paths;
    if (!updated) return;
    setSaving(true);
    try {
      await savePinnedProjects(updated);
      props.onSaved();
      props.close();
    } catch (reason) {
      setSaving(false);
      setError(reason instanceof Error ? reason.message : "保存失败，请重试");
    }
  }
  return { paths, setPaths, value, setValue, error, saving, add, save };
}

function PathList({ draft }: { draft: ReturnType<typeof useDraft> }) {
  return (
    <ul className="pin-paths">
      {draft.paths.map((path) => (
        <li key={path}>
          <div>
            <strong>{projectName(path)}</strong>
            <small>{path}</small>
          </div>
          <button
            type="button"
            aria-label={"移除 " + path}
            onClick={() =>
              draft.setPaths(draft.paths.filter((p) => p !== path))
            }
          >
            移除
          </button>
        </li>
      ))}
      {!draft.paths.length && <li>暂无置顶项目，启动时将不读取会话。</li>}
    </ul>
  );
}

function AddProject({
  draft,
  paths,
}: {
  draft: ReturnType<typeof useDraft>;
  paths: string[];
}) {
  const suggestions = paths.filter((path) => !draft.paths.includes(path));
  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          draft.add(draft.value);
        }}
      >
        <input
          aria-label="项目绝对路径"
          placeholder="输入项目的完整路径"
          value={draft.value}
          onChange={(e) => draft.setValue(e.target.value)}
        />
        <button disabled={!draft.value.trim()}>添加</button>
      </form>
      {suggestions.length > 0 && (
        <select
          aria-label="从搜索结果添加"
          value=""
          onChange={(e) => draft.add(e.target.value)}
        >
          <option value="" disabled>
            从搜索结果添加…
          </option>
          {suggestions.map((path) => (
            <option key={path}>{path}</option>
          ))}
        </select>
      )}
    </>
  );
}

export function PinnedProjectsDialog(props: Props) {
  const draft = useDraft(props);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="pin-dialog"
      aria-labelledby="pin-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!draft.saving) props.close();
      }}
    >
      <h2 id="pin-title">修改置顶项目</h2>
      <p>启动时只加载这些目录的会话。移除项目不会删除 Codex 历史。</p>
      <fieldset disabled={draft.saving}>
        <AddProject draft={draft} paths={props.suggestions} />
        <PathList draft={draft} />
        {draft.error && <p role="alert">{draft.error}</p>}
        <footer>
          <button onClick={props.close}>取消</button>
          <button className="pin-save" onClick={() => void draft.save()}>
            {draft.saving ? "保存中…" : "保存"}
          </button>
        </footer>
      </fieldset>
    </dialog>
  );
}
