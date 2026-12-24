import { landingShotList } from "../productionRun/landingFailureCopy";
import { desktopT, type DesktopTranslationKey } from "../desktopStrings";
import type { ResultLocale } from "./mcpToolResultsFormat";
import type { ProductionRunStopReason } from "../productionRun/productionRunTypes";
import type { HandedOverBatchProgress, HandedOverShotProgress } from "../shared/productionGenerationPresentation";
function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export type RunHint = {
  label: DesktopTranslationKey;
  next: DesktopTranslationKey;
  values?: Record<string, string | number>;
  action: string;
};

/** run 状态 → 人话 + 下一步动作（状态机 productionRunState.ts 的对外翻译，缺省透传原状态）。 */
export const RUN_STATUS_HINT: Record<string, RunHint> = {
  draft: { label: "status.draft", next: "status.draft.next", action: "pick_direction" },
  awaiting_direction: { label: "status.awaiting_direction", next: "status.awaiting_direction.next", action: "pick_direction" },
  awaiting_script_review: { label: "status.awaiting_script_review", next: "status.awaiting_script_review.next", action: "review_script" },
  awaiting_storyboard_review: { label: "status.awaiting_storyboard_review", next: "status.awaiting_storyboard_review.next", action: "review_storyboard" },
  awaiting_contract: { label: "status.awaiting_contract", next: "status.awaiting_contract.next", action: "approve_contract" },
  ready: { label: "status.ready", next: "status.ready.next", action: "watch_or_pause" },
  running: { label: "status.running", next: "status.running.next", action: "watch_or_pause" },
  pausing: { label: "status.pausing", next: "status.pausing.next", action: "wait" },
  paused: { label: "status.paused", next: "status.paused.next", action: "resume_or_cancel" },
  awaiting_rough_cut_review: { label: "status.awaiting_rough_cut_review", next: "status.awaiting_rough_cut_review.next", action: "review_rough_cut" },
  needs_attention: { label: "status.needs_attention", next: "status.needs_attention.next", action: "recover" },
  completed: { label: "status.completed", next: "status.completed.next", action: "open_in_nomi" },
  cancelled: { label: "status.cancelled", next: "status.cancelled.next", action: "none" },
};

/**
 * 停着的 Run **为什么停**（Run 在停下那一刻记下的事实，投影里的 `stopReason`）→ 给 Agent 转述的人话与下一步。
 * 以前 needs_attention 一律说「有任务卡住了」，Agent 没法告诉用户是失败、要他再确认一次还是重启后要核对。
 * 穷尽：多一种停下原因而这里没表态，类型检查当场红。
 */
export const STOP_REASON_HINT: Record<
  ProductionRunStopReason | "unknown",
  RunHint
> = {
  consent_expired: { label: "stop.consent_expired", next: "stop.consent_expired.next", action: "ask_user_to_continue" },
  // 按镜头算（#1139 B1）：这里是没有逐镜事实时的兜底，只说「没放上的那几镜没发」；有逐镜事实时见 landingHint。
  landing_failed: { label: "stop.landing_failed", next: "stop.landing_failed.next", action: "ask_user_to_open_project_and_continue" },
  failed: { label: "stop.failed", next: "stop.failed.next", action: "rework_or_cancel" },
  user_paused: { label: "stop.user_paused", next: "stop.user_paused.next", action: "resume_or_cancel" },
  user_cancelled: { label: "stop.user_cancelled", next: "stop.user_cancelled.next", action: "none" },
  restart_recovery: { label: "stop.restart_recovery", next: "stop.restart_recovery.next", action: "recover" },
  unknown: { label: "stop.unknown", next: "stop.unknown.next", action: "recover" },
};

type LandingRef = { index?: unknown; title?: unknown };

