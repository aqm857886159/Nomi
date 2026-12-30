import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";

// APIMart 的 Whisper 档案：只做一件事，把一段声音转成字。
// 契约见 docs.apimart.ai/en/api-reference/audios/whisper-1.md：POST /v1/audio/transcriptions（multipart），同步返回文字。
// 它原来和自带配音（gpt-4o-mini-tts）合住「声音」一行；配音那一头 2027-01-06 被上游停用，2026-12-27 拆出来单独成行。
// 旧的那一行与「存着转写方式的老卡现在归这里」都写在下架表 `../modelRetirement.ts`。

const LANGUAGE_OPTIONS: ModelParameterControl["options"] = [
  { value: "", label: "自动检测" },
  { value: "zh", label: "中文" },
  { value: "en", label: "英文" },
  { value: "ja", label: "日文" },
  { value: "ko", label: "韩文" },
  { value: "es", label: "西班牙文" },
  { value: "fr", label: "法文" },
  { value: "de", label: "德文" },
  { value: "pt", label: "葡萄牙文" },
  { value: "ru", label: "俄文" },
  { value: "ar", label: "阿拉伯文" },
  { value: "hi", label: "印地文" },
  { value: "it", label: "意大利文" },
  { value: "nl", label: "荷兰文" },
  { value: "pl", label: "波兰文" },
  { value: "tr", label: "土耳其文" },
  { value: "vi", label: "越南文" },
  { value: "th", label: "泰文" },
  { value: "id", label: "印尼文" },
];

const TRANSCRIBE_PARAMS: ModelParameterControl[] = [
  { key: "language", label: "语言", type: "select", options: LANGUAGE_OPTIONS, defaultValue: "" },
  { key: "temperature", label: "采样温度", type: "number", options: [], min: 0, max: 1, step: 0.1, placeholder: "默认 0" },
];

export const APIMART_WHISPER_ARCHETYPE: ModelArchetype = {
  id: "apimart-whisper",
  family: "whisper",
  label: "Whisper",
  kind: "audio",
  defaultModeId: "transcribe",
  transportTaskKind: "transcribe",
  identifierPatterns: ["whisper-1"],
  sources: [
    {
      url: "https://docs.apimart.ai/en/api-reference/audios/whisper-1.md",
      checkedAt: "2026-12-30",
      vendorKey: "apimart",
      covers: "POST /v1/audio/transcriptions model whisper-1; multipart file up to 25 MB, optional language (ISO-639-1), optional prompt (<=224 tokens), optional temperature (0-1), verbose_json segments.",
    },
  ],
  modes: [
    {
      id: "transcribe",
      intent: "single",
      vendorTerm: "转写音频",
      hint: "音频转文字（≤25MB）",
      promptRequired: false,
      transportTaskKind: "transcribe",
      // audio_ref 用默认数组槽（asArray，paramKey reference_audio_urls）→ 渲染为可上传/拖入的参考块；
      // max 1（whisper 单文件）。runner 取 reference_audio_urls[0] 作 multipart 的 file。
      slots: [{ kind: "audio_ref", label: "音频", min: 1, max: 1 }],
      params: TRANSCRIBE_PARAMS,
    },
  ],
};
