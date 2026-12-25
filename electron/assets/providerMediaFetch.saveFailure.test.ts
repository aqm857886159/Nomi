import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, it } from "vitest";
import { PROVIDER_MEDIA_BYTE_CAP } from "../shared/assets/providerMediaRetrievalBudget";
import { fetchProviderMedia, providerMediaSaveFailure } from "./providerMediaFetch";

// 真的发请求、真的失败，再问「创作者该怎么办」：链接死了要他换一条，网络不好只要他等——说反了他会白忙。
const server = http.createServer((req, res) => {
  const [, status = "200", type = "video/mp4", size = "4"] = (req.url ?? "").split("|").map(decodeURIComponent);
  res.writeHead(Number(status), { "Content-Type": type, "Content-Length": size });
  res.end(size === "4" ? "body" : undefined);
});
let origin = "";
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/a.mp4`;
});
afterAll(() => { server.closeAllConnections(); server.close(); });

it.each([
  ["404", "|404", "link-expired"],
  ["403（签名过期）", "|403|application/xml", "link-expired"],
  ["200 却回了网页", "|200|text/html", "link-expired"],
  ["限流", "|429", "link-unreachable"],
  ["服务器出错", "|503", "link-unreachable"],
  ["声明的大小超过上限", `|200|video/mp4|${PROVIDER_MEDIA_BYTE_CAP + 1}`, "over-hard-cap"],
])("%s → %s → %s", async (_name, path, reason) => {
  const error = await fetchProviderMedia(origin + path).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(Error);
  expect(providerMediaSaveFailure(error)).toBe(reason);
});

it("连不上 → 等网络；磁盘满 → 腾空间；说不清的只说没存成", async () => {
  const refused = await fetchProviderMedia("http://127.0.0.1:1/a.mp4").catch((caught: unknown) => caught);
  expect(providerMediaSaveFailure(refused)).toBe("link-unreachable");
  expect(providerMediaSaveFailure(Object.assign(new Error("write"), { code: "ENOSPC" }))).toBe("no-disk-space");
  expect(providerMediaSaveFailure(new Error("bytes are not a video"))).toBe("import-failed");
});
