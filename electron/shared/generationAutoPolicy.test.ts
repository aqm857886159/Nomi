import { describe, expect, it } from "vitest";
import { CANONICAL_MODEL_IDS } from "./modelCanonicalIds";
import { resolveModelArchetype } from "./modelArchetypes";
import {
  STARTER_SHORT_MAX_SECONDS, needsLongClip, pickStarterVideoModels, starterResolutionInMeta, starterVideoModelFor, starterVideoResolutionOf,
} from "./generationAutoPolicy";

const APIMART_20 = { modelKey: "doubao-seedance-2.0", vendorKey: "apimart" };
const APIMART_25 = { modelKey: "doubao-seedance-2.5", vendorKey: "apimart" };
const KIE_20 = { modelKey: "bytedance/seedance-2", vendorKey: "kie" };
const KLING = { modelKey: "kling-v3", vendorKey: "apimart" };

describe("新装的人「自动」出视频用哪个", () => {
  it("只有新装的、又没手选过视频模型的人才有那一档", () => {
    expect(starterVideoResolutionOf({ schemaVersion: 2, byKind: {} })).toBeNull();
    expect(starterVideoResolutionOf({ schemaVersion: 2, byKind: {}, starterVideoResolution: "720p" })).toBe("720p");
    expect(starterVideoResolutionOf({ schemaVersion: 2, byKind: { video: KLING }, starterVideoResolution: "720p" })).toBeNull();
    expect(starterVideoResolutionOf({ schemaVersion: 2, byKind: { image: KLING }, starterVideoResolution: "480p" })).toBe("480p");
  });

  it("15 秒是这几家的便宜那个自己写的上限：档案改了上限，这里就红", () => {
    const longest = Object.entries(CANONICAL_MODEL_IDS).flatMap(([modelKey, identity]) => {
      if (identity !== "seedance 2.0" && identity !== "seedance 2.0 mini") return [];
      const variantId = identity === "seedance 2.0" ? "mini" : undefined;
      return ["apimart", "kie", "volcengine", "metaso"].flatMap((vendorKey) => {
        const archetype = resolveModelArchetype({ modelKey, vendorKey }, { variant: { variantId, modelId: modelKey } });
        if (!archetype || (variantId && !archetype.variants?.some((variant) => variant.id === variantId))) return [];
        const duration = archetype.modes.find((mode) => mode.id === archetype.defaultModeId)?.params.find((param) => param.key === "duration");
        const most = duration?.max ?? Math.max(...(duration?.options ?? []).map((option) => Number.parseInt(String(option.value), 10)).filter(Number.isFinite));
        return Number.isFinite(most) ? [most] : [];
      });
    });
    expect(longest.length).toBeGreaterThan(0);
    expect(new Set(longest)).toEqual(new Set([STARTER_SHORT_MAX_SECONDS]));
  });

  it("先走哪家由供应商顺序定；最近老失败的那家往后排", () => {
    const rows = [KIE_20, APIMART_20, APIMART_25];
    expect(pickStarterVideoModels(rows, ["apimart", "kie"])?.short.row).toBe(APIMART_20);
    expect(pickStarterVideoModels(rows, ["kie", "apimart"])?.short).toEqual({ row: KIE_20, variantId: "mini" });
    expect(pickStarterVideoModels(rows, ["kie", "apimart"], (row) => row === KIE_20)?.short.row).toBe(APIMART_20);
  });

  it("没有便宜那个：整个不走便宜档，不拿贵的那个顶；没有出长镜头的那个：只有长的那条照旧", () => {
    expect(pickStarterVideoModels([APIMART_25, KLING], [])).toBeNull();
    const only = pickStarterVideoModels([APIMART_20], [])!;
    expect(starterVideoModelFor(only, { duration: 5 })?.row).toBe(APIMART_20);
    expect(starterVideoModelFor(only, { duration: 20 })).toBeNull();
  });

  it("正好 15 秒还是短的；没写时长按短的算", () => {
    expect([undefined, 5, 15, "15s", 16, 20].map((duration) => needsLongClip({ duration }))).toEqual([false, false, false, false, true, true]);
  });
});

describe("这个节点归不归卡上那两格管", () => {
  const auto = { modelAuto: true, duration: 5, resolution: "480p", archetype: { id: "seedance-2-apimart", modeId: "t2v", variantId: "mini" } };

  it("没人点过名、用的就是该用的那一个：归它管，答此刻停在哪一格", () => {
    expect(starterResolutionInMeta(auto, APIMART_20)).toBe("480p");
    expect(starterResolutionInMeta({ ...auto, resolution: "720p" }, APIMART_20)).toBe("720p");
    expect(starterResolutionInMeta({ modelAuto: true, duration: 20, resolution: "480p" }, APIMART_25)).toBe("480p");
  });

  it.each([
    ["他自己挑过型号", { ...auto, modelAuto: false }, APIMART_20],
    ["老项目，没有这个标记", { duration: 5, resolution: "480p", archetype: auto.archetype }, APIMART_20],
    ["他把清晰度调到两格以外", { ...auto, resolution: "1080p" }, APIMART_20],
    ["他换了同一个型号的别的档", { ...auto, archetype: { ...auto.archetype, variantId: "fast" } }, APIMART_20],
    ["时长和型号对不上", { ...auto, duration: 20 }, APIMART_20],
    ["根本不是这两个型号", auto, KLING],
    ["样片那一行只出一档", { modelAuto: true, duration: 20, resolution: "480p" }, { modelKey: "doubao-seedance-2.5-sample", vendorKey: "apimart" }],
  ])("%s：不归它管", (_why, meta, model) => {
    expect(starterResolutionInMeta(meta, model)).toBeNull();
  });
});
