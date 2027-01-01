import { afterEach, describe, expect, it, vi } from "vitest";
import { resetComfyuiCapabilitiesForTest } from "./comfyui/capabilityStore";
import { probeComfyuiConnection, probeComfyuiSystemStats } from "./comfyuiProbe";

afterEach(() => {
  vi.unstubAllGlobals();
  resetComfyuiCapabilitiesForTest();
});

describe("ComfyUI system probe", () => {
  it("同时探测系统信息与官方 feature flags，并标记增强协议", async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/features")) {
        return new Response(JSON.stringify({ supports_preview_metadata: true }));
      }
      if (url.endsWith("/system_stats")) {
        return new Response(JSON.stringify({
          system: { python_version: "3.12.4 final", comfyui_version: "0.3.50" },
          devices: [{ name: "cuda:0 NVIDIA RTX 4090", vram_total: 24 * 1024 ** 3 }],
        }));
      }
      return new Response("missing", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(probeComfyuiSystemStats("127.0.0.1:8188/")).resolves.toEqual({
      ok: true,
      summary: "Python 3.12.4 · NVIDIA RTX 4090 · 24GB 显存",
      version: "0.3.50",
      protocol: "enhanced",
    });
    expect(fetchMock.mock.calls.map(([input]) => String(input)).sort()).toEqual([
      "http://127.0.0.1:8188/features",
      "http://127.0.0.1:8188/system_stats",
    ]);
  });

  it("旧服没有 /features 时仍可连接，并明确标记兼容模式", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/features")) return new Response("missing", { status: 404 });
      return new Response(JSON.stringify({ system: {}, devices: [] }));
    }));

    await expect(probeComfyuiSystemStats("http://old-comfy:8188")).resolves.toEqual({
      ok: true,
      summary: "已连上 ComfyUI",
      version: undefined,
      protocol: "compatibility",
    });
  });
});

describe("configured ComfyUI connection probe", () => {
  it("checks the configured instance and requires ComfyUI system stats", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ system: { python_version: "3.12" }, devices: [] }))
      .mockResolvedValueOnce(Response.json({ status: "ok" }));
    await expect(probeComfyuiConnection("http://first.invalid:8188/comfy/", { fetchImpl }))
      .resolves.toEqual({ status: "ready" });
    await expect(probeComfyuiConnection("http://second.invalid:8188", { fetchImpl }))
      .resolves.toEqual({ status: "unknown" });
    expect(fetchImpl.mock.calls).toEqual([
      ["http://first.invalid:8188/comfy/system_stats", { method: "GET", redirect: "error", signal: expect.any(AbortSignal) }],
      ["http://second.invalid:8188/system_stats", { method: "GET", redirect: "error", signal: expect.any(AbortSignal) }],
    ]);
  });

  it("distinguishes refusal from a timeout or an HTTP error", async () => {
    const fetchImpl = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }))
      .mockRejectedValueOnce(new DOMException("Timed out", "TimeoutError"))
      .mockResolvedValueOnce(new Response("missing", { status: 404 }));
    const base = "http://isolated.invalid:8188";
    await expect(probeComfyuiConnection(base, { fetchImpl })).resolves.toEqual({ status: "unreachable" });
    await expect(probeComfyuiConnection(base, { fetchImpl })).resolves.toEqual({ status: "unknown" });
    await expect(probeComfyuiConnection(base, { fetchImpl })).resolves.toEqual({ status: "unknown" });
  });

  it("does not send requests for an empty or credentialed address", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    await expect(probeComfyuiConnection("", { fetchImpl })).resolves.toEqual({ status: "unknown" });
    await expect(probeComfyuiConnection("https://user:password@isolated.invalid", { fetchImpl }))
      .resolves.toEqual({ status: "unknown" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

it("shares the settings system-stats refusal with the connection observer", async () => {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    if (String(input).endsWith("/features")) return Response.json({});
    throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  const observe = vi.fn();
  await expect(probeComfyuiSystemStats("http://fixture.invalid/comfy", observe)).resolves.toMatchObject({ ok: false });
  expect(observe).toHaveBeenCalledOnce();
  await expect(observe.mock.calls[0][0]).resolves.toEqual({ status: "unreachable" });
  const systemCalls = fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/system_stats"));
  expect(systemCalls).toEqual([["http://fixture.invalid/comfy/system_stats", expect.objectContaining({ redirect: "error" })]]);
});
