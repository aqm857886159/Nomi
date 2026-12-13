import { artifactVersionValue, safeNomiDeepLink, buildArtifactBodyOutcome } from "./mcpToolResultsArtifact";
export { sanitizeArtifactResource } from "./mcpToolResultsArtifact";
// 工具结果收口（A2 结果重写 + A6 错误契约 · plan 2026-08-11-mcp-conversation-native-p0）。
//
// 这里产出的 text 是「模型转述的原材料」= 用户在 CLI 里真正读到的内容（R15 可见文字）：
// 首行=状态一句话（✓/✗ + 关键事实），次行=参数回显（获批样张①⑧：模型/比例/时长/预算一眼可读，
// Higgsfield chips 的文本版），尾行=下一步动作与深链。双语（zh-CN/en）按 locale 出一份，不混排。
// structuredContent.nomiOutcome 给模型稳定字段（runId/params/nextActions/error），不再让它从文本里抠 ID。
// 纯逻辑、不碰 electron —— 与 mcpProtocol 同边界，可裸 node 单测。

import { operationOutcome } from "./mcpOperationResult";
import { buildModelDetailOutcome, buildListModelsOutcome } from "./mcpToolResultsModelList";
import { isStillAtProvider } from "../productionRun/productionRunLifecycle";
import { landingHint, stopReasonOf, stalledDraftHint, RUN_STATUS_HINT, STOP_REASON_HINT } from "./mcpToolResultsRunHints";
import type { ProductionJobStatus } from "../productionRun/productionRunTypes";
import { isAnchorCheckpointGate } from "../productionRun/anchorCheckpoint";
import { projectGenerationRecovery } from "./generationRecoveryProjection";
import {
  unsubmittedStopLine,
  userStopDetailsForControl,
  userStopDetailsForRun,
  userStopTextLines,
} from "./mcpToolResultsUserStop";

export { buildToolErrorOutcome } from "./mcpToolErrorResults";
export { buildCanonicalMcpToolResult, type CanonicalMcpToolResult } from "./mcpCanonicalToolResult";

export type ResultLocale = "zh-CN" | "en";

