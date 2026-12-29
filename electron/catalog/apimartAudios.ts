// apimart 音频模型的 curated 传输配方：转写（Whisper）、音乐（Suno / Lyria）、念白与音效（Seed Audio 1.5）。
// 官方文档（R5 抓，.md 原文）：https://docs.apimart.ai/en/api-reference/audios/whisper-1.md 等，各行写在自己旁边。
//
// 只有 Whisper 是**同步**调用（响应即文字，无 task_id 轮询）：POST /v1/audio/transcriptions，multipart → { text, segments }，
// runtime 识别 audio 类 → 走第四路 audio 同步收口（electron/audioTaskRunner.ts），不进 admit/poll。其余都是提交 + 轮询。

import { SEED_AUDIO_VOICE_LINE_TRANSFORM } from "./apimartSeedAudioVoice";
import type { HttpOperation, ProfileKind } from "./types";

const CREATE_HEADERS = { Authorization: "Bearer {{user_api_key}}", "Content-Type": "application/json" };

export type ApimartAudioModel = {
  modelKey: string;
  labelZh: string;
  archetypeId: string;
  kind: "audio";
  mappings: {
    id: string;
    modeId?: string;
    taskKind: ProfileKind;
    name: string;
    create: HttpOperation;
    query?: HttpOperation;
    statusMapping?: Record<string, string[]>;
  }[];
};

const APIMART_MUSIC_STATUS: Record<string, string[]> = {
  queued: ["submitted", "pending", "queued"],
  running: ["processing", "running"],
  succeeded: ["completed", "succeeded"],
  failed: ["failed", "cancelled", "canceled", "error"],
};

const APIMART_MUSIC_QUERY: HttpOperation = {
  method: "GET",
  path: "/v1/music/tasks/{{providerMeta.task_id}}",
  query: { language: "{{uiLanguage}}" },
  headers: { Authorization: "Bearer {{user_api_key}}" },
  response_mapping: {
    task_id: "data.id",
    status: "data.status",
    progress: "data.progress",
    credits_cost: "data.credits_cost",
    cost_usd: "data.cost",
    actual_time: "data.actual_time",
    estimated_time: "data.estimated_time",
    expires_at: "data.result.music.0.expires_at",
    audio_url: "data.result.music.0.audio_url",
    error_message: "data.error.message",
  },
};

function asyncMusicCreate(path: string, body: Record<string, unknown>): HttpOperation {
  return {
    method: "POST",
    path,
    headers: CREATE_HEADERS,
    body,
    response_mapping: { task_id: "data.0.task_id", status: "data.0.status" },
    provider_meta_mapping: { task_id: "data.0.task_id" },
  };
}

// Keep saved canonical controls stable; JSON property names belong to the endpoint contract.
const SUNO_SOUNDS_BODY = {
  model: "suno",
  prompt: "{{request.prompt}}",
  type: "{{request.params.sound_type}}",
  bpm: "{{request.params.sound_tempo}}",
  key: "{{request.params.sound_key}}",
} satisfies Record<"model" | "prompt" | "type" | "bpm" | "key", string>;

// 转写 Whisper：multipart（file + model + language + response_format）由 audioTaskRunner 组装；
// 这里 create 仅提供端点 + model enum 意图，runner 不当 JSON 发。verbose_json 拿 segments 供「生成字幕」。
const WHISPER_CREATE: HttpOperation = {
  method: "POST",
  path: "/v1/audio/transcriptions",
  headers: { Authorization: "Bearer {{user_api_key}}" },
  multipart: {
    fields: {
      model: "{{model.modelKey}}",
      language: "{{request.params.language}}",
      response_format: "verbose_json",
    },
    fileField: "file",
    fileSource: "{{request.params.file}}",
    fileKind: "audio",
    filename: "audio",
  },
  response_mapping: { text: "text" },
};

