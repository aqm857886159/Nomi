import { describe, expect, it } from "vitest";
import { segmentsFromWords } from "../catalog/transcriptSegments";
import { CHUNK_SECONDS, chunkWords, isMadeUp, parseSilenceLog, planChunks, silenceThreshold, soundBetween, splitChunk, type EngineSegment, type EngineToken } from "./localSpeechSegments";

const token = (text: string, alignedAt: number): EngineToken => ({ text, alignedAt });
const heard = (start: number, end: number, tokens: EngineToken[]): EngineSegment => ({ start, end, tokens });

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

describe("一块听不成就分开", () => {
  it("切在离正中最近的静音里，两半都不带那段静音；没有静音才硬切正中", () => {
    const halves = splitChunk({ start: 0, end: 40 }, [{ start: 5, end: 6 }, { start: 22, end: 26 }], 40);
    expect(halves).toEqual([{ start: 0, end: 22.2 }, { start: 25.8, end: 40 }]);
    expect(splitChunk({ start: 10, end: 20 }, [], 60)).toEqual([{ start: 10, end: 15 }, { start: 15, end: 20 }]);
  });
});

describe("多轻算没声音", () => {
  it("录得轻的跟着降，不会整条被当成没声音；响的和真没声音的用固定那条线", () => {
    expect(silenceThreshold("[volumedetect] max_volume: -1.2 dB")).toBe(-40);
    expect(silenceThreshold("[volumedetect] max_volume: -31.0 dB")).toBe(-51);
    expect(silenceThreshold("[volumedetect] max_volume: -91.0 dB")).toBe(-40);
  });
});

describe("引擎听到的 → 带时间的词", () => {
  it("连着说：词尾是对齐时刻加固定偏差，下一个词从这里开始；标点不拖长词尾", () => {
    const words = chunkWords({ start: 10, end: 14 }, [heard(0, 2, [token("先", 0.5), token("听", 0.8), token("。", 1.6)])], []);
    expect(words.map((w) => w.text)).toEqual(["先", "听。"]);
    expect(words[0].end).toBeCloseTo(10.6);
    expect(words[1].start).toBeCloseTo(10.6);
    expect(words[1].end).toBeCloseTo(10.9);
  });

  it("隔着停顿：前一个词到静音为止，后一个词从静音结束开始，对齐早了晚了都贴得上", () => {
    const pause = { start: 2, end: 3 };
    for (const [before, after] of [[1.88, 3.3], [1.55, 3.05], [1.98, 3.6]]) {
      const words = chunkWords({ start: 0, end: 5 }, [heard(0, 4, [token("听", 1.2), token("完", before), token("再", after), token("挑", after + 0.4)])], [pause]);
      expect(words.map((w) => w.text)).toEqual(["听", "完", "再", "挑"]);
      expect(words[1].end).toBe(2);
      expect(words[2].start).toBe(3);
    }
  });

  it("词尾的轻声低于门槛：晚于静音起点就留着，不切掉字尾；后一个词照样从静音结束开始", () => {
    const words = chunkWords({ start: 0, end: 5 }, [heard(0, 4, [token("了", 2.15), token("再", 3.4)])], [{ start: 2, end: 3 }]);
    expect(words[0].end).toBeCloseTo(2.25);
    expect(words[1].start).toBe(3);
  });

  it("停顿前两个字挤在一起也一个不丢（合成音实测丢过「播」和「忙」）", () => {
    const words = chunkWords({ start: 0, end: 32 }, [heard(16, 17, [token("口", 16.68), token("播", 16.7)])], [{ start: 16.72, end: 31.76 }]);
    expect(words.map((w) => w.text)).toEqual(["口", "播"]);
    expect(words.every((w) => w.end >= w.start)).toBe(true);
  });

  it("词中间短暂的闭气不算停顿，不把词头切掉", () => {
    const words = chunkWords({ start: 0, end: 5 }, [heard(0, 3, [token(" the", 0.5), token(" explanation", 1.4)])], [{ start: 1, end: 1.18 }]);
    expect(words[1].start).toBeCloseTo(0.6);
  });

  it("有底噪、停顿量不出来时，不把整段停顿算成下一个词的开头", () => {
    const words = chunkWords({ start: 0, end: 9 }, [heard(0, 7, [token("好", 0.4), token("那", 6)])], []);
    expect(words[1].start).toBeCloseTo(5.1);
  });

  it("配乐盖住了停顿：中文按语速看出哪里停了，照样断成一句一句", () => {
    // 每个字 0.25 秒，「|」是配乐底下 0.5 秒的停顿，量不出静音。
    let at = 0;
    const tokens = [..."今天我们聊聊剪辑|很多人花时间找镜头|其实文字稿可以帮忙"].flatMap((text) => {
      at += text === "|" ? 0.5 : 0.25;
      return text === "|" ? [] : [token(text, at)];
    });
    const words = chunkWords({ start: 0, end: 9 }, [heard(0, 9, tokens)], []);
    expect(segmentsFromWords(words).map((s) => s.text)).toEqual(["今天我们聊聊剪辑", "很多人花时间找镜头", "其实文字稿可以帮忙"]);
    expect(words[8].start).toBeCloseTo(2.6);
  });

  it("引擎在块外补的空白上「听见」的不收", () => {
    const words = chunkWords({ start: 10, end: 12 }, [heard(0, 1, [token("好", 0.4)]), heard(2.4, 3, [token("谢谢", 2.9)])], []);
    expect(words.map((w) => w.text)).toEqual(["好"]);
  });

  it("英文被切成几截的词接回去，小数点和网址里的点不当句号", () => {
    const pieces = [" trans", "cript", " costs", " 3", ".", "5", " at", " Libri", "Vox", ".", "org", "."];
    const words = chunkWords({ start: 0, end: 9 }, [heard(0, 5, pieces.map((text, i) => token(text, 0.3 * (i + 1))))], []);
    expect(words.map((w) => w.text)).toEqual(["transcript", "costs", "3.5", "at", "LibriVox.org."]);
    expect(segmentsFromWords(words).map((s) => s.text)).toEqual(["transcript costs 3.5 at LibriVox.org."]);
  });
});

