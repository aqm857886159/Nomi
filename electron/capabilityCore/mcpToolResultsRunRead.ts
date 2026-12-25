import { desktopT } from "../desktopStrings";
import { sanitizeCapabilityErrorText, toolField } from "../shared/agentCapabilities/capabilityErrorProjection";
import { safeNomiDeepLink } from "./mcpToolResultsArtifact";
import { publicDirectionCandidates, safeArtifactPreviewUrl } from "./mcpOperationResult";
import type { ProductionDirectionCandidate } from "../productionRun/productionRunTypes";
import {
  echoLine,
  rec,
  str,
  trustLabel,
  type ResultFormatContext,
  type RunOutcomeScope,
  type ToolOutcome,
} from "./mcpToolResultsFormat";
import {
  formatBatchProgressLines,
  landingHint,
  readBatchProgress,
  stopReasonOf,
  stalledDraftHint,
  RUN_STATUS_HINT,
  STOP_REASON_HINT,
} from "./mcpToolResultsRunHints";
import { isAnchorCheckpointGate } from "../productionRun/anchorCheckpoint";
import { projectGenerationRecovery } from "./generationRecoveryProjection";
import { userStopDetailsForRun, userStopTextLines } from "./mcpToolResultsUserStop";

/** B1：从投影里挑出「waiting 的方向门 + 其候选」（用于转述三选一 + 结构化字段）。 */
function waitingDirectionGate(
  value: Record<string, unknown>,
): { gateId: string; candidates: ProductionDirectionCandidate[] } | null {
  const gates = Array.isArray(value.gates) ? (value.gates as Array<Record<string, unknown>>) : [];
  const gate = gates.find((item) => str(item.gateId).startsWith("gate-direction-") && str(item.status) === "waiting");
  if (!gate) return null;
  return { gateId: str(gate.gateId), candidates: publicDirectionCandidates(gate.directionCandidates) };
}

/** B1：候选清单转述（每行一句话方向 + 兜底「都不要，我来描述」）——给模型走 elicitation 前的原材料。 */
function directionCandidateLines(ctx: ResultFormatContext, candidates: ProductionDirectionCandidate[]): string[] {
  if (!candidates.length) return [];
  return [
    desktopT("run.pickDirection", {}, ctx.locale),
    ...candidates.map((candidate) => `  · ${candidate.title} —— ${candidate.oneLiner}`),
    `  · ${desktopT("run.none", {}, ctx.locale)}`,
  ];
}

/** B2：waiting 的样片门 id（首镜出来了，等用户过目）。 */
function waitingSampleGateId(value: Record<string, unknown>): string | null {
  const gates = Array.isArray(value.gates) ? (value.gates as Array<Record<string, unknown>>) : [];
  const gate = gates.find((item) => str(item.gateId).startsWith("gate-sample-") && str(item.status) === "waiting");
  return gate ? str(gate.gateId) : null;
}

/** P4 §3.2：waiting 的锚定妆照检查点（定妆照就绪，等真人过目后开拍镜头批）。 */
function waitingAnchorCheckpointGate(value: Record<string, unknown>): { gateId: string; jobIds: string[] } | null {
  const gates = Array.isArray(value.gates) ? (value.gates as Array<Record<string, unknown>>) : [];
  const gate = gates.find(
    (item) =>
      isAnchorCheckpointGate({ gateId: str(item.gateId), scope: str(item.scope) }) && str(item.status) === "waiting",
  );
  if (!gate) return null;
  const jobIds = Array.isArray(gate.jobIds) ? gate.jobIds.map((id) => str(id)).filter(Boolean) : [];
  return { gateId: str(gate.gateId), jobIds };
}

function waitingShotGate(value: Record<string, unknown>): {
  gateId: string;
  jobId: string;
  index: number;
  nodeId: string;
  provider: string;
  model: string;
} | null {
  const gates = Array.isArray(value.gates) ? (value.gates as Array<Record<string, unknown>>) : [];
  const jobs = Array.isArray(value.jobs) ? (value.jobs as Array<Record<string, unknown>>) : [];
  const gate = gates.find(
    (item) =>
      str(item.gateId).startsWith("gate-shot-") && str(item.scope) === "job_set" && str(item.status) === "waiting",
  );
  const jobId = gate && Array.isArray(gate.jobIds) ? str(gate.jobIds[0]) : "";
  const index = jobs.findIndex((job) => str(job.jobId) === jobId);
  const job = index >= 0 ? jobs[index] : null;
  if (!gate || !jobId || !job) return null;
  return {
    gateId: str(gate.gateId),
    jobId,
    index: index + 1,
    nodeId: str(job.nodeId) || jobId,
    provider: str(job.provider),
    model: str(job.model),
  };
}

