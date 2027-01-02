import { recommendGenerations, type ModelAilingProbe, type RankableRow } from "../shared/generationRecommendationRules";
import type { GenerationModelDefaults } from "../shared/contracts/generationModelDefaultsContract";
import type { GenerationRecommendationSnapshot } from "../shared/contracts/generationRecommendationContract";
import { layerSplitWireReady } from "../shared/modelArchetypes/modeForInputs";
import { resolveCustomCallExecution } from "./customCallMode";
import { bodyReferencedParamKeys } from "./paramTranslate";
import { selectTaskMapping, type Mapping, type Model } from "./types";

export { IMAGE_AUTO_MODEL_LADDER, VIDEO_AUTO_MODEL_LADDER, type ModelAilingProbe } from "../shared/generationRecommendationRules";

export type GenerationRecommendationRow = Model & RankableRow;

/** 主进程入口：排序规则在 shared，这里只补它读不到的那一格——专门方式的请求模板接没接上。 */
export function buildGenerationRecommendations(input: {
  rows: readonly GenerationRecommendationRow[];
  mappings: Mapping[];
  defaults: GenerationModelDefaults;
  orderedVendorKeys?: readonly string[];
  isAiling?: ModelAilingProbe;
}): GenerationRecommendationSnapshot {
  const { mappings, ...rest } = input;
  return recommendGenerations({
    ...rest,
    specialistRoute: (row, { archetypeId, modeId }) => {
      const mapping = selectTaskMapping(mappings, row.vendorKey, "image_edit", row.modelKey, modeId);
      const script = Boolean(resolveCustomCallExecution(row, {
        kind: "image_edit", prompt: "", extras: { archetype: { id: archetypeId, modeId } },
      }, mapping));
      return {
        mapped: Boolean(mapping), script,
        layerWire: Boolean(mapping && layerSplitWireReady(bodyReferencedParamKeys(mapping.create.body))),
      };
    },
  });
}