type Ctx = { locale: ResultLocale };
const L = (ctx: Ctx, zh: string, en: string): string => (ctx.locale === "en" ? en : zh);

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function rec(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** 参数回显行（样张⑧）：只回显真实收到的参数，缺的不编。 */
function echoLine(ctx: Ctx, parts: Array<string | null | undefined>): string | null {
  const kept = parts.filter((p): p is string => Boolean(p && p.trim()));
  return kept.length ? kept.join(" · ") : null;
}

function truncate(text: string, max = 40): string {
  const trimmed = text.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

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
function directionCandidateLines(ctx: Ctx, candidates: DirectionCandidate[]): string[] {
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

/** B3：信任档位人话标签（合同/状态/改档转述都用这一处）。 */
const TRUST_LABEL: Record<string, { zh: string; en: string }> = {
  key_confirm: { zh: "关键确认（默认，五门全开）", en: "key confirmations (default; all gates on)" },
  budget_only: { zh: "只管钱（跳过创意与样片门）", en: "budget only (skips creative + sample gates)" },
  confirm_all: { zh: "全程确认（每镜提交前都停）", en: "confirm everything (stops before each shot)" },
};
function trustLabel(ctx: Ctx, level: string): string {
  const hint = TRUST_LABEL[level] || TRUST_LABEL.key_confirm;
  return L(ctx, hint.zh, hint.en);
}

export type ToolOutcome = {
  /** CLI 文本（模型转述原材料）。null = 该工具维持 JSON 直出（画布低层工具）。 */
  text: string | null;
  /** structuredContent.nomiOutcome：模型可靠读取的稳定字段。null = 不附加。 */
  outcome: Record<string, unknown> | null;
};

/** A2 · 生产类工具结果 → 文本 + 稳定结构化字段。 */
export function buildToolOutcome(
  toolName: string,
  args: Record<string, unknown>,
  result: unknown,
  locale: ResultLocale = "zh-CN",
): ToolOutcome {
  const ctx: Ctx = { locale };
  const value = rec(result);
  const openInNomi = str(value.openInNomi);
  const runId = str(value.runId) || str(args.runId);
  const projectId = str(value.projectId) || str(args.projectId);
  const openLine = openInNomi ? `\n${L(ctx, "在 Nomi 打开", "Open in Nomi")} ${openInNomi}` : "";

  // 面收敛：读侧全部并入 nomi_read（target 区分）；模型清单 = target=models。
  const readTarget = toolName === "nomi_read" ? str(args.target) : "";
  if (readTarget === "operation" || ["nomi_operation_plan", "nomi_operation_preview", "nomi_operation_gate", "nomi_operation_execute"].includes(toolName)) {
    return operationOutcome(toolName, args, value, locale);
  }
  if (readTarget === "model") return buildModelDetailOutcome(ctx, value);
  if (readTarget === "projects" && Array.isArray(value.projects)) {
    const projects = value.projects;
    return { text: JSON.stringify({ projects }), outcome: { kind: "project_list", total: projects.length, projects } };
  }
  if (toolName === "nomi_canvas_edit" && (value.applied === true || value.cancelled === true)) {
    const count = Array.isArray(value.affectedNodeIds) ? value.affectedNodeIds.length : undefined;
    const userSees = value.cancelled === true
      ? L(ctx, "已取消，画布未变。", "Cancelled. The canvas is unchanged.")
      : count === undefined
        ? L(ctx, "画布修改已应用。", "Canvas edit applied.")
        : L(ctx, '画布修改已应用，涉及 ' + count + ' 个节点。', 'Canvas edit applied to ' + count + ' node(s).');
    const outcome = { ...value, userSees };
    return { text: JSON.stringify(outcome), outcome };
  }
  if (toolName === "nomi_read" && readTarget === "models") {
    // 交付1：模型清单转述——只把 usable=true 的说成可用，missing/locked 各带缺口一句话（R15 双语）。
    // 参考能力也点出来（能带图/视频/音频/多图 + 哪个模式），让选型不必再猜。结构化字段原样透传给模型精确读。
    return buildListModelsOutcome(ctx, value);
  }

  if (toolName === "nomi_run_start") {
    const brief = rec(args.brief);
    const goal = str(brief.goal);
    const duration = typeof brief.durationSeconds === "number" ? `${brief.durationSeconds}s` : null;
    const echo = echoLine(ctx, [
      str(args.playbook) || null,
      goal ? `${L(ctx, "目标", "goal")}「${truncate(goal)}」` : null,
      duration,
    ]);
    // B3：合同转述带信任档位——budget_only 时明说创意/样片门会自动过，agent 别再多问。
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

  if (toolName === "nomi_read" && readTarget === "run") {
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
    const budgetLine = echoLine(ctx, [
      typeof budget.authorized === "number" ? `${L(ctx, "预算上限", "budget cap")} ${budget.authorized}` : null,
      typeof budget.actual === "number" ? `${L(ctx, "已花费", "spent")} ${budget.actual}` : null,
    ]);
    // B1：方向门在等 + 已有候选 → 把三选一清单摊进转述（模型据此走 elicitation 问真人）。
    const direction = waitingDirectionGate(value);
    const candidateLines = direction ? directionCandidateLines(ctx, direction.candidates) : [];
    // B2：样片门在等 → 提示样片就绪、去 Nomi 过目、满意批量 / 换风格重来（终端看不了图，给深链）。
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
    // P4 §3.2：定妆照检查点在等 → 指路「先看图再表态」（定妆照 = 本门 jobIds 对应的 artifacts）。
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
          // 逐镜点名：Agent 读到这一行就不该再自己去 generate 这一镜（重复提交 = 可能重复扣费）；要不要重新生成由用户核对后在任务中心决定。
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
    // B3：状态转述带当前信任档位（非默认时才占一行，避免默认档噪音）。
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

  if (toolName === "nomi_read" && readTarget === "run_events") {
    const events = Array.isArray(value.events) ? (value.events as Array<Record<string, unknown>>) : [];
    const lines = events.map((event) => `[Nomi] ${str(event.type) || "event"} · ${str(event.message)}`);
    const text = `${lines.length ? lines.join("\n") : `[Nomi] ${L(ctx, "暂无新的重要事件", "no new meaningful events")}`}\nnext cursor ${String(value.nextCursor ?? 0)}`;
    return {
      text,
      outcome: {
        kind: "run_events",
        runId,
        projectId,
        eventCount: events.length,
        nextCursor: value.nextCursor ?? 0,
        nextActions: events.length ? [] : ["wait_or_poll"],
      },
    };
  }

  if (toolName === "nomi_read" && readTarget === "artifact") {
    const preview = rec(value.preview);
    const nomiUri = str(value.nomiUri);
    const artifactOpenInNomi = safeNomiDeepLink(openInNomi);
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
        runId,
        projectId,
        artifactId: str(value.artifactId),
        artifactKind: str(value.kind) || null,
        previewUrl: str(preview.url) || null,
        nomiUri: nomiUri || null,
        nextActions: ["open_in_nomi"],
        openInNomi: artifactOpenInNomi || null,
      },
    };
  }

  // 面收敛：读全文（target=artifact_content）与审阅/修订（nomi_artifact_review 任意 action）共用 body 转述。
  if ((toolName === "nomi_read" && readTarget === "artifact_content") || toolName === "nomi_artifact_review") {
    return buildArtifactBodyOutcome(ctx, toolName, args, value, safeNomiDeepLink(openInNomi), runId, projectId);
  }

  // 面收敛：物化落地并入 nomi_run_gate（action=materialize）。
  if (toolName === "nomi_run_gate" && str(args.action) === "materialize") {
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

  if (toolName === "nomi_run_control" && str(args.action) === "set_trust") {
    // B3 改档转述：报新档位 + 它意味着什么（budget_only=接下来创意/样片门不再打扰；预算门仍在）。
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
      outcome: {
        kind: "run_control",
        runId,
        projectId,
        action: "set_trust",
        trustLevel,
        nextActions: [],
      },
    };
  }

  if (toolName === "nomi_run_control") {
    const action = str(args.action);
    // 「继续」了也一镜都不会派（唯一判定 resumeOutlook）：不说「已继续」，照结构化原因说真话（#1139 V-1139c）。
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
    // 诚实敞口（D4）：已提交给供应商的任务收不回、钱已花——如实报数量，别让用户以为「停=零损失」。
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
        echoLine(ctx, [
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

  // 面收敛：可逆创意门表态并入 nomi_run_gate（action=decide）。
  if (toolName === "nomi_run_gate" && str(args.action) === "decide") {
    // B1：门决议回执。方向门批准 → 报选中方向 + 下一步（拟分镜）；否决 → 报「不变、可重来」。
    const decision = str(args.decision);
    const gateId = str(args.gateId);
    const status = str(value.status);
    const hint = RUN_STATUS_HINT[status];
    const isDirection = gateId.startsWith("gate-direction-");
    // 决议后该门已非 waiting → 直接按 gateId 找它（任意状态），从其候选里解析选中项报出。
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
    // P4 §3.2：定妆照检查点回执——批准即批次自动续跑（service 钩子已重踢 scheduler，agent 不用再做别的）。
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

  return { text: null, outcome: null };
}

export { buildProgressStartMessage } from "./mcpToolResultsProgress";
