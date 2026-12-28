import { describe, expect, it, vi } from "vitest";

const localize = vi.hoisted(() => vi.fn());
vi.mock("./localizeTaskAsset", () => ({ localizeTaskAsset: localize }));
import { landTaskLastFrame } from "./landTaskLastFrame";

describe("画布那条路落尾帧", () => {
  it("落成本地图；下载失败只算没给，不抛（视频不能因此变失败）", async () => {
    localize.mockResolvedValueOnce({ url: "nomi-local://asset/p/frame.png" });
    await expect(landTaskLastFrame("p", undefined, { url: "https://cdn.example.test/f" })).resolves.toEqual({ url: "nomi-local://asset/p/frame.png" });
    localize.mockRejectedValueOnce(new Error("retrieval-download"));
    await expect(landTaskLastFrame("p", undefined, { url: "https://cdn.example.test/f" })).resolves.toEqual({ url: null });
    await expect(landTaskLastFrame("p", undefined, undefined)).resolves.toBeUndefined();
  });
});
