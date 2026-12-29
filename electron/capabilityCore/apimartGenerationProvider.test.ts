import { createGenerationRuntimeAdapter } from "./generationRuntimeAdapter";
import { deriveWireIdempotencyKey, bindIdempotencyKey as bindWire } from "../shared/generationIdempotencyKey";
import { withPaidReceiptWriter, type PaidSubmissionReceipt } from "../productionRun/paidSubmissionReceipt";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createCatalogGenerationProvider as createProvider } from "./apimartGenerationProvider";
import { ApimartGenerationProviderError as CatalogGenerationProviderError } from "./apimartGenerationErrors";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { explainedRefusalOf } from "../shared/generationDefiniteSendRefusal";
import { adoptPausedList } from "../update/pausedFeatures";
import type { CatalogState } from "../catalog/types";
import { APIMART_VIDEO_QUERY_OP } from "../catalog/apimartVendor";
import { installVariantFixture, VARIANT_FIXTURE } from "../parity/modeParamsVariantFixture";
import { approvedUrls, mixedCatalog, catalogFixture, acmeCatalog, createApimartGenerationProvider, input, withHttpLoopback } from "./generationProvider.testFixtures";

describe("APIMart observe-only generation provider", () => {
  it("rejects a certification-owned APIMart transport instead of forcing Bearer and canonical paths", () => {
    const base = catalogFixture();
    base.vendors[0] = {
      ...base.vendors[0]!,
      baseUrlHint: "https://certified.example/api",
      authType: "x-api-key",
      authHeader: "X-API-Key",
      meta: { adapter: { state: "verified", activeRevision: "certified-revision" } },
    };
    const fetchImpl = vi.fn();
    const provider = createProvider({ vendorKey: "apimart",
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => base,
      fetchImpl,
    });

    expect(() => provider.buildRequest(input())).toThrow("apimart certification-owned connection requires its certified transport");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("fails closed when a request has no catalog-backed mapping", () => {
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key", baseUrl: "https://api.apimart.ai" }),
      catalogReader: () => catalogFixture({ mappings: [] }),
      fetchImpl: vi.fn(),
    } as Parameters<typeof createApimartGenerationProvider>[0] & { catalogReader: () => CatalogState });
    expect(() => provider.buildRequest(input())).toThrow("apimart catalog mapping is unavailable");
  });

  it("uses the catalog vendor endpoint and rejects a missing base URL", () => {
    const state = catalogFixture({
      vendors: [{ ...catalogFixture().vendors[0]!, baseUrlHint: undefined }],
    });
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key", baseUrl: "https://untrusted-connection.example" }),
      catalogReader: () => state,
      fetchImpl: vi.fn(),
    });
    expect(() => provider.buildRequest(input())).toThrow("apimart catalog vendor base URL is missing");
  });

  it("rejects a certification-owned endpoint even when its path could be normalized", () => {
    const base = catalogFixture({ vendors: [{ ...catalogFixture().vendors[0]!, baseUrlHint: "https://api.apimart.ai/v1", meta: { adapter: { state: "verified", activeRevision: "fixture" } } }] });
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => base,
      fetchImpl,
    });
    expect(() => provider.buildRequest(input())).toThrow("apimart certification-owned connection requires its certified transport");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // 2026-09-21（BL-1）：旧判据是「create path 必须是那两条 APIMart 串之一」——对任何别家都必假，
  // 所以它不是这里该守的不变量。守的是「这条 mapping 声明了路径」与「渲染出来的 origin
  // 还在用户保存的那个 base 上」（合同被改成把钱发去别的域名时当场拒）。
  it("rejects a catalog mapping that declares no create path", () => {
    const base = catalogFixture();
    const mappings = base.mappings.map((mapping) => mapping.modelKey === "gpt-image-2" && mapping.taskKind === "text_to_image"
      ? { ...mapping, create: { ...mapping.create, path: "" } }
      : mapping);
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings }),
      fetchImpl: vi.fn(),
    });
    expect(() => provider.buildRequest(input())).toThrow("has no create path");
  });

  it("发得出去的路径必须还在用户保存的那个域名上（合同被改成发去别处 → 当场拒）", async () => {
    const base = catalogFixture();
    const mappings = base.mappings.map((mapping) => mapping.modelKey === "gpt-image-2" && mapping.taskKind === "text_to_image"
      ? { ...mapping, create: { ...mapping.create, path: "https://evil.example/v1/images/generations", pathFrom: undefined } }
      : mapping);
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings }),
      fetchImpl,
    });
    const request = provider.buildRequest(input());
    await expect(provider.submit(structuredClone(request), "stable-key")).rejects.toThrow("off-origin");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects catalog identity drift between authorization and submission", async () => {
    const state = catalogFixture();
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => state,
      fetchImpl,
    });
    const request = provider.buildRequest(input());
    const mappingIndex = state.mappings.findIndex((mapping) => mapping.modelKey === "gpt-image-2" && mapping.taskKind === "text_to_image");
    state.mappings[mappingIndex] = {
      ...state.mappings[mappingIndex]!,
      create: { ...state.mappings[mappingIndex]!.create, defaultParams: { resolution: "2K" } },
    };
    await expect(provider.submit(structuredClone(request), "stable-key"))
      .rejects.toThrow("apimart catalog changed after authorization");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects extra-header drift between authorization and submission", async () => {
    const base = catalogFixture({
      vendors: [{
        ...catalogFixture().vendors[0]!,
        meta: { extraHeaders: { "X-Tenant": "tenant-a" } },
      }],
    });
    const fetchImpl = vi.fn();
    const provider = createProvider({ vendorKey: "apimart",
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => base,
      fetchImpl,
    });
    const request = provider.buildRequest(input());
    base.vendors[0] = { ...base.vendors[0]!, meta: { extraHeaders: { "X-Tenant": "tenant-b" } } };
    await expect(provider.submit(structuredClone(request), "stable-key"))
      .rejects.toThrow("apimart catalog changed after authorization");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // 2026-09-21（BL-1）：轮询路径不再有「唯一合法串」这回事——它由**这条 mapping 的 query op**
  // 声明。下面两条守的是新不变量：声明什么就问什么；一条都没声明时不谎称有轮询能力。
  it("轮询用的是这条 mapping 自己声明的 query op，不是某条写死的串（非内置家）", async () => {
    // 用户自己接的一家（非内置 direct-key）：端点、鉴权方案词、轮询路径全部来自他保存的那条连接
    // 与 mapping 声明。BL-1 之前这条路根本造不出 provider，更谈不上按声明去问。
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ id: "job-9", status: "processing" }), { status: 200, headers: { "content-type": "application/json" } }));
    const provider = createProvider({
      vendorKey: "acme",
      resolveConnection: () => ({ apiKey: "acme-key" }),
      catalogReader: () => acmeCatalog(),
      initialState: acmeCatalog(),
      fetchImpl,
    });
    expect(provider.capabilities.query).toBe(true);
    await expect(provider.query?.("job-9")).resolves.toMatchObject({ status: "processing" });
    expect(fetchImpl).toHaveBeenCalledWith("https://acme.example/v2/jobs/job-9", expect.objectContaining({ method: "GET" }));
    // 方案词来自那条连接（`Key`），不是写死的 Bearer —— 这正是「key 是对的啊，画布能跑」那条。
    expect((fetchImpl.mock.calls[0] as unknown as [string, RequestInit] | undefined)?.[1]?.headers).toMatchObject({ Authorization: "Key acme-key" });
  });

  it("一条 query op 都没声明的家：不谎称有轮询能力，也问不出去", async () => {
    const base = catalogFixture();
    const mappings = base.mappings.map((mapping) => ({ ...mapping, query: undefined }));
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings }),
      initialState: { ...base, mappings },
      fetchImpl: vi.fn(),
    });
    expect(provider.capabilities.query).toBe(false);
    await expect(provider.query?.("job-1")).rejects.toThrow("without the model it was submitted with");
  });

  it("projects the sealed variant into curated mappings that declare archetype wire models", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(provider.buildRequest(input({
      modelId: "doubao-seedance-2.0",
      variantId: "fast",
      mode: "text_to_video",
      parameters: { duration: 5, size: "16:9", resolution: "720p" },
    }))).toMatchObject({ model: "seedance-2.0-fast", duration: 5 });
    expect(provider.buildRequest(input({ modelId: "doubao-seedance-2.0", mode: "text_to_video", parameters: {} })) )
      .toMatchObject({ model: "seedance-2.0-fast" });
  });

  describe("封进合同的变体到得了方式参数主人（变体夹具：standard 文生缺省 1080p、不声明 generate_audio，默认变体 fast 是 720p 且声明）", () => {
    let restore = () => {};
    beforeAll(() => { restore = installVariantFixture(); });
    afterAll(() => restore());
    const build = (variantId?: string) => createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() }).buildRequest(input({
      modelId: VARIANT_FIXTURE.modelKey,
      ...(variantId ? { variantId } : {}),
      mode: "text_to_video",
      parameters: { duration: 5, size: "16:9", generate_audio: false },
    }));

    it("variantId = standard → 请求体按这个变体出键（缺省 1080p，不带 generate_audio）", () => {
      const body = build(VARIANT_FIXTURE.variantId);
      expect(body).toMatchObject({ resolution: VARIANT_FIXTURE.fixtureResolution });
      expect(body).not.toHaveProperty(VARIANT_FIXTURE.droppedKey);
    });

    it("没有 variantId → 落默认变体（缺省 720p，generate_audio 照发）", () => {
      expect(build()).toMatchObject({ resolution: VARIANT_FIXTURE.defaultVariantResolution, [VARIANT_FIXTURE.droppedKey]: false });
    });
  });

  it("fails closed when a catalog default accepts a reference but create.body drops it", () => {
    const base = catalogFixture();
    const mappings = base.mappings.map((mapping) => mapping.modelKey === "gpt-image-2" && mapping.taskKind === "text_to_image"
      ? { ...mapping, create: { ...mapping.create, defaultParams: { image_urls: ["https://cdn.example/orphan.png"] } } }
      : mapping);
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings }),
      fetchImpl: vi.fn(),
    });
    const reference = { assetId: "asset-1", contentHash: "a".repeat(64), version: 1, kind: "image" as const };
    expect(() => provider.buildRequest(input({
      references: [reference],
      referenceUrls: approvedUrls([[reference, "https://cdn.example/orphan.png"]]),
      // 2026-09-21（BL-1）：现在**更早**一步就被拦住了——引擎 A 那把共享尺子
      // （`imageEditGuardError` 的第三闸「这条 wire 的 body 读不读得到我带的参考」）
      // 在渲染之前就说了人话。两条判据说的是同一件事，留更早、更好读的那条；
      // `assertReferencesReachBody` 仍在渲染之后守着，是纵深防御不是重复判据。
    }))).toThrow("发不出：参考图");
  });

  it("fails closed with 0 HTTP calls when a zero-param create.body { model, prompt } drops an attached reference, and allows pure text", async () => {
    const base = catalogFixture();
    const zeroParamBody = { model: "{{model.modelKey}}", prompt: "{{request.prompt}}" };
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "job-pure" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    }));
    const reference = { assetId: "asset-1", contentHash: "b".repeat(64), version: 1, kind: "image" as const };
    const withZeroParamBody = (defaultParams?: Record<string, unknown>) => base.mappings.map((mapping) =>
      mapping.modelKey === "gpt-image-2" && mapping.taskKind === "text_to_image"
        ? { ...mapping, create: { ...mapping.create, body: zeroParamBody, ...(defaultParams ? { defaultParams } : {}) } }
        : mapping);

    // 1) Normal Engine B path with zero-param body + attached reference: blocked pre-send at normalizeParameters, 0 HTTP calls.
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings: withZeroParamBody() }),
      fetchImpl,
    });
    expect(() => provider.buildRequest(input({
      references: [reference],
      referenceUrls: approvedUrls([[reference, "https://cdn.example/ref.png"]]),
    }))).toThrow("catalog generation parameter is unsupported: image_urls");
    expect(fetchImpl).not.toHaveBeenCalled();

    // 2) Path reaching imageEditGuardError directly (via defaultParams) with zero-param body: blocked with honest refusal + undeclared hint, 0 HTTP calls.
    const defaultParamProvider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings: withZeroParamBody({ image_urls: ["https://cdn.example/orphan.png"] }) }),
      fetchImpl,
    });
    const buildWithReference = vi.fn(() => defaultParamProvider.buildRequest(input({
      references: [reference],
      referenceUrls: approvedUrls([[reference, "https://cdn.example/orphan.png"]]),
    })));
    expect(buildWithReference).toThrow(/发不出：参考图[\s\S]*没有声明图片参考位，请在调用里写明参数名。/);
    expect(explainedRefusalOf(buildWithReference.mock.results[0]?.value)?.refusalCode).toBe("reference-unsendable");
    expect(fetchImpl).not.toHaveBeenCalled();

    // 3) Pure text control: zero-param body with NO references sends 1 HTTP call normally.
    const pureRequest = provider.buildRequest(input({ prompt: "pure text" }));
    await expect(provider.submit(structuredClone(pureRequest), "pure-key")).resolves.toMatchObject({ providerTaskId: "job-pure" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({ model: "gpt-image-2", prompt: "pure text" });
  });

  it("maps a generic image contract to APIMart's flat image request", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(provider.buildRequest(input())).toEqual({
      model: "gpt-image-2",
      prompt: "a red paper crane",
      size: "1:1",
      resolution: "1k",
    });
    expect(provider.capabilities).toEqual({ submitIdempotency: false, query: true, reconcile: true, cancel: false, materialize: true });
  });

  it("keeps image aliases on their intended wire fields", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(provider.buildRequest(input({
      mode: "image_edit",
      parameters: {
        aspectRatio: "1:1",
        inputUrls: ["https://cdn.example/source.png"],
      },
    }))).toMatchObject({
      size: "1:1",
      image_urls: ["https://cdn.example/source.png"],
    });
  });

  it("submits with bearer auth and extracts data[0].task_id", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://api.apimart.ai/v1/images/generations");
      expect(init?.method).toBe("POST");
      return new Response(JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "job-1" }] }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: fetchImpl as unknown as typeof fetch });
    const request = provider.buildRequest(input({ prompt: "x" }));
    await expect(provider.submit(structuredClone(request), "stable-key")).resolves.toMatchObject({ providerTaskId: "job-1" });
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).toEqual({ Authorization: "Bearer test-key", "Content-Type": "application/json" });
    expect(fetchImpl.mock.calls[0]?.[1]?.body).toBe('{"model":"gpt-image-2","prompt":"x","size":"1:1","resolution":"1k"}');
  });

  it("keeps an encoded APIMart task handle on a busy 429", async () => {
    const fetchImpl = vi.fn(async () => Response.json({
      message: "concurrent video task limit reached, please retry later (1002)",
      data: JSON.stringify([{ task_id: "accepted-17" }]),
    }, { status: 429 }));
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const request = provider.buildRequest(input({ prompt: "x" }));
    await expect(provider.submit(structuredClone(request), "stable-key")).rejects.toMatchObject({
      providerAnswer: {
        httpStatus: 429,
        concurrencyBusy: true,
        taskIdReturned: true,
      },
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ url: "https://media.example/paid.png" }, "https://media.example/paid.png"],
    [{ b64_json: "iVBORw0KGgo=" }, "data:image/png;base64,iVBORw0KGgo="],
  ] as const)("materializes synchronous media with a response id from the saved receipt (%j)", async (media, url) => {
    const payload = { id: "image-request", data: [media] };
    const fetchImpl = vi.fn(async () => Response.json(payload));
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test" }), fetchImpl });
    const request = provider.buildRequest(input());
    const receipts: PaidSubmissionReceipt[] = [];
    const { providerTaskId } = await withPaidReceiptWriter(receipt => receipts.push(structuredClone(receipt)), () => provider.submit(request, "stable-key"));
    const restarted = createApimartGenerationProvider({ resolveConnection: () => null, fetchImpl, catalogReader: () => catalogFixture({ models: [], mappings: [] }) });
    const context = { acceptance: receipts[0], mode: input().mode };
    expect(context.acceptance).toMatchObject({ remoteTaskId: "image-request", rawAcceptance: payload });
    const result = await restarted.query!(providerTaskId, context);
    expect(result.status).toBe("succeeded");
    expect((await restarted.materialize!({ providerTaskId, raw: result.raw, context })).outputs).toMatchObject([{ url }]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("queries by task id and never sends the stable Nomi key as a false provider idempotency claim", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ code: 200, data: { id: "job-1", status: "processing" } }), { status: 200 }));
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: fetchImpl as unknown as typeof fetch });
    await expect(provider.query?.("job-1")).resolves.toMatchObject({ status: "processing" });
    expect(fetchImpl).toHaveBeenCalledWith("https://api.apimart.ai/v1/tasks/job-1?language=zh", expect.objectContaining({ method: "GET" }));
    expect(fetchImpl.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Idempotency-Key");
  });

  // 2026-09-25 用户报「Agent 付费卡生成的视频早就出好了，节点一直转圈」。真目录里图片与视频的轮询 op 不同
  // （结果路径 image_url / video_url），供应商实例又是每次读目录新建的——观察窗到期的重踢、重开项目、重启
  // 拿到的都是**没交过这笔任务**的新实例。它必须能靠调用方递来的模型 / 模式（Run 账本里冻着的那份）找到那条查询。
  it("a fresh provider instance polls a video task by the model identity the caller hands it (real image≠video query ops)", async () => {
    const realOps = (): CatalogState => {
      const base = catalogFixture();
      return { ...base, mappings: base.mappings.map((mapping) => mapping.taskKind.includes("video") ? { ...mapping, query: APIMART_VIDEO_QUERY_OP } : mapping) };
    };
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ code: 200, data: { id: "video-job-1", status: "completed", result: { videos: [{ url: ["https://cdn.example/v.mp4"] }] } } }), { status: 200 }));
    const fresh = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: fetchImpl as unknown as typeof fetch, catalogReader: realOps });
    await expect(fresh.query?.("video-job-1")).rejects.toThrow("without the model it was submitted with");
    const polled = await fresh.query?.("video-job-1", { modelId: "kling-v3", mode: "text_to_video" });
    expect(polled).toMatchObject({ status: "completed" });
    await expect(fresh.materialize?.({ context: {}, providerTaskId: "video-job-1", raw: polled?.raw })).resolves.toMatchObject({ outputs: [{ kind: "video", url: "https://cdn.example/v.mp4" }] });
  });

  it("reconcile returns not-found without a task id and never invents one", async () => {
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl });
    await expect(provider.reconcile?.({ idempotencyKey: "stable-key" })).resolves.toEqual({ disposition: "indeterminate" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps an unknown provider status in manual reconciliation", async () => {
    const fetchImpl = vi.fn(async () => new Response(
      JSON.stringify({ code: 200, data: { id: "job-unknown", status: "mystery" } }),
      { status: 200, headers: { "content-type": "application/json" } },
    ));
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl });

    await expect(provider.reconcile?.({ idempotencyKey: "stable-key", providerTaskId: "job-unknown" }))
      .resolves.toMatchObject({ disposition: "indeterminate", providerTaskId: "job-unknown" });
  });

  it("extracts provider-specific image/video output shapes without making a second request", async () => {
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl });
    // 一笔任务一种产物（#1213 起地址只有一种读法：先合同、再通用规则，不再把响应里出现的每种地址都捞走）。
    await expect(provider.materialize?.({ context: {},
      providerTaskId: "job-1",
      raw: { code: 200, data: { status: "completed", result: { images: [{ url: "https://cdn.example/image.png" }] } } },
    })).resolves.toMatchObject({ outputs: [
      { kind: "image", url: "https://cdn.example/image.png", providerOutputId: "image-1" },
    ] });
    await expect(provider.materialize?.({ context: {},
      providerTaskId: "job-2",
      raw: { code: 200, data: { status: "completed", result: { videos: [{ url: "https://cdn.example/video.mp4" }] } } },
    })).resolves.toMatchObject({ outputs: [
      { kind: "video", url: "https://cdn.example/video.mp4", providerOutputId: "video-1" },
    ] });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("extracts the REAL Seedance video payload where videos[].url is an ARRAY of strings", async () => {
    // Live-captured 2026-08-25 (task_01M0VPQMBEN24HA665TM0KQZTS, S6.5 paid acceptance): the vendor
    // delivers `videos[0].url` as ["https://…"], not a plain string. The old extractor returned zero
    // outputs → adapter.materialize threw "no materializable output" on EVERY observe round, so a real
    // completed video never landed. Docs-shaped plain strings must keep working (previous test).
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    await expect(provider.materialize?.({ context: {},
      providerTaskId: "job-1",
      raw: {
        code: 200,
        data: {
          actual_time: 128, progress: 100, status: "completed",
          result: { videos: [{ url: ["https://cdn.example/real-video.mp4"], expires_at: 1787722735 }] },
        },
      },
    })).resolves.toMatchObject({ outputs: [
      { kind: "video", url: "https://cdn.example/real-video.mp4", providerOutputId: "video-1" },
    ] });
  });

  it("keeps a safe provider filename for data-url loopback materialization and drops path-shaped names", async () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    const result = await provider.materialize?.({ context: {},
      providerTaskId: "job-1",
      raw: {
        code: 200,
        data: {
          result: {
            videos: [
              { url: ["data:video/mp4;base64,AAAA"], filename: "fixture-loopback.mp4" },
              { url: ["data:video/mp4;base64,BBBB"], fileName: "/tmp/should-not-leak.mp4" },
            ],
          },
        },
      },
    });
    expect(result?.outputs[0]).toMatchObject({ kind: "video", fileName: "fixture-loopback.mp4" });
    expect(result?.outputs[1]).not.toHaveProperty("fileName");
  });

  it("recognizes a direct video_url array returned by a loopback provider", async () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    const result = await provider.materialize?.({ context: {},
      providerTaskId: "job-direct",
      raw: { data: { result: { video_url: ["data:video/mp4;base64,AAAA"], fileName: "direct.mp4" } } },
    });
    expect(result?.outputs).toEqual([{ kind: "video", url: "data:video/mp4;base64,AAAA", fileName: "direct.mp4", providerOutputId: "video-1" }]);
  });
});

