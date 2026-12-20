import { desktopT } from "../desktopStrings";
import { artifactVersionValue } from "./mcpToolResultsArtifact";
import { publicDirectionCandidates } from "./mcpOperationResult";
import {
  echoLine,
  rec,
  str,
  truncate,
  trustLabel,
  type ResultFormatContext,
  type RunOutcomeScope,
  type ToolOutcome,
} from "./mcpToolResultsFormat";
import { isStillAtProvider } from "../productionRun/productionRunLifecycle";
import { RUN_STATUS_HINT } from "./mcpToolResultsRunHints";
import type { ProductionJobStatus } from "../productionRun/productionRunTypes";
import { unsubmittedStopLine, userStopDetailsForControl, userStopTextLines } from "./mcpToolResultsUserStop";

export function buildRunStartOutcome(
  ctx: ResultFormatContext,
  args: Record<string, unknown>,
  value: Record<string, unknown>,
  scope: RunOutcomeScope,
): ToolOutcome {
  const { runId, projectId, openInNomi, openLine } = scope;
  const brief = rec(args.brief);
  const goal = str(brief.goal);
  const duration = typeof brief.durationSeconds === "number" ? `${brief.durationSeconds}s` : null;
  const echo = echoLine([
    str(args.playbook) || null,
    goal ? `${desktopT("run.goal", {}, ctx.locale)}「${truncate(goal)}」` : null,
    duration,
  ]);
  const trustLevel = str(value.trustLevel) || "key_confirm";
  const text =
    [
      `✓ ${desktopT("run.created", {}, ctx.locale)} ${runId} · ${desktopT("run.nothingSpent", {}, ctx.locale)}`,
      echo ? `  ${echo}` : null,
      `  ${desktopT("run.trust", {}, ctx.locale)}：${trustLabel(ctx, trustLevel)}`,
      trustLevel === "budget_only"
        ? desktopT("run.budgetOnlyDraft", {}, ctx.locale)
        : desktopT("run.nextDirection", {}, ctx.locale),
    ]
      .filter(Boolean)
      .join("\n") + openLine;
  return {
    text,
    outcome: {
      kind: "run_draft",
      runId,
      projectId,
      trustLevel,
      params: { playbook: str(args.playbook), goal, durationSeconds: brief.durationSeconds ?? null },
      nextActions: ["pick_direction"],
      openInNomi: openInNomi || null,
    },
  };
}

export function buildStoryboardMaterializeOutcome(
  ctx: ResultFormatContext,
  args: Record<string, unknown>,
  value: Record<string, unknown>,
  scope: RunOutcomeScope,
): ToolOutcome {
  const { runId, projectId, openInNomi, openLine } = scope;
  const artifactId = str(value.artifactId) || str(args.artifactId);
  const rawArtifactVersion = value.artifactVersion;
  const version =
    artifactVersionValue(value) ??
    (Number.isInteger(rawArtifactVersion) && Number(rawArtifactVersion) > 0 ? Number(rawArtifactVersion) : null);
  const createdNodeIds = Array.isArray(value.createdNodeIds)
    ? value.createdNodeIds.filter((nodeId): nodeId is string => typeof nodeId === "string" && Boolean(nodeId.trim()))
    : [];
  const bindings = Array.isArray(value.bindings) ? value.bindings : [];
  const text =
    [
      `✓ ${desktopT("run.materialized", {}, ctx.locale)} · ${artifactId}`,
      version !== null ? `${desktopT("run.version", {}, ctx.locale)} ${version}` : null,
      `${desktopT("run.nodes", {}, ctx.locale)} ${createdNodeIds.length} · ${desktopT("run.bindings", {}, ctx.locale)} ${bindings.length}`,
      createdNodeIds.length
        ? `${desktopT("run.nodeIds", {}, ctx.locale)} ${createdNodeIds.slice(0, 12).join(", ")}${createdNodeIds.length > 12 ? "…" : ""}`
        : null,
      desktopT("run.noSpend", {}, ctx.locale),
    ]
      .filter(Boolean)
      .join("\n") + openLine;
  return {
    text,
    outcome: {
      kind: "storyboard_materialized",
      operation: "materialize",
      runId,
      projectId,
      artifactId,
      ...(version !== null ? { version } : {}),
      createdNodeIds,
      bindingCount: bindings.length,
      status: str(value.status) || null,
      nextActions: ["open_in_nomi", "approve_contract"],
      openInNomi: openInNomi || null,
    },
  };
}

