// Seed Audio 1.5 只选了一个嗓子、没有别的参考时，把创作者写的台词写成官方认的那句「用这个嗓子朗读」。
// 卡上存的一直是台词原文；这句只在发请求那一刻出现，面板里照实显示的也是同一个函数（spokenLinePrompt）。
// 预设、克隆和旧卡迁移的音色都可能出自用户的选择。渲染完不再猜来源，交费前请用户二选一。
import { desktopT } from "../desktopStrings";
import { registerRequestTransform } from "../tasks/requestTransforms";
import { SEED_AUDIO_GENERATE_MAX_AUDIOS, seedAudioSpeaksOneVoice, spokenLinePrompt } from "../shared/audioCapabilities/seedAudio15WireFacts";
import { referenceValueCount } from "../shared/videoCapabilities/crossFieldConstraints";

export const SEED_AUDIO_VOICE_LINE_TRANSFORM = "apimart-seed-audio-voice-line";

export function validateSeedAudioGenerateBody(body: unknown): void {
  const record = body as Record<string, unknown> | null | undefined;
  if (!record || typeof record !== "object" || record.task_type !== "generate") return;
  const audioCount = referenceValueCount(record.audio_urls);
  if (referenceValueCount(record.image_urls) > 0 && audioCount > 0) {
    throw new Error(desktopT("seedAudio.imageOrVoice"));
  }
  if (audioCount > SEED_AUDIO_GENERATE_MAX_AUDIOS) {
    throw new Error(desktopT("seedAudio.tooManySources", { count: SEED_AUDIO_GENERATE_MAX_AUDIOS }));
  }
}

registerRequestTransform(
  SEED_AUDIO_VOICE_LINE_TRANSFORM,
  (body) => {
    const record = body as Record<string, unknown> | null | undefined;
    validateSeedAudioGenerateBody(record);
    if (!record || typeof record.prompt !== "string" || !seedAudioSpeaksOneVoice(record)) return record;
    return { ...record, prompt: spokenLinePrompt(record.prompt, (record.audio_urls as string[])[0]) };
  },
  validateSeedAudioGenerateBody,
);
