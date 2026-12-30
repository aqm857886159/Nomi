import { expect, it } from "vitest";
import { filmRhythm } from "./filmRhythm";

const shot = (startSeconds: number, endSeconds: number, dialogue = "", extra: { carriedOver?: boolean; onScreenText?: string } = {}) => ({
  startSeconds, endSeconds, carriedOver: extra.carriedOver ?? false,
  cells: { dialogue, ...(extra.onScreenText ? { onScreenText: extra.onScreenText } : {}) },
});

it("开头切得快、后面慢：分三段说，不拿一个平均数抹平", () => {
  const rhythm = filmRhythm([shot(0, 1), shot(1, 2), shot(2, 4), shot(4, 8), shot(8, 12, "", { onScreenText: "限时" })])!;
  expect(rhythm).toMatchObject({ secondsPerShot: 2.4, secondsPerShotByThird: [1.3, 4, 4], shotsInFirst3Seconds: 3, shotsWithScreenText: 1 });
});

it("片子多长就给到多长：40 秒的片子给前 15、30 秒各几镜，不给前 60 秒", () => {
  const rhythm = filmRhythm(Array.from({ length: 20 }, (_, index) => shot(index * 2, index * 2 + 2)))!;
  expect(rhythm.shotsInOpening).toEqual([{ seconds: 15, shots: 8 }, { seconds: 30, shots: 15 }]);
});

it("一句话跨了两镜：第二镜格子空着，但嘴没停，不算没人说话", () => {
  const rhythm = filmRhythm([
    shot(0, 2, "你平时刷牙，刷几秒？"), shot(2, 4, "", { carriedOver: true }), shot(4, 7), shot(7, 9), shot(9, 10, "OK, 十几二十秒"),
  ])!;
  // 8 个字 + 1 个词 + 5 个字 = 14，说话的镜头共 5 秒。
  expect(rhythm.spokenPerSecond).toBe(2.8);
  expect(rhythm.longestSilence).toEqual({ startSeconds: 4, endSeconds: 9 });
});

it("整条没有对白：不报语速，也不把全片说成「最长一段没人说话」", () => {
  const rhythm = filmRhythm([shot(0, 5), shot(5, 9)])!;
  expect(rhythm.spokenPerSecond).toBeUndefined();
  expect(rhythm.longestSilence).toBeUndefined();
});

it("还没拆出镜头：没有节奏", () => {
  expect(filmRhythm([])).toBeUndefined();
});