/** apimart 的音频模型行（单源）。 */
export const APIMART_AUDIO_MODELS: ApimartAudioModel[] = [
  {
    modelKey: "whisper-1",
    labelZh: "Whisper",
    archetypeId: "apimart-whisper",
    kind: "audio",
    mappings: [
      { id: "seed-apimart-whisper-1-transcribe", taskKind: "transcribe", name: "Whisper · 转写音频", create: WHISPER_CREATE },
    ],
  },
  {
    modelKey: "suno-v6",
    labelZh: "Suno V6",
    archetypeId: "suno-v6",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-v6-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno V6",
      create: asyncMusicCreate("/v1/music/generations", {
          model: "suno",
          version: "v6",
          custom: false,
          prompt: "{{request.prompt}}",
          instrumental: "{{request.params.instrumental}}",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-sounds-v6",
    labelZh: "Suno Sounds V6",
    archetypeId: "suno-sfx-v6",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-sounds-v6-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno Sounds V6",
      create: asyncMusicCreate("/v1/music/generations/sounds", {
          ...SUNO_SOUNDS_BODY,
          version: "v6",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-v6-wild",
    labelZh: "Suno V6 WILD",
    archetypeId: "suno-v6-wild",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-v6-wild-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno V6 WILD",
      create: asyncMusicCreate("/v1/music/generations", {
          model: "suno",
          version: "v6-wild",
          custom: false,
          prompt: "{{request.prompt}}",
          instrumental: "{{request.params.instrumental}}",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-sounds-v6-wild",
    labelZh: "Suno Sounds V6 WILD",
    archetypeId: "suno-sfx-v6-wild",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-sounds-v6-wild-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno Sounds V6 WILD",
      create: asyncMusicCreate("/v1/music/generations/sounds", {
          ...SUNO_SOUNDS_BODY,
          version: "v6-wild",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-v6-mini",
    labelZh: "Suno V6 MINI",
    archetypeId: "suno-v6-mini",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-v6-mini-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno V6 MINI",
      create: asyncMusicCreate("/v1/music/generations", {
          model: "suno",
          version: "v6-mini",
          custom: false,
          prompt: "{{request.prompt}}",
          instrumental: "{{request.params.instrumental}}",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-sounds-v6-mini",
    labelZh: "Suno Sounds V6 MINI",
    archetypeId: "suno-sfx-v6-mini",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-sounds-v6-mini-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno Sounds V6 MINI",
      create: asyncMusicCreate("/v1/music/generations/sounds", {
          ...SUNO_SOUNDS_BODY,
          version: "v6-mini",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-v6.1",
    labelZh: "Suno V6.1",
    archetypeId: "suno-v6.1",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-v6-1-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno V6.1",
      create: asyncMusicCreate("/v1/music/generations", {
          model: "suno",
          version: "v6.1",
          custom: false,
          prompt: "{{request.prompt}}",
          instrumental: "{{request.params.instrumental}}",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-sounds-v6.1",
    labelZh: "Suno Sounds V6.1",
    archetypeId: "suno-sfx-v6.1",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-sounds-v6-1-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno Sounds V6.1",
      create: asyncMusicCreate("/v1/music/generations/sounds", {
          ...SUNO_SOUNDS_BODY,
          version: "v6.1",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-v6.1-wild",
    labelZh: "Suno V6.1 WILD",
    archetypeId: "suno-v6.1-wild",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-v6-1-wild-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno V6.1 WILD",
      create: asyncMusicCreate("/v1/music/generations", {
          model: "suno",
          version: "v6.1-wild",
          custom: false,
          prompt: "{{request.prompt}}",
          instrumental: "{{request.params.instrumental}}",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "suno-sounds-v6.1-wild",
    labelZh: "Suno Sounds V6.1 WILD",
    archetypeId: "suno-sfx-v6.1-wild",
    kind: "audio",
    mappings: [{
      id: "seed-apimart-suno-sounds-v6-1-wild-text_to_audio",
      taskKind: "text_to_audio",
      name: "Suno Sounds V6.1 WILD",
      create: asyncMusicCreate("/v1/music/generations/sounds", {
          ...SUNO_SOUNDS_BODY,
          version: "v6.1-wild",
      }),
      query: APIMART_MUSIC_QUERY,
      statusMapping: APIMART_MUSIC_STATUS,
    }],
  },
  {
    modelKey: "flowmusic-lyria-3.5",
    labelZh: "Lyria 3.5",
    archetypeId: "lyria-3.5",
    kind: "audio",
    mappings: [
      {
        id: "seed-apimart-lyria-3-5-text_to_audio",
        taskKind: "text_to_audio",
        name: "Lyria 3.5 · 音乐生成",
        create: {
          ...asyncMusicCreate("/v1/music/generations", {
            model: "flowmusic",
            version: "lyria-3.5",
            sound_prompt: "{{request.prompt}}",
            title: "{{request.params.title}}",
            bpm: "{{request.params.bpm}}",
            length: "{{request.params.length}}",
          }),
          paramMap: { rules: [{ wire: "bpm", fromMany: ["bpm"], transform: "toString" }] },
        },
        query: APIMART_MUSIC_QUERY,
        statusMapping: APIMART_MUSIC_STATUS,
      },
    ],
  },
];

const SEED_AUDIO_QUERY: HttpOperation = {
  method: "GET",
  path: "/v1/tasks/{{providerMeta.task_id}}",
  query: { language: "{{uiLanguage}}" },
  headers: { Authorization: "Bearer {{user_api_key}}" },
  response_mapping: {
    task_id: "data.id",
    status: "data.status",
    progress: "data.progress",
    credits_cost: "data.credits_cost",
    cost_usd: "data.cost",
    actual_time: "data.actual_time",
    estimated_time: "data.estimated_time",
    audio_url: "data.result.audios.0.url",
    video_url: "data.result.dubbed_video.url",
    error_message: "data.error.message",
  },
};

function seedAudioCreate(body: Record<string, unknown>, paramMap: HttpOperation["paramMap"]): HttpOperation {
  return {
    method: "POST",
    path: "/v1/audios/generations",
    headers: CREATE_HEADERS,
    body,
    paramMap,
    response_mapping: { task_id: "data.0.task_id", status: "data.0.status" },
    provider_meta_mapping: { task_id: "data.0.task_id" },
  };
}

function seedAudio15Model(): ApimartAudioModel {
  return {
    modelKey: "seed-audio-1.5",
    labelZh: "Seed Audio 1.5",
    archetypeId: "seed-audio-1.5",
    kind: "audio",
    mappings: [
      {
        id: "seed-apimart-seed-audio-1-5-generate",
        modeId: "generate",
        taskKind: "text_to_audio",
        name: "Seed Audio 1.5 · 音频生成",
        create: { ...seedAudioCreate({
          model: "{{model.modelKey}}",
          task_type: "generate",
          prompt: "{{request.prompt}}",
          audio_urls: ["{{request.params.audio_urls}}", "{{request.params.preset_voice_wire}}"],
          image_urls: "{{request.params.image_urls}}",
          video_urls: "{{request.params.video_urls}}",
          output_format: "{{request.params.output_format}}",
          audio_config: "{{request.params.audio_config}}",
          include: "{{request.params.include}}",
          watermark: "{{request.params.watermark}}",
        }, {
          rules: [
            { wire: "output_format", fromMany: ["output_format"], transform: "seedAudioOutputFormat" },
            { wire: "audio_config", fromMany: ["speech_rate", "loudness_rate", "pitch_rate"], transform: "seedAudioConfig" },
            { wire: "include", fromMany: ["include_video", "include_srt", "include_jsonl"], transform: "seedAudioInclude" },
            { wire: "preset_voice_wire", fromMany: ["preset_voice"], transform: "seedAudioPresetVoice" },
          ],
        }), request_transform: SEED_AUDIO_VOICE_LINE_TRANSFORM },
        query: SEED_AUDIO_QUERY,
        statusMapping: APIMART_MUSIC_STATUS,
      },
      {
        id: "seed-apimart-seed-audio-1-5-separate",
        modeId: "separate",
        taskKind: "text_to_audio",
        name: "Seed Audio 1.5 · 音轨分离",
        create: seedAudioCreate({
          model: "{{model.modelKey}}",
          task_type: "separate",
          prompt: "{{request.prompt}}",
          audio_urls: "{{request.params.audio_urls}}",
          output_format: "{{request.params.output_format}}",
          watermark: "{{request.params.watermark}}",
        }, {
          rules: [
            { wire: "output_format", fromMany: ["output_format"], transform: "seedAudioOutputFormat" },
          ],
        }),
        query: SEED_AUDIO_QUERY,
        statusMapping: APIMART_MUSIC_STATUS,
      },
      {
        id: "seed-apimart-seed-audio-1-5-dubbing",
        modeId: "dubbing",
        taskKind: "text_to_audio",
        name: "Seed Audio 1.5 · 视频配音",
        create: seedAudioCreate({
          model: "{{model.modelKey}}",
          task_type: "dubbing",
          video_urls: "{{request.params.video_urls}}",
          output_format: "{{request.params.output_format}}",
          dubbing_config: "{{request.params.dubbing_config}}",
          include: "{{request.params.include}}",
          watermark: "{{request.params.watermark}}",
        }, {
          rules: [
            { wire: "output_format", fromMany: ["output_format"], transform: "seedAudioOutputFormat" },
            { wire: "dubbing_config", fromMany: ["target_language", "dialogue_enhancement", "glossary", "custom_subtitle"], transform: "seedAudioDubbingConfig" },
            { wire: "include", fromMany: ["include_video", "include_srt", "include_jsonl", "include_source_srt", "include_source_jsonl"], transform: "seedAudioInclude" },
          ],
        }),
        query: SEED_AUDIO_QUERY,
        statusMapping: APIMART_MUSIC_STATUS,
      },
    ],
  };
}

APIMART_AUDIO_MODELS.push(seedAudio15Model());
