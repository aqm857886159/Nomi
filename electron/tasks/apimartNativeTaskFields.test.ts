import { afterEach, describe, expect, it, vi } from "vitest";
import { appFetch } from "../appFetch";
import { APIMART_AUDIO_MODELS } from "../catalog/apimartAudios";
import { APIMART_TEXT_MAPPINGS } from "../catalog/apimartTexts";
import { APIMART_IMAGE_QUERY_OP, APIMART_STATUS_MAPPING, APIMART_VENDOR_SEED, APIMART_VIDEO_QUERY_OP } from "../catalog/apimartVendor";
import { buildProfileHttpRequest } from "../catalog/profileHttpRequest";
import { applyBuiltinSeeds } from "../catalog/seedBuiltins";
import { setDesktopLocale } from "../desktopLocale";
import { buildProfileTaskResult } from "../runtime";
import { readTaskResponse } from "./taskResultReading";

vi.mock("../appFetch", () => ({ appFetch: vi.fn() }));

describe("APIMart native task polling & settlement fields", () => {
  afterEach(() => {
    setDesktopLocale("zh-CN");
    vi.mocked(appFetch).mockReset();
  });

  it("attaches strictly two-letter language=zh|en query param to APIMart task query operations", () => {
    const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-11-28T00:00:00Z").state;
    const vendor = catalog.vendors.find((item) => item.key === "apimart")!;
    const imageModel = catalog.models.find((item) => item.vendorKey === "apimart" && item.kind === "image")!;
    const videoModel = catalog.models.find((item) => item.vendorKey === "apimart" && item.kind === "video")!;
    const musicMapping = APIMART_AUDIO_MODELS.find((item) => item.modelKey === "suno-v5.5")!.mappings[0]!;
    const textMapping = APIMART_TEXT_MAPPINGS[0]!;

    setDesktopLocale("zh-CN");
    for (const [model, op] of [
      [imageModel, APIMART_IMAGE_QUERY_OP],
      [videoModel, APIMART_VIDEO_QUERY_OP],
      [imageModel, musicMapping.query!],
      [imageModel, textMapping.query],
    ] as const) {
      const built = buildProfileHttpRequest({
        vendor,
        model,
        apiKey: "sk-test",
        request: { kind: "text_to_image", prompt: "cat" },
        operation: op,
        providerMeta: { task_id: "task_123" },
      });
      expect(built.query).toMatchObject({ language: "zh" });
      expect(built.query.language).not.toBe("zh-CN");
    }

    setDesktopLocale("en-US");
    const builtEn = buildProfileHttpRequest({
      vendor,
      model: videoModel,
      apiKey: "sk-test",
      request: { kind: "text_to_video", prompt: "ocean" },
      operation: APIMART_VIDEO_QUERY_OP,
      providerMeta: { task_id: "task_456" },
    });
    expect(builtEn.query).toMatchObject({ language: "en" });
    expect(builtEn.query.language).not.toBe("en-US");
  });

  it("maps native progress, cost, credits_cost, timing, and expires_at (normalized to epoch ms) while rejecting out-of-range progress", () => {
    const runningReading = readTaskResponse({
      response: {
        code: 200,
        data: {
          id: "task_run_1",
          status: "processing",
          progress: 64,
          estimated_time: 45,
        },
      },
      responseMapping: APIMART_VIDEO_QUERY_OP.response_mapping ?? null,
      statusMapping: APIMART_STATUS_MAPPING,
      wantedKind: "video",
    });
    expect(runningReading).toMatchObject({
      status: "running",
      progressPercent: 64,
      estimatedDurationSec: 45,
    });

    const completedReading = readTaskResponse({
      response: {
        code: 200,
        data: {
          id: "task_done_1",
          status: "completed",
          progress: 100,
          cost: 0.15,
          credits_cost: 1.5,
          actual_time: 38,
          estimated_time: 45,
          result: {
            videos: [{ url: ["https://cdn.apimart.example/out.mp4"], expires_at: 1_764_399_600 }],
          },
        },
      },
      responseMapping: APIMART_VIDEO_QUERY_OP.response_mapping ?? null,
      statusMapping: APIMART_STATUS_MAPPING,
      wantedKind: "video",
    });
    expect(completedReading).toMatchObject({
      status: "succeeded",
      assetUrls: ["https://cdn.apimart.example/out.mp4"],
      progressPercent: 100,
      settledUsd: 0.15,
      settledCredits: 1.5,
      actualDurationSec: 38,
      estimatedDurationSec: 45,
      remoteExpiresAt: 1_764_399_600_000,
    });

    const badProgress = readTaskResponse({
      response: { code: 200, data: { id: "task_bad", status: "processing", progress: 150 } },
      responseMapping: APIMART_IMAGE_QUERY_OP.response_mapping ?? null,
      statusMapping: APIMART_STATUS_MAPPING,
      wantedKind: "image",
    });
    expect(badProgress.progressPercent).toBeUndefined();
  });

  it("backfills settledCredits via a single GET /v1/logs/requests/{task_id} when terminal response omits credits_cost, ignoring 404 and refusing relays", async () => {
    const catalog = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-11-28T00:00:00Z").state;
    const vendor = { ...catalog.vendors.find((item) => item.key === "apimart")!, baseUrlHint: APIMART_VENDOR_SEED.baseUrl };
    const model = catalog.models.find((item) => item.vendorKey === "apimart" && item.modelKey === "doubao-seedance-2.5")!;
    const mapping = catalog.mappings.find((item) => item.vendorKey === "apimart" && item.modelKey === model.modelKey && item.taskKind === "text_to_video")!;

    vi.mocked(appFetch).mockResolvedValueOnce(
      Response.json({
        code: 200,
        data: [{ type: "consume", cost_usd: 0.24, cost_credits: 2.4, created_at: 1_764_313_200, model_name: "seedance-2.5" }],
      }),
    );

    const settled = await buildProfileTaskResult({
      response: {
        code: 200,
        data: {
          id: "task_log_hit",
          status: "completed",
          actual_time: 29,
          result: { videos: [{ url: ["https://cdn.apimart.example/v.mp4"], expires_at: 1_764_399_600 }] },
        },
      },
      mapping,
      operation: APIMART_VIDEO_QUERY_OP,
      request: { kind: "text_to_video", prompt: "lighthouse" },
      taskIdFallback: "task_log_hit",
      wantedKind: "video",
      vendor,
      model,
      apiKey: "sk-official-key",
    });

    expect(vi.mocked(appFetch)).toHaveBeenCalledTimes(1);
    expect(String(vi.mocked(appFetch).mock.calls[0]?.[0])).toBe("https://api.apimart.ai/v1/logs/requests/task_log_hit");
    expect(settled.result).toMatchObject({
      settledCredits: 2.4,
      settledUsd: 0.24,
      actualDurationSec: 29,
      remoteExpiresAt: 1_764_399_600_000,
      provenance: { cost: { amount: 2.4, currency: "credits", unit: "actual" } },
    });

    // Refunded failure via request logs -> settledCredits: 0
    vi.mocked(appFetch).mockReset().mockResolvedValueOnce(
      Response.json({
        code: 200,
        data: [{ type: "error", cost_usd: 0, cost_credits: 0, created_at: 1_764_313_300, model_name: "seedance-2.5" }],
      }),
    );
    const failedSettled = await buildProfileTaskResult({
      response: {
        code: 200,
        data: { id: "task_log_refund", status: "failed", error: { message: "content policy" } },
      },
      mapping,
      operation: APIMART_VIDEO_QUERY_OP,
      request: { kind: "text_to_video", prompt: "lighthouse" },
      taskIdFallback: "task_log_refund",
      wantedKind: "video",
      vendor,
      model,
      apiKey: "sk-official-key",
    });
    expect(failedSettled.result).toMatchObject({ status: "failed", settledCredits: 0, settledUsd: 0 });

    // 404 is silently ignored and never fails a completed task
    vi.mocked(appFetch).mockReset().mockResolvedValueOnce(new Response("not found", { status: 404 }));
    const ignored404 = await buildProfileTaskResult({
      response: {
        code: 200,
        data: {
          id: "task_log_404",
          status: "completed",
          result: { videos: [{ url: ["https://cdn.apimart.example/v2.mp4"] }] },
        },
      },
      mapping,
      operation: APIMART_VIDEO_QUERY_OP,
      request: { kind: "text_to_video", prompt: "lighthouse" },
      taskIdFallback: "task_log_404",
      wantedKind: "video",
      vendor,
      model,
      apiKey: "sk-official-key",
    });
    expect(ignored404.result.status).toBe("succeeded");
    expect(ignored404.result.settledCredits).toBeUndefined();

    // Modified relay baseUrl -> never sends API key to /v1/logs/requests
    vi.mocked(appFetch).mockReset();
    const relayVendor = { ...vendor, key: "custom-relay", baseUrlHint: "https://relay.example.com/v1" };
    await buildProfileTaskResult({
      response: { code: 200, data: { id: "task_relay", status: "completed", result: { videos: [{ url: ["https://cdn.apimart.example/v3.mp4"] }] } } },
      mapping,
      operation: APIMART_VIDEO_QUERY_OP,
      request: { kind: "text_to_video", prompt: "lighthouse" },
      taskIdFallback: "task_relay",
      wantedKind: "video",
      vendor: relayVendor,
      model,
      apiKey: "sk-relay-secret",
    });
    expect(vi.mocked(appFetch)).not.toHaveBeenCalled();
  });
});
