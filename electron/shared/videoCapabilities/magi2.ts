import { builtinVendorKeyOfKey } from "../builtinVendorIdentity";
import type { ModelParameterControl, ModelArchetype } from "./types";

const opt = (values: string[]): ModelParameterControl["options"] => values.map((value) => ({ value, label: value }));

const DURATION: ModelParameterControl = { key: "duration", label: "时长(秒)", type: "number", options: [], min: 4, max: 30, step: 1, defaultValue: 5 };
const AUDIO: ModelParameterControl = { key: "generate_audio", label: "生成声音", type: "boolean", options: [], defaultValue: true };
const ENHANCE_PROMPT: ModelParameterControl = {
  key: "enhance_prompt",
  label: "提示词增强",
  type: "select",
  options: [
    { value: "auto", label: "默认" },
    { value: "true", label: "开启" },
    { value: "false", label: "关闭" },
  ],
  defaultValue: "auto",
};
const SEED: ModelParameterControl = { key: "seed", label: "种子", type: "number", options: [], min: 0, max: 2147483647, step: 1, placeholder: "随机" };
const NSFW_CHECK: ModelParameterControl = { key: "nsfw_check", label: "提交前内容审核", type: "boolean", options: [], defaultValue: false };

const T2V_ASPECT: ModelParameterControl = {
  key: "aspect_ratio", label: "比例", type: "select",
  options: opt(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]),
  defaultValue: "16:9",
};
// 图生不收 21:9；省略或 auto 跟随首帧。2.5 选择 auto 时省略。
const I2V_ASPECT: ModelParameterControl = {
  key: "aspect_ratio", label: "比例", type: "select",
  options: opt(["auto", "16:9", "9:16", "1:1", "4:3", "3:4"]),
  defaultValue: "auto",
};

// Fixed 1080p on both channels. Only 2.5 charges separately for reference video.
function magi(vendor: "kie" | "apimart", version: "2" | "2.5"): ModelArchetype {
  const kie = builtinVendorKeyOfKey(vendor) === "kie";
  const newer = version === "2.5";
  const key = kie && newer ? "magi-2-5" : `magi-${version}`;
  const route = (mode: string) => kie ? { modelEnum: `${key}/${mode}-to-video` } : {};
  const aspect = kie && newer ? { ...T2V_ASPECT, options: [...T2V_ASPECT.options, ...opt(["adaptive"])] } : T2V_ASPECT;
  const params: ModelParameterControl[] = [DURATION, AUDIO];
  if (!kie && !newer) params.push(ENHANCE_PROMPT);
  params.push(kie && newer ? { ...SEED, max: 4294967295 } : SEED);
  if (!kie) params.push(NSFW_CHECK);
  if (kie && newer) params.push(
    { key: "enhance_prompt", label: "提示词增强", type: "boolean", options: [], defaultValue: true },
    { key: "watermark", label: "水印", type: "boolean", options: [], defaultValue: false },
  );
  const durationLimits = { minSeconds: 2, maxSeconds: 30, ...(kie || newer ? { maxTotalSeconds: 30 } : {}) };
  const maxPromptCharacters = kie && newer ? 20000 : 15000;
  const requirements = { promptRequired: true, maxPromptCharacters, validateParameters: true };
  const sources = kie
    ? ["text", "image", "reference"].map(mode => `https://docs.kie.ai/market/${key}/${mode}-to-video`)
    : [`https://docs.apimart.ai/en/api-reference/videos/${key}/generation.md`];
  return {
    id: kie ? `${key}-kie` : key, family: "magi", label: `MAGI-${version}`, kind: "video",
    fixedOutputByVendor: { [vendor]: { resolution: "1080p" } },
    defaultModeId: "t2v", transportTaskKind: "text_to_video",
    identifierPatterns: kie ? [`${key}/text-to-video`, `${key}/image-to-video`, `${key}/reference-to-video`] : [key],
    sources: sources.map(url => ({ url, checkedAt: "2026-12-31", vendorKey: vendor,
      covers: `1080p, 4–30s, prompt ≤ ${maxPromptCharacters}, generate_audio, seed, ${newer ? "output + individually rounded video inputs" : "output seconds only"}` })),
    modes: [
      {
        id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 4–30 秒、1080p 视频",
        ...requirements, transportTaskKind: "text_to_video", slots: [], ...route("text"),
        params: [aspect, ...params],
      },
      {
        id: "i2v", intent: "firstlast", vendorTerm: "图生视频", hint: "首帧必填，尾帧可选；比例默认跟随首帧",
        ...requirements, transportTaskKind: "image_to_video", ...route("image"),
        ...(!kie && newer ? { combineSlotsInto: { key: "image_urls", flat: true } } : {}),
        slots: [
          { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: kie ? "first_frame_url" : "first_frame_image", asArray: false },
          { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: kie ? "last_frame_url" : "last_frame_image", asArray: false },
        ],
        params: kie ? params : [I2V_ASPECT, ...params],
      },
      {
        id: "ref", requireReference: true, intent: "character", vendorTerm: "全能参考",
        hint: newer ? "参考图（最多 50 张）+ 参考视频（最多 10 段）+ 参考音频（最多 10 段）；提示词必填"
          : "参考图（最多 10 张）+ 参考视频（最多 5 段）+ 参考音频（最多 5 段）；提示词必填",
        ...requirements, transportTaskKind: "image_to_video", ...route("reference"),
        ...(!kie ? { fixedParams: { omni_reference_task_type: "reference" } } : {}),
        slots: [
          { kind: "image_ref", label: "参考图", min: 0, max: newer ? 50 : 10, characterIndexed: true, inputKey: kie ? "reference_image_urls" : "image_urls" },
          { kind: "video_ref", label: "参考视频", min: 0, max: newer ? 10 : 5, durationLimits, inputKey: kie ? "reference_video_urls" : "video_urls" },
          { kind: "audio_ref", label: "参考音频", min: 0, max: newer ? 10 : 5, durationLimits, inputKey: kie ? "reference_audio_urls" : "audio_urls" },
        ],
        params: [aspect, ...params],
      },
    ],
  };
}

export const MAGI_ARCHETYPES = [magi("kie", "2.5"), magi("kie", "2"), magi("apimart", "2.5"), magi("apimart", "2")];