export function buildRunReadOutcome(
  ctx: ResultFormatContext,
  value: Record<string, unknown>,
  scope: RunOutcomeScope,
): ToolOutcome {
  const { runId, projectId, openInNomi, openLine } = scope;
  const batchProgress = readBatchProgress(value.batchProgress);
  const status = str(value.status) || "unknown";
  const stopReason = stopReasonOf(value);
  const hint = batchProgress
    ? undefined
    : stalledDraftHint(value) ??
      (status === "needs_attention" && stopReason
        ? stopReason === "landing_failed"
          ? (landingHint(value, ctx.locale) ?? STOP_REASON_HINT.landing_failed)
          : STOP_REASON_HINT[stopReason]
        : RUN_STATUS_HINT[status]);
  const artifacts = Array.isArray(value.artifacts) ? (value.artifacts as Array<Record<string, unknown>>) : [];
  const latest = artifacts.at(-1);
  const preview = latest ? rec(latest.preview) : {};
  const stopDetails = userStopDetailsForRun(ctx, value, stopReason ?? "", hint?.action);
  const budget = rec(value.budget);
  const batchLines = batchProgress ? formatBatchProgressLines(batchProgress, ctx.locale) : undefined;
  const budgetLine = batchProgress
    ? null
    : echoLine([
        typeof budget.authorized === "number" ? `${desktopT("run.budget", {}, ctx.locale)} ${budget.authorized}` : null,
        typeof budget.actual === "number" ? `${desktopT("run.spent", {}, ctx.locale)} ${budget.actual}` : null,
      ]);
  const direction = waitingDirectionGate(value);
  const candidateLines = direction ? directionCandidateLines(ctx, direction.candidates) : [];
  const sampleGateId = waitingSampleGateId(value);
  const sampleLines = sampleGateId
    ? [
        desktopT("run.sampleReady", {}, ctx.locale),
        desktopT("run.sampleReview", {}, ctx.locale),
      ]
    : [];
  const checkpoint = waitingAnchorCheckpointGate(value);
  const checkpointLines = checkpoint
    ? [
        desktopT("run.stillsReady", {}, ctx.locale),
        desktopT("run.stillsReview", { gateId: checkpoint.gateId }, ctx.locale),
      ]
    : [];
  const shotGate = waitingShotGate(value);
  const shotTarget = shotGate ? [shotGate.provider, shotGate.model].filter(Boolean).join(" · ") : "";
  const shotLines = shotGate
    ? [
        desktopT("run.shotWaiting", { index: shotGate.index, nodeId: shotGate.nodeId }, ctx.locale),
        desktopT("run.shotReview", { target: shotTarget ? shotTarget + desktopT("run.separator", {}, ctx.locale) : "" }, ctx.locale),
      ]
    : [];
  const jobsArr = Array.isArray(value.jobs) ? (value.jobs as Array<Record<string, unknown>>) : [];
  const unknownJobs = jobsArr.filter((job) => str(job.status) === "submission_unknown");
  const recoveryProfile =
    value.providerCapabilityProfile === "full_recovery" || value.providerCapabilityProfile === "observe_only"
      ? value.providerCapabilityProfile
      : "submit_only";
  const recovery = unknownJobs.length
    ? projectGenerationRecovery({ state: "submission_unknown", profile: recoveryProfile, locale: ctx.locale })
    : undefined;
  const reconciliationLines = unknownJobs.length
    ? [
        desktopT("run.reconciling", { count: unknownJobs.length }, ctx.locale),
        `  ${recovery?.message}`,
        ...unknownJobs.map((job) => {
          const meta =
            job.metadata && typeof job.metadata === "object" ? (job.metadata as Record<string, unknown>) : {};
          const label = str(meta.shotId) || str(job.shotId) || str(job.jobId);
          return desktopT("run.unknownJob", { label }, ctx.locale);
        }),
      ]
    : [];
  const trustLevel = str(value.trustLevel) || "key_confirm";
  const text =
    [
      `[Nomi] ${runId} · ${batchLines ? batchLines.label : hint ? desktopT(hint.label, hint.values, ctx.locale) : status} · ${batchProgress ? batchProgress.state : str(value.stageId) || "unknown"}`,
      budgetLine ? `  ${budgetLine}` : null,
      ...(batchLines ? batchLines.details.map((line) => `  ${line}`) : []),
      trustLevel !== "key_confirm" ? `  ${desktopT("run.trust", {}, ctx.locale)}：${trustLabel(ctx, trustLevel)}` : null,
      safeArtifactPreviewUrl(preview.url)
        ? `${desktopT("run.latestPreview", {}, ctx.locale)} ${safeArtifactPreviewUrl(preview.url)}（${str(preview.expiresAt) || desktopT("run.expiring", {}, ctx.locale)}）`
        : null,
      ...candidateLines,
      ...sampleLines,
      ...checkpointLines,
      ...shotLines,
      ...reconciliationLines,
      ...(batchLines ? batchLines.nextLines : userStopTextLines(ctx, stopDetails, hint)),
    ]
      .filter(Boolean)
      .join("\n") + openLine;
  return {
    text,
    outcome: {
      kind: "run_status",
      runId,
      projectId,
      status: batchProgress ? batchProgress.state : status,
      stopReason,
      stageId: str(value.stageId) || null,
      trustLevel,
      ...(batchProgress ? { batchProgress, readyNodeIds: batchProgress.readyNodeIds } : {}),
      ...(stopDetails.stoppedShots ? { stoppedShots: stopDetails.stoppedShots } : {}),
      budget: { authorized: budget.authorized ?? null, actual: budget.actual ?? null },
      latestPreviewUrl: safeArtifactPreviewUrl(preview.url) || null,
      ...(direction && direction.candidates.length
        ? { directionGateId: direction.gateId, directionCandidates: direction.candidates }
        : {}),
      ...(sampleGateId ? { sampleGateId } : {}),
      ...(checkpoint ? { anchorCheckpointGateId: checkpoint.gateId, anchorCheckpointJobIds: checkpoint.jobIds } : {}),
      ...(shotGate ? { shotGateId: shotGate.gateId, shotJobId: shotGate.jobId } : {}),
      ...(recovery ? { recovery } : {}),
      nextActions: recovery
        ? ["wait_reconciliation"]
        : direction && direction.candidates.length
          ? ["decide_direction"]
          : sampleGateId
            ? ["review_sample"]
            : checkpoint
              ? ["review_anchor_checkpoint"]
              : shotGate
                ? ["review_shot_in_nomi"]
                : batchProgress
                  ? [batchProgress.nextAction]
                  : stopDetails.nextActions,
      openInNomi: openInNomi || null,
    },
  };
}

