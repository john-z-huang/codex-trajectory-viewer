import { useEffect, useId, useRef } from "react";
import type { useProjectSearch } from "../../hooks/useProjectSearch.ts";
import type { ProjectDto } from "../../types/api.ts";

type PickerState = ReturnType<typeof useProjectSearch>;

function ProjectLabel({ project }: { project: ProjectDto }) {
  return (
    <>
      <span className="project-picker-copy">
        <strong>{project.name}</strong>
        <small>{project.cwd || "工作目录未知"}</small>
      </span>
      <span className="project-count" title="仅统计主会话（Root Agent）">
        {project.rootSessionCount} 个会话
      </span>
    </>
  );
}

function ProjectOptions({ state }: { state: PickerState }) {
  const { catalog, selected, selectProject } = state;
  if (!catalog) return <p role="status">正在读取本地项目…</p>;
  if (catalog.error) return <p role="alert">{catalog.error}，请刷新重试</p>;
  if (!catalog.projects.length) return <p role="status">未发现本地项目</p>;
  return catalog.projects.map((project) => (
    <button
      key={project.id}
      type="button"
      className="project-choice"
      aria-pressed={selected?.id === project.id}
      title={project.cwd || project.name}
      onClick={() => selectProject(project)}
    >
      <ProjectLabel project={project} />
    </button>
  ));
}

function usePickerRoot({ open, setOpen }: PickerState) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (event.target instanceof Node && !root.current?.contains(event.target))
        setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open, setOpen]);
  return root;
}

export function ProjectPicker({ state }: { state: PickerState }) {
  const { open, setOpen, selected } = state;
  const id = useId();
  const root = usePickerRoot(state);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <div
      className="project-picker"
      ref={root}
      onKeyDown={(event) => {
        if (open && event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        className="project-trigger"
        title={selected?.cwd || "浏览全部项目"}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {selected ? <ProjectLabel project={selected} /> : "浏览全部项目"}
      </button>
      {open && (
        <div
          id={id}
          className="project-options"
          role="group"
          aria-label="全部本地项目"
          onClick={() => trigger.current?.focus()}
        >
          <ProjectOptions state={state} />
        </div>
      )}
    </div>
  );
}
