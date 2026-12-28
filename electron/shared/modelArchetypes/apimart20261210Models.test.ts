import { describe, expect, it } from "vitest";
import { getArchetypeById } from "./builtInCatalog";

// Nano Banana 3 / MAGI-2 / HappyWan 的契约锁。数字出自 2026-12-10 的 APIMart 官方页，R5.1 能力补齐后同步更新。

const optionValues = (archetypeId: string, modeId: string, key: string) => {
  const mode = getArchetypeById(archetypeId)!.modes.find((item) => item.id === modeId)!;
  return mode.params.find((param) => param.key === key)!.options.map((option) => String(option.value));
};

describe("Nano Banana 3（APIMart）", () => {
  it("官方通道用 size + n/mask_url，Ext 用 aspect_ratio + image_search，两边均有 8K 与 upscale", () => {
    const official = getArchetypeById("gemini-nano-banana-3")!;
    const ext = getArchetypeById("gemini-nano-banana-3-ext")!;
    expect(official.modes.map((mode) => mode.id)).toEqual(["t2i", "i2i", "upscale"]);
    expect(ext.modes.map((mode) => mode.id)).toEqual(["t2i", "i2i", "upscale"]);

    expect(official.modes[0]!.params.map((param) => param.key)).toEqual([
      "size", "resolution", "n", "background", "output_format", "thinking_level", "google_search", "google_image_search", "nsfw_check",
    ]);
    expect(official.modes[1]!.params.map((param) => param.key)).toContain("media_resolution");
    expect(official.regionEdit).toMatchObject({ key: "mask_url", paint: "white" });

    expect(ext.modes[0]!.params.map((param) => param.key)).toEqual([
      "aspect_ratio", "resolution", "background", "output_format", "thinking_level", "google_search", "image_search", "nsfw_check",
    ]);
    expect(ext.modes[1]!.params.map((param) => param.key)).toContain("media_resolution");
    expect(ext.regionEdit).toBeUndefined();

    expect(optionValues("gemini-nano-banana-3", "t2i", "resolution")).toEqual(["1K", "2K", "4K", "8K"]);
    expect(optionValues("gemini-nano-banana-3-ext", "t2i", "resolution")).toEqual(["1K", "2K", "4K", "8K"]);
    expect(optionValues("gemini-nano-banana-3", "t2i", "size")).toContain("1:8");
    expect(optionValues("gemini-nano-banana-3-ext", "i2i", "aspect_ratio")).toEqual(optionValues("gemini-nano-banana-3", "t2i", "size"));

    const offUpscale = official.modes.find((mode) => mode.id === "upscale")!;
    const extUpscale = ext.modes.find((mode) => mode.id === "upscale")!;
    expect(offUpscale.fixedParams).toEqual({ task: "upscale" });
    expect(extUpscale.fixedParams).toEqual({ generation_type: "upscale" });
    expect(optionValues("gemini-nano-banana-3", "upscale", "resolution")).toEqual(["2K", "4K", "8K"]);
    expect(optionValues("gemini-nano-banana-3-ext", "upscale", "resolution")).toEqual(["2K", "4K", "8K"]);
    expect(offUpscale.params.some((param) => param.key === "n" || param.key === "size" || param.key === "media_resolution")).toBe(false);
    expect(extUpscale.params.some((param) => param.key === "aspect_ratio" || param.key === "media_resolution" || param.key === "image_search")).toBe(false);

    const slot = official.modes.find((mode) => mode.id === "i2i")!.slots[0]!;
    expect(slot).toMatchObject({ kind: "image_ref", min: 1, max: 14, inputKey: "image_urls" });
    expect(ext.modes.find((mode) => mode.id === "i2i")!.slots[0]).toMatchObject({ max: 14, inputKey: "image_urls" });
  });
});

