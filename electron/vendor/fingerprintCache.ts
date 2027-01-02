// 指纹缓存（harness S8）：hash(NormalizedRecipe) → 终态成功 TaskResult。
// 键含 projectId（防跨项目引用资产路径）；纯内存有界 LRU（lru-cache），深拷贝用原生 structuredClone。
import crypto from "node:crypto";
import { LRUCache } from "lru-cache";
import { traceVendorCached } from "../events/vendorCallTrace";
import type { NormalizedRecipe } from "./provenance";

type TaskResultLike = {
  id: string;
  kind: string;
  status: string;
  assets: unknown[];
  raw?: unknown;
  provenance?: unknown;
};

type ProvenanceLike = {
  vendorRequestId?: string;
  fromCache?: boolean;
  cacheSourceRunId?: string;
};

/** 命中复用时如实改写返回副本的 provenance：抹原始 vendorRequestId、标 fromCache、留 cacheSourceRunId。 */
function markProvenanceAsCached(result: TaskResultLike): void {
  if (!result.provenance || typeof result.provenance !== "object") return;
  const prov = result.provenance as ProvenanceLike;
  prov.cacheSourceRunId = result.id;
  prov.fromCache = true;
  delete prov.vendorRequestId;
}

const MAX_FINGERPRINT_CACHE_ENTRIES = 512;
const cache = new LRUCache<string, TaskResultLike>({ max: MAX_FINGERPRINT_CACHE_ENTRIES });

export function recipeFingerprint(recipe: NormalizedRecipe): string {
  const stable = JSON.stringify({
    vendorKey: recipe.vendorKey,
    modelKey: recipe.modelKey,
    mappingId: recipe.mappingId ?? null,
    kind: recipe.kind,
    prompt: recipe.prompt,
    seed: recipe.seed ?? null,
    params: recipe.params,
  });
  return crypto.createHash("sha256").update(stable).digest("hex").slice(0, 32);
}

const key = (projectId: string, fingerprint: string) => `${projectId}\0${fingerprint}`;

/** 命中读取：forceRerun / 无 projectId → 不读。 */
export function readCachedTaskResult(input: {
  projectId: string;
  fingerprint: string;
  nodeId?: string;
  extras?: Record<string, unknown> | null;
}): TaskResultLike | null {
  if (!input.projectId || input.extras?.forceRerun === true) return null;
  const hit = cache.get(key(input.projectId, input.fingerprint));
  if (!hit) return null;
  const result = structuredClone(hit);
  markProvenanceAsCached(result);
  traceVendorCached(input.projectId, { runId: result.id, nodeId: input.nodeId, fingerprint: input.fingerprint });
  return result;
}

/** 只记终态成功且有产物的结果；同键覆盖。 */
export function rememberTaskResult(projectId: string, fingerprint: string | undefined, result: TaskResultLike): void {
  if (!projectId || !fingerprint) return;
  if (result.status !== "succeeded" || !Array.isArray(result.assets) || result.assets.length === 0) return;
  cache.set(key(projectId, fingerprint), structuredClone(result));
}

/** @internal 只给测试用 */
export function resetFingerprintCacheForTests(): void {
  cache.clear();
}
