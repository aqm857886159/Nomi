import { sanitizeCapabilityErrorText, toolField } from "../shared/agentCapabilities/capabilityErrorProjection";
import { safeNomiDeepLink } from "./mcpToolResultsArtifact";
import {
  echoLine,
  L,
  rec,
  str,
  trustLabel,
  type ResultFormatContext,
  type RunOutcomeScope,
  type ToolOutcome,
} from "./mcpToolResultsFormat";
import { landingHint, stopReasonOf, stalledDraftHint, RUN_STATUS_HINT, STOP_REASON_HINT } from "./mcpToolResultsRunHints";
import { isAnchorCheckpointGate } from "../productionRun/anchorCheckpoint";
import { projectGenerationRecovery } from "./generationRecoveryProjection";
import { userStopDetailsForRun, userStopTextLines } from "./mcpToolResultsUserStop";

type DirectionCandidate = { key: string; title: string; oneLiner: string };

/** B1：从投影里挑出「waiting 的方向门 + 其候选」（用于转述三选一 + 结构化字段）。 */
function waitingDirectionGate(
  value: Record<string, unknown>,
): { gateId: string; candidates: DirectionCandidate[] } | null {
  const gates = Array.isArray(value.gates) ? (value.gates as Array<Record<string, unknown>>) : [];
  const gate = gates.find((item) => str(item.gateId).startsWith("gate-direction-") && str(item.status) === "waiting");
  if (!gate) return null;
  const rawCandidates = Array.isArray(gate.directionCandidates)
    ? (gate.directionCandidates as Array<Record<string, unknown>>)
    : [];
  const candidates = rawCandidates
    .map((candidate) => ({ key: str(candidate.key), title: str(candidate.title), oneLiner: str(candidate.oneLiner) }))
    .filter((candidate) => candidate.key && candidate.title);
  return { gateId: str(gate.gateId), candidates };
}

