/**
 * 生成 Run 的「观察与调度驱动」——从 appIntegration 的装配里整块搬出来的一个关注点（R9 分层）。
 *
 * 这里住的是同一件事的两半，它们共享同一批 per-instance 状态（在飞的 drive、重踢定时器、
 * 单镜观察 epoch），所以必须待在一起：
 *   · 多镜：kickSchedulerForRun / driveScheduler —— 把一个 Run 推到静止点，没静止就定时重踢。
 *   · 单镜：observeSingleShotRun —— 提交后把轮询/落地放到 MCP 回合之外，按 Run 去重。
 * 两半的结果都只写进同一个 durable ProductionRun 仓储（settleSingleShot* 三个落状态的口子）。
 *
 * 为什么是工厂而不是模块级单例：这些状态归**某一次** capability-core 实例所有。核重启/替换时
 * 旧实例的 epoch 必须作废，不能让上一代的 worker 把过期状态写进新运行时（stop()）。
 */
import { queuedForProvider, resumeProviderQueue } from '../productionRun/providerSubmissionQueue'
import { closeExpiredProviderQueue } from './canvasShotHandover'
import { latestJobForShot } from '../shared/productionShotJobs'
import { isProductionArtifactReady, isProductionJobDone } from '../shared/productionShotPhase'
import { logInfo, logWarn } from '../logging/logger'
import { hasWorkToWatch, runWantsDriver } from '../productionRun/productionRunLifecycle'
import type { MultiShotBatchScheduler } from '../productionRun/multiShotBatchScheduler'
import type { ProductionRun } from '../productionRun/productionRunTypes'
import type { createProductionGenerationSubmission } from '../productionRun/productionGenerationSubmission'
import type { ProductionRunRepository } from '../productionRun/productionRunRepository'
import { observeSingleShotGeneration } from '../productionRun/singleShotGenerationObserver'
import { createSingleShotObservationLifecycle } from '../productionRun/singleShotObservationLifecycle'
import {
  isObservationContention,
  markSingleShotAttention,
  markSingleShotCompleted,
  markSingleShotRetryWait,
} from '../productionRun/singleShotRunLifecycle'
import { isNetworkOffline, subscribeNetworkWake } from '../shared/retryPolicy'
import { isTransientPollError } from '../shared/vendorFailure'

// 慢供应商未到静止点时定时重踢；Run lock、intent log 与 commandId 保证重启/并发幂等。
const REKICK_DELAY_MS = 15_000

export type RunObservationDrivers = {
  settleSingleShotCompleted: (projectId: string, runId: string, options?: { jobId?: string; artifactId?: string }) => void;
  settleSingleShotAttention: (projectId: string, runId: string, jobId?: string, cause?: unknown) => void;
  driveScheduler: (projectId: string, runId: string, scheduler: Pick<MultiShotBatchScheduler, 'runToQuiescence'>, label: string) => void;
  kickSchedulerForRun: (projectId: string, runId: string) => void;
  observeSingleShotRun: (
    submission: ReturnType<typeof createProductionGenerationSubmission>,
    projectId: string,
    runId: string,
  ) => void;
  /** 作废本实例的 epoch：中止在飞的单镜等待，清掉未触发的重踢定时器。 */
  stop: () => void;
};

