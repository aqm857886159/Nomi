import fs from "node:fs";
import path from "node:path";
import { ipcMain, shell } from "electron";
import { assertTrustedSender } from "../ipcSenderGuard";
import { legacyProjectDirById } from "../projects/repository";
import { getSettingsRoot } from "../settings/settingsRoot";
import { listWorkspaceFiles, resolveWorkspaceFilePath } from "./workspaceFileIndex";
import { findRegisteredWorkspaceRootAsync } from "./workspaceRegistry";

async function existingDirectory(candidate: string | null): Promise<string | null> {
  if (!candidate) return null;
  try {
    return (await fs.promises.stat(candidate)).isDirectory() ? path.resolve(candidate) : null;
  } catch {
    return null;
  }
}

/**
 * 仅按项目编号定位文件夹，不读项目内容：
 * 先问登记表（坏项目也能拿到目录）；未登记时走老项目按编号找目录；文件夹已不在返回 null。
 */
async function resolveExistingProjectFolderAsync(projectId: string): Promise<string | null> {
  const registered = await findRegisteredWorkspaceRootAsync(getSettingsRoot(), projectId);
  if (registered) return existingDirectory(registered);
  return existingDirectory(legacyProjectDirById(projectId));
}

export function registerWorkspaceFolderIpc(): void {
  ipcMain.handle("nomi:workspace:list-files", async (event, payload) => {
    assertTrustedSender(event);
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const rootPath = await resolveExistingProjectFolderAsync(projectId);
    if (!rootPath) throw new Error("Project folder is unavailable");
    return listWorkspaceFiles({
      rootPath,
      maxFiles:
        typeof (payload as { limit?: unknown } | null)?.limit === "number"
          ? (payload as { limit: number }).limit
          : undefined,
    });
  });

  ipcMain.handle("nomi:workspace:reveal-file", async (event, payload) => {
    assertTrustedSender(event);
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    const relativePath = String((payload as { relativePath?: unknown } | null)?.relativePath || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const rootPath = await resolveExistingProjectFolderAsync(projectId);
    if (!rootPath) throw new Error("Project folder is unavailable");
    const absolutePath = resolveWorkspaceFilePath(rootPath, relativePath);
    shell.showItemInFolder(absolutePath);
    return { ok: true };
  });

  ipcMain.handle("nomi:workspace:reveal-project-folder", async (event, payload) => {
    assertTrustedSender(event);
    const projectId = String((payload as { projectId?: unknown } | null)?.projectId || "").trim();
    if (!projectId) throw new Error("projectId is required");
    const rootPath = await resolveExistingProjectFolderAsync(projectId);
    if (!rootPath) throw new Error("Project folder is unavailable");
    const opened = await shell.openPath(rootPath).then((error) => error === "", () => false);
    if (!opened) throw new Error("Unable to open project folder");
    return { ok: true };
  });
}
