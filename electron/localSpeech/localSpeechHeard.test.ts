// @vitest-environment node
/**
 * 引擎对真录音的原始回答，存成小文件重放：**真说的话一句不丢，没人说的话最多冒两句**。
 *
 * 录音不进仓库，只存引擎给的词和时刻、人声检测的结果、录音里真说了什么。来源都能公开：LibriVox 三分钟朗读
 * （冯内古特《2 B R 0 2 B》，公有领域，原文取自古腾堡）、自己合成的中英口播、四十九段没人说话的声音（音乐、哼唱、噪声）。
 * 2026-12-27：规则按引擎给整句的起止判断真假，一分钟以上的真话丢掉一成多，合成的短句上一句没丢、所以没量出来。
 */
import { diffArrays } from "diff";
import { describe, expect, it } from "vitest";
import recordings from "./__fixtures__/heard.json";
import { chunkWords, nobodyIn, planChunks } from "./localSpeechSegments";

/** 单独半秒的两份「对啊。」是引擎自己没听出来：一份当成日语，一份量不出有人说话。不是我们丢的，也不装作听到了。 */
const ENGINE_MISSED = ["t24-190-对啊。", "t25-330-对啊。"];

const letters = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]/gu) ?? [];

/** 这份录音最后会上哪些字。 */
function captioned({ seconds, voices, heard }: (typeof recordings)[number]): string[] {
  const silent = nobodyIn(voices.map(([start, end]) => ({ start, end })), seconds);
  const segments = heard.map((sentence) => ({ tokens: sentence.map(([text, at]) => ({ text: String(text), alignedAt: Number(at) })) }));
  return planChunks(seconds, silent).flatMap((span) => chunkWords(span, segments, [])).flatMap((word) => letters(word.text));
}

/** 哪几句大半的字没出现。 */
function missing(said: string[], got: string[]): string[] {
  const whose = said.flatMap((sentence, i) => letters(sentence).map((letter) => ({ letter, i })));
  const kept = said.map(() => 0);
  let at = 0;
  for (const part of diffArrays(whose.map((x) => x.letter), got)) {
    if (part.added) continue;
    if (!part.removed) for (const { i } of whose.slice(at, at + part.count)) kept[i] += 1;
    at += part.count;
  }
  return said.filter((sentence, i) => kept[i] < letters(sentence).length / 2);
}

describe("真录音上字幕", () => {
  it("真说的话一句不丢", () => {
    const lost = recordings.flatMap((r) => (missing(r.said, captioned(r)).length ? [r.name] : []));
    expect(recordings.flatMap((r) => r.said).length).toBeGreaterThan(150);
    expect(lost).toEqual(ENGINE_MISSED);
  });

  it("没人说话的声音，最多冒出两句", () => {
    const quiet = recordings.filter((r) => !r.said.length);
    expect(quiet.length).toBeGreaterThanOrEqual(45);
    expect(quiet.filter((r) => captioned(r).length).length).toBeLessThanOrEqual(2);
  });

  it("有人说话的录音里，编出来的和重复的也不上", () => {
    const text = (name: string) => captioned(recordings.find((r) => r.name === name)!).join("");
    expect(text("intro")).not.toContain("志愿者");
    // 引擎说完「…a day.」又从头说「…a day any more.」：重复的去掉，后面新说的两个词留着。
    expect(text("libri").match(/notmanypeoplewereborn/g)).toHaveLength(1);
    expect(text("libri")).toContain("notmanypeoplewerebornadayanymore");
  });
});
