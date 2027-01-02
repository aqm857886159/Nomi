import { afterEach, describe, expect, it, vi } from "vitest";
import { resetComfyuiCapabilitiesForTest } from "./comfyui/capabilityStore";
import { probeComfyuiSystemStats } from "./comfyuiProbe";
import { _resetComfyObjectInfoCacheForTest, bustComfyObjectInfoCache, comfyWorkflowBilling, fetchComfyuiObjectInfoIndex } from "./comfyuiObjectInfo";

afterEach(() => {
  vi.unstubAllGlobals();
  resetComfyuiCapabilitiesForTest();
  _resetComfyObjectInfoCacheForTest();
  vi.useRealTimers();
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
      "http://127.0.0.1:8188/object_info",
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

  it("keeps observed Partner billing on the original connection after two minutes and a failed refresh", async () => {
    const baseUrl = "http://STUDIO.lan:80/automation/";
    const sameConnection = "http://studio.lan/automation";
    const graph = { "1": { class_type: "PartnerImage" } };
    let readable = true;
    const started = Date.now();
    vi.setSystemTime(started);
    vi.stubGlobal("fetch", vi.fn(async (input: string | URL | Request) => {
      if (!String(input).endsWith("/object_info")) return Response.json({ system: {} });
      return readable ? Response.json({ PartnerImage: { api_node: true } }) : new Response(null, { status: 503 });
    }));

    await expect(probeComfyuiSystemStats(baseUrl)).resolves.toMatchObject({ ok: true });
    expect(comfyWorkflowBilling(baseUrl, graph)).toBe("partner");
    vi.setSystemTime(started + 120_000);
    readable = false;
    bustComfyObjectInfoCache(sameConnection);
    await expect(fetchComfyuiObjectInfoIndex(sameConnection)).resolves.toBeNull();
    expect(comfyWorkflowBilling(sameConnection, graph)).toBe("partner");
    for (const other of ["http://other-studio.lan/automation", "http://studio.lan:8188/automation",
      "https://studio.lan/automation", "http://studio.lan/other-prefix"]) {
      expect(comfyWorkflowBilling(other, graph)).toBe("unknown");
    }
  });
});
