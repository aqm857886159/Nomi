// 供应商收了单、回了话，回话里没有任务号：这一单是「不知道出没出来、可能扣过费」，再发要先问。
// 真提交出口 → 真画布传输 → 真 runtime.runTask；只有供应商那一头的 HTTP 是桩。
import { afterEach, describe, expect, it, vi } from "vitest";

const userData = vi.hoisted(() => ({ root: "" }));
let restore = () => {};
vi.mock("electron", () => ({
  app: { getPath: () => userData.root, getAppPath: () => process.cwd() },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
  webContents: { getAllWebContents: () => [] },
}));

import { expectUnconfirmed, jobOf, scope } from "./__tests__/acceptedScriptStallTestUtils";
import { setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import { lazyCanvasTransport } from "../capabilityCore/canvasTransportProvider";
import { buildWorld } from "../../tests/world";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { runTask } from "../runtime";
import { approvedSend } from "./approvedRunTestUtils";

const CREATE = { method: "POST", path: "/create", body: { prompt: "{{request.prompt}}" }, response_mapping: { status: "status" } };
const QUERY = { method: "GET", path: "/tasks/{{providerMeta.task_id}}", response_mapping: { status: "status" } };

/** 按主人函数造世界：一家中转（或本机 ComfyUI）、一个图片模型；route 决定它走哪种发法。 */
function seed(vendorKey: string, route: "create+query" | "create" | "none") {
  const at = new Date().toISOString();
  const world = buildWorld({
    projects: [], builtinSeeds: false,
    encryptedApiKeys: { [vendorKey]: makeApiKeyRecordFromPlain("test-key", vendorKey, true, at, at) },
    catalog: {
      vendors: [{ key: vendorKey, name: vendorKey, enabled: true, authType: "bearer", baseUrlHint: "https://missing-id.example.test" }],
      models: [{ vendorKey, modelKey: "img-model", kind: "image", enabled: true }],
      // "none"：模型只声明了改图那条发法，文生图找不到接口映射，走兜底发法。
      mappings: [{ vendorKey, modelKey: "img-model", taskKind: route === "none" ? "image_edit" : "text_to_image", name: "m", create: CREATE,
        ...(route === "create+query" ? { query: QUERY } : {}) }],
    },
  });
  userData.root = world.userDataDir;
  restore = world.activate();
}

function reply(body: unknown, status = 200) {
  const fetchFn = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchFn);
  return fetchFn;
}

afterEach(() => { vi.unstubAllGlobals(); restore(); });

describe("收单回话里没有任务号", () => {
  it.each(["create+query", "create", "none"] as const)("记成结果不明，再发先问，只交过一次（%s）", async (route) => {
    seed("acme", route);
    const fetchFn = reply({ status: "IN_QUEUE" });
    const fx = setupCanvasShots({ transport: lazyCanvasTransport() });

    await expect(fx.submit("node-1", "rr-1")).rejects.toThrow("submission-unknown");

    expectUnconfirmed(fx);
    await expect(fx.submit("node-1", "rr-2")).rejects.toThrow();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("供应商明说余额不足：还是明白的失败，直接重试", async () => {
    seed("acme", "create+query");
    reply({ error: { message: "insufficient balance" } }, 402);
    const fx = setupCanvasShots({ transport: lazyCanvasTransport() });

    await expect(fx.submit("node-1", "rr-1")).rejects.toThrow("insufficient balance");

    expect(jobOf(fx)).toMatchObject({ status: "needs_attention", errorCode: "provider_rejected" });
    expect(fx.runs.resend.decideResend(scope)).toEqual({ action: "send" });
  });

  it("本机跑的不花钱：照旧直接算失败，不问钱", async () => {
    seed("comfyui-local", "create+query");
    reply({});

    const result = await runTask(...approvedSend({ vendor: "comfyui-local", request: { kind: "text_to_image", prompt: "x", extras: { modelKey: "img-model" } } }));

    expect(result.status).toBe("failed");
    expect(result.error).not.toContain("submission-unknown");
  });
});
