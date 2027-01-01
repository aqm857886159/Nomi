import { videoAspectDefaultPatch } from "./canvas/videoAspectSeed";
// 全目录普查：Agent 说的比例在每一个「档案 × 变体 × 供应商分层 × 模式」组合上会落到哪里。
//
// 数法（与验收线 V-1023 对齐，设计卡 docs/plan/2026-10-05-agent-aspect-ratio-semantic.md §1 ⑥）：
//   · 档案有变体 → 只数各个变体（不再额外数一份未特化的基础档案——那份等于默认变体，会重复）；没有变体 → 数档案本身；
//   · 供应商分层 = 通用层 + 这个档案任一模式声明过 vendorParams 的每个供应商（整份档案按该供应商特化，没声明的模式沿用通用参数）；
//   · 每个分层下的每个模式各算一个组合。
// 这些数是目录的事实，目录长了就会变：变的时候改这里的数，并在 PR 里说一句是哪个档案带来的。
import { describe, expect, it } from "vitest";

import { rescopeArchetypeVariant } from "./modelArchetypes";
import { specializeArchetypeForVendor } from "./modelArchetypes/entry";
import { MODEL_ARCHETYPES } from "./modelArchetypes/builtInCatalog";
import { aspectRatioControlKey, optionsAreAspectRatios, resolveAspectRatioChoice, sameAspectRatio } from "./aspectRatioValue";
import { isAspectRatioControl, toAspectSeedControl, type DynamicModelControl } from "../../src/workbench/generationCanvas/nodes/controls/parameterControlModel";

type Combo = { id: string; kind: string; controls: Array<{ key: string; options: Array<{ value: unknown; text?: string }>; defaultValue?: unknown }> };

function census(): Combo[] {
  const combos: Combo[] = [];
  for (const base of MODEL_ARCHETYPES) {
    const variants: Array<string | undefined> = base.variants?.length ? base.variants.map((variant) => variant.id) : [undefined];
    for (const variantId of variants) {
      const archetype = variantId ? rescopeArchetypeVariant(base, { variantId: variantId, modelId: undefined }) : base;
      const vendors = [null, ...new Set(archetype.modes.flatMap((mode) => Object.keys(mode.vendorParams ?? {})))];
      for (const vendor of vendors) {
        for (const mode of specializeArchetypeForVendor(archetype, vendor).modes) {
          combos.push({
            id: `${base.id}${variantId ? `@${variantId}` : ""}/${vendor ?? "*"}/${mode.id}`,
            kind: base.kind,
            controls: (mode.params ?? []).map((control) => ({
              key: control.key,
              options: (control.options ?? []).map((option) => ({ value: option.value, text: option.label })),
              defaultValue: control.defaultValue,
            })),
          });
        }
      }
    }
  }
  return combos;
}

const isPixelControl = (combo: Combo): boolean => combo.controls.some((control) =>
  control.options.some(({ value }) => typeof value === "string" && /^\d{3,}:\d{3,}$/.test(value)));

