// 铁律 ⑩「说的 = 摆的」：分镜 / 文稿方案里说的比例，落到画布节点上就是它（2026-10-05，
// 设计卡 docs/plan/2026-10-05-storyboard-ratio-and-merge.md）。
//
// 三张表：
//   ① 落画布：整片 / 行级比例（分镜的比例槽 `aspect_ratio`）× 模型 → 节点上真正会发出去的那个键与值；
//   ② 每一行的画面框和那句话：有这一档就照说的画，没有就画会出来的那个、说一句（以前只在表头数有几镜）；
//   ③ 文稿方案改一镜：只改点名的参数，null 删键，比例收进比例槽；起草时宿主翻好的真实比例键也收进比例槽。
// 用的是真档案，不手写参数表：这一族缺陷的根就在「各家键名不一样」。
import { MantineProvider } from "@mantine/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildAgentModelEntries } from "./availableModels";
import { buildModelEntryIndex, buildPlannedNodeMeta } from "../../../../electron/shared/canvas/plannedNodeMeta";
import type { ModelOption } from "../../../config/models";
import { effectiveShotAspect } from "../../../../electron/shared/storyboard/storyboardShotScope";
import { patchStoryboardSubject, storyboardSubjectFromCandidate } from "../../../../electron/shared/storyboard/storyboardSubjectAdapter";
import type { PlanShot, StoryboardPlan } from "../../../../electron/shared/storyboard/storyboardPlan";
import type { PlanCandidate } from "../../../../electron/capabilityCore/executionContract";
import { projectShotNode } from "../../creation/storyboard/exec/storyboardProjection";
import { deriveShotRowExec } from "../../creation/storyboard/exec/storyboardRowStatus";
import { frameMediaBox } from "../../creation/storyboard/shotRow/shotFrameGeometry";
import { resolveShotArchetypeMode } from "../../creation/storyboard/shotRow/shotRowModel";
import { storyboardSentAspect } from "../../creation/storyboard/shotRow/storyboardComposerModel";
import StoryboardShotRow from "../../creation/storyboard/shotRow/StoryboardShotRow";
import i18n from "../../../i18n";
import type { GenerationCanvasNode } from "../model/generationCanvasTypes";

type Model = { label: string; value: string; vendor: string; archetypeId: string; kind: "image" | "video"; modeId?: string };
const MODELS = {
  zImage: { label: "Z-Image Turbo", value: "z-image-turbo", vendor: "apimart", archetypeId: "z-image-turbo", kind: "image" },
  nanoBananaKie: { label: "Nano Banana 2 (kie)", value: "nano-banana-2", vendor: "kie", archetypeId: "nano-banana-2", kind: "image" },
  nanoBananaApimart: { label: "Nano Banana 2.1 Ext (apimart)", value: "gemini-nano-banana-2.1-ext", vendor: "apimart", archetypeId: "gemini-nano-banana-2.1-ext", kind: "image" },
  agnes21: { label: "Agnes 2.1", value: "agnes-image-2.1-flash", vendor: "agnes", archetypeId: "agnes-image-2.1", kind: "image" },
  veoRunway: { label: "Veo 3.1 (Runway)", value: "veo3.1_fast", vendor: "runway", archetypeId: "veo-3.1", kind: "video", modeId: "t2v" },
  klingImageMode: { label: "可灵 3.0 图生视频", value: "kling-v3.0-pro", vendor: "runninghub", archetypeId: "rh-kling-3.0", kind: "video", modeId: "image" },
  codexText: { label: "Codex 出图", value: "codex-imagegen", vendor: "codex", archetypeId: "codex-imagegen", kind: "image", modeId: "t2i" },
} satisfies Record<string, Model>;

const OPTIONS = Object.values(MODELS).map((model) => ({
  value: model.value, label: model.label, vendor: model.vendor, kind: model.kind, meta: { archetypeId: model.archetypeId },
}) as ModelOption);
const index = buildModelEntryIndex(buildAgentModelEntries(OPTIONS));

const land = (model: Model, params: Record<string, unknown>) =>
  buildPlannedNodeMeta({ modelKey: model.value, vendor: model.vendor, ...(model.modeId ? { modeId: model.modeId } : {}), params }, index)!;

