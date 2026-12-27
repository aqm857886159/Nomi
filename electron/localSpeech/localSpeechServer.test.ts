import { describe, expect, it } from "vitest";
import { buildServerArgs, isOpening, listenAs, parseInferenceResponse, parseVoiceLog } from "./localSpeechServer";

/**
 * 这两条不变量都是**静默错误**的来路：错了不会抛、不会红，只会悄悄出一份不对的稿子。
 * 所以它们必须由测试盯着，不能只写在注释里（R17）。
 */
describe("本地转写 sidecar 启动参数", () => {
  const args = buildServerArgs({ modelPath: "/m/ggml.bin", voiceModelPath: "/m/voice.bin", alignmentPreset: "large.v3.turbo", port: 51234 });

  it("词时间靠对齐：-dtw 带预设、关掉和它冲突的 flash-attn，人声检测备着、听写时不开（开了词时间会挪歪）", () => {
    expect(args[args.indexOf("-dtw") + 1]).toBe("large.v3.turbo");
    expect(args).toContain("-nfa");
    expect(args[args.indexOf("-vm") + 1]).toBe("/m/voice.bin");
    expect(args.join(" ")).not.toContain("--vad");
  });

  it("语言必须 auto——CLI 默认值是 en，兜底当英文处理就是对中文输入的静默错误（硬约束①②）", () => {
    const at = args.indexOf("-l");
    expect(at).toBeGreaterThanOrEqual(0);
    expect(args[at + 1]).toBe("auto");
  });

  it("只听回环，端口按传入值——不听 0.0.0.0，那等于在用户机器上开一个谁都能喂音频的转写服务", () => {
    expect(args[args.indexOf("--host") + 1]).toBe("127.0.0.1");
    expect(args[args.indexOf("--port") + 1]).toBe("51234");
  });
});

describe("引擎的回信", () => {
  const reply = (t_dtw: number) => JSON.stringify({ detected_language: "chinese", detected_language_probability: 0.46, segments: [{ start: 0, end: 1, text: "先听", words: [{ word: "先", start: 0, end: 0.2, t_dtw }, { word: "听", start: 0.2, end: 0.4, t_dtw }] }] });

  it("词尾取对齐时刻（百分之一秒）", () => {
    expect(parseInferenceResponse(reply(52)).segments[0].tokens[0]).toEqual({ text: "先", alignedAt: 0.52 });
  });

  it("认成什么语言、有几成把握一起带出来；没写把握就当没把握", () => {
    expect(parseInferenceResponse(reply(52))).toMatchObject({ detectedLanguage: "chinese", confidence: 0.46 });
    expect(parseInferenceResponse(JSON.stringify({ language: "english", segments: [] }))).toMatchObject({ detectedLanguage: "english", confidence: 0 });
  });

  it("没对齐就报错，不拿引擎自己偏半秒的起止冒充", () => {
    expect(() => parseInferenceResponse(reply(-1))).toThrow(/aligned/);
  });
});

describe("哪几处有人说话（引擎只写在日志里）", () => {
  const line = (text: string) => `whisper_vad_segments_from_probs: ${text}\n`;

  it("读出每一处的起止；写着 0 处就是没人说话；还没写完就接着等", () => {
    const head = line("Final speech segments after filtering: 2") + line("VAD segment 0: start = 0.13, end = 2.75 (duration: 2.62)");
    expect(parseVoiceLog(head)).toBeNull();
    expect(parseVoiceLog(head + line("VAD segment 1: start = 3.01, end = 4.40 (duration: 1.39)"))).toEqual([{ start: 0.13, end: 2.75 }, { start: 3.01, end: 4.4 }]);
    expect(parseVoiceLog(line("Final speech segments after filtering: 0"))).toEqual([]);
    expect(parseVoiceLog("whisper_vad: detecting speech")).toBeNull();
  });
});

describe("中文先给引擎看一句带标点的开场", () => {
  it("只给中文：给英文它会译成中文、会漏词", () => {
    expect(listenAs("chinese").prompt).toMatch(/^[^，！？]+。$/u);
    expect([listenAs("english").prompt, listenAs("japanese").prompt]).toEqual(["", ""]);
  });

  it("引擎把开场那句念出来就丢掉，整句或一截都认得；片子里的话不丢", () => {
    const said = (text: string) => ({ tokens: [...text].map((char) => ({ text: char, alignedAt: 0 })) });
    const { prompt } = listenAs("chinese");
    expect([prompt, "每句话都带标点。", "以下是一段普通话的口播稿"].map((text) => isOpening(said(text)))).toEqual([true, true, true]);
    expect(["普通话", "口播稿,", "以下是一段旅行的片段", "你好,今天我们来聊一聊。", ""].map((text) => isOpening(said(text)))).toEqual([false, false, false, false, false]);
  });
});
