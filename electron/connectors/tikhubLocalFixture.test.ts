import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getTikhubTestOrigin, resolveShareVideo, searchReferences } from "./tikhubConnector";
import { imageEditGuardError } from "../catalog/taskParamsGuard";

const servers: http.Server[] = [];
const previousEnv = {
  e2e: process.env.NOMI_E2E,
  origin: process.env.NOMI_TIKHUB_TEST_ORIGIN,
};

async function startLocalServer(handler: (request: http.IncomingMessage, response: http.ServerResponse) => void): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

function useLocalOrigin(origin: string): string {
  vi.stubEnv("NOMI_E2E", "1");
  vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", origin);
  return new URL(origin).host;
}

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  if (previousEnv.e2e === undefined) vi.stubEnv("NOMI_E2E", undefined);
  else vi.stubEnv("NOMI_E2E", previousEnv.e2e);
  if (previousEnv.origin === undefined) vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", undefined);
  else vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", previousEnv.origin);
});

describe("TikHub local upstream contract", () => {
  it("N: refuses a malformed or non-E2E test origin before any network call", () => {
    vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", "http://127.0.0.1:43100");
    expect(() => getTikhubTestOrigin()).toThrow(/E2E/);

    vi.stubEnv("NOMI_E2E", "1");
    vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", "not a URL");
    expect(() => getTikhubTestOrigin()).toThrow(/无效/);
  });

  it("keeps the runtime-fixed image understanding path open for its real reference frames", () => {
    expect(imageEditGuardError(
      "image_to_prompt",
      { extras: { referenceImages: ["nomi-local://project/frame.png"] } },
      false,
      "本地拆解视觉模型",
    )).toBeNull();
  });

  it("resolves the same share-link result through a local HTTP upstream", async () => {
    const requests: string[] = [];
    const server = http.createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({
        code: 200,
        data: { original_video_url: `http://127.0.0.1:${(server.address() as { port: number }).port}/fixture.mp4` },
      }));
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const host = `127.0.0.1:${(server.address() as { port: number }).port}`;
    vi.stubEnv("NOMI_E2E", "1");
    vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", `http://${host}`);

    const result = await resolveShareVideo("https://v.douyin.com/local-fixture/", "fixture-key", {
      resolveHost: async () => host,
    });

    expect(result).toMatchObject({
      platform: "douyin",
      playUrl: `http://127.0.0.1:${(server.address() as { port: number }).port}/fixture.mp4`,
    });
    expect(requests).toEqual([expect.stringContaining("fetch_video_high_quality_play_url")]);
  });

  it("E: closes the real resolver boundary on upstream 401 and 404", async () => {
    const origin = await startLocalServer((_request, response) => {
      response.statusCode = 401;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ code: 401, message: "fixture auth failure" }));
    });
    const host = useLocalOrigin(origin);
    await expect(resolveShareVideo("https://v.douyin.com/local-fixture/", "bad-key", {
      resolveHost: async () => host,
      failover: async () => null,
    })).rejects.toMatchObject({ kind: "auth", status: 401 });

    const notFoundOrigin = await startLocalServer((_request, response) => {
      response.statusCode = 404;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ code: 404, message: "fixture not found" }));
    });
    const notFoundHost = useLocalOrigin(notFoundOrigin);
    await expect(resolveShareVideo("https://v.douyin.com/local-fixture/", "fixture-key", {
      resolveHost: async () => notFoundHost,
      failover: async () => null,
    })).rejects.toMatchObject({ kind: "not-found", status: 404 });
  });

  it("B: rejects a successful envelope that contains no playable URL", async () => {
    const requests: string[] = [];
    const origin = await startLocalServer((request, response) => {
      requests.push(request.url || "");
      response.statusCode = 200;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ code: 200, data: {} }));
    });
    const host = useLocalOrigin(origin);
    await expect(resolveShareVideo("https://v.douyin.com/local-fixture/", "fixture-key", {
      resolveHost: async () => host,
      failover: async () => null,
    })).rejects.toMatchObject({ kind: "no-play-url" });
    expect(requests).toHaveLength(2);
    expect(requests[1]).toContain("fetch_one_video_by_share_url");
  });

  it("N: an invalid test origin fails closed", async () => {
    vi.stubEnv("NOMI_E2E", "1");
    vi.stubEnv("NOMI_TIKHUB_TEST_ORIGIN", "https://not-loopback.example.test");
    await expect(resolveShareVideo("https://v.douyin.com/local-fixture/", "fixture-key", {
      resolveHost: async () => "api.tikhub.io",
    })).rejects.toMatchObject({ kind: "bad-response" });
  });
});

// 按次计费：真发到本机假 TikHub，数它收到几次。对方收到过就只许这一次，拿得出「没连上」的证据才换线路。
describe("TikHub 按次计费的查询", () => {
  type Deps = { resolveHost: () => Promise<string>; failover: (failed: string) => Promise<string | null> };
  const asks: [string, (deps: Deps) => Promise<unknown>][] = [
    ["解析", (deps) => resolveShareVideo("https://v.douyin.com/local-fixture/", "fixture-key", deps)],
    ["搜索", (deps) => searchReferences({ platform: "douyin", keyword: "护肤" }, "fixture-key", deps)],
  ];
  async function countingServer(handler: (request: http.IncomingMessage, response: http.ServerResponse) => void) {
    const seen = { hits: 0, origin: "" };
    seen.origin = await startLocalServer((request, response) => { seen.hits += 1; handler(request, response); });
    return seen;
  }
  /** 先占一个端口再关掉：这个地址连不上。 */
  async function nobodyHome(): Promise<string> {
    const origin = await startLocalServer(() => {});
    await new Promise<void>((resolve) => servers.pop()!.close(() => resolve()));
    return origin;
  }
  const answersNormally = (_request: http.IncomingMessage, response: http.ServerResponse) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ code: 200, data: { original_video_url: "http://127.0.0.1/fixture.mp4" } }));
  };

  for (const [name, ask] of asks) {
    it.each([
      ["答了 502", (_request: http.IncomingMessage, response: http.ServerResponse) => { response.statusCode = 502; response.end("bad gateway"); }],
      ["收到以后断了", (request: http.IncomingMessage) => { request.socket.destroy(); }],
    ])(`${name}：对方%s → 可能已经扣了，照实说，两条线路加起来只收到一次`, async (_what, handler) => {
      const primary = await countingServer(handler);
      const backup = await countingServer(answersNormally);
      await expect(ask({
        resolveHost: async () => useLocalOrigin(primary.origin),
        failover: async () => useLocalOrigin(backup.origin),
      })).rejects.toMatchObject({ kind: "upstream" });
      expect([primary.hits, backup.hits]).toEqual([1, 0]);
    });

    it(`${name}：两条线路都连不上 → 没有发出去`, async () => {
      const [primary, backup] = [await nobodyHome(), await nobodyHome()];
      await expect(ask({
        resolveHost: async () => useLocalOrigin(primary),
        failover: async () => useLocalOrigin(backup),
      })).rejects.toMatchObject({ kind: "no-route" });
    });
  }

  it("主线路连不上 → 换备用线路发，备用只收到一次", async () => {
    const primary = await nobodyHome();
    const backup = await countingServer(answersNormally);
    await expect(resolveShareVideo("https://v.douyin.com/local-fixture/", "fixture-key", {
      resolveHost: async () => useLocalOrigin(primary),
      failover: async () => useLocalOrigin(backup.origin),
    })).resolves.toMatchObject({ playUrl: "http://127.0.0.1/fixture.mp4" });
    expect(backup.hits).toBe(1);
  });
});
