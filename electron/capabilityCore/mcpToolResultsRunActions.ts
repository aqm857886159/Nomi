import { artifactVersionValue } from "./mcpToolResultsArtifact";
import {
  echoLine,
  L,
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
    goal ? `${L(ctx, "目标", "goal")}「${truncate(goal)}」` : null,
    duration,
  ]);
  const trustLevel = str(value.trustLevel) || "key_confirm";
  const text =
    [
      `✓ ${L(ctx, "制作草稿已创建", "Production draft created")} ${runId} · ${L(ctx, "未花费", "nothing spent")}`,
      echo ? `  ${echo}` : null,
      `  ${L(ctx, "信任档位", "Trust level")}：${trustLabel(ctx, trustLevel)}`,
      trustLevel === "budget_only"
        ? L(
            ctx,
            "还没批准预算，也没有调用付费生成。已按「只管钱」自动跳过创意与样片门，下一步等预算门。",
            "No budget approved and no paid generation yet. Under budget-only, creative and sample gates auto-approve — next stop is the budget gate.",
          )
        : L(
            ctx,
            "还没批准预算，也没有调用付费生成。下一步：定创意方向。",
            "No budget approved and no paid generation yet. Next: settle the creative direction.",
          ),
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
      `✓ ${L(ctx, "分镜已落到 Nomi 画布", "Storyboard materialized into the Nomi canvas")} · ${artifactId}`,
      version !== null ? `${L(ctx, "分镜版本", "storyboard version")} ${version}` : null,
      `${L(ctx, "画布节点", "canvas nodes")} ${createdNodeIds.length} · ${L(ctx, "制作绑定", "production bindings")} ${bindings.length}`,
      createdNodeIds.length
        ? `${L(ctx, "节点 id", "node ids")} ${createdNodeIds.slice(0, 12).join(", ")}${createdNodeIds.length > 12 ? "…" : ""}`
        : null,
      L(
        ctx,
        "还没有批准预算，也没有调用付费模型；下一步在 Nomi 查看画布并批准制作合同。",
        "No budget was approved and no paid model was called; next, review the canvas in Nomi and approve the production contract.",
      ),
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
        `✓ ${L(ctx, "信任档位已改为", "Trust level set to")}：${trustLabel(ctx, trustLevel)} · ${runId}`,
        trustLevel === "budget_only"
          ? L(
              ctx,
              "接下来的创意方向门与样片门会自动通过；预算门仍会请示，不会偷偷花钱。",
              "Creative direction and sample gates will auto-approve from here; the budget gate still asks — nothing is spent silently.",
            )
          : trustLevel === "confirm_all"
            ? L(ctx, "每镜提交前都会停下确认。", "The run will stop before each shot for confirmation.")
            : L(ctx, "五门全开，逐项确认。", "All gates are on; you confirm each step."),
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
        ? L(
            ctx,
            `${removed.length} 镜的节点已从画布上删掉，不会再派`,
            `${removed.length} shot(s) were deleted from the canvas and will not be sent`,
          )
        : null,
      canvasShots.length
        ? L(
            ctx,
            `${canvasShots.length} 镜已经在画布上直接生成，制作流程不再派`,
            `${canvasShots.length} shot(s) are being generated directly on the canvas and will not be sent by this batch`,
          )
        : null,
      failedShots.length
        ? L(
            ctx,
            `${failedShots.length} 镜已经失败或要核对，要在那一镜上单独处理`,
            `${failedShots.length} shot(s) failed or need checking and must be handled on that shot`,
          )
        : null,
    ]
      .filter(Boolean)
      .join(L(ctx, "；", "; "));
    return {
      text:
        [
          L(
            ctx,
            `没有可继续的 · ${runId}：这一批剩下的镜一镜都不会再派，这次没有发出生成请求`,
            `Nothing to continue · ${runId}: no remaining shot in this batch will be sent; no generation request was made`,
          ),
          why || null,
          L(ctx, "要生成就在画布上直接生成那一镜", "To generate it, generate that shot directly on the canvas"),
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
        ? L(ctx, "✓ 正在暂停", "✓ Pausing")
        : L(ctx, "✓ 已暂停", "✓ Paused")
      : action === "resume"
        ? L(ctx, "✓ 已继续", "✓ Resumed")
        : action === "cancel"
          ? L(ctx, "✓ 已取消", "✓ Cancelled")
          : `✓ ${action}`;
  const stopDetails = userStopDetailsForControl(ctx, value, action, hint?.action);
  const exposure =
    inFlight > 0 && (action === "pause" || action === "cancel")
      ? L(
          ctx,
          `⚠ ${inFlight} 个已提交的任务无法撤回，会跑完并计费${action === "pause" ? "；完成后自动落停" : ""}（结果保留，不浪费已花的钱）`,
          `⚠ ${inFlight} submitted job(s) cannot be recalled and will finish and bill${action === "pause" ? "; the run settles to paused afterwards" : ""} (results are kept)`,
        )
      : null;
  const text =
    [
      `${done} · ${runId}${str(value.stageId) ? ` · ${str(value.stageId)}` : ""}`,
      exposure,
      ...userStopTextLines(ctx, stopDetails, hint),
      echoLine([
        typeof budget.actual === "number" ? `${L(ctx, "已花费", "spent")} ${budget.actual}` : null,
        unsubmittedStopLine(ctx, action, Boolean(stopDetails.stoppedShots)),
        action === "cancel" ? L(ctx, "已完成的产物保留在项目里", "finished artifacts stay in the project") : null,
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
  const gateCandidates =
    decidedGate && Array.isArray(decidedGate.directionCandidates)
      ? (decidedGate.directionCandidates as Array<Record<string, unknown>>).map((candidate) => ({
          key: str(candidate.key),
          title: str(candidate.title),
          oneLiner: str(candidate.oneLiner),
        }))
      : [];
  const chosenKey = str(args.choiceKey) || (decidedGate ? str(decidedGate.decidedChoiceKey) : "");
  const chosen =
    isDirection && chosenKey ? gateCandidates.find((candidate) => candidate.key === chosenKey) : undefined;
  const isSample = gateId.startsWith("gate-sample-");
  const isCheckpoint = gateId.startsWith("gate-anchor-checkpoint-");
  const head =
    decision === "approved"
      ? isDirection
        ? L(ctx, "✓ 方向已定", "✓ Direction settled")
        : isSample
          ? L(ctx, "✓ 样片通过，批量生成剩余镜头", "✓ Sample approved — generating the rest")
          : isCheckpoint
            ? L(ctx, "✓ 定妆照通过，开拍镜头批次", "✓ Stills approved — shooting the shot batch")
            : L(ctx, "✓ 已批准", "✓ Approved")
      : isSample
        ? L(ctx, "✓ 样片打回，已暂停", "✓ Sample rejected — run paused")
        : isCheckpoint
          ? L(ctx, "✓ 定妆照打回，批次停在检查点", "✓ Stills rejected — batch parked at the checkpoint")
          : L(ctx, "✓ 已否决", "✓ Rejected");
  const text =
    [
      `${head} · ${gateId}`,
      chosen ? `  ${chosen.title} —— ${chosen.oneLiner}` : null,
      decision === "rejected" && isDirection
        ? L(
            ctx,
            "方向未变，可重新给方案或让用户自己描述。",
            "Direction unchanged; propose again or let the user describe their own.",
          )
        : null,
      decision === "rejected" && isSample
        ? L(
            ctx,
            "已生成的样片保留；改提示词后从这里继续，不重付已花的。",
            "The generated sample is kept; adjust the prompt and resume — no double charge.",
          )
        : null,
      decision === "approved" && isCheckpoint
        ? L(
            ctx,
            "剩余镜头已自动开拍（已批预算内），用 nomi_read（target=run）看进度。",
            "The remaining shots are already generating (within the approved budget); track with nomi_read (target=run).",
          )
        : null,
      decision === "rejected" && isCheckpoint
        ? L(
            ctx,
            "定妆照保留、镜头不开拍不扣费；重出形象后会再开一道检查点。",
            "The stills are kept; no shot generates or charges. Re-shoot the look and a fresh checkpoint opens.",
          )
        : null,
      hint ? L(ctx, hint.nextZh, hint.nextEn) : null,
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
