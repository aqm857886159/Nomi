// 放行卡那条路会对同一个请求体跑两遍请求变换：批准时一遍，提交前对封存体再一遍。所以每个变换都得认得自己的产出
// （MiniMax H3 官方直连的那个不认：第一遍把 prompt 换成 content，第二遍报「需要非空视频提示词」，点了头也发不出去）。
// 这里用内置目录把每个带变换的模型走一遍真的「备请求 → 提交」，上游是本机假的。名单取自登记表，新登记的没走到就红。
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", async () => {
  const nodeFs = await import("node:fs");
  const nodeOs = await import("node:os");
  const nodePath = await import("node:path");
  const { electronStub } = await import("./parityElectronMock");
  return electronStub(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), "nomi-transform-rerun-")));
});

import { buildWorld } from "../../tests/world";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { ensureBuiltinModelSeeds, readCatalog } from "../catalog/catalogStore";
import { selectTaskMapping } from "../catalog/types";
import { createGenerationProviderBootstrap } from "../capabilityCore/generationProviderBootstrap";
import { createLiveGenerationRuntime } from "../capabilityCore/liveGenerationRuntime";
import { compileExecutionContract } from "../capabilityCore/executionContract";
import { createGenerationRuntimeAdapter } from "../capabilityCore/generationRuntimeAdapter";
import { normalizeVideoCandidate } from "../capabilityCore/mcpGenerationVideoResolve";
import { resolveModelArchetype, EVERY_VARIANT, modeTransportFor } from "../shared/modelArchetypes";
import { variantAllowsMode } from "../shared/videoCapabilities/crossFieldConstraints";
import { spendReferenceKey } from "../shared/contracts/pendingSpendConfirm";
import { applyRequestTransformSync, registeredRequestTransformNames } from "../tasks/requestTransforms";
import { driveEngineB, installFetchCapture } from "./generationParityTestUtils";

