import type { LogFile } from "../types.ts";
export interface FilePanelProps {
  file: LogFile;
  active: boolean;
  refreshKey: number;
}
