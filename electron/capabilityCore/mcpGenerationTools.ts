import { refuseArgument } from "./transportFailure";
import { createDocumentPlanAuthoring, readOperationAllowMissing } from './generationDocumentPlan';
import { planningForCall } from "./mcpGenerationPlanning";
import type { GenerationInvocationContext } from '../shared/agentCapabilities/generationInvocationContext';
import type { GenerationCallCatalog, GenerationCatalogSource } from "./liveGenerationRuntime";
import type { ProjectLeaseV2 } from "./projectLease";
import type { CatalogOwned, GenerationPlanningAuthorizationInput, GenerationPlanningCallDependenciesOf, GenerationPlanningCoreDependencies } from "./generationPlanningDependencies";
import type { ProjectAgentApprovalPolicy } from "../shared/agentCapabilities/capabilityApprovalPolicy";
import { unhostedCanvasVersionMessage, type AssetReferenceIdentity } from "./semanticGenerationCandidate";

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

export type { GenerationOperationDraftShot } from "./mcpGenerationMultiShot";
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
export type AsyncResolveAssetReferenceIdentity = (
  projectId: string,
  assetId: string,
) => AssetReferenceIdentity | undefined | Promise<AssetReferenceIdentity | undefined>;

export type GenerationPlanningHandlerDependencies<Call extends GenerationCallCatalog = GenerationCallCatalog> =
  Omit<GenerationPlanningCoreDependencies, CatalogOwned | "resolveAssetReferenceIdentity" | "warmAssetReferenceIdentities"> & {
    catalog: GenerationCatalogSource<Call>;
    resolveAssetReferenceIdentity?: AsyncResolveAssetReferenceIdentity;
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
  const mapShot = (shot: Record<string, unknown>): Record<string, unknown> => {
    const candidate = asPlainRecord(shot.candidate);
    return {
      ...shot,
      ...(Array.isArray(shot.references) ? { references: onList(shot.references) } : {}),
      ...(candidate && Array.isArray(candidate.references) ? { candidate: { ...candidate, references: onList(candidate.references) } } : {}),
    };
  };
  const next = mapShot(params);
  const patch = asPlainRecord(next.patch);
  if (patch && Array.isArray(patch.references)) next.patch = { ...patch, references: onList(patch.references) };
  if (Array.isArray(next.shots)) {
    next.shots = next.shots.map((shot) => {
      const rec = asPlainRecord(shot);
      return rec ? mapShot(rec) : shot;
    });
  }
  for (const key of ["items", "patches"] as const) {
    if (!Array.isArray(next[key])) continue;
    next[key] = next[key].map((entry) => {
      const rec = asPlainRecord(entry);
      if (!rec) return entry;
      const entryPatch = asPlainRecord(rec.patch);
      let updated: Record<string, unknown> = rec;
      if (Array.isArray(rec.references)) updated = { ...updated, references: onList(rec.references) };
      if (entryPatch && Array.isArray(entryPatch.references)) {
        updated = { ...updated, patch: { ...entryPatch, references: onList(entryPatch.references) } };
      }
      return updated;
    });
  }
  return next;
}

function unavailableCanvasSubject(): never {
  return refuseArgument("无法核实你选中的这版图片。请先让用户重新选择，不要换成主图或其他图片继续。", { field: "references" });
}

function collectReferencedAssetIds(params: Record<string, unknown>): string[] {
  const ids = new Set<string>();
  visitReferenceArrays(params, (list) => {
    for (const item of list as unknown[]) {
      const id = unpinnedRefIdOf(item);
      if (id) ids.add(id);
      const rawId = asPlainRecord(item)?.assetId;
      if (typeof rawId === "string" && rawId.trim()) ids.add(rawId.trim());
    }
    return list;
  });
  return [...ids];
}

