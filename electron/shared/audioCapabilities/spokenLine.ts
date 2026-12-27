// 「指定一个嗓子念一句台词」在 Seed Audio 1.5 上的写法，和旧自带配音六个音色各换成谁。
//
// 旧的自带配音把提示词整段念出来；Seed Audio 1.5 的提示词是一份说明，台词要放进引号、嗓子用 `@音频1` 指
// （写法照 https://docs.apimart.ai/en/api-reference/audios/seed-audio-1-5/generation 的示例）。
// 写进去和认出来是同一对函数：换模型那一下写给创作者看，估时长时再把台词认回来。

export type SeedAudioVoice = Readonly<{ presetVoice: string; zh: string; en: string }>;

/**
 * 旧自带配音（gpt-4o-mini-tts）的音色 → Seed Audio 1.5 里最像的一个。第一行是旧卡的默认音色。
 * 名单：https://www.volcengine.com/docs/6561/1257544（名字、场景、语言；没有语气说明，2026-12-27 核过）。
 *   echo    男·沉稳   → 名字就写着沉稳
 *   fable   英伦·叙事 → 名单标「英式英语、有声阅读」的男声
 *   onyx    男·浑厚   → 解说用的低音男声
 *   nova    女·活力   → 没有写「活力」的女声，开朗是最近的
 *   shimmer 女·轻柔   → 名字就写着温柔
 *   alloy   中性      → 没有像的：名单里没有中性声。它是旧卡的默认音色，留空会让同一部片子里每句换一个嗓子，
 *                       所以固定用火山官方示例里的通用女声。
 */
export const BUILTIN_VOICE_SUCCESSORS: Readonly<Record<string, SeedAudioVoice>> = {
  alloy: { presetVoice: "speaker://zh_female_vv_uranus_bigtts", zh: "Vivi", en: "Vivi" },
  echo: { presetVoice: "speaker://zh_male_gaolengchenwen_uranus_bigtts", zh: "高冷沉稳", en: "Calm male" },
  fable: { presetVoice: "speaker://en_male_knightley_uranus_bigtts", zh: "Knightley", en: "Knightley" },
  onyx: { presetVoice: "speaker://zh_male_cixingjieshuonan_uranus_bigtts", zh: "磁性解说男声", en: "Deep male narrator" },
  nova: { presetVoice: "speaker://zh_female_kailangjiejie_uranus_bigtts", zh: "开朗姐姐", en: "Cheerful female" },
  shimmer: { presetVoice: "speaker://zh_female_wenroushunv_uranus_bigtts", zh: "温柔淑女", en: "Gentle female" },
};

/** 旧卡上存的音色换成谁；没存（用的就是旧默认）或认不出，都按表里第一行。 */
export function voiceSuccessorFor(voices: Readonly<Record<string, SeedAudioVoice>>, storedVoice: unknown): SeedAudioVoice {
  const key = typeof storedVoice === "string" ? storedVoice.trim() : "";
  return voices[key] ?? Object.values(voices)[0]!;
}

/** 旧语速是倍数（0.25–4，1 为原速），新的是 -50…100（-50 约半速、100 约两倍速）；超出的贴到边上。 */
function speechRateFromSpeed(storedSpeed: unknown): number {
  const speed = typeof storedSpeed === "number" ? storedSpeed : typeof storedSpeed === "string" ? Number(storedSpeed) : NaN;
  if (!Number.isFinite(speed) || speed <= 0) return 0;
  return Math.round(Math.min(100, Math.max(-50, (speed - 1) * 100)));
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const ZH_LINE = /^用 @音频1(?:（[^）]*）)?的音色朗读：“([\s\S]*)”$/;
const EN_LINE = /^Use the voice in @音频1(?: \([^)]*\))? to say “([\s\S]*)”$/;

/** 「用这个嗓子念这一句」：说明用哪种语言写跟着台词走。空台词不写。 */
export function spokenLinePrompt(voice: SeedAudioVoice, line: string): string {
  const spoken = line.trim();
  if (!spoken) return line;
  return CJK.test(spoken)
    ? `用 @音频1（${voice.zh}）的音色朗读：“${spoken}”`
    : `Use the voice in @音频1 (${voice.en}) to say “${spoken}”`;
}

/** 从上面那种写法里认回台词；不是这种写法就是整段。 */
export function spokenLineOf(prompt: string): string {
  const text = prompt.trim();
  return ZH_LINE.exec(text)?.[1] ?? EN_LINE.exec(text)?.[1] ?? text;
}

/** 旧配音卡换到 Seed Audio 1.5：音色、语速、台词写法一起带过去，旧的两个参数摘掉。 */
export function carrySpokenLine(
  voices: Readonly<Record<string, SeedAudioVoice>>,
  card: Readonly<{ meta: Record<string, unknown>; prompt: string | undefined }>,
): { meta: Record<string, unknown>; prompt: string | undefined } {
  const { voice: storedVoice, speed, ...meta } = card.meta;
  const voice = voiceSuccessorFor(voices, storedVoice);
  return {
    meta: { ...meta, preset_voice: voice.presetVoice, speech_rate: speechRateFromSpeed(speed) },
    prompt: card.prompt && spokenLinePrompt(voice, card.prompt),
  };
}