/** 停在 landing_failed 的 Run：按投影里的逐镜事实说（一镜都没发出时才说「这次没有发出生成请求」）。 */
export function landingHint(value: Record<string, unknown>, locale: ResultLocale): (typeof STOP_REASON_HINT)["landing_failed"] | null {
  const landing = rec(value.landing);
  const sent = Array.isArray(landing.sent) ? (landing.sent as LandingRef[]) : null;
  const notPlaced = Array.isArray(landing.notPlaced) ? (landing.notPlaced as LandingRef[]) : null;
  if (!sent || !notPlaced) return null;
  const removed = Array.isArray(landing.removed) ? (landing.removed as LandingRef[]) : [];
  // 剩下没发的镜节点都被用户删掉了：制作流程不再派它们，「继续」也不会——如实说，别让 Agent 叫用户去点一个没用的继续。
  if (sent.length === 0 && notPlaced.length === 0 && removed.length > 0) {
    return {
      ...STOP_REASON_HINT.landing_failed,
      label: "stop.removed", next: "stop.removed.next",
      values: { removed: landingShotList(locale, removed) },
      action: "ask_user_to_generate_on_canvas",
    };
  }
  if (sent.length === 0) {
    return {
      ...STOP_REASON_HINT.landing_failed,
      label: "stop.nonePlaced", next: "stop.nonePlaced.next",
    };
  }
  return {
    ...STOP_REASON_HINT.landing_failed,
    label: "stop.partial", next: "stop.partial.next",
    values: {
      sentCount: sent.length, notPlacedCount: notPlaced.length,
      sent: landingShotList(locale, sent), notPlaced: landingShotList(locale, notPlaced),
    },
  };
}

/** 投影里的停下原因（productionRunProjections 只透出 runStopReason 读到的那一格）。不认识的词当作没给。 */
export function stopReasonOf(value: Record<string, unknown>): ProductionRunStopReason | "unknown" | null {
  const raw = value.stopReason;
  return typeof raw === "string" && Object.prototype.hasOwnProperty.call(STOP_REASON_HINT, raw)
    ? (raw as ProductionRunStopReason | "unknown")
    : null;
}
/**
 * 历史遗留的坏 Run：`draft` 且一个阶段一道门都没有——起草时用的 playbook 没实现，流水线一格都没
 * 建起来（2026-08-18 已在 repository 层堵死，见 productionPlaybooks.ts；盘上已有的仍读得到）。
 * 它永远不会自己往前走，所以转述必须说实话：不能再按 draft 的默认提示叫 agent 去「定创意方向」
 * ——根本没有方向门可定，那只会让它空转。
 */
export function stalledDraftHint(value: Record<string, unknown>): (typeof RUN_STATUS_HINT)[string] | null {
  if (str(value.status) !== "draft") return null;
  const gates = Array.isArray(value.gates) ? value.gates : [];
  const stages = Array.isArray(value.stages) ? value.stages : [];
  if (gates.length > 0 || stages.length > 0) return null;
  return {
    label: "stop.stalled", next: "stop.stalled.next",
    action: "cancel_run",
  };
}

const VALID_BATCH_STATES = new Set<HandedOverBatchProgress["state"]>([
  "awaiting_user", "not_started", "running", "needs_attention", "partial", "completed",
]);

function readShotProgressList(value: unknown): HandedOverShotProgress[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = rec(item);
    const shotId = str(row.shotId);
    if (!shotId) return [];
    const nodeId = str(row.nodeId);
    const canvasRunId = str(row.canvasRunId);
    const title = str(row.title);
    return [{ shotId, ...(nodeId ? { nodeId } : {}), ...(canvasRunId ? { canvasRunId } : {}), ...(title ? { title } : {}) }];
  });
}

