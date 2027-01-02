import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", async (original) => ({
  ...(await original<typeof import("electron")>()),
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

const catalogRows = vi.hoisted(() => ({ models: [] as Array<{ kind: string }>, vendors: [] as unknown[] }));
vi.mock("../../src/workbench/api/modelCatalogApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/modelCatalogApi")>()),
  listWorkbenchModelCatalogModels: async ({ kind }: { kind?: string } = {}) =>
    catalogRows.models.filter((model) => !kind || model.kind === kind),
  listWorkbenchModelCatalogVendors: async () => catalogRows.vendors,
  getWorkbenchAgentModelSnapshot: async (knownRevision?: number) => {
    const revision = getCatalogStoreGeneration();
    if (knownRevision === revision) return { revision };
    return { revision, entries: readLaneAvailableModels() };
  },
  getWorkbenchModelCatalogHealth: async () => ({ ok: true, counts: {}, byKind: [], issues: [] }),
}));
vi.mock("../../src/workbench/api/taskApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/api/taskApi")>()),
  canvasOpenRuns: async () => [],
}));
const dispatch = vi.hoisted(() => ({ runPlan: vi.fn() }));
vi.mock("../../src/workbench/generationCanvas/components/batchPlanPreview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/workbench/generationCanvas/components/batchPlanPreview")>()),
  confirmAndRunPlan: dispatch.runPlan,
}));
vi.mock("../../src/workbench/api/vendorPreferenceApi", () => ({
  getVendorPreference: async () => ({ schemaVersion: 1, orderedVendorKeys: ["apimart"] }),
}));

import { buildWorld } from "../../tests/world";
import { readLaneAvailableModels } from "../agentLane/laneDesktopAvailableModels";
import { listModelCatalogModels, listModelCatalogVendors } from "../catalog/catalogStore";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import type { GenerationScopePlan } from "../shared/agentCapabilities/generationShotScope";
import { semanticCanvasNodeSnapshotFromGraph } from "../shared/canvas/canvasNodeScopeSnapshot";
import { getCatalogStoreGeneration, preloadModelOptions } from "../../src/config/modelCatalogCache";
import { encodeMention, mentionUrlsInOrder } from "../../src/workbench/assets/promptMentions";
import type { MentionSuggestionItem } from "../../src/workbench/assets/AssetMentionSuggestionList";
import { resetClientIdRegistry } from "../../src/workbench/generationCanvas/agent/clientIdRegistry";
import { shotFrameClientId, type PlanAnchor, type PlanShot, type StoryboardPlan } from "../../src/workbench/generationCanvas/agent/storyboardPlan";
import { applyPlanEdit } from "../../src/workbench/generationCanvas/agent/storyboardPlanEdits";
import type { GenerationCanvasNode } from "../../src/workbench/generationCanvas/model/generationCanvasTypes";
import { resetGenerationModelDefaultsForTest } from "../../src/workbench/generationCanvas/model/generationModelDefaults";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { resolveGenerationReferences } from "../../src/workbench/generationCanvas/runner/generationReferenceResolver";
import { planQuotes, stillAsShown, type ShownQuotes } from "../../src/workbench/generationCanvas/spend/shownQuote";
import { useSpendConfirmStore } from "../../src/workbench/generationCanvas/spend/spendConfirm";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { createStoryboardActionGuard } from "../../src/workbench/creation/storyboard/exec/storyboardActionGuard";
import { autoReferenceFromCanvas } from "../../src/workbench/creation/storyboard/exec/storyboardAutoReference";
import { projectPlanShotsOntoCreatedNodes, projectStoryboardDesign } from "../../src/workbench/creation/storyboard/exec/storyboardProjection";
import { materializeShotRow, runStoryboardBatch, type RowActionContext } from "../../src/workbench/creation/storyboard/exec/storyboardRowActions";
import { storyboardBatchDrafts } from "../../src/workbench/creation/storyboard/exec/storyboardRowDrafts";
import { deriveAnchorCardRuntimes, deriveStoryboardRowRuntimes } from "../../src/workbench/creation/storyboard/exec/storyboardRowStatus";
import { useShotMentionSource } from "../../src/workbench/creation/storyboard/shotRow/useShotMentionSource";

const VENDOR = "apimart";
const DESIGN = "design-ref-full";
const NOW = "2027-01-01T00:00:00.000Z";
const SEEDANCE = "doubao-seedance-2.0";
const GPT_IMAGE = "gpt-image-2";

