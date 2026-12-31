import { describe, expect, it, vi, beforeEach } from "vitest";

// 核心不变量测试（治「乱填也显示已连接」的假成功）：saveTikhubApiKey **先真实校验再落盘**——
// 校验失败时坏 key 绝不进凭据库。这里把 verify 与凭据 upsert 都桩掉，只锁「顺序 + 失败不落盘」这条编排契约。
// verify 本身的行为（打鉴权账户端点、401→auth、no-route 区分）在 tikhubConnector.test.ts 单独锁。

const verifyTikhubApiKey = vi.fn();
const resolveShareVideo = vi.fn();
const searchReferences = vi.fn();
const upsertModelCatalogVendorApiKey = vi.fn();
const clearModelCatalogVendorApiKey = vi.fn();
const importRemoteAsset = vi.fn();
// 凭据态：默认「已存且可解密」= ok，让「校验通过→落盘→回 ok」这条正路能走通。
let fixtureKey = "the-key";
let decryptStatus: "ok" | "missing" = "missing";

vi.mock("./tikhubConnector", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./tikhubConnector")>();
  return {
    ...actual,
    searchReferences: (...args: unknown[]) => searchReferences(...args),
    verifyTikhubApiKey: (...args: unknown[]) => verifyTikhubApiKey(...args),
    resolveShareVideo: (...args: unknown[]) => resolveShareVideo(...args),
  };
});
vi.mock("../assets/projectAssetRemoteImport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../assets/projectAssetRemoteImport")>()),
  importRemoteAsset: (...args: unknown[]) => importRemoteAsset(...args),
}));
vi.mock("../catalog/catalogStore", () => ({
  readCatalog: () => ({ apiKeysByVendor: { tikhub: decryptStatus === "ok" ? { safeStorage: "x" } : undefined } }),
  upsertModelCatalogVendorApiKey: (...args: unknown[]) => upsertModelCatalogVendorApiKey(...args),
  clearModelCatalogVendorApiKey: (...args: unknown[]) => clearModelCatalogVendorApiKey(...args),
}));
vi.mock("../catalog/secrets", () => ({
  apiKeyDecryptStatus: () => decryptStatus,
  decryptApiKeyRecord: () => (decryptStatus === "ok" ? fixtureKey : ""),
}));

import { importTikhubReference, importTikhubShareUrl, saveTikhubApiKey, searchTikhubReferences } from "./tikhubConnectorService";
import { buildSearchResult, extractMediaUrls } from "./referenceSearch";
import { TikhubConnectorError } from "./tikhubConnector";

beforeEach(() => {
  verifyTikhubApiKey.mockReset();
  searchReferences.mockReset();
  resolveShareVideo.mockReset();
  upsertModelCatalogVendorApiKey.mockReset();
  clearModelCatalogVendorApiKey.mockReset();
  importRemoteAsset.mockReset();
  fixtureKey = "the-key";
  decryptStatus = "missing";
  vi.stubEnv("NOMI_E2E", undefined);
  vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", undefined);
});

