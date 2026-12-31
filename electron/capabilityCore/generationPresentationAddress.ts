import type { GenerationPlanningCoreDependencies } from "./generationPlanningDependencies";
import { refuseArgument } from "./transportFailure";
import type { GenerationInvocationContext } from "../shared/agentCapabilities/generationInvocationContext";
import type { PresentationTarget, ShotAddress } from "../shared/agentCapabilities/generationPlanSchemas";
import { resolveNamedGenerationShots } from "../shared/agentCapabilities/generationShotScope";

export type AddressedPresentation = {
  operationId: string; sourceDocumentId?: string; shotIds?: string[];
  presentationTargets?: PresentationTarget[]; excludedShotIds?: string[];
};

/** 他自己新建 / 复制的分镜只在文稿里，账本里一镜都没有：说「整份都生成」时，它在哪份文稿也只有窗口知道。 */
async function wholePlanInDocument(
  projectId: string, operationId: string, requestRenderer: GenerationPlanningCoreDependencies["requestRenderer"],
): Promise<AddressedPresentation | undefined> {
  const reply = await requestRenderer?.("storyboard.has-design", { projectId, inspectTargets: true, forPresentation: true, canvasTargets: [] }, 15_000);
  const sourceDocumentId = Array.isArray(reply) ? (reply as ShotAddress[]).find(row => row.operationId === operationId)?.sourceDocumentId : undefined;
  return sourceDocumentId ? { operationId, sourceDocumentId } : undefined;
}

/** History is evidence of a former binding, never evidence that the card still belongs to it. */
export async function addressPresentation(
  projectId: string, params: Record<string, unknown>, target: GenerationInvocationContext["storyboardTarget"],
  { operations, requestRenderer }: Pick<GenerationPlanningCoreDependencies, "operations" | "requestRenderer">,
): Promise<AddressedPresentation | undefined> {
  const planId = typeof params.operationId === "string" ? params.operationId.trim() : undefined;
  const names = params.shotIds as string[] | undefined;
  const reject = (why: string): never => refuseArgument(
    why + " No card was offered. Use look_at_canvas for current node ids and name cards of one plan at a time.", { field: "shotIds" });
  if (!planId && !names?.length) return reject("Name canvas cards or a plan.");
  if (target && target.projectId !== projectId) return reject("The project has changed.");

  const addresses = operations.canvasShots?.(projectId, names ?? [], "present") ?? [];
  const history = addresses.filter(row =>
    (row.operationId === planId && (!names || names.includes(row.shotId))) || row.nodeIds.some(id => names?.includes(id)));
  // An explicit draft and its shot ids use the same refusal as the plan itself.
  // Never infer card ownership from history or expand a storyboard selection.
  if (planId && names && !target && !history.some(row => row.nodeIds.some(id => names.includes(id)))) {
    const plan = addresses.filter(row => row.operationId === planId);
    if (plan.length && !plan.some(row => row.sourceDocumentId)) {
      resolveNamedGenerationShots(plan.map(row => row.shotId), names);
    }
  }
  // 没点名哪几镜、这一轮没指着分镜、账本里也没有它：整份都在文稿里。
  if (planId && ![names, target, history[0]].some(Boolean)) return wholePlanInDocument(projectId, planId, requestRenderer);
  if (planId && !history.some(row => row.nodeIds.length) && (!names || !requestRenderer)) return;
  if (!requestRenderer) return reject("The current bindings could not be verified.");
  const canvasTargets = target ? [] : history.filter(row => !row.sourceDocumentId && row.nodeIds.length);
  const reply = await requestRenderer("storyboard.has-design", { projectId, inspectTargets: true, forPresentation: true,
    ...(target ? { documentId: target.sourceDocumentId } : {}), canvasTargets }, 15_000);
  if (!Array.isArray(reply)) return reject("The current bindings could not be verified.");

  const allowed = (row: ShotAddress) => !target || (row.sourceDocumentId === target.sourceDocumentId
    && target.plans.some(plan => plan.id === row.operationId) && (!target.designId || row.operationId === target.designId)
    && (!target.shotIds || target.shotIds.includes(row.shotId)));
  const same = (a: ShotAddress, b: ShotAddress) => a.operationId === b.operationId && a.shotId === b.shotId && a.sourceDocumentId === b.sourceDocumentId;
  const live = (reply as ShotAddress[]).filter(row => {
    const point = row.presentation;
    if (!allowed(row) || !point || point.shotId !== row.shotId || row.nodeIds.length !== 1 || row.nodeIds[0] !== point.nodeId) return false;
    if (row.sourceDocumentId) return true;
    return canvasTargets.some(saved => same(saved, row) && saved.nodeIds.includes(point.nodeId) &&
      typeof saved.prior === "number" && saved.prior === point.prior);
  });
  const excludedShotIds = history.filter(row => row.operationId === planId && row.nodeIds.length &&
    !live.some(current => same(current, row) && row.nodeIds.includes(current.presentation!.nodeId))).map(row => row.shotId);
  if (!names) {
    // A canvas result can predate this Run's offer ledger. It may only subtract from the
    // pending set. Never turn this inspection into an explicit request for all other cards.
    const presentationTargets = live.flatMap(row => {
      if (row.operationId !== planId || row.sourceDocumentId || !row.presentation) return [];
      if (row.presentation.hasResult) {
        excludedShotIds.push(row.shotId);
        return [];
      }
      return [row.presentation];
    });
    if (!planId || (!excludedShotIds.length && !presentationTargets.length)) return;
    const sourceDocumentId = history.find(row => row.operationId === planId)?.sourceDocumentId;
    return { operationId: planId, sourceDocumentId, ...(excludedShotIds.length ? { excludedShotIds } : {}),
      ...(presentationTargets.length ? { presentationTargets } : {}) };
  }

  const selected: ShotAddress[] = [];
  for (const name of names) {
    // A plan + stable shot id may also refer to a draft which has never been materialized.
    const byShot = planId && history.find(row => row.operationId === planId && row.shotId === name);
    const byNode = live.filter(row => row.presentation!.nodeId === name);
    if (byNode.length) {
      if (byNode.length !== 1) return reject(name + " has conflicting current bindings.");
      selected.push(byNode[0]);
      continue;
    }
    if (!planId) return reject(name + " is not a unique current canvas card in this selection.");
    const rows = (reply as ShotAddress[]).filter(row => row.operationId === planId && row.shotId === name && allowed(row));
    if (excludedShotIds.includes(name) || rows.length > 1 || rows.some(row => row.nodeIds.length && !live.includes(row))) {
      return reject(name + " is no longer bound to this plan.");
    }
    if (rows.length) selected.push(rows[0]);
    else if (byShot && !byShot.sourceDocumentId && !byShot.nodeIds.length && !target) selected.push(byShot);
    else return reject(name + " is not in this plan or selection.");
  }
  const first = selected[0];
  if (!first) return reject("No cards were named.");
  if (selected.some(row => row.operationId !== first.operationId || row.sourceDocumentId !== first.sourceDocumentId ||
    (planId && row.operationId !== planId))) {
    return reject(selected.map((row, i) => names[i] + " belongs to " + row.operationId + " (" + row.shotId + ").").join("\n"));
  }
  const shotIds = selected.map(row => row.shotId);
  if (new Set(shotIds).size !== shotIds.length) return reject("Name each card only once.");
  const presentationTargets = selected.flatMap(row => row.presentation ? [row.presentation] : []);
  return { operationId: first.operationId, sourceDocumentId: first.sourceDocumentId, shotIds,
    ...(presentationTargets.length ? { presentationTargets } : {}) };
}