export function buildRunControlOutcome(
  ctx: ResultFormatContext,
  args: Record<string, unknown>,
  value: Record<string, unknown>,
  scope: RunOutcomeScope,
): ToolOutcome {
  const { runId, projectId, openLine } = scope;
  const action = str(args.action);
  if (action === "set_trust") {
    const trustLevel = str(args.trustLevel) || "key_confirm";
    const text =
      [
        `✓ ${desktopT("run.trustChanged", {}, ctx.locale)}：${trustLabel(ctx, trustLevel)} · ${runId}`,
        trustLevel === "budget_only"
          ? desktopT("run.budgetOnly", {}, ctx.locale)
          : trustLevel === "confirm_all"
            ? desktopT("run.confirmAll", {}, ctx.locale)
            : desktopT("run.keyConfirm", {}, ctx.locale),
      ]
        .filter(Boolean)
        .join("\n") + openLine;
    return {
      text,
      outcome: { kind: "run_control", runId, projectId, action: "set_trust", trustLevel, nextActions: [] },
    };
  }
  const refusedResume = rec(value.resume);
  if (action === "resume" && refusedResume.outcome === "nothing_to_resume") {
    const removed = Array.isArray(refusedResume.removed) ? refusedResume.removed.map(String) : [];
    const canvasShots = Array.isArray(refusedResume.canvas) ? refusedResume.canvas.map(String) : [];
    const failedShots = Array.isArray(refusedResume.failed) ? refusedResume.failed.map(String) : [];
    const why = [
      removed.length
        ? desktopT("run.removed", { count: removed.length }, ctx.locale)
        : null,
      canvasShots.length
        ? desktopT("run.canvas", { count: canvasShots.length }, ctx.locale)
        : null,
      failedShots.length
        ? desktopT("run.failed", { count: failedShots.length }, ctx.locale)
        : null,
    ]
      .filter(Boolean)
      .join(desktopT("run.separator", {}, ctx.locale));
    return {
      text:
        [
          desktopT("run.noneLeft", { runId }, ctx.locale),
          why || null,
          desktopT("run.generateDirectly", {}, ctx.locale),
        ]
          .filter(Boolean)
          .join("\n") + openLine,
      outcome: {
        kind: "run_control",
        runId,
        projectId,
        action,
        status: str(value.status) || null,
        resumed: false,
        reason: "nothing_to_resume",
        removedShots: removed,
        canvasShots,
        failedShots,
        dispatching: 0,
        nextActions: [],
      },
    };
  }
  const status = str(value.status);
  const hint = RUN_STATUS_HINT[status];
  const budget = rec(value.budget);
  const jobsArr = Array.isArray(value.jobs) ? (value.jobs as Array<Record<string, unknown>>) : [];
  const inFlight = jobsArr.filter((job) =>
    isStillAtProvider({ status: str(job.status) as ProductionJobStatus }),
  ).length;
  const done =
    action === "pause"
      ? status === "pausing"
        ? desktopT("run.pausing", {}, ctx.locale)
        : desktopT("run.paused", {}, ctx.locale)
      : action === "resume"
        ? desktopT("run.resumed", {}, ctx.locale)
        : action === "cancel"
          ? desktopT("run.cancelled", {}, ctx.locale)
          : `✓ ${action}`;
  const stopDetails = userStopDetailsForControl(ctx, value, action, hint?.action);
  const exposure =
    inFlight > 0 && (action === "pause" || action === "cancel")
      ? desktopT("run.exposure", { inFlight, pause: action === "pause" ? desktopT("run.pauseAfterwards", {}, ctx.locale) : "" }, ctx.locale)
      : null;
  const text =
    [
      `${done} · ${runId}${str(value.stageId) ? ` · ${str(value.stageId)}` : ""}`,
      exposure,
      ...userStopTextLines(ctx, stopDetails, hint),
      echoLine([
        typeof budget.actual === "number" ? `${desktopT("run.spent", {}, ctx.locale)} ${budget.actual}` : null,
        unsubmittedStopLine(ctx, action, Boolean(stopDetails.stoppedShots)),
        action === "cancel" ? desktopT("run.kept", {}, ctx.locale) : null,
      ]),
    ]
      .filter(Boolean)
      .join("\n") + openLine;
  return {
    text,
    outcome: {
      kind: "run_control",
      runId,
      projectId,
      action,
      status: status || null,
      budget: { actual: budget.actual ?? null },
      inFlightJobs: inFlight,
      ...(stopDetails.stoppedShots ? { stoppedShots: stopDetails.stoppedShots } : {}),
      nextActions: stopDetails.nextActions,
    },
  };
}