describe("importTikhubShareUrl — 解析后带 source evidence 落成项目素材", () => {
  it("真实导入编排把 resolved 视频和 loopback trusted origin 交给素材落盘边界", async () => {
    decryptStatus = "ok";
    vi.stubEnv("NOMI_E2E", "1");
    vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", "http://127.0.0.1:43210");
    resolveShareVideo.mockResolvedValue({ platform: "douyin", playUrl: "http://127.0.0.1:43210/fixture.mp4", videoId: "fixture-video" });
    importRemoteAsset.mockResolvedValue({ id: "asset-fixture" });

    const result = await importTikhubShareUrl({ projectId: "project-fixture", shareUrl: "抖音 https://v.douyin.com/fixture/" });

    expect(result).toEqual({ asset: { id: "asset-fixture" }, resolved: expect.objectContaining({ playUrl: "http://127.0.0.1:43210/fixture.mp4" }) });
    // 来源事实走主进程参数（素材库只认这里），载荷里不再带——渲染层载荷里的来源一律不读。
    expect(importRemoteAsset).toHaveBeenCalledWith(expect.objectContaining({
      projectId: "project-fixture",
      url: "http://127.0.0.1:43210/fixture.mp4",
    }), {
      sourceEvidence: expect.objectContaining({ connectorId: "tikhub", originalUrl: "抖音 https://v.douyin.com/fixture/", resolvedUrl: "http://127.0.0.1:43210/fixture.mp4" }),
    });
    expect(importRemoteAsset.mock.calls[0]?.[0]).not.toHaveProperty("sourceEvidence");
  });

  it("同一条链接连着点两下：只解析一次、只落一份", async () => {
    decryptStatus = "ok";
    resolveShareVideo.mockResolvedValue({ platform: "douyin", playUrl: "https://cdn.example/a.mp4" });
    importRemoteAsset.mockResolvedValue({ id: "asset-1" });
    const share = { projectId: "p", shareUrl: "https://v.douyin.com/twice/" };
    const [first, second] = await Promise.all([importTikhubShareUrl(share), importTikhubShareUrl(share)]);
    expect(second).toEqual(first);
    expect([resolveShareVideo.mock.calls.length, importRemoteAsset.mock.calls.length]).toEqual([1, 1]);
  });

  it("解析花了钱、下载没成：再点一次接着下载，不再解析；接着下还是不成，第三次才重新解析", async () => {
    decryptStatus = "ok";
    resolveShareVideo.mockResolvedValue({ platform: "douyin", playUrl: "https://cdn.example/b.mp4" });
    importRemoteAsset.mockRejectedValue(new Error("download failed"));
    const share = { projectId: "p", shareUrl: "https://v.douyin.com/retry/" };
    const resolved: number[] = [];
    for (let click = 0; click < 3; click += 1) {
      await expect(importTikhubShareUrl(share)).rejects.toThrow("download failed");
      resolved.push(resolveShareVideo.mock.calls.length);
    }
    expect(resolved).toEqual([1, 1, 2]);
  });

  it("同项目同一网址的两种分享文案只下一单，查询串不同各自落素材", async () => {
    decryptStatus = "ok";
    resolveShareVideo.mockResolvedValue({ platform: "douyin", playUrl: "https://cdn.example/q.mp4" });
    const share = { projectId: "p", shareUrl: "https://v.douyin.com/q/?id=1" };
    const quoted = { ...share, shareUrl: "抖音 " + share.shareUrl + " 看这里" };
    await Promise.all([
      importTikhubShareUrl(quoted),
      importTikhubShareUrl(share),
      importTikhubShareUrl({ ...share, shareUrl: "https://v.douyin.com/q/?id=2" }),
    ]);
    expect([resolveShareVideo.mock.calls.length, importRemoteAsset.mock.calls.length]).toEqual([2, 2]);
    expect(importRemoteAsset.mock.calls[0][1].sourceEvidence.originalUrl).toBe(quoted.shareUrl);
  });

  it("下载失败后另一条链接和另一项目都不占这次重下，链接过期后不自行再付一次", async () => {
    decryptStatus = "ok";
    const share = { projectId: "a", shareUrl: "https://v.douyin.com/resume/" };
    const quoted = { ...share, shareUrl: "抖音 " + share.shareUrl };
    resolveShareVideo.mockResolvedValueOnce({ platform: "douyin", playUrl: "https://cdn.example/paid.mp4" })
      .mockResolvedValue({ platform: "douyin", playUrl: "https://cdn.example/other.mp4" });
    importRemoteAsset.mockRejectedValueOnce(new Error("download failed"));
    await expect(importTikhubShareUrl(quoted)).rejects.toThrow("download failed");
    await importTikhubShareUrl({ ...quoted, projectId: "b" });
    await importTikhubShareUrl({ ...share, shareUrl: "https://v.douyin.com/other/" });
    importRemoteAsset.mockRejectedValueOnce(new Error("expired"));
    await expect(importTikhubShareUrl(share)).rejects.toThrow("expired");
    expect(importRemoteAsset.mock.calls.map(([input]) => [input.projectId, input.url])).toEqual([
      ["a", "https://cdn.example/paid.mp4"],
      ["b", "https://cdn.example/other.mp4"],
      ["a", "https://cdn.example/other.mp4"],
      ["a", "https://cdn.example/paid.mp4"],
    ]);
    expect(importRemoteAsset.mock.calls[3][1].sourceEvidence).toEqual(importRemoteAsset.mock.calls[0][1].sourceEvidence);
    expect(resolveShareVideo).toHaveBeenCalledTimes(3);
    await importTikhubShareUrl(share);
    expect(resolveShareVideo).toHaveBeenCalledTimes(4);
  });

  it("重下也要当前凭据有效，切换连接后不能复用上一份直链", async () => {
    decryptStatus = "ok";
    const share = { projectId: "p", shareUrl: "https://v.douyin.com/credential/" };
    resolveShareVideo.mockResolvedValueOnce({ platform: "douyin", playUrl: "https://cdn.example/first.mp4" })
      .mockResolvedValueOnce({ platform: "douyin", playUrl: "https://cdn.example/second.mp4" });
    importRemoteAsset.mockRejectedValueOnce(new Error("download failed"));
    await expect(importTikhubShareUrl(share)).rejects.toThrow("download failed");
    decryptStatus = "missing";
    await expect(importTikhubShareUrl(share)).rejects.toMatchObject({ kind: "missing-key" });
    expect(importRemoteAsset).toHaveBeenCalledOnce();
    decryptStatus = "ok";
    fixtureKey = "other-key";
    await importTikhubShareUrl(share);
    expect(resolveShareVideo).toHaveBeenCalledTimes(2);
    expect(importRemoteAsset.mock.calls[1][0].url).toBe("https://cdn.example/second.mp4");
  });
});