describe("① 落画布：说的比例 = 节点上会发出去的那个键与值", () => {
  // [模型, 说的, 期望落在哪个键, 期望的值]；undefined = 这个模式没有这一档，诚实缺席（不发一个供应商不认的键）。
  const MATRIX: Array<[keyof typeof MODELS, string, string, unknown]> = [
    ["zImage", "16:9", "size", "16:9"],
    ["zImage", "9:16", "size", "9:16"],
    ["nanoBananaKie", "1:1", "aspect_ratio", "1:1"],
    ["nanoBananaKie", "auto", "aspect_ratio", "auto"],
    ["nanoBananaApimart", "16:9", "size", "16:9"],
    ["agnes21", "21:9", "ratio", "21:9"],
    ["veoRunway", "16:9", "aspect_ratio", "1280:720"],
    ["veoRunway", "9:16", "aspect_ratio", "720:1280"],
  ];
  for (const [name, said, key, value] of MATRIX) {
    it(`${MODELS[name].label} · 说 ${said} → ${key}=${String(value)}`, () => {
      const meta = land(MODELS[name], { aspect_ratio: said });
      expect(meta[key]).toBe(value);
      if (key !== "aspect_ratio") expect(meta).not.toHaveProperty("aspect_ratio");
    });
  }

  it("模型面的语义键 aspectRatio 同样认", () => {
    expect(land(MODELS.zImage, { aspectRatio: "4:3" })).toMatchObject({ size: "4:3" });
  });

  it("这个模式没有这一档：用同方向最接近的（Z-Image 没有 21:9 → 16:9）；没有画幅可选（可灵图生视频）→ 不带比例键", () => {
    expect(land(MODELS.zImage, { aspect_ratio: "21:9" }).size).toBe("16:9");
    const kling = land(MODELS.klingImageMode, { aspect_ratio: "16:9" });
    expect(kling).not.toHaveProperty("aspect_ratio");
    expect(kling).not.toHaveProperty("aspectRatio");
  });
});

describe("①b 改整片画幅写回已落地的节点（模型没换那条路）：同样翻成节点模式的真实键", () => {
  it("Z-Image 节点：整片改成 16:9 → 节点 size=16:9，不多出一个它不认的 aspect_ratio", () => {
    const target: PlanShot = { index: 1, durationSec: 0, anchorIds: [], prompt: "海边日出", shotKind: "image", shotId: "s1", modelKey: "z-image-turbo", modelVendor: "apimart" };
    const node = { id: "n1", kind: "image", title: "", position: { x: 0, y: 0 }, prompt: "海边日出",
      meta: { modelKey: "z-image-turbo", modelVendor: "apimart", archetype: { id: "z-image-turbo", modeId: "t2i" }, size: "1:1" } } as unknown as GenerationCanvasNode;
    const patch = projectShotNode({ title: "t", anchors: [], shots: [target], aspectRatio: "16:9" }, target, node, "shot", index, []);
    expect(patch.meta).toMatchObject({ size: "16:9" });
    expect(patch.meta).not.toHaveProperty("aspect_ratio");
  });
});

const shot = (overrides: Partial<PlanShot>): PlanShot => ({ index: 1, durationSec: 0, anchorIds: [], prompt: "海边日出", shotKind: "image", ...overrides });
const plan = (shots: PlanShot[], aspectRatio?: string): StoryboardPlan => ({ title: "t", anchors: [], shots, ...(aspectRatio ? { aspectRatio } : {}) });

describe("② 每一行画的、说的 = 会出来的", () => {
  // [模型, 说的, 会出来的]；null = 由模型自己定，说不准。
  const MATRIX: Array<[keyof typeof MODELS, string, string | null]> = [
    ["zImage", "16:9", "16:9"],         // 以前：比例键叫 size → 报「不支持」，落画布时被丢
    ["agnes21", "16:9", "16:9"],
    ["veoRunway", "16:9", "16:9"],      // 像素档按比例对上
    ["zImage", "21:9", "16:9"],         // 同方向最接近的
    ["veoRunway", "1:1", "16:9"],       // 没有方的：发的是默认那一档
    ["klingImageMode", "9:16", "9:16"], // 跟着首帧图走，首帧图本来就按这一镜的画幅出
    ["codexText", "9:16", null],        // 没有画幅可选，也没有图可跟
  ];
  for (const [name, said, sent] of MATRIX) {
    it(`${MODELS[name].label} · 说 ${said} → ${sent ?? "说不准"}`, () => {
      const model: Model = MODELS[name];
      const row = shot({ modelKey: model.value, modelVendor: model.vendor, modeId: model.modeId });
      const option = OPTIONS.find((candidate) => candidate.value === model.value)!;
      const mode = resolveShotArchetypeMode(option, row)!.mode;
      expect(storyboardSentAspect(said, row, option, mode)).toBe(sent);
    });
  }

  it("整片说方图、这一镜的模型没有：左边的框、角上的字、那句话说的都是会出来的那个", async () => {
    await i18n.changeLanguage("zh-CN");
    const row = shot({ shotId: "s1", shotKind: undefined, durationSec: 8, modelKey: MODELS.veoRunway.value, modelVendor: MODELS.veoRunway.vendor, modeId: "t2v" });
    const film = plan([row], "1:1");
    const html = renderToStaticMarkup(createElement(MantineProvider, { env: "test" }, createElement(StoryboardShotRow, {
      shot: row, promptSource: { id: "s1", subscribe: () => () => undefined, getSnapshot: () => row.prompt }, anchors: [], modelOptions: OPTIONS,
      exec: deriveShotRowExec({ plan: film, shot: row, designId: "d", nodes: [], mode: null }),
      aspect: effectiveShotAspect(film, row), frameBox: frameMediaBox("1:1"), onChangeAspect: () => {}, onUpdate: () => null, onRemove: () => {}, onGenerate: () => {},
    } as never)));
    expect(html).toContain("这个模型没有 1:1，会出 16:9");
    expect(html).toContain('data-storyboard-aspect-tag="16:9"');
  });
});