/** B1：候选清单转述（每行一句话方向 + 兜底「都不要，我来描述」）——给模型走 elicitation 前的原材料。 */
function directionCandidateLines(ctx: ResultFormatContext, candidates: DirectionCandidate[]): string[] {
  if (!candidates.length) return [];
  return [
    L(ctx, "定方向（三选一，选完我再拟分镜）：", "Pick a direction (choose one; I will draft the storyboard after):"),
    ...candidates.map((candidate) => `  · ${candidate.title} —— ${candidate.oneLiner}`),
    `  · ${L(ctx, "都不要，我来描述", "None of these — I will describe my own")}`,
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
  const status = str(value.status) || "unknown";
  const stopReason = stopReasonOf(value);
  const hint =
    stalledDraftHint(value) ??
    (status === "needs_attention" && stopReason
      ? stopReason === "landing_failed"
        ? (landingHint(value) ?? STOP_REASON_HINT.landing_failed)
        : STOP_REASON_HINT[stopReason]
      : RUN_STATUS_HINT[status]);
  const artifacts = Array.isArray(value.artifacts) ? (value.artifacts as Array<Record<string, unknown>>) : [];
  const latest = artifacts.at(-1);
  const preview = latest ? rec(latest.preview) : {};
  const stopDetails = userStopDetailsForRun(ctx, value, stopReason ?? "", hint?.action);
  const budget = rec(value.budget);
  const budgetLine = echoLine([
    typeof budget.authorized === "number" ? `${L(ctx, "预算上限", "budget cap")} ${budget.authorized}` : null,
    typeof budget.actual === "number" ? `${L(ctx, "已花费", "spent")} ${budget.actual}` : null,
  ]);
  const direction = waitingDirectionGate(value);
  const candidateLines = direction ? directionCandidateLines(ctx, direction.candidates) : [];
  const sampleGateId = waitingSampleGateId(value);
  const sampleLines = sampleGateId
    ? [
        L(
          ctx,
          "样片就绪：首镜已生成，先过目再批量剩余镜头。",
          "Sample ready: the first shot is generated — review it before the full batch.",
        ),
        L(
          ctx,
          "  满意就批准继续；想改风格就否决（会暂停，改提示词后可继续）。",
          "  Approve to continue, or reject to pause and adjust the prompt.",
        ),
      ]
    : [];
  const checkpoint = waitingAnchorCheckpointGate(value);
  const checkpointLines = checkpoint
    ? [
        L(
          ctx,
          "定妆照就绪：先过目再开拍。用 nomi_read（target=artifact）逐张预览本门 jobIds 对应的 artifacts，展示给用户看。",
          "Character stills ready: review before shooting. Preview the artifacts matching this gate's jobIds via nomi_read (target=artifact) and show them to the user.",
        ),
        L(
          ctx,
          `  满意 → nomi_run_gate（action=decide, decision=approved）开拍剩余镜头（在已批预算内，不新增授权）；不满意 → rejected 停在检查点，可重出形象。门 id：${checkpoint.gateId}`,
          `  Happy → nomi_run_gate (action=decide, decision=approved) starts the remaining shots (within the approved budget, no new authorization); otherwise rejected keeps the batch parked for a re-shoot. Gate id: ${checkpoint.gateId}`,
        ),
      ]
    : [];
  const shotGate = waitingShotGate(value);
  const shotTarget = shotGate ? [shotGate.provider, shotGate.model].filter(Boolean).join(" · ") : "";
  const shotLines = shotGate
    ? [
        L(
          ctx,
          `第 ${shotGate.index} 镜（${shotGate.nodeId}）提交前正在等你确认。`,
          `Shot ${shotGate.index} (${shotGate.nodeId}) is waiting for approval before provider submission.`,
        ),
        L(
          ctx,
          `  ${shotTarget ? `${shotTarget}；` : ""}批准前不会调用供应商，也不会产生这镜的费用。请回 Nomi 决定。`,
          `  ${shotTarget ? `${shotTarget}; ` : ""}no provider call or charge occurs before approval. Decide in Nomi.`,
        ),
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
        L(
          ctx,
          `有 ${unknownJobs.length} 个任务的供应商状态还没核实；正在等待对账，Nomi 不会自动重提。`,
          `${unknownJobs.length} job(s) have an unverified provider state; waiting for reconciliation and no automatic resubmit.`,
        ),
        `  ${recovery?.message}`,
        ...unknownJobs.map((job) => {
          const meta =
            job.metadata && typeof job.metadata === "object" ? (job.metadata as Record<string, unknown>) : {};
          const label = str(meta.shotId) || str(job.shotId) || str(job.jobId);
          return L(
            ctx,
            `  ${label} 结果未知，服务商可能已经收下；不要再调用 generate 生成它；请让用户去服务商后台核对，要不要重新生成由用户在任务中心决定。`,
            `  ${label}: outcome unknown, the provider may have already received it; do not call generate for it again; ask the user to check the provider dashboard, and leave the decision to generate again to the user in the task center.`,
          );
        }),
      ]
    : [];
  const trustLevel = str(value.trustLevel) || "key_confirm";
  const text =
    [
      `[Nomi] ${runId} · ${hint ? L(ctx, hint.zh, hint.en) : status} · ${str(value.stageId) || "unknown"}`,
      budgetLine ? `  ${budgetLine}` : null,
      trustLevel !== "key_confirm" ? `  ${L(ctx, "信任档位", "Trust level")}：${trustLabel(ctx, trustLevel)}` : null,
      preview.url
        ? `${L(ctx, "最新预览", "Latest preview")} ${str(preview.url)}（${str(preview.expiresAt) || L(ctx, "限时", "expiring")}）`
        : null,
      ...candidateLines,
      ...sampleLines,
      ...checkpointLines,
      ...shotLines,
      ...reconciliationLines,
      ...userStopTextLines(ctx, stopDetails, hint),
    ]
      .filter(Boolean)
      .join("\n") + openLine;
  return {
    text,
    outcome: {
      kind: "run_status",
      runId,
      projectId,
      status,
      stopReason,
      stageId: str(value.stageId) || null,
      trustLevel,
      ...(stopDetails.stoppedShots ? { stoppedShots: stopDetails.stoppedShots } : {}),
      budget: { authorized: budget.authorized ?? null, actual: budget.actual ?? null },
      latestPreviewUrl: str(preview.url) || null,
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
  const review = L(ctx, "请用 nomi_read（target=run）核对任务状态。", "Check the run status with nomi_read (target=run).");
  let needsReview = false;
  const lines = events.map((event) => {
    const type = toolField(event.type) || "event";
    const message = sanitizeCapabilityErrorText(str(event.message));
    if (!message || event.error || type === "failed" || type === "error") needsReview = true;
    return `[Nomi] ${type} · ${message || review}`;
  });
  const text = `${lines.length ? lines.join("\n") : `[Nomi] ${L(ctx, "暂无新的重要事件", "no new meaningful events")}`}\nnext cursor ${String(value.nextCursor ?? 0)}`;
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
      nomiUri ? `${L(ctx, "产物", "Artifact")} ${nomiUri}` : null,
      preview.url
        ? `${L(ctx, "预览", "Preview")} ${str(preview.url)}（${str(preview.expiresAt) || L(ctx, "限时", "expiring")}）`
        : null,
    ]
      .filter(Boolean)
      .join("\n") + (artifactOpenInNomi ? `\n${L(ctx, "在 Nomi 打开", "Open in Nomi")} ${artifactOpenInNomi}` : "");
  return {
    text,
    outcome: {
      kind: "artifact",
      runId: scope.runId,
      projectId: scope.projectId,
      artifactId: str(value.artifactId),
      artifactKind: str(value.kind) || null,
      previewUrl: str(preview.url) || null,
      nomiUri: nomiUri || null,
      nextActions: ["open_in_nomi"],
      openInNomi: artifactOpenInNomi || null,
    },
  };
}
