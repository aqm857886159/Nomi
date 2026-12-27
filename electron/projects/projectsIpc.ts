// 项目仓库域的 IPC 注册器（2026-08-26 从 main.ts 抽出：main.ts 顶到 800 行门岗上限，
// 而这一族本来就是同一个主题——项目记录的增删改查 + 诊断/恢复，放一起比散在巨壳里清楚）。
//
// 同步（registerSyncIpc）与异步（ipcMain.handle）两套并存是既有约定：渲染层在启动早期
// 需要同步读项目清单，其余路径走异步。异步这几条全部经 assertTrustedSender——项目记录
// 是用户数据的真相源，写入口不能对非主窗口内容开放。
import { ipcMain } from "electron";

import { assertTrustedSender } from "../ipcSenderGuard";
import { projectDirById } from "./repository";
import { applyCanvasNodePatch } from "./projectCanvasWrite";
import { quarantineWriteResult, type QuarantineWriteFailure, type QuarantineWriteOutcome } from "./projectQuarantine";
import { keepTimelineVersion, listTimelineVersions, readTimelineVersion } from "./timelineVersions";
import type { ProjectBinding } from "../shared/projectBinding";

import { logError } from '../logging/logger'
import { projectSaveFailure, type ProjectSaveFailure } from '../shared/contracts/projectSaveFailure'
import type { IpcResult } from '../shared/contracts/ipcResult'
import type { TimelineVersionFailure } from '../shared/contracts/timelineVersions'

type RegisterSyncIpc = (channel: string, handler: (...args: never[]) => unknown) => void;

export type ProjectsIpcDeps = {
  registerSyncIpc: RegisterSyncIpc;
  listProjects: () => Promise<unknown>;
  createProject: (record: unknown) => unknown;
  readProject: (projectId: string) => unknown;
  readProjectAsync: (projectId: string) => Promise<unknown>;
  saveProject: (projectId: string, record: unknown) => unknown;
  /** intent 来自渲染层确认框，未经校验（主进程 deleteProject 自己核，缺失 / 不认识即拒绝）。 */
  deleteProject: (projectId: string, intent: unknown) => Promise<unknown>;
  diagnoseProject: (projectId: string) => unknown;
  recoverProject: (projectId: string) => unknown;
};

