import { GenerationScopeRefusal } from "../shared/agentCapabilities/generationShotScope";
import { stamp } from "../shared/agentCapabilities/seenWrite";
import { presentationScope } from "./productionGenerationPresentationEdits";
import { productionShotIdForNode, anySubmissionMayHaveReachedProvider } from "../shared/productionShotJobs";
import type { CanvasLandingEdit, CheckedCanvasEdit } from "../shared/agentLane/draftCanvasLanding";
import { GenerationOperationNotFoundError, ProductionRunNotFoundError } from './productionRunErrors';
import type { GenerationOperation, GenerationOperationDraftShot, GenerationOperationStore } from "../capabilityCore/mcpGenerationTools";
import type { ExecutionContractV1, PlanCandidate } from "../capabilityCore/executionContract";
import { generationShotEnvelopeOf } from "../shared/generationShotEnvelope";
import { isStoppedRunStatus } from "../shared/productionRunStop";
import { jobAwaitsHuman, unknownSubmissionShotLabels } from "../shared/productionShotPhase";
import { generationStopOf } from "../shared/storyboardRunFacts";
import { REWORKABLE_JOB_STATUSES } from "./prepareProductionGenerationAuthorization";
import { stableAuthorizationJson } from "./productionGenerationAuthorization";
import type { ProductionRun } from "./productionRunTypes";
import { candidatesOnNextOffer } from "./productionGenerationPresentationEdits";
import { refusePausedCandidate } from "../catalog/pausedModelRefusal";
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

