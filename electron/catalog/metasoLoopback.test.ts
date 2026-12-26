import { createHash, randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import { expect, it, vi } from "vitest";
import { createCatalogGenerationProvider } from "../capabilityCore/apimartGenerationProvider";
import { input, withHttpLoopback } from "../capabilityCore/generationProvider.testFixtures";
import { productionGenerationProviderIdempotencyKey } from "../productionRun/productionGenerationAuthorization";
import { withPaidReceiptWriter, type PaidSubmissionReceipt } from "../productionRun/paidSubmissionReceipt";
import { applyRequestTransformSync } from "../tasks/requestTransforms";
import { METASO_IMAGE_MODELS } from "./metasoImages";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";
import { fetchMetasoAvailableModels, METASO_VENDOR_SEED, metasoTailFrameUrl } from "./metasoVendor";
import { fetchMetasoCreditTransactions, fetchMetasoTaskUsage, parseMetasoErrorEnvelope } from "./metasoAccounting";

const apiKey = "metaso-loopback-test-key";
const vendorKey = METASO_VENDOR_SEED.key;
const root = "/api/minimax/v2/";
const prompt = "清晨茶园，镜头缓慢向前";
const model = "MiniMax-H3";
const content = [{ type: "text", text: "茶园" }];
const sample = {
  model, content: [{ type: "text", text: prompt }], ratio: "16:9", duration: 4, resolution: "480p",
  fast_mode: false, context_ir_enabled: false, generate_audio: true, generate_tail_frame: false, aigc_watermark: false,
};
const videoUrl = "https://example.invalid/v/content?expires=123&signature=a%2Bb";
const sourceImage = "https://example.invalid/source.jpg";
const imageUrl = "https://example.invalid/still.jpg";

/** 产品真实键：与画布提交 / 生产 Run 同一个生成函数（含 jobId 里再带一遍 runId 的长形状），不是 36 字符的 UUID。 */
function productionKey(shotId?: string) {
  const runId = `run-${randomUUID()}`;
  const contractHash = createHash("sha256").update(randomUUID()).digest("hex");
  return productionGenerationProviderIdempotencyKey(runId, contractHash, 1, shotId);
}
/** 独立于产品实现的线上期望值：内部键的 sha256 十六进制（定长 64）。 */
const wireOf = (key: string) => createHash("sha256").update(key).digest("hex");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
/** 秘塔文档：Idempotency-Key 不得超过 128 个字符，超长回 400 信封（2026-12-16 真跑取证原话）。 */
function metasoDocValidated(respond: (response: ServerResponse, attempt: number) => void) {
  return (response: ServerResponse, attempt: number) => {
    const key = response.req.headers["idempotency-key"];
    if (typeof key === "string" && key.length > 128) {
      response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({
        type: "error", error: { type: "bad_request_error", message: "Idempotency-Key 不能超过 128 个字符 (2013)", http_code: "400" }, request_id: "loopback",
      }));
      return;
    }
    // 出图口另有一条：不是标准 UUID 就退（2026-12-25 真跑取证原话）。
    if (response.req.url?.endsWith("/image_generation") && typeof key === "string" && !UUID.test(key)) {
      response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({
        type: "error", error: { type: "bad_request_error", message: "请求编号无效", http_code: "400" }, request_id: "loopback",
      }));
      return;
    }
    respond(response, attempt);
  };
}

function localFetch(origin: string, expectedOrigin = METASO_VENDOR_SEED.baseUrl): typeof fetch {
  return (target, init) => {
    const url = new URL(String(target));
    expect(url.origin).toBe(expectedOrigin);
    return fetch(origin + url.pathname + url.search, { ...init, redirect: "error" });
  };
}

function createProvider(origin: string, fetchImpl = localFetch(origin)) {
  const { state } = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "now");
  return createCatalogGenerationProvider({ vendorKey, resolveConnection: () => ({ apiKey }), catalogReader: () => state, fetchImpl });
}
function request(modelId = model, mode = "text_to_video", modeId = "t2v", parameters: Record<string, unknown> = {
  resolution: "480p", duration: 4, aspect_ratio: "16:9",
}) {
  return input({ providerId: vendorKey, modelId, mode, modeId, parameters, prompt: modelId === model ? prompt : "茶园", idempotencyKey: productionKey() });
}