describe("HappyWan（APIMart）", () => {
  it("两档参数相同：六种方式含 edit/extend、return_last_frame/nsfw_check，不暴露被禁的 seed", () => {
    for (const id of ["happywan", "happywan-prime"]) {
      const arch = getArchetypeById(id)!;
      expect(arch.modes.map((mode) => mode.id)).toEqual(["t2v", "first", "firstlast", "ref", "edit", "extend"]);
      expect(optionValues(id, "t2v", "aspect_ratio")).toEqual(["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"]);
      // 2026-12-25 核官方页：仅 happywan-prime 支持 4K 与 dynamic_range（SDR / HDR，HDR 须配 4K）。
      expect(optionValues(id, "t2v", "resolution")).toEqual(
        id === "happywan-prime" ? ["480P", "720P", "1080P", "4K"] : ["480P", "720P", "1080P"],
      );
      if (id === "happywan-prime") {
        expect(optionValues(id, "t2v", "dynamic_range")).toEqual(["sdr", "hdr"]);
      } else {
        expect(arch.modes[0]!.params.some((param) => param.key === "dynamic_range")).toBe(false);
      }
      expect(arch.modes[0]!.params.find((param) => param.key === "duration")).toMatchObject({ min: 2, max: 45, defaultValue: 5 });
      expect(arch.modes.find((mode) => mode.id === "first")!.params.some((param) => param.key === "aspect_ratio")).toBe(false);
      expect(arch.modes.find((mode) => mode.id === "first")!.fixedParams).toEqual({ generation_type: "frame" });
      expect(arch.modes.find((mode) => mode.id === "ref")!.fixedParams).toEqual({ generation_type: "reference", omni_reference_task_type: "reference" });
      expect(arch.modes.find((mode) => mode.id === "ref")!.slots.map((slot) => [slot.kind, slot.max])).toEqual([
        ["image_ref", 50],
        ["video_ref", 10],
        ["audio_ref", 10],
      ]);
      const edit = arch.modes.find((mode) => mode.id === "edit")!;
      expect(edit.fixedParams).toEqual({ omni_reference_task_type: "edit", aspect_ratio: "adaptive" });
      expect(edit.params.some((param) => param.key === "duration" || param.key === "aspect_ratio")).toBe(false);
      expect(edit.slots.map((slot) => [slot.kind, slot.min, slot.max, slot.inputKey])).toEqual([["video_ref", 1, 10, "video_urls"]]);
      const extend = arch.modes.find((mode) => mode.id === "extend")!;
      expect(extend.fixedParams).toEqual({ omni_reference_task_type: "extend", aspect_ratio: "adaptive" });
      expect(extend.params.find((param) => param.key === "duration")).toMatchObject({ min: 2, max: 45, defaultValue: 5 });
      expect(extend.slots.map((slot) => [slot.kind, slot.min, slot.max, slot.inputKey])).toEqual([["video_ref", 1, 10, "video_urls"]]);
      for (const mode of arch.modes) {
        expect(mode.params.some((param) => param.key === "return_last_frame")).toBe(true);
        expect(mode.params.some((param) => param.key === "nsfw_check")).toBe(true);
        expect(mode.params.some((param) => param.key === "seed")).toBe(false);
      }
    }
  });
});

describe("MAGI-2（APIMart）", () => {
  it("三种方式含全能参考；文生/参考六档比例、图生五档加 auto；enhance_prompt 默认省略、带 seed 与 nsfw_check", () => {
    const arch = getArchetypeById("magi-2")!;
    expect(arch.modes.map((mode) => mode.id)).toEqual(["t2v", "i2v", "ref"]);
    expect(optionValues("magi-2", "t2v", "aspect_ratio")).toEqual(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
    expect(optionValues("magi-2", "ref", "aspect_ratio")).toEqual(["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"]);
    expect(optionValues("magi-2", "i2v", "aspect_ratio")).toEqual(["auto", "16:9", "9:16", "1:1", "4:3", "3:4"]);
    expect(optionValues("magi-2", "i2v", "aspect_ratio")).not.toContain("21:9");
    const duration = arch.modes[0]!.params.find((param) => param.key === "duration")!;
    expect(duration).toMatchObject({ min: 4, max: 30, defaultValue: 5 });
    for (const mode of arch.modes) {
      expect(mode.params.some((param) => param.key === "resolution")).toBe(false);
      expect(mode.params.find((param) => param.key === "enhance_prompt")?.defaultValue).toBe("auto");
      expect(mode.params.find((param) => param.key === "seed")).toMatchObject({ min: 0, max: 2147483647 });
      expect(mode.params.find((param) => param.key === "nsfw_check")?.defaultValue).toBe(false);
    }
    const i2v = arch.modes.find((mode) => mode.id === "i2v")!;
    expect(i2v.promptRequired).toBe(true);
    expect(i2v.slots.map((slot) => [slot.kind, slot.min, slot.max, slot.inputKey])).toEqual([
      ["first_frame", 1, 1, "first_frame_image"],
      ["last_frame", 0, 1, "last_frame_image"],
    ]);
    expect(i2v.params.find((param) => param.key === "generate_audio")!.defaultValue).toBe(true);
    const ref = arch.modes.find((mode) => mode.id === "ref")!;
    expect(ref.fixedParams).toEqual({ omni_reference_task_type: "reference" });
    expect(ref.slots.map((slot) => [slot.kind, slot.max, slot.inputKey])).toEqual([
      ["image_ref", 10, "image_urls"],
      ["video_ref", 5, "video_urls"],
      ["audio_ref", 5, "audio_urls"],
    ]);
  });
});
