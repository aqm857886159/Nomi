// 落盘前的权威闸和确认框用同一个「实际要写多少」：同盘克隆记 0，要转格式的副本照算。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { measureImportWriteBytes } from "./assetImportAdmission";
import { admitMediaImport, IMPORT_DISK_RESERVE_BYTES } from "../shared/contracts/mediaImportPolicy";

vi.mock("./assetImportProgress", () => ({ canReuseOriginal: async () => true }));

describe("同卷视频需要的实际写入", () => {
  it("同盘克隆原件记零，预检不猜转码副本的字节数", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-same-disk-"));
    const sourcePath = path.join(root, "clip.mp4");
    fs.writeFileSync(sourcePath, "clip");
    try {
      const capacity = { freeBytes: IMPORT_DISK_RESERVE_BYTES + 3 };
      const originalOnly = await measureImportWriteBytes({ projectRoot: root, sourcePath });
      expect(originalOnly).toBe(0);
      expect(admitMediaImport("asset-library", { kind: "video", sizeBytes: 4, writeBytes: originalOnly }, capacity).ok).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
