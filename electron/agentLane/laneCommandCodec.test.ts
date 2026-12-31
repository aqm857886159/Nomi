// 过桥命令解码。判据和 electron 绑定分开住，就是为了这个文件能真的跑起来
// （`laneIpc.ts` 顶部那行 `import { ipcMain } from "electron"` 会让测试直接炸）。
import { describe, expect, it } from "vitest";

import { LaneCommandError, parseLaneCommand } from "./laneCommandCodec";

describe("lane command codec", () => {
  it("accepts the intents the renderer is allowed to say", () => {
    expect(parseLaneCommand({ kind: "prompt", text: "Append a line." })).toEqual({ kind: "prompt", text: "Append a line." });
    expect(parseLaneCommand({ kind: "abort" })).toEqual({ kind: "abort" });
    expect(parseLaneCommand({ kind: "steer", text: "横屏" })).toEqual({ kind: "steer", text: "横屏" });
    expect(parseLaneCommand({ kind: "follow-up", text: "然后导出" })).toEqual({ kind: "follow-up", text: "然后导出" });
    expect(parseLaneCommand({ kind: "cancel-queued", entryId: "e-9" })).toEqual({ kind: "cancel-queued", entryId: "e-9" });
  });

  it("keeps manual switch conditions and rejects malformed ones instead of dropping them", () => {
    const from = { laneName: "main", sessionId: "source" };
    const create = { kind: "lane-create", laneName: "new", switchFrom: from };
    const select = { kind: "lane-select", laneName: "old", switchFrom: { ...from, operationId: "running", targetSessionId: "target" } };
    expect(parseLaneCommand(create)).toEqual(create);
    expect(parseLaneCommand(select)).toEqual(select);
    for (const switchFrom of [null, {}, from, { ...select.switchFrom, operationId: "" }, { ...select.switchFrom, targetSessionId: 1 }]) {
      expect(() => parseLaneCommand({ ...select, switchFrom })).toThrow(LaneCommandError);
    }
  });

  it("drops everything else the renderer tries to mint", () => {
    // 今天渲染层在桥的不可信一侧铸造 thread / turn / item / executionToken / contextRef
    // （#546 V10）。新通路里那些字段连**通过**都通不过——不是被忽略，是根本没有它们的位置。
    const smuggled = parseLaneCommand({
      kind: "prompt", text: "hi",
      turnId: "renderer-minted", executionToken: "renderer-minted", approvalPolicy: { mode: "direct" },
    });
    expect(smuggled).toEqual({ kind: "prompt", text: "hi" });
    expect(Object.keys(smuggled)).toEqual(["kind", "text"]);
  });

  it("throws rather than guessing a default", () => {
    // 猜一个默认值的代价是：一条解不出来的命令继续往下走，最后变成一次没人预期的模型调用。
    for (const wire of [undefined, null, "prompt", [], { kind: "nudge" }, { kind: "prompt" }, { kind: "prompt", text: "   " },
      { kind: "steer" }, { kind: "steer", text: "  " }, { kind: "follow-up" }, { kind: "cancel-queued" },
      { kind: "cancel-queued", entryId: "" }]) {
      expect(() => parseLaneCommand(wire)).toThrow(LaneCommandError);
    }
  });

  it("names the unknown kind in the error, because a codec that says only 'invalid' is useless", () => {
    expect(() => parseLaneCommand({ kind: "nudge" })).toThrow(/nudge/);
  });

  it("caps prompt size, so one message cannot become a free memory amplifier", () => {
    const under = "x".repeat(128 * 1024);
    expect(parseLaneCommand({ kind: "prompt", text: under })).toEqual({ kind: "prompt", text: under });
    expect(() => parseLaneCommand({ kind: "prompt", text: `${under}y` })).toThrow(LaneCommandError);
  });

  it("measures the cap in bytes, not characters", () => {
    // 一个中文字符是 3 字节。按字符数算的上限在中文输入下是它自称的三倍——
    // 而 Nomi 的默认语言就是中文，所以这条不是边角情况。
    const chinese = "文".repeat(44_000); // 132 000 字节 > 128 KiB，但只有 44 000 个字符
    expect(chinese.length).toBeLessThan(128 * 1024);
    expect(() => parseLaneCommand({ kind: "prompt", text: chinese })).toThrow(LaneCommandError);
  });

  describe("审批答复（阶段 3a 的四个动作之三）", () => {
    it("三个动作各自解得出来，理由是可选的", () => {
      expect(parseLaneCommand({ kind: "approval", toolCallId: "c1", action: "allow-once" }))
        .toEqual({ kind: "approval", toolCallId: "c1", action: "allow-once" });
      expect(parseLaneCommand({ kind: "approval", toolCallId: "c1", action: "allow-session" }))
        .toEqual({ kind: "approval", toolCallId: "c1", action: "allow-session" });
      expect(parseLaneCommand({ kind: "approval", toolCallId: "c1", action: "deny", reason: "不对，横屏" }))
        .toEqual({ kind: "approval", toolCallId: "c1", action: "deny", reason: "不对，横屏" });
    });

    it("没有 toolCallId 就解不出来：不许「答当前那张卡」", () => {
      // 用户点得慢、卡已经翻篇的时候，「当前那张」会把答案落到下一张上。
      expect(() => parseLaneCommand({ kind: "approval", action: "deny" })).toThrow(/toolCallId/);
    });

    it("认不出的动作名当场抛，不静默当成拒绝或放行", () => {
      expect(() => parseLaneCommand({ kind: "approval", toolCallId: "c1", action: "allow-forever" }))
        .toThrow(/allow-forever/);
    });

    it("理由的上限比提示词小两个数量级——它会一字不改进模型上下文", () => {
      const under = "x".repeat(4 * 1024);
      expect(parseLaneCommand({ kind: "approval", toolCallId: "c1", action: "deny", reason: under }))
        .toMatchObject({ reason: under });
      expect(() => parseLaneCommand({ kind: "approval", toolCallId: "c1", action: "deny", reason: `${under}y` }))
        .toThrow(LaneCommandError);
    });

    it("空白理由等于没给：默认文案由主进程决定，不由一串空格决定", () => {
      expect(parseLaneCommand({ kind: "approval", toolCallId: "c1", action: "deny", reason: "   " }))
        .toEqual({ kind: "approval", toolCallId: "c1", action: "deny" });
    });
  });

  describe("对话名（阶段 3d 的多 lane）", () => {
    it("三条命令各自解得出来", () => {
      for (const kind of ["lane-select", "lane-create", "lane-delete"] as const) {
        expect(parseLaneCommand({ kind, laneName: "调研 2" })).toEqual({ kind, laneName: "调研 2" });
      }
    });

    it("**对话名同时是盘上的目录名**，所以路径字符一个都不许过", () => {
      // 漏过去一个 `/` 或 `..`，一条「新建对话」就能让会话文件落到项目目录外面——
      // 而删那条对话时同一个名字会跟着走。这不是排版口味，是路径安全。
      for (const laneName of ["../escape", "a/b", "a\\b", "a:b", ".", "..", "", " leading", "x".repeat(65), 7, null]) {
        expect(() => parseLaneCommand({ kind: "lane-create", laneName })).toThrow(LaneCommandError);
      }
    });

    it("中文名字照收：默认语言是中文，把它挡在门外等于让这个功能只对英文用户存在", () => {
      expect(parseLaneCommand({ kind: "lane-create", laneName: "第三场戏" }))
        .toEqual({ kind: "lane-create", laneName: "第三场戏" });
    });
  });

  it("现在整理：要记住的话可以不填，填了就照原话带过去，别的一样不带", () => {
    expect(parseLaneCommand({ kind: "compact" })).toEqual({ kind: "compact" });
    expect(parseLaneCommand({ kind: "compact", remember: "   " })).toEqual({ kind: "compact" });
    expect(parseLaneCommand({ kind: "compact", remember: "主角不能换脸", tokens: 1 })).toEqual({ kind: "compact", remember: "主角不能换脸" });
    expect(() => parseLaneCommand({ kind: "compact", remember: 3 })).toThrow(LaneCommandError);
  });

  it("改要点：认哪一份、改成什么，两样都得有", () => {
    expect(parseLaneCommand({ kind: "edit-summary", entryId: "s1", text: "主角：阿川", cost: 9 })).toEqual({ kind: "edit-summary", entryId: "s1", text: "主角：阿川" });
    for (const wire of [{ text: "主角：阿川" }, { entryId: "s1" }, { entryId: "s1", text: "  " }]) {
      expect(() => parseLaneCommand({ kind: "edit-summary", ...wire })).toThrow(LaneCommandError);
    }
  });

  describe("推理档位（thinking-level）", () => {
    it("合法的七档思考深度各自解得出来，不透传多余字段", () => {
      for (const level of ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const) {
        expect(parseLaneCommand({ kind: "thinking-level", level, extra: "dropped" }))
          .toEqual({ kind: "thinking-level", level });
      }
    });

    it("未知或缺失的思考档位当场抛，不静默回落成 off", () => {
      for (const level of [undefined, null, "", "auto", "ultra", 2, {}]) {
        expect(() => parseLaneCommand({ kind: "thinking-level", level })).toThrow(LaneCommandError);
      }
    });
  });
});
