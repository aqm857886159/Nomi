import { jobAwaitsRetrieval } from "../shared/productionShotPhase";
import type {
  ProductionJob,
  ProductionJobStatus,
  ProductionRun,
  ProductionRunStatus,
} from "./productionRunTypes";

const JOB_TRANSITIONS: Record<ProductionJobStatus, readonly ProductionJobStatus[]> = {
  planned: ["authorization_required", "detached"],
  authorization_required: ["authorized", "needs_attention", "detached"],
  authorized: ["submit_intent_persisted", "needs_attention", "detached"],
  submit_intent_persisted: ["submitting", "submission_unknown", "needs_attention"],
  // `needs_attention`：出站层能**证明**这次请求一个字节都没写出去时，这是一个确定的失败态。
  // 在这之前 `submitting` 只有「成了」和「不知道」两条出路，于是一次根本没发生过的提交
  // 也只能被记成 `submission_unknown`（见 `submissionOutbox.markNotDispatched`）。
  submitting: ["provider_accepted", "submission_unknown", "needs_attention"],
  provider_accepted: ["polling", "retry_wait", "ready", "needs_attention", "cancel_requested"],
  polling: ["downloading", "ready", "retry_wait", "needs_attention", "cancel_requested"],
  retry_wait: ["polling", "needs_attention", "cancel_requested"],
  downloading: ["validating_technical", "needs_attention"],
  validating_technical: ["validating_content", "needs_attention"],
  validating_content: ["ready", "needs_attention"],
  ready: ["adopted"],
  adopted: [],
  submission_unknown: ["reconciling", "needs_attention", "cancel_requested", "submit_intent_persisted"],
  reconciling: ["provider_accepted", "needs_attention", "cancel_requested"],
  // `polling`：只给「只差取回」的 needs_attention 用（#975 A2）——供应商任务号还在、钱已经花了，
  // 回到轮询 = 免费再查一次、再取一次，永远不会重新提交。准不准只问 `jobAwaitsRetrieval`，这里只开这条边。
  needs_attention: ["reconciling", "polling", "cancel_requested"],
  cancel_requested: ["cancelled_remote", "detached", "too_late"],
  cancelled_remote: [],
  detached: [],
  too_late: [],
};

/** 有条件的边：平时没有这条路，条件成立才开。条件以外的走法一律抛，和表里没有的边一样。 */
type JobEdgeCondition = (job: ProductionJob, patch: Partial<ProductionJob> | undefined) => boolean;

/** 脚本受理了、手里只有本机回执、又没有查询步骤：它发没发出去得去供应商那里对，退回「结果未知」。只这一种受理过的能退。 */
const scriptWritesUnconfirmed: JobEdgeCondition = (job, patch) =>
  job.scriptWritesAnswered !== true && patch?.scriptWritesAnswered === false
  && patch.errorCode === "script_writes_unconfirmed" && patch.providerTaskId === "";

/** 供应商并发槽位占满（尚未拿到外部任务号），退回已授权态并在本机排队等待下一次自动重交。 */
const providerBusyQueued: JobEdgeCondition = (job, patch) =>
  !job.providerTaskId && !patch?.providerTaskId
  && patch?.providerBusyCount === (job.providerBusyCount ?? 0) + 1;

const CONDITIONAL_JOB_TRANSITIONS: Partial<Record<ProductionJobStatus, Partial<Record<ProductionJobStatus, JobEdgeCondition>>>> = {
  submitting: { authorized: providerBusyQueued },
  provider_accepted: { submission_unknown: scriptWritesUnconfirmed },
  polling: { submission_unknown: scriptWritesUnconfirmed },
  needs_attention: { submission_unknown: (job, patch) => jobAwaitsRetrieval(job) && scriptWritesUnconfirmed(job, patch) },
};

const RUN_TRANSITIONS: Record<ProductionRunStatus, readonly ProductionRunStatus[]> = {
  // P4 S4 adds `draft → running`: a semantic multi-shot batch (playbook `generation.single-shot`) has a
  // minimal lifecycle — it stays `draft` while the plan is edited/sealed, then the batch scheduler drives
  // it. To reuse Run pause/cancel (§3.3), the run must be `running` while the batch generates (pause
  // requires `running`). Single-shot runs never call the scheduler, so they never take this edge.
  draft: ["awaiting_direction", "awaiting_contract", "running", "cancelled"],
  awaiting_direction: ["running", "cancelled"],
  awaiting_script_review: ["running", "cancelled"],
  awaiting_storyboard_review: ["awaiting_script_review", "awaiting_contract", "cancelled"],
  awaiting_contract: ["ready", "cancelled"],
  ready: ["running", "cancelled"],
  // A semantic single-shot has no separate assemble/export stages: once its
  // one durable artifact is materialized it can truthfully settle from
  // running straight to completed. Multi-stage playbooks still use their
  // existing QA/assemble/export transitions.
  running: ["pausing", "needs_attention", "awaiting_script_review", "awaiting_storyboard_review", "awaiting_rough_cut_review", "awaiting_export", "completed", "cancelled"],
  // pausing → running：急停后、在跑的那一镜还没收尾就点了继续（不必先等它落到 paused）。
  // pausing → cancelled：暂停中任务卡只给「取消制作」这一个按钮（2026-10-07 以前这条边不在，点了只回一句英文报错）。
  // 和 running → cancelled 同一个语义：已交给供应商的那几件照样有人盯到收尾（productionRunLifecycle.runWantsDriver）。
  pausing: ["paused", "needs_attention", "running", "cancelled"],
  paused: ["running", "cancelled"],
  needs_attention: ["running", "paused", "cancelled"],
  awaiting_rough_cut_review: ["running", "awaiting_export", "cancelled"],
  awaiting_export: ["exporting", "running", "cancelled"],
  exporting: ["completed", "needs_attention"],
  completed: [],
  cancelled: [],
};

export class IllegalProductionTransitionError extends Error {
  constructor(entity: "job" | "run", from: string, to: string) {
    super(`Illegal ${entity} transition ${from} -> ${to}`);
    this.name = "IllegalProductionTransitionError";
  }
}

export function transitionJob(
  current: ProductionJob,
  status: ProductionJobStatus,
  updatedAt: string,
  patch?: Partial<ProductionJob>,
): ProductionJob {
  if (!JOB_TRANSITIONS[current.status].includes(status) && !CONDITIONAL_JOB_TRANSITIONS[current.status]?.[status]?.(current, patch)) {
    throw new IllegalProductionTransitionError("job", current.status, status);
  }
  return { ...current, status, updatedAt };
}

export function transitionRun(
  current: ProductionRun,
  status: ProductionRunStatus,
  updatedAt: string,
): ProductionRun {
  if (!RUN_TRANSITIONS[current.status].includes(status)) {
    throw new IllegalProductionTransitionError("run", current.status, status);
  }
  return { ...current, status, updatedAt };
}
