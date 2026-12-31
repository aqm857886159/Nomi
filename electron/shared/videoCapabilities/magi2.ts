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

function magi(version: "2" | "2.5"): ModelArchetype {
  const newer = version === "2.5";
  const key = `magi-${version}`;
  const params = [DURATION, AUDIO, ...(newer ? [] : [ENHANCE_PROMPT]), SEED, NSFW_CHECK];
  const durationLimits = { minSeconds: 2, maxSeconds: 30, ...(newer ? { maxTotalSeconds: 30 } : {}) };
  const requirements = { promptRequired: true, maxPromptCharacters: 15000, validateParameters: true };
  return {
    id: key, family: "magi", label: `MAGI-${version}`, kind: "video",
    fixedOutputByVendor: { apimart: { resolution: "1080p" } },
    defaultModeId: "t2v", transportTaskKind: "text_to_video",
    identifierPatterns: [key],
    sources: [{
      url: `https://docs.apimart.ai/en/api-reference/videos/${key}/generation.md`,
      checkedAt: "2026-12-31", vendorKey: "apimart",
      covers: `1080p, 4–30s, prompt ≤ ${requirements.maxPromptCharacters}, generate_audio, seed, ${newer ? "output + individually rounded video inputs" : "output seconds only"}`,
    }],
    modes: [
      {
        id: "t2v", intent: "text", vendorTerm: "文生视频", hint: "纯文字生成 4–30 秒、1080p 视频",
        ...requirements, transportTaskKind: "text_to_video", slots: [],
        params: [T2V_ASPECT, ...params],
      },
      {
        id: "i2v", intent: "firstlast", vendorTerm: "图生视频", hint: "首帧必填，尾帧可选；比例默认跟随首帧",
        ...requirements, transportTaskKind: "image_to_video",
        ...(newer ? { combineSlotsInto: { key: "image_urls", flat: true } } : {}),
        slots: [
          { kind: "first_frame", label: "首帧", min: 1, max: 1, inputKey: "first_frame_image", asArray: false },
          { kind: "last_frame", label: "尾帧", min: 0, max: 1, inputKey: "last_frame_image", asArray: false },
        ],
        params: [I2V_ASPECT, ...params],
      },
      {
        id: "ref", requireReference: true, intent: "character", vendorTerm: "全能参考",
        hint: newer ? "参考图（最多 50 张）+ 参考视频（最多 10 段）+ 参考音频（最多 10 段）；提示词必填"
          : "参考图（最多 10 张）+ 参考视频（最多 5 段）+ 参考音频（最多 5 段）；提示词必填",
        ...requirements, transportTaskKind: "image_to_video",
        fixedParams: { omni_reference_task_type: "reference" },
        slots: [
          { kind: "image_ref", label: "参考图", min: 0, max: newer ? 50 : 10, characterIndexed: true, inputKey: "image_urls" },
          { kind: "video_ref", label: "参考视频", min: 0, max: newer ? 10 : 5, durationLimits, inputKey: "video_urls" },
          { kind: "audio_ref", label: "参考音频", min: 0, max: newer ? 10 : 5, durationLimits, inputKey: "audio_urls" },
        ],
        params: [T2V_ASPECT, ...params],
      },
    ],
  };
}

export const MAGI_ARCHETYPES = [magi("2.5"), magi("2")];