const NOW = "2026-12-31T00:00:00.000Z";
const VENDORS = applyBuiltinSeeds({ version: 4, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, NOW)
  .state.vendors.map((vendor) => vendor.key).filter((key) => key !== "antigravity-cli");
buildWorld({
  projects: [],
  encryptedApiKeys: Object.fromEntries(VENDORS.map((key) => [key, makeApiKeyRecordFromPlain(`sk-rerun-${key}`, key, true, NOW, NOW)])),
}).activate();
ensureBuiltinModelSeeds();

const capture = installFetchCapture();
afterAll(() => capture.restore());

type Ref = { kind: "image" | "video" | "audio"; role: "first_frame" | "last_frame" | "reference" | "audio" };
const F: Ref = { kind: "image", role: "first_frame" };
const L: Ref = { kind: "image", role: "last_frame" };
const I: Ref = { kind: "image", role: "reference" };
const V: Ref = { kind: "video", role: "reference" };
const A: Ref = { kind: "audio", role: "audio" };
const REFERENCE_SETS: Ref[][] = [[], [F], [F, L], [I], [I, I], [V], [I, V], [I, A], [I, V, A]];

/** 只在画布那条路上跑的异步变换：放行卡路在备请求时就拒异步变换，走不到第二遍。 */
const ASYNC_ONLY = ["comfyui-prompt"];

/**
 * 上面那一扫走不到的三个，各给一份渲染前样子的请求体直接跑两遍。前两个要上一次的任务号或底片；
 * runway-video-references 现在的内置映射没有一处引用。以后新登记的变换两边都没沾到，上面那一扫会红。
 */
const BODIES_OFF_THE_RUN_PATH: Record<string, Record<string, unknown>[]> = {
  "metaso-h3-context-ir-content": [{ prompt: "镜头缓缓推近", duration: 6 }],
  "metaso-h3-regeneration-body": [{ source_task_id: "task-1" }, { prompt: "镜头缓缓推近", base_video_url: "https://assets.example.com/base.mp4" }],
  "runway-video-references": [{ model: "hailuo3", promptText: "镜头缓缓推近", reference_image_urls: ["https://assets.example.com/0.png"] }],
};

describe("请求变换能对自己的产出再跑一遍", () => {
  it("放行卡路：每个登记的变换都走到，且提交前那一遍不拒、不改请求体", { timeout: 300_000 }, async () => {
    const state = readCatalog();
    const catalog = createLiveGenerationRuntime().openCall();
    const bootstrap = createGenerationProviderBootstrap();
    const exercised = new Set<string>();
    const broken = new Map<string, string>();
    for (const model of state.models) {
      const archetype = resolveModelArchetype({ modelKey: model.modelKey, modelAlias: model.modelAlias, vendorKey: model.vendorKey, meta: model.meta }, { variant: EVERY_VARIANT });
      const provider = bootstrap.providers.find((candidate) => candidate.providerId === model.vendorKey);
      if (!archetype || !provider) continue;
      for (const mode of archetype.modes) {
        const task = modeTransportFor(mode, archetype, model.vendorKey);
        const name = selectTaskMapping(state.mappings, model.vendorKey, task as never, model.modelKey, mode.id)?.create.request_transform;
        if (!name) continue;
        const variants = archetype.variants?.filter((variant) => variantAllowsMode(variant, mode.id)) ?? [];
        for (const variant of variants.length ? variants : [undefined]) {
          for (const set of REFERENCE_SETS) {
            const urls = set.map((ref, i) => `https://assets.example.com/rerun/${i}.${ref.kind === "video" ? "mp4" : ref.kind === "audio" ? "mp3" : "png"}`);
            const references = set.map((ref, i) => ({ assetId: urls[i]!, contentHash: `h${i}`, version: 1, ...ref }));
            const referenceUrls = Object.fromEntries(references.map((ref, i) => [spendReferenceKey(ref), urls[i]!]));
            const adapter = createGenerationRuntimeAdapter({ providers: [provider] });
            let contract: ReturnType<typeof compileExecutionContract>;
            let prepared: ReturnType<typeof adapter.prepareAuthorization>;
            try {
              const candidate = normalizeVideoCandidate({ candidateId: "rerun", revision: 1, moduleId: "generation.single-shot", providerId: model.vendorKey, modelId: model.modelKey,
                mode: task as string, modeId: mode.id, ...(variant ? { variantId: variant.id } : {}), prompt: "镜头缓缓推近", parameters: {}, references }, catalog.videoModelCandidates);
              contract = compileExecutionContract(candidate, catalog.registry, { referenceSourceUrls: urls });
              prepared = adapter.prepareAuthorization({ contract, providerIdempotencyKey: "rerun", referenceUrls });
            } catch { continue; } // 这一组输入这个方式本来就不收，出卡前就拒。
            try {
              await adapter.submit({ contract, binding: { contractHash: contract.contractHash, providerNamespace: contract.providerId, providerIdempotencyKey: "rerun", requestFingerprint: "rerun" } as never,
                expectedProviderRequestHash: prepared.providerRequestHash, preparedProviderRequest: prepared.providerRequest });
              exercised.add(name);
            } catch (error) {
              const message = String((error as Error).message);
              if (/request transform/.test(message)) broken.set(name, `${model.vendorKey}/${model.modelKey}/${mode.id} ${message}`);
              else exercised.add(name); // 假上游的回包认不出之类：变换那一遍已经过了。
            }
          }
        }
      }
    }
    expect(Object.fromEntries(broken)).toEqual({});
    expect(registeredRequestTransformNames().filter((name) => !exercised.has(name) && !ASYNC_ONLY.includes(name) && !BODIES_OFF_THE_RUN_PATH[name])).toEqual([]);
  });

  it.each(Object.entries(BODIES_OFF_THE_RUN_PATH))("%s：第二遍不拒、不改请求体", (name, bodies) => {
    expect(registeredRequestTransformNames()).toContain(name);
    for (const body of bodies) {
      const context = { baseUrl: "https://upstream.example.com" };
      const once = applyRequestTransformSync(name, structuredClone(body), context);
      expect(applyRequestTransformSync(name, structuredClone(once), context)).toEqual(once);
    }
  });

  it.each([
    ["文生", "text_to_video", "t2v", [] as Ref[]],
    // 不是「首帧图生」：i2v 那一档带首帧角色在放行卡路上备请求时就被参考落槽拒了（unsupported reference role），是另一处，不归这条管。
    ["参考生视频（带一张图）", "text_to_video", "ref", [I]],
  ])("外部助手放行路 MiniMax H3 %s：请求发得出去，提示词在里面", async (_label, mode, modeId, set) => {
    const references = set.map((ref, i) => ({ assetId: `a${i}`, contentHash: `h${i}`, version: 1, ...ref }));
    const referenceUrls = Object.fromEntries(references.map((ref) => [spendReferenceKey(ref), "https://assets.example.com/rerun/first.png"]));
    const record = await driveEngineB(capture, { vendorKey: "minimax", modelId: "MiniMax-H3", mode, modeId, prompt: "镜头缓缓推近", parameters: {}, references, referenceUrls });
    expect(record.failure).toBeUndefined();
    expect((record.request?.body as { content: unknown[] }).content).toEqual(expect.arrayContaining([{ type: "text", text: "镜头缓缓推近" }]));
  });
});
