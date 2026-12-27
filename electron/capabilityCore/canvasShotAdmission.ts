import { canvasRunRecordIdOf, openCanvasRuns } from "../productionRun/canvasShotRunIndex";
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

/** 画布占用和再发确认从同一次读取取数。尚未取到的结果参与批量筛选和再发判断，单列为未取回。 */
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
        if (unretrieved && run?.origin.nodeId && (!nodeId || run.origin.nodeId === nodeId)) {
          entries.push({
            runId, runRecordId: canvasRunRecordIdOf(runId), startedAt: Date.parse(run.createdAt),
            nodeId: run.origin.nodeId, jobId: unretrieved.jobId, reason: "unretrieved",
            hasTaskId: Boolean(unretrieved.providerTaskId),
          });
        }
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
    return readCanvasAdmissions(input);
  }

  return { readCanvasAdmissions, canvasOpenRuns };
}
