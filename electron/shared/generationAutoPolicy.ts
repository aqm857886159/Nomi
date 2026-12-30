/**
 * 新装的人「自动」出视频用哪个模型、哪一档（2026-12-27）。画布、助手补默认、设置页都只问这里。
 *
 * 规则只有一条：不超过 15 秒用 Seedance 2.0 Mini，更长的用 Seedance 2.5，两个都带同一档清晰度
 * （盘上的 `starterVideoResolution`，他上次点「生成」时停着的那一格）。
 * 老用户没有这一档 → `starterVideoResolutionOf` 返回 null，调用方照旧走推荐梯队，这里一行都不参与。
 *
 * 认模型只看身份表和档案声明，不看某一家的写法：同一个 Mini，有的家是独立一行，有的家是 2.0 那一行的 `mini` 变体。
 */
import { CANONICAL_MODEL_IDS } from "./modelCanonicalIds";
import { compareVendorLanding } from "./contracts/vendorPreference";
import {
  STARTER_VIDEO_RESOLUTIONS,
  isStarterVideoResolution,
  type GenerationModelDefaults,
  type StarterVideoResolution,
} from "./contracts/generationModelDefaultsContract";
import { archetypeChoiceInMeta, resolveArchetypeVariant, resolveModelArchetype } from "./modelArchetypes";
import { paramSeconds } from "./videoCapabilities/paramValue";

/** 便宜那个模型一条最长几秒；超过就换能出长镜头的那个。 */
export const STARTER_SHORT_MAX_SECONDS = 15;

/** 「自动」此刻走便宜档的哪一格；老用户、或手选了固定视频模型 → null。 */
export function starterVideoResolutionOf(defaults: GenerationModelDefaults): StarterVideoResolution | null {
  return defaults.byKind.video ? null : defaults.starterVideoResolution ?? null;
}

type StarterRow = Readonly<{ modelKey: string; vendorKey: string; meta?: unknown }>;

export type StarterVideoModel<Row extends StarterRow = StarterRow> = Readonly<{ row: Row; variantId?: string }>;

/** 这台机器上能用的两个。没有便宜那个就整个不走便宜档；没有出长镜头的那个，只有长的照旧走推荐梯队。 */
export type StarterVideoModels<Row extends StarterRow = StarterRow> = Readonly<{
  short: StarterVideoModel<Row>;
  long: StarterVideoModel<Row> | null;
}>;

function ranVariantId(model: Readonly<{ modelKey: string; vendorKey: string }>, variantId: string | undefined): string | undefined {
  const input = { variantId, modelId: model.modelKey };
  const archetype = resolveModelArchetype({ modelKey: model.modelKey, vendorKey: model.vendorKey }, { variant: input });
  return archetype ? resolveArchetypeVariant(archetype, input)?.id : variantId;
}

/** 两档清晰度都给得出，才配上卡上那两格。 */
function offersBothResolutions(row: StarterRow, variantId: string | undefined, modeId?: string): boolean {
  const archetype = resolveModelArchetype(
    { modelKey: row.modelKey, vendorKey: row.vendorKey, meta: row.meta },
    { variant: { variantId, modelId: row.modelKey } },
  );
  if (!archetype || (variantId && !archetype.variants?.some((variant) => variant.id === variantId))) return false;
  const mode = archetype.modes.find((item) => item.id === (modeId ?? archetype.defaultModeId)) ?? archetype.modes[0];
  const offered = mode?.params.find((param) => param.key === "resolution")?.options?.map((option) => String(option.value)) ?? [];
  return STARTER_VIDEO_RESOLUTIONS.every((resolution) => offered.includes(resolution));
}

const ROLE_BY_IDENTITY: Readonly<Record<string, Readonly<{ role: "short" | "long"; variantId?: string }>>> = {
  "seedance 2.0 mini": { role: "short" },
  "seedance 2.0": { role: "short", variantId: "mini" },
  "seedance 2.5": { role: "long" },
};

/**
 * 从此刻能用的视频模型里挑出短、长两个。同一个模型几家都有时，先走哪家由供应商偏好定（`compareVendorLanding`）。
 * 没有便宜那个 → null：照旧走推荐梯队。
 */
export function pickStarterVideoModels<Row extends StarterRow>(
  rows: readonly Row[],
  orderedVendorKeys: readonly string[],
  isAiling: (row: Row) => boolean = () => false,
): StarterVideoModels<Row> | null {
  const best = (wanted: "short" | "long"): StarterVideoModel<Row> | null => {
    const matches = rows.flatMap((row, index) => {
      const known = ROLE_BY_IDENTITY[CANONICAL_MODEL_IDS[row.modelKey] ?? ""];
      if (known?.role !== wanted || !offersBothResolutions(row, known.variantId)) return [];
      return [{ row, index, ailing: isAiling(row), ...(known.variantId ? { variantId: known.variantId } : {}) }];
    }).sort((a, b) => Number(a.ailing) - Number(b.ailing)
      || compareVendorLanding(a.row.vendorKey || null, b.row.vendorKey || null, orderedVendorKeys)
      || a.index - b.index);
    const first = matches[0];
    return first ? { row: first.row, ...(first.variantId ? { variantId: first.variantId } : {}) } : null;
  };
  const short = best("short");
  return short ? { short, long: best("long") } : null;
}

/** 这一条长到便宜那个出不了。没写时长按短的算。 */
export function needsLongClip(parameters: Record<string, unknown>): boolean {
  return (paramSeconds(parameters) ?? 0) > STARTER_SHORT_MAX_SECONDS;
}

/** 这一条用哪一个；要的那种长度没有便宜档 → null（不拿另一个硬凑，照旧走推荐梯队）。 */
export function starterVideoModelFor<Model>(
  models: Readonly<{ short: Model; long: Model | null }>,
  parameters: Record<string, unknown>,
): Model | null {
  return needsLongClip(parameters) ? models.long : models.short;
}

/**
 * 这个节点此刻停在便宜档的哪一格：没人点过名（`modelAuto`）、用的正是按它的时长该用的那一个、清晰度是两格之一、
 * 它此刻的出法两档都给得出（样片只出一档，不算）。有一样对不上 → null，卡上的两格不管它。
 */
export function starterResolutionInMeta(
  meta: Record<string, unknown>,
  model: Readonly<{ modelKey: string; vendorKey: string }>,
): StarterVideoResolution | null {
  if (meta.modelAuto !== true || !isStarterVideoResolution(meta.resolution)) return null;
  const known = ROLE_BY_IDENTITY[CANONICAL_MODEL_IDS[model.modelKey] ?? ""];
  if (known?.role !== (needsLongClip(meta) ? "long" : "short")) return null;
  const choice = archetypeChoiceInMeta(meta);
  // 卡上没记档 = 用默认那一档，问唯一主人。
  if (known.variantId && ranVariantId(model, choice.variantId) !== known.variantId) return null;
  return offersBothResolutions(model, known.variantId, choice.modeId) ? meta.resolution : null;
}
