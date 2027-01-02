/**
 * 测试用：拿一张静态模型表当「这次调用的那一版目录」。
 *
 * 静态表本来就只有一版，所以每次 `openCall()` 回同一个值。只给测规划逻辑本身的测试用——
 * 它造出来的规划交不进两个宿主用到规划的那几个位置（那里只认生成装配工厂发的，见 `generationDomain.ts`）。
 */
import type { GenerationCallCatalog, GenerationCatalogSource } from "./liveGenerationRuntime";
import type { CatalogOwned } from "./generationPlanningDependencies";
import type { AsyncResolveAssetReferenceIdentity, GenerationPlanningCallDependencies, GenerationPlanningHandlerDependencies } from "./mcpGenerationTools";
import { deriveShotPrice, type PricingResolver } from "../shared/contracts/shotPricingRule";

const CATALOG_OWNED: readonly string[] = ["registry", "providerReadiness", "videoModelCandidates", "defaultModelForTaskKind", "resolveModelPricing"] satisfies readonly CatalogOwned[];

/** 静态目录只提供模型行，逐镜查价仍走共用算式。没有匹配行时由算式返回未知。 */
export function fixedShotPriceResolver(resolvePricing: PricingResolver): GenerationCallCatalog["resolveShotPrice"] {
  return (candidate) => deriveShotPrice({ candidate, resolvePricing });
}

function staticCall(source: Pick<GenerationCallCatalog, "registry">): GenerationCallCatalog {
  const call: GenerationCallCatalog = {
    get registry() { return source.registry; },
    resolveShotPrice: fixedShotPriceResolver((providerId, modelId) => call.resolveModelPricing?.(providerId, modelId)),
  };
  return call;
}

/** 一张静态表 → 目录来源（可带上价格、候选、默认模型、就绪这几样，都算同一版）。 */
export function fixedCatalogCall(
  registry: GenerationCallCatalog["registry"],
  extras: Omit<GenerationCallCatalog, "registry" | "resolveShotPrice"> = {},
): GenerationCatalogSource {
  const call = staticCall({ registry });
  Object.defineProperties(call, Object.getOwnPropertyDescriptors(extras));
  return { openCall: () => call };
}

type FixedPlanningDependencies = Omit<GenerationPlanningCallDependencies, "resolveShotPrice" | "resolveAssetReferenceIdentity">
  & { resolveAssetReferenceIdentity?: AsyncResolveAssetReferenceIdentity }
  & Pick<GenerationCallCatalog, "resolveModelPricing">;

/** 静态目录依赖 → 装配规划逻辑要的形状。访问器原样搬（不提前求值）。 */
export function withFixedCatalog(deps: FixedPlanningDependencies): GenerationPlanningHandlerDependencies {
  const call = staticCall(deps);
  const rest: GenerationPlanningHandlerDependencies = {
    get operations() { return deps.operations; },
    catalog: { openCall: () => call },
  };
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(deps))) {
    Object.defineProperty(CATALOG_OWNED.includes(key) ? call : rest, key, descriptor);
  }
  return rest;
}
