import { productionShotIdForNode } from "../shared/productionShotJobs";
import { anySubmissionMayHaveReachedProvider } from "../shared/productionShotJobs";
import { GenerationOperationNotFoundError, ProductionRunNotFoundError } from './productionRunErrors';
import { refuseArgument } from "../capabilityCore/transportFailure";
import type { GenerationOperation, GenerationOperationDraftShot, GenerationOperationStore } from "../capabilityCore/mcpGenerationTools";
import type { ExecutionContractV1, PlanCandidate } from "../capabilityCore/executionContract";
import { generationShotEnvelopeOf } from "../shared/generationShotEnvelope";
import { isStoppedRunStatus } from "../shared/productionRunStop";
import { jobAwaitsHuman } from "../shared/productionShotPhase";
import { REWORKABLE_JOB_STATUSES } from "./prepareProductionGenerationAuthorization";
import { stableAuthorizationJson } from "./productionGenerationAuthorization";
import type { ProductionRun } from "./productionRunTypes";
import type { ProductionRunService } from "./productionRunService";
import { resolveGenerationPatchTarget } from "./productionGenerationPlanEdits";
import { spendAuthorizationGates } from "../shared/productionSpendAuthority";
import { draftCardHidden, generationPresentationOutcome, handOverMayHaveReachedProvider, planShotIds, presentationIsOpen, shotEverSent } from "../shared/productionGenerationPresentation";

// Canvas and submission intents can create flat Runs directly. Production operations always use the batch driver.
type DraftShots = readonly [GenerationOperationDraftShot, ...GenerationOperationDraftShot[]];
type CreateDraft = ProductionRunService["createGenerationDraft"];
type GenerationRunOwner = Pick<ProductionRunService, "readFull" | "command"> & {
  createGenerationDraft(input: Parameters<CreateDraft>[0] & { shots: DraftShots }): ReturnType<CreateDraft>;
};

function hasDraftShots(shots?: readonly GenerationOperationDraftShot[]): shots is DraftShots {
  return !!shots?.length;
}

function operationFromRun(run: ReturnType<ProductionRunService["readFull"]>, supersededBy?: string): GenerationOperation | null {
  const plan = run.generationPlan;
  if (!plan) return null;
  const latest = spendAuthorizationGates(run).at(-1);
  const outcome = generationPresentationOutcome(run);
  const activeSuperseder = supersededBy ?? plan.supersededBy;
  return {
    operationId: plan.operationId,
    ...(run.origin.sourceDocument ? { sourceDocumentId: run.origin.sourceDocument.documentId } : {}),
    projectId: run.projectId,
    runRevision: run.revision,
    candidate: structuredClone(plan.candidate),
    state: plan.state,
    ...(activeSuperseder ? { supersededBy: activeSuperseder } : {}),
    ...(draftCardHidden(plan) ? { cardHidden: true } : {}),
    ...(outcome ? { presentationOutcome: outcome } : {}),
    ...(plan.presentations?.length ? { presentations: structuredClone(plan.presentations) } : {}),
    ...(plan.presentations?.at(-1)?.presentationId ? { presentationId: plan.presentations.at(-1)!.presentationId } : {}),
    ...(plan.presentations?.at(-1)?.presentationEpoch !== undefined ? { presentationEpoch: plan.presentations.at(-1)!.presentationEpoch } : {}),
    ...(plan.presentations?.at(-1)?.policySnapshot ? { policySnapshot: structuredClone(plan.presentations.at(-1)!.policySnapshot) } : {}),
    // 交给画布的那几镜没有制作 Run 自己的作业：它们可能到过供应商（交到了 / 结果未知 / 绑上了画布还没落定）也要算。
    submissionStarted: anySubmissionMayHaveReachedProvider(run.jobs) || handOverMayHaveReachedProvider(run),
    ...(plan.contract ? { contract: structuredClone(plan.contract) } : {}),
    ...(latest ? { authorization: { gateId: latest.gateId, digest: latest.authorizationDigest,
      envelope: structuredClone(latest.authorizationEnvelope), status: latest.status } } : {}),
    planVersion: run.planVersion,
    // Preserve the original shape when reading historical flat Runs.
    ...(plan.shots && plan.shots.length > 0
      ? {
          shots: plan.shots.map((shot) => ({
            ...generationShotEnvelopeOf(shot),
            candidate: structuredClone(shot.candidate),
            ...(shot.contract ? { contract: structuredClone(shot.contract) } : {}),
          })),
        }
      : {}),
    updatedAt: plan.updatedAt,
  };
}

