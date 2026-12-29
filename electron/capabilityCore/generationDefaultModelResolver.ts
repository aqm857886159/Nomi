import type { CatalogState, Model } from "../catalog/types";
import { createCatalogAvailability } from "../catalog/catalogModelAvailability";
import { derivePublishedExecution } from "../shared/modelPublication";
import {
  readGenerationModelDefaults,
  type GenerationDefaultTaskKind,
  type GenerationModelDefaults,
} from "../settings/generationModelDefaultsSettings";
import { mediaKindForTaskKind } from "../shared/contracts/generationModelDefaultsContract";
import { readCatalog } from "../catalog/catalogStore";
import { type KeyStatusProbe } from "../catalog/secrets";
import { SINGLE_SHOT_GENERATION_MODULE_ID } from "../shared/generationModuleId";
import { pickStarterVideoModels, starterVideoResolutionOf, type StarterVideoModel } from "../shared/generationAutoPolicy";
import type { StarterVideoResolution } from "../shared/contracts/generationModelDefaultsContract";
import { readVendorPreferenceSettings } from "../settings/vendorPreferenceSettings";

/** The candidate identity consumed by the semantic storyboard planner. */
export type GenerationStoryboardDefault = Readonly<{
  moduleId: typeof SINGLE_SHOT_GENERATION_MODULE_ID;
  providerId: string;
  modelId: string;
  mode: GenerationDefaultTaskKind;
  /** 新装的人视频走「自动」：上面那两段是短镜头用的，这一条到底用哪个按它的时长答（`starterVideoModelFor`）。 */
  starter?: GenerationStarterDefault;
}>;

export type GenerationDefaultModelResolver = (taskKind: GenerationDefaultTaskKind) => GenerationStoryboardDefault | undefined;

type StarterDefaultModel = Readonly<{ providerId: string; modelId: string; variantId?: string }>;
export type GenerationStarterDefault = Readonly<{
  resolution: StarterVideoResolution;
  short: StarterDefaultModel;
  long: StarterDefaultModel | null;
}>;

const MODEL_KIND_BY_TASK: Record<GenerationDefaultTaskKind, Model["kind"]> = {
  text_to_image: "image",
  image_edit: "image",
  text_to_video: "video",
  image_to_video: "video",
};

export type GenerationDefaultModelResolverDeps = Readonly<{
  keyStatusProbe?: KeyStatusProbe;
  /** 同一个模型几家都有时先走哪家（设置里排的顺序）。 */
  orderedVendorKeys?: () => readonly string[];
}>;

/**
 * Select a model for an Agent-created storyboard without inventing a second
 * preference store. An enabled, published model matching the saved
 * (vendorKey, modelKey) wins. A missing or stale preference returns undefined
 * so the Agent can ask the user to choose; silently selecting row zero would
 * make a paid operation unpredictable. The returned mode is always a
 * declared catalog task kind, never a transport alias guessed by the planner.
 */
export function createGenerationDefaultModelResolver(
  state: CatalogState,
  defaults: GenerationModelDefaults,
  deps: GenerationDefaultModelResolverDeps = {},
): GenerationDefaultModelResolver {
  // 「能不能用」= 唯一那道闸（供应商启用 + 模型启用 + 发布资格 + 钥匙解得开），每家只探一次钥匙。
  // 这里额外保留的只有**模式级**与**类型级**要求：发布资格是分模式的——同一个模型可能文生图发布了、
  // 改图那条 mapping 却停用着，用模型级布尔选默认会让后面的语义预览报一句看不懂的「不支持该模式」。
  const availability = createCatalogAvailability(state, deps.keyStatusProbe);

  const executable = (taskKind: GenerationDefaultTaskKind) => state.models.filter((model) =>
    model.kind === MODEL_KIND_BY_TASK[taskKind]
      && availability.of(model).usable
      && derivePublishedExecution(model, { mappings: state.mappings }).publishedModes.includes(taskKind),
  );

  return (taskKind) => {
    const candidates = executable(taskKind);
    if (candidates.length === 0) return undefined;
    const mediaKind = mediaKindForTaskKind(taskKind);
    const starterResolution = mediaKind === "video" ? starterVideoResolutionOf(defaults) : null;
    if (starterResolution) {
      const picked = pickStarterVideoModels(candidates, deps.orderedVendorKeys?.() ?? []);
      if (!picked) return undefined;
      const identity = ({ row, variantId }: StarterVideoModel<Model>): StarterDefaultModel => ({
        providerId: row.vendorKey, modelId: row.modelKey, ...(variantId ? { variantId } : {}),
      });
      const short = identity(picked.short);
      return {
        moduleId: SINGLE_SHOT_GENERATION_MODULE_ID,
        providerId: short.providerId,
        modelId: short.modelId,
        mode: taskKind,
        starter: { resolution: starterResolution, short, long: picked.long ? identity(picked.long) : null },
      };
    }
    const preferred = defaults.byKind[mediaKind];
    const selected = preferred
      ? candidates.find((model) => model.vendorKey === preferred.vendorKey && model.modelKey === preferred.modelKey)
      : undefined;
    const model = selected;
    if (!model) return undefined;
    // 默认只答「哪个模型」。方式不在这里挑（2026-11-17 删）：方式由归一按这个模型的档案 + 这次真放进来的参考现算，
    // 和点名别的模型、画布同一个主人（`modeForInputs`）。以前这里取「第一个同桶方式」带出去，点名别家时也被继承过去。
    return {
      moduleId: SINGLE_SHOT_GENERATION_MODULE_ID,
      providerId: model.vendorKey,
      modelId: model.modelKey,
      mode: taskKind,
    };
  };
}

/** Read the same persisted catalog/settings used by the Workbench. */
export function readGenerationDefaultModelResolver(): GenerationDefaultModelResolver {
  return generationDefaultModelResolverFor(readCatalog());
}

/** 这一版目录 + 此刻盘上的两份设置（默认模型、供应商顺序）。 */
export function generationDefaultModelResolverFor(state: CatalogState): GenerationDefaultModelResolver {
  return createGenerationDefaultModelResolver(state, readGenerationModelDefaults(), {
    orderedVendorKeys: () => readVendorPreferenceSettings().orderedVendorKeys,
  });
}
