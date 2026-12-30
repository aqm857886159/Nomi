// Seed Audio 1.5 只选了一个嗓子、没有别的参考时，把创作者写的台词写成官方认的那句「用这个嗓子朗读」。
// 卡上存的一直是台词原文；这句只在发请求那一刻出现，面板里照实显示的也是同一个函数（spokenLinePrompt）。
// 同时守住官方 generate 边界：audio_urls 含 preset_voice 合计最多 6 条，且 image_urls 与 audio_urls 互斥。
import { registerRequestTransform } from "../tasks/requestTransforms";
import { seedAudioSpeaksOneVoice, spokenLinePrompt } from "../shared/audioCapabilities/seedAudio15WireFacts";

export const SEED_AUDIO_VOICE_LINE_TRANSFORM = "apimart-seed-audio-voice-line";
const SEED_AUDIO_GENERATE_MAX_AUDIOS = 6;

function nonEmptyCount(value: unknown): number {
  if (!Array.isArray(value)) return 0;
  return value.filter((item) => (typeof item === "string" ? item.trim() !== "" : item != null)).length;
}

export function validateSeedAudioGenerateBody(body: unknown): void {
  const record = body as Record<string, unknown> | null | undefined;
  if (!record || typeof record !== "object" || record.task_type !== "generate") return;
  const audioCount = nonEmptyCount(record.audio_urls);
  const imageCount = nonEmptyCount(record.image_urls);
  if (imageCount > 0 && audioCount > 0) {
    throw new Error("Seed Audio 1.5 generate cannot combine image_urls with audio_urls (including preset_voice).");
  }
  if (audioCount > SEED_AUDIO_GENERATE_MAX_AUDIOS) {
    throw new Error(`Seed Audio 1.5 generate accepts at most ${SEED_AUDIO_GENERATE_MAX_AUDIOS} audio_urls (including preset_voice).`);
  }
}

registerRequestTransform(
  SEED_AUDIO_VOICE_LINE_TRANSFORM,
  (body) => {
    validateSeedAudioGenerateBody(body);
    const record = body as Record<string, unknown>;
    if (typeof record?.prompt !== "string" || !seedAudioSpeaksOneVoice(record)) return body;
    return { ...record, prompt: spokenLinePrompt(record.prompt, (record.audio_urls as string[])[0]) };
  },
  validateSeedAudioGenerateBody,
);
