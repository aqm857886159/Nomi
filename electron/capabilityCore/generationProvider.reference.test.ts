import { describe, expect, it, vi } from "vitest";
import { createCatalogGenerationProvider as createProvider } from "./apimartGenerationProvider";
import type { CatalogState } from "../catalog/types";
import { readMaterializationOutputs } from "./apimartGenerationOutputs";
import { localAssetUrl } from "../assets/assetPaths";
import { desktopT } from "../desktopStrings";
import { approvedUrls, catalogFixture, createApimartGenerationProvider, input } from "./generationProvider.testFixtures";
import { projectDeclaredModel } from "../providerAdapter/promotionMeta";

describe("Catalog reference projection", () => {
  it("keeps canonical image-to-video references in the real APIMart body and endpoint", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://api.apimart.ai/v1/videos/generations");
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.image_urls).toEqual(["https://cdn.example/character.png"]);
      return new Response(JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "i2v-job-1" }] }), { status: 200 });
    });
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: fetchImpl as unknown as typeof fetch });
    const request = provider.buildRequest(input({
      modelId: "kling-v3",
      mode: "image_to_video",
      references: [{ assetId: "asset-character", contentHash: "c".repeat(64), version: 1, kind: "image", role: "character" }],
      parameters: { duration: 4, imageUrls: ["https://cdn.example/character.png"] },
    }));
    const contextual = (provider as typeof provider & {
      submitWithContext: (request: unknown, idempotencyKey: string, semanticInput: ReturnType<typeof input>) => Promise<unknown>;
    }).submitWithContext;
    await expect(contextual(structuredClone(request), "stable-key", input({
      modelId: "kling-v3",
      mode: "image_to_video",
      references: [{ assetId: "asset-character", contentHash: "c".repeat(64), version: 1, kind: "image", role: "character" }],
      parameters: { duration: 4, imageUrls: ["https://cdn.example/character.png"] },
    }))).resolves.toMatchObject({ providerTaskId: "i2v-job-1" });
  });

  it("projects the approved reference snapshot into the body's image channel", () => {
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      fetchImpl: vi.fn(),
    });
    const references = [{ assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const, role: "reference" as const }];
    expect(provider.buildRequest(input({ modelId: "kling-v3", mode: "image_to_video", references,
      referenceUrls: approvedUrls([[references[0], "https://cdn.example/asset-1.png"]]),
      parameters: { duration: 3 } }))).toMatchObject({
      image_urls: ["https://cdn.example/asset-1.png"],
      duration: 3,
    });
  });

  // 0.23.1 用户报的形状：Windows 文件名带空格的参考图走 MiniMax H3 图生视频。参数层把参考链接换成
  // 序列化后的写法；批准时与提交时两次构建一致，最后一道「参考到没到请求体」两边按同一个序列化比。
  it("带空格的已批准参考：请求体和真正发出的报文都是序列化后的写法，不被当成「被丢了」", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(String(init?.body)).not.toContain("Windows ref.png");
      expect(JSON.parse(String(init?.body))).toMatchObject({ image_urls: ["https://cdn.example/Windows%20ref.png"] });
      return new Response(JSON.stringify({ code: 200, data: [{ task_id: "h3-ref-task" }] }), { status: 200 });
    });
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: fetchImpl as unknown as typeof fetch });
    const reference = { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const, role: "reference" as const };
    const requestInput = input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      references: [reference],
      referenceUrls: approvedUrls([[reference, "https://cdn.example/Windows ref.png"]]),
      parameters: { duration: 5, resolution: "768p" },
    });
    const body = provider.buildRequest(requestInput);
    expect(body).toMatchObject({ image_urls: ["https://cdn.example/Windows%20ref.png"] });
    const contextual = (provider as typeof provider & {
      submitWithContext: (request: unknown, idempotencyKey: string, semanticInput: ReturnType<typeof input>) => Promise<unknown>;
    }).submitWithContext;
    await expect(contextual(structuredClone(body), "h3-ref-key", requestInput)).resolves.toMatchObject({ providerTaskId: "h3-ref-task" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("does not serialize unused reference channels as optional APIMart fields", () => {
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      fetchImpl: vi.fn(),
    });
    const reference = { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const };
    const request = (duration: number) => input({
      modelId: "doubao-seedance-2.0",
      mode: "image_to_video",
      references: [reference],
      referenceUrls: approvedUrls([[reference, "https://cdn.example/character.png"]]),
      parameters: { duration },
    });
    expect(() => provider.buildRequest(request(3))).toThrow(/duration/);
    const body = provider.buildRequest(request(4));
    // 2026-09-21 更正（NEW-1）：这条 mapping 的 body **同时**声明 image_urls 与 image_with_roles
    // （官方互斥，由档案模式区分）。旧口径「通道由 mapping 决定」在这里答不出来，于是无条件选了
    // image_with_roles——手动路同一张图走的却是 image_urls。没有 modeId = 没有模式 = 扁平族键。
    expect(body).toMatchObject({ image_urls: ["https://cdn.example/character.png"] });
    expect(body).not.toHaveProperty("image_with_roles");
    expect(body).not.toHaveProperty("video_urls");
    expect(body).not.toHaveProperty("audio_urls");
  });

  it("首尾帧模式声明了合并槽 → 同一条 mapping 改走 image_with_roles（通道由档案模式决定）", () => {
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      fetchImpl: vi.fn(),
    });
    const reference = { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const, role: "first_frame" as const };
    const request = (duration: number) => input({
      modelId: "doubao-seedance-2.0",
      mode: "image_to_video",
      modeId: "firstlast",
      references: [reference],
      referenceUrls: approvedUrls([[reference, "https://cdn.example/character.png"]]),
      parameters: { duration },
    });
    expect(() => provider.buildRequest(request(3))).toThrow(/duration/);
    const body = provider.buildRequest(request(4));
    expect(body).toMatchObject({ image_with_roles: [{ url: "https://cdn.example/character.png", role: "first_frame" }] });
    expect(body).not.toHaveProperty("image_urls");
  });

  it("fails closed when references have no resolved provider URL", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(() => provider.buildRequest(input({
      modelId: "kling-v3",
      mode: "image_to_video",
      references: [{ assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" }],
      parameters: { duration: 3 },
    }))).toThrow("catalog references must be resolved to provider URLs before submission");
  });

  it("fails closed when fewer resolved URLs than references survive canonical projection", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(() => provider.buildRequest(input({
      modelId: "kling-v3",
      mode: "image_to_video",
      // One typed image plus one legacy reference without a kind: both must
      // resolve independently; sharing one URL must not pass the final gate.
      references: [
        { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" },
        { assetId: "asset-2", contentHash: "b".repeat(64), version: 1 },
      ],
      parameters: { duration: 3, imageUrls: ["https://cdn.example/only-one.png"] },
    }))).toThrow("catalog references must be resolved to provider URLs before submission");
  });

  // 后一个是别人那条片子切出来的画面：这条路不经 runTask，那里的拦法管不到，靠这里不收本机地址。
  it.each(["nomi-local://project/assets/asset-1.png", localAssetUrl("project", ".nomi/cache/film-frames/0123456789abcdef.jpg")])("rejects local-only reference URLs instead of sending an unreachable paid request: %s", (local) => {
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl });
    expect(() => provider.buildRequest(input({
      modelId: "kling-v3",
      mode: "image_to_video",
      references: [{ assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" }],
      parameters: { duration: 3, imageUrls: [local] },
    }))).toThrow("catalog references must be resolved to provider URLs before submission");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // 批准的是 A、要发出去的是 B —— 在花钱这条轴上这件事不许悄悄发生。
  it("rejects an approved reference snapshot that conflicts with an explicit canonical URL", () => {
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      fetchImpl: vi.fn(),
    });
    const reference = { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const };
    expect(() => provider.buildRequest(input({
      modelId: "kling-v3",
      mode: "image_to_video",
      references: [reference],
      referenceUrls: approvedUrls([[reference, "https://cdn.example/from-approval.png"]]),
      parameters: { duration: 3, imageUrls: ["https://cdn.example/explicit.png"] },
    }))).toThrow("catalog reference URL projection conflicts with canonical parameters");
  });

  it("blocks direct submission when a caller bypasses buildRequest with a local-only URL", async () => {
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl });
    await expect(provider.submit({
      model: "kling-v3",
      prompt: "a cat",
      image_urls: ["file:///tmp/character.png"],
    }, "stable-key")).rejects.toThrow("apimart sealed catalog identity is missing");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails closed on an unsupported direct-submit body field", async () => {
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl });
    await expect(provider.submit({ model: "kling-v3", prompt: "a cat", duration: 3, mysteryKnob: true }, "stable-key"))
      .rejects.toThrow("apimart sealed catalog identity is missing");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("accepts typed image, video, and audio references only when each channel is projected", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(provider.buildRequest(input({
      modelId: "doubao-seedance-2.0",
      mode: "image_to_video",
      references: [
        { assetId: "image", contentHash: "i".repeat(64), version: 1, kind: "image" },
        { assetId: "video", contentHash: "v".repeat(64), version: 1, kind: "video" },
        { assetId: "audio", contentHash: "u".repeat(64), version: 1, kind: "audio" },
      ],
      parameters: {
        imageUrls: ["https://cdn.example/image.png"],
        videoUrls: ["https://cdn.example/video.mp4"],
        audioUrls: ["https://cdn.example/audio.wav"],
      },
    }))).toMatchObject({
      image_urls: ["https://cdn.example/image.png"],
      video_urls: ["https://cdn.example/video.mp4"],
      audio_urls: ["https://cdn.example/audio.wav"],
    });
  });
});