export function readBatchProgress(value: unknown): HandedOverBatchProgress | undefined {
  const row = rec(value);
  const state = str(row.state) as HandedOverBatchProgress["state"];
  if (!VALID_BATCH_STATES.has(state)) return undefined;
  const budget = rec(row.budget);
  const completedShots = readShotProgressList(row.completedShots);
  const inFlightShots = readShotProgressList(row.inFlightShots);
  const attentionShots = readShotProgressList(row.attentionShots);
  const unsubmittedShots = Array.isArray(row.unsubmittedShots) ? row.unsubmittedShots.map(str).filter(Boolean) : [];
  const readyNodeIds = Array.isArray(row.readyNodeIds) ? row.readyNodeIds.map(str).filter(Boolean) : [];
  const arrangeRow = rec(row.arrangeCall);
  const arrangeNodeIds = Array.isArray(arrangeRow.nodeIds) ? arrangeRow.nodeIds.map(str).filter(Boolean) : [];
  const totalShots = typeof row.totalShots === "number" && Number.isFinite(row.totalShots)
    ? row.totalShots
    : completedShots.length + inFlightShots.length + attentionShots.length + unsubmittedShots.length;
  return {
    state,
    executionState: (str(row.executionState) || "not_started") as HandedOverBatchProgress["executionState"],
    nextAction: (str(row.nextAction) || "observe") as HandedOverBatchProgress["nextAction"],
    totalShots,
    completedShots,
    inFlightShots,
    attentionShots,
    unsubmittedShots,
    readyNodeIds,
    ...(arrangeRow.operation === "arrange_storyboard_to_timeline" && arrangeNodeIds.length > 0
      ? { arrangeCall: { tool: "nomi_canvas_edit" as const, operation: "arrange_storyboard_to_timeline" as const, nodeIds: arrangeNodeIds } }
      : {}),
    budget: {
      currency: str(budget.currency) || "CNY",
      authorized: typeof budget.authorized === "number" ? budget.authorized : null,
      actual: typeof budget.actual === "number" ? budget.actual : null,
      anySpent: budget.anySpent === true,
    },
    ...(str(row.notice) ? { notice: str(row.notice) } : {}),
  };
}

/** 交给画布的批次 progress → 双语人话（`nomi_read(target=run)` 与 `nomi_read(target=operation)` 共用同一份措辞）。 */
export function formatBatchProgressLines(
  batch: HandedOverBatchProgress,
  locale: ResultLocale,
): { label: string; details: string[]; nextLines: string[] } {
  const done = batch.completedShots.length;
  const total = batch.totalShots;
  const sep = locale === "en" ? ", " : "、";
  const label = batch.state === "completed"
    ? desktopT("batch.completed", { done, total }, locale)
    : batch.state === "running"
      ? desktopT("batch.running", { done, total, inFlight: batch.inFlightShots.length }, locale)
      : batch.state === "partial"
        ? desktopT("batch.partial", { done, total, unsubmitted: batch.unsubmittedShots.length }, locale)
        : batch.state === "needs_attention"
          ? desktopT("batch.needsAttention", { done, total, attention: batch.attentionShots.length }, locale)
          : batch.state === "awaiting_user"
            ? desktopT("batch.awaitingUser", {}, locale)
            : desktopT("batch.notStarted", {}, locale);
  const details: string[] = [];
  if (batch.budget.anySpent) {
    if (batch.budget.actual !== null) {
      details.push(desktopT("batch.spend.actual", { currency: batch.budget.currency, amount: batch.budget.actual }, locale));
    } else if (batch.budget.authorized !== null) {
      details.push(desktopT("batch.spend.authorizedPending", { currency: batch.budget.currency, amount: batch.budget.authorized }, locale));
    } else {
      details.push(desktopT("batch.spend.unknownPending", {}, locale));
    }
  }
  if (batch.completedShots.length > 0) {
    const shotText = batch.completedShots
      .map((shot) => (shot.nodeId ? `${shot.shotId} (${shot.nodeId})` : shot.shotId))
      .join(sep);
    details.push(desktopT("batch.readyShots", { shots: shotText }, locale));
  }
  const nextLines: string[] = [];
  if (batch.state === "completed" && batch.arrangeCall && batch.arrangeCall.nodeIds.length > 0) {
    nextLines.push(desktopT("batch.nextArrange", { nodeIds: JSON.stringify(batch.arrangeCall.nodeIds) }, locale));
  } else if (batch.state === "completed") {
    nextLines.push(desktopT("status.completed.next", {}, locale));
  } else if (batch.state === "running") {
    nextLines.push(desktopT("batch.nextObserve", {}, locale));
  } else if (batch.state === "partial") {
    nextLines.push(desktopT("batch.nextPartial", {}, locale));
  } else if (batch.state === "needs_attention") {
    nextLines.push(desktopT("batch.nextAttention", {}, locale));
  } else if (batch.state === "awaiting_user") {
    nextLines.push(desktopT("batch.nextAwaitUser", {}, locale));
  } else if (batch.state === "not_started") {
    nextLines.push(desktopT("batch.nextPresent", {}, locale));
  }
  return { label, details, nextLines };
}