describe("③ 文稿方案改一镜：只改点名的，null 删键，比例收进比例槽", () => {
  const stored = shot({ shotId: "s1", modelKey: MODELS.nanoBananaKie.value, modelVendor: "kie", params: { aspect_ratio: "16:9", resolution: "4K" } });
  const revise = (parameters: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    patchStoryboardSubject(plan([stored]), "s1", { parameters, ...extra }) as PlanShot;

  it("说「改竖屏」：比例变，清晰度 4K 留着（以前整份替换，4K 掉回默认）", () => {
    expect(revise({ aspectRatio: "9:16" }).params).toEqual({ aspect_ratio: "9:16", resolution: "4K" });
  });

  it("说「清晰度改 1K」：比例留着", () => {
    expect(revise({ resolution: "1K" }).params).toEqual({ aspect_ratio: "16:9", resolution: "1K" });
  });

  it.each([
    ["镜头标题", "s1", { title: "雨夜" }, "title"],
    ["表上没有的字段", "s1", { mood: "冷" }, "mood"],
    ["这一行上没有的字段", "s1", { storyboard: { staticFeatures: "左眉有痣" } }, "staticFeatures"],
    ["没点模型只点档位", "s2", { variantId: "mini" }, "variantId"],
    ["参考卡要视频", "a1", { taskKind: "text_to_video" }, "taskKind"],
    ["参考卡要秒数", "a1", { parameters: { duration: 5 } }, "duration"],
  ])("写进方案的最后一步也不收没有家的字段：%s", (_name, id, patch, field) => {
    const value = { ...plan([stored, shot({ shotId: "s2", modelKey: undefined, modelVendor: undefined })]),
      anchors: [{ id: "a1", kind: "character" as const, carrier: "visual" as const, name: "阿泽", description: "少年" }] };
    expect(() => patchStoryboardSubject(value, id, patch)).toThrow(field);
  });

  it("null 删掉一个键", () => {
    expect(revise({ resolution: null }).params).toEqual({ aspect_ratio: "16:9" });
  });

  it("Agent 写的是这个模型真实的比例键（Z-Image 的 size）：也收进比例槽，不让一镜的比例住两个键", () => {
    const zShot = shot({ shotId: "s1", modelKey: MODELS.zImage.value, modelVendor: "apimart", params: { aspect_ratio: "16:9", resolution: "2K" } });
    expect((patchStoryboardSubject(plan([zShot]), "s1", { parameters: { size: "9:16" } }) as PlanShot).params)
      .toEqual({ aspect_ratio: "9:16", resolution: "2K" });
  });

  it.each(["aspect_ratio", "aspectRatio", "size"])("画幅写 null（%s）：镜头和参考卡都真收回", (key) => {
    const own = { modelKey: MODELS.zImage.value, modelVendor: "apimart", params: { aspect_ratio: "9:16", resolution: "2K" } };
    const value = { ...plan([shot({ shotId: "s1", ...own })]), anchors: [{ id: "a1", kind: "character" as const, carrier: "visual" as const, name: "阿泽", description: "少年", ...own }] };
    for (const id of ["s1", "a1"]) expect(patchStoryboardSubject(value, id, { parameters: { [key]: null } }).params).toEqual({ resolution: "2K" });
  });

  it("起草时宿主已翻成真实键（Z-Image size=16:9）：建方案时收进比例槽，表格与整片默认读得到它", () => {
    const candidate: PlanCandidate = {
      candidateId: "c1", revision: 1, moduleId: "generation.single-shot", providerId: "apimart", modelId: "z-image-turbo",
      mode: "text_to_image", modeId: "t2i", prompt: "海边日出", parameters: { size: "16:9", resolution: "2K" }, references: [],
    };
    expect((storyboardSubjectFromCandidate({ shotId: "s1", candidate }) as PlanShot).params).toEqual({ aspect_ratio: "16:9", resolution: "2K" });
  });
});
