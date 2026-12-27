import { refuseArgument } from "./transportFailure";
import { createDocumentPlanAuthoring } from './generationDocumentPlan';
import { planningForCall } from "./mcpGenerationPlanning";
import type { GenerationInvocationContext } from '../shared/agentCapabilities/generationInvocationContext';
import type { GenerationCallCatalog, GenerationCatalogSource } from "./liveGenerationRuntime";
import type { ProjectLeaseV2 } from "./projectLease";
import type { CatalogOwned, GenerationPlanningAuthorizationInput, GenerationPlanningCallDependenciesOf, GenerationPlanningCoreDependencies } from "./generationPlanningDependencies";
import type { ProjectAgentApprovalPolicy } from "../shared/agentCapabilities/capabilityApprovalPolicy";
import { unhostedCanvasVersionMessage } from "./semanticGenerationCandidate";
import { coldstartEtaForGate, gateRowsFor } from "./generationGateProjections";

export { coldstartEtaForGate, gateRowsFor };

/**
 * The semantic MCP surface is deliberately data-only.  These tools are the
 * same vocabulary a GUI adapter uses; neither the catalog nor this handler
 * knows a vendor-specific parameter or calls a provider.
 *
 * 面收敛（surface-16-collapse）：generation-operation 的 8 步 CRUD + get_context 塌成 5 个贴生命周期的工具。
 * get_context 收进 nomi_read（target=generation_context）不在此。收敛只在 catalog 层：build 按 phase/action 分派
 * 到**原 method 字面量**（能力核 handler 的 capability 分支逐字不动，付费 seam 一行不碰）；多态工具带
 * resolveMethod(args)→内部路由键（SEMANTIC_GENERATION_ROUTES 据此选 capability）。
 */

export type { GenerationOperationDraftShot, StoryboardPlanResult } from "./mcpGenerationMultiShot";
export type { GenerationOperation, GenerationOperationStore } from "./generationOperationTypes";
import type { GenerationAuthorizationPreparation, GenerationOperation } from "./generationOperationTypes";

type ReconcileOutcome = Parameters<NonNullable<GenerationPlanningHandlerDependencies["reconcile"]>>[1];

/** 规划逻辑在**一次调用之内**用的全部依赖：目录那几样已经是这次调用入口取的那一版。 */
export type GenerationPlanningCallDependencies = GenerationPlanningCallDependenciesOf<ReconcileOutcome>;

/**
 * 装配规划逻辑要交的东西。目录只有一个入口 `catalog`：每次工具调用在入口 `openCall()` 取一版，
 * 规划读它，宿主在调用里做的三件事（准备授权 / 开拍 / 核对）也在最后一个参数上收到同一版——
 * 没有「不带这一版也能调」的写法，所以不存在调用里悄悄读到另一版目录的路。
 */
export type GenerationPlanningHandlerDependencies<Call extends GenerationCallCatalog = GenerationCallCatalog> =
  Omit<GenerationPlanningCoreDependencies, CatalogOwned> & {
    catalog: GenerationCatalogSource<Call>;
    prepareAuthorization?: (input: GenerationPlanningAuthorizationInput, catalog: Call) => GenerationAuthorizationPreparation | Promise<GenerationAuthorizationPreparation>;
    start?: (operation: GenerationOperation, lease: ProjectLeaseV2, catalog: Call) => unknown | Promise<unknown>;
    reconcile?: (operation: GenerationOperation, outcome: "found" | "not_found", lease: ProjectLeaseV2, catalog: Call) => unknown | Promise<unknown>;
  };

const CANVAS_ID_CAPABILITIES = new Set(["create", "extend", "plan"]);
const CANVAS_RESOLVE_ASSET_IDS_OP = "canvas.resolve-asset-ids";
const CANVAS_RESOLVE_TIMEOUT_MS = 10_000;

const asPlainRecord = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

