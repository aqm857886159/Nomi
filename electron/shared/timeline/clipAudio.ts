// 片段音量分贝与线性倍率换算（唯一真相源）。
// 预览（clipAudio.ts）、MP4 导出（ffmpegFiltergraph.ts）、剪映草稿（jianyingSpec.ts）共用，
// 保证 0%（<= -60 dB）三处都是真静音（倍率 0），其余档位（1%、50%、100% 等）按标准 10^(dB/20) 换算。

export const MIN_CLIP_GAIN_DB = -60;
export const MAX_CLIP_GAIN_DB = 0;

export type ClipAudioGainLike = {
  gainDb?: number;
  muted?: boolean;
};

/** 界面与导出共用的分贝→线性倍率；最轻档（<= -60 dB，界面显示 0%）归零，绝不残留 0.001 底噪。 */
export function gainFromDecibels(gainDb: number): number {
  if (!Number.isFinite(gainDb) || gainDb <= MIN_CLIP_GAIN_DB) return 0;
  return 10 ** (gainDb / 20);
}

/** 这一段音频是不是完全不出声（显式静音，或音量已经拉到 0% 对应的 <= -60 dB）。 */
export function isClipAudioSilent(audio: ClipAudioGainLike | null | undefined): boolean {
  if (!audio) return false;
  if (audio.muted === true) return true;
  return typeof audio.gainDb === "number" && Number.isFinite(audio.gainDb) && audio.gainDb <= MIN_CLIP_GAIN_DB;
}

/** 片段的最终线性音量倍率：静音或 0% 返回 0，缺省返回 1。 */
export function clipAudioLinearGain(audio: ClipAudioGainLike | null | undefined): number {
  if (!audio) return 1;
  if (isClipAudioSilent(audio)) return 0;
  const gainDb = typeof audio.gainDb === "number" && Number.isFinite(audio.gainDb) ? audio.gainDb : 0;
  return gainFromDecibels(gainDb);
}