const FULL_URL = "nomi-local://asset/proj-1/assets/generated/umbrella-full.png";
const THUMB_URL = "nomi-local://asset/proj-1/assets/generated/.preview/umbrella-thumb.jpg";
const DELETED_THUMB_URL = "nomi-local://asset/proj-1/assets/generated/.preview/deleted-node-thumb.jpg";
const RECOVERED_URL = "nomi-local://asset/proj-1/assets/generated/deleted-node-full.png";

const UMBRELLA_ANCHOR: PlanAnchor = {
  id: "anchor-umbrella",
  kind: "prop",
  carrier: "visual",
  name: "墨绿折伞",
  description: "墨绿色竹柄折伞，黄铜伞骨",
  modelKey: GPT_IMAGE,
  modelVendor: VENDOR,
  modeId: "t2i",
  params: { resolution: "1K", aspect_ratio: "16:9" },
};

const world = buildWorld({
  projects: [],
  encryptedApiKeys: { [VENDOR]: makeApiKeyRecordFromPlain("test-key", VENDOR, true, NOW, NOW) },
});
const leaveWorld = world.activate();
catalogRows.models = listModelCatalogModels();
catalogRows.vendors = listModelCatalogVendors();

const canvas = () => useGenerationCanvasStore.getState();

function clearCanvas() {
  resetClientIdRegistry();
  canvas().restoreSnapshot({ nodes: [], edges: [], groups: [] });
}

