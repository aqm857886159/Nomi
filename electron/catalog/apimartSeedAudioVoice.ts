// Seed Audio 1.5 只选了一个嗓子、没有别的参考时，把创作者写的台词写成官方认的那句「用这个嗓子朗读」。
// 卡上存的一直是台词原文；这句只在发请求那一刻出现，面板里照实显示的也是同一个函数（spokenLinePrompt）。
// 同时守住官方 generate 边界：带 image_urls 时自动剥离默认 preset_voice（遵循官方「用图时省略 audio_urls」），
// 仅在同时提供真实参考音频与图片、或 audio_urls 合计超 6 条时在发送前拒收。
import { registerRequestTransform } from "../tasks/requestTransforms";
import { isSeedAudioVoice, seedAudioSpeaksOneVoice, spokenLinePrompt } from "../shared/audioCapabilities/seedAudio15WireFacts";

export const SEED_AUDIO_VOICE_LINE_TRANSFORM = "apimart-seed-audio-voice-line";
const SEED_AUDIO_GENERATE_MAX_AUDIOS = 6;

function nonEmptyStrings(value: unknown): unknown[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => (typeof item === "string" ? item.trim() !== "" : item != null));
}

function stripPresetVoicesWhenImaged(record: Record<string, unknown>): Record<string, unknown> {
  if (record.task_type !== "generate") return record;
  if (nonEmptyStrings(record.image_urls).length === 0 || !Array.isArray(record.audio_urls)) return record;
  const nonVoiceAudios = nonEmptyStrings(record.audio_urls).filter((item) => !isSeedAudioVoice(item));
  if (nonVoiceAudios.length === nonEmptyStrings(record.audio_urls).length) return record;
  const next = { ...record };
  if (nonVoiceAudios.length === 0) delete next.audio_urls;
  else next.audio_urls = nonVoiceAudios;
  return next;
}

export function validateSeedAudioGenerateBody(body: unknown): void {
  const record = body as Record<string, unknown> | null | undefined;
  if (!record || typeof record !== "object" || record.task_type !== "generate") return;
  const normalized = stripPresetVoicesWhenImaged(record);
  const audioCount = nonEmptyStrings(normalized.audio_urls).length;
  const imageCount = nonEmptyStrings(normalized.image_urls).length;
  if (imageCount > 0 && audioCount > 0) {
    throw new Error("Seed Audio 1.5 generate cannot combine image_urls with uploaded audio_urls.");
  }
  if (audioCount > SEED_AUDIO_GENERATE_MAX_AUDIOS) {
    throw new Error(`Seed Audio 1.5 generate accepts at most ${SEED_AUDIO_GENERATE_MAX_AUDIOS} audio_urls (including preset_voice).`);
  }
}

registerRequestTransform(
  SEED_AUDIO_VOICE_LINE_TRANSFORM,
  (body) => {
    const raw = body as Record<string, unknown> | null | undefined;
    const record = raw && typeof raw === "object" ? stripPresetVoicesWhenImaged(raw) : raw;
    validateSeedAudioGenerateBody(record);
    if (!record || typeof record.prompt !== "string" || !seedAudioSpeaksOneVoice(record)) return record;
    return { ...record, prompt: spokenLinePrompt(record.prompt, (record.audio_urls as string[])[0]) };
  },
  validateSeedAudioGenerateBody,
);