// V-1213 复验阻断：合同字段（query response_mapping 的 video_url）回显的是本次请求里的参考图，引擎 B 曾把它当产物落盘成 PNG。
// 用例取自验收线复现（vendor / 模型 / 合同形状照抄）；改前前三条红、改后绿。
describe("引擎 B 取产物：合同字段回显的参考图不当产物（V-1213）", () => {
  const REF = "https://fixture.invalid/reference.png";
  // 签名地址常没有扩展名：类型那道筛判不了，只剩「认得出回显」这一道——单独钉住它。
  const BARE_REF = "https://fixture.invalid/signed-reference";
  const VIDEO = "https://fixture.invalid/paid-result.mp4";
  function echoContractProvider() {
    const state = catalogFixture();
    state.vendors.forEach((vendor) => { vendor.key = "v1213"; });
    state.models.forEach((model) => { model.vendorKey = "v1213"; });
    for (const mapping of state.mappings) {
      mapping.vendorKey = "v1213";
      mapping.query = { method: "GET", path: "/v1/tasks/{{providerMeta.task_id}}", response_mapping: { status: "status", video_url: "output" } };
    }
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "echo-task" }] }), { status: 200 }));
    return createProvider({ vendorKey: "v1213", catalogReader: () => state, resolveConnection: () => ({ apiKey: "synthetic" }), fetchImpl: fetchImpl as unknown as typeof fetch });
  }
  // 合成渠道使用通用档 3、5、10 秒。另有真实渠道的 4 秒用例，不能把它的范围借给这里。
  const semantic = (imageUrls: string[], duration = 5) => input({
    providerId: "v1213", modelId: "kling-v3", mode: "image_to_video",
    references: [{ assetId: "synthetic-ref", contentHash: "c".repeat(64), version: 1, kind: "image", role: "character" }],
    parameters: { duration, imageUrls },
  });
  const context = (imageUrls: string[]) => ({ modelId: "kling-v3", mode: "image_to_video", parameters: { duration: 5, imageUrls } });

  it("通用档案不能把旧的 4 秒擅自改成 5 秒后发送", () => {
    expect(() => echoContractProvider().buildRequest(semantic([REF], 4))).toThrow(/duration/);
  });

  it.each([REF, BARE_REF])("同一进程提交过：提交时发出去的参考地址被记住，合同位置回显它 → 不落产物（%s）", async (ref) => {
    const provider = echoContractProvider();
    const request = semantic([ref]);
    const contextual = (provider as typeof provider & {
      submitWithContext: (request: unknown, idempotencyKey: string, semanticInput: ReturnType<typeof input>) => Promise<unknown>;
    }).submitWithContext;
    await contextual(provider.buildRequest(request), "synthetic-key", request);
    const result = await provider.materialize!({ context: {}, providerTaskId: "echo-task", raw: { status: "success", output: ref } });
    expect(result.outputs).toEqual([]);
  });

  it.each([REF, BARE_REF])("重启后（内存里没有这笔）：凭账本冻结合同的上下文认出回显 → 不落产物（%s）", async (ref) => {
    const result = await echoContractProvider().materialize!({ providerTaskId: "echo-task", raw: { status: "success", output: ref }, context: context([ref]) });
    expect(result.outputs).toEqual([]);
  });

  // 第二个形状照验收线「错误 PNG 落盘」复现：合同位置给 data:image/png，曾被定成 image 落进项目。
  it.each([REF, "data:image/png;base64,iVBORw0KGgo="])("参考地址对不上（授权快照换过 URL）：视频任务的合同位置给图片，按类型也不收（%s）", async (imageUrl) => {
    const result = await echoContractProvider().materialize!({ providerTaskId: "echo-task", raw: { status: "success", output: imageUrl }, context: context([]) });
    expect(result.outputs).toEqual([]);
  });

  it("对照：合同位置是真视频照常取回；看不出扩展名的地址按任务定种类为 video", async () => {
    const provider = echoContractProvider();
    const mp4 = await provider.materialize!({ providerTaskId: "echo-task", raw: { status: "success", output: VIDEO }, context: context([REF]) });
    expect(mp4.outputs.map((output) => ({ url: output.url, kind: output.kind }))).toEqual([{ url: VIDEO, kind: "video" }]);
    const bare = await provider.materialize!({ providerTaskId: "echo-task", raw: { status: "success", output: "https://fixture.invalid/signed-result" }, context: context([REF]) });
    expect(bare.outputs.map((output) => output.kind)).toEqual(["video"]);
  });

  it("种类跟着任务走：音频任务的合同位置给 .mp4 容器 → 收下且种类是 audio，不按扩展名改判成 video", () => {
    const outputs = readMaterializationOutputs({ status: "success", output: "https://fixture.invalid/voice.mp4" }, { responseMapping: { audio_url: "output" } }, "audio", new Set());
    expect(outputs.map((output) => ({ url: output.url, kind: output.kind }))).toEqual([{ url: "https://fixture.invalid/voice.mp4", kind: "audio" }]);
  });
});

