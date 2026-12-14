import { describe, expect, it } from "vitest";
import worker, { type WorkerEnv } from "../../worker";
import { serveCommunityQr } from "../../worker/communityQr";

// 群码到期 = 2026-12-17 00:00 北京时间 = 2026-12-16T16:00:00Z。worker 只比较构建写出的毫秒时间戳。
const EXPIRES_AT = Date.parse("2026-12-16T16:00:00Z");
const CURRENT = { expires: "2026-12-17", expiresAt: EXPIRES_AT, group: "/assets/community/group-qr.png", author: "/assets/community/maintainer-qr.png" };
const URL_ = "https://nomiaqm.com/community/qr.png";

function assets() {
  return {
    async fetch(request: Request): Promise<Response> {
      const { pathname } = new URL(request.url);
      if (pathname === "/assets/community/current.json") return Response.json(CURRENT);
      if (pathname === CURRENT.group) return new Response("GROUP", { headers: { ETag: '"g"' } });
      if (pathname === CURRENT.author) return new Response("AUTHOR", { headers: { ETag: '"a"' } });
      return new Response("nope", { status: 404 });
    },
  };
}

describe("site worker /community/qr.png", () => {
  it("serves the group QR until 00:00 Beijing time on the expiry date", async () => {
    const response = await serveCommunityQr(new Request(URL_), assets(), EXPIRES_AT - 1);
    expect(await response.text()).toBe("GROUP");
    expect(response.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(response.headers.get("ETag")).toBe('"g"');
    expect(response.headers.get("Content-Type")).toBe("image/png");
  });

  it("serves the maintainer QR from 00:00 on the expiry date", async () => {
    const response = await serveCommunityQr(new Request(URL_), assets(), EXPIRES_AT);
    expect(await response.text()).toBe("AUTHOR");
    expect(response.headers.get("ETag")).toBe('"a"');
  });

  it("answers a matching If-None-Match with 304, and a stale one (group etag after the switch) with the new image", async () => {
    const same = await serveCommunityQr(new Request(URL_, { headers: { "If-None-Match": '"g"' } }), assets(), EXPIRES_AT - 1);
    expect(same.status).toBe(304);
    const switched = await serveCommunityQr(new Request(URL_, { headers: { "If-None-Match": '"g"' } }), assets(), EXPIRES_AT);
    expect(switched.status).toBe(200);
    expect(await switched.text()).toBe("AUTHOR");
  });

  it("is routed by the worker entry and only for GET/HEAD", async () => {
    const env = { ASSETS: assets() } as unknown as WorkerEnv;
    const post = await worker.fetch(new Request(URL_, { method: "POST" }), env);
    expect(post.status).toBe(405);
    const get = await worker.fetch(new Request(URL_), env);
    expect(get.status).toBe(200);
  });
});
