import { APIMART_FRESH_AUTO_TEXT_PRIORITY } from "./apimartTexts";
import { APIMART_VENDOR_SEED } from "./apimartVendor";
import { CANONICAL_MODEL_IDS, curatedCatalogLifecycle } from "./seedModelIdentity";
import type { Model } from "./types";

export type CuratedModel = {
  modelKey: string;
  labelZh: string;
  kind: Model["kind"];
  archetypeId?: string;
  /** 代码所有的额外 meta（如 ComfyUI 长尾 workflow 的 parameters 动态控件）；与 archetypeId 合并进 meta。 */
  meta?: Record<string, unknown>;
  /** 按 token 计费的价目（USD / 每百万 token）。代码所有，随 seed 对账自愈。 */
  tokenPricing?: Model["tokenPricing"];
  /** 显式不按 token 计费。与 `tokenPricing` 互斥（`check:archetype-sources` 的价目段守着）。 */
  free?: true;
};

function curatedModelMeta(c: CuratedModel): Record<string, unknown> {
  const canonicalId = CANONICAL_MODEL_IDS[c.modelKey];
  return {
    ...(c.archetypeId ? { archetypeId: c.archetypeId } : {}),
    ...(canonicalId ? { canonicalModelId: canonicalId } : {}),
    ...(c.meta || {}),
    catalogLifecycle: curatedCatalogLifecycle(c.modelKey),
  };
}

export function initialModelMeta(c: CuratedModel, vendorKey: string, isFreshCatalog: boolean) {
  const curatedMeta = curatedModelMeta(c);
  const freshPriority =
    isFreshCatalog &&
    vendorKey === APIMART_VENDOR_SEED.key &&
    Object.prototype.hasOwnProperty.call(APIMART_FRESH_AUTO_TEXT_PRIORITY, c.modelKey)
      ? APIMART_FRESH_AUTO_TEXT_PRIORITY[c.modelKey]
      : undefined;
  return freshPriority !== undefined ? { ...curatedMeta, autoTextPriority: freshPriority } : curatedMeta;
}

// 已有行保留原优先级，缺失时只补 curated 声明的值，避免老装机被切到新装机默认模型。
export function modelMetaForReconciliation(c: CuratedModel, exMeta: Record<string, unknown>): Record<string, unknown> {
  const { autoTextPriority, ...forcedMeta } = curatedModelMeta(c);
  return {
    ...forcedMeta,
    ...(exMeta.autoTextPriority === undefined && autoTextPriority !== undefined ? { autoTextPriority } : {}),
  };
}
