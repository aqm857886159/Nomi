import { ARCHETYPE_WIRE_MODEL } from "../shared/modelArchetypes/wireModelIdentity";
import { SEEDANCE_2_5_QUERY_OP } from "./kieSeedance25";
import type { HttpOperation } from "./types";

export const KIE_MAGI_MODELS = [
  { modelKey: "magi-2-5/text-to-video", labelZh: "MAGI-2.5", kind: "video", archetypeId: "magi-2-5-kie" },
  { modelKey: "magi-2/text-to-video", labelZh: "MAGI-2", kind: "video", archetypeId: "magi-2-kie" },
] as const;

export const KIE_MAGI_MAPPINGS = KIE_MAGI_MODELS.flatMap(({ modelKey, labelZh, archetypeId }) => {
  const create: HttpOperation = {
    method: "POST", path: "/api/v1/jobs/createTask", wireModel: ARCHETYPE_WIRE_MODEL,
    headers: { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" },
    body: {
      model: "{{request.params.model}}",
      input: {
        prompt: "{{request.prompt}}", duration: "{{request.params.duration}}",
        aspect_ratio: "{{request.params.aspect_ratio}}", generate_audio: "{{request.params.generate_audio}}",
        seed: "{{request.params.seed}}",
        ...(archetypeId === "magi-2-5-kie" ? {
          enhance_prompt: "{{request.params.enhance_prompt}}", watermark: "{{request.params.watermark}}",
        } : {}),
        first_frame_url: "{{request.params.first_frame_url}}", last_frame_url: "{{request.params.last_frame_url}}",
        reference_image_urls: "{{request.params.reference_image_urls}}",
        reference_video_urls: "{{request.params.reference_video_urls}}",
        reference_audio_urls: "{{request.params.reference_audio_urls}}",
      },
    },
  };
  return (["text_to_video", "image_to_video"] as const).map(taskKind => ({
    id: `seed-${archetypeId}-${taskKind}`, taskKind, modelKey, name: `${labelZh} · ${taskKind}`,
    create, query: SEEDANCE_2_5_QUERY_OP,
  }));
});
