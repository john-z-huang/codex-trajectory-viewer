import { useWorkspace } from "./workspace/useWorkspace.ts";
import { Sidebar } from "./workspace/Sidebar.tsx";
import { Workspace } from "./workspace/Workspace.tsx";
export default function App() {
  const model = useWorkspace();
  return (
    <div className="app-shell">
      <Sidebar model={model} />
      <Workspace model={model} />
    </div>
  );
}