/**
 * Draft-lifecycle observers notify the existing projection owner after create or edit. Document
 * plans remain unplaced until explicitly placed; the canvas owner decides whether to project.
 *
 * The hook is fire-and-forget by contract: canvas landing is best-effort (§1 铁律) and must never
 * block or fail a durable draft command.
 */
export type ProductionGenerationOperationStoreHooks = {
  onPlanChanged?: (projectId: string, operationId: string) => void;
  /** Optional project run listing used for advisory duplicate-generating checks on create. */
  listRuns?: (projectId: string) => readonly ProductionRun[];
};

function isTerminalRunStatus(status: ProductionRun["status"]): boolean {
  return status === "completed" || (isStoppedRunStatus(status) && status !== "pausing");
}

function isCancelledPlan(run: ProductionRun): boolean {
  return run.status === "cancelled" || run.generationPlan?.state === "cancelled";
}

function placedNodeIdsOf(run: ProductionRun): string[] {
  const plan = run.generationPlan;
  if (!plan) return [];
  const ids = plan.shots?.length ? plan.shots.map((shot) => shot.nodeId) : [plan.nodeId];
  return [...new Set(ids.filter((id): id is string => typeof id === "string" && id.trim() !== ""))];
}

function directSupersededBy(target: ProductionRun, allRuns: readonly ProductionRun[]): string | undefined {
  const plan = target.generationPlan;
  if (!plan) return undefined;
  if (plan.supersededBy && plan.supersededBy !== target.runId) return plan.supersededBy;
  if (target.origin.sourceDocument) return undefined;
  const targetNodes = new Set(placedNodeIdsOf(target));
  const targetPlaced = targetNodes.size > 0;
  const targetContent = !targetPlaced && plan.state === "draft" ? frozenPlanContent(plan) : undefined;
  const winner = allRuns
    .filter((other) => {
      if (other.runId === target.runId || other.projectId !== target.projectId || other.origin.sourceDocument || !other.generationPlan || isCancelledPlan(other)) return false;
      const otherPlan = other.generationPlan;
      const otherNodes = placedNodeIdsOf(other);
      const sharesNode = targetPlaced && otherNodes.some((nodeId) => targetNodes.has(nodeId));
      if (sharesNode) {
        return otherPlan.updatedAt > plan.updatedAt
          || (otherPlan.updatedAt === plan.updatedAt && other.runId > target.runId);
      }
      if (!targetPlaced && plan.state === "draft" && otherNodes.length > 0 && targetContent !== undefined) {
        return otherPlan.updatedAt >= plan.updatedAt && frozenPlanContent(otherPlan) === targetContent;
      }
      return false;
    })
    .sort((a, b) => {
      const aTime = a.generationPlan!.updatedAt;
      const bTime = b.generationPlan!.updatedAt;
      if (aTime !== bTime) return bTime.localeCompare(aTime);
      return b.runId.localeCompare(a.runId);
    })[0];
  return winner?.runId;
}

/** 沿 supersededBy 链解析出唯一的当前计划 id（防环）。老计划自身仍可读，只是不再允许 present / 生成。 */
function resolveCurrentPlanId(target: ProductionRun, allRuns: readonly ProductionRun[]): string | undefined {
  const byId = new Map(allRuns.map((run) => [run.runId, run] as const));
  const visited = new Set<string>([target.runId]);
  let current: ProductionRun | undefined = target;
  let supersededBy: string | undefined;
  while (current) {
    const nextId = directSupersededBy(current, allRuns);
    if (!nextId || visited.has(nextId)) break;
    visited.add(nextId);
    supersededBy = nextId;
    current = byId.get(nextId);
  }
  return supersededBy;
}

function frozenShotContent(item: Pick<PlanCandidate, "providerId" | "modelId" | "variantId" | "modeId" | "mode" | "prompt" | "parameters" | "references">): string {
  return stableAuthorizationJson({
    providerId: item.providerId,
    modelId: item.modelId,
    ...(item.variantId ? { variantId: item.variantId } : {}),
    ...(item.modeId ? { modeId: item.modeId } : {}),
    mode: item.mode,
    prompt: item.prompt,
    parameters: item.parameters,
    references: item.references.map((ref) => ({
      assetId: ref.assetId, contentHash: ref.contentHash, version: ref.version,
      ...(ref.kind ? { kind: ref.kind } : {}), ...(ref.role ? { role: ref.role } : {}),
    })),
  });
}

