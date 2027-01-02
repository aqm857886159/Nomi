import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { vi } from "vitest";
import * as senderGuard from "../../ipcSenderGuard";
import { registerProjectsIpc } from "../projectsIpc";
import { createProjectAsync, deleteProject, diagnoseProject, listProjects, readProject, readProjectAsync, recoverProject, saveProject } from "../repository";

// Exercise the registered desktop handler with real repository functions. Sender checks have separate IPC tests.
export async function rendererCreate(record: unknown): Promise<{ id: string; name: string; lastKnownRootPath: string }> {
  const handle = vi.spyOn(ipcMain, "handle").mockImplementation(() => undefined);
  const guard = vi.spyOn(senderGuard, "assertTrustedSender").mockImplementation(() => undefined);
  try {
    registerProjectsIpc({
      registerSyncIpc: vi.fn(), listProjects, createProject: createProjectAsync,
      readProject, readProjectAsync, saveProject, saveProjectCopy: async () => { throw new Error("unused"); },
      deleteProject, diagnoseProject, recoverProject,
    });
    const handler = handle.mock.calls.find(([channel]) => channel === "nomi:projects:create")?.[1];
    if (!handler) throw new Error("nomi:projects:create was not registered");
    return await handler({} as IpcMainInvokeEvent, record);
  } finally {
    guard.mockRestore();
    handle.mockRestore();
  }
}
