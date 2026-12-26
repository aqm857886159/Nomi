import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Model, Vendor } from "./catalog/types";
import type { TaskRequest } from "./runtime";

const mocks = vi.hoisted(() => ({
  callModelOnce: vi.fn(),
  readModelImage: vi.fn(),
  findExecutableModelForTask: vi.fn(),
}));

// 只看执行器交给「调一次模型」核心的参数（看了哪几张图、发几次）；核心本身由 laneModelCall.test.ts 与调用方矩阵覆盖。
vi.mock("./ai/modelCallBridge", () => ({ callModelOnce: mocks.callModelOnce }));
vi.mock("./ai/modelImageInput", async (importOriginal) => ({
  ...await importOriginal<typeof import("./ai/modelImageInput")>(), readModelImage: mocks.readModelImage }));
vi.mock("./runtime", () => ({
  billingKindForTaskKind: () => "text",
  findExecutableModelForTask: mocks.findExecutableModelForTask,
}));

import type { TaskAdmission } from "./productionRun/runApprovedAdmission";
import { oneAdmission } from "./tasks/approvedRunTestUtils";
import { executeTextTask, runTextTaskStream } from "./textTaskRunner";

// 流式那条会记账：账落在这一轮的临时目录里。
const settingsDir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-text-runner-"));
beforeEach(() => { vi.stubEnv("NOMI_SETTINGS_DIR", settingsDir); });

const genericReference = "https://cdn.example.com/generic-reference.png";

