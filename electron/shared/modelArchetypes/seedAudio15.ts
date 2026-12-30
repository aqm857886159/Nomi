import type { ModelArchetype } from "./types";
import { SEED_AUDIO_GENERATE_MAX_AUDIOS, seedAudioDubbingParams, seedAudioGenerateParams, seedAudioSeparateParams } from "../audioCapabilities/seedAudio15WireFacts";

export const SEED_AUDIO_15_ARCHETYPE: ModelArchetype = {
  id: "seed-audio-1.5",
  family: "seed-audio",
  label: "Seed Audio 1.5",
  kind: "audio",
  defaultModeId: "generate",
  transportTaskKind: "text_to_audio",
  identifierPatterns: ["seed-audio-1.5"],
  sources: [
    {
      url: "https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation",
      checkedAt: "2026-12-14",
      vendorKey: "apimart",
      covers: "POST /v1/audios/generations model seed-audio-1.5; task_type generate, separate, dubbing; async task id.",
    },
    {
      url: "https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/voices",
      checkedAt: "2026-12-14",
      vendorKey: "apimart",
      covers: "Custom voice reference file://voice-… usable once active. Registration is a separate API and is not a generation mode.",
    },
    {
      url: "https://apimart.ai/zh/model/seed-audio-1-5",
      checkedAt: "2026-12-14",
      vendorKey: "apimart",
      covers: "Published generation cap: one take up to six minutes. Public per-minute tiers are on the price index.",
    },
  ],
  modes: [
    {
      id: "generate",
      intent: "text",
      vendorTerm: "音频生成",
      hint: "用台词生成声音，可带参考音频、视频或一张图",
      promptRequired: true,
      slots: [
        { kind: "audio_ref", label: "参考音频", min: 0, max: SEED_AUDIO_GENERATE_MAX_AUDIOS, inputKey: "audio_urls", excludes: ["image_ref"] },
        { kind: "video_ref", label: "参考视频", min: 0, max: 1, inputKey: "video_urls", excludes: ["image_ref"] },
        { kind: "image_ref", label: "参考图", min: 0, max: 1, inputKey: "image_urls", excludes: ["audio_ref", "video_ref"] },
      ],
      params: seedAudioGenerateParams(),
    },
    {
      id: "separate",
      intent: "edit",
      vendorTerm: "音轨分离",
      hint: "拆出提示词里写的音轨，只要一段混合音频",
      promptRequired: true,
      slots: [
        { kind: "audio_ref", label: "参考音频", min: 1, max: 1, inputKey: "audio_urls" },
      ],
      params: seedAudioSeparateParams(),
    },
    {
      id: "dubbing",
      intent: "edit",
      vendorTerm: "视频配音",
      hint: "把视频里的对白翻成一种语言，不要写提示词",
      promptRequired: false,
      slots: [
        { kind: "video_ref", label: "参考视频", min: 1, max: 1, inputKey: "video_urls" },
      ],
      params: seedAudioDubbingParams(),
    },
  ],
};
