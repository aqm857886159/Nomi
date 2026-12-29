import { sameCommittedProjectSelection } from "../shared/projectBinding";
import { ipcMain, shell } from "electron";
import type { WebContents } from "electron";

import { desktopT } from "../i18n";
import { assertTrustedSender } from "../ipcSenderGuard";
import { logWarn } from "../logging/logger";
import { isFeaturePaused } from "../update/pausedFeatures";
import type { JianyingSendRequest } from "../shared/contracts/jianyingTypes";
import { filmSheetRequestSchema } from "../shared/agentCapabilities/filmSheet";
import type { ExportJobEvent } from "./exportJobManager";
import type { CommittedSurfaceProjectSelection } from "../capabilityCore/canvasReadSurfaceRegistry";

let exportJobsPromise: Promise<typeof import("./exportJobs")> | null = null;

function loadExportJobs(): Promise<typeof import("./exportJobs")> {
  exportJobsPromise ??= import("./exportJobs");
  return exportJobsPromise;
}

type ExportJobIpcDeps = Readonly<{
  getActiveProjectSelection(): CommittedSurfaceProjectSelection | null;
  subscribeCommittedProject?(listener: (selection: CommittedSurfaceProjectSelection | null) => void): () => void;
}>;

function requireActiveProjectSelection(deps: ExportJobIpcDeps): CommittedSurfaceProjectSelection {
  const selection = deps.getActiveProjectSelection();
  if (!selection) throw new Error("No active project is bound to the export surface");
  return selection;
}

export function registerExportJobIpc(deps: ExportJobIpcDeps): () => void {
  const subscriptions = new Map<WebContents, () => void>();
  ipcMain.handle("nomi:exports:subscribe", async (event, enabled: unknown) => {
    assertTrustedSender(event);
    const { sender } = event;
    if (typeof enabled !== "boolean") throw new Error("Invalid export subscription");
    if (!enabled) return subscriptions.get(sender)?.();
    if (subscriptions.has(sender)) return;

    // 先登记生命周期，再等惰性模块。卸载、重挂或销毁都能作废仍在途的订阅。
    let offJobs: (() => void) | undefined;
    let offSelection: (() => void) | undefined;
    const stop = () => {
      subscriptions.delete(sender);
      sender.removeListener("destroyed", stop);
      offSelection?.();
      offJobs?.();
    };
    subscriptions.set(sender, stop);
    sender.once("destroyed", stop);
    try {
      const jobs = await loadExportJobs();
      if (subscriptions.get(sender) !== stop) return;
      const forward = (payload: ExportJobEvent) => {
        if (subscriptions.get(sender) !== stop || sender.isDestroyed()) return;
        if (!sameCommittedProjectSelection(payload.snapshot.projectIdentity, deps.getActiveProjectSelection())) return;
        assertTrustedSender({ sender, senderFrame: sender.mainFrame });
        sender.send("nomi:exports:event", payload);
      };
      offJobs = jobs.subscribeExportJobEvents(forward);
      // 首次 list 可能早于项目绑定，或仍绑定着上个项目。只在新身份提交时补送历史任务。
      let current = deps.getActiveProjectSelection();
      offSelection = deps.subscribeCommittedProject?.(selection => {
        const previous = current;
        current = selection;
        if (!selection || sameCommittedProjectSelection(previous, selection)) return;
        try {
          for (const snapshot of jobs.listExportJobs(selection)) {
            forward({ type: "status", jobId: snapshot.id, projectId: snapshot.projectId, snapshot });
          }
        } catch (error) {
          logWarn("export", "export-job-snapshot-failed", { projectId: selection.projectId }, error);
        }
      });
    } catch (error) {
      if (subscriptions.get(sender) === stop) stop();
      throw error;
    }
  });
  ipcMain.handle("nomi:exports:start-job", async (event, payload) => {
    assertTrustedSender(event);
    const jobs = await loadExportJobs();
    const selection = requireActiveProjectSelection(deps);
    return jobs.startExportJob(payload, selection);
  });
  ipcMain.handle("nomi:exports:list", async (event) => {
    assertTrustedSender(event);
    const jobs = await loadExportJobs();
    const selection = requireActiveProjectSelection(deps);
    return jobs.listExportJobs(selection);
  });
  ipcMain.handle("nomi:exports:wait", async (event, jobId) => {
    assertTrustedSender(event);
    const jobs = await loadExportJobs();
    const selection = requireActiveProjectSelection(deps);
    return jobs.waitForExportJob(selection, jobId);
  });
  ipcMain.handle("nomi:exports:status", async (event, jobId) => {
    assertTrustedSender(event);
    const jobs = await loadExportJobs();
    const selection = requireActiveProjectSelection(deps);
    return jobs.getExportJobStatus(selection, jobId);
  });
  ipcMain.handle("nomi:exports:verify", async (event, jobId) => {
    assertTrustedSender(event);
    const jobs = await loadExportJobs();
    const selection = requireActiveProjectSelection(deps);
    return jobs.verifyExportJob(selection, jobId);
  });
  ipcMain.handle("nomi:exports:cancel", async (event, jobId) => {
    assertTrustedSender(event);
    const jobs = await loadExportJobs();
    const selection = requireActiveProjectSelection(deps);
    return jobs.cancelExportJob(selection, jobId);
  });
  ipcMain.handle("nomi:exports:show-in-folder", async (event, payload) => {
    assertTrustedSender(event);
    const { showExportInFolder } = await loadExportJobs();
    return showExportInFolder(payload);
  });
  ipcMain.handle("nomi:exports:send-to-jianying", async (event, payload: JianyingSendRequest) => {
    assertTrustedSender(event);
    const selection = requireActiveProjectSelection(deps);
    if (payload?.projectId !== selection.projectId) throw new Error("Project changed before sending to JianYing");
    if (isFeaturePaused("jianying")) return { ok: false, code: "failed", sentence: desktopT("feature.paused") };
    const { sendToJianying } = await import("./jianying/jianyingSend");
    return sendToJianying(payload);
  });
  ipcMain.handle("nomi:exports:cancel-jianying", async (event) => {
    assertTrustedSender(event);
    (await import("./jianying/jianyingSend")).cancelJianyingSend();
  });
  ipcMain.handle("nomi:exports:open-jianying", async (event) => {
    assertTrustedSender(event);
    const { findJianying } = await import("./jianying/jianyingDraft");
    const location = await findJianying();
    const appPath = location.state === "ready" ? location.appPath : null;
    if (appPath) await shell.openPath(appPath);
  });
  const filmSheets = new Map<string, AbortController>();
  ipcMain.handle("nomi:exports:film-sheet", async (event, payload) => {
    assertTrustedSender(event);
    const request = filmSheetRequestSchema.parse(payload);
    if (request.projectId !== requireActiveProjectSelection(deps).projectId) throw new Error("Film sheet project is not the active project");
    const abort = new AbortController();
    filmSheets.set(request.requestId, abort);
    try {
      const { readFilmSheet } = await import("./filmSheet");
      return await readFilmSheet(request, abort.signal);
    } finally {
      filmSheets.delete(request.requestId);
    }
  });
  ipcMain.handle("nomi:exports:cancel-film-sheet", (event, requestId) => {
    assertTrustedSender(event);
    filmSheets.get(requestId)?.abort();
  });
  return () => {
    for (const stop of subscriptions.values()) stop();
    for (const abort of filmSheets.values()) abort.abort();
  };
}