const videoCases = [
  { model: "happywan", resolution: "1080p", duration: 45, modeId: "last", media: { last_frame_url: imageUrl },
    part: { type: "image_url", role: "last_frame", image_url: { url: imageUrl } } },
  { model: "seedance-2.0-mini", resolution: "480p", duration: 4, modeId: "first", media: { first_frame_url: imageUrl },
    part: { type: "image_url", role: "first_frame", image_url: { url: imageUrl } } },
  { model: "seedance-2.0-fast", resolution: "720p", duration: 5, modeId: "ref", media: { reference_image_urls: [imageUrl] },
    part: { type: "image_url", role: "reference_image", image_url: { url: imageUrl } } },
  { model: "seedance-2.0", resolution: "4k", duration: 15, modeId: "ref", media: { reference_video_urls: [videoUrl] },
    part: { type: "video_url", role: "reference_video", video_url: { url: videoUrl } } },
  { model: "seedance-2.5", resolution: "1080p", duration: 30, modeId: "ref", media: { reference_audio_urls: ["https://example.invalid/song.mp3"] },
    part: { type: "audio_url", role: "reference_audio", audio_url: { url: "https://example.invalid/song.mp3" } } },
];
const examples = [
  ...videoCases.map(({ model, resolution, duration, modeId, media, part }) => ({
    title: model, path: "video_generation",
    make: () => request(model, "image_to_video", modeId, {
      ...media, resolution, duration, return_last_frame: true, aspect_ratio: "4:3",
      ...(model === "happywan" ? { generate_audio: false, seed: 0, watermark: true } : {}),
    }),
    expected: { model, resolution, duration, ratio: "4:3", content: [...content, part], generate_tail_frame: true,
      ...(model === "happywan" ? { model_parameters: { generate_audio: false, seed: 0, output_format: "mp4" }, aigc_watermark: true } : {}) },
  })),
  { title: "A", make: () => request(), path: "video_generation", expected: sample },
  { title: "A with Context IR and switches", make: () => request(model, "text_to_video", "t2v", {
      ...request().parameters, context_ir_enabled: true, watermark: true, return_last_frame: true,
    }), path: "video_generation", expected: { ...sample, context_ir_enabled: true, aigc_watermark: true, generate_tail_frame: true } },
  { title: "B independent enhancement", make: () => request("MiniMax-H3-Context-IR", "prompt_refine", "", { duration: 4, aspect_ratio: "16:9" }),
    path: "h3_context_ir", expected: { model, content, duration: 4, ratio: "16:9" } },
  { title: "B source task", make: () => request("MiniMax-H3-Regeneration", "text_to_video", "source_task", { source_task_id: "src-1" }),
    path: "video_regeneration", expected: { model, resolution: "2K", source_task_id: "src-1", aigc_watermark: false } },
  { title: "B source video", make: () => request("MiniMax-H3-Regeneration", "image_to_video", "source_file", { base_video_url: "mm_file://base-1" }),
    path: "video_regeneration", expected: { model, resolution: "2K", aigc_watermark: false,
      content: [...content, { type: "video_url", video_url: { url: "mm_file://base-1" }, role: "base_video" }] } },
  { title: "mixed frames and stills", make: () => request(model, "image_to_video", "", {
      resolution: "480p", duration: 4, first_frame_url: sourceImage, last_frame_url: imageUrl, reference_image_urls: [imageUrl],
    }), path: "video_generation", expected: { ...sample, ratio: "adaptive", content: [...sample.content,
      { type: "image_url", role: "first_frame", image_url: { url: sourceImage } },
      { type: "image_url", role: "last_frame", image_url: { url: imageUrl } },
      { type: "image_url", role: "reference_image", image_url: { url: imageUrl } }] } },
  { title: "image custom size", make: () => request("MiniMax-H3-Image", "text_to_image", "t2i", { size: "900x900", aspect_ratio: "3:2" }),
    path: "image_generation", expected: { model: "MiniMax-H3-Image", prompt: "茶园", size: "900x900", output_format: "jpeg", output_compression: 95, enhance_prompt: true } },
  { title: "image preset", make: () => request("MiniMax-H3-Image", "text_to_image", "t2i", { aspect_ratio: "3:2", resolution: "4K" }),
    path: "image_generation", expected: { model: "MiniMax-H3-Image", prompt: "茶园", size: "5024x3360", output_format: "jpeg", output_compression: 95, enhance_prompt: true } },
  { title: "image", make: () => request("MiniMax-H3-Image", "text_to_image", "t2i", {}),
    path: "image_generation", expected: { model: "MiniMax-H3-Image", prompt: "茶园", size: "2560x1440", output_format: "jpeg", output_compression: 95, enhance_prompt: true } },
  { title: "image edit", make: () => request("MiniMax-H3-Image", "image_edit", "edit", { images: [sourceImage], output_format: "png" }),
    path: "image_generation", expected: { model: "MiniMax-H3-Image", prompt: "茶园", size: "2560x1440", output_format: "png", enhance_prompt: true, images: [{ image_url: sourceImage }] } },
];

