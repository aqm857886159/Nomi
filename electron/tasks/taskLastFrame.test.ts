// 「返回尾帧」：一次任务回来两样东西。主结果照旧认；附带的那张单独读、单独落，没来不算失败。
// 响应形状照各家文档抄（APIMart 生成页、docs.kie.ai「Get Task Details」、秘塔 H3 接口文档）。
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => "/nonexistent", getAppPath: () => process.cwd() },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: { isEncryptionAvailable: () => false, encryptString: () => Buffer.from(""), decryptString: () => "" },
}));
vi.mock("../ai/antigravityConnection", () => ({ antigravityConnection: { canEnable: () => false, hasPassed: () => false } }));

import { readTaskLastFrame, readTaskResponse } from "./taskResultReading";
import { LAST_FRAME_SOURCES } from "../shared/videoCapabilities/lastFrameSources";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import type { CatalogState } from "../catalog/types";
import { createGenerationOutputMaterializer } from "../capabilityCore/generationOutputMaterializer";

const VIDEO = "https://cdn.example.test/out.mp4";
const FRAME = "https://cdn.example.test/signed-frame";
const asked = { return_last_frame: true };
const read = (vendorKey: string, response: unknown, videoUrl = VIDEO, parameters: unknown = asked) =>
  readTaskLastFrame({ vendorKey, parameters, response, videoUrl });

const SHAPES = [
  ["apimart Seedance 2.5", "apimart", { data: { status: "completed", result: { videos: [{ url: [VIDEO], last_frame_url: FRAME }] } } }, VIDEO, FRAME],
  ["apimart Seedance 2.6 / HappyWan", "apimart", { data: { status: "completed", result: { videos: [{ url: [VIDEO] }], last_frame_url: FRAME } } }, VIDEO, FRAME],
  ["kie", "kie", { data: { state: "success", resultJson: JSON.stringify({ resultUrls: [VIDEO], lastFrameUrl: [FRAME] }) } }, VIDEO, FRAME],
  ["秘塔", "metaso", { task: { status: "succeeded", content: { url: "https://metaso.cn/api/minimax/v2/video_generation/t1/content?expires=1&signature=s" } } },
    "https://metaso.cn/api/minimax/v2/video_generation/t1/content?expires=1&signature=s", "https://metaso.cn/api/minimax/v2/video_generation/t1/last-frame?expires=1&signature=s"],
] as const;

describe("尾帧与主结果各走各的", () => {
  it.each(SHAPES)("%s：读得到尾帧，主结果里没有它", (_name, vendor, response, videoUrl, frame) => {
    expect(read(vendor, response, videoUrl)).toEqual({ url: frame });
    const main = readTaskResponse({ response, responseMapping: null, statusMapping: undefined, wantedKind: "video" });
    expect(main.assetUrls).not.toContain(frame);
  });

  it("没开这个开关、这家没登记、通道发送体没带它 → 没有这一栏", () => {
    const [, vendor, response] = SHAPES[0];
    expect(read(vendor, response, VIDEO, { return_last_frame: false })).toBeUndefined();
    expect(read("fal", response)).toBeUndefined();
    expect(readTaskLastFrame({ vendorKey: vendor, parameters: asked, createBody: { model: "x" }, response, videoUrl: VIDEO })).toBeUndefined();
  });

  it("助手那条路的参数写法（returnLastFrame）和画布 Run 的包法（request.extras）都认", () => {
    const [, vendor, response] = SHAPES[0];
    expect(read(vendor, response, VIDEO, { returnLastFrame: true })).toEqual({ url: FRAME });
    expect(read(vendor, response, VIDEO, { vendor, request: { extras: asked } })).toEqual({ url: FRAME });
  });

  it("要了但这次没给 → url 为 null，不冒充", () => {
    expect(read("apimart", { data: { result: { videos: [{ url: [VIDEO] }] } } })).toEqual({ url: null });
    expect(read("kie", { data: { resultJson: JSON.stringify({ resultUrls: [VIDEO] }) } })).toEqual({ url: null });
  });

  it("画得出这个开关的每一家都登记了尾帧在哪", () => {
    const empty = { version: 3, revision: 1, vendors: [], models: [], mappings: [], apiKeysByVendor: {} } as unknown as CatalogState;
    const wired = [...new Set(applyBuiltinSeeds(empty, "2026-12-27T00:00:00.000Z").state.mappings
      .filter((mapping) => JSON.stringify(mapping.create.body ?? "").includes("return_last_frame"))
      .map((mapping) => mapping.vendorKey))].sort();
    expect(wired).toEqual(Object.keys(LAST_FRAME_SOURCES).sort());
  });
});

describe("Agent / 制作那条路落盘", () => {
  const materialize = (frame: "ok" | "broken") => createGenerationOutputMaterializer({
    fetchOutput: vi.fn(async (url: string) => {
      if (url === FRAME && frame === "broken") throw new Error("404");
      return { bytes: Buffer.from("bytes"), contentType: url === FRAME ? "image/jpeg" : "video/mp4", status: 200, finalUrl: url, truncated: false };
    }),
    writeAsset: vi.fn(async (_project, _bytes, fileName: string) => ({ id: fileName, data: { relativePath: `assets/generated/${fileName}` } })) as never,
    attachPreview: async (record) => record,
  }).materialize({ projectId: "p", providerTaskId: "t", output: { kind: "video", url: VIDEO, lastFrame: { url: FRAME } } });

  it("取得到就落成项目里的一张图", async () => {
    await expect(materialize("ok")).resolves.toMatchObject({ projectRelativePath: "assets/generated/out.mp4", lastFrame: { projectRelativePath: "assets/generated/out-last-frame.jpg" } });
  });

  it("取不到，视频照样算成", async () => {
    await expect(materialize("broken")).resolves.toMatchObject({ projectRelativePath: "assets/generated/out.mp4", lastFrame: { projectRelativePath: null } });
  });
});