function unpinnedRefIdOf(item: unknown): string | undefined {
  if (typeof item === "string") return item.trim() || undefined;
  const ref = asPlainRecord(item);
  if (!ref) return undefined;
  if (typeof ref.contentHash === "string" && ref.contentHash && ref.version !== undefined) return undefined;
  return typeof ref.assetId === "string" && ref.assetId.trim() ? ref.assetId.trim() : undefined;
}

function mapReferences(list: unknown, map: ReadonlyMap<string, string>): unknown {
  if (!Array.isArray(list)) return list;
  let changed = false;
  const next = list.map((item) => {
    const id = unpinnedRefIdOf(item);
    const mapped = id ? map.get(id) : undefined;
    if (!mapped) return item;
    changed = true;
    return typeof item === "string" ? mapped : { ...(item as Record<string, unknown>), assetId: mapped };
  });
  return changed ? next : list;
}

function visitReferenceArrays(params: Record<string, unknown>, onList: (list: unknown) => unknown): Record<string, unknown> {
  const next: Record<string, unknown> = { ...params };
  const update = (target: Record<string, unknown>, key: string) => {
    if (Array.isArray(target[key])) target[key] = onList(target[key]);
  };
  update(next, "references");
  const candidate = asPlainRecord(next.candidate);
  if (candidate && Array.isArray(candidate.references)) next.candidate = { ...candidate, references: onList(candidate.references) };
  const patch = asPlainRecord(next.patch);
  if (patch && Array.isArray(patch.references)) next.patch = { ...patch, references: onList(patch.references) };
  if (Array.isArray(next.shots)) {
    next.shots = next.shots.map((shot) => {
      const rec = asPlainRecord(shot);
      return rec && Array.isArray(rec.references) ? { ...rec, references: onList(rec.references) } : shot;
    });
  }
  for (const key of ["items", "patches"] as const) {
    if (!Array.isArray(next[key])) continue;
    next[key] = next[key].map((entry) => {
      const rec = asPlainRecord(entry);
      const entryPatch = rec ? asPlainRecord(rec.patch) : undefined;
      return rec && entryPatch && Array.isArray(entryPatch.references)
        ? { ...rec, patch: { ...entryPatch, references: onList(entryPatch.references) } }
        : entry;
    });
  }
  return next;
}

async function resolveCanvasReferencesInParams(
  projectId: string,
  params: Record<string, unknown>,
  requestRenderer: NonNullable<GenerationPlanningHandlerDependencies["requestRenderer"]>,
  resolveIdentity: (projectId: string, assetId: string) => unknown,
): Promise<Record<string, unknown>> {
  const unresolved: string[] = [];
  const seen = new Set<string>();
  visitReferenceArrays(params, (list) => {
    for (const item of list as unknown[]) {
      const id = unpinnedRefIdOf(item);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      if (!resolveIdentity(projectId, id)) unresolved.push(id);
    }
    return list;
  });
  if (unresolved.length === 0) return params;
  let reply: unknown;
  try {
    reply = await requestRenderer(CANVAS_RESOLVE_ASSET_IDS_OP, { projectId, ids: unresolved }, CANVAS_RESOLVE_TIMEOUT_MS);
  } catch {
    return params;
  }
  const body = asPlainRecord(reply);
  if (!body) return params;
  const resolvedRaw = asPlainRecord(body.resolved) ?? {};
  const verified = new Map<string, string>();
  const unresolvedSet = new Set(unresolved);
  const unhosted = new Set<string>(
    Array.isArray(body.unhosted)
      ? body.unhosted
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim())
        .filter((id) => unresolvedSet.has(id))
      : [],
  );
  for (const id of unresolved) {
    const mapped = typeof resolvedRaw[id] === "string" ? resolvedRaw[id].trim() : "";
    if (!mapped) continue;
    if (resolveIdentity(projectId, mapped)) verified.set(id, mapped);
    else unhosted.add(id);
  }
  for (const id of unhosted) {
    if (!verified.has(id)) refuseArgument(unhostedCanvasVersionMessage(id), { field: "references" });
  }
  if (verified.size === 0) return params;
  return visitReferenceArrays(params, (list) => mapReferences(list, verified));
}