it.each(examples)("delivers $title through the seeded provider", async ({ make, path, expected }) => {
  const image = path === "image_generation";
  const refine = path === "h3_context_ir";
  const tail = "generate_tail_frame" in expected && expected.generate_tail_frame;
  const resultUrl = tail ? METASO_VENDOR_SEED.baseUrl + root + "video_generation/job/content?signature=a%2Bb" : videoUrl;
  const task = { id: "job", status: "succeeded", ...(image
    ? { content: { url: imageUrl, file_id: "file-1" }, enhanced_prompt: "enhanced", seed: 0 }
    : refine ? { content: { prompt: "refined" } } : { content: { url: resultUrl }, result_prompt: "final" }) };
  await withHttpLoopback(metasoDocValidated((response, attempt) => {
    if (attempt === 4) return response.writeHead(200, { "content-type": "image/jpeg" }).end("jpeg");
    response.end(JSON.stringify(attempt === 1 ? { task_id: "job" } : attempt === 2 ? { task } : { status: "cancelled" }));
  }), async (origin, calls) => {
    const provider = createProvider(origin);
    const req = make();
    expect(provider.capabilitiesForTarget!(req)).toMatchObject({ submitIdempotency: true, cancel: !image, query: true });
    const body = provider.buildRequest(req);
    const result = await provider.submitWithContext!(body, req.idempotencyKey, req);
    expect(result.providerTaskId).toBe("job");
    const polled = await provider.query!("job");
    expect(polled.status).toBe("succeeded");
    const final = await provider.materialize!({ providerTaskId: "job", raw: polled.raw, context: {} });
    if (refine) expect(final).toMatchObject({ text: "refined", outputs: [] });
    else expect(final.outputs).toMatchObject([{ kind: image ? "image" : "video", url: image ? imageUrl : resultUrl }]);
    expect(final.raw).toEqual({ task });
    if (image) {
      const mapping = METASO_IMAGE_MODELS[0].mappings.find(row => row.taskKind === req.mode)!;
      const fields = mapping.query.response_mapping;
      for (const [field, value] of Object.entries({ image_url: imageUrl, file_id: "file-1", enhanced_prompt: "enhanced", seed: 0 })) {
        expect(final.raw).toHaveProperty(String(fields?.[field]), value);
      }
      expect(await provider.cancel!("job")).toMatchObject({ disposition: "unsupported" });
    } else expect(await provider.cancel!("job")).toMatchObject({ disposition: "confirmed" });
    expect(calls).toHaveLength(image ? 2 : 3);
    for (const call of calls) expect(call.headers.authorization).toBe(`Bearer ${apiKey}`);
    expect(calls[0]).toMatchObject({ method: "POST", url: root + path, headers: { "idempotency-key": image ? expect.stringMatching(UUID) : wireOf(req.idempotencyKey) } });
    expect(JSON.parse(calls[0].body)).toStrictEqual(expected);
    expect(calls[1].method).toBe("GET");
    expect(calls[1].url?.split("?")[0]).toBe(root + "query/" + (image ? "image_generation" : "video_generation") + "/job");
    expect(String(calls[0].headers["idempotency-key"]).length).toBeLessThanOrEqual(128);
    if (!image) expect(calls[2]).toMatchObject({ method: "DELETE", url: root + "video_generation/job" });
    if (tail) {
      const response = await localFetch(origin)(metasoTailFrameUrl(resultUrl));
      expect(response.headers.get("content-type")).toBe("image/jpeg");
      expect(await response.text()).toBe("jpeg");
      expect(calls[3]).toMatchObject({ method: "GET", url: root + "video_generation/job/last-frame?signature=a%2Bb" });
    }
  });
});

