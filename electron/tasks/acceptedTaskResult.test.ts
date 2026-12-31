import { afterEach, describe, expect, it, vi } from "vitest";
import { generatedMediaValidationError } from "../assets/generatedMediaDecode";
import { matchNomiErrorCode } from "../shared/nomiErrorCodes";
import type { PaidSubmissionReceipt } from "../productionRun/paidSubmissionReceipt";
import type { TaskRequest } from "../taskTypes";

const importRemoteAsset = vi.hoisted(() => vi.fn());
vi.mock("../assets/projectAssetRemoteImport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../assets/projectAssetRemoteImport")>()),
  importRemoteAsset: (...args: unknown[]) => importRemoteAsset(...args),
}));

const { recoverAcceptedTask } = await import("./acceptedTaskResult");

afterEach(() => {
  importRemoteAsset.mockReset();
});

function syncReceipt(url: string): PaidSubmissionReceipt {
  return {
    vendorKey: "acme",
    modelKey: "img-1",
    modeId: "text_to_image",
    baseUrl: "http://127.0.0.1:9999",
    authType: "none",
    model: {
      modelKey: "img-1",
      vendorKey: "acme",
      kind: "image",
      labelZh: "Test Image",
      enabled: true,
      createdAt: "",
      updatedAt: "",
    },
    mapping: {
      id: "mapping-img-1",
      vendorKey: "acme",
      modelKey: "img-1",
      taskKind: "text_to_image",
      name: "img-1",
      enabled: true,
      createdAt: "",
      updatedAt: "",
      create: {
        method: "POST",
        path: "/v1/images/generations",
        body: { prompt: "{{request.prompt}}" },
        response_mapping: { image_url: "data.0.url" },
      },
    },
    remoteTaskId: null,
    taskId: "task-sync-receipt-1",
    acceptedAt: "2026-12-11T00:00:00.000Z",
    rawAcceptance: { data: [{ url }] },
    source: "profile",
  };
}

const request: TaskRequest = {
  kind: "text_to_image",
  prompt: "a blue whale",
  extras: { projectId: "project-1", nodeId: "node-1" },
};

describe("recoverAcceptedTask", () => {
  it("settles deterministic GeneratedMediaValidationError as terminal failed instead of throwing into an infinite poll loop", async () => {
    importRemoteAsset.mockRejectedValueOnce(generatedMediaValidationError("decode_failed"));

    const result = await recoverAcceptedTask(syncReceipt("data:image/jpeg;base64,/9j/4A=="), request);

    expect(result.status).toBe("failed");
    expect(result.id).toBe("task-sync-receipt-1");
    expect(result.assets).toEqual([]);
    expect(matchNomiErrorCode(result.error ?? "")).toBe("output-unreadable");
    expect(importRemoteAsset).toHaveBeenCalledTimes(1);
  });

  it("does not offer remote recovery for a synthetic id, even with a tagged video diagnostic", async () => {
    const failure = generatedMediaValidationError("incomplete_video", "video");
    importRemoteAsset.mockRejectedValueOnce(failure);
    const url = "https://cdn.example/clip.mp4";
    const receipt = syncReceipt(url);
    const result = await recoverAcceptedTask({
      ...receipt, source: "assets", model: { ...receipt.model, kind: "video" }, rawAcceptance: [url],
    }, { ...request, kind: "text_to_video" });
    expect(result).toMatchObject({ status: "failed", id: receipt.taskId, error: failure.message });
    expect(result.errorCode).toBeUndefined();
  });

  it("still throws transient download failures so polling can retry recovery without re-submitting a paid order", async () => {
    importRemoteAsset.mockRejectedValueOnce(new Error("download interrupted"));

    await expect(recoverAcceptedTask(syncReceipt("https://cdn.example/paid.png"), request)).rejects.toThrow(/download interrupted/);
    expect(importRemoteAsset).toHaveBeenCalledTimes(1);
  });
});
