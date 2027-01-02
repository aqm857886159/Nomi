import "./metasoRequestTransforms";
import { METASO_SOURCE, METASO_VIDEO_TRANSFORM, METASO_VIDEOS } from "../shared/catalog/metasoH3";
import { metasoMappings, METASO_VIDEO_STATUS } from "./metasoVendor";
import type { HttpOperation } from "./types";

const media = {
  prompt: "{{request.prompt}}",
  first_frame_url: "{{request.params.first_frame_url}}",
  last_frame_url: "{{request.params.last_frame_url}}",
  reference_image_urls: "{{request.params.reference_image_urls}}",
  reference_video_urls: "{{request.params.reference_video_urls}}",
  reference_audio_urls: "{{request.params.reference_audio_urls}}",
};
const generation = { ...media, duration: "{{request.params.duration}}", ratio: "{{request.params.aspect_ratio}}" };
const result = { task_id: "task.id", status: "task.status", error_message: "task.error.message" };
const query: HttpOperation = {
  method: "GET", path: "/api/minimax/v2/query/video_generation/{{providerMeta.task_id}}",
  query: { return_result_prompt: true },
  response_mapping: { ...result, video_url: "task.content.url", result_prompt: "task.result_prompt" },
};
const poll = {
  query, statusMapping: METASO_VIDEO_STATUS,
  abandon: { via: "cancel-operation", cancel: {
    method: "DELETE", path: "/api/minimax/v2/video_generation/{{providerMeta.task_id}}",
    response_mapping: { task_id: "task_id", status: "status" },
  } },
} as const;
const tasks = ["text_to_video", "image_to_video"] as const;
const h3 = "MiniMax-H3";
const refine = "MiniMax-H3-Context-IR";
const regenerate = "MiniMax-H3-Regeneration";

export const METASO_VIDEO_MODELS = [
  {
    modelKey: h3, labelZh: "MiniMax H3", kind: "video" as const, archetypeId: "minimax-h3-metaso",
    mappings: metasoMappings(h3, tasks, {
      ...poll, endpoint: "video_generation", transform: "metaso-minimax-h3-content",
      body: {
        ...generation, resolution: "{{request.params.resolution}}", fast_mode: "{{request.params.fast_mode}}",
        context_ir_enabled: "{{request.params.context_ir_enabled}}", generate_audio: "{{request.params.generate_audio}}",
        generate_tail_frame: "{{request.params.return_last_frame}}", aigc_watermark: "{{request.params.watermark}}",
      },
    }),
  },
  {
    modelKey: refine, labelZh: "MiniMax H3 · Context-IR 提示词增强", kind: "text" as const, meta: { promptRefineOnly: true },
    docSource: METASO_SOURCE,
    mappings: metasoMappings(refine, ["prompt_refine"], {
      ...poll, endpoint: "h3_context_ir", transform: "metaso-h3-context-ir-content", body: generation,
      query: { method: query.method, path: query.path, response_mapping: { ...result, prompt: "task.content.prompt", text: "task.content.prompt" } },
    }),
  },
  {
    modelKey: regenerate, labelZh: "MiniMax H3 再生成", kind: "video" as const, archetypeId: "minimax-h3-regeneration-metaso",
    mappings: metasoMappings(regenerate, tasks, {
      ...poll, endpoint: "video_regeneration", transform: "metaso-h3-regeneration-body",
      body: { prompt: "{{request.prompt}}", source_task_id: "{{request.params.source_task_id}}",
        base_video_url: "{{request.params.base_video_url}}", aigc_watermark: "{{request.params.watermark}}" },
    }),
  },
  ...METASO_VIDEOS.map(({ id, modelKey, label }) => ({
    modelKey, labelZh: label, kind: "video" as const, archetypeId: id,
    mappings: metasoMappings(modelKey, tasks, {
      ...poll, endpoint: "video_generation", transform: METASO_VIDEO_TRANSFORM,
      body: {
        ...generation, model: modelKey, resolution: "{{request.params.resolution}}",
        generate_tail_frame: "{{request.params.return_last_frame}}",
        generate_audio: "{{request.params.generate_audio}}",
        seed: "{{request.params.seed}}",
        model_parameters: "{{request.params.model_parameters}}",
        ...(modelKey === "happywan" || modelKey === "seedance-2.5" ? { output_format: "{{request.params.output_format}}" } : {}),
        ...(modelKey === "happywan" ? { aigc_watermark: "{{request.params.watermark}}" } : {}),
      },
    }),
  })),
];

/** Stable mapping identity manifest consumed by the zero-cost certification gate. @internal 只给测试用 */
export const METASO_VIDEO_MAPPING_IDS = [
  "seed-metaso-minimax-h3-text_to_video",
  "seed-metaso-minimax-h3-image_to_video",
  "seed-metaso-minimax-h3-context-ir-prompt_refine",
  "seed-metaso-minimax-h3-regeneration-text_to_video",
  "seed-metaso-minimax-h3-regeneration-image_to_video",
  "seed-metaso-happywan-text_to_video",
  "seed-metaso-happywan-image_to_video",
  "seed-metaso-seedance-2.0-mini-text_to_video",
  "seed-metaso-seedance-2.0-mini-image_to_video",
  "seed-metaso-seedance-2.0-fast-text_to_video",
  "seed-metaso-seedance-2.0-fast-image_to_video",
  "seed-metaso-seedance-2.0-text_to_video",
  "seed-metaso-seedance-2.0-image_to_video",
  "seed-metaso-seedance-2.5-text_to_video",
  "seed-metaso-seedance-2.5-image_to_video",
] as const;
