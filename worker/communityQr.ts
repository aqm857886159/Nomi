import type { AssetsFetcher } from "./byteRange";

/**
 * 永远有效的群码地址（README 引用它）：北京时间判断群码是否到期，未到期回群码，到期回维护者码。
 * 到期时刻与两张图的路径只来自构建写出的 /assets/community/current.json（源头是 scripts/marketing/content.mjs 的 groupQr），
 * worker 里不抄日期、不解析日期，只比较毫秒时间戳。
 */
export const COMMUNITY_QR_PATH = "/community/qr.png";
const CURRENT_PATH = "/assets/community/current.json";

type CommunityCurrent = { expiresAt: number; group: string; author: string };

export async function serveCommunityQr(request: Request, assets: AssetsFetcher, now: number): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const origin = new URL(request.url).origin;
  const metaResponse = await assets.fetch(new Request(`${origin}${CURRENT_PATH}`));
  if (!metaResponse.ok) return new Response("Community QR unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });
  const current = (await metaResponse.json()) as CommunityCurrent;
  const image = await assets.fetch(new Request(`${origin}${now >= current.expiresAt ? current.author : current.group}`));
  if (!image.ok) return new Response("Community QR unavailable", { status: 502, headers: { "Cache-Control": "no-store" } });

  const headers = new Headers({ "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" });
  const etag = image.headers.get("ETag");
  if (etag) headers.set("ETag", etag);
  if (etag && request.headers.get("If-None-Match")?.split(",").some((value) => value.trim() === etag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : image.body, { status: 200, headers });
}
