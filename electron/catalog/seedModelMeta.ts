import {
  APIMART_TEXT_MODELS,
  APIMART_FRESH_DEFAULT_PRIORITY,
  APIMART_FRESH_DEFAULT_TEXT_MODEL,
} from "./apimartTexts";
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
  /** 非档案、非 token 计费内置模型的官方文档出处。代码所有，随 seed 对账自愈。 */
  docSource?: Model["docSource"];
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
  return isFreshCatalog && vendorKey === APIMART_VENDOR_SEED.key && c.modelKey === APIMART_FRESH_DEFAULT_TEXT_MODEL
    ? { ...curatedMeta, autoTextPriority: APIMART_FRESH_DEFAULT_PRIORITY }
    : curatedMeta;
}

// 已有行保留原优先级，缺失时只补 curated 声明的值，避免老装机被切到新装机默认模型。
export function modelMetaForReconciliation(c: CuratedModel, exMeta: Record<string, unknown>): Record<string, unknown> {
  const { autoTextPriority, ...forcedMeta } = curatedModelMeta(c);
  return {
    ...forcedMeta,
    ...(exMeta.autoTextPriority === undefined && autoTextPriority !== undefined ? { autoTextPriority } : {}),
  };
}

/**
 * 目录里带着全新安装的记号时，让它落在当前的默认型号上，原来带它的行退回声明里的值。
 * 只改这一个键（不动 `updatedAt`）；跑几遍结果一样。当前默认那一行不在了，记号随之拿掉。
 * 要在这家的种子行都对账完之后调（当前默认可能是这一版才插进去的行）。
 */
export function moveDefaultMarker(models: Model[], vendorKey: string): boolean {
  if (vendorKey !== APIMART_VENDOR_SEED.key) return false;
  const apimart = (model: Model) => model.vendorKey === APIMART_VENDOR_SEED.key;
  const priority = (model: Model) => (model.meta as Record<string, unknown> | undefined)?.autoTextPriority;
  const marked = (model: Model) => priority(model) === APIMART_FRESH_DEFAULT_PRIORITY;
  if (!models.some((model) => apimart(model) && marked(model))) return false;
  let changed = false;
  models.forEach((model, index) => {
    const target = model.modelKey === APIMART_FRESH_DEFAULT_TEXT_MODEL;
    if (!apimart(model) || target === marked(model)) return;
    const meta = { ...(model.meta as Record<string, unknown> | undefined) };
    const declared = APIMART_TEXT_MODELS.find((row) => row.modelKey === model.modelKey)?.meta?.autoTextPriority;
    if (target) meta.autoTextPriority = APIMART_FRESH_DEFAULT_PRIORITY;
    else if (declared === undefined) delete meta.autoTextPriority;
    else meta.autoTextPriority = declared;
    models[index] = { ...model, meta };
    changed = true;
  });
  return changed;
}
