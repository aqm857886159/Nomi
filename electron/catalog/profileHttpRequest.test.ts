import { afterEach, describe, expect, it, vi } from "vitest";
import { buildProfileHttpRequest, sendNoMappingImageFallback } from "./profileHttpRequest";
import type { HttpOperation, Model, Vendor } from "./types";
import type { TaskRequest } from "../runtime";

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp", getAppPath: () => process.cwd(), isPackaged: false },
  safeStorage: { isEncryptionAvailable: () => false },
}));

const vendor = { key: "apimart", baseUrlHint: "https://api.apimart.ai", authType: "bearer" } as Vendor;
const model = { vendorKey: "apimart", modelKey: "MiniMax-H3", kind: "video", labelZh: "MiniMax H3" } as Model;
const operation: HttpOperation = {
  method: "POST",
  path: "/v1/videos/generations",
  body: { model: "{{model.modelKey}}", prompt: "{{request.prompt}}", image_urls: "{{request.params.image_urls}}" },
};

describe("buildProfileHttpRequest outbound references", () => {
  it("returns a serialized reference URL in the built MiniMax-H3 request body", () => {
    const built = buildProfileHttpRequest({
      vendor,
      model,
      apiKey: "test-key",
      request: { kind: "text_to_video", prompt: "move", extras: { image_urls: ["https://cdn.example.com/Windows ref.png"] } },
      operation,
    });
    expect((built.body as { image_urls: string[] }).image_urls[0]).toBe("https://cdn.example.com/Windows%20ref.png");
  });
});

describe("sendNoMappingImageFallback", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function captureFallbackBody(customModel: Model, request: TaskRequest): Promise<Record<string, unknown>> {
    const bodies: Array<Record<string, unknown>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      bodies.push(JSON.parse(String(init?.body || "{}")) as Record<string, unknown>);
      return new Response(JSON.stringify({ created: 1, data: [{ url: "https://relay.test/out.png" }] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const customVendor = { key: "custom-relay", baseUrlHint: "https://relay.example.invalid", authType: "bearer" } as Vendor;
    await sendNoMappingImageFallback({ vendor: customVendor, model: customModel, apiKey: "sk-test", request });
    return bodies[0]!;
  }

  it("只发模型声明过的参数（含 n=2、16:9 尺寸、quality/style），projectId/idempotencyKey/未知内部键全部不发", async () => {
    const customModel = {
      vendorKey: "custom-relay",
      modelKey: "my-custom-image",
      kind: "image",
      labelZh: "自定义出图",
      meta: {
        parameters: [
          { key: "n", label: "张数", type: "select", options: [1, 2, 4], defaultValue: 1 },
          { key: "aspect_ratio", label: "比例", type: "select", options: ["1:1", "16:9"], defaultValue: "1:1" },
          { key: "quality", label: "质量", type: "select", options: ["standard", "hd"], defaultValue: "standard" },
          { name: "style", label: "风格", type: "select", options: ["vivid", "natural"], defaultValue: "vivid" },
          { key: "background", label: "背景", type: "text", defaultValue: "" },
        ],
      },
    } as Model;

    const sent = await captureFallbackBody(customModel, {
      kind: "text_to_image",
      prompt: "a red paper crane",
      extras: {
        projectId: "proj-secret-1",
        nodeId: "node-secret-2",
        idempotencyKey: "idem-secret-3",
        forceRerun: true,
        someFutureInternalKey: "must-not-leak",
        n: 2,
        aspect_ratio: "16:9",
        quality: "hd",
        style: "vivid",
        background: "",
      },
    });

    expect(sent).toEqual({
      model: "my-custom-image",
      prompt: "a red paper crane",
      size: "1088x608",
      n: 2,
      response_format: "url",
      quality: "hd",
      style: "vivid",
    });
    expect(sent).not.toHaveProperty("projectId");
    expect(sent).not.toHaveProperty("idempotencyKey");
    expect(sent).not.toHaveProperty("someFutureInternalKey");
  });

  it("没声明参数的模型，extras 里什么都有也只发核心六项（没有的不写）", async () => {
    const bareModel = {
      vendorKey: "custom-relay",
      modelKey: "bare-relay-image",
      kind: "image",
      labelZh: "裸中转图模型",
      meta: {},
    } as Model;

    const sent = await captureFallbackBody(bareModel, {
      kind: "text_to_image",
      prompt: "a quiet lake",
      extras: {
        projectId: "proj-1",
        nodeId: "node-1",
        idempotencyKey: "idem-1",
        forceRerun: true,
        someFutureInternalKey: "must-not-leak",
        quality: "hd",
        style: "vivid",
        n: 3,
        aspect_ratio: "16:9",
      },
    });

    expect(sent).toEqual({
      model: "bare-relay-image",
      prompt: "a quiet lake",
      n: 1,
      response_format: "url",
    });
  });

  it("声明了尺寸与清晰度时：显式像素 size 不缩水、16:9+2K 译成 2048x1152 且不再单发 resolution、auto 省略 size", async () => {
    const customModel = {
      vendorKey: "custom-relay",
      modelKey: "my-custom-image",
      kind: "image",
      labelZh: "自定义出图",
      meta: {
        parameters: [
          { key: "size", label: "尺寸", type: "select", options: ["1024x1024", "1792x1024"] },
          { key: "aspect_ratio", label: "比例", type: "select", options: ["auto", "1:1", "16:9"] },
          { key: "resolution", label: "清晰度", type: "select", options: ["1K", "2K"] },
        ],
      },
    } as Model;

    const exactPx = await captureFallbackBody(customModel, {
      kind: "text_to_image",
      prompt: "p",
      extras: { size: "1792x1024", aspect_ratio: "1792x1024" },
    });
    expect(exactPx.size).toBe("1792x1024");

    const hiRes = await captureFallbackBody(customModel, {
      kind: "text_to_image",
      prompt: "p",
      extras: { aspect_ratio: "16:9", resolution: "2K" },
    });
    expect(hiRes.size).toBe("2048x1152");
    expect(hiRes).not.toHaveProperty("resolution");

    const autoRatio = await captureFallbackBody(customModel, {
      kind: "text_to_image",
      prompt: "p",
      extras: { aspect_ratio: "auto" },
    });
    expect(autoRatio).not.toHaveProperty("size");

    const soloResolution = await captureFallbackBody(customModel, {
      kind: "text_to_image",
      prompt: "p",
      extras: { resolution: "2K" },
    });
    expect(soloResolution.resolution).toBe("2K");
  });
});
