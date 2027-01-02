import { logWarn } from "../logging/logger";
import { attachedCanvasRunId, canvasRunIdFor, markCanvasRunOpen, openCanvasRuns } from "../productionRun/canvasShotRunIndex";
import type { ProductionGenerationSubmission } from "../productionRun/productionGenerationSubmission";
import type { ProductionRunRepository } from "../productionRun/productionRunRepository";
import type { ProductionJob } from "../productionRun/productionRunTypes";
import { isObservationContention, reopenSingleShotRetrieval } from "../productionRun/singleShotRunLifecycle";
import { SubmissionReconciliationRequiredError } from "../productionRun/submissionOutbox";
import { jobAwaitsRetrieval, productionJobOpenAs } from "../shared/productionShotPhase";
import type { CanvasShotDeps, CanvasShotRequest } from "./appIntegrationCanvasShot";
import { blockingReason, failedResult, latestJob, readyArtifacts, readImmediatePollResult, readSettledCanvasResult } from "./canvasShotResult";
import type { createCanvasShotSettledBell } from "./canvasShotSettledBell";
import { canvasResult, type CanvasTaskResult } from "./canvasTransportProvider";

export type CanvasShotLease = { projectId: string; senderId: number; touchedAt: number };

/** Both immediate receipts and renderer queries retrieve results through the original Run. */
export function createCanvasShotPoll<Project extends { projectRoot: string }>(deps: {
  repository: () => ProductionRunRepository;
  identity: (projectId: string) => Project;
  submissionFor: (project: Project) => ProductionGenerationSubmission;
  leases: Map<string, CanvasShotLease>;
  leaseMs: number;
  submitting: Pick<ReadonlyMap<string, unknown>, "has">;
  bell: Pick<ReturnType<typeof createCanvasShotSettledBell>, "reclaimed" | "handedOff" | "followRunChange">;
  observe: CanvasShotDeps["observe"];
  settle: (projectId: string, projectRoot: string, runId: string, job?: ProductionJob, completed?: boolean, cause?: unknown) => void;
  now: () => string;
}) {
  const { repository, identity, submissionFor, leases, leaseMs, submitting, bell, observe, settle, now } = deps;

  async function materializePolledRun(
    submission: ProductionGenerationSubmission,
    projectId: string,
    projectRoot: string,
    runId: string,
    job: ProductionJob,
    kind: string,
    running: (id: string) => CanvasTaskResult,
  ): Promise<CanvasTaskResult | null> {
    try {
      bell.reclaimed(projectId, runId);
      await submission.materialize({ projectId, operationId: runId });
      settle(projectId, projectRoot, runId, job, true);
      return null;
    } catch (error) {
      logWarn("production-run", "canvas-shot-materialize-failed", { runId }, error);
      const after = repository().read(projectId, runId);
      if (after && !blockingReason(after)) {
        settle(projectId, projectRoot, runId, latestJob(after));
        return null;
      }
      leases.delete(runId);
      observe(submission, projectId, runId);
      return (after && readSettledCanvasResult(projectRoot, after, job, kind, true))
        ?? running(job.providerTaskId ?? job.jobId);
    }
  }

  async function pollRun(projectId: string, runId: string, kindHint?: string, transient = false): Promise<CanvasTaskResult> {
    const project = identity(projectId);
    const { projectRoot } = project;
    let run = repository().read(projectId, runId);
    if (!run) throw new Error(`Canvas generation run not found: ${runId}`);
    const contractRequest = (run.generationPlan?.contract?.parameters as { request?: CanvasShotRequest } | undefined)
      ?.request;
    const kind = kindHint ?? contractRequest?.kind ?? "text_to_image";
    let job = latestJob(run);
    if (!job) throw new Error(`Canvas generation run has no job: ${runId}`);
    if (job.status === "submission_unknown" && job.errorCode === "script_writes_unconfirmed") return failedResult(job, kind);
    const reopenRetrieval = () => {
      run = reopenSingleShotRetrieval(repository(), projectId, runId, job!.jobId, { now })?.run ?? run!;
      job = latestJob(run) ?? job;
    };
    const hasOpenMarker = () => openCanvasRuns(projectRoot).some((entry) => entry.runId === runId);
    const running = (id: string): CanvasTaskResult => ({ id, kind, status: "running", assets: [], raw: {} });
    // 只差取回的那一笔（判据 `jobAwaitsRetrieval`）：手动找回放回轮询，只读瞬态查询在确认真实终态前绝不写盘重开。
    const awaitsRetrieval = jobAwaitsRetrieval(job);
    const reopened = awaitsRetrieval && !transient;
    if (reopened) {
      reopenRetrieval();
      if (run.origin.nodeId) markCanvasRunOpen(projectRoot, runId, run.origin.nodeId);
    }
    const immediate = readImmediatePollResult({
      projectRoot, runId, run, job, kind, transient, awaitsRetrieval, hasOpenMarker, reopenRetrieval, running,
      isSubmitting: () => submitting.has(`${projectId}\u0000${runId}`),
      settle: (polledJob, completed) => settle(projectId, projectRoot, runId, polledJob, completed),
    });
    if (immediate) return immediate;
    const submission = submissionFor(project);
    // A previous materialization may have recorded some artifacts before it was interrupted.
    if (!readyArtifacts(run, job).length) {
      // poll itself can write needs_attention and synchronously notify the bell.
      const restoreObserverBell = () => {
        const lease = leases.get(runId);
        if (!transient || (lease && Date.now() - lease.touchedAt < leaseMs) || !hasOpenMarker()) return;
        bell.handedOff(projectId, runId);
        // The independent observer may have finished while the renderer was waiting for its reply.
        const current = repository().read(projectId, runId);
        if (current) bell.followRunChange(current);
      };
      bell.reclaimed(projectId, runId);
      let polled: Awaited<ReturnType<ProductionGenerationSubmission["poll"]>>;
      try {
        polled = await submission.poll({ projectId, operationId: runId, ...(transient ? { transient: true } : {}) });
      } catch (error) {
        restoreObserverBell();
        // poll first restores a durable acceptance if the process died before the journal write.
        const awaitingHandle = !job.providerTaskId && error instanceof SubmissionReconciliationRequiredError
          && (job.status === "authorized" || productionJobOpenAs(job.status) === "in_flight");
        if (awaitingHandle || isObservationContention(error)) return running(job.providerTaskId ?? job.jobId);
        if (reopened) settle(projectId, projectRoot, runId, latestJob(repository().read(projectId, runId) ?? run), false, error);
        throw error;
      }
      if (polled.nextAction === "poll") {
        restoreObserverBell();
        return canvasResult(polled.raw) ?? running(polled.providerTaskId);
      }
      if (polled.nextAction === "attention") {
        job = latestJob(repository().read(projectId, runId) ?? run) ?? job;
        settle(projectId, projectRoot, runId, job);
        if (job.status === "submission_unknown") return failedResult(job, kind);
        const failure = canvasResult(polled.raw);
        // 可找回的那一笔首次返回和重开后重放都读同一份任务号与诊断。
        return failure?.status === "failed" && !jobAwaitsRetrieval(job) ? failure : failedResult(job, kind, projectRoot, run);
      }
    }
    if (awaitsRetrieval && transient) reopenRetrieval();
    const fallback = await materializePolledRun(submission, projectId, projectRoot, runId, job, kind, running);
    if (fallback) return fallback;
    run = repository().read(projectId, runId) ?? run;
    job = latestJob(run) ?? job;
    return readSettledCanvasResult(projectRoot, run, job, kind) ?? failedResult(job, kind, projectRoot, run);
  }

  return {
    pollRun,
    async poll(input: { projectId: string; runRecordId: string; senderId: number; transient?: boolean }): Promise<CanvasTaskResult | null> {
      const click = canvasRunIdFor(input.runRecordId);
      const direct = repository().read(input.projectId, click);
      const runId = direct?.jobs.length ? click : await attachedCanvasRunId(identity(input.projectId).projectRoot, click);
      if (!(runId === click ? direct : repository().read(input.projectId, runId))) return null;
      if (!input.transient) {
        leases.set(runId, { projectId: input.projectId, senderId: input.senderId, touchedAt: Date.now() });
        bell.reclaimed(input.projectId, runId);
      }
      return pollRun(input.projectId, runId, undefined, Boolean(input.transient));
    },
  };
}