async function resolveCanvasReferencesInParams(
  projectId: string,
  params: Record<string, unknown>,
  requestRenderer: GenerationPlanningHandlerDependencies["requestRenderer"],
  resolveIdentity: ((projectId: string, assetId: string) => Promise<AssetReferenceIdentity | undefined>) | undefined,
  subjects: NonNullable<GenerationInvocationContext["canvasSubjects"]>,
): Promise<Record<string, unknown>> {
  const bound = new Map<string, typeof subjects[number]>();
  const unresolvedCandidates: string[] = [];
  const seen = new Set<string>();
  visitReferenceArrays(params, (list) => {
    for (const item of list as unknown[]) {
      const id = unpinnedRefIdOf(item);
      const rawId = asPlainRecord(item)?.assetId;
      const key = id ?? (typeof rawId === "string" ? rawId.trim() : "");
      if (!key) continue;
      // An explicit, sent version precedes even an identically named library asset.
      const matches = subjects.filter(({ targetId, canvasResult }) =>
        key === targetId || key === canvasResult.resultId || key === targetId + ":" + canvasResult.resultId);
      if (matches.length) {
        if (!id || matches.length !== 1) unavailableCanvasSubject();
        bound.set(id, matches[0]!);
        continue;
      }
      if (subjects.some(({ targetId }) => key.startsWith(targetId + ":"))) unavailableCanvasSubject();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      unresolvedCandidates.push(id);
    }
    return list;
  });
  const unresolved: string[] = [];
  for (const id of unresolvedCandidates) {
    if (!resolveIdentity || !(await resolveIdentity(projectId, id))) unresolved.push(id);
  }
  if (!bound.size && !unresolved.length) return params;
  if (!resolveIdentity || !requestRenderer) {
    if (bound.size) unavailableCanvasSubject();
    return params;
  }
  // Keep subject aliases out of the legacy id lookup. An older renderer may only resolve ordinary ids.
  const selected = [...new Set(bound.values())].map(({ targetId, revision, canvasResult: { resultId, versionNo } }) =>
    ({ targetId, revision, canvasResult: { resultId, versionNo } }));
  if (new Set(selected.map(subject => subject.targetId)).size !== selected.length) unavailableCanvasSubject();
  let reply: unknown;
  try {
    reply = await requestRenderer(CANVAS_RESOLVE_ASSET_IDS_OP, {
      projectId, ids: unresolved, ...(selected.length ? { canvasSubjects: selected } : {}),
      ...(subjects.length && unresolved.length ? { includeCanvasSourceIds: true } : {}),
    }, CANVAS_RESOLVE_TIMEOUT_MS);
  } catch {
    if (bound.size) unavailableCanvasSubject();
    return params;
  }
  const body = asPlainRecord(reply) ?? {};
  const resolvedRaw = asPlainRecord(body.resolved) ?? {};
  const verified = new Map<string, string>();
  for (const [alias, subject] of bound) {
    const asset = resolvedRaw[subject.targetId];
    if (typeof asset !== "string" || !asset || (await resolveIdentity(projectId, asset))?.kind !== "image") unavailableCanvasSubject();
    verified.set(alias, asset);
  }
  const unresolvedSet = new Set(unresolved);
  const unhosted = new Set<string>(
    Array.isArray(body.unhosted)
      ? body.unhosted
        .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        .map((id) => id.trim())
        .filter((id) => unresolvedSet.has(id))
      : [],
  );
  const owners = asPlainRecord(body.canvasSourceIds) ?? {};
  for (const id of unresolved) {
    const mapped = typeof resolvedRaw[id] === "string" ? resolvedRaw[id].trim() : "";
    if (!mapped) continue;
    // Sent versions were already bound above. A loose result id from that card
    // can only point at a different version. Never substitute it for the sent one.
    const owner = owners[id];
    if (subjects.length && (typeof owner !== "string" || !owner || subjects.some(subject => subject.targetId === owner))) {
      unavailableCanvasSubject();
    }
    if (await resolveIdentity(projectId, mapped)) verified.set(id, mapped);
    else unhosted.add(id);
  }
  for (const id of unhosted) {
    if (!verified.has(id)) refuseArgument(unhostedCanvasVersionMessage(id), { field: "references" });
  }
  if (verified.size === 0) return params;
  return visitReferenceArrays(params, (list) => mapReferences(list, verified));
}