export function createGenerationPlanningHandler<Call extends GenerationCallCatalog>(deps: GenerationPlanningHandlerDependencies<Call>) {
  const { catalog, prepareAuthorization, start, reconcile, ...shared } = deps;
  // 跨调用要记住的只有这一样（同一请求先后两次起草，补在同一份方案上）。
  const documentPlans = createDocumentPlanAuthoring({
    ...(shared.requestRenderer ? { requestRenderer: shared.requestRenderer } : {}),
    ...(shared.resolveStoryboardReferenceUrl ? { resolveStoryboardReferenceUrl: shared.resolveStoryboardReferenceUrl } : {}),
  });
  return async (input: Parameters<GenerationPlanningHandler>[0]): Promise<unknown> => {
    // 这次调用的那一版目录：只在这里取一次，往下全是传值。
    const call = catalog.openCall();
    const inCall: Pick<GenerationPlanningCallDependencies, "prepareAuthorization" | "start" | "reconcile"> = {};
    if (prepareAuthorization) inCall.prepareAuthorization = (prepare) => prepareAuthorization(prepare, call);
    if (start) inCall.start = (operation, lease) => start(operation, lease, call);
    if (reconcile) inCall.reconcile = (operation, outcome, lease) => reconcile(operation, outcome, lease, call);
    // Pinning and frame selection read the same asset snapshot within this call. Hash each file once.
    const resolve = shared.resolveAssetReferenceIdentity;
    const assets = new Map<string, ReturnType<NonNullable<typeof resolve>>>();
    const cachedResolve = resolve ? (projectId: string, assetId: string) => {
      const key = JSON.stringify([projectId, assetId]);
      if (!assets.has(key)) assets.set(key, resolve(projectId, assetId));
      return assets.get(key);
    } : undefined;
    const params = cachedResolve && shared.requestRenderer && input.lease?.projectId && CANVAS_ID_CAPABILITIES.has(input.capability)
      ? await resolveCanvasReferencesInParams(input.lease.projectId, input.params, shared.requestRenderer, cachedResolve)
      : input.params;
    return planningForCall({
      ...shared,
      ...(cachedResolve ? { resolveAssetReferenceIdentity: cachedResolve } : {}),
      registry: call.registry,
      providerReadiness: call.providerReadiness,
      resolveShotPrice: call.resolveShotPrice,
      defaultModelForTaskKind: call.defaultModelForTaskKind,
      get videoModelCandidates() { return call.videoModelCandidates; },
      ...inCall,
    }, documentPlans, input.editReader)({ ...input, params });
  };
}

/** 已装配的 planning seam 可调用面（agent/MCP 与 GUI 窄 IPC 共用同一实例 → 候选集/决策天然同源）。
 *  返回类型取松散版（unknown | Promise）以兼容 authorities 注入的 DispatchContext 版 seam。 */
export type GenerationPlanningHandler = (input: {
  capability: string;
  params: Record<string, unknown>;
  lease?: ProjectLeaseV2;
  origin?: { host: string; actorId?: string; sourceDocument?: { documentId: string; revision: number; contentHash: string } };
  turnId?: string;
  checkPresentation?: GenerationInvocationContext['checkPresentation'];
  storyboardTarget?: GenerationInvocationContext['storyboardTarget'];
  editReader?: GenerationInvocationContext['editReader'];
  modelNames?: GenerationInvocationContext['modelNames'];
  approvalPolicy?: ProjectAgentApprovalPolicy;
}) => unknown | Promise<unknown>;

export { createInMemoryGenerationOperationStore } from "./mcpGenerationOperationMemoryStore";