describe("saveTikhubApiKey — 先校验再落盘", () => {
  it("校验通过 → 落盘并回 status:'ok'", async () => {
    verifyTikhubApiKey.mockResolvedValue(undefined);
    decryptStatus = "ok"; // 落盘后读回来是 ok
    const result = await saveTikhubApiKey({ apiKey: "  good-key  " });
    expect(verifyTikhubApiKey).toHaveBeenCalledWith("good-key"); // 已 trim
    expect(upsertModelCatalogVendorApiKey).toHaveBeenCalledWith("tikhub", { apiKey: "good-key", enabled: true });
    expect(result).toEqual({ status: "ok", hasKey: true });
  });

  it("校验失败（auth）→ **不落盘**、把 auth 抛给渲染层（不是假的「已连接」）", async () => {
    verifyTikhubApiKey.mockRejectedValue(new TikhubConnectorError("auth", "无效密钥", 401));
    await expect(saveTikhubApiKey({ apiKey: "bad-key" })).rejects.toMatchObject({ kind: "auth" });
    // 关键：坏 key 一次都没写进凭据库。
    expect(upsertModelCatalogVendorApiKey).not.toHaveBeenCalled();
  });

  it("线路不通（no-route）→ 不落盘、抛 no-route（区分「网络问题」而非「key 无效」）", async () => {
    verifyTikhubApiKey.mockRejectedValue(new TikhubConnectorError("no-route", "连不上"));
    await expect(saveTikhubApiKey({ apiKey: "key" })).rejects.toMatchObject({ kind: "no-route" });
    expect(upsertModelCatalogVendorApiKey).not.toHaveBeenCalled();
  });

  it("空 key → missing-key，且不校验、不落盘", async () => {
    await expect(saveTikhubApiKey({ apiKey: "   " })).rejects.toMatchObject({ kind: "missing-key" });
    expect(verifyTikhubApiKey).not.toHaveBeenCalled();
    expect(upsertModelCatalogVendorApiKey).not.toHaveBeenCalled();
  });
});

describe("找参考：只允许当前轮更新导入地址", () => {
  const search = (keyword: string) => searchTikhubReferences({ platform: "tiktok", keyword });
  const pick = { projectId: "project-b", platform: "tiktok", itemId: "shared" };
  function page(tag: string) {
    const materials = ["shared", tag].map((id) => ({
      id, video_info: { video_url: { "720p": `https://media.invalid/${tag}.mp4` } },
    }));
    const body = { data: { materials } };
    return { result: buildSearchResult("tiktok", body, tag, tag), mediaUrls: extractMediaUrls("tiktok", body) };
  }

  it.each(["成功", "失败"])("离开的面板晚到，新检索%s时仍用最近可见页，不重查", async (status) => {
    decryptStatus = "ok";
    searchReferences.mockResolvedValueOnce(page("initial"));
    await search("initial");
    let finish!: () => void;
    searchReferences.mockReturnValueOnce(new Promise((resolve) => { finish = () => resolve(page("late")); }));
    const late = search("late");
    if (status === "成功") {
      searchReferences.mockResolvedValueOnce(page("fresh"));
      const result = await search("fresh");
      expect(JSON.stringify(result)).not.toContain("media.invalid");
    } else {
      searchReferences.mockRejectedValueOnce(new TikhubConnectorError("no-route", "offline"));
      await expect(search("fresh")).rejects.toMatchObject({ kind: "no-route" });
    }
    finish();
    await late;
    const tag = status === "成功" ? "fresh" : "initial";
    await importTikhubReference(pick);
    expect(importRemoteAsset.mock.calls[0][0]).toMatchObject({ projectId: pick.projectId, url: `https://media.invalid/${tag}.mp4` });
    await expect(importTikhubReference({ ...pick, itemId: "late" })).rejects.toMatchObject({ kind: "no-play-url" });
    await expect(importTikhubReference({ ...pick, platform: "xhs" })).rejects.toMatchObject({ kind: "no-play-url" });
    expect(importRemoteAsset).toHaveBeenCalledOnce();
    expect(searchReferences).toHaveBeenCalledTimes(3);
  });
});