// 2026-10-27：引擎 B 的第一闸（applyHeadlessParamDefaults）收的是与清单、第三闸、引擎 A 同一个 helper 产出的完整身份。
// 以前这里只递 archetypeId，自写能力合同（customCapabilityContract）声明的参考上限进不了第一闸；拒发时还被改写成
// 一句笼统的「catalog mapping defaults are invalid」。出网用的是注入的 fetchImpl（进程内记账，不出网、不花钱）。
describe("引擎 B 第一闸：自写能力合同的参考上限在出网前拒（与引擎 A 同一句）", () => {
  const { contract: customCapabilityContract } = projectDeclaredModel({
    modelKey: "custom-video-v1", labelZh: "Custom video", kind: "video",
    modes: [{
      taskKind: "image_to_video", sourceUrls: [], referenceParam: "image_urls", referenceShape: "array",
      referenceSlots: [{ kind: "image_ref", label: "Reference images", min: 1, max: 8, inputKey: "image_urls", asArray: true }],
      create: { method: "POST", path: "/v1/videos", body: { image_urls: "{{request.params.image_urls}}" } },
    }],
  }, "custom-relay");
  function customRelayCatalog(): CatalogState {
    const base = catalogFixture();
    return {
      ...base,
      vendors: [...base.vendors,
        { key: "custom-relay", name: "Custom relay", enabled: true, baseUrlHint: "https://relay.example", authType: "bearer", createdAt: "now", updatedAt: "now" }],
      models: [...base.models,
        { vendorKey: "custom-relay", modelKey: "custom-video-v1", kind: "video", enabled: true, labelZh: "Custom video", meta: { customCapabilityContract }, createdAt: "now", updatedAt: "now" }],
      mappings: [...base.mappings, {
        id: "custom-relay-image_to_video", vendorKey: "custom-relay", modelKey: "custom-video-v1", taskKind: "image_to_video",
        name: "Custom references", enabled: true,
        create: { method: "POST", path: "/v1/videos", body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}", image_urls: "{{request.params.image_urls}}" }, response_mapping: { task_id: "id" } },
        query: { method: "GET", path: "/v1/videos/{{providerMeta.task_id}}", response_mapping: { status: "status" } },
        createdAt: "now", updatedAt: "now",
      }],
    } as CatalogState;
  }
  const referencesOf = (count: number) => Array.from({ length: count }, (_, index) =>
    ({ assetId: `asset-${index + 1}`, contentHash: String(index + 1).padStart(64, "0"), version: 1, kind: "image" as const, role: "reference" as const }));
  const requestWith = (count: number) => {
    const references = referencesOf(count);
    return input({
      providerId: "custom-relay", modelId: "custom-video-v1", mode: "image_to_video", parameters: {},
      references, referenceUrls: approvedUrls(references.map((reference, index) => [reference, `https://cdn.example/reference-${index + 1}.png`] as const)),
    });
  };
  const providerWith = (fetchImpl: ReturnType<typeof vi.fn>) => createProvider({
    vendorKey: "custom-relay", resolveConnection: () => ({ apiKey: "relay-key" }),
    catalogReader: () => customRelayCatalog(), initialState: customRelayCatalog(), fetchImpl: fetchImpl as unknown as typeof fetch,
  });

  it("9 张参考：buildRequest 以「这个模型最多收 8张图片参考。」拒，不被改写成 defaults invalid，一次都没发", () => {
    const fetchImpl = vi.fn();
    const provider = providerWith(fetchImpl);
    let message = "";
    try {
      provider.buildRequest(requestWith(9));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(desktopT("modelConstraints.imageReferenceCapacity", { max: 8 }));
    expect(message).not.toContain("defaults are invalid");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("阳性对照：8 张照常投进 image_urls 并提交一次", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      expect((JSON.parse(String(init?.body)) as { image_urls?: unknown[] }).image_urls).toHaveLength(8);
      return new Response(JSON.stringify({ id: "relay-job-1" }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const provider = providerWith(fetchImpl);
    const requestInput = requestWith(8);
    const body = provider.buildRequest(requestInput);
    expect((body as { image_urls?: unknown[] }).image_urls).toHaveLength(8);
    const contextual = (provider as typeof provider & {
      submitWithContext: (request: unknown, idempotencyKey: string, semanticInput: ReturnType<typeof input>) => Promise<unknown>;
    }).submitWithContext;
    await expect(contextual(structuredClone(body), "relay-key-1", requestInput)).resolves.toMatchObject({ providerTaskId: "relay-job-1" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