function makeAnchorNode(overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode {
  return {
    id: "node-anchor-umbrella",
    kind: "image",
    title: UMBRELLA_ANCHOR.name,
    prompt: UMBRELLA_ANCHOR.description,
    position: { x: 0, y: 0 },
    status: "success",
    meta: { storyboardDesignId: DESIGN, anchorId: UMBRELLA_ANCHOR.id, referenceSheet: true },
    result: { id: "res-anchor-1", type: "image", url: FULL_URL, thumbnailUrl: THUMB_URL, createdAt: 1 },
    ...overrides,
  };
}

function makeVideoShot(overrides: Partial<PlanShot> = {}): PlanShot {
  return {
    index: 1,
    shotId: "shot-1",
    shotKind: "video",
    durationSec: 4,
    anchorIds: [UMBRELLA_ANCHOR.id],
    prompt: "墨绿折伞在店内木架上缓缓撑开",
    modelKey: SEEDANCE,
    modelVendor: VENDOR,
    variantId: "mini",
    modeId: "firstlast",
    params: { resolution: "480p", aspect_ratio: "16:9" },
    frames: [
      {
        id: "frame-1",
        source: {
          kind: "generate",
          prompt: "墨绿折伞特写，暖黄灯光",
          modelKey: GPT_IMAGE,
          modelVendor: VENDOR,
          params: { resolution: "1K", aspect_ratio: "16:9" },
        },
      },
    ],
    ...overrides,
  };
}

async function rowsOf(plan: StoryboardPlan) {
  return deriveStoryboardRowRuntimes({
    plan,
    designId: DESIGN,
    nodes: canvas().nodes,
    imageModelOptions: await preloadModelOptions("image", "any-published"),
    videoModelOptions: await preloadModelOptions("video", "any-published"),
  });
}

function requestOf(node: GenerationCanvasNode) {
  const graph = { nodes: canvas().nodes, edges: canvas().edges };
  return buildCatalogTaskRequest(node, { references: resolveGenerationReferences(node, graph) });
}

describe("参考卡原图绑定、免二次确认与老项目原图升级", () => {
  beforeEach(() => {
    clearCanvas();
    resetGenerationModelDefaultsForTest();
  });

  afterEach(() => {
    clearCanvas();
    useSpendConfirmStore.setState({ requestConfirm: undefined });
    dispatch.runPlan.mockReset();
  });

  afterAll(() => {
    leaveWorld();
  });

  it("① 参考卡有小图时，绑进镜头和 @ 的都是原图", () => {
    const anchorNode = makeAnchorNode();
    const shot = makeVideoShot();
    const plan: StoryboardPlan = { title: "雨伞铺", anchors: [UMBRELLA_ANCHOR], shots: [shot] };

    // 自动引用：镜头与首帧绑定和提示词里的 @ 一律写入原图地址
    const referenced = autoReferenceFromCanvas(plan, DESIGN, [anchorNode], [], {
      image: { modelKey: GPT_IMAGE, modelVendor: VENDOR, modeId: "t2i" },
      video: { modelKey: SEEDANCE, modelVendor: VENDOR, modeId: "t2v" },
    });
    const nextShot = referenced.shots[0]!;
    expect(nextShot.referenceBindings?.image_ref?.map((b) => b.url)).toEqual([FULL_URL]);
    expect(mentionUrlsInOrder(nextShot.prompt)).toEqual([FULL_URL]);
    const nextFrame = nextShot.frames?.[0]?.source as Extract<NonNullable<PlanShot["frames"]>[number]["source"], { kind: "generate" }>;
    expect(nextFrame.referenceBindings?.image_ref?.map((b) => b.url)).toEqual([FULL_URL]);
    expect(mentionUrlsInOrder(nextFrame.prompt)).toEqual([FULL_URL]);

    // @ 候选列表（未绑 + 已绑）：身份用原图 url，预览另带小图 thumbnailUrl
    const anchorCards = deriveAnchorCardRuntimes({ plan: referenced, designId: DESIGN, nodes: [anchorNode] });
    const collectMentions = (targetShot: PlanShot): MentionSuggestionItem[] => {
      let items: MentionSuggestionItem[] = [];
      function Probe() {
        const source = useShotMentionSource(targetShot, anchorCards, { canvasAssets: [], projectAssets: [], projectId: "proj-1" });
        items = source.mentionSearch("");
        return null;
      }
      renderToStaticMarkup(React.createElement(Probe));
      return items;
    };

    const boundItems = collectMentions(nextShot);
    expect(boundItems.find((item) => item.key === `current:${UMBRELLA_ANCHOR.id}`)).toMatchObject({
      url: FULL_URL,
      thumbnailUrl: THUMB_URL,
    });

    const unboundItems = collectMentions(shot);
    expect(unboundItems.find((item) => item.key === `anchor:${UMBRELLA_ANCHOR.id}`)).toMatchObject({
      url: FULL_URL,
      thumbnailUrl: THUMB_URL,
    });
  });

  it("② 参考卡出完，首帧、视频两批都不再问，改了清晰度的那一镜退出本批不发", async () => {
    const basePlan: StoryboardPlan = { title: "雨伞铺", anchors: [UMBRELLA_ANCHOR], shots: [makeVideoShot()] };

    const runWave = async (
      plan: StoryboardPlan,
      options: { firstFramesOnly?: boolean; onFirstWaveDone?: (current: StoryboardPlan) => StoryboardPlan } = {},
    ) => {
      let current = plan;
      const asked: boolean[] = [];
      const sentRequests: Array<ReturnType<typeof requestOf>> = [];
      useSpendConfirmStore.setState({ requestConfirm: async () => true });
      dispatch.runPlan.mockReset().mockImplementation(async (scope: GenerationScopePlan, { shown }: { shown: ShownQuotes }) => {
        asked.push(planQuotes(scope, canvas()).some((now) => !stillAsShown(shown.get(now.rowId), now)));
        for (const id of scope.waves.flat()) {
          const node = canvas().nodes.find((candidate) => candidate.id === id)!;
          sentRequests.push(requestOf(node));
          const isVideo = node.kind === "video";
          canvas().updateNode(id, {
            status: "success",
            result: {
              id: `result-${id}`,
              type: isVideo ? "video" : "image",
              url: `nomi-local://asset/proj-1/assets/generated/made-${id}.${isVideo ? "mp4" : "png"}`,
              thumbnailUrl: `nomi-local://asset/proj-1/assets/generated/.preview/made-${id}.jpg`,
              createdAt: 1,
            },
          });
        }
        if (asked.length === 1 && options.onFirstWaveDone) current = options.onFirstWaveDone(current);
        return "started";
      });
      const base: RowActionContext = { documentId: "doc", designId: DESIGN, plan: current, initiator: "user" };
      const actionGuard = createStoryboardActionGuard({
        plan: current,
        designId: DESIGN,
        shotIds: current.shots.map((shot) => shot.shotId!),
        readPlan: async () => current,
        editPlan: (edit) => {
          current = applyPlanEdit(current, edit);
          projectStoryboardDesign({ id: DESIGN, plan: current }, canvas());
          return current;
        },
      });
      await runStoryboardBatch(
        { ...base, actionGuard },
        await rowsOf(current),
        options.firstFramesOnly ? { firstFramesOnly: true } : undefined,
      );
      return { asked, sentRequests, plan: current };
    };

    // 1) 首帧批：参考卡出完（带小图）→ 首帧波不重问，且发的是原图
    const firstFrames = await runWave(basePlan, { firstFramesOnly: true });
    expect(firstFrames.asked).toEqual([false, false]);
    const anchorResultUrl = canvas().nodes.find((node) => node.meta?.anchorId === UMBRELLA_ANCHOR.id)!.result!.url!;
    expect(firstFrames.sentRequests[1]!.request.extras?.referenceImages).toEqual([anchorResultUrl]);

    // 2) 视频批：首帧已出、参考卡已绑，落地触发模式切换写入 modeSwitchNotice → 仍不重问，且 extras 不含 modeSwitchNotice
    const videos = await runWave(firstFrames.plan);
    const landedVideo = canvas().nodes.find((node) => node.kind === "video")!;
    expect(landedVideo.meta?.modeSwitchNotice).toEqual({ modeId: "omni", count: 2 });
    expect(videos.asked).toEqual([false]);
    expect(videos.sentRequests[0]!.request.extras?.modeSwitchNotice).toBeUndefined();
    expect(videos.sentRequests[0]!.request.extras?.referenceImages).toContain(anchorResultUrl);

    // 3) 参考卡出图期间改了这一镜清晰度（480p → 720p）→ 点过头的那一份已经不作数：这一镜退出本批，
    //    不弹第二次确认，也不按新清晰度悄悄发出去（D-0102）。
    clearCanvas();
    const changed = await runWave(basePlan, {
      onFirstWaveDone: (current) => ({
        ...current,
        shots: current.shots.map((shot) => ({ ...shot, params: { ...shot.params, resolution: "720p" } })),
      }),
    });
    expect(changed.asked).toEqual([false]);
    expect(changed.sentRequests).toHaveLength(1); // 只有参考卡那一波，改过的这一镜一份请求都没出门
    expect(canvas().nodes.filter((node) => node.kind === "video" && node.result)).toEqual([]);

    // 4) 整镜范围快照保持与 0.25.2 / 0.26 主线一字不差（保留 userResized / modeSwitchNotice），但请求 extras 剥离它们
    const compatNode: GenerationCanvasNode = {
      id: "node-snapshot-compat",
      kind: "video",
      title: "快照兼容",
      prompt: "雨中撑伞",
      position: { x: 0, y: 0 },
      status: "idle",
      meta: {
        modelKey: SEEDANCE,
        modelVendor: VENDOR,
        resolution: "480p",
        previewHeight: 320,
        userResized: true,
        resultStackSide: "right",
        modeSwitchNotice: { modeId: "omni", count: 2 },
        narrowedModeGuidanceDismissed: true,
      },
    };
    expect(semanticCanvasNodeSnapshotFromGraph({ nodes: [compatNode], edges: [] }, compatNode.id)).toBe(
      JSON.stringify({
        contentJson: null,
        edges: [],
        kind: "video",
        meta: {
          modeSwitchNotice: { count: 2, modeId: "omni" },
          modelKey: SEEDANCE,
          modelVendor: VENDOR,
          narrowedModeGuidanceDismissed: true,
          resolution: "480p",
          resultStackSide: "right",
          userResized: true,
        },
        prompt: "雨中撑伞",
        references: [],
      }),
    );
    const compatReq = buildCatalogTaskRequest(compatNode);
    expect(compatReq.request.extras?.userResized).toBeUndefined();
    expect(compatReq.request.extras?.modeSwitchNotice).toBeUndefined();
    expect(compatReq.request.extras?.resultStackSide).toBeUndefined();
    expect(compatReq.request.extras?.narrowedModeGuidanceDismissed).toBeUndefined();
    expect(compatReq.request.extras?.previewHeight).toBeUndefined();
  }, 60_000);

  it("③ 老方案里存着小图地址，生成的请求里是原图，只打开时方案对象原样返回", async () => {
    const anchorNode = makeAnchorNode();
    canvas().restoreSnapshot({ nodes: [anchorNode], edges: [], groups: [] });

    const legacyShot1 = makeVideoShot({
      index: 1,
      shotId: "shot-1",
      modeId: "omni",
      prompt: `墨绿折伞${encodeMention(THUMB_URL)}旁摆着旧灯${encodeMention(DELETED_THUMB_URL)}`,
      referenceBindings: {
        image_ref: [
          { url: THUMB_URL, name: UMBRELLA_ANCHOR.name, anchorId: UMBRELLA_ANCHOR.id },
          { url: DELETED_THUMB_URL, name: "已删参考" },
        ],
      },
      autoReferenced: [UMBRELLA_ANCHOR.id],
      frames: [
        {
          id: "frame-1",
          source: {
            kind: "generate",
            prompt: `墨绿折伞${encodeMention(THUMB_URL)}特写，旁有旧灯${encodeMention(DELETED_THUMB_URL)}`,
            modelKey: GPT_IMAGE,
            modelVendor: VENDOR,
            modeId: "i2i",
            params: { resolution: "1K", aspect_ratio: "16:9" },
            referenceBindings: {
              image_ref: [
                { url: THUMB_URL, name: UMBRELLA_ANCHOR.name, anchorId: UMBRELLA_ANCHOR.id },
                { url: DELETED_THUMB_URL, name: "已删参考" },
              ],
            },
            autoReferenced: [UMBRELLA_ANCHOR.id],
          },
        },
      ],
    });
    // 混用地址（正文小图 + 绑定原图；正文原图 + 绑定小图）
    const mixedPromptThumb = makeVideoShot({
      index: 2,
      shotId: "shot-2",
      modeId: "omni",
      prompt: `墨绿折伞${encodeMention(THUMB_URL)}推门入雨`,
      referenceBindings: {
        image_ref: [{ url: FULL_URL, name: UMBRELLA_ANCHOR.name, anchorId: UMBRELLA_ANCHOR.id }],
      },
      autoReferenced: [UMBRELLA_ANCHOR.id],
      frames: undefined,
    });
    const mixedBindingThumb = makeVideoShot({
      index: 3,
      shotId: "shot-3",
      modeId: "omni",
      prompt: `墨绿折伞${encodeMention(FULL_URL)}推门入雨`,
      referenceBindings: {
        image_ref: [{ url: THUMB_URL, name: UMBRELLA_ANCHOR.name, anchorId: UMBRELLA_ANCHOR.id }],
      },
      autoReferenced: [UMBRELLA_ANCHOR.id],
      frames: undefined,
    });
    const legacyPlan: StoryboardPlan = {
      title: "老项目雨伞铺",
      anchors: [UMBRELLA_ANCHOR],
      shots: [legacyShot1, mixedPromptThumb, mixedBindingThumb],
    };

    // 只打开项目：autoReferenceFromCanvas 必须原样返回同一个方案对象，不改盘
    const opened = autoReferenceFromCanvas(legacyPlan, DESIGN, canvas().nodes, [], {
      image: { modelKey: GPT_IMAGE, modelVendor: VENDOR, modeId: "t2i" },
      video: { modelKey: SEEDANCE, modelVendor: VENDOR, modeId: "t2v" },
    });
    expect(opened).toBe(legacyPlan);

    const action = { documentId: "doc", designId: DESIGN, plan: legacyPlan };
    let rows = await rowsOf(legacyPlan);
    const orphaned = await storyboardBatchDrafts(action, { anchors: [], rows });
    for (const draft of orphaned.get("shot:shot-1")!) {
      expect(() => buildCatalogTaskRequest(draft.node, {
        references: resolveGenerationReferences(draft.node, draft.graph),
      })).toThrow("asset-invalid");
    }
    expect(legacyShot1.referenceBindings?.image_ref?.[1]?.url).toBe(DELETED_THUMB_URL);

    // Restore the original to the project. The old binding still contains the preview address.
    canvas().restoreSnapshot({
      nodes: [anchorNode, makeAnchorNode({
        id: "recovered-reference", meta: {},
        result: { id: "recovered-original", type: "image", url: RECOVERED_URL, thumbnailUrl: DELETED_THUMB_URL, createdAt: 1 },
      })], edges: [], groups: [],
    });
    rows = await rowsOf(legacyPlan);
    const drafts = await storyboardBatchDrafts(action, { anchors: [], rows });
    const shot1Drafts = drafts.get("shot:shot-1")!;
    expect(shot1Drafts).toHaveLength(2);
    const [frameDraft, videoDraft] = shot1Drafts;

    const frameBuilt = buildCatalogTaskRequest(frameDraft!.node, {
      references: resolveGenerationReferences(frameDraft!.node, frameDraft!.graph),
    });
    expect(frameBuilt.request.extras?.referenceImages).toEqual([FULL_URL, RECOVERED_URL]);
    expect(frameBuilt.request.prompt).toContain("@image1");
    expect(frameBuilt.request.prompt).toContain("@image2");

    const videoBuilt = buildCatalogTaskRequest(videoDraft!.node, {
      references: resolveGenerationReferences(videoDraft!.node, videoDraft!.graph),
    });
    expect(videoBuilt.request.extras?.referenceImages).toContain(FULL_URL);
    expect(videoBuilt.request.extras?.referenceImages).toContain(RECOVERED_URL);
    expect(videoBuilt.request.extras?.referenceImages).not.toContain(THUMB_URL);
    // 镜头 1 带有首帧（位置 1），参考图依次排在其后，@ 编号必须对齐且不含未解析标记
    expect(videoBuilt.request.prompt).not.toContain("@[asset:");
    expect(videoBuilt.request.prompt).toMatch(/@image\d+.*@image\d+/);

    // 混用地址两镜：同一张图只发一次原图，@image1 编号不乱
    for (const shotKey of ["shot:shot-2", "shot:shot-3"]) {
      const mixedDraft = drafts.get(shotKey)![0]!;
      const mixedBuilt = buildCatalogTaskRequest(mixedDraft.node, {
        references: resolveGenerationReferences(mixedDraft.node, mixedDraft.graph),
      });
      expect(mixedBuilt.request.extras?.referenceImages).toEqual([FULL_URL]);
      expect(mixedBuilt.request.prompt).toContain("@image1");
      expect(mixedBuilt.request.prompt).not.toContain("@image2");
      expect(mixedBuilt.request.prompt).not.toContain("@[asset:");
    }

    // 真实落画布也送原图，且不报错
    const landed = await materializeShotRow(
      { documentId: "doc", designId: DESIGN, plan: legacyPlan, initiator: "user" },
      rows[0]!.shot,
      rows[0]!.mode,
    );
    const landedFrame = canvas().nodes.find((node) => node.id === landed.keyframeNodeId)!;
    const landedVideo = canvas().nodes.find((node) => node.id === landed.shotNodeId)!;
    expect(requestOf(landedFrame).request.extras?.referenceImages).toEqual([FULL_URL, RECOVERED_URL]);
    expect(requestOf(landedVideo).request.extras?.referenceImages).toContain(FULL_URL);
    expect(requestOf(landedVideo).request.extras?.referenceImages).not.toContain(THUMB_URL);

    // 点过头以后只改别的镜（方案里这一镜还存着小图）：这一镜要发的一字不差，不会换回小图、同意不会被收回
    const sent = () => [landedFrame.id, landedVideo.id].map((id) => requestOf(canvas().nodes.find((node) => node.id === id)!).request);
    const agreed = sent();
    const edited = { ...legacyPlan, shots: legacyPlan.shots.map((shot, at) => (at === 1 ? { ...shot, prompt: `${shot.prompt}，雨更大` } : shot)) };
    projectStoryboardDesign({ id: DESIGN, plan: edited }, canvas());
    expect(sent()).toEqual(agreed);

    // 整个方案落画布那条路也一样
    projectPlanShotsOntoCreatedNodes(legacyPlan, (clientId) =>
      ({ "shot-1": landedVideo.id, [shotFrameClientId(legacyShot1, "frame-1")]: landedFrame.id })[clientId] ?? clientId, canvas());
    expect(sent()).toEqual(agreed);

    // 画布上自己改过词的镜：词是他的，里面的 @ 同样认回原图，编号对得上
    canvas().updateNode(landedVideo.id, { prompt: `他自己写的一句${encodeMention(THUMB_URL)}`, meta: { ...landedVideo.meta, overriddenFields: ["prompt"] } });
    projectStoryboardDesign({ id: DESIGN, plan: edited }, canvas());
    const overridden = sent()[1]!;
    expect(overridden.prompt).toMatch(/^他自己写的一句@image\d+/);
    expect(overridden.prompt).not.toContain("@[asset:");
    expect(overridden.extras?.referenceImages).not.toContain(THUMB_URL);
  }, 60_000);
});
