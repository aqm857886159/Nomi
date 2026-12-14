import { describe, expect, it, vi } from "vitest";
import { registerRequestTransform } from "../tasks/requestTransforms";
import { catalogFixture, dualModeCatalogFixture, createApimartGenerationProvider, input } from "./generationProvider.testFixtures";

describe("Catalog video and reference projection", () => {
  it("maps a semantic text-to-video contract to APIMart's flat video body", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(provider.buildRequest(input({
      modelId: "kling-3.0-turbo",
      mode: "text-to-video",
      parameters: {
        aspectRatio: "16:9",
        duration: 5,
        resolution: "720p",
      },
    }))).toEqual({
      model: "kling-3.0-turbo",
      prompt: "a red paper crane",
      duration: 5,
      resolution: "720p",
      aspect_ratio: "16:9",
    });
  });

  it("maps image-to-video reference aliases without leaking image-only fields", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(provider.buildRequest(input({
      modelId: "doubao-seedance-2.0",
      mode: "image_to_video",
      parameters: {
        size: "16:9",
        durationSeconds: 5,
        resolution: "720p",
        imageUrls: ["https://cdn.example/character.png"],
        videoUrls: ["https://cdn.example/motion.mp4"],
        audioUrls: ["https://cdn.example/voice.wav"],
        imageWithRoles: [{ url: "https://cdn.example/character.png", role: "reference_image" }],
      },
    }))).toEqual({
      model: "seedance-2.0-fast",
      prompt: "a red paper crane",
      duration: 5,
      resolution: "720p",
      size: "16:9",
      generate_audio: true,
      image_urls: ["https://cdn.example/character.png"],
      image_with_roles: [{ url: "https://cdn.example/character.png", role: "reference_image" }],
      video_urls: ["https://cdn.example/motion.mp4"],
      audio_urls: ["https://cdn.example/voice.wav"],
    });
  });

  it("keeps MiniMax H3 frame inputs out of its mutually exclusive reference array", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    const body = provider.buildRequest(input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      parameters: {
        duration: 5,
        resolution: "768p",
        firstFrameUrl: "https://cdn.example/first.png",
        lastFrameUrl: "https://cdn.example/last.png",
      },
    }));
    expect(body).toMatchObject({
      first_frame_image: "https://cdn.example/first.png",
      last_frame_image: "https://cdn.example/last.png",
    });
    expect(body).not.toHaveProperty("image_urls");
    expect(body).not.toHaveProperty("video_urls");
    expect(body).not.toHaveProperty("audio_urls");
  });

  it("applies the catalog-declared MiniMax H3 transform during synchronous semantic preflight", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    const body = provider.buildRequest(input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      parameters: {
        duration: 5,
        resolution: "768p",
        aspectRatio: "16:9",
        firstFrameUrl: "https://cdn.example/first.png",
        // 老节点上存着的回调地址也不发：webhook 是管道，档案和目录都不再声明它（能力表「不露出 · 管道」）。
        webhook: "https://hooks.example/done",
      },
    }));
    expect(body).toMatchObject({
      first_frame_image: "https://cdn.example/first.png",
      duration: 5,
      resolution: "768p",
    });
    expect(body).not.toHaveProperty("aspect_ratio");
    expect(body).not.toHaveProperty("webhook");
  });

  it("enforces MiniMax H3 frame/reference mutual exclusion before approval", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(() => provider.buildRequest(input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      parameters: {
        firstFrameUrl: "https://cdn.example/first.png",
        imageUrls: ["https://cdn.example/reference.png"],
      },
    }))).toThrow(/首尾帧.*参考素材/);
  });

  it("revalidates and reapplies MiniMax H3 normalization on contextual submit", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body.first_frame_image).toBe("https://cdn.example/first.png");
      expect(body).not.toHaveProperty("aspect_ratio");
      return new Response(JSON.stringify({ code: 200, data: [{ task_id: "h3-task" }] }), { status: 200 });
    });
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: fetchImpl as unknown as typeof fetch });
    const requestInput = input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      parameters: {
        duration: 5,
        resolution: "768p",
        aspectRatio: "16:9",
        firstFrameUrl: "https://cdn.example/first.png",
      },
    });
    const body = provider.buildRequest(requestInput);
    const contextual = (provider as typeof provider & {
      submitWithContext: (request: unknown, idempotencyKey: string, semanticInput: ReturnType<typeof input>) => Promise<unknown>;
    }).submitWithContext;
    await expect(contextual(structuredClone(body), "h3-key", requestInput)).resolves.toMatchObject({ providerTaskId: "h3-task" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("fails closed when a catalog transform is asynchronous and cannot run in preflight", () => {
    registerRequestTransform("test-apimart-async-transform", async (body) => body, async () => undefined);
    const base = catalogFixture();
    const mappings = base.mappings.map((mapping) => mapping.modelKey === "MiniMax-H3" && mapping.taskKind === "image_to_video"
      ? { ...mapping, create: { ...mapping.create, request_transform: "test-apimart-async-transform" } }
      : mapping);
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings }),
      fetchImpl: vi.fn(),
    });
    // The registry is deliberately exercised through the same public hook as
    // production, while the provider must refuse an async transform at the
    // synchronous approval boundary.
    expect(() => provider.buildRequest(input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      parameters: { firstFrameUrl: "https://cdn.example/first.png" },
    }))).toThrow(/同步|synchronous/i);
  });

  it("does not let a non-idempotent transform mutate the approved payload at submit", async () => {
    let calls = 0;
    registerRequestTransform("test-apimart-nondeterministic-transform", (body) => ({
      ...(body as Record<string, unknown>),
      nonce: ++calls,
    }));
    const base = catalogFixture();
    const mappings = base.mappings.map((mapping) => mapping.modelKey === "MiniMax-H3" && mapping.taskKind === "image_to_video"
      ? { ...mapping, create: { ...mapping.create, request_transform: "test-apimart-nondeterministic-transform" } }
      : mapping);
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: () => ({ ...base, mappings }),
      fetchImpl,
    });
    const request = provider.buildRequest(input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      parameters: { firstFrameUrl: "https://cdn.example/first.png" },
    }));
    await expect(provider.submit(structuredClone(request), "stable-key"))
      .rejects.toThrow("changed the approved payload");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects conflicting snake-case frame aliases before rendering", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(() => provider.buildRequest(input({
      modelId: "MiniMax-H3",
      mode: "image_to_video",
      parameters: {
        first_frame_image: "https://cdn.example/first-a.png",
        first_frame_url: "https://cdn.example/first-b.png",
      },
    }))).toThrow("catalog reference URL projection conflicts with canonical parameters");
  });

  it("honors an explicit catalog drop instead of guessing a replacement wire field", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    const body = provider.buildRequest(input({
      modelId: "kling-v3",
      mode: "image_to_video",
      parameters: { aspectRatio: "16:9", duration: 4, imageUrls: ["https://cdn.example/frame.png"] },
    }));
    expect(body).not.toHaveProperty("aspect_ratio");
    expect(body).toMatchObject({ duration: 4, image_urls: ["https://cdn.example/frame.png"] });
  });

  it("submits semantic video payloads to /v1/videos/generations after the authorization clone", async () => {
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("https://api.apimart.ai/v1/videos/generations");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: "kling-3.0-turbo", duration: 4, aspect_ratio: "16:9" });
      return new Response(JSON.stringify({ code: 200, data: [{ status: "submitted", task_id: "video-job-1" }] }), { status: 200 });
    });
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: fetchImpl as unknown as typeof fetch });
    const request = provider.buildRequest(input({ modelId: "kling-3.0-turbo", mode: "text_to_video", parameters: { duration: 4, aspect_ratio: "16:9" } }));
    // Runtime Adapter passes a structuredClone of the prepared request.  A
    // deep clone must still select the video endpoint from the local hash map.
    await expect(provider.submit(structuredClone(request), "stable-key")).resolves.toMatchObject({ providerTaskId: "video-job-1" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("fails closed instead of forwarding an unknown semantic video parameter", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(() => provider.buildRequest(input({ modelId: "kling-3.0-turbo", mode: "text-to-video", parameters: { duration: 4, mysteryKnob: true } })))
      .toThrow("catalog generation parameter is unsupported: mysteryKnob");
  });

  it("fails closed for direct submit calls that bypass catalog preparation", async () => {
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl });
    await expect(provider.submit({ model: "video-model-v1", prompt: "a cat", duration: 3 }, "stable-key"))
      .rejects.toThrow("apimart sealed catalog identity is missing");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // 2026-09-29（A10b）：「这条连接归不归认证管」收成一份判据（catalog/certificationOwnership）。
  // 用户自己加的一行带认证标记只管它自己，不再让整条连接翻成认证连接。这份夹具里那一行之外连一个
  // 内置目录模型都没有，于是照旧在付费前拒掉——拒因从「认证连接」换成「代码拥有的契约不在了」。
  it("still rejects a user-added certified row before a contextual submit when the built-in contract is gone", () => {
    const fetchImpl = vi.fn();
    const provider = createApimartGenerationProvider({
      resolveConnection: () => ({ apiKey: "test-key" }),
      catalogReader: dualModeCatalogFixture,
      fetchImpl,
    });
    expect(() => provider.buildRequest(input({ modelId: "shared-model", mode: "text-to-image", parameters: {} })))
      .toThrow("apimart catalog direct-key contract is unavailable");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // 内置目录里的模型带了标记 = 代码拥有的契约被认证接管：整条连接归认证，连没带标记的
  // gpt-image-2 也不许这个执行器接管，付费前就拒。
  it("rejects the whole connection once a built-in catalog model carries a certification mark", () => {
    const fetchImpl = vi.fn();
    const base = catalogFixture();
    base.models = base.models.map((model) => model.modelKey === "viduq3"
      ? { ...model, meta: { ...(model.meta as Record<string, unknown>), adapter: { state: "failed", modes: [] } } }
      : model);
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), catalogReader: () => base, fetchImpl });
    expect(() => provider.buildRequest(input()))
      .toThrow("apimart certification-owned connection requires its certified transport");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects an unknown semantic mode instead of defaulting to image submission", () => {
    const provider = createApimartGenerationProvider({ resolveConnection: () => ({ apiKey: "test-key" }), fetchImpl: vi.fn() });
    expect(() => provider.buildRequest(input({ mode: "mystery-output", parameters: {} })))
      .toThrow("apimart generation mode is unsupported: mystery-output");
  });
});
