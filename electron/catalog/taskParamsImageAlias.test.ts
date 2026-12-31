import { describe, expect, it } from "vitest";

import { MINIMAX_H3_OFFICIAL_CREATE } from "./minimaxOfficial";
import { taskTemplateParams } from "./taskParams";

const PICTURE = "https://assets.example.com/ref/only.png";
/** 画布在「全能参考」里放一张图时发来的那两份：有序参考列表 + 按当前方式落好槽的投影。 */
const asReference = { referenceImages: [PICTURE], archetypeInput: { reference_image_urls: [PICTURE] } };
const imageAlias = (body: unknown, extras: Record<string, unknown>) =>
  taskTemplateParams(
    { kind: "image_to_video", prompt: "一个镜头", extras },
    { vendorKey: "minimax", modelKey: "MiniMax-H3", operation: { body } as never },
  ).image_url;

describe("单图聚合位 image_url", () => {
  // MiniMax H3 官方直连：参考生视频放一张图，原来同时造出首帧和参考 → 在本机被「首尾帧与多模态参考不能同时使用」拒掉。
  it("这张图已经按参考图进请求体 → 不再当首帧另发", () => {
    expect(imageAlias(MINIMAX_H3_OFFICIAL_CREATE.body, asReference)).toBeUndefined();
  });

  it("请求体读不到参考图键的渠道照旧靠它过图；明说是首帧的照旧", () => {
    expect(imageAlias({ image: "{{request.params.image_url}}" }, asReference)).toBe(PICTURE);
    expect(imageAlias(MINIMAX_H3_OFFICIAL_CREATE.body, { firstFrameUrl: PICTURE, referenceImages: [PICTURE] })).toBe(PICTURE);
  });
});
