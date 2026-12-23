// 「一镜到头没有、一批到头没有、各是什么结果」只在这里判。到头 = 没人动手就不会再有片子出来，而且那一次出价已经关了。
// 这里不立新状态表：没收尾的算哪种（`productionJobOpenAs`）、收没收尾（`terminalStatus`）、是不是只差取回
// （`jobAwaitsRetrieval`）各读原来那一份，自己只多认「取消了」。交接写下的结论经出价账的读口拿。
import type { ProductionJob, ProductionRun } from "../productionRun/productionRunTypes";
import { terminalStatus } from "./decideShotClaim";
import { claimOf, latestHandOver, offerById, type OfferShot } from "./productionGenerationPresentation";
import { productionJobOpenAs } from "./productionJobOpenAs";
import { jobsForShot, latestJobForShot } from "./productionShotJobs";
import { jobAwaitsRetrieval } from "./productionShotPhase";
import { spendAuthorizationGates } from "./productionSpendAuthority";

/** 一镜到头的几种结局，报数按这个先后。记录行的词条按这几个键查。 */
export const OFFER_OUTCOMES = ["done", "failed", "unretrieved", "unknown", "not_sent", "cancelled"] as const;
export type OfferOutcome = (typeof OFFER_OUTCOMES)[number];
/** `running` = 还会自己往下走；`uncounted` = 不归这一批（放手了 / 他自己去掉、取消、打字收走的）。 */
export type ShotEnd = OfferOutcome | "running" | "uncounted";

export type OfferEnd = Readonly<{
  presentationId: string;
  ended: boolean;
  /** 这次真交出去的那几镜。账本说不了的（旧认领没记是哪一笔）不在里面。 */
  shots: readonly Readonly<{ shotId: string; end: OfferOutcome | "running" }>[];
}>;

export function shotEndOfJob(job: Pick<ProductionJob, "status" | "errorCode" | "providerTaskId">): ShotEnd {
  const openAs = productionJobOpenAs(job.status);
  if (openAs) return openAs === "needs_reconcile" ? "unknown" : "running";
  if (!terminalStatus(job.status)) return "running";
  if (job.status === "detached") return "uncounted";
  if (job.status === "cancel_requested" || job.status === "cancelled_remote") return "cancelled";
  if (jobAwaitsRetrieval(job)) return "unretrieved";
  return job.status === "ready" || job.status === "adopted" ? "done" : "failed";
}

/** 画布那一份单镜 Run 走到哪了；读不到这份 Run → `undefined`。 */
type CanvasRunEnd = (canvasRunId: string) => ShotEnd | undefined;

function shotEnd(run: ProductionRun, offer: NonNullable<ReturnType<typeof offerById>>, shot: OfferShot, canvasEnd: CanvasRunEnd): ShotEnd {
  const handOver = latestHandOver(offer.presentation, shot.shotId);
  switch (shot.state) {
    case "removed": return "uncounted";
    // 被收回的那一笔读起来是「还没决定」：被停下的没发出去要说，他自己收走的不数。
    case "undecided": return handOver?.settled?.withdrawnBy === "stopped" ? "not_sent" : "uncounted";
    case "not_sent": case "unknown": return shot.state;
    case "handing_over": return (handOver?.canvasRunId && canvasEnd(handOver.canvasRunId)) || "running";
    // 交到了的那份画布 Run 读不到：说不清，不能让这一批永远不到头。
    case "sent": return (handOver?.canvasRunId && canvasEnd(handOver.canvasRunId)) || "unknown";
    case "taken_by_canvas": {
      const canvasRunId = run.generationPlan && claimOf(run.generationPlan, shot.shotId)?.canvasRunId;
      return (canvasRunId && canvasEnd(canvasRunId)) || "uncounted";
    }
    case "approved": {
      const digests = new Set(spendAuthorizationGates(run).slice(offer.presentation.fromGate).map((gate) => gate.authorizationDigest));
      const jobs = jobsForShot(run, shot.shotId).filter((job) => job.authorizationDigest !== undefined && digests.has(job.authorizationDigest));
      const job = latestJobForShot({ ...run, jobs }, shot.shotId);
      return job ? shotEndOfJob(job) : "running";
    }
  }
}

/** 那一次出价到头没有。出价还开着 / 没有这一次 → `undefined`。 */
export function offerEnd(run: ProductionRun, presentationId: string, canvasEnd: CanvasRunEnd): OfferEnd | undefined {
  const offer = offerById(run, presentationId);
  if (!offer?.presentation.closed) return undefined;
  const shots = offer.shots.flatMap((shot) => {
    const end = shotEnd(run, offer, shot, canvasEnd);
    return end === "uncounted" ? [] : [{ shotId: shot.shotId, end }];
  });
  return { presentationId, ended: shots.every((shot) => shot.end !== "running"), shots };
}

/**
 * 主进程里正等着的那几笔画布 Run 走到哪了：第一次问到读一次盘，之后账本变更事件自己带着那份 Run，来一次改一格。
 */
export function createOfferEndTable(readRun: (projectId: string, runId: string) => ProductionRun | null) {
  const ends = new Map<string, ShotEnd>();
  const key = (projectId: string, runId: string) => `${projectId}\u0000${runId}`;
  const endOf = (run: ProductionRun): ShotEnd => {
    const job = latestJobForShot(run);
    return job ? shotEndOfJob(job) : "running";
  };
  return {
    follow(run: ProductionRun): void {
      const id = key(run.projectId, run.runId);
      if (ends.has(id)) ends.set(id, endOf(run));
    },
    of(run: ProductionRun): OfferEnd[] {
      const canvasEnd: CanvasRunEnd = (canvasRunId) => {
        const id = key(run.projectId, canvasRunId);
        const known = ends.get(id);
        if (known) return known;
        let canvas: ProductionRun | null;
        try { canvas = readRun(run.projectId, canvasRunId); } catch { return undefined; }
        if (!canvas) return undefined;
        const end = endOf(canvas);
        ends.set(id, end);
        return end;
      };
      return (run.generationPlan?.presentations ?? []).flatMap((presentation) => {
        const end = presentation.presentationId ? offerEnd(run, presentation.presentationId, canvasEnd) : undefined;
        return end ? [end] : [];
      });
    },
  };
}
