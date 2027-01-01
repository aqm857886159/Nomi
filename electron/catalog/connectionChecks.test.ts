import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Vendor } from "./types";
import { isExternalConnectionVendor, probeExternalConnection } from "./connectionChecks";

const probes = vi.hoisted(() => ({ models: vi.fn(), comfy: vi.fn(), codex: vi.fn() }));
vi.mock("../localRuntime/localTextEndpoints", () => ({ probeLocalTextModelList: probes.models }));
vi.mock("../comfyuiProbe", async (importOriginal) => ({
  ...await importOriginal<typeof import("../comfyuiProbe")>(),
  probeComfyuiConnection: probes.comfy,
}));
vi.mock("./codexCli", () => { throw new Error("The read-only catalog check loaded the image executor"); });
vi.mock("./codexCliProbe", () => ({ probeCodexLoginStatus: probes.codex }));

const textAddress = "http://127.0.0.1:11434/v1";
const comfyAddress = "http://127.0.0.1:8189/workstation";
function vendor(key: string, baseUrlHint?: string, patch?: Partial<Vendor>): Vendor {
  return { key, name: key, enabled: true, authType: "none", baseUrlHint, createdAt: "", updatedAt: "", ...patch };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("external connection probe dispatch", () => {
  it("checks only the configured text endpoint and preserves real model IDs and list completeness", async () => {
    const result = { status: "ready", models: ["exact-id:tag"], complete: false };
    probes.models.mockResolvedValue(result);
    await expect(probeExternalConnection(vendor("local-text", textAddress))).resolves.toEqual(result);
    expect(probes.models).toHaveBeenCalledExactlyOnceWith(textAddress);
    expect(probes.comfy).not.toHaveBeenCalled();
    expect(probes.codex).not.toHaveBeenCalled();
  });

  it("checks the configured ComfyUI instance and preserves explicit unreachability", async () => {
    probes.comfy.mockResolvedValue({ status: "unreachable" });
    const instance = vendor("comfyui-local-workstation", comfyAddress);
    expect(isExternalConnectionVendor(instance)).toBe(true);
    await expect(probeExternalConnection(instance)).resolves.toEqual({ status: "unreachable" });
    expect(probes.comfy).toHaveBeenCalledExactlyOnceWith(comfyAddress);
    expect(probes.models).not.toHaveBeenCalled();
  });

  it("does not probe unsupported, disabled, unauthenticated placeholders or authenticated HTTP configurations", async () => {
    const unsupported = vendor("other", comfyAddress);
    expect(isExternalConnectionVendor(unsupported)).toBe(false);
    for (const entry of [
      unsupported,
      vendor("local-text", "local://text"),
      vendor("local-text", textAddress, { authType: "bearer" }),
      vendor("local-text", textAddress, { enabled: false }),
      vendor("comfyui-local-workstation", " "),
      vendor("comfyui-local", comfyAddress, { enabled: false }),
      vendor("codex-local", undefined, { enabled: false }),
    ]) {
      await expect(probeExternalConnection(entry)).resolves.toEqual({ status: "unknown" });
    }
    expect(probes.models).not.toHaveBeenCalled();
    expect(probes.comfy).not.toHaveBeenCalled();
    expect(probes.codex).not.toHaveBeenCalled();
  });

  it.each([
    ["chatgpt", "ready"],
    ["not-installed", "unreachable"],
    ["not-logged-in", "unreachable"],
    ["api-key-only", "unreachable"],
    ["other-login", "unreachable"],
    ["timeout", "unknown"],
    ["unknown", "unknown"],
  ])("translates Codex %s to %s", async (status, connection) => {
    probes.codex.mockResolvedValue({ status });
    await expect(probeExternalConnection(vendor("codex-local"))).resolves.toEqual({ status: connection });
    expect(probes.codex).toHaveBeenCalledExactlyOnceWith();
  });
});