export function buildGateDecisionOutcome(
  ctx: ResultFormatContext,
  args: Record<string, unknown>,
  value: Record<string, unknown>,
  scope: RunOutcomeScope,
): ToolOutcome {
  const { runId, projectId, openInNomi, openLine } = scope;
  const decision = str(args.decision);
  const gateId = str(args.gateId);
  const status = str(value.status);
  const hint = RUN_STATUS_HINT[status];
  const isDirection = gateId.startsWith("gate-direction-");
  const gates = Array.isArray(value.gates) ? (value.gates as Array<Record<string, unknown>>) : [];
  const decidedGate = gates.find((item) => str(item.gateId) === gateId);
  const gateCandidates = publicDirectionCandidates(decidedGate?.directionCandidates);
  const chosenKey = str(args.choiceKey) || (decidedGate ? str(decidedGate.decidedChoiceKey) : "");
  const chosen =
    isDirection && chosenKey ? gateCandidates.find((candidate) => candidate.key === chosenKey) : undefined;
  const isSample = gateId.startsWith("gate-sample-");
  const isCheckpoint = gateId.startsWith("gate-anchor-checkpoint-");
  const head =
    decision === "approved"
      ? isDirection
        ? desktopT("run.directionApproved", {}, ctx.locale)
        : isSample
          ? desktopT("run.sampleApproved", {}, ctx.locale)
          : isCheckpoint
            ? desktopT("run.stillsApproved", {}, ctx.locale)
            : desktopT("run.approved", {}, ctx.locale)
      : isSample
        ? desktopT("run.sampleRejected", {}, ctx.locale)
        : isCheckpoint
          ? desktopT("run.stillsRejected", {}, ctx.locale)
          : desktopT("run.rejected", {}, ctx.locale);
  const text =
    [
      `${head} · ${gateId}`,
      chosen ? `  ${chosen.title} —— ${chosen.oneLiner}` : null,
      decision === "rejected" && isDirection
        ? desktopT("run.directionRetry", {}, ctx.locale)
        : null,
      decision === "rejected" && isSample
        ? desktopT("run.sampleRetry", {}, ctx.locale)
        : null,
      decision === "approved" && isCheckpoint
        ? desktopT("run.stillsStarted", {}, ctx.locale)
        : null,
      decision === "rejected" && isCheckpoint
        ? desktopT("run.stillsRetry", {}, ctx.locale)
        : null,
      hint ? desktopT(hint.next, hint.values, ctx.locale) : null,
    ]
      .filter(Boolean)
      .join("\n") + openLine;
  return {
    text,
    outcome: {
      kind: "gate_decision",
      runId,
      projectId,
      gateId,
      decision,
      ...(chosen ? { choiceKey: chosen.key } : {}),
      status: status || null,
      nextActions: hint ? [hint.action] : [],
      openInNomi: openInNomi || null,
    },
  };
}
