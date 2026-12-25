import type { CanvasReleasePayload } from "../shared/canvas/canvasResendDecide";
import { jobAwaitsRetrieval } from "../shared/productionShotPhase";
import { attachedCanvasRunId, canvasRunIdFor, canvasRunRecordIdOf, markCanvasRunSettled, openCanvasRuns } from "../productionRun/canvasShotRunIndex";
import type { ProductionRunRepository } from "../productionRun/productionRunRepository";
import type { ProductionRun } from "../productionRun/productionRunTypes";
import type { CanvasAdmission } from "./canvasResendDecision";
import { blockingReason, latestJob, unretrievedJob } from "./canvasShotResult";
import { consentedDraft } from "./canvasShotRunApi";

type AdmissionSources = {
  identity: (projectId: string) => { projectRoot: string };
  repository: () => Pick<ProductionRunRepository, "read">;
  nodesInFlight: ReadonlyMap<string, ReadonlySet<string>>;
  settledOutside: (projectRoot: string, runId: string, run: ProductionRun | null) => void;
};

/** 画布占用和再发确认从同一次读取取数。尚未取到的结果只参与再发判断，不列入在途任务。 */
export function createCanvasAdmissionReader({ identity, repository, nodesInFlight, settledOutside }: AdmissionSources) {
  function readCanvasAdmissions(input: { projectId: string; nodeId?: string }, projectRoot = identity(input.projectId).projectRoot) {
    const { projectId, nodeId } = input;
    // 同一笔可能既在盘上又在交。按号合并后只读一次，正在交优先。
    const open = new Map<string, string | undefined>();
    for (const { runId } of openCanvasRuns(projectRoot, nodeId)) open.set(runId, undefined);
    for (const [key, runIds] of nodesInFlight) {
      const [owner, node] = key.split("\u0000");
      if (owner === projectId && (!nodeId || nodeId === node)) for (const id of runIds) open.set(id, node);
    }
    const entries: CanvasAdmission[] = [];
    for (const [runId, pending] of open) {
      const run = repository().read(projectId, runId);
      const reason = pending ? "in_flight" : consentedDraft(run) ? null : blockingReason(run);
      if (!reason) {
        if (!consentedDraft(run)) settledOutside(projectRoot, runId, run);
        const unretrieved = unretrievedJob(run);
        if (unretrieved && run?.origin.nodeId === nodeId) entries.push({ runId, jobId: unretrieved.jobId, reason: "unretrieved" });
        continue;
      }
      const job = run ? latestJob(run) : undefined;
      entries.push({
        runId, runRecordId: canvasRunRecordIdOf(runId), startedAt: run ? Date.parse(run.createdAt) : Date.now(),
        ...(job ? { jobId: job.jobId } : {}), reason, hasTaskId: Boolean(job?.providerTaskId),
        nodeId: pending ?? run?.origin.nodeId ?? nodeId ?? "",
      });
    }
    return entries;
  }

  function canvasOpenRuns(input: { projectId: string; nodeId?: string }) {
    return readCanvasAdmissions(input).filter(entry => entry.reason !== "unretrieved");
  }

  return { readCanvasAdmissions, canvasOpenRuns };
}

type ReleaseIndex = Pick<Map<string, unknown>, "has" | "delete">;
type ReleaseSources = Pick<AdmissionSources, "repository" | "identity"> & {
  leases: ReleaseIndex;
  consents: ReleaseIndex;
  handOff: (projectId: string, runId: string) => void;
};

/** 只在准入标记归属明确时结掉放弃的那一笔。一般的放手仍走原来的交接。 */
export function createCanvasShotRelease({ identity, repository, leases, consents, handOff }: ReleaseSources) {
  return async function release(input: CanvasReleasePayload): Promise<void> {
    const click = canvasRunIdFor(input.runRecordId);
    const direct = leases.has(click) || consents.has(click) || repository().read(input.projectId, click)?.jobs.length;
    const runId = direct ? click : await attachedCanvasRunId(identity(input.projectId).projectRoot, click);
    if (input.dismiss) {
      // 放弃的是这张卡上的这一笔。普通放手、在途、旧卡指向另一笔时都不能免确认。
      const run = repository().read(input.projectId, runId);
      const job = run && latestJob(run);
      if (run && run.origin.nodeId === input.dismiss.nodeId && !blockingReason(run) &&
          job && jobAwaitsRetrieval(job) && job.providerTaskId === input.dismiss.taskId) {
        leases.delete(runId);
        markCanvasRunSettled(identity(input.projectId).projectRoot, runId);
      }
      return;
    }
    leases.delete(runId);
    consents.delete(runId);
    handOff(input.projectId, runId);
  };
}
