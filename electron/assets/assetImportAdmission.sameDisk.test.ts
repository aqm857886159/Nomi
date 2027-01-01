// 落盘前的权威闸和确认框用同一个「实际要写多少」：同盘克隆记 0，要转格式的副本照算。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { assertNativeImportAdmitted } from "./assetImportAdmission";

const probe = vi.hoisted(() => ({ videoCodec: "h264" }));
vi.mock("./storageCapacity", () => ({ readStorageCapacity: () => ({ freeBytes: 1024 ** 3 }) }));
vi.mock("./assetImportProgress", () => ({ canReuseOriginal: async () => true }));
vi.mock("../export/mediaProbe", async (original) => ({
  ...(await original<object>()),
  probeMediaMetadata: async () => ({ videoCodec: probe.videoCodec, hasAudio: false }),
}));

describe("剩 1 GB 时同一块盘的 1.5 GB 片子", () => {
  it("原样能放的过闸，要转格式的照旧挡下", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-same-disk-"));
    const sourcePath = path.join(dir, "clip.mp4");
    fs.writeFileSync(sourcePath, "x");
    const admit = () => assertNativeImportAdmitted({ projectId: "p", projectRoot: dir, sourcePath, fileName: "clip.mp4",
      contentType: "video/mp4", sizeBytes: 1.5 * 1024 ** 3, surface: "asset-library" });
    await expect(admit()).resolves.toBeUndefined();
    probe.videoCodec = "prores";
    await expect(admit()).rejects.toMatchObject({ rejection: { reason: "no-disk-space" } });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