function reply(text: string) {
  return { message: { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" }, model: {}, pricingBasis: "unpriced" };
}
function imageParts(options: { content?: unknown } | undefined): number {
  return Array.isArray(options?.content) ? options.content.filter((part: { type?: string }) => part.type === "image").length : 0;
}

function modelSelection(vendorKey: string, modelKey: string) {
  return {
    vendor: { key: vendorKey, baseUrlHint: "https://relay.example.test/v1" } as Vendor,
    model: { modelKey } as Model,
    apiKey: "test-key",
  };
}

function imagePromptRequest(modelKey: string): TaskRequest {
  return {
    kind: "image_to_prompt",
    prompt: "Describe this image",
    extras: {
      modelKey,
      modelVendor: "comfyui-local",
      parameterReferenceSlots: {
        vendorKey: "comfyui-local",
        modelKey,
        slots: [{ key: "comfy_image_1", label: "Image", group: "reference", mediaKind: "image" }],
      },
      comfy_image_1: null,
      referenceImages: [genericReference],
    },
  };
}

let streams = 0;
describe("text image selection identity", () => {
  beforeEach(() => {
    mocks.callModelOnce.mockReset().mockResolvedValue(reply("description"));
    mocks.readModelImage.mockReset().mockResolvedValue({ bytes: Buffer.from("png"), mimeType: "image/png" });
    mocks.findExecutableModelForTask.mockReset();
  });

  it("direct execution ignores a stale Comfy contract for the selected non-Comfy model", async () => {
    const selected = modelSelection("openai-compatible", "vision-model");
    await executeTextTask({ admission: oneAdmission(), ...selected, kind: "image_to_prompt", request: imagePromptRequest("vision-model"), taskId: "direct" });

    // image_to_prompt 现走多图（视频拆解一镜 3 帧）；单图调用方降为单元素数组，语义不变。
    expect(mocks.readModelImage.mock.calls.map((call) => call[0])).toEqual([genericReference]);
    expect(imageParts(mocks.callModelOnce.mock.calls[0]?.[0])).toBe(1);
  });

  it("stream execution ignores a stale Comfy contract for the selected non-Comfy model", async () => {
    const selected = modelSelection("openai-compatible", "vision-model");
    mocks.findExecutableModelForTask.mockReturnValue(selected);
    await runTextTaskStream(`text-image-${++streams}`, { vendor: selected.vendor.key, request: imagePromptRequest("vision-model") });

    expect(mocks.readModelImage.mock.calls.map((call) => call[0])).toEqual([genericReference]);
    expect(imageParts(mocks.callModelOnce.mock.calls[0]?.[0])).toBe(1);
  });

  it("direct execution keeps a selected Comfy pending slot empty instead of using a generic fallback", async () => {
    const selected = modelSelection("comfyui-local", "workflow-model");
    await executeTextTask({ admission: oneAdmission(), ...selected, kind: "image_to_prompt", request: imagePromptRequest("workflow-model"), taskId: "direct" });

    // Comfy 待填槽（null）→ 契约要求留空，不落通用兜底图。多图入口下应连 imageUrls 都不带。
    expect(mocks.readModelImage).not.toHaveBeenCalled();
    expect(imageParts(mocks.callModelOnce.mock.calls[0]?.[0])).toBe(0);
  });

  it("stream execution keeps a selected Comfy pending slot empty instead of using a generic fallback", async () => {
    const selected = modelSelection("comfyui-local", "workflow-model");
    mocks.findExecutableModelForTask.mockReturnValue(selected);
    await runTextTaskStream(`text-image-${++streams}`, { vendor: selected.vendor.key, request: imagePromptRequest("workflow-model") });

    expect(mocks.readModelImage).not.toHaveBeenCalled();
    expect(imageParts(mocks.callModelOnce.mock.calls[0]?.[0])).toBe(0);
  });
});

describe("点一次只发一次：谁也改不了", () => {
  beforeEach(() => { mocks.callModelOnce.mockReset().mockResolvedValue(reply("t")); });
  it.each([{}, { maxRetries: 2 }])("%o → 交给核心的重试次数都是 0", async (extras) => {
    await executeTextTask({
      admission: oneAdmission(), vendor: { key: "v", baseUrlHint: "https://relay.example.test/v1" } as Vendor, model: { modelKey: "m" } as Model, apiKey: "k", kind: "image_to_prompt", taskId: "t",
      request: { kind: "image_to_prompt", prompt: "p", extras } as TaskRequest,
    });
    expect(mocks.callModelOnce.mock.calls[0][0].maxRetries).toBe(0);
  });
});

describe("一张准入发一次", () => {
  const selected = modelSelection("v", "m");
  const send = (admission: TaskAdmission) => executeTextTask({ admission, ...selected, kind: "chat", taskId: "t", request: { kind: "chat", prompt: "p", extras: { modelKey: "m" } } });
  beforeEach(() => { mocks.callModelOnce.mockReset().mockResolvedValue(reply("t")); });

  it("同一张用第二次：拒，模型只被调过一次", async () => {
    const admission = oneAdmission();
    await send(admission);
    await expect(send(admission)).rejects.toThrow("Task does not match approved Run");
    expect(mocks.callModelOnce).toHaveBeenCalledOnce();
  });

  it("同一个流号再来一次：不再发；换一个号照常发", async () => {
    mocks.findExecutableModelForTask.mockReturnValue(selected);
    const stream = (id: string) => runTextTaskStream(id, { vendor: "v", request: { kind: "chat", prompt: "p", extras: { modelKey: "m" } } });
    await expect(stream("text-once-0001")).resolves.toMatchObject({ status: "succeeded" });
    await expect(stream("text-once-0001")).rejects.toThrow("App task already claimed");
    expect(mocks.callModelOnce).toHaveBeenCalledOnce();
    await stream("text-once-0002");
    expect(mocks.callModelOnce).toHaveBeenCalledTimes(2);
  });

  it("按下停止以后才轮到记账：什么都没发", async () => {
    mocks.findExecutableModelForTask.mockReturnValue(selected);
    const stopped = new AbortController();
    stopped.abort();
    await expect(runTextTaskStream("text-stopped-0001", { vendor: "v", request: { kind: "chat", prompt: "p", extras: { modelKey: "m" } } }, { abortSignal: stopped.signal })).rejects.toThrow();
    expect(mocks.callModelOnce).not.toHaveBeenCalled();
  });

  it("供应商说了什么就给他看什么：不换成账上那句「结果未知」", async () => {
    mocks.findExecutableModelForTask.mockReturnValue(selected);
    mocks.callModelOnce.mockResolvedValue({ message: { role: "assistant", content: [], stopReason: "error", errorMessage: "relay is busy" } });
    await expect(runTextTaskStream("text-failed-0001", { vendor: "v", request: { kind: "chat", prompt: "p", extras: { modelKey: "m" } } })).rejects.toThrow("relay is busy");
  });
});
