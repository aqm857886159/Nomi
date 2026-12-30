import { describe, expect, it } from "vitest";
import { APIMART_IMAGE_MODELS } from "./apimartImages";
import { applyParamMap } from "./paramTranslate";

describe("Seedream 5.5：绕过控件的原始输入也守住 size / resolution", () => {
  const mappings = APIMART_IMAGE_MODELS.find((m) => m.modelKey === "seedream-5-5")!.mappings;
  const edit = mappings.find((m) => m.taskKind === "image_edit")!.create.paramMap;

  it("未知比例不能降级扣费，size 不能直接塞 4K", () => {
    for (const { create } of mappings) {
      for (const size of ["4K", " 4k "]) {
        expect(() => applyParamMap(create.paramMap, { size, resolution: "2K" })).toThrow();
      }
      for (const size of ["4:1", "4096x2160", "constructor"]) {
        expect(() => applyParamMap(create.paramMap, { size, resolution: "4K" })).toThrow();
      }
      const params = { size: "9:16", resolution: " 4k " };
      expect(applyParamMap(create.paramMap, params)).toEqual({ size: "2160x3840" });
      expect(params).toEqual({ size: "9:16", resolution: " 4k " });
    }
  });

  it("分层按开关隔开，拒绝非法分层档位，普通改图不吃残留 layer_size", () => {
    for (const layer_size of ["4K", "16:9", "3840x2160"]) {
      expect(() => applyParamMap(edit, { layer_decomposition: "true", layer_size })).toThrow();
    }
    const params = { size: "1:2", resolution: "4K", layer_size: "2K" };
    expect(applyParamMap(edit, params).size).toBe("2032x4064");
    const split = applyParamMap(edit, { ...params, layer_decomposition: true });
    expect(split).toMatchObject({ size: "2K", layer_decomposition: true });
    expect(split).not.toHaveProperty("resolution");
  });
});
