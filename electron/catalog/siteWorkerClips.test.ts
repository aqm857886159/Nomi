import { describe, expect, it } from "vitest";
import worker, { type WorkerEnv } from "../../worker";
import type { ClipsBucket } from "../../worker/clipsBucket";

// /clips/* 从 R2 桶读转存的作品短片；区间仍由 serveAssetWithRanges 负责（同一份实现，不另写）。

const BYTES = Uint8Array.from({ length: 40 }, (_, i) => i);
const KEY = "clips/bili-bv1pi3r64ela-29.mp4";

function bucketWith(entries: Record<string, { bytes: Uint8Array; type: string }>): ClipsBucket {
  return {
    async head() {
      return null; // 只有整包下载用到，那条路在 worker/clipsBucket.test.ts
    },
    async get(key) {
      const hit = entries[key];
      if (!hit) return null;
      return {
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(hit.bytes);
            controller.close();
          },
        }),
        size: hit.bytes.length,
        httpEtag: '"clip-etag"',
        httpMetadata: { contentType: hit.type },
      };
    },
  };
}

const env = (bucket?: ClipsBucket): WorkerEnv => ({
  ASSETS: { fetch: async () => new Response("asset", { status: 200 }) },
  CLIPS: bucket as WorkerEnv["CLIPS"], // /clips/* 只用到 get
});

const fixedLength = (globalThis as { FixedLengthStream?: unknown }).FixedLengthStream;
if (!fixedLength) {
  (globalThis as { FixedLengthStream?: unknown }).FixedLengthStream = class {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array>;
    constructor() {
      const t = new TransformStream<Uint8Array, Uint8Array>();
      this.readable = t.readable;
      this.writable = t.writable;
    }
  };
}

describe("site worker /clips/*", () => {
  const bucket = bucketWith({ [KEY]: { bytes: BYTES, type: "video/mp4" } });

  it("answers a Range request from R2 with 206 and the exact slice", async () => {
    const res = await worker.fetch(new Request(`https://nomiaqm.com/${KEY}`, { headers: { Range: "bytes=10-19" } }), env(bucket));
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe("bytes 10-19/40");
    expect(res.headers.get("Content-Type")).toBe("video/mp4");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(BYTES.slice(10, 20));
  });

  it("serves the whole object with a short cache lifetime so a takedown disappears within the hour", async () => {
    const res = await worker.fetch(new Request(`https://nomiaqm.com/${KEY}`), env(bucket));
    expect(res.status).toBe(200);
    expect(res.headers.get("Accept-Ranges")).toBe("bytes");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(res.headers.get("Cache-Control")).not.toMatch(/immutable/);
  });

  it("returns 404 for a missing object, a malformed key, and an unbound bucket", async () => {
    expect((await worker.fetch(new Request("https://nomiaqm.com/clips/nope-nope.mp4"), env(bucket))).status).toBe(404);
    expect((await worker.fetch(new Request("https://nomiaqm.com/clips/Bad_Key.mp4"), env(bucket))).status).toBe(404);
    expect((await worker.fetch(new Request(`https://nomiaqm.com/${KEY}`), env(undefined))).status).toBe(404);
  });

  it("serves the grid preview key like any other clip object", async () => {
    const previewKey = "clips/abc-def-1.preview.mp4";
    const previewBucket = bucketWith({ [previewKey]: { bytes: BYTES, type: "video/mp4" } });
    const res = await worker.fetch(new Request(`https://nomiaqm.com/${previewKey}`), env(previewBucket));
    expect(res.status).toBe(200);
  });

  it("never lets /clips/* fall through to the static assets", async () => {
    const res = await worker.fetch(new Request("https://nomiaqm.com/clips/readme.txt"), env(bucket));
    expect(res.status).toBe(404);
    expect(await res.text()).not.toBe("asset");
  });
});
