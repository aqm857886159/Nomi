/**
 * /clips/* 的片源：R2 桶 nomi-site-clips（转存的模型页作品短片与封面，桶不开公开访问）。
 * 这里只把 R2 对象包成「像静态资产一样」的 200 响应（带 ETag 与 Content-Length），
 * 区间请求（206 / 416）仍由 worker/byteRange.ts 的 serveAssetWithRanges 唯一负责。
 */
import type { AssetsFetcher } from "./byteRange";

export type ClipObject = {
  body: ReadableStream<Uint8Array>;
  size: number;
  httpEtag: string;
  httpMetadata?: { contentType?: string };
};
export type ClipsBucket = { get(key: string): Promise<ClipObject | null> };

// 与 scripts/marketing/library/clips.mjs 的 clipKey / clipPosterKey 同形
const CLIP_KEY = /^clips\/[a-z0-9][a-z0-9_-]{2,80}\.(?:preview\.mp4|mp4|webp)$/;

export const CLIP_CACHE_CONTROL = "public, max-age=3600";

export function clipsFetcher(bucket: ClipsBucket | undefined): AssetsFetcher {
  return {
    async fetch(request: Request): Promise<Response> {
      const key = new URL(request.url).pathname.slice(1);
      if (!bucket || !CLIP_KEY.test(key)) return new Response("Not Found", { status: 404 });
      const object = await bucket.get(key);
      if (!object) return new Response("Not Found", { status: 404 });
      return new Response(object.body, {
        status: 200,
        headers: {
          "Content-Type": object.httpMetadata?.contentType ?? "application/octet-stream",
          "Content-Length": String(object.size),
          ETag: object.httpEtag,
          // 下架后边缘缓存最多再回一小时，所以不设长期 immutable
          "Cache-Control": CLIP_CACHE_CONTROL,
        },
      });
    },
  };
}
