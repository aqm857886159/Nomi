import { describe, expect, it } from "vitest";
import siteFilms from "../marketing/content/site-films.json";
import { serveAssetWithRanges } from "./byteRange";
import { type ClipsBucket, clipsFetcher } from "./clipsBucket";

const BYTES = new TextEncoder().encode("0123456789");
const ETAG = '"pack-v1"';

/** 桶里什么都有（连没登记的名字也给），这样 404 只能来自登记表。 */
/** 记下向桶要了哪一段：续传必须让 R2 只取那一段，不能整个拿回来再切（111 MB 会撑爆内存）。 */
const asked: unknown[] = [];
const bucket: ClipsBucket = {
  head: async () => ({ size: BYTES.length, httpEtag: ETAG }),
  get: async (_key, options) => {
    asked.push(options?.range);
    const { offset, length } = options?.range ?? { offset: 0, length: BYTES.length };
    return { body: new Response(BYTES.slice(offset, offset + length)).body!, size: BYTES.length, httpEtag: ETAG };
  },
};

// 走和线上同一条路：clipsFetcher 外面套 serveAssetWithRanges。
const download = (path: string, headers: Record<string, string> = {}) =>
  serveAssetWithRanges(new Request(`https://nomiaqm.com${path}`, { headers }), clipsFetcher(bucket), () => new TransformStream(), undefined, {}, undefined);

describe("整包下载只放行登记过的名字", () => {
  const [pack] = siteFilms.downloads;
  const path = `/clips/${pack.id}.zip`;

  it("登记过的能整个下，中文文件名存得对", async () => {
    const response = await download(path);
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Length")).toBe("10");
    expect(await response.text()).toBe("0123456789");
    const encoded = /filename\*=UTF-8''(.+)$/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
    expect(decodeURIComponent(encoded ?? "")).toBe(pack.name);
  });

  it("断了能从中间接着下：206，范围对；包换过了就回整包", async () => {
    const response = await download(path, { Range: "bytes=4-", "If-Range": ETAG });
    expect(response.status).toBe(206);
    expect(response.headers.get("Content-Range")).toBe("bytes 4-9/10");
    expect(response.headers.get("Content-Length")).toBe("6");
    expect(await response.text()).toBe("456789");
    expect(asked.at(-1)).toEqual({ offset: 4, length: 6 });
    const replaced = await download(path, { Range: "bytes=4-", "If-Range": '"pack-v0"' });
    expect(replaced.status).toBe(200);
  });

  it("没登记的 zip 是 404", async () => {
    expect((await download("/clips/someone-else.zip")).status).toBe(404);
  });
});
