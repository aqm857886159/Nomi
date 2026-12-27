import { describe, expect, it } from "vitest";
import { MAX_SEGMENT_SECONDS, segmentsFromWords, withTimedSegments } from "./transcriptSegments";

// 形状照 ElevenLabs 官方 speech-to-text 文档（words[]: text/start/end/type∈word|spacing|audio_event/speaker_id，
// https://elevenlabs.io/docs/api-reference/speech-to-text/convert，2026-10-19 查）与 OpenAI 逐词（word/start/end）。
const w = (text: string, start: number, end: number, extra: Record<string, unknown> = {}) => ({ text, start, end, type: "word", speaker_id: "speaker_0", ...extra });
const sp = (start: number) => ({ text: " ", start, end: start, type: "spacing", speaker_id: "speaker_0" });

describe("转写结果统一成带时间戳句段", () => {
  it("Scribe 逐词：句末标点收句、空白保留、声音事件不进台词", () => {
    const words = [
      w("大家好，", 0.1, 0.6), w("今天", 0.6, 0.9), w("聊聊", 0.9, 1.2), w("Nomi。", 1.2, 1.6),
      { text: "(笑声)", start: 1.7, end: 2.0, type: "audio_event" },
      w("This", 2.1, 2.3), sp(2.3), w("is", 2.3, 2.4), sp(2.4), w("great!", 2.4, 2.8),
    ];
    expect(segmentsFromWords(words).map(({ start, end, text }) => ({ start, end, text }))).toEqual([
      { start: 0.1, end: 1.6, text: "大家好，今天聊聊Nomi。" },
      { start: 2.1, end: 2.8, text: "This is great!" },
    ]);
  });

  it("停顿与换说话人都收句；超长无标点口播被强制切开", () => {
    expect(segmentsFromWords([w("一", 0, 0.3), w("二", 2, 2.3)]).map((s) => s.text)).toEqual(["一", "二"]);
    expect(segmentsFromWords([w("一", 0, 0.3), w("二", 0.3, 0.6, { speaker_id: "speaker_1" })]).map((s) => s.text)).toEqual(["一", "二"]);
    const long = Array.from({ length: 60 }, (_, i) => w("字", i * 0.5, i * 0.5 + 0.5));
    const segments = segmentsFromWords(long);
    expect(segments.length).toBeGreaterThan(1);
    expect(segments.every((s) => s.end - s.start <= MAX_SEGMENT_SECONDS)).toBe(true);
  });

  it("句子带着自己的词；超长句拆在最后一个逗号后面，不拆在话中间", () => {
    const sentence = segmentsFromWords([{ text: "先", start: 0, end: 0.2 }, { text: "听。", start: 0.2, end: 0.5 }])[0];
    expect(sentence.words).toEqual([{ text: "先", start: 0, end: 0.2 }, { text: "听。", start: 0.2, end: 0.5 }]);
    const long = Array.from({ length: 30 }, (_, i) => ({ text: i === 19 ? "停，" : "话", start: i * 0.5, end: i * 0.5 + 0.5 }));
    expect(segmentsFromWords(long).map((s) => s.words?.length)).toEqual([20, 10]);
  });

  it("引擎没给标点的中文按停顿断句；有标点的，换气不断句；称呼后面的点不断句", () => {
    // 每个字 0.25 秒；`|` 是 0.4 秒的停顿。
    const say = (script: string, step = 0.25) => {
      let at = 0;
      return script.split(" ").flatMap((text) => {
        if (text === "|") { at += 0.4; return []; }
        const word = { text, start: at, end: at + step };
        at += step;
        return [word];
      });
    };
    expect(segmentsFromWords(say("观 众 也 不 会 走 神 | 如 果 有 停 顿 就 剪 掉 | 记 得 保 留 呼 吸")).map((s) => s.text))
      .toEqual(["观众也不会走神", "如果有停顿就剪掉", "记得保留呼吸"]);
    expect(segmentsFromWords(say("先 听 一 遍， | 再 挑 出 需 要 的。")).map((s) => s.text)).toEqual(["先听一遍，再挑出需要的。"]);
    expect(segmentsFromWords(say("Dr. Whitson served at NASA.")).map((s) => s.text)).toEqual(["Dr. Whitson served at NASA."]);
  });

  it("OpenAI 逐词（word 字段、无 spacing）：英文补空格、中文不补", () => {
    expect(segmentsFromWords([{ word: "hello", start: 0, end: 0.3 }, { word: "world.", start: 0.3, end: 0.6 }])[0].text).toBe("hello world.");
    expect(segmentsFromWords([{ word: "你好", start: 0, end: 0.3 }, { word: "世界", start: 0.3, end: 0.6 }])[0].text).toBe("你好世界");
  });

  it("已有 segments 原样不动；两样都没有原样返回（不编时间）", () => {
    const whisper = { text: "x", segments: [{ start: 0, end: 1, text: "x" }] };
    expect(withTimedSegments(whisper)).toBe(whisper);
    const untimed = { text: "只有文字" };
    expect(withTimedSegments(untimed)).toBe(untimed);
    const scribe = { text: "好。", words: [w("好。", 0, 0.4)] };
    expect(withTimedSegments(scribe)).toMatchObject({ text: "好。", words: scribe.words, segments: [{ start: 0, end: 0.4, text: "好。" }] });
  });
});
