// 别人那条片子切出来的画面和音轨：看和听可以，拿去出图、出片、配音不行。照任务种类表逐种查，新增一种自动进来。
import { describe, expect, it } from "vitest";
import { localAssetUrl } from "../assets/assetPaths";
import { PROFILE_KINDS } from "../catalog/types";
import { assertNoReferenceResidueBeforeSend } from "./referenceResidueGuard";

const LOOKS_OR_LISTENS = ["chat", "prompt_refine", "image_to_prompt", "transcribe"];
const FRAME = localAssetUrl("项目 1", ".nomi/cache/film-frames/0123456789abcdef-0123456789abcdef.jpg");
const TRACK = localAssetUrl("项目 1", ".nomi/cache/audio-track/0123456789abcdef-0123456789abcdef.mp3");
const send = (kind: (typeof PROFILE_KINDS)[number], extras: Record<string, unknown>) => () => assertNoReferenceResidueBeforeSend(extras, "m/-", kind);

describe.each([...PROFILE_KINDS])("%s", (kind) => {
  // 放在哪个键里都一样：参考图数组、首帧、自定义脚本的参数、嵌在里层的。
  const carriers = [{ referenceImages: [FRAME] }, { firstFrameUrl: FRAME }, { params: { voice: { sample: TRACK } } }];
  it(LOOKS_OR_LISTENS.includes(kind) ? "照常拿去看、听" : "发出去之前就停下，告诉他怎么拿到自己的那一帧", () => {
    for (const extras of carriers) {
      if (LOOKS_OR_LISTENS.includes(kind)) expect(send(kind, extras)()).toBe(extras);
      else expect(send(kind, extras)).toThrow(/NOMI_ERR::asset-invalid::.*截帧/);
    }
  });

  it("他自己的素材照发，包括他亲手截的那一帧", () => {
    const own = { referenceImages: [localAssetUrl("项目 1", "assets/generated/frame-at-3s-1a2b3c4d.png"), "https://assets.example.com/a.png"] };
    expect(send(kind, own)()).toBe(own);
  });
});