function frozenPlanContent(plan: {
  candidate: PlanCandidate;
  contract?: ExecutionContractV1;
  shots?: ReadonlyArray<{ included?: boolean; candidate: PlanCandidate; contract?: ExecutionContractV1 }>;
}): string {
  const units = plan.shots?.length
    ? plan.shots.filter((shot) => shot.included !== false).map((shot) => shot.contract ?? shot.candidate)
    : [plan.contract ?? plan.candidate];
  return stableAuthorizationJson(units.map(frozenShotContent));
}

/** `cancel_job` 回给 Agent 的那一句：哪些能说停了、哪些不能。 */
function stopNote(sentCount: number): string {
  return sentCount === 0
    ? "Nothing had been sent to the provider. No shot will be submitted and nothing was charged."
    : "Shots in alreadySent were already submitted to the provider: they cannot be recalled, they finish (or have finished) and are billed. Never tell the user these were stopped. Shots in notSent were never submitted, will not be, and cost nothing.";
}

/** Durable adapter: the semantic MCP handler talks to ProductionRun, never to a second draft store. */
export function createProductionGenerationOperationStore(
  owner: GenerationRunOwner,
  hooks: ProductionGenerationOperationStoreHooks = {},
): GenerationOperationStore {
  // Never let a landing observer's throw surface as a draft-command failure.
  const notifyPlanChanged = (projectId: string, operationId: string): void => {
    if (!hooks.onPlanChanged) return;
    try {
      hooks.onPlanChanged(projectId, operationId);
    } catch {
      // best-effort projection; the durable plan is already committed.
    }
  };
  const read = (projectId: string, operationId: string): GenerationOperation => {
    let run;
    try { run = owner.readFull(projectId, operationId); }
    catch (error) {
      if (error instanceof ProductionRunNotFoundError) throw new GenerationOperationNotFoundError();
      throw error;
    }
    const supersededBy = hooks.listRuns ? resolveCurrentPlanId(run, hooks.listRuns(projectId)) : run.generationPlan?.supersededBy;
    const operation = operationFromRun(run, supersededBy);
    if (!operation) throw new GenerationOperationNotFoundError();
    return operation;
  };
  const assertTarget = (run: ReturnType<GenerationRunOwner['readFull']>, target: Parameters<GenerationOperationStore['patch']>[5]): void => {
    if (target && (target.projectId !== run.projectId
      || target.sourceDocumentId !== run.origin.sourceDocument?.documentId
      || target.sourceDocumentRevision !== run.origin.sourceDocument?.revision
      || target.sourceDocumentContentHash !== run.origin.sourceDocument?.contentHash)) throw new Error('storyboard_target_stale');
  };
  return {
    create(input) {
      // Keep the identity already used for a lone candidate by the draft presentation and storyboard.
      const shots: DraftShots = hasDraftShots(input.shots)
        ? input.shots
        : [{ shotId: input.candidate.candidateId, candidate: input.candidate }];
      // P4 S6.5: a multi-shot draft scopes its policy to the UNION of every shot's provider/model (anchor
      // image model + video shot models differ). Without this the Run policy would reject the video shot's
      // model at submit (它不在白名单). A single-shot draft's union is just the one candidate (unchanged).
      const providers = new Set<string>([input.candidate.providerId]);
      const models = new Set<string>([input.candidate.modelId]);
      for (const shot of shots) { providers.add(shot.candidate.providerId); models.add(shot.candidate.modelId); }
      const run = owner.createGenerationDraft({
        operationId: input.operationId,
        projectId: input.projectId,
        origin: input.origin ?? { host: "semantic-mcp" },
        // A semantic draft is scoped to the verified transport and the exact
        // candidate the user approved.  This is not a provider bypass: the
        // receipt gate still authorizes the single submit, while the Run's
        // policy prevents a later command from changing host/provider/model.
        policy: {
          trustedHosts: [input.origin?.host ?? "semantic-mcp"],
          allowedProviders: [...providers],
          allowedModels: [...models],
        },
        candidate: input.candidate,
        shots,
        ...(input.cardHidden === true ? { cardHidden: true } : {}),
        ...(input.policySnapshot ? { policySnapshot: input.policySnapshot } : {}),
      });
      const operation = operationFromRun(run);
      if (!operation) throw new Error("Production Run did not persist a generation plan");
      // 建草稿即刻落画布（与「确认即落」「打开项目补齐」共用同一条幂等落地链）。
      notifyPlanChanged(operation.projectId, operation.operationId);
      return operation;
    },
    read,
    canvasShots(projectId, ids) {
      const runs = hooks.listRuns?.(projectId) ?? [];
      return runs.flatMap(run => {
        const plan = run.generationPlan;
        if (run.projectId !== projectId || run.origin.sourceDocument || !plan) return [];
        if (resolveCurrentPlanId(run, runs)) return [];
        const nodes = ids.map(id => ({ id, shot: productionShotIdForNode(run, id) }));
        return (plan.shots?.length ? plan.shots : [{ shotId: plan.candidate.candidateId, title: undefined }])
          .map(({ shotId, title }) => ({ operationId: plan.operationId, shotId, title, nodeIds: nodes.filter(n => n.shot === shotId).map(n => n.id) }));
      });
    },
    findGeneratingDuplicate(projectId, operation) {
      if (!hooks.listRuns) return undefined;
      const isGenerating = (run: ProductionRun): boolean => {
        if (isTerminalRunStatus(run.status)) return false;
        if (run.status !== "draft") {
          return run.jobs.length === 0 || run.jobs.some((job) => !REWORKABLE_JOB_STATUSES.has(job.status) && !jobAwaitsHuman(job.status));
        }
        const latestByShot = new Map<string, { canvasRunId?: string; settled?: { outcome: string } }>();
        for (const presentation of run.generationPlan?.presentations ?? []) {
          for (const entry of presentation.handOvers ?? []) latestByShot.set(entry.shotId, entry);
        }
        return [...latestByShot.values()].some((entry) => {
          if (!entry.settled) return true;
          if (entry.settled.outcome !== "accepted" && entry.settled.outcome !== "unknown") return false;
          if (!entry.canvasRunId) return true;
          try { return !isTerminalRunStatus(owner.readFull(projectId, entry.canvasRunId).status); }
          catch (error) { return error instanceof ProductionRunNotFoundError; }
        });
      };
      const target = frozenPlanContent(operation);
      return hooks.listRuns(projectId).find((run) =>
        run.runId !== operation.operationId
        && run.generationPlan
        && isGenerating(run)
        && frozenPlanContent(run.generationPlan) === target,
      )?.runId;
    },
    async append(current, shots, now) {
      const { projectId, operationId, runRevision } = current;
      if (runRevision === undefined) throw new Error("generation_revision_required");
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.append:${operationId}:${runRevision}`,
        expectedRevision: runRevision,
        type: "generation.append", payload: { shots }, issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      notifyPlanChanged(projectId, operationId);
      return operation;
    },
    async patch(projectId, operationId, patch, now, shotId, target, envelope) {
      const current = read(projectId, operationId);
      const targetRun = owner.readFull(projectId, operationId);
      assertTarget(targetRun, target);
      // 改勾选会切换顶层候选。幂等键跟着目标镜自己的 revision 走，旧平铺 Run 保留 planVersion。
      const { shot } = resolveGenerationPatchTarget(current, shotId);
      const result = await owner.command(projectId, operationId, {
        commandId: shot
          ? `generation.patch:${operationId}:${shot.shotId}:${shot.candidate.revision}`
          : `generation.patch:${operationId}:v${targetRun.planVersion}:${current.candidate.revision}`,
        expectedRevision: targetRun.revision,
        type: "generation.patch",
        payload: { patch, ...(shot ? { shotId: shot.shotId } : {}), ...(shot && envelope ? { envelope } : {}) },
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      // 改草稿同样立刻投影：已落的节点按候选 revision 重绑定 prompt/模型（不新建第二条落地链）。
      notifyPlanChanged(operation.projectId, operation.operationId);
      return operation;
    },
    async abandonWaitingAuthorization(projectId, operationId, now) {
      read(projectId, operationId);
      const revision = owner.readFull(projectId, operationId).revision;
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.authorization.abandon:${operationId}:${revision}`,
        expectedRevision: revision,
        type: "generation.authorization.abandon",
        payload: {},
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      notifyPlanChanged(operation.projectId, operation.operationId);
      return operation;
    },
    async removeShot(projectId, operationId, shotId, now) {
      read(projectId, operationId);
      const revision = owner.readFull(projectId, operationId).revision;
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.shot.remove:${operationId}:${shotId}:${revision}`,
        expectedRevision: revision,
        type: "generation.shot.remove",
        payload: { shotId },
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      notifyPlanChanged(operation.projectId, operation.operationId);
      return operation;
    },
    async restoreShot(projectId, operationId, shotId, now) {
      read(projectId, operationId);
      const revision = owner.readFull(projectId, operationId).revision;
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.shot.restore:${operationId}:${shotId}:${revision}`,
        expectedRevision: revision,
        type: "generation.shot.restore",
        payload: { shotId },
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      notifyPlanChanged(operation.projectId, operation.operationId);
      return operation;
    },
    async present(projectId, operationId, now, requested, target, policySnapshot) {
      const current = read(projectId, operationId);
      if (current.supersededBy) {
        refuseArgument(`Plan ${operationId} is superseded by current plan ${current.supersededBy}. Next: use operationId ${current.supersededBy}.`, {
          field: "operationId", allowed: [current.supersededBy],
        });
      }
      const run = owner.readFull(projectId, operationId);
      assertTarget(run, target);
      const revision = run.revision;
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.present:${operationId}:${revision}`,
        expectedRevision: revision,
        type: "generation.present",
        // 点名原样转交（不点名就不带）：摆哪几镜由 reducer 里的 `presentGenerationPlan` 按出价账算，这里不补缺省。
        payload: { ...(requested === undefined ? {} : { shotIds: requested }), ...(policySnapshot ? { policySnapshot } : {}) },
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      // 卡从「藏着」变「可见」也是一次 plan 变化：面板的报价卡读通道跟着这条事件刷新。
      notifyPlanChanged(operation.projectId, operation.operationId);
      return operation;
    },
    async seal(projectId, operationId, contract: ExecutionContractV1, now, multiShot, authorization) {
      read(projectId, operationId);
      const result = await owner.command(projectId, operationId, {
        // The same creative content may be explicitly approved again in a later batch.
        // Idempotency belongs to this plan version plus frozen content.
        commandId: `generation.seal:${operationId}:v${owner.readFull(projectId, operationId).planVersion}:${multiShot?.planHash ?? contract.contractHash}`,
        expectedRevision: owner.readFull(projectId, operationId).revision,
        type: "generation.seal",
        // Forward the batch seal for every new operation, including a one-shot plan.
        payload: {
          contract,
          ...(multiShot ? { shots: multiShot.shots, scope: multiShot.scope, planHash: multiShot.planHash, ...(multiShot.shotPrices ? { shotPrices: multiShot.shotPrices } : {}) } : {}),
          ...(authorization ? { authorization } : {}),
        },
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      return operation;
    },
    async withdraw(projectId, operationId, now, reason) {
      const current = read(projectId, operationId);
      const revision = owner.readFull(projectId, operationId).revision;
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.withdraw:${operationId}:v${current.planVersion}:${current.state}:${revision}`,
        expectedRevision: revision,
        type: "generation.withdraw",
        payload: { ...(reason ? { reason } : {}) },
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      // 交给画布、还没轮到的那几镜不在这里收：账本的变更订阅（`withdrawQueuedHandOvers`）对每一条关卡的写入都收一次。
      // 卡从「可见」回到「藏着」同样是一次 plan 变化：面板的报价卡读通道据此收卡。
      notifyPlanChanged(operation.projectId, operation.operationId);
      return operation;
    },
    // 停 = 没花的钱不再花，花出去的如实说。交给过画布的计划分两步：先和付费卡「取消」走同一条收回链（出价一关，
    // 还没交出去的同意当场收回）；一镜都没发出去过才把计划记成 cancelled，否则逐镜报撤不回 / 没发。
    async cancel(projectId, operationId, now) {
      const handedOver = () => Boolean(owner.readFull(projectId, operationId).generationPlan?.presentations?.some((presentation) => presentation.handOvers?.length));
      const hadHandOvers = handedOver();
      let stop: GenerationOperation["stop"];
      if (hadHandOvers) {
        const open = owner.readFull(projectId, operationId);
        if (presentationIsOpen(open.generationPlan!)) await this.withdraw(projectId, operationId, now, "stopped");
        const run = owner.readFull(projectId, operationId);
        const shots = planShotIds(run.generationPlan!).map((shotId, index) => ({ shotId, number: index + 1 }));
        const sent = shots.filter((shot) => shotEverSent(run, shot.shotId));
        stop = { alreadySent: sent, notSent: shots.filter((shot) => !sent.includes(shot)), note: stopNote(sent.length) };
        if (sent.length > 0) return { ...read(projectId, operationId), stop };
      }
      const current = read(projectId, operationId);
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.cancel:${operationId}:v${current.planVersion}:${current.state}`,
        expectedRevision: owner.readFull(projectId, operationId).revision,
        type: "generation.cancel",
        payload: {},
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      return stop ? { ...operation, stop } : operation;
    },
    async trialNarrow(projectId, operationId, now) {
      const current = read(projectId, operationId);
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.trial_narrow:${operationId}:v${current.planVersion}`,
        expectedRevision: owner.readFull(projectId, operationId).revision,
        type: "generation.trial_narrow",
        payload: {},
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      return operation;
    },
  };
}