describe("全目录普查（档案 × 变体 × 供应商分层 × 模式）", () => {
  const combos = census();

  it("比例相等按约分比较，不改变像素档的原值", () => {
    expect(sameAspectRatio("1280:720", "16:9")).toBe(true);
    expect(sameAspectRatio("1.5:1", "3:2")).toBe(true);
    expect(sameAspectRatio("1280:720", "9:16")).toBe(false);
  });

  // 2026-11-07 +1：Gemini Omni 1.2 Flash Ext 按官方页补上首尾帧（有比例控件）。
  // 2026-11-07 +56 个组合（剩余 11 个图片与 14 个视频档案的各模式 × 供应商分层）：其中 44 个有比例控件、12 个没有（改图 / 图生里比例跟随输入图）。
  // 2026-10-06 +2：Topaz 图片放大、Recraft 清晰放大各一个 upscale 组合（放大没有比例控件，归进下面「没有比例选择」）。
  // 2026-11-12 文档对齐第一批：新增可灵 4.0 Flash / Seedream 5.5 两个档案与既有档案的新方式（共 +15 个组合，+9 个有比例控件，+6 个没有）。
  // 2026-11-15 −1 个有比例控件（组合数不变）：可灵 3.0 的 APIMart 图生，比例跟首 / 尾帧走，档案不再声明。
  // （Veo 3.1 三个变体 × 参考图 / 首尾帧的比例照官方页露出并发出，不在这次减数里。）
  // 2026-11-26 +6 个组合：Seedance 2.5 样片档案的六个方式（由 2.5 推出），文生 / 全能参考 2 个有比例控件，另 4 个没有。
  // 2026-11-26 +4 个组合、都没有比例控件：Seedream 5.5 / 5.0 Pro 的「图层分离」方式（各 × 供应商分层）——分离时官方不收比例
  // （发了回 400），拆出的层跟随输入图（设计卡 docs/plan/2026-11-26-layer-split.md ★6）。
  // 2026-12-10 +14 个组合：Nano Banana 3 / Ext 各文生+改图（4，都有比例），MAGI-2 文生+图生（2，都有比例），
  // HappyWan / Prime 各四个方式（8）：文生与全能参考有比例，首帧与首尾帧跟随画面、没有比例控件。
  // 2026-12-10 R5.1 +7 个组合：Nano Banana 3 / Ext 各增 upscale（2，均无比例控件）；MAGI-2 增 ref（1，有 6 档比例控件）；
  // HappyWan / Prime 各增 edit + extend（4，比例固定 adaptive、不声明比例控件）。总计 444+7=451，有比例 300+1=301，无比例 131+6=137。
  // 2026-12-15 Metaso PR2 +8 个组合：minimax-h3-metaso 四种方式（文生/首帧/首尾帧/多模态参考，4 个都有比例控件）、
  // minimax-h3-image-metaso 两种方式（文生图/改图，2 个都有比例控件）、minimax-h3-regeneration-metaso 两种方式（源任务/源视频，均无比例控件）。
  // 总计 451+8=459，有比例 301+6=307，无比例 137+2=139。
  // Metaso PR3 加 HappyWan 5 种和 Seedance 四款各 4 种，21 种都能选比例。
  // 2026-12-20 +8 个组合：可灵 4.5 Preview 文生 + 图生（2，文生有比例，图生比例跟首帧）；Seedance 2.6 照 2.5 的六个方式（6，文生 / 全能参考
  // 有比例，首帧 / 首尾帧 / 编辑 / 续写只能 adaptive、没有比例控件）。总计 480+8=488，有比例 328+3=331，无比例 139+5=144。
  // Seed Audio 1.5 的生成、分离和配音均无比例控件，组合总数和无比例数各加 3。
  // KIE 的 GPT Image 2、2.5 Flare 和 2.5 Sunburst 各增加文生图和改图两种分层，6 个组合都能选比例。
  // 2026-12-25：Suno v5.5/sfx-v5.5（共 4 个无比例组合）替换为 v6.1 / v6.1-wild / sfx-v6.1 / sfx-v6.1-wild（共 4 个无比例组合），总数净增 0；
  // Veo 3.1 按官方页用 allowedModeIds 收窄：quality 去掉 reference（×通用/runway = -2，含 1 像素档），
  // lite 去掉 reference 与 frame（×通用/runway = -4，含 2 像素档）。总计 497-6=491，有比例 337-6=331，无比例 147 不变，像素档 56-3=53。
  // 2026-12-27（U018–U023 渠道参数单源对齐）：补齐 vendorParams 分层（fal: seedream-5-pro / gpt-image-2 / seedance-2.5 / kling-3.0 / gemini-omni-1.1 / hitem3d，
  // kie: kling-3.0，minimax: minimax-h3-apimart），净增 +21 个组合（+16 有比例控件，+5 无比例控件，其中图层分离 +1 为 seedream-5-pro/fal/layers）。
  // 2026-12-27（自带配音停用，#2468）：nomi-audio 去掉停用的 gpt-4o-mini-tts（speech 模式）、拆出单模式 apimart-whisper（transcribe），
  // 净减 -1 个无比例组合（总计 512-1=511，有比例 347 不变，无比例 152-1=151）。
  // 2026-12-27（退役老型号与冗余档案，#469）：去掉 agnes-image（t2i/edit 2 个无比例组合）与 Suno v6 / v6-wild / sfx-v6 / sfx-v6-wild（4 个无比例组合），
  // 净减 -6 个无比例组合（总计 511-6=505，有比例 347 不变，无比例 151-6=145）。
  // 可灵 4.0 +3、Omni 1.2 两档 +4、Muse +8、FLUX 续拍 +1、FLUX 样片 +3。
  // 其中只有可灵续写和 Omni Ext 续写沿用原片比例，不提供比例控件。
  // 2026-12-30（APIMart 剩余 6 项参考图上限与 Hailuo 2.3 Fast 收口）：
  //   - MiniMax-Hailuo-2.3-Fast 仅支持 i2v（allowedModeIds: ["i2v"]）：去掉 hailuo-2.3/fast/t2v（-1 无比例）；
  //   - PixVerse V6 补齐多图融合 reference 模式（img_references 1–7 + size 比例）：+1 有比例；
  //   - Grok Imagine 2.0 Ext（grok-imagine-image-2/apimart/i2i）改接 APIMart size 7 档比例，不再借 Runway 像素 ratio（+1 共享比例判据，-1 像素档）。
  // MAGI-2.5 新增 3 个模式，均可选比例。
  // 2027-01-01：MiniMax H3/Runway 和 H3 Max/fal 各增加三格，共五格有比例、一格无比例。
  // Runway 移除 HappyHorse 参考和编辑、Veo 3.1 Fast 参考、Gemini Omni 1.1 参考及 Seedream 5 Pro 拆层；fal 移除 Seedream 5 Pro 拆层。
  // 移除项中三格有比例、两格为像素档。另有 Wan 3.0/Runway 首帧和首尾帧（两变体共四格）由像素档改为随首帧的清晰度档。
  it("总数与「有比例控件」的数和验收线对得上：527 个组合，按共享判据 371 个有比例控件", () => {
    expect(combos).toHaveLength(527);
    expect(combos.filter((combo) => combo.controls.some((control) => optionsAreAspectRatios(control.options)))).toHaveLength(371);
  });

  it("宿主翻译多认 8 个（Runway 上带「自动 + 分辨率档」的 Wan 3.0 / Seedream 5 Pro / Grok Imagine 图像），148 个没有比例选择，没有一个组合有两个比例控件", () => {
    const outcomes = combos.map((combo) => resolveAspectRatioChoice("16:9", combo.controls));
    expect(outcomes.filter((outcome) => !outcome.ok && outcome.reason === "no_ratio_control")).toHaveLength(148);
    for (const id of ["kling-v4/*/extend", "gemini-omni-1.2-flash-ext/*/extend"]) {
      expect(outcomes[combos.findIndex((combo) => combo.id === id)], id).toMatchObject({ ok: false, reason: "no_ratio_control" });
    }
    expect(combos.filter((combo) => combo.id.includes("layers") && !combo.controls.some((control) => optionsAreAspectRatios(control.options)))).toHaveLength(3);
    expect(outcomes.filter((outcome) => !outcome.ok && outcome.reason === "ambiguous")).toHaveLength(0);
  });

  it("像素档的 46 个组合，说 16:9 / 9:16 全部直接对上（不再拒、不再列一串像素值）", () => {
    const pixel = combos.filter(isPixelControl);
    expect(pixel).toHaveLength(46);
    for (const requested of ["16:9", "9:16"]) {
      const misses = pixel.filter((combo) => !resolveAspectRatioChoice(requested, combo.controls).ok).map((combo) => combo.id);
      expect(misses, `${requested} 在这些像素档组合上没对上`).toEqual([]);
    }
  });

  it("每个有比例控件的组合：说的比例要么落进它自己的选项，要么拒——落下的值一定是那个控件的选项之一", () => {
    for (const combo of combos) {
      for (const requested of ["16:9", "9:16", "1:1", "4:3", "21:9", "auto"]) {
        const outcome = resolveAspectRatioChoice(requested, combo.controls);
        if (!outcome.ok) continue;
        const control = combo.controls.find((candidate) => candidate.key === outcome.key)!;
        expect(control.options.map(({ value }) => value), `${combo.id} ${requested}`).toContain(outcome.value);
      }
    }
  });

  it("视频比例控件的 16:9 / 9:16 档都能被默认派生选中，非比例控件永不冒充比例", () => {
    const videoCombos = combos.filter((combo) => combo.kind === "video");
    for (const combo of videoCombos) {
      for (const control of combo.controls) {
        const dynamic = { ...control, options: control.options.map(({ value, text }) => ({ value: value as string | number, label: text ?? String(value) })), binding: 'parameter' } as unknown as DynamicModelControl;
        const hasLandscape = control.options.some(({ value, text }) => sameAspectRatio(value, "16:9") || sameAspectRatio(text, "16:9"));
        const hasPortrait = control.options.some(({ value, text }) => sameAspectRatio(value, "9:16") || sameAspectRatio(text, "9:16"));
        if (isAspectRatioControl(dynamic)) {
          if (hasLandscape) expect(videoAspectDefaultPatch([toAspectSeedControl(dynamic)], { otherRatios: [] }), combo.id).not.toEqual({});
          if (hasPortrait) expect(videoAspectDefaultPatch([toAspectSeedControl(dynamic)], { otherRatios: [9 / 16] }), combo.id).not.toEqual({});
        } else {
          expect(videoAspectDefaultPatch([toAspectSeedControl(dynamic)], { otherRatios: [] }), `${combo.id}:${control.key}`).toEqual({});
          expect(videoAspectDefaultPatch([toAspectSeedControl(dynamic)], { otherRatios: [9 / 16] }), `${combo.id}:${control.key}`).toEqual({});
        }
      }
    }
  });
  // 官网「画幅」导出（scripts/site/export-site-data.mts）用的就是 aspectRatioControlKey，不按键名：
  // 2.6 的比例控件叫 size，以前按键名导出得到空数组。这里钉两件事——
  //  ① aspect_ratio 有画幅选项就导出；只提供随首帧的清晰度档时没有画幅可导出；
  //  ② 2.6 的比例控件（size）被判据认出，且是官方那 15 档 + auto。
  it("官网画幅导出识别 aspect_ratio 和 GPT Image 2.6 的 size，略过随首帧的清晰度档", () => {
    const resolutionOnly = [];
    for (const combo of combos) {
      const control = combo.controls.find((item) => item.key === "aspect_ratio" && item.options.length > 0);
      if (!control) continue;
      const values = control.options.map(({ value }) => value);
      const key = aspectRatioControlKey(combo.controls);
      if (values.every((value) => typeof value === "string" && /^auto_\d+p$/.test(value))) {
        expect(values, combo.id).toEqual(["auto_480p", "auto_720p", "auto_1080p"]);
        expect(key, combo.id).toBeUndefined();
        resolutionOnly.push(combo.id);
      } else {
        expect(key, combo.id).toBe("aspect_ratio");
      }
    }
    expect(resolutionOnly.sort()).toEqual([
      "wan-3.0@prime/runway/first", "wan-3.0@prime/runway/firstlast",
      "wan-3.0@standard/runway/first", "wan-3.0@standard/runway/firstlast",
    ]);
    const gpt26 = combos.filter((combo) => combo.id.startsWith("gpt-image-2.6-flare/"));
    expect(gpt26.length).toBeGreaterThan(0);
    for (const combo of gpt26) {
      const key = aspectRatioControlKey(combo.controls);
      expect(key, combo.id).toBe("size");
      const options = combo.controls.find((control) => control.key === key)!.options.map(({ value }) => value);
      expect(options, combo.id).toEqual(["auto", "1:1", "3:2", "2:3", "4:3", "3:4", "5:4", "4:5", "16:9", "9:16", "2:1", "1:2", "21:9", "9:21", "3:1", "1:3"]);
    }
  });
});