describe("没人说话的地方编出来的话", () => {
  it("整句落在静音里、一长段只有两三个字、好几个词钉在同一刻，都丢掉", () => {
    expect(isMadeUp(heard(5.1, 5.6, [token(" Thank", 5.2), token(" you", 5.4)]), [{ start: 5, end: 9 }])).toBe(true);
    expect(isMadeUp(heard(0, 30, [token(" Thank", 1.9), token(" you", 2.3)]), [])).toBe(true);
    expect(isMadeUp(heard(30, 40, [token(" Thank", 39.9), token(" you", 39.9)]), [])).toBe(true);
    expect(isMadeUp(heard(0, 2, [token("字", 3.28), token("幕", 3.28), token("组", 3.28)]), [])).toBe(true);
  });

  it("正常的话留下，停顿前只有一个字的回答也留下", () => {
    expect(isMadeUp(heard(0, 2, [token("大家好", 0.56), token("今天", 1.34), token("来", 2.06)]), [{ start: 2.1, end: 4 }])).toBe(false);
    expect(isMadeUp(heard(4.6, 5, [token("好", 4.95)]), [{ start: 5, end: 9 }])).toBe(false);
    // 说一句停十秒再说一句：静音不算在「响着」的时间里。
    expect(isMadeUp(heard(0, 14, [token("开", 0.8), token("拍", 1), token("好", 13.5)]), [{ start: 1.1, end: 13 }])).toBe(false);
    // 十二秒片头音乐之后才开口。
    expect(isMadeUp(heard(0, 13, [token("大家好", 12.6), token("我是", 13)]), [])).toBe(false);
  });
});

describe("哪几段有声（剪片用）", () => {
  const span = (start: number, end: number) => ({ start, end });

  it("头尾的静音再短也削掉，说话的小停顿并进去，零星一声不算", () => {
    expect(soundBetween(6, [span(0, 0.2), span(1, 1.2), span(2, 3), span(3.1, 4), span(5.8, 6)], 10))
      .toEqual({ spans: [span(0.2, 2), span(4, 5.8)], ignoredPause: 0.3 });
  });

  it("停顿太多就只在最长的那些上分开，并说出并进去的停顿最长几秒", () => {
    const silences = [span(1, 1.4), span(2, 3), span(4, 4.6), span(5, 5.9)];
    expect(soundBetween(8, silences, 3)).toEqual({ spans: [span(0, 2), span(3, 5), span(5.9, 8)], ignoredPause: expect.closeTo(0.6) });
  });

  it("全程有声是一整段；全程没声一段也没有", () => {
    expect(soundBetween(3, [], 5).spans).toEqual([span(0, 3)]);
    expect(soundBetween(3, [span(0, 3)], 5).spans).toEqual([]);
  });
});
