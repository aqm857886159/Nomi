/**
 * /clips/* 的片源：R2 桶 nomi-site-clips（转存的模型页作品短片与封面，桶不开公开访问）。
 * 这里只把 R2 对象包成「像静态资产一样」的 200 响应（带 ETag 与 Content-Length），
 * 片子的区间请求（206 / 416）仍由 worker/byteRange.ts 的 serveAssetWithRanges 唯一负责。
 *
 * 另有一类是整包下载（/clips/<id>.zip，一两百 MB）：只放行清单 site-films.json 的 downloads
 * 里登记过的名字；区间直接向 R2 要那一段，不经 JS 逐块切、不进边缘缓存（那条路会把整包
 * 分两股缓冲）。回的 206 / 416 原样穿过 serveAssetWithRanges。
 * 没复用 releaseStore.ts 的 openStoredFile：它按版本号去读安装包桶里的发版清单，才知道取哪个对象、
 * 多大、什么指纹，整包在另一个桶、没有那份清单，光加 export 接不上。
 */
import siteFilms from "../marketing/content/site-films.json";
import { type AssetsFetcher, parseByteRange } from "./byteRange";

export type ClipObject = {
  body: ReadableStream<Uint8Array>;
  size: number;
  httpEtag: string;
  httpMetadata?: { contentType?: string };
};
export type ClipsBucket = {
  head(key: string): Promise<Omit<ClipObject, "body"> | null>;
  get(key: string, options?: { range: { offset: number; length: number } }): Promise<ClipObject | null>;
};

// 与 scripts/marketing/library/clips.mjs 的 clipKey / clipPosterKey 同形
const CLIP_KEY = /^clips\/[a-z0-9][a-z0-9_-]{2,80}\.(?:preview\.mp4|mp4|webp)$/;

export const CLIP_CACHE_CONTROL = "public, max-age=3600";
/** private：serveAssetWithRanges 看到它就不往边缘缓存里放。 */
export const DOWNLOAD_CACHE_CONTROL = "private, max-age=3600";

/** 路径 → 存下来叫什么。不在这张表里的 zip 一律 404，桶里多出别的也下不到。 */
const DOWNLOADS = new Map(siteFilms.downloads.map(({ id, name }) => [`/clips/${id}.zip`, { id, name }]));

async function serveDownload(request: Request, bucket: ClipsBucket, id: string, name: string): Promise<Response> {
  const key = `clips/${id}.zip`;
  const meta = await bucket.head(key);
  if (!meta) return new Response("Not Found", { status: 404 });
  const headers = new Headers({
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename="${id}.zip"; filename*=UTF-8''${encodeURIComponent(name)}`,
    "Accept-Ranges": "bytes",
    ETag: meta.httpEtag,
    "Cache-Control": DOWNLOAD_CACHE_CONTROL,
  });
  // 续传：浏览器带着上次的 ETag 来，包换过了就从头给整包，不把两份拼在一起。
  const ifRange = request.headers.get("If-Range");
  const rangeHeader = ifRange === null || ifRange === meta.httpEtag ? request.headers.get("Range") : null;
  const range = request.method === "GET" && rangeHeader !== null ? parseByteRange(rangeHeader, meta.size) : null;
  if (range === "unsatisfiable") {
    headers.set("Content-Range", `bytes */${meta.size}`);
    return new Response(null, { status: 416, headers });
  }
  const length = range ? range.end - range.start + 1 : meta.size;
  headers.set("Content-Length", String(length));
  if (range) headers.set("Content-Range", `bytes ${range.start}-${range.end}/${meta.size}`);
  const status = range ? 206 : 200;
  if (request.method === "HEAD") return new Response(null, { status, headers });
  const object = await bucket.get(key, range ? { range: { offset: range.start, length } } : undefined);
  if (!object) return new Response("Not Found", { status: 404 });
  return new Response(object.body, { status, headers });
}

export function clipsFetcher(bucket: ClipsBucket | undefined): AssetsFetcher {
  return {
    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      const download = DOWNLOADS.get(pathname);
      if (bucket && download) return serveDownload(request, bucket, download.id, download.name);
      const key = pathname.slice(1);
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