function operationFromRun(run: ReturnType<ProductionRunService["readFull"]>): GenerationOperation | null {
  const plan = run.generationPlan;
  if (!plan) return null;
  const latest = spendAuthorizationGates(run).at(-1);
  const outcome = generationPresentationOutcome(run);
  return {
    operationId: plan.operationId,
    ...(run.origin.sourceDocument ? { sourceDocumentId: run.origin.sourceDocument.documentId } : {}),
    projectId: run.projectId,
    runRevision: run.revision,
    candidate: structuredClone(plan.candidate),
    state: plan.state,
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
  onPlanChanged?: (projectId: string, operationId: string, edit?: CanvasLandingEdit) => void;
  /** Optional project run listing used for advisory duplicate-generating checks on create. */
  listRuns?: (projectId: string) => readonly ProductionRun[];
  /** 把交给画布的那几笔里还没发出去的停下（供应商忙、排着再试的也算）。独立进程够不着，不传。 */
  stopCanvasRuns?: (projectId: string, canvasRunIds: readonly string[]) => Promise<void>;
};

function isTerminalRunStatus(status: ProductionRun["status"]): boolean {
  return status === "completed" || (isStoppedRunStatus(status) && status !== "pausing");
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

/** Durable adapter: the semantic MCP handler talks to ProductionRun, never to a second draft store. */
export function createProductionGenerationOperationStore(
  owner: GenerationRunOwner,
  hooks: ProductionGenerationOperationStoreHooks = {},
): GenerationOperationStore {
  // Never let a landing observer's throw surface as a draft-command failure.
  const notifyPlanChanged = (projectId: string, operationId: string, edit?: CanvasLandingEdit): void => {
    if (!hooks.onPlanChanged) return;
    try {
      hooks.onPlanChanged(projectId, operationId, ...(edit ? [edit] as const : []));
    } catch {
      // best-effort projection; the durable plan is already committed.
    }
  };
  const readPlan = (projectId: string, operationId: string) => {
    let run;
    try { run = owner.readFull(projectId, operationId); }
    catch (error) {
      if (error instanceof ProductionRunNotFoundError) throw new GenerationOperationNotFoundError();
      throw error;
    }
    const operation = operationFromRun(run);
    if (!operation) throw new GenerationOperationNotFoundError();
    return { run, operation };
  };
  const read = (projectId: string, operationId: string) => readPlan(projectId, operationId).operation;
  function changed(run: ProductionRun, checked?: CheckedCanvasEdit) {
    const operation = operationFromRun(run);
    if (!operation) throw new Error("Production Run lost its generation plan");
    const candidate = operation.shots?.find(shot => shot.shotId === checked?.shotId)?.candidate ?? operation.candidate;
    notifyPlanChanged(operation.projectId, operation.operationId, checked && { ...checked, revision: candidate.revision });
    return operation;
  }
  const editMembership = (type: 'generation.shot.remove' | 'generation.shot.restore'): NonNullable<GenerationOperationStore['removeShot']> =>
    async (projectId, operationId, shotId, now) => {
      const { revision } = readPlan(projectId, operationId).run;
      const result = await owner.command(projectId, operationId, {
        commandId: `${type}:${operationId}:${shotId}:${revision}`,
        type, expectedRevision: revision, payload: { shotId }, issuedAt: now,
      });
      return changed(result.run);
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
    canvasShots(projectId, ids, inspection) {
      return (hooks.listRuns?.(projectId) ?? []).flatMap<import("../shared/agentCapabilities/generationPlanSchemas").ShotAddress>(run => {
        const plan = run.generationPlan;
        if (run.projectId !== projectId || !plan) return [];
        if (inspection === "present") {
          const items = plan.shots?.length ? plan.shots : [{ shotId: plan.candidate.candidateId, nodeId: plan.nodeId, candidate: plan.candidate }];
          return items.map(({ shotId, nodeId, candidate }) => ({
            operationId: plan.operationId, shotId, nodeIds: nodeId ? [nodeId] : [], prior: candidate.revision,
            sourceDocumentId: run.origin.sourceDocument?.documentId,
          }));
        }
        if (run.origin.sourceDocument) return [];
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
      return changed(result.run);
    },
    async patch(projectId, operationId, patch, now, shotId, target, envelope, verify) {
      // Verify the same immutable snapshot whose revision guards this command.
      const { operation: current, run: targetRun } = readPlan(projectId, operationId);
      assertTarget(targetRun, target);
      const checked = verify?.(current);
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
      // 改草稿同样立刻投影：已落的节点按候选 revision 重绑定 prompt/模型（不新建第二条落地链）。
      return changed(result.run, checked);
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
      return changed(result.run);
    },
    removeShot: editMembership("generation.shot.remove"),
    restoreShot: editMembership("generation.shot.restore"),
    async present(projectId, operationId, now, requested, target, policySnapshot, bindings) {
      read(projectId, operationId);
      const run = owner.readFull(projectId, operationId);
      assertTarget(run, target);
      for (const point of bindings?.presentationTargets ?? []) {
        const plan = run.generationPlan;
        const candidate = plan?.shots?.length ? plan.shots.find(row => row.shotId === point.shotId)?.candidate : plan?.candidate;
        if (!candidate || point.prior !== candidate.revision || productionShotIdForNode(run, point.nodeId) !== point.shotId)
          throw new GenerationScopeRefusal("The card or its version changed. Read the current card before generating.");
        // A protected prompt can stay on the node even after landing consumed the candidate revision.
        if (point.hasResult && point.promptStamp !== stamp(candidate.prompt))
          throw new GenerationScopeRefusal("The canvas kept a different prompt. Read the current card before asking to retake it.");
      }
      if (requested === undefined && bindings?.excludedShotIds?.length) {
        // Subtract only from the ledger's undecided set, never from all draft shots.
        const excluded = new Set(bindings.excludedShotIds);
        const remaining = presentationScope(run, undefined).filter(id => !excluded.has(id));
        if (!remaining.length) throw new GenerationScopeRefusal("No undecided card still belongs to this plan. Check the current cards.");
        requested = remaining;
      }
      // 要摆的镜里有停住的模型就不摆：那张卡点了也发不出去。
      candidatesOnNextOffer(run, requested, now).forEach(refusePausedCandidate);
      const revision = run.revision;
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.present:${operationId}:${revision}`,
        expectedRevision: revision,
        type: "generation.present",
        // 点名原样转交（不点名就不带）：摆哪几镜由 reducer 里的 `presentGenerationPlan` 按出价账算，这里不补缺省。
        payload: { ...(requested === undefined ? {} : { shotIds: requested }), ...(policySnapshot ? { policySnapshot } : {}),
          ...(bindings?.presentationTargets?.length ? { canvasStamps: Object.fromEntries(
            bindings.presentationTargets.map(point => [point.shotId, stamp(point)])) } : {}) },
        issuedAt: now,
      });
      // 卡从「藏着」变「可见」也是一次 plan 变化：面板的报价卡读通道跟着这条事件刷新。
      return changed(result.run);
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
      // 交给画布、还没轮到的那几镜不在这里收：账本的变更订阅（`withdrawQueuedHandOvers`）对每一条关卡的写入都收一次。
      // 卡从「可见」回到「藏着」同样是一次 plan 变化：面板的报价卡读通道据此收卡。
      return changed(result.run);
    },
    // 停 = 没花的钱不再花，花出去的如实说。交给过画布的计划分两步：先和付费卡「取消」走同一条收回链（出价一关，
    // 还没交出去的同意当场收回），供应商忙、排着再试的也停下；一镜都没发出去过才把计划记成 cancelled，否则逐镜报撤不回 / 没发。
    async cancel(projectId, operationId, now) {
      const handOvers = () => (owner.readFull(projectId, operationId).generationPlan?.presentations ?? []).flatMap((presentation) => presentation.handOvers ?? []);
      let stop: GenerationOperation["stop"];
      if (handOvers().length > 0) {
        const open = owner.readFull(projectId, operationId);
        if (presentationIsOpen(open.generationPlan!)) await this.withdraw(projectId, operationId, now, "stopped");
        await hooks.stopCanvasRuns?.(projectId, handOvers().flatMap(({ settled, canvasRunId }) => settled || !canvasRunId ? [] : [canvasRunId]));
        const run = owner.readFull(projectId, operationId);
        const unknown = unknownSubmissionShotLabels(run);
        const shots = planShotIds(run.generationPlan!).map((shotId, index) => ({ shotId, number: index + 1 }));
        const unclear = shots.filter((shot) => unknown.includes(shot.shotId));
        const sent = shots.filter((shot) => !unclear.includes(shot) && shotEverSent(run, shot.shotId));
        stop = generationStopOf({ sent, unclear, notSent: shots.filter((shot) => !sent.includes(shot) && !unclear.includes(shot)) });
        if (sent.length + unclear.length > 0) return { ...read(projectId, operationId), stop };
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
    async trialNarrow({ projectId, operationId, gateId, authorizationDigest }, now) {
      const { run } = readPlan(projectId, operationId);
      const result = await owner.command(projectId, operationId, {
        commandId: `generation.trial_narrow:${operationId}:v${run.planVersion}`,
        expectedRevision: run.revision,
        type: "generation.trial_narrow",
        payload: { gateId, authorizationDigest },
        issuedAt: now,
      });
      const operation = operationFromRun(result.run);
      if (!operation) throw new Error("Production Run lost its generation plan");
      return operation;
    },
  };
}