it("rejects a silent source video before any submission", () => {
  const provider = createProvider("http://127.0.0.1", vi.fn<typeof fetch>());
  const req = request("MiniMax-H3-Regeneration", "image_to_video", "source_file", {
    base_video_url: "mm_file://base-1", source_video_metadata: { hasAudio: false },
  });
  expect(() => provider.buildRequest(req)).toThrow(/source_video_metadata/);
  expect(() => applyRequestTransformSync("metaso-h3-regeneration-body", { prompt: "茶园", base_video_url: "mm_file://base-1" }, {
    baseUrl: "",
    request: { kind: "image_to_video", prompt: "茶园", extras: { source_video_metadata: { hasAudio: false } } },
  })).toThrow(/hasAudio/);
});

it("retains APIMart H3 defaults and exact request bytes", async () => {
  await withHttpLoopback(response => response.end('{"code":200,"data":[{"task_id":"old","status":"submitted"}]}'), async (origin, calls) => {
    const { state } = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "now");
    const provider = createCatalogGenerationProvider({
      vendorKey: "apimart", resolveConnection: () => ({ apiKey }), catalogReader: () => state,
      fetchImpl: localFetch(origin, "https://api.apimart.ai"),
    });
    const req = input({ modelId: model, mode: "text_to_video", modeId: "t2v", parameters: {}, prompt: "tea" });
    await provider.submit(provider.buildRequest(req), req.idempotencyKey);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/v1/videos/generations");
    expect(calls[0].body).toBe('{"model":"MiniMax-H3","prompt":"tea","duration":5,"resolution":"2K","aspect_ratio":"16:9","watermark":false}');
    expect(calls[0].headers["idempotency-key"]).toBeUndefined();
  });
});

it("preserves the signed tail-frame query", () => {
  expect(metasoTailFrameUrl(videoUrl)).toBe("https://example.invalid/v/last-frame?expires=123&signature=a%2Bb");
});

