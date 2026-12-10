import { describe, expect, it } from "vitest";
import { getArchetypeById } from "./builtInCatalog";

// Nano Banana 3 / MAGI-2 的契约锁。数字出自 2026-12-10 的 APIMart 官方页，改之前先回文档对账。

const optionValues = (archetypeId: string, modeId: string, key: string) => {
  const mode = getArchetypeById(archetypeId)!.modes.find((item) => item.id === modeId)!;
  return mode.params.find((param) => param.key === key)!.options.map((option) => String(option.value));
};

describe("Nano Banana 3（APIMart）", () => {
  it("官方通道用 size，Ext 用 aspect_ratio，两边都有 8K，参考图上限 14", () => {
    const official = getArchetypeById("gemini-nano-banana-3")!;
    const ext = getArchetypeById("gemini-nano-banana-3-ext")!;
    expect(official.modes.map((mode) => mode.id)).toEqual(["t2i", "i2i"]);
    expect(official.modes[0]!.params.map((param) => param.key)).toEqual(["size", "resolution"]);
    expect(ext.modes[0]!.params.map((param) => param.key)).toEqual(["aspect_ratio", "resolution"]);
    expect(optionValues("gemini-nano-banana-3", "t2i", "resolution")).toEqual(["1K", "2K", "4K", "8K"]);
    expect(optionValues("gemini-nano-banana-3-ext", "t2i", "resolution")).toEqual(["1K", "2K", "4K", "8K"]);
    expect(optionValues("gemini-nano-banana-3", "t2i", "size")).toContain("1:8");
    expect(optionValues("gemini-nano-banana-3-ext", "i2i", "aspect_ratio")).toEqual(optionValues("gemini-nano-banana-3", "t2i", "size"));
    const slot = official.modes.find((mode) => mode.id === "i2i")!.slots[0]!;
    expect(slot).toMatchObject({ kind: "image_ref", min: 1, max: 14, inputKey: "image_urls" });
    expect(ext.modes.find((mode) => mode.id === "i2i")!.slots[0]).toMatchObject({ max: 14, inputKey: "image_urls" });
  });
});

describe("HappyWan（APIMart）", () => {
  it("两档参数相同：比例是 aspect_ratio 且含 21:9，参考图 50 张，纯图参考钉两个标记", () => {
    for (const id of ["happywan", "happywan-prime"]) {
      const arch = getArchetypeById(id)!;
      expect(arch.modes.map((mode) => mode.id)).toEqual(["t2v", "first", "firstlast", "ref"]);
      expect(optionValues(id, "t2v", "aspect_ratio")).toEqual(["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);
      expect(optionValues(id, "t2v", "resolution")).toEqual(["480P", "720P", "1080P"]);
      expect(arch.modes[0]!.params.find((param) => param.key === "duration")).toMatchObject({ min: 2, max: 45, defaultValue: 5 });
      expect(arch.modes.find((mode) => mode.id === "first")!.params.some((param) => param.key === "aspect_ratio")).toBe(false);
      expect(arch.modes.find((mode) => mode.id === "first")!.fixedParams).toEqual({ generation_type: "frame" });
      expect(arch.modes.find((mode) => mode.id === "ref")!.fixedParams).toEqual({ generation_type: "reference", omni_reference_task_type: "reference" });
      expect(arch.modes.find((mode) => mode.id === "ref")!.slots.map((slot) => [slot.kind, slot.max])).toEqual([
        ["image_ref", 50],
        ["video_ref", 10],
        ["audio_ref", 10],
      ]);
      expect(arch.modes.some((mode) => mode.id === "edit" || mode.id === "extend")).toBe(false);
    }
  });
});

describe("MAGI-2（APIMart）", () => {
  it("文生六档比例，图生不收 21:9 且默认跟随首帧；时长 4–30；不声明清晰度", () => {
    const arch = getArchetypeById("magi-2")!;
    expect(arch.modes.map((mode) => mode.id)).toEqual(["t2v", "i2v"]);
    expect(optionValues("magi-2", "t2v", "aspect_ratio")).toEqual(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
    expect(optionValues("magi-2", "i2v", "aspect_ratio")).toEqual(["auto", "16:9", "9:16", "1:1", "4:3", "3:4"]);
    expect(optionValues("magi-2", "i2v", "aspect_ratio")).not.toContain("21:9");
    const duration = arch.modes[0]!.params.find((param) => param.key === "duration")!;
    expect(duration).toMatchObject({ min: 4, max: 30, defaultValue: 5 });
    for (const mode of arch.modes) expect(mode.params.some((param) => param.key === "resolution")).toBe(false);
    const i2v = arch.modes.find((mode) => mode.id === "i2v")!;
    expect(i2v.promptRequired).toBe(true);
    expect(i2v.slots.map((slot) => [slot.kind, slot.min, slot.max, slot.inputKey])).toEqual([
      ["first_frame", 1, 1, "first_frame_image"],
      ["last_frame", 0, 1, "last_frame_image"],
    ]);
    expect(i2v.params.find((param) => param.key === "generate_audio")!.defaultValue).toBe(true);
  });
});