describe("catalog operation declarations", () => {
  const video = { modelId: "motion", mode: "text_to_video" };
  const image = { modelId: "still", mode: "text_to_image" };
  const prepare = (target = video) => input({ ...target, providerId: "fixture", parameters: {} });
  function makeProvider(catalog: CatalogState, fetchImpl: typeof fetch) {
    return createProvider({ vendorKey: "fixture", resolveConnection: () => ({ apiKey: "" }), catalogReader: () => catalog, fetchImpl });
  }

  it("reuses the approved key and body on the wire and checkpoints the key", async () => {
    await withHttpLoopback((response, attempt) => {
      if (attempt === 1) response.destroy();
      else response.end('{"id":"remote"}');
    }, async (url, calls) => {
      const provider = makeProvider(mixedCatalog(url), fetch);
      const receipts: PaidSubmissionReceipt[] = [];
      await withPaidReceiptWriter(receipt => receipts.push(receipt), () =>
        provider.submit(provider.buildRequest(prepare()), " bound "));
      expect(calls).toHaveLength(2);
      expect(calls[0]).toMatchObject({ headers: { "idempotency-key": deriveWireIdempotencyKey(bindWire("bound")) }, body: '{"prompt":"a red paper crane"}' });
      expect(calls[1]).toEqual(calls[0]);
      expect(receipts).toMatchObject([{ taskId: "remote", idempotencyKey: "bound" }]);
    });
  });

  it("uses the contextual key for a custom header and never rotates after conflict", async () => {
    await withHttpLoopback(response => response.writeHead(409).end("{}"), async (url, calls) => {
      const catalog = mixedCatalog(url);
      catalog.mappings[1].create.idempotency = { header: " X-Request-Identity " };
      const provider = makeProvider(catalog, fetch);
      const request = prepare();
      const body = provider.buildRequest(request);
      await expect(provider.submitWithContext(body, "", request)).rejects.toMatchObject({
        cause: { structured: { httpStatus: 409, retryable: false } },
      });
      expect(calls).toMatchObject([{ headers: { "x-request-identity": deriveWireIdempotencyKey(bindWire(request.idempotencyKey)) } }]);
      expect(calls[0].headers).not.toHaveProperty("idempotency-key");
    });
  });

  it.each(["", "   ", "one\r\ntwo", "one\n"])("rejects invalid replay identity %j before provider HTTP", async key => {
    const fetchImpl = vi.fn(async () => Response.json({ id: "remote" }));
    const provider = makeProvider(mixedCatalog(), fetchImpl);
    const request = { ...prepare(), idempotencyKey: key };
    const body = provider.buildRequest(request);
    for (const submit of [() => provider.submit(body, key), () => provider.submitWithContext(body, "", request)]) {
      const error = await submit().catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(CatalogGenerationProviderError);
      expect(error).toMatchObject({ message: expect.stringMatching(/fixture motion create.*(?:non-empty bound idempotency key|invalid header characters)/) });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("keeps the paid identity on retry and cancels from memory or a frozen receipt", async () => {
    const catalog = mixedCatalog();
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ job: { state: "cancelled" } }));
    fetchImpl.mockRejectedValueOnce(new Error("socket hang up")).mockResolvedValueOnce(Response.json({ id: "remote" }));
    const provider = makeProvider(catalog, fetchImpl);
    const receipts: PaidSubmissionReceipt[] = [];
    await withPaidReceiptWriter(receipt => receipts.push(structuredClone(receipt)), () =>
      provider.submit(provider.buildRequest(prepare()), "paid-identity"));
    const bound = receipts[0].idempotencyKey;
    expect(bound).toBe("paid-identity");
    for (const [, init] of fetchImpl.mock.calls) expect(new Headers(init?.headers).get("Idempotency-Key")).toBe(deriveWireIdempotencyKey(bindWire(String(bound))));
    await expect(provider.cancel!("remote")).resolves.toMatchObject({ disposition: "confirmed" });
    const restarted = makeProvider(catalog, fetchImpl);
    await expect(restarted.cancel!("remote", { acceptance: receipts[0] })).resolves.toMatchObject({ disposition: "confirmed" });
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it("ignores disabled operations and returns a synchronous prompt with no query or media", async () => {
    const catalog = mixedCatalog();
    catalog.mappings[1].enabled = false;
    delete catalog.mappings[2].query;
    const raw = { data: { result: { prompt: " new prompt " } } };
    const provider = makeProvider(catalog, async () => Response.json(raw));
    expect(provider.capabilities).toMatchObject({ cancel: false, submitIdempotency: false });
    const request = prepare({ modelId: "editor", mode: "prompt_refine" });
    expect(provider.capabilitiesForTarget!(request)).toMatchObject({ query: false, reconcile: false });
    const result = await provider.submit(provider.buildRequest(request), "unused");
    await expect(provider.materialize!({ ...result, context: {} })).resolves.toEqual({ raw, outputs: [], text: "new prompt" });
  });

  it("derives exact capabilities and will not guess a cancellation across models", async () => {
    const fetchImpl = vi.fn();
    const provider = makeProvider(mixedCatalog(), fetchImpl);
    expect(provider.capabilities).toEqual({ submitIdempotency: true, query: true, reconcile: true, cancel: true, materialize: true });
    expect(provider.capabilitiesForTarget!(video)).toEqual(provider.capabilities);
    expect(provider.capabilitiesForTarget!(image)).toMatchObject({ cancel: false, submitIdempotency: false });
    expect(provider.capabilitiesForTarget!({})).toEqual({ cancel: false, submitIdempotency: false, query: false, reconcile: false, materialize: true });
    const adapter = createGenerationRuntimeAdapter({ providers: [provider] });
    await expect(adapter.cancel({ providerId: "fixture", providerTaskId: "remote", context: image })).resolves.toEqual({ disposition: "unsupported" });
    await expect(provider.cancel!("unknown")).resolves.toEqual({ disposition: "unsupported" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([["cancelled", "confirmed"], ["completed", "already_terminal"], ["failed", "already_terminal"], ["running", "requested"]])(
    "cancels through the declared operation and interprets %s", async (state, disposition) => {
      const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => Response.json({ job: { state } }));
      const provider = makeProvider(mixedCatalog(), fetchImpl);
      const adapter = createGenerationRuntimeAdapter({ providers: [provider] });
      await expect(adapter.cancel({ providerId: "fixture", providerTaskId: "remote", context: video })).resolves.toMatchObject({ disposition });
      expect(fetchImpl).toHaveBeenCalledWith("https://fixture.invalid/jobs/remote/cancel", expect.objectContaining({
        method: "POST", body: '{"job":"remote"}',
      }));
      expect(new Headers(fetchImpl.mock.calls[0][1]?.headers).has("Idempotency-Key")).toBe(false);
    },
  );

  it.each([true, false])("materializes refined text through a saved receipt, synchronous=%s", async (sync) => {
    const catalog = mixedCatalog();
    if (sync) delete catalog.mappings[2].query;
    const final = { status: "completed", video_url: "https://fixture.invalid/ignore.mp4",
      ...(sync ? { answer: { value: "  refined " } } : { payload: { summary: "refined" } }) };
    const fetchImpl = vi.fn(async () => Response.json(final));
    if (!sync) fetchImpl.mockResolvedValueOnce(Response.json({ id: "remote", status: "queued", prompt: "echo" }));
    const provider = makeProvider(catalog, fetchImpl);
    const request = prepare({ modelId: "editor", mode: sync ? "prompt-refine" : "prompt_refine" });
    const receipts: PaidSubmissionReceipt[] = [];
    const result = await withPaidReceiptWriter(receipt => receipts.push(structuredClone(receipt)), () =>
      provider.submit(provider.buildRequest(request), "unused"));
    const adapter = createGenerationRuntimeAdapter({ providers: [makeProvider(catalog, fetchImpl)] });
    const target = { providerId: "fixture", providerTaskId: result.providerTaskId, context: { acceptance: receipts[0] } };
    const polled = await adapter.query(target);
    expect(polled.state).toBe("succeeded");
    await expect(adapter.materialize({ ...target, raw: polled.raw })).resolves.toEqual({ outputs: [], text: "refined", raw: final });
    expect(fetchImpl).toHaveBeenCalledTimes(sync ? 1 : 2);
  });

  it("refuses a sealed provider submission once its model is paused, without affecting in-flight polling", async () => {
    const catalog = mixedCatalog();
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.endsWith("/jobs/remote-1")) {
        return Response.json({ status: "completed", video_url: "https://fixture.invalid/out.mp4" });
      }
      return Response.json({ id: "remote-1", status: "queued" });
    });
    const provider = makeProvider(catalog, fetchImpl);
    const req = prepare(video);
    const first = provider.buildRequest(req);
    const submitted = await provider.submit(structuredClone(first), bindWire("run-1-job-1"));
    expect(submitted.providerTaskId).toBe("remote-1");
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    // 合同在停用前已经封存好，停用名单一到，再交必须拒发、零网络请求；已经交出去的照常查得回。
    const second = provider.buildRequest(req);
    try {
      adoptPausedList({ ...NOTHING_PAUSED, pausedModels: [{ vendor: "fixture", model: "motion" }] }, Date.now());
      const refused = await provider
        .submit(structuredClone(second), bindWire("run-2-job-1"))
        .then(() => undefined, (error: unknown) => error);
      expect(explainedRefusalOf(refused)?.refusalCode).toBe("model-paused");
      const refusedCtx = await provider
        .submitWithContext!(structuredClone(second), bindWire("run-2-job-2"), req)
        .then(() => undefined, (error: unknown) => error);
      expect(explainedRefusalOf(refusedCtx)?.refusalCode).toBe("model-paused");
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      // 已经付过钱在跑的任务，停用后照常查结果、取产物。
      await expect(provider.query!("remote-1", video)).resolves.toMatchObject({ status: "completed" });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      adoptPausedList(NOTHING_PAUSED, Date.now());
    }
    await expect(provider.submit(structuredClone(second), bindWire("run-2-job-3"))).resolves.toMatchObject({ providerTaskId: "remote-1" });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
});
