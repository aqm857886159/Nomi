/**
 * 安装包和更新文件在我们自己存储里的那一份（R2 桶 nomi-site-clips 的 releases/ 下，和 clips/ 互不相干）。
 *
 * - 文件放在 releases/<版本>/<SHA256>：名字就是内容的校验和，一个地址只可能是那一份字节。
 * - 哪一版是「现在」只看 releases/manifest.json：第一项是现在，第二项是上一版。它由 worker/releaseCopy.ts 在整版到齐以后才写。
 * - 清单缺、文件缺、大小不对、读出错、读太慢，一律当「没有」，由调用的人跳去 GitHub 拿原文件。
 */
import { parseByteRange } from "./byteRange";

export type StoredObject = { size: number; etag: string; checksums: { sha256?: ArrayBuffer } };
export type StoredBody = StoredObject & { body: ReadableStream<Uint8Array>; text(): Promise<string> };
export interface ReleaseBucket {
  head(key: string): Promise<StoredObject | null>;
  get(key: string, options?: { range?: { offset: number; length: number } }): Promise<StoredBody | null>;
  put(
    key: string,
    value: ReadableStream<Uint8Array> | string,
    options?: { sha256?: string; onlyIf?: { etagMatches?: string; etagDoesNotMatch?: string } },
  ): Promise<StoredObject | null>;
  list(options: { prefix: string }): Promise<{ objects: ReadonlyArray<{ key: string }> }>;
  delete(keys: string[]): Promise<void>;
}

/** 一版：发布页上的文件名 → 那份内容。两个名字内容一样（Nomi-windows-setup.exe 就是 Nomi-win-x64.exe）就指着同一份。 */
export type StoredRelease = { tag: string; files: Record<string, { sha256: string; size: number }> };

export const RELEASES_PREFIX = "releases/";
export const MANIFEST_KEY = `${RELEASES_PREFIX}manifest.json`;
export const objectKey = (tag: string, sha256: string): string => `${RELEASES_PREFIX}${tag}/${sha256}`;

/** 存储这么久没回话就当它坏了：人在等下载，GitHub 那条路还在。 */
const STORE_DEADLINE_MS = 5_000;

/** 问一次存储。没配、报错、太慢都当「没有」，调用的人就去 GitHub。 */
export async function askStore<T>(
  bucket: ReleaseBucket | undefined,
  ask: (bucket: ReleaseBucket) => Promise<T | null>,
): Promise<T | null> {
  if (!bucket) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${STORE_DEADLINE_MS} ms`)), STORE_DEADLINE_MS);
  });
  try {
    return await Promise.race([ask(bucket), deadline]);
  } catch (error) {
    console.error("release store failed, using GitHub instead", error);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** 清单读不懂就当没有。etag 留给写清单的人：只在它没被别人改过时才写。 */
export async function readManifest(bucket: ReleaseBucket): Promise<{ releases: StoredRelease[]; etag?: string }> {
  const stored = await bucket.get(MANIFEST_KEY);
  if (!stored) return { releases: [] };
  try {
    const { releases } = JSON.parse(await stored.text()) as { releases: StoredRelease[] };
    return { releases: Array.isArray(releases) ? releases : [], etag: stored.etag };
  } catch {
    return { releases: [], etag: stored.etag };
  }
}

/** 给某一版的一个文件，能从断的地方接着下。拿不出原来那一份就回 null。 */
export async function openStoredFile(
  request: Request,
  bucket: ReleaseBucket,
  tag: string,
  file: string,
): Promise<Response | null> {
  const { releases } = await readManifest(bucket);
  const files = releases.find((release) => release.tag === tag)?.files;
  if (!files || !Object.hasOwn(files, file)) return null;
  const { sha256, size } = files[file];
  const key = objectKey(tag, sha256);
  const etag = `"${sha256}"`;
  const headers = new Headers({
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Content-Disposition": `attachment; filename="${file}"`,
    "Content-Length": String(size),
    "Content-Type": "application/octet-stream",
    ETag: etag,
  });

  if (request.method === "HEAD") {
    const stored = await bucket.head(key);
    return stored?.size === size ? new Response(null, { headers }) : null;
  }

  // 接着下的人带着上次的 ETag 来：对不上（比如上一段是从 GitHub 拿的）就整份重给。R2 自己不认 If-Range。
  const ifRange = request.headers.get("If-Range");
  const wanted = ifRange === null || ifRange === etag ? request.headers.get("Range") : null;
  const range = wanted === null ? null : parseByteRange(wanted, size);
  if (range === "unsatisfiable") {
    return new Response(null, { status: 416, headers: { "Cache-Control": "no-store", "Content-Range": `bytes */${size}` } });
  }

  // 分段交给 R2 自己取，字节不过 JS：几百兆的文件要最后一段，也只读最后一段。
  const length = range ? range.end - range.start + 1 : size;
  const stored = await bucket.get(key, range ? { range: { offset: range.start, length } } : undefined);
  if (!stored) return null;
  if (stored.size !== size) {
    await stored.body.cancel();
    return null;
  }
  if (!range) return new Response(stored.body, { headers });
  headers.set("Content-Length", String(length));
  headers.set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
  return new Response(stored.body, { status: 206, headers });
}
