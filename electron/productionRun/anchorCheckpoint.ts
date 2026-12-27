import crypto from "node:crypto";
import { effectiveAnchorJobForContract } from "../shared/productionShotJobs";
import { productionGenerationJobId } from "./productionGenerationAuthorization";
import type { ProductionGate, ProductionRun } from "./productionRunTypes";

/**
 * P4 S4 — the anchor 亮相检查点 (plan §3.2). A FREE quality gate (not a spend gate) that pauses the
 * batch after the identity/scene anchors have generated, so the user can approve the look before any
 * video shot is paid for. The fact lives in the Run's gate list (never the renderer store), so a crash
 * or a disconnected MCP client cannot lose it; the derivation reads gate.status to release or block shots.
 *
 * The gate carries the anchor jobIds for reference (so the confirmation surface can show the anchor
 * images) but authorizes NO budget — the repository's budget-authorization branch is scoped to
 * `budget_envelope`, so an `anchor_checkpoint` decide never re-authorizes the ledger.
 *
 * ── 冻结/锚的两条轨（P4 S7 收敛注记，docs/plan/2026-08-25-p4-s7-legacy-converge.md §3.2）──
 * 「形象定了没」在本仓有两条轨，判据同源（都读 anchorBible）、语义不同层：
 *   ① 语义 `anchor_checkpoint` gate（本模块）：Run/Job 概念——锚 **job 出图后** 开 gate，用户过目
 *      全部锚（新生成+复用）→ 决议放行镜头。事实在 Run gate 列表，崩溃/断客户端不丢。语义调度器用它。
 *   ② legacy `meta.frozen` 轨（画布节点概念）：用户在锚卡点「定妆」写 node.meta.frozen；
 *      GUI dependencyWaves（`isUnfrozenVisualAnchor`）与 brand.promo driveGeneration（`readUnfrozenAnchors`
 *      经 production.check-frozen 桥）读它。判据走 anchorBible / anchorBibleKeys 镜像（equivalence 钉死）。
 * 两轨判据在 main 上已贯通（同一 anchorBible）。**S7b 收编 brand.promo driveGeneration 时，②并入①**
 * （headless 冻结门 → 语义检查点）。在此之前别把冻结判据抄第三遍（check:batch-machines 规则 4 钉死）。
 */

const GATE_PREFIX = "gate-anchor-checkpoint-";

/** The stable, per-batch checkpoint gate id. One checkpoint per batch (anchors approved as a set). */
export function anchorCheckpointGateId(runId: string, anchorJobIds: readonly string[]): string {
  return `${GATE_PREFIX}${crypto.createHash("sha256").update(JSON.stringify([runId, anchorJobIds])).digest("hex")}`;
}

/** Widened to plain strings so projection gates (sanitized JSON) can be tested too, not only durable gates. */
export function isAnchorCheckpointGate(gate: { gateId: string; scope: string }): boolean {
  return gate.scope === "anchor_checkpoint" && gate.gateId.startsWith(GATE_PREFIX);
}

export type BuildAnchorCheckpointGateInput = {
  runId: string;
  planHash: string;
  anchorJobIds: string[];
  now: string;
  /** Written on the gate for the record only: a look check never lapses (see `gateDecisionLapsed`). */
  ttlMs?: number;
};

/**
 * Build the anchor checkpoint gate. Waiting until the user approves the anchor look — there is no
 * timeout that decides it for him. The title/summary are the AGENT-FACING gate labels (English, like
 * the sibling direction/contract gates — the renderer owns the user-facing card copy via i18n); they pass
 * the projection sanitizer and carry no internal terms (anchor/seal/materialize) to any surface.
 */
export function buildAnchorCheckpointGate(input: BuildAnchorCheckpointGateInput): ProductionGate {
  const ttlMs = input.ttlMs ?? 24 * 60 * 60 * 1000;
  return {
    gateId: anchorCheckpointGateId(input.runId, input.anchorJobIds),
    scope: "anchor_checkpoint",
    status: "waiting",
    planHash: input.planHash,
    jobIds: [...input.anchorJobIds],
    title: "Review the character look before shooting",
    summary: "Nomi generated the lead character and scene references first. Approve the look, then it generates each shot; if a reference is off, regenerate only the reference — the shots are untouched.",
    createdAt: input.now,
    expiresAt: new Date(Date.parse(input.now) + ttlMs).toISOString(),
  };
}

/**
 * 这道门是不是过了时限、不能再点头（主进程两处决定口共用这一份）。
 *
 * 花钱的门过了时限要重新出价，所以过期就拒。看形象的门不花钱，它绑的是那几张图：图没换，晚一天点头还是同一件事；
 * 图换了，作业号跟着换，门也是新的一道。以前它一样按 24 小时拒，而没有任何地方会替同几张图再开一道——
 * 隔天回来的人就再也点不下去，后面的镜头永远不拍（#91）。放行后真要花钱的镜头照样过它自己的同意窗口。
 */
export function gateDecisionLapsed(gate: Pick<ProductionGate, "scope" | "expiresAt">, nowMs: number): boolean {
  if (gate.scope === "anchor_checkpoint") return false;
  const expiresMs = Date.parse(gate.expiresAt);
  return !Number.isFinite(nowMs) || !Number.isFinite(expiresMs) || nowMs >= expiresMs;
}

/** Approval is reusable only for the exact same frozen anchor executions, including attempts. */
export function currentAnchorCheckpointGate(run: ProductionRun): ProductionGate | undefined {
  const jobIds = (run.generationPlan?.shots ?? []).filter(shot => shot.role === "anchor" && shot.included !== false && shot.contract)
    .map(shot => {
      const hash = shot.contract!.contractHash;
      const jobIdForAttempt = (attempt: number) => productionGenerationJobId(run.runId, hash, attempt, shot.shotId);
      return effectiveAnchorJobForContract(run, shot.shotId, shot.attemptCount, jobIdForAttempt)?.jobId
        ?? jobIdForAttempt(shot.attemptCount ?? 1);
    });
  if (jobIds.length === 0) return undefined;
  return run.gates.find(gate => gate.scope === "anchor_checkpoint" && gate.jobIds.length === jobIds.length
    && gate.jobIds.every((jobId, index) => jobId === jobIds[index]));
}