export function createRunObservationDrivers(deps: {
  repository: ProductionRunRepository;
  buildSchedulerForRun: (projectId: string, runId: string, run: ProductionRun) => Pick<MultiShotBatchScheduler, 'runToQuiescence'> | null;
  /** 单镜 Run 被「重新取回」放回轮询之后，由它造观察者要用的提交门面。不给 = 这个驱动只管多镜。 */
  buildSubmissionForRun?: (run: ProductionRun) => ReturnType<typeof createProductionGenerationSubmission> | null;
}): RunObservationDrivers {
  const { repository, buildSchedulerForRun, buildSubmissionForRun } = deps
  // 单镜与多镜共用的「过一会儿再来问一次」定时器。**两半必须是同一条规则**：
  // 供应商在观察窗（默认 300s）内没给结论，就歇一歇再接着问，直到它给出终态。
  // 2026-09-25 之前只有多镜这一半——单镜观察窗一过就静静退出、没有人再问，
  // 一段要跑 6 分钟的 15 秒视频在供应商那边早就出好了，节点却永远停在「生成中」，
  // 任务卡还说「Nomi 仍会查询已有任务」（其实已经没人在查）。
  const rekickTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; kick: () => void }>()
  // 联网或系统从休眠唤醒（powerMonitor resume）时，立刻重踢所有等待中的单镜/多镜观察，不再干等 15s。
  const unsubscribeWake = subscribeNetworkWake(() => {
    const pending = [...rekickTimers.entries()]
    rekickTimers.clear()
    for (const [, entry] of pending) {
      clearTimeout(entry.timer)
      entry.kick()
    }
  })
  // Single-shot submissions intentionally return the durable provider receipt
  // immediately. Keep observation outside the MCP turn, but dedupe it by Run
  // so a replay/reconnect can never start two poll/materialize loops. The
  // lifecycle advances an epoch on core shutdown/restart and aborts stale
  // provider waits before they can materialize or touch the renderer.
  const singleShotObservationLifecycle = createSingleShotObservationLifecycle()
  // Single-shot lifecycle status is owned by the same durable ProductionRun
  // repository as the provider submission.  Keep these callbacks local to
  // the capability-core instance so a stopped/replaced instance cannot write
  // a stale status after its epoch is invalidated.
  const settleSingleShotCompleted = (projectId: string, runId: string, options: { jobId?: string; artifactId?: string } = {}): void => {
    try {
      markSingleShotCompleted(repository, projectId, runId, options)
    } catch (error) {
      logWarn('production-run', 'single-shot-completion-status-failed', undefined, error)
    }
  }
  const settleSingleShotAttention = (projectId: string, runId: string, jobId?: string, cause?: unknown): void => {
    try {
      markSingleShotAttention(repository, projectId, runId, jobId, { cause })
    } catch (error) {
      logWarn('production-run', 'single-shot-attention-status-failed', undefined, error)
    }
  }
  const settleSingleShotRetryWait = (projectId: string, runId: string, jobId?: string): void => {
    try {
      markSingleShotRetryWait(repository, projectId, runId, jobId)
    } catch (error) {
      logWarn('production-run', 'single-shot-retry-wait-status-failed', undefined, error)
    }
  }
  const activeSingleShotJobId = (projectId: string, runId: string): string | undefined => {
    try {
      const run = repository.read(projectId, runId)
      return run?.jobs.find((job) => Boolean(job.providerTaskId) && !['adopted', 'cancelled_remote', 'detached', 'too_late'].includes(job.status))?.jobId
    } catch {
      return undefined
    }
  }
  const scheduleRekick = (key: string, kick: () => void): void => {
    if (rekickTimers.has(key)) return
    const timer = setTimeout(() => {
      rekickTimers.delete(key)
      kick()
    }, REKICK_DELAY_MS)
    timer.unref?.()
    rekickTimers.set(key, { timer, kick })
  }
  const scheduleBatchRekick = (projectId: string, runId: string): void => {
    scheduleRekick(`batch:${projectId}:${runId}`, () => kickSchedulerForRun(projectId, runId))
  }
  /**
   * 这个单镜 Run 还有没有一个「交给了供应商、还没结论」的任务——只有它才值得再问。不看 Run 状态：取消了，
   * 钱也已经花出去了，出片照样要落进项目（2026-10-07 以前取消了就没人再问）。
   */
  const singleShotStillInFlight = (projectId: string, runId: string): boolean => {
    try {
      const run = repository.read(projectId, runId)
      return Boolean(run && hasWorkToWatch(run))
    } catch {
      return false
    }
  }
  const driveScheduler = (
    projectId: string,
    runId: string,
    scheduler: Pick<MultiShotBatchScheduler, 'runToQuiescence'>,
    label: string,
  ): void => {
    // 一个 Run 一趟驱动由调度器自己保证（`multiShotBatchScheduler` 的 drivesInFlight）：已经在跑就并进去，
    // 它歇下前按最新的 Run 再走一遍——这里不另记「谁在跑」。#1139 以前只有重踢先查在不在跑，开拍那条直接起新的一趟，每批下一镜就多一趟抢锁。
    void scheduler.runToQuiescence()
      .then((outcome) => {
        if (!outcome.quiescent) scheduleBatchRekick(projectId, runId)
      })
      .catch((error) => {
        logWarn('production-run', 'observation-step-failed', { step: label }, error)
      })
  }
  const kickSchedulerForRun = (projectId: string, runId: string): void => {
    let run
    try {
      run = repository.read(projectId, runId)
    } catch {
      return
    }
    if (!run) return
    if (!run.generationPlan?.shots || run.generationPlan.shots.length === 0) {
      if (queuedForProvider(latestJobForShot(run)) && runWantsDriver(run)) {
        const submission = buildSubmissionForRun?.(run)
        if (submission) {
          void resumeProviderQueue(repository, submission, run).then(started => {
            if (started) observeSingleShotRun(submission, projectId, runId)
          }).catch(error => {
            try {
              closeExpiredProviderQueue(repository, projectId, runId, error, () => new Date().toISOString())
            } catch (settlementError) {
              logWarn('production-run', 'single-shot-queue-settlement-failed', { runId }, settlementError)
            }
            logWarn('production-run', 'single-shot-queue-stopped', { runId }, error)
          })
        }
        return
      }
      // 单镜没有调度器：「重新取回」把它放回轮询之后，交给单镜观察者（只查不交）。
      if (hasWorkToWatch(run)) {
        const submission = buildSubmissionForRun?.(run)
        if (submission) observeSingleShotRun(submission, projectId, runId)
      }
      return
    }
    if (run.generationPlan.state !== 'submitted') return // 还没确认过的草稿不驱动
    // 要不要驱动只问生命周期 owner：停稳了（已暂停 / 已取消 / 已完成）而手上没有交给供应商的活就不驱动；
    // 还有就只盯不派（派生对停着的 Run 不派新活）。以前按状态挑：先是连 pausing 也跳过（2026-09-29「暂停后还一直在转」），
    // 后来只放开了 pausing——取消后的慢镜头、已暂停里点「重新取回」的那一镜仍没人去取（2026-10-07）。
    if (!runWantsDriver(run)) return
    const scheduler = buildSchedulerForRun(projectId, runId, run)
    if (!scheduler) return
    driveScheduler(projectId, runId, scheduler, 'batch resume tick')
  }
  const observeSingleShotRun = (
    submission: ReturnType<typeof createProductionGenerationSubmission>,
    projectId: string,
    runId: string,
  ): void => {
    const key = `${projectId}:${runId}`
    // 观察窗到了 / 撞上别的观察者：歇一歇再接着问（与多镜 quiescent:false 同一条规则）。
    // 只查不交——这条路永远不调 start，不会多扣一次钱。
    const askAgainLater = (): void => scheduleRekick(`single:${key}`, () => {
      if (singleShotStillInFlight(projectId, runId)) observeSingleShotRun(submission, projectId, runId)
    })
    void singleShotObservationLifecycle.run(key, async ({ signal, isCurrent }) => {
      try {
        const result = await observeSingleShotGeneration({
          submission,
          input: { projectId, operationId: runId },
          signal,
          isCurrent,
          onRetryWait: () => {
            if (isCurrent()) settleSingleShotRetryWait(projectId, runId, activeSingleShotJobId(projectId, runId))
          },
          // 出片落盘之后画布怎么跟上，不归观察者管：物化写进 Run 的那一下经过仓库 execute 的事件旁路，
          // 画布落地的跟随者（canvasLandingHost.followRunChange）据此把结果投到节点上——多镜、单镜、
          // 恢复、返工都走那一条，这里不再另投一次。
        })
        // An owner stop is expected lifecycle control, not a provider failure;
        // leave the durable Run untouched for the next restart/open recovery.
        if (result.aborted) return
        if (result.nextAction === 'observe') {
          askAgainLater()
          return
        }
        if (result.nextAction === 'completed') {
          settleSingleShotCompleted(projectId, runId, {
            ...(result.materialized?.jobId ? { jobId: result.materialized.jobId } : {}),
            ...(result.materialized?.artifactId ? { artifactId: result.materialized.artifactId } : {}),
          })
        } else if (result.nextAction === 'attention') {
          settleSingleShotAttention(projectId, runId, result.lastPoll?.jobId ?? activeSingleShotJobId(projectId, runId))
        }
      } catch (error) {
        // 撞上别的观察者或写者不是这笔任务的失败，记成「待取回」反而会打断正在写的那一方。
        if (isObservationContention(error)) {
          if (isCurrent()) askAgainLater()
          logInfo('production-run', 'single-shot-observation-contended')
          return
        }
        // 一时查不到（断网 / 超时 / 429 / 5xx）：转 retry_wait 接着问，绝不落 needs_attention、绝不重发。
        if (isTransientPollError(error) || isNetworkOffline(error)) {
          if (isCurrent()) {
            settleSingleShotRetryWait(projectId, runId, activeSingleShotJobId(projectId, runId))
            askAgainLater()
          }
          logInfo('production-run', 'single-shot-observation-retry-wait')
          return
        }
        // Definite provider/materialization failures (e.g., 404 task not found)
        // settle durable attention. Never submit from this path.
        if (isCurrent()) settleSingleShotAttention(projectId, runId, activeSingleShotJobId(projectId, runId), error)
        logWarn('production-run', 'single-shot-observation-failed', undefined, error)
      }
    }).catch((error) => {
      // The inner try/catch handles provider/materialization errors. A final
      // lifecycle rejection (for example, a duplicate observer) must not
      // write attention: by this point the worker may belong to an older
      // capability-core epoch and the current Run could be unrelated.
      logWarn('production-run', 'single-shot-observation-failed', undefined, error)
    })
  }
  return {
    settleSingleShotCompleted,
    settleSingleShotAttention,
    driveScheduler,
    kickSchedulerForRun,
    observeSingleShotRun,
    stop: () => {
      unsubscribeWake()
      singleShotObservationLifecycle.stop()
      for (const entry of rekickTimers.values()) clearTimeout(entry.timer)
      rekickTimers.clear()
    },
  }
}

