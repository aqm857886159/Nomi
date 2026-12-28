// Seed Audio 1.5 只选了一个嗓子、没有别的参考时，把创作者写的台词写成官方认的那句「用这个嗓子朗读」。
// 卡上存的一直是台词原文；这句只在发请求那一刻出现，面板里照实显示的也是同一个函数（spokenLinePrompt）。
import { registerRequestTransform } from "../tasks/requestTransforms";
import { seedAudioSpeaksOneVoice, spokenLinePrompt } from "../shared/audioCapabilities/seedAudio15WireFacts";

export const SEED_AUDIO_VOICE_LINE_TRANSFORM = "apimart-seed-audio-voice-line";

registerRequestTransform(SEED_AUDIO_VOICE_LINE_TRANSFORM, (body) => {
  const record = body as Record<string, unknown>;
  if (typeof record?.prompt !== "string" || !seedAudioSpeaksOneVoice(record)) return body;
  return { ...record, prompt: spokenLinePrompt(record.prompt, (record.audio_urls as string[])[0]) };
});