/**
 * 单次规划调用内的素材身份预热缓存：
 * - `warmOne` / `warmBatch` 异步解析并把结果（含确认为缺失时的 `undefined`）记进 `assets`；
 * - `cachedResolve` 严格区分「已核实不存在（返回 `undefined`）」与「未预先读取（直接抛程序错）」，
 *   防止任何遗漏预热的路径把现存素材静默冒充成「项目里没有这份素材」。
 */
export function createScopedAssetIdentityCache(resolve: AsyncResolveAssetReferenceIdentity) {
  const assets = new Map<string, AssetReferenceIdentity | undefined>();
  const inflight = new Map<string, Promise<AssetReferenceIdentity | undefined>>();
  const warmOne = async (projectId: string, assetId: string): Promise<AssetReferenceIdentity | undefined> => {
    const key = JSON.stringify([projectId, assetId]);
    if (assets.has(key)) return assets.get(key);
    let pending = inflight.get(key);
    if (!pending) {
      pending = Promise.resolve(resolve(projectId, assetId)).then((value) => {
        assets.set(key, value);
        inflight.delete(key);
        return value;
      }, (error) => {
        inflight.delete(key);
        throw error;
      });
      inflight.set(key, pending);
    }
    return pending;
  };
  const warmBatch = async (projectId: string, assetIds: Iterable<string>): Promise<void> => {
    await Promise.all([...new Set(assetIds)].map((id) => warmOne(projectId, id)));
  };
  const cachedResolve = (projectId: string, assetId: string): AssetReferenceIdentity | undefined => {
    const key = JSON.stringify([projectId, assetId]);
    if (!assets.has(key)) {
      throw new Error(`Asset reference identity was not preloaded for ${projectId}/${assetId}.`);
    }
    return assets.get(key);
  };
  return { warmOne, warmBatch, cachedResolve };
}

export function createGenerationPlanningHandler<Call extends GenerationCallCatalog>(deps: GenerationPlanningHandlerDependencies<Call>) {
  const { catalog, prepareAuthorization, start, reconcile, resolveAssetReferenceIdentity: resolve, ...shared } = deps;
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
    // Pinning and frame selection read the same asset snapshot within this call. Hash each file once (async streaming).
    const identityCache = resolve ? createScopedAssetIdentityCache(resolve) : undefined;
    const warmOne = identityCache?.warmOne;
    const warmBatch = identityCache?.warmBatch;
    const cachedResolve = identityCache?.cachedResolve;
    const subjects = input.origin?.host === "nomi" && input.origin.actorId === "project-agent-host" ? input.canvasSubjects : undefined;
    if (input.lease?.projectId && warmBatch) {
      const ids = collectReferencedAssetIds(input.params);
      if (input.capability === "plan" || input.capability === "extend") {
        const opId = typeof input.params.operationId === "string" ? input.params.operationId.trim() : "";
        const opIds = Array.isArray(input.params.items)
          ? input.params.items.flatMap((item) => {
            const id = asPlainRecord(item)?.operationId;
            return typeof id === "string" && id.trim() ? [id.trim()] : [];
          })
          : opId ? [opId] : [];
        for (const id of new Set(opIds)) {
          const existing = await readOperationAllowMissing(shared.operations.read, input.lease.projectId, id);
          for (const shot of existing?.shots ?? []) for (const ref of shot.candidate.references) ids.push(ref.assetId);
        }
      }
      if (ids.length) await warmBatch(input.lease.projectId, ids);
    }
    const params = input.lease?.projectId && CANVAS_ID_CAPABILITIES.has(input.capability) && (subjects?.length || (warmOne && shared.requestRenderer))
      ? await resolveCanvasReferencesInParams(input.lease.projectId, input.params, shared.requestRenderer, warmOne, subjects ?? [])
      : input.params;
    return planningForCall({
      ...shared,
      ...(cachedResolve ? { resolveAssetReferenceIdentity: cachedResolve } : {}),
      ...(warmBatch ? { warmAssetReferenceIdentities: warmBatch } : {}),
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
  canvasSubjects?: GenerationInvocationContext['canvasSubjects'];
  editReader?: GenerationInvocationContext['editReader'];
  modelNames?: GenerationInvocationContext['modelNames'];
  approvalPolicy?: ProjectAgentApprovalPolicy;
}) => unknown | Promise<unknown>;

