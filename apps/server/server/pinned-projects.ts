import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { HistoryError } from "./codex-app-server-protocol-impl-warp/index.js";

export const pinLimit = 64 * 1024;

function projectPath(value: unknown) {
  if (
    typeof value !== "string" ||
    /[\0\r\n]/u.test(value) ||
    !path.isAbsolute(value.trim())
  )
    throw new HistoryError("请使用项目的完整绝对路径。", 400);
  return path.resolve(value.trim());
}

function parseConfig(json: string) {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new HistoryError("置顶项目配置不是有效的 JSON。", 400);
  }
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== 1 ||
    !("pinnedProjects" in value) ||
    !Array.isArray(value.pinnedProjects)
  )
    throw new HistoryError("配置需要 pinnedProjects 路径列表。", 400);
  return {
    pinnedProjects: [...new Set(value.pinnedProjects.map(projectPath))],
  };
}

export class PinnedProjects {
  private readonly file: string;
  constructor(
    private directory = path.join(
      homedir(),
      ".config",
      "codex-trajectory-viewer",
    ),
  ) {
    this.file = path.join(directory, "pinned-projects.json");
  }

  private async initialize() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      await writeFile(this.file, '{"pinnedProjects":[]}\n', {
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }

  async read() {
    try {
      const json = await readFile(this.file, "utf8").catch(
        async (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          await this.initialize();
          return readFile(this.file, "utf8");
        },
      );
      return parseConfig(json);
    } catch {
      throw new HistoryError(
        "无法读取 pinned-projects.json，请检查配置格式和文件权限。",
        500,
      );
    }
  }

  async save(json: string) {
    const config = parseConfig(json);
    // 保留外部编辑产生的损坏文件，避免用空配置覆盖。
    await this.read();
    const temporary = this.file + "." + randomUUID();
    try {
      await writeFile(temporary, JSON.stringify(config, null, 2) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      await rename(temporary, this.file);
    } catch {
      await unlink(temporary).catch(() => undefined);
      throw new HistoryError("无法保存置顶项目，请检查配置目录权限。", 500);
    }
    return config;
  }
}
