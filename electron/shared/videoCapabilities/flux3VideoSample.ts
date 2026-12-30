import { FLUX_3_VIDEO_ARCHETYPE } from "./museFluxVideo";
import { deriveSampleArchetype } from "./sampleMode";

const sample = deriveSampleArchetype(FLUX_3_VIDEO_ARCHETYPE, {
  id: "flux-3-video-sample",
  label: "FLUX 3 Video（样片模式）",
  identifierPatterns: ["flux-3-video-sample"],
  billedAs: { modelKey: FLUX_3_VIDEO_ARCHETYPE.id },
});

// 样片转正片是另一次按秒收费的请求。沿用参数面板已有的说明位。
export const FLUX_3_VIDEO_SAMPLE_ARCHETYPE = {
  ...sample,
  modes: sample.modes.map((mode) => ({
    ...mode,
    params: mode.params.map((param) => param.key === "duration"
      ? { ...param, note: "转正片按全价收费，不抵扣样片费。续拍按续拍单价计算。" }
      : param),
  })),
};
