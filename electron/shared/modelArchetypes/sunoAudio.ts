import type { ModelParameterControl } from "../videoCapabilities/types";
import type { ModelArchetype } from "./types";
import { enumOptions } from "./enumLabels";

const opt = (values: Array<string | number>): ModelParameterControl["options"] =>
  values.map((value) => ({ value, label: String(value) }));

const SOUND_KEYS = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
  "Cm", "C#m", "Dm", "D#m", "Em", "Fm", "F#m", "Gm", "G#m", "Am", "A#m", "Bm",
];

const SUNO_SFX_MODES: ModelArchetype["modes"] = [
  {
    id: "sfx",
    intent: "text",
    vendorTerm: "音效生成",
    hint: "生成单次或可循环音效",
    promptRequired: true,
    slots: [],
    params: [
      { key: "sound_type", label: "类型", type: "select", options: enumOptions(["one-shot", "loop"]), defaultValue: "one-shot" },
      { key: "sound_tempo", label: "BPM", type: "number", options: [], min: 1, max: 300, step: 1 },
      { key: "sound_key", label: "调性", type: "select", options: opt(SOUND_KEYS) },
      { key: "audio_format", label: "输出格式", type: "select", options: opt(["mp3", "m4a", "wav"]) },
    ],
  },
];

// 2026-12-25 核对：
// - APIMart music (https://docs.apimart.ai/en/api-reference/audios/music/generation.md)：
//   公开版本仅 v6.1 / v6.1-wild / v6 / v6-wild / v6-mini（v5 / v5.5 已停用返回 HTTP 400）；
//   version 与 custom_model_id 互斥（二选一必填），custom_model_id 亦与 persona_id 互斥；
//   主生成接口风格字段为 style，续写/翻唱等使用 tags（传错字段名会被忽略）。
// - APIMart sounds (https://docs.apimart.ai/en/api-reference/audios/music/sounds.md)：
//   公开版本仅 v6.1 / v6.1-wild / v6 / v6-wild / v6-mini（默认 v6）；不支持自定义模型、Max、variety 或目标时长。
// - Kie music (https://docs.kie.ai/suno-api/generate-music.md)：
//   仅 V6 / V6_MINI / V6_WILD / V6_1 / V6_1_WILD（V4/V4_5/V5/V5_5 已停用）；已直接删除旧 KIE V5.5 种子。
// 2026-12-27 精简（nomi-collab#469）：内置只留 v6-mini / v6.1 / v6.1-wild（及对应 sounds 档）；
// 旧 v6 / v6-wild（及 sounds-v6 / sounds-v6-wild）经 legacyIds + identifierPatterns 迁到 v6.1 / v6.1-wild，
// 保证 v0.25.1 老项目与自建中转照常识别。
const SUNO_VERSION_SPECS: ReadonlyArray<{ version: string; legacyVersion?: string }> = [
  { version: "v6-mini" },
  { version: "v6.1", legacyVersion: "v6" },
  { version: "v6.1-wild", legacyVersion: "v6-wild" },
];

export const SUNO_V6_ARCHETYPES: ModelArchetype[] = SUNO_VERSION_SPECS.flatMap(({ version, legacyVersion }) => [
  {
    ...(legacyVersion ? { legacyIds: [`suno-${legacyVersion}`] } : {}),
    id: `suno-${version}`, family: "suno", label: `Suno ${version.toUpperCase()}`,
    kind: "audio" as const, defaultModeId: "music", transportTaskKind: "text_to_audio" as const,
    identifierPatterns: legacyVersion ? [`suno-${version}`, `suno-${legacyVersion}`] : [`suno-${version}`],
    sources: [
      {
        url: "https://docs.apimart.ai/en/api-reference/audios/music/generation.md",
        checkedAt: "2026-12-25",
        vendorKey: "apimart",
        covers: "Basic inspiration mode (custom=false), explicit version v6-mini/v6.1/v6.1-wild (legacy v6/v6-wild retired to v6.1/v6.1-wild; v5/v5.5 retired HTTP 400); version vs custom_model_id mutually exclusive; style on main generation vs tags on extensions/covers.",
      },
      {
        url: "https://docs.kie.ai/suno-api/generate-music.md",
        checkedAt: "2026-12-25",
        vendorKey: "kie",
        covers: "Active versions V6_MINI/V6_1/V6_1_WILD; V4/V4_5/V5/V5_5 discontinued.",
      },
    ],
    modes: [{
      id: "music", intent: "text" as const, vendorTerm: "音乐生成", hint: "用描述生成完整音乐",
      promptRequired: true, slots: [],
      params: [{ key: "instrumental", label: "纯音乐", type: "boolean" as const, options: [], defaultValue: false }],
    }],
  },
  {
    ...(legacyVersion ? { legacyIds: [`suno-sfx-${legacyVersion}`] } : {}),
    id: `suno-sfx-${version}`, family: "suno-sfx", label: `Suno Sounds ${version.toUpperCase()}`,
    kind: "audio" as const, defaultModeId: "sfx", transportTaskKind: "text_to_audio" as const,
    identifierPatterns: legacyVersion ? [`suno-sounds-${version}`, `suno-sounds-${legacyVersion}`] : [`suno-sounds-${version}`],
    sources: [
      {
        url: "https://docs.apimart.ai/en/api-reference/audios/music/sounds.md",
        checkedAt: "2026-12-25",
        vendorKey: "apimart",
        covers: "Versions v6-mini/v6.1/v6.1-wild (legacy v6/v6-wild retired to v6.1/v6.1-wild); type one-shot/loop, bpm 1-300, sharp key; no custom models, Max, variety or duration.",
      },
    ],
    modes: SUNO_SFX_MODES,
  },
]);