it("replays the same paid identity and sealed body when the first response times out", async () => {
  const orders = new Map<string, string>();
  vi.stubEnv("NOMI_VENDOR_HTTP_TIMEOUT_MS", "500");
  try {
    await withHttpLoopback((response, attempt) => {
      const key = String(response.req.headers["idempotency-key"]);
      if (!orders.has(key)) orders.set(key, randomUUID());
      // Accept the first order but leave the response open until the real transport timeout.
      if (attempt > 1) response.end(JSON.stringify({ task_id: orders.get(key) }));
    }, async (origin, calls) => {
      const provider = createProvider(origin);
      const req = request();
      const receipts: PaidSubmissionReceipt[] = [];
      await withPaidReceiptWriter(receipt => receipts.push(receipt), () => provider.submit(provider.buildRequest(req), req.idempotencyKey));
      expect(calls).toHaveLength(2);
      expect(calls[0]).toEqual(calls[1]);
      expect(orders.size).toBe(1);
      expect(receipts).toMatchObject([{ taskId: orders.get(wireOf(req.idempotencyKey)), idempotencyKey: req.idempotencyKey }]);
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([undefined, "shot-1", `shot-${randomUUID()}-${randomUUID()}`])("sends a fixed-length key derived from the production identity (shot %s)", async (shotId) => {
  const internal = productionKey(shotId);
  expect(internal.length).toBeGreaterThan(128);
  await withHttpLoopback(metasoDocValidated((response, attempt) => response.end(JSON.stringify({ task_id: `job-${attempt}` }))), async (origin, calls) => {
    const provider = createProvider(origin);
    const req = { ...request(), idempotencyKey: internal };
    const body = provider.buildRequest(req);
    await expect(provider.submit(body, internal)).resolves.toMatchObject({ providerTaskId: "job-1" });
    await provider.submit(body, internal);
    await provider.submit(body, productionKey(shotId));
    const [first, again, other] = calls.map(call => call.headers["idempotency-key"]);
    expect(first).toBe(wireOf(internal));
    expect(String(first)).toHaveLength(64);
    expect(again).toBe(first);
    expect(other).not.toBe(first);
  });
});

it("stops on 409 without generating a new key", async () => {
  await withHttpLoopback(response => response.writeHead(409).end("{}"), async (origin, calls) => {
    const provider = createProvider(origin);
    const req = request();
    await expect(provider.submit(provider.buildRequest(req), req.idempotencyKey)).rejects.toMatchObject({
      cause: { structured: { httpStatus: 409, retryable: false } },
    });
    expect(calls.map(call => call.headers["idempotency-key"])).toEqual([wireOf(req.idempotencyKey)]);
  });
});

it("reads available models, task usage and signed ledger amounts", async () => {
  const models = [{ id: model, owned_by: "minimax" }];
  const usage = { task_id: "job", usage: { input_seconds: 0, output_seconds: 4, input_image_count: 0 },
    credits: { input: 0, output: 27.28, total: 27.28 }, context_ir: { count: 1, credits: 8.74 }, total_credits: 36.02 };
  const ledger = { items: [{ id: 10, taskId: "job", amount: -36.02, type: "DEDUCT" }], total: 1 };
  const responses = [{ data: models }, { data: [] }, {}, usage, { ...usage, task_id: "another" },
    { ...usage, total_credits: 0 }, ledger, ledger];
  await withHttpLoopback((response, i) => response.end(JSON.stringify(responses[i - 1])), async (origin, calls) => {
    const options = { apiKey, fetchImpl: localFetch(origin) };
    expect(await fetchMetasoAvailableModels({ fetchImpl: options.fetchImpl })).toEqual({ status: "unconfigured" });
    expect(await fetchMetasoAvailableModels(options)).toEqual({ status: "ok", models });
    expect(await fetchMetasoAvailableModels(options)).toEqual({ status: "ok", models: [] });
    expect(await fetchMetasoAvailableModels(options)).toEqual({ status: "fetch-failed" });
    expect(await fetchMetasoTaskUsage({ ...options, taskId: "job" })).toEqual(usage);
    expect(await fetchMetasoTaskUsage({ ...options, taskId: "job" })).toBeNull();
    expect(await fetchMetasoTaskUsage({ ...options, taskId: "job" })).toBeNull();
    for (const pageSize of [0, 101]) expect(await fetchMetasoCreditTransactions({ ...options, pageNum: 2, pageSize })).toEqual(ledger);
    expect(calls.map(call => call.url)).toEqual([
      ...Array(3).fill("/api/minimax/v1/models"), ...Array(3).fill(root + "query/video_generation/job/usage"),
      root + "credits/transactions?page_num=2&page_size=1", root + "credits/transactions?page_num=2&page_size=100",
    ]);
    for (const call of calls) expect(call).toMatchObject({ method: "GET", headers: { authorization: `Bearer ${apiKey}` } });
  });
});

it("computes 20 local credit estimates via quoteFinalRequest with zero HTTP calls to the loopback server", async () => {
  await withHttpLoopback(response => response.end("{}"), async (_origin, calls) => {
    const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "quote").state;
    const refs = (n: number) => Array.from({ length: n }, (_, i) => `https://example.invalid/${i}.jpg`);
    const v = (extras: Record<string, unknown>, kind: "text_to_video" | "image_to_video" = "text_to_video") => ({
      kind, prompt: "", extras: { modelKey: "MiniMax-H3", ...extras },
    });
    const cases: ReadonlyArray<[Parameters<typeof quoteFinalRequest>[0]["request"], number | { unknownReason: string } | { basis: string; credits: number; asOf?: string }, boolean]> = [
      [v({ resolution: "480p", duration: 4, generate_audio: false }), 27.28, false],
      [v({ modeId: "ref", resolution: "480p", duration: 4, archetypeInput: { reference_video_urls: ["https://example.invalid/ref.mp4"] } }, "image_to_video"), { basis: "input-media-assumed", credits: 27.28 }, false],
      [v({ resolution: "480p", duration: 30 }), 409.2, true],
      [v({ resolution: "512p", duration: 10 }), 102, false],
      [v({ resolution: "512p", duration: 30 }), 612, true],
      [v({ modeId: "ref", resolution: "768P", duration: 15, archetypeInput: { reference_image_urls: refs(5) }, context_ir_enabled: false }, "image_to_video"), 153, false],
      [v({ modeId: "ref", resolution: "768P", duration: 15, archetypeInput: { reference_image_urls: refs(6) }, context_ir_enabled: false }, "image_to_video"), 157.37, false],
      [v({ modeId: "ref", resolution: "768P", duration: 15, archetypeInput: { reference_image_urls: refs(5) }, context_ir_enabled: true }, "image_to_video"), 161.74, false],
      [v({ modeId: "ref", resolution: "768P", duration: 16, archetypeInput: { reference_image_urls: refs(5) }, context_ir_enabled: false }, "image_to_video"), 326.4, true],
      [v({ modeId: "ref", resolution: "768P", duration: 16, archetypeInput: { reference_image_urls: refs(6) }, context_ir_enabled: false }, "image_to_video"), 330.77, true],
      [v({ modeId: "ref", resolution: "768P", duration: 16, archetypeInput: { reference_image_urls: refs(6) }, context_ir_enabled: true }, "image_to_video"), 339.51, true],
      [v({ resolution: "1080p", duration: 10 }), 159.1, false],
      [v({ resolution: "1080p", duration: 16 }), 509.12, true],
      [v({ resolution: "1080p", duration: 30 }), 954.6, true],
      [v({ resolution: "2K", duration: 15 }), 255, false],
      [v({ resolution: "2K", duration: 16 }), { unknownReason: "auto-param" }, false],
      [v({ resolution: "480p", duration: 4, fast_mode: true }), { basis: "flag-assumed", credits: 27.28 }, false],
      [{ kind: "text_to_image", prompt: "", extras: { modelKey: "MiniMax-H3-Image", aspect_ratio: "16:9", resolution: "2K" } }, 4.37, false],
      [{ kind: "image_edit", prompt: "", extras: { modelKey: "MiniMax-H3-Image", images: refs(3), aspect_ratio: "16:9", resolution: "2K" } }, 4.37, false],
      [{ kind: "text_to_video", prompt: "", extras: { modelKey: "MiniMax-H3-Regeneration", source_task_id: "job-1" } }, { basis: "auto-param-default", credits: 34, asOf: "2026-12-20" }, false],
    ];
    expect(cases).toHaveLength(20);
    for (const [request, expected, doubled] of cases) {
      const quote = quoteFinalRequest({ vendorKey, request }, catalog);
      if (typeof expected === "object" && "basis" in expected) {
        expect(quote).toMatchObject({ kind: "rough", unit: "credits", ...expected, asOf: expected.asOf ?? "2026-12-15" });
      } else if (typeof expected === "object") {
        expect(quote).toEqual({
          kind: "unknown",
          reason: expected.unknownReason,
          asOf: "2026-12-15",
          vendorName: "秘塔 AI",
        });
      } else {
        expect(quote).toMatchObject({
          kind: "estimate",
          origin: "snapshot",
          unit: "credits",
          asOf: "2026-12-15",
          vendorName: "秘塔 AI",
        });
        if (quote?.kind === "estimate") {
          expect(quote.usd).toBeUndefined();
          expect(quote.credits).toBeCloseTo(expected, 2);
          expect(quote.durationMultiplier).toEqual(doubled ? { afterSeconds: 15, multiplier: 2 } : undefined);
        }
      }
    }
    expect(calls).toHaveLength(0);
  });
});

it.each(videoCases)("surfaces the $model payment error without retrying", async ({ model }) => {
  const envelope = { error: { type: "payment_required", message: "Insufficient credits", http_code: "402" }, request_id: "loopback" };
  await withHttpLoopback(response => {
    response.writeHead(402, { "content-type": "application/json" }).end(JSON.stringify(envelope));
  }, async (origin, calls) => {
    const provider = createProvider(origin);
    const req = request(model);
    await expect(provider.submit(provider.buildRequest(req), req.idempotencyKey)).rejects.toMatchObject({
      cause: { structured: { httpStatus: 402, category: "balance", retryable: false, upstreamMsg: envelope.error.message } },
    });
    expect(parseMetasoErrorEnvelope(envelope)).toEqual(envelope);
    expect(calls).toHaveLength(1);
    expect(JSON.parse(calls[0].body).model).toBe(model);
  });
});
