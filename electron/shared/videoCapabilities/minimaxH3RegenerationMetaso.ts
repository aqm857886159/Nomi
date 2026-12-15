import { METASO_SOURCE } from "../catalog/metasoH3";
import { H3_SOURCE_TASK } from "./minimaxH3Regeneration";
import { first, last, references, watermark } from "./minimaxH3Metaso";
import type { ModelArchetype } from "./types";

const regenReferences = references.map((slot) => (
  slot.kind === "audio_ref"
    ? { kind: slot.kind, label: slot.label, min: slot.min, max: slot.max, inputKey: slot.inputKey }
    : slot
));

export const MINIMAX_H3_REGENERATION_METASO_ARCHETYPE: ModelArchetype = {
  id: "minimax-h3-regeneration-metaso", family: "minimax", label: "MiniMax H3 再生成", kind: "video",
  identifierPatterns: ["minimax-h3-regeneration-metaso"], familyIdentifierPatterns: ["MiniMax-H3-Regeneration"],
  sources: [{ ...METASO_SOURCE, vendorKey: "metaso", covers: "2K regeneration by task ID or original inputs and a 768P video with audio" }],
  defaultModeId: "source_task", transportTaskKind: "text_to_video",
  modes: [
    { id: "source_task", intent: "text", vendorTerm: "源任务", hint: "按本账户的有声 768P 任务升至 2K",
      promptRequired: false, slots: [], params: [H3_SOURCE_TASK, watermark] },
    { id: "source_file", intent: "edit", vendorTerm: "源视频", hint: "附上原提示词、参考素材和有声 768P 视频",
      promptRequired: true, transportTaskKind: "image_to_video", params: [watermark],
      slots: [{ kind: "source_video", label: "源视频", min: 1, max: 1, inputKey: "base_video_url", asArray: false },
        { ...first, min: 0 }, last, ...regenReferences] },
  ],
};
