import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalAsset } from "./assetLocalization";
import type { Vendor } from "./types";

const probed = vi.hoisted(() => ({ urls: [] as string[] }));
vi.mock("../assets/providerMediaFetch", () => ({
  probeProviderLink: async (url: string) => { probed.urls.push(url); return "alive"; },
}));

import { applyBuiltinSeeds } from "./seedBuiltins";
import { assetIngestionResolver, assetLocalizationOptions, localizeForSend } from "./assetTransportRuntime";

const LOCAL = "nomi-local://asset/p/assets/generated/still.png";
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
const noUpload = async () => { throw new Error("这条路不该上传"); };

/** 走产品的发送入口：真目录、真通道解析、真决定点，只把「打得开吗」的网络试探换成恒打得开。 */
async function sent(vendorKey: string, originalUrl: string) {
  const { state } = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "now");
  const vendor = state.vendors.find((row) => row.key === vendorKey) as Vendor;
  const asset: LocalAsset = { bytes: PNG, contentType: "image/png", fileName: "still.png", originalUrl };
  const { value } = await localizeForSend({ urls: [LOCAL] }, assetIngestionResolver(vendor, state),
    () => asset, noUpload, noUpload, assetLocalizationOptions(vendor, undefined), noUpload);
  return (value as { urls: string[] }).urls[0];
}

describe("服务商自己出的图再当参考递回去", () => {
  beforeEach(() => { probed.urls.length = 0; });

  it.each([
    "https://files.metaso.cn/api/minimax/v1/files/1/content?expires=1&signature=a",
    "https://metaso.cn/api/minimax/v2/video_generation/1/content?signature=a",
  ])("秘塔取不回自己的文件：%s 换成图片本体", async (own) => {
    expect(await sent("metaso", own)).toBe(`data:image/png;base64,${PNG.toString("base64")}`);
    expect(probed.urls).toEqual([]);
  });

  it("只认真域名，别家的链接照旧直接用、不多传一次", async () => {
    for (const [vendor, link] of [
      ["metaso", "https://cdn.example.com/still.png"],
      ["metaso", "https://notmetaso.cn/still.png"],
      ["apimart", "https://files.metaso.cn/api/minimax/v1/files/1/content"],
    ]) expect(await sent(vendor, link)).toBe(link);
  });
});
