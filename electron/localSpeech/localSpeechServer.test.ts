import { describe, expect, it } from "vitest";
import { buildServerArgs, isOpening, listenAs, parseInferenceResponse } from "./localSpeechServer";

/**
 * 这两条不变量都是**静默错误**的来路：错了不会抛、不会红，只会悄悄出一份不对的稿子。
 * 所以它们必须由测试盯着，不能只写在注释里（R17）。
 */
describe("本地转写 sidecar 启动参数", () => {
  const args = buildServerArgs({ modelPath: "/m/ggml.bin", alignmentPreset: "large.v3.turbo", port: 51234 });

  it("词时间靠对齐：-dtw 带预设、关掉和它冲突的 flash-attn，静音过滤不开（它会把词时间挪歪）", () => {
    expect(args[args.indexOf("-dtw") + 1]).toBe("large.v3.turbo");
    expect(args).toContain("-nfa");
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
  const reply = (t_dtw: number) => JSON.stringify({ detected_language: "zh", segments: [{ start: 0, end: 1, text: "先听", words: [{ word: "先", start: 0, end: 0.2, t_dtw }, { word: "听", start: 0.2, end: 0.4, t_dtw }] }] });

  it("词尾取对齐时刻（百分之一秒）", () => {
    expect(parseInferenceResponse(reply(52)).segments[0].tokens[0]).toEqual({ text: "先", alignedAt: 0.52 });
  });

  it("没对齐就报错，不拿引擎自己偏半秒的起止冒充", () => {
    expect(() => parseInferenceResponse(reply(-1))).toThrow(/aligned/);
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
