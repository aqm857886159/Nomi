import { describe, expect, it } from "vitest";
import { segmentsFromWords } from "../catalog/transcriptSegments";
import { CHUNK_SECONDS, chunkWords, isMadeUp, parseSilenceLog, planChunks, type EngineToken } from "./localSpeechSegments";

const token = (text: string, start: number, end: number, alignedAt?: number): EngineToken => ({ text, start, end, alignedAt });

describe("哪里没声音 → 喂给引擎哪几块", () => {
  it("解静音日志；片尾那段没有结束行也算到片尾", () => {
    const log = "[silencedetect] silence_start: 0\n[silencedetect] silence_end: 2.5 | silence_duration: 2.5\n[silencedetect] silence_start: 9\n";
    expect(parseSilenceLog(log, 12)).toEqual([{ start: 0, end: 2.5 }, { start: 9, end: 12 }]);
  });

  it("片头静音、长静音、整条没声音都不喂给引擎（它在静音上会凭空编话）", () => {
    const chunks = planChunks(60, [{ start: 0, end: 12 }, { start: 17, end: 32 }]);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].start).toBeCloseTo(11.8);
    expect(chunks[0].end).toBeCloseTo(17.2);
    expect(chunks[1].start).toBeCloseTo(31.8);
    expect(chunks[1].end).toBe(60);
    expect(planChunks(30, [{ start: 0, end: 30 }])).toEqual([]);
  });

  it("长素材切在静音正中，不切在话中间；一处静音都没有才硬切；每轮都前进到片尾", () => {
    const cut = planChunks(700, [{ start: 279, end: 281 }]);
    expect(cut[0].end).toBeCloseTo(279.2);
    expect(cut[1].start).toBeCloseTo(280.8);
    expect(planChunks(700, [])).toEqual([
      { start: 0, end: CHUNK_SECONDS },
      { start: CHUNK_SECONDS, end: 2 * CHUNK_SECONDS },
      { start: 2 * CHUNK_SECONDS, end: 700 },
    ]);
  });
});

describe("token → 带时间的词和句子", () => {
  it("词尾取对齐时刻（引擎自己的 end 会早半秒），停顿处贴到静音边界，落在静音里的词丢掉", () => {
    const words = chunkWords(
      10,
      [token("先", 0, 0.3, 0.5), token("听", 0.3, 0.5, 0.8), token("。", 0.5, 0.5, 0.8), token("嗯", 3, 3.4, 3.2)],
      [{ start: 11.05, end: 14 }],
    );
    expect(words).toEqual([
      { text: "先", start: 10, end: 10.6 },
      { text: "听。", start: 10.6, end: 11.05 },
    ]);
  });

  it("英文被切成几截的词接回去，数字里的小数点不当句号", () => {
    const words = chunkWords(0, [token(" trans", 0, 0.2), token("cript", 0.2, 0.4), token(" costs", 0.4, 0.6), token(" 3", 0.6, 0.7), token(".", 0.7, 0.7), token("5", 0.7, 0.9), token(".", 0.9, 0.9)], []);
    expect(words.map((word) => word.text)).toEqual(["transcript", "costs", "3.5."]);
    expect(segmentsFromWords(words).map((s) => s.text)).toEqual(["transcript costs 3.5."]);
  });

  it("句子断在标点和停顿上，并带着自己的词", () => {
    const sentences = segmentsFromWords([
      { text: "先", start: 0, end: 0.2 }, { text: "听。", start: 0.2, end: 0.5 },
      { text: "再", start: 0.6, end: 0.8 }, { text: "挑", start: 2, end: 2.2 },
    ]);
    expect(sentences.map((s) => [s.text, s.start, s.end])).toEqual([["先听。", 0, 0.5], ["再", 0.6, 0.8], ["挑", 2, 2.2]]);
    expect(sentences[0].words).toEqual([{ text: "先", start: 0, end: 0.2 }, { text: "听。", start: 0.2, end: 0.5 }]);
  });

  it("超长句拆在最后一个逗号后面，不拆在话中间", () => {
    const words = Array.from({ length: 30 }, (_, i) => ({ text: i === 19 ? "停，" : "话", start: i * 0.5, end: i * 0.5 + 0.5 }));
    const sentences = segmentsFromWords(words);
    expect(sentences[0].text.endsWith("停，")).toBe(true);
    expect(sentences).toHaveLength(2);
  });
});

describe("没人说话的声音上编出来的话", () => {
  it("一长段只有两三个字、或对齐把好几个词钉在同一刻，都丢掉；正常的话留下", () => {
    expect(isMadeUp({ start: 0, end: 30 }, [token(" Thank", 0, 18, 1.9), token(" you", 18, 29, 2.3)])).toBe(true);
    expect(isMadeUp({ start: 0, end: 2 }, [token("字", 0, 0.5, 3.28), token("幕", 0.5, 1, 3.28), token("组", 1, 2, 3.28)])).toBe(true);
    expect(isMadeUp({ start: 0, end: 2 }, [token("大家好", 0, 0.7, 0.56), token("今天", 0.7, 1.5, 1.34), token("来", 1.5, 2, 2.06)])).toBe(false);
  });
});

it("停顿前一个字不抢最后一个字的时间（合成音间隔那条实测掉了「播」）", () => {
  const words = chunkWords(0, [
    { text: "口", start: 0, end: 0.2, alignedAt: 16.38 },
    { text: "播", start: 0.2, end: 0.4, alignedAt: 16.62 },
  ].map((token) => ({ ...token, start: token.alignedAt - 0.2, end: token.alignedAt })), [{ start: 16.72, end: 31.76 }]);
  expect(words.map((word) => word.text)).toEqual(["口", "播"]);
  expect(words[1].end).toBeCloseTo(16.72);
});