export async function reconcileOpenProjectRuns(deps: {
  projectId: string;
  recoverOrphans: (projectId: string) => void;
  resumeUnfinishedRuns: (projectId: string) => Promise<void>;
  listRuns: (projectId: string) => ProductionRun[];
  readRun: (projectId: string, runId: string) => ProductionRun | null;
  withdrawStale: (projectId: string, runs: readonly ProductionRun[]) => Promise<ReadonlySet<string>>;
  reconcileExistingCanvas: (projectId: string, runId: string) => Promise<unknown>;
  settleSingleShotCompleted: (projectId: string, runId: string, options?: { jobId?: string; artifactId?: string }) => void;
  settleSingleShotAttention: (projectId: string, runId: string, jobId?: string) => void;
  observeSingleShot: (run: ProductionRun, projectId: string, runId: string) => void;
  kickSchedulerForRun: (projectId: string, runId: string) => void;
}): Promise<void> {
  const { projectId } = deps
  // 画布单镜 Run 不在 list 里（一次 ↑ 一个），只看还没收尾的那几个：没人在等的交给观察者。
  deps.recoverOrphans(projectId)
  // 先跑崩溃恢复（legacy / 多镜 / 没拿到任务号的 submitting → submission_unknown），再读列表与观察，
  // 避免 observe 循环读到恢复前的旧状态或把待对账 Run 错落成别的终态。
  try {
    await deps.resumeUnfinishedRuns(projectId)
  } catch (error) {
    logWarn('production-run', 'resume-unfinished-runs-failed', undefined, error)
  }
  let runs: ProductionRun[] = []
  let withdrawnIds: ReadonlySet<string> = new Set()
  try {
    runs = deps.listRuns(projectId)
    withdrawnIds = await deps.withdrawStale(projectId, runs)
  } catch (error) {
    logWarn('production-run', 'stale-presentation-sweep-failed', undefined, error)
  }
  try {
    for (const listed of runs) {
      let run: ProductionRun | null = listed
      try {
        if (withdrawnIds.has(listed.runId)) run = deps.readRun(projectId, listed.runId)
      } catch {
        continue
      }
      // 已取消/已完成的 Run 若手上还有交给供应商的活（钱已花出）仍往下走，其余跳过。
      if (!run || ((run.status === 'cancelled' || run.status === 'completed') && !runWantsDriver(run))) continue
      await deps.reconcileExistingCanvas(projectId, run.runId)
      if (run.status === 'completed' && !runWantsDriver(run)) continue
      const isSemanticSingleShot = run.playbook.name === 'generation.single-shot'
        && run.generationPlan?.operationId === run.runId
        && !run.generationPlan.shots?.length
      if (isSemanticSingleShot) {
        const refreshed = deps.readRun(projectId, run.runId) ?? run
        // 与观察者「歇一歇再问」用同一个判据（生命周期 owner 的 hasWorkToWatch）：只要还有拿着任务号、
        // 还没结论的在途作业，就先续盯它，不让上一轮的 ready / needs_attention 提前把整笔 Run 落定。
        if (hasWorkToWatch(refreshed)) {
          deps.observeSingleShot(refreshed, projectId, run.runId)
          continue
        }
        if (queuedForProvider(latestJobForShot(refreshed))) {
          deps.kickSchedulerForRun(projectId, run.runId)
          continue
        }
        const readyJob = refreshed.jobs.find((job) => isProductionJobDone(job.status))
        const readyArtifact = readyJob
          ? refreshed.artifacts.find((artifact) => artifact.jobId === readyJob.jobId
            && isProductionArtifactReady(artifact.status)
            && Boolean(artifact.contentHash)
            && Boolean(artifact.projectRelativePath || artifact.thumbnailRelativePath))
          : undefined
        if (readyJob && readyArtifact) {
          deps.settleSingleShotCompleted(projectId, run.runId, { jobId: readyJob.jobId, artifactId: readyArtifact.artifactId })
          continue
        }
        const attentionJob = refreshed.jobs.find((job) => job.status === 'needs_attention')
        if (attentionJob || refreshed.status === 'needs_attention') {
          deps.settleSingleShotAttention(projectId, run.runId, attentionJob?.jobId)
          continue
        }
        continue
      }
      if (!run.generationPlan?.shots || run.generationPlan.shots.length === 0) continue
      deps.kickSchedulerForRun(projectId, run.runId)
    }
  } catch (error) {
    logWarn('production-run', 'open-project-canvas-reconcile-failed', undefined, error)
  }
}
