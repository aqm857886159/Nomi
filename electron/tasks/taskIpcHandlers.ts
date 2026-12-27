import { ipcMain } from "electron";

import { assertTrustedSender } from "../ipcSenderGuard";
import { approvedFillSchema, approvedRequestSchema, sendableRequestSchema } from "../shared/canvas/approvedRequestSchema";
import { canvasScopeStampSchema } from "../shared/canvas/canvasNodeScopeSnapshot";
import { LOCAL_ONLY_ADMISSION } from "../productionRun/runApprovedAdmission";
import { runTaskWithIdempotency } from "../submissionLedger";
import { runTaskIpcGuard } from "./taskIpcGuard";
import { withTaskOwner } from "./localTaskJobs";
import { antigravityImageJobs } from "../catalog/antigravityImageOperation";
import { isLocalTaskJobId } from "../shared/contracts/localTaskJobId";
import { cancelComfyCandidateTest, failComfyCandidateEnvelope, runComfyCandidateTest } from "./comfyCandidateTest";
import { registerQuitDrain } from "../quitTeardown";

type RuntimeLoader = () => Promise<typeof import("../runtime")>;
type CanvasShotCore = Pick<typeof import("../capabilityCore/appIntegration"), "canvasOpenRuns" | "decideCanvasResend" | "consentCanvasShots" | "submitCanvasShot" | "pollCanvasShot" | "releaseCanvasShot" | "withdrawCanvasShots" | "releaseCanvasShotSender">;
type CoreLoader = () => Promise<CanvasShotCore>;

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Register the renderer task boundary, with canvas approvals owned by single-shot Runs. */
export function registerTaskIpcHandlers(loadRuntimeModule: RuntimeLoader, loadCore: CoreLoader): void {
  const owners = new Set<number>();
  registerQuitDrain("antigravity-image-jobs", () => antigravityImageJobs.cancelAll(), { required: true, timeoutMs: 2500 });
  // 发起任务的窗口没了：它的本地任务取消，它在等的画布 Run 交给主进程观察者收完。
  const trackOwner = (sender: Electron.WebContents): void => {
    if (owners.has(sender.id)) return;
    const owner = sender.id; owners.add(owner);
    sender.once("destroyed", () => { owners.delete(owner); void antigravityImageJobs.cancelOwner(owner); void loadCore().then((core) => core.releaseCanvasShotSender(owner)).catch(() => undefined); });
  };

  // 不花钱的渲染层调用（本地 ComfyUI）：同 idempotencyKey 的提交内核在进程内只执行一次。
  // 画布的付费生成不走这里（走 canvas-submit，钱只从制作流程那一个口子出去）。
  ipcMain.handle("nomi:tasks:run", (event, payload) => {
    assertTrustedSender(event);
    trackOwner(event.sender);
    return runTaskIpcGuard(payload, async () => {
      const { runTask } = await loadRuntimeModule();
      return withTaskOwner(event.sender.id, () => runTaskWithIdempotency(payload, () => runTask(payload, LOCAL_ONLY_ADMISSION)));
    });
  });

  // 批量卡上点了确认（「生成全部」、分镜整批、框选生成），或 Agent 付费卡 / 「直接生成」档把几镜交给画布：每一镜各建一个
  // 单镜 Run，出价开着 = 这一镜他同意了（交给画布的那几镜带 `production`，主进程把它绑到那一笔交接上——交接本身渲染层写不出）。
  // 同意的是每一镜带来的那一份请求，主进程此刻就封住；什么都还没交，轮到它时 canvas-submit 批、交的就是这一份。
  ipcMain.handle("nomi:tasks:canvas-consent", async (event, payload) => {
    assertTrustedSender(event);
    trackOwner(event.sender);
    const raw = (payload || {}) as { projectId?: unknown; shots?: unknown };
    const projectId = str(raw.projectId);
    const shots = Array.isArray(raw.shots) ? raw.shots.map((shot) => {
      const value = (shot || {}) as Record<string, unknown>;
      const production = value.production && typeof value.production === "object" ? value.production as Record<string, unknown> : undefined;
      return {
        nodeId: str(value.nodeId), runRecordId: str(value.runRecordId), vendor: str(value.vendor), approved: approvedRequestSchema.parse(value.approved),
        ...(production ? { production: { runId: str(production.runId), shotId: str(production.shotId) } } : {}),
      };
    }) : [];
    if (!projectId || shots.length === 0 || shots.length > 500 || shots.some((shot) => !shot.nodeId || !shot.runRecordId || !shot.vendor
      || (shot.production && (!shot.production.runId || !shot.production.shotId)))) {
      throw new Error("canvas generation consent is invalid");
    }
    return (await loadCore()).consentCanvasShots({ projectId, shots, senderId: event.sender.id });
  });
  // 排队的那一镜被去掉 / 整批 ×：还没交的收回出价，再也交不出去。
  ipcMain.handle("nomi:tasks:canvas-withdraw", async (event, payload) => {
    assertTrustedSender(event);
    const raw = (payload || {}) as { projectId?: unknown; runRecordIds?: unknown; by?: unknown };
    const projectId = str(raw.projectId);
    const runRecordIds = Array.isArray(raw.runRecordIds) ? raw.runRecordIds.map(str).filter(Boolean) : [];
    const by = raw.by === "removed" || raw.by === "user_closed" ? raw.by : "stopped";
    if (projectId && runRecordIds.length > 0) (await loadCore()).withdrawCanvasShots({ projectId, runRecordIds, by });
  });

  // 画布单节点 ↑ 的唯一付费口（发动机收敛第一刀）：这一下 IPC 就是用户的那一下点击，主进程按发起的窗口铸手势收据，
  // 建单镜 Run，经提交出口交出去。查结果也经 Run（poll → 出片就记进 Run）。错误照旧按结构化标记穿 IPC。
  ipcMain.handle("nomi:tasks:canvas-submit", (event, payload) => {
    assertTrustedSender(event);
    trackOwner(event.sender);
    const raw = (payload || {}) as Record<string, unknown>;
    const projectId = str(raw.projectId);
    const nodeId = str(raw.nodeId);
    const runRecordId = str(raw.runRecordId);
    const scopeSnapshot = str(raw.scopeSnapshot);
    const scopeStamp = canvasScopeStampSchema.optional().safeParse(raw.scopeStamp);
    if (!scopeStamp.success || (scopeStamp.data && !scopeSnapshot)) throw new Error("canvas generation scope stamp is invalid");
    if (!projectId || !nodeId || !runRecordId) throw new Error("canvas generation request is invalid");
    const origin = {
      projectId, nodeId, runRecordId, senderId: event.sender.id,
      gesture: { webContentsId: event.sender.id, frameId: event.senderFrame?.routingId ?? 0, origin: event.senderFrame?.origin ?? "" },
      ...(scopeSnapshot ? { scopeSnapshot } : {}),
      ...(scopeStamp.data ? { scopeStamp: scopeStamp.data } : {}),
    };
    // 确认卡上点过头的那一镜只交占位填什么：请求在主进程手里，这里不收第二份。
    if (raw.fill !== undefined) {
      if (raw.request !== undefined) throw new Error("canvas generation request is invalid");
      const fill = approvedFillSchema.parse(raw.fill);
      return runTaskIpcGuard({ request: { extras: { projectId, nodeId } } }, async () => withTaskOwner(event.sender.id, async () => (await loadCore()).submitCanvasShot({ ...origin, fill })));
    }
    const vendor = str(raw.vendor);
    const request = sendableRequestSchema.safeParse(raw.request).data;
    if (!vendor || !request) throw new Error("canvas generation request is invalid");
    if (str(request.extras?.projectId) !== projectId || str(request.extras?.nodeId) !== nodeId) throw new Error("TASK_PROJECT_MISMATCH: canvas request identity disagrees");
    return runTaskIpcGuard({ request }, async () => withTaskOwner(event.sender.id, async () => (await loadCore()).submitCanvasShot({
      ...origin, vendor, request,
      ...(str(raw.resendDecisionId) ? { resendDecisionId: str(raw.resendDecisionId) } : {}),
    })));
  });
  ipcMain.handle("nomi:tasks:canvas-poll", (event, payload) => {
    assertTrustedSender(event);
    const raw = (payload || {}) as { projectId?: unknown; runRecordId?: unknown; transient?: unknown };
    const projectId = str(raw.projectId);
    const runRecordId = str(raw.runRecordId);
    if (!projectId || !runRecordId) throw new Error("canvas generation poll is invalid");
    return runTaskIpcGuard(payload, async () => withTaskOwner(event.sender.id, async () => (await loadCore()).pollCanvasShot({
      projectId,
      runRecordId,
      senderId: event.sender.id,
      ...(raw.transient === true ? { transient: true } : {}),
    })));
  });
  ipcMain.handle("nomi:tasks:canvas-open-runs", async (event, payload) => {
    assertTrustedSender(event);
    const raw = (payload || {}) as { projectId?: unknown; nodeId?: unknown };
    const projectId = str(raw.projectId);
    const nodeId = str(raw.nodeId);
    if (!projectId) throw new Error("canvas open run query is invalid");
    return runTaskIpcGuard(payload, async () => (await loadCore()).canvasOpenRuns({ projectId, ...(nodeId ? { nodeId } : {}) }));
  });
  // 「我想再发一次」：渲染层只报意图和身份（节点 / 绑着的制作 Run / 任务中心点名的那一笔），要不要问、放行哪几笔由主进程定。
  ipcMain.handle("nomi:tasks:canvas-resend-decide", async (event, payload) => {
    assertTrustedSender(event);
    trackOwner(event.sender);
    const raw = (payload || {}) as { projectId?: unknown; nodeId?: unknown; resend?: unknown; initiator?: unknown; resultUnknown?: unknown; production?: { runId?: unknown; jobId?: unknown } };
    const projectId = str(raw.projectId);
    const nodeId = str(raw.nodeId);
    const productionRunId = str(raw.production?.runId);
    const productionJobId = str(raw.production?.jobId);
    if (!projectId || (!nodeId && !productionJobId)) throw new Error("canvas resend decision is invalid");
    return (await loadCore()).decideCanvasResend({
      projectId, ...(nodeId ? { nodeId } : {}), resend: raw.resend === true, initiator: str(raw.initiator),
      resultUnknown: raw.resultUnknown === true, senderId: event.sender.id,
      ...(productionRunId ? { production: { runId: productionRunId, ...(productionJobId ? { jobId: productionJobId } : {}) } } : {}),
    });
  });
  ipcMain.handle("nomi:tasks:canvas-release", async (event, payload) => {
    assertTrustedSender(event);
    const raw = (payload || {}) as { projectId?: unknown; runRecordId?: unknown; dismiss?: { nodeId?: unknown; taskId?: unknown } };
    const projectId = str(raw.projectId);
    const runRecordId = str(raw.runRecordId);
    const nodeId = str(raw.dismiss?.nodeId);
    const taskId = str(raw.dismiss?.taskId);
    if (raw.dismiss !== undefined && (!nodeId || !taskId)) return;
    if (projectId && runRecordId) return (await loadCore()).releaseCanvasShot({ projectId, runRecordId, ...(nodeId && taskId ? { dismiss: { nodeId, taskId } } : {}) });
  });

  ipcMain.handle("nomi:tasks:result", (event, payload) => {
    assertTrustedSender(event);
    return runTaskIpcGuard(payload, async () => {
      const { fetchTaskResult } = await loadRuntimeModule();
      return withTaskOwner(event.sender.id, () => fetchTaskResult(payload));
    });
  });
  ipcMain.handle("nomi:tasks:comfy-candidate-test", async (event, payload) => {
    assertTrustedSender(event);
    let ownerDestroyed = false;
    const envelope = (payload as { candidate?: unknown })?.candidate;
    const onDestroyed = () => {
      ownerDestroyed = true;
      cancelComfyCandidateTest(envelope);
      failComfyCandidateEnvelope(payload, "candidate_cancelled");
    };
    event.sender.once("destroyed", onDestroyed);
    try {
      return await runTaskIpcGuard(payload, async () => {
        const { runTask, fetchTaskResult } = await loadRuntimeModule();
        if (ownerDestroyed) return failComfyCandidateEnvelope(payload, "candidate_cancelled");
        return withTaskOwner(event.sender.id, () => runComfyCandidateTest(payload, { runTask: (task) => runTask(task, LOCAL_ONLY_ADMISSION), fetchTaskResult }));
      });
    } catch (error) {
      // 绑住这个 error：空 catch 曾把上游真因（含我们自己的出站策略拒绝）整个丢掉，
      // 只留一个裸码给界面渲染。真因脱敏后随 params.detail 一起交出去。
      return failComfyCandidateEnvelope(
        payload,
        ownerDestroyed ? "candidate_cancelled" : "provider_failed",
        ownerDestroyed ? undefined : error,
      );
    } finally {
      event.sender.removeListener("destroyed", onDestroyed);
    }
  });
  ipcMain.handle("nomi:tasks:comfy-candidate-cancel", (event, payload) => {
    assertTrustedSender(event);
    const result = cancelComfyCandidateTest(payload);
    failComfyCandidateEnvelope(payload, "candidate_cancelled");
    return result;
  });
  ipcMain.handle("nomi:tasks:cancel", (event, taskId: unknown) => {
    assertTrustedSender(event);
    if (!isLocalTaskJobId(taskId)) throw new Error("LOCAL_TASK_INVALID_ID");
    return antigravityImageJobs.cancel(taskId, event.sender.id);
  });
}
