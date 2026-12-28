import "./metasoRequestTransforms";
import { metasoMappings, METASO_IMAGE_STATUS } from "./metasoVendor";

const modelKey = "MiniMax-H3-Image";
export const METASO_IMAGE_MODELS = [{
  modelKey, labelZh: "MiniMax H3 Image", kind: "image" as const, archetypeId: "minimax-h3-image-metaso",
  mappings: metasoMappings(modelKey, ["text_to_image", "image_edit"], {
    endpoint: "image_generation", transform: "metaso-h3-image-body", idempotencyShape: "uuid", // 秘塔文档：出图口「要求严格 UUID 格式」
    body: {
      prompt: "{{request.prompt}}", images: "{{request.params.images}}", size: "{{request.params.size}}",
      aspect_ratio: "{{request.params.aspect_ratio}}", resolution: "{{request.params.resolution}}",
      output_format: "{{request.params.output_format}}", output_compression: "{{request.params.output_compression}}",
      enhance_prompt: "{{request.params.enhance_prompt}}",
    },
    query: {
      method: "GET", path: "/api/minimax/v2/query/image_generation/{{providerMeta.task_id}}",
      response_mapping: {
        task_id: "task.id", status: "task.status", image_url: "task.content.url", file_id: "task.content.file_id",
        enhanced_prompt: "task.enhanced_prompt", seed: "task.seed", error_message: "task.error_message",
      },
    },
    statusMapping: METASO_IMAGE_STATUS, abandon: { via: "poll-to-completion" },
  }),
}];

/** Stable mapping identity manifest consumed by the zero-cost certification gate. @internal 只给测试用 */
export const METASO_IMAGE_MAPPING_IDS = [
  "seed-metaso-minimax-h3-image-text_to_image",
  "seed-metaso-minimax-h3-image-image_edit",
] as const;