export function registerProjectsIpc(deps: ProjectsIpcDeps): void {
  const {
    registerSyncIpc,
    listProjects,
    createProject,
    readProject,
    readProjectAsync,
    saveProject,
    deleteProject,
    diagnoseProject,
    recoverProject,
  } = deps;

  // 项目列表只有这一条读口，且是异步的：没有同步版（sendSync 会让渲染层干等主进程扫完全库）。
  ipcMain.handle("nomi:projects:list-async", (event) => {
    assertTrustedSender(event);
    return listProjects();
  });
  registerSyncIpc("nomi:projects:create", ((record: unknown) => {
    if (record && typeof record === "object" && typeof (record as { rootPath?: unknown }).rootPath === "string") {
      throw new Error("Use nomi:workspace:open-folder to create or open folder-backed projects");
    }
    return createProject(record);
  }) as (...args: never[]) => unknown);
  registerSyncIpc("nomi:projects:read", readProject as (...args: never[]) => unknown);
  // 不是打开项目用的：打开项目读盘要先登记，只走 nomi:surface:readProjectForOpening。
  ipcMain.handle("nomi:projects:read-async", (event, projectId: unknown) => {
    assertTrustedSender(event);
    return readProjectAsync(String(projectId || ""));
  });
  ipcMain.handle("nomi:projects:diagnose", (event, projectId: unknown) => {
    assertTrustedSender(event);
    return diagnoseProject(String(projectId || ""));
  });
  ipcMain.handle("nomi:projects:recover", (event, projectId: unknown) => {
    assertTrustedSender(event);
    return recoverProject(String(projectId || ""));
  });
  ipcMain.handle("nomi:projects:save-async", async (event, projectId: unknown, record: unknown): Promise<IpcResult<unknown, ProjectSaveFailure>> => {
    let stage: ProjectSaveFailure['stage'] = 'authorize'
    try {
      assertTrustedSender(event)
      stage = 'save-project'
      return { ok: true, value: await saveProject(String(projectId || ""), record) }
    } catch (error) {
      const reason = projectSaveFailure(error, stage)
      logError('workspace', 'project-save-rejected', undefined, { channel: 'nomi:projects:save-async', reason: reason.kind, code: reason.code, errno: reason.errno, syscall: reason.syscall, stage: reason.stage })
      return { ok: false, error: 'project-save-failed', reason }
    }
  });
  // 隔离区：被挡下的那一项原样留一份（渲染层发来，主进程只往项目自己的 .nomi/quarantine 写）。
  // 写不成就回失败包络：渲染层据此这次不覆盖 project.json（那一项的内容不会从盘上、隔离区、新项目文件三处同时消失）。
  // 包络里只有系统错误码和「第几项 / 哪类 / 字段路径」，不带内容。
  ipcMain.handle("nomi:projects:quarantine-write", (event, projectId: unknown, items: unknown): IpcResult<QuarantineWriteOutcome, QuarantineWriteFailure> => {
    let result: IpcResult<QuarantineWriteOutcome, QuarantineWriteFailure>;
    try {
      assertTrustedSender(event);
      result = quarantineWriteResult(typeof projectId === "string" && projectId ? projectDirById(projectId) : null, items);
    } catch (error) {
      result = { ok: false, error: "project-quarantine-write-failed", reason: { ...projectSaveFailure(error, "authorize"), item: null } };
    }
    if (!result.ok && result.reason) {
      const { reason } = result;
      logError("workspace", "project-quarantine-write-failed", undefined, { reason: reason.kind, code: reason.code, syscall: reason.syscall, item: reason.item ? `${reason.item.index}:${reason.item.container}.${reason.item.field}` : null });
    }
    return result;
  });
  // 片子的每一版：留一版、列出来、读一版。只往项目自己的 .nomi/timeline-versions 写；失败回包络，里面只有系统错误码。
  const versions = <T>(channel: string, run: (projectDir: string, input: unknown) => Promise<T>) =>
    ipcMain.handle(channel, async (event, projectId: unknown, input: unknown): Promise<IpcResult<T, TimelineVersionFailure>> => {
      let stage: ProjectSaveFailure["stage"] = "authorize";
      try {
        assertTrustedSender(event);
        stage = "save-project";
        const projectDir = typeof projectId === "string" && projectId ? projectDirById(projectId) : null;
        if (!projectDir) throw Object.assign(new Error("project folder not found"), { code: "ENOENT" });
        return { ok: true, value: await run(projectDir, input) };
      } catch (error) {
        const reason = projectSaveFailure(error, stage);
        logError("workspace", "timeline-version-failed", undefined, { channel, reason: reason.kind, code: reason.code, syscall: reason.syscall });
        return { ok: false, error: "timeline-version-failed", reason };
      }
    });
  versions("nomi:projects:timeline-version-keep", keepTimelineVersion);
  versions("nomi:projects:timeline-version-list", (projectDir) => listTimelineVersions(projectDir));
  versions("nomi:projects:timeline-version-read", readTimelineVersion);
  ipcMain.handle("nomi:projects:apply-canvas-node-patch", (event, input: unknown) => {
      assertTrustedSender(event);
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid canvas node patch");
      const value = input as Record<string, unknown>;
      const projectId = typeof value.projectId === "string" ? value.projectId : "";
      const nodeId = typeof value.nodeId === "string" ? value.nodeId : "";
      const patch = value.patch && typeof value.patch === "object" && !Array.isArray(value.patch)
        ? value.patch as Record<string, unknown>
        : null;
      if (!projectId || !nodeId || !patch) throw new Error("Invalid canvas node patch");
      return applyCanvasNodePatch({ projectId, nodeId, patch, expectedBinding: value.expectedBinding as ProjectBinding | undefined });
    });
  // 删除是异步的：项目文件夹要进系统回收站（shell.trashItem，⑭）。原来的同步通道（sendSync 等删完）同一提交删掉。
  ipcMain.handle("nomi:projects:delete", (event, projectId: unknown, intent: unknown) => {
    assertTrustedSender(event);
    return deleteProject(String(projectId || ""), intent);
  });
}
