/**
 * 停画布上的一笔生成：只停**确定没交到供应商手里**的那种。
 *
 * 没交出去的有两种样子，创作者看都是「排队中」：
 *   · 同意了、还没轮到（`consentedDraft`）→ 收回同意；
 *   · 交过、供应商明说忙没收，本机排着过会儿再试（`queuedForProvider`）→ 这个 Run 记成取消，提交出口见了就不再发。
 * 别的都不动：供应商收下了的撤不回；断网、超时、没收到回音的可能已经收了，照「收没收下说不清」那条路走。
 * 判和写在同一次落盘里（`executeOn`），读完之后又发出去的那一下会让落盘版本对不上，重读再判。
 *
 * 点停的那一刻正有一次提交在路上：先记下，它回来要是「供应商忙、没收」，当场就不再排；收下了、没回音了就作罢。
 * 窗口还在准备、连主进程都没到的也记下：到了就拒（`stoppedBeforeArrival`）。
 */
import { setTimeout as delay } from "node:timers/promises";
import { logWarn } from "../logging/logger";
import type { ProductionRunRepository } from "../productionRun/productionRunRepository";
import type { ProductionJob, ProductionRun } from "../productionRun/productionRunTypes";
import { queuedForProvider } from "../shared/productionShotJobs";
import { handOverLinkOf, writeBackHandOver, type ConsentEnd, type ExecuteOn } from "./canvasShotHandover";
import { latestJob } from "./canvasShotResult";

type StoppedBy = Extract<ConsentEnd, { outcome: "withdrawn" }>["by"];

const RETRY_ANSWER_MS = 5_000;
const RETRY_CHECK_MS = 100;

/** 还没拿到供应商的话：可能马上交，也可能正在路上。 */
const unanswered = (job: ProductionJob | undefined): boolean =>
  !job || (!job.providerTaskId && (job.status === "authorized" || job.status === "submitting"));

export function createCanvasStop(deps: {
  read: ProductionRunRepository["read"];
  executeOn: ExecuteOn;
  withdrawConsent: (projectId: string, runId: string, end: ConsentEnd) => boolean;
  /** 不再排了：节点的占位、租约都放掉，创作者马上能再点。 */
  released: (run: ProductionRun) => void;
  /** 告诉画布这几笔从没发出去。 */
  withdrawn: (projectId: string, runIds: readonly string[]) => void;
  now: () => string;
}) {
  const wanted = new Map<string, StoppedBy>();
  const key = (projectId: string, runId: string) => `${projectId}\u0000${runId}`;

  function leaveQueue(projectId: string, runId: string, by: StoppedBy): boolean {
    let left: ProductionRun | undefined;
    try {
      deps.executeOn(projectId, runId, (run) => {
        left = undefined;
        if (run.status === "cancelled" || !queuedForProvider(latestJob(run))) return null;
        left = run;
        return {
          commandId: `canvas-queue-cancel:${runId}`,
          type: "run.status",
          payload: { status: "cancelled", reason: "user_cancelled" },
          issuedAt: deps.now(),
        };
      });
    } catch (error) {
      left = undefined;
      logWarn("production-run", "canvas-queue-cancel-failed", { runId }, error);
    }
    if (!left) return false;
    writeBackHandOver({
      projectId, link: handOverLinkOf(left), canvasRunId: runId,
      settlement: { outcome: "withdrawn", withdrawnBy: by }, executeOn: deps.executeOn, now: deps.now,
    });
    deps.released(left);
    // 「没收尾」标记和收回同意同一个口放：这一笔已经取消，走它只做收尾那一段。
    deps.withdrawConsent(projectId, runId, { outcome: "withdrawn", by });
    return true;
  }

  /** 逐笔停；确定没交出去、这一下停住了的才回来。 */
  function stop(projectId: string, runIds: readonly string[], by: StoppedBy): void {
    const stopped = runIds.filter((runId) => {
      if (deps.withdrawConsent(projectId, runId, { outcome: "withdrawn", by }) || leaveQueue(projectId, runId, by)) return true;
      const run = deps.read(projectId, runId);
      if (!run || (run.status !== "cancelled" && unanswered(latestJob(run)))) wanted.set(key(projectId, runId), by);
      return false;
    });
    deps.withdrawn(projectId, stopped);
  }

  return {
    stop,
    stoppedBeforeArrival: (projectId: string, runId: string): boolean => wanted.has(key(projectId, runId)) && !deps.read(projectId, runId),
    /** 停完要把「停住了几个、几个已经发出去」说准：正在重试的那一下等它有个回音，调用方随后读账本。 */
    async stopAndHear(projectId: string, runIds: readonly string[], by: StoppedBy): Promise<void> {
      stop(projectId, runIds, by);
      const retrying = () => runIds.some((runId) => {
        if (!wanted.has(key(projectId, runId))) return false;
        const run = deps.read(projectId, runId);
        const job = run && latestJob(run);
        return job?.status === "submitting" && job.providerBusyCount !== undefined;
      });
      for (let waited = 0; waited < RETRY_ANSWER_MS && retrying(); waited += RETRY_CHECK_MS) await delay(RETRY_CHECK_MS);
    },
    /** 仓库每一次耐久变化：停的时候还在路上的那一笔有了回音。 */
    followRunChange(run: ProductionRun): void {
      const id = key(run.projectId, run.runId);
      const by = wanted.get(id);
      if (!by) return;
      const job = latestJob(run);
      if (queuedForProvider(job)) {
        // 还在写回的回调里，等它写完再写下一笔；下一次再试至少隔一秒。
        setImmediate(() => {
          if (!leaveQueue(run.projectId, run.runId, by)) return;
          wanted.delete(id);
          deps.withdrawn(run.projectId, [run.runId]);
        });
      } else if (!unanswered(job)) wanted.delete(id);
    },
  };
}