export function buildRunEventsOutcome(
  ctx: ResultFormatContext,
  value: Record<string, unknown>,
  scope: Pick<RunOutcomeScope, "runId" | "projectId">,
): ToolOutcome {
  const events = Array.isArray(value.events) ? (value.events as Array<Record<string, unknown>>) : [];
  const review = desktopT("run.review", {}, ctx.locale);
  let needsReview = false;
  const lines = events.map((event) => {
    const type = toolField(event.type) || "event";
    const message = sanitizeCapabilityErrorText(str(event.message));
    if (!message || event.error || type === "failed" || type === "error") needsReview = true;
    return `[Nomi] ${type} · ${message || review}`;
  });
  const text = `${lines.length ? lines.join("\n") : `[Nomi] ${desktopT("run.noEvents", {}, ctx.locale)}`}\nnext cursor ${String(value.nextCursor ?? 0)}`;
  return {
    text,
    outcome: {
      kind: "run_events",
      runId: scope.runId,
      projectId: scope.projectId,
      eventCount: events.length,
      nextCursor: value.nextCursor ?? 0,
      nextActions: needsReview ? ["read_run"] : events.length ? [] : ["wait_or_poll"],
    },
  };
}

export function buildArtifactSummaryOutcome(
  ctx: ResultFormatContext,
  value: Record<string, unknown>,
  scope: Pick<RunOutcomeScope, "runId" | "projectId" | "openInNomi">,
): ToolOutcome {
  const preview = rec(value.preview);
  const nomiUri = str(value.nomiUri);
  const artifactOpenInNomi = safeNomiDeepLink(scope.openInNomi);
  const text =
    [
      `[Nomi] ${str(value.kind) || "artifact"} · ${str(value.status) || "unknown"} · ${str(value.artifactId)}`,
      nomiUri ? `${desktopT("run.artifact", {}, ctx.locale)} ${nomiUri}` : null,
      safeArtifactPreviewUrl(preview.url)
        ? `${desktopT("operation.preview", {}, ctx.locale)} ${safeArtifactPreviewUrl(preview.url)}（${str(preview.expiresAt) || desktopT("run.expiring", {}, ctx.locale)}）`
        : null,
    ]
      .filter(Boolean)
      .join("\n") + (artifactOpenInNomi ? `\n${desktopT("mcp.open", {}, ctx.locale)} ${artifactOpenInNomi}` : "");
  return {
    text,
    outcome: {
      kind: "artifact",
      runId: scope.runId,
      projectId: scope.projectId,
      artifactId: str(value.artifactId),
      artifactKind: str(value.kind) || null,
      previewUrl: safeArtifactPreviewUrl(preview.url) || null,
      nomiUri: nomiUri || null,
      nextActions: ["open_in_nomi"],
      openInNomi: artifactOpenInNomi || null,
    },
  };
}
