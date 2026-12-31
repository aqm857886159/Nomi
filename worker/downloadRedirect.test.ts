import http from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadRedirect } from "./downloadRedirect";
import worker from "./index";

const release =
  "https://github.com/aqm857886159/Nomi/releases/latest/download";

const destinations = [
  ["mac-arm64", "Nomi-mac-arm64.dmg"],
  ["mac-x64", "Nomi-mac-intel.dmg"],
  ["windows-x64", "Nomi-windows-setup.exe"],
] as const;

afterEach(() => {
  vi.restoreAllMocks();
});

async function startWorkerServer() {
  const fetchAsset = vi.fn(async () => new Response("asset"));
  const server = http.createServer(async (req, res) => {
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const url = new URL(req.url ?? "/", origin);
    const request = new Request(url, { method: req.method ?? "GET" });
    const response = await worker.fetch(request, { ASSETS: { fetch: fetchAsset } });
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    fetchAsset,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("download redirect", () => {
  it.each(destinations)(
    "without our own copy, redirects %s to the corresponding latest release asset",
    async (target, filename) => {
      const response = await downloadRedirect("GET", target);
      expect(response.status).toBe(302);
      expect(response.headers.get("Location")).toBe(`${release}/${filename}`);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");
      expect(response.headers.has("Set-Cookie")).toBe(false);
      expect(await response.text()).toBe("");
    },
  );

  it.each([
    "",
    "linux-x64",
    "linux-x64/site-check",
    "constructor",
    "__proto__",
    "MAC-ARM64",
  ])("rejects unknown target %s with 404", async (target) => {
    const response = await downloadRedirect("GET", target);
    expect(response.status).toBe(404);
    expect(response.headers.has("Location")).toBe(false);
  });

  it.each(["POST", "PUT", "DELETE"])(
    "rejects %s requests with 405",
    async (method) => {
      const response = await downloadRedirect(method, "mac-arm64");
      expect(response.status).toBe(405);
      expect(response.headers.get("Allow")).toBe("GET, HEAD");
    },
  );

  it("never sets cookies or logs the source tag", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchAsset = vi.fn(async () => new Response("asset"));
    const response = await worker.fetch(
      new Request(
        "https://nomiaqm.com/download/mac-arm64/exam-1-article?email=private",
        {
          headers: {
            Cookie: "session=private",
            "CF-Connecting-IP": "192.0.2.1",
            "User-Agent": "private-agent",
            Referer: "https://example.com/private",
          },
        },
      ),
      { ASSETS: { fetch: fetchAsset } },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(`${release}/Nomi-mac-arm64.dmg`);
    expect(response.headers.has("Set-Cookie")).toBe(false);
    expect(fetchAsset).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    expect(err).not.toHaveBeenCalled();
  });

  it("returns 404 for unknown download routes before asset lookup", async () => {
    const fetchAsset = vi.fn(async () => new Response("asset"));
    const response = await worker.fetch(
      new Request("https://nomiaqm.com/download/linux"),
      { ASSETS: { fetch: fetchAsset } },
    );
    expect(response.status).toBe(404);
    expect(fetchAsset).not.toHaveBeenCalled();
  });

  it("探路的 HEAD 给地址，不报错", async () => {
    const response = await downloadRedirect("HEAD", "windows-x64/site-check");
    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe(`${release}/Nomi-windows-setup.exe`);
  });

  it("真起一遍 worker：六种坏标记 × 三个平台，全都拿到和没标记时一样的跳转地址，绝不 404", async () => {
    const server = await startWorkerServer();
    try {
      const badTags: Array<[string, string]> = [
        ["没登记", "unregistered-999"],
        ["中文", encodeURIComponent("中文标记")],
        ["200个字", "a".repeat(200)],
        ["../", encodeURIComponent("../")],
        ["带问号", "bad?foo=bar"],
        ["空的", ""],
      ];
      for (const [target] of destinations) {
        const baseline = await fetch(`${server.baseUrl}/download/${target}`, { redirect: "manual" });
        expect(baseline.status).toBe(302);
        const expectedLocation = baseline.headers.get("Location");
        expect(expectedLocation).toBeTruthy();

        const validTagged = await fetch(`${server.baseUrl}/download/${target}/site-check`, { redirect: "manual" });
        expect(validTagged.status).toBe(302);
        expect(validTagged.headers.get("Location")).toBe(expectedLocation);

        for (const [label, suffix] of badTags) {
          const response = await fetch(`${server.baseUrl}/download/${target}/${suffix}`, { redirect: "manual" });
          expect(response.status, `${target} + ${label}`).toBe(302);
          expect(response.headers.get("Location"), `${target} + ${label}`).toBe(expectedLocation);
          expect(response.headers.get("Cache-Control"), `${target} + ${label}`).toBe("no-store");
          expect(response.headers.has("Set-Cookie"), `${target} + ${label}`).toBe(false);
        }

        // 未编码的 `../` 直接进 downloadRedirect 也必须给同一个安装包，绝不 404
        const rawTraversal = await downloadRedirect("GET", `${target}/../`);
        expect(rawTraversal.status, `${target} + raw ../`).toBe(302);
        expect(rawTraversal.headers.get("Location"), `${target} + raw ../`).toBe(expectedLocation);
      }
      expect(server.fetchAsset).not.toHaveBeenCalled();
    } finally {
      await server.close();
    }
  });
});
