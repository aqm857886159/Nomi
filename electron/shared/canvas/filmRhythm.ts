// 一条拆好的片子，节奏上能算出来的数。只算数，不下判断：「它为什么抓人」由读表的人（或助手）自己说。
//
// 为什么要算：几十行镜头摆在面前，「平均多久切一次」「话说多快」「哪一段突然没人说话」靠读是读不准的，
// 而照着一条片子拍新片，学的正是这几样（nomi 2026-12-27）。产品第几秒出来不在这里：表里没有哪一格说得出
// 「这就是产品」，拿关键词猜会猜错；读表的一方找它第一次出现的那一镜，那一镜的起始秒就是答案。
import type { ShotTableFactRow } from "./shotTable";

export type FilmRhythm = {
  /** 平均多少秒换一镜。 */
  secondsPerShot: number;
  /** 开头、中间、结尾各自看到的镜头平均多长（按时间三等分，跨段的镜头两段都算它整镜的长度）。 */
  secondsPerShotByThird: [number, number, number];
  /** 前 3 秒里有几镜。 */
  shotsInFirst3Seconds: number;
  /** 前 15、30、60 秒各切了几镜，片子有多长给到多长：新片做成那么长，切得有没有它密，拿这几个数对。 */
  shotsInOpening: { seconds: number; shots: number }[];
  /** 有人说话的那些镜头里，平均每秒说几个字（中日韩按字、别的按词）；整条没人说话就没有这一项。 */
  spokenPerSecond?: number;
  /** 最长一段没人说话，从第几秒到第几秒；不到 1 秒的停顿不算。 */
  longestSilence?: { startSeconds: number; endSeconds: number };
  /** 屏幕上出现过字的镜数。 */
  shotsWithScreenText: number;
};

type Shot = Pick<ShotTableFactRow, "startSeconds" | "endSeconds" | "carriedOver" | "cells">;

const oneDecimal = (value: number) => Math.round(value * 10) / 10;
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
/** 中日韩一个字算一个，拉丁字母和数字连成一串算一个；标点不算。 */
const spokenCount = (text: string) =>
  (text.match(CJK)?.length ?? 0) + (text.replace(CJK, " ").match(/[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu)?.length ?? 0);

/** 开头这么多秒里切了几镜。 */
export const shotsWithin = (rows: readonly Pick<Shot, "startSeconds">[], seconds: number): number => rows.filter((row) => row.startSeconds < seconds).length;

/** 没有镜头（还没拆、没拆成）就没有节奏可言。 */
export function filmRhythm(rows: readonly Shot[]): FilmRhythm | undefined {
  const shots = [...rows].sort((a, b) => a.startSeconds - b.startSeconds);
  const total = shots.length ? shots[shots.length - 1].endSeconds : 0;
  if (!(total > 0)) return undefined;
  const averageLength = (of: readonly Shot[]) => oneDecimal(of.reduce((sum, shot) => sum + shot.endSeconds - shot.startSeconds, 0) / of.length);
  const third = (part: number) => {
    const seen = shots.filter((shot) => shot.startSeconds < ((part + 1) * total) / 3 && shot.endSeconds > (part * total) / 3);
    // 用户把那一段的镜头行全删了，就只剩整条的平均可说。
    return averageLength(seen.length ? seen : shots);
  };

  // 一句话记在它开始的那一镜上，跨过去的镜头标 carriedOver：那几镜格子空着，但嘴没停。
  const speaking = (shot: Shot) => Boolean(shot.cells.dialogue?.trim()) || shot.carriedOver === true;
  const spokenSeconds = shots.filter(speaking).reduce((sum, shot) => sum + shot.endSeconds - shot.startSeconds, 0);
  const spoken = shots.reduce((sum, shot) => sum + spokenCount(shot.cells.dialogue ?? ""), 0);

  let longest = { startSeconds: 0, endSeconds: 0 };
  let since: number | null = null;
  for (const shot of shots) {
    if (speaking(shot)) { since = null; continue; }
    since ??= shot.startSeconds;
    if (shot.endSeconds - since > longest.endSeconds - longest.startSeconds) longest = { startSeconds: since, endSeconds: shot.endSeconds };
  }

  return {
    secondsPerShot: averageLength(shots),
    secondsPerShotByThird: [third(0), third(1), third(2)],
    shotsInFirst3Seconds: shotsWithin(shots, 3),
    shotsInOpening: [15, 30, 60].filter((seconds) => seconds <= total).map((seconds) => ({ seconds, shots: shotsWithin(shots, seconds) })),
    ...(spoken && spokenSeconds > 0 ? { spokenPerSecond: oneDecimal(spoken / spokenSeconds) } : {}),
    // 整条都没人说话时「最长一段」就是全片，说了等于没说。
    ...(spoken && longest.endSeconds - longest.startSeconds >= 1 ? { longestSilence: longest } : {}),
    shotsWithScreenText: shots.filter((shot) => shot.cells.onScreenText?.trim()).length,
  };
}
