// 回归钉（Arch Wave W0-B）：tryModel 统一消费 deriveModelAvailability（catalogModelAvailability），
// 不再写 `!catalog.apiKeysByVendor[vendorKey]?.apiKey` 的第二份凭据判据：
//   - 免鉴权供应商（authType === "none"）无 key 照样放行试跑；
//   - 供应商停用 / 模型停用 / 旧明文 key / 钥匙串锁死 / 缺 key / 声明缺字段 各自在开单、扣费前精确拦截。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../../tests/world";
import type { CatalogState, Mapping, Model, Vendor } from "../../catalog/types";

const stateRef = vi.hoisted(() => ({
  decryptThrows: false,
}));

vi.mock("electron", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ipcMain: { on: () => undefined, handle: () => undefined, removeHandler: () => undefined },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (value: string) => Buffer.from(value, "utf8"),
      decryptString: (value: Buffer) => {
        if (stateRef.decryptThrows) throw new Error("keychain locked");
        return value.toString("utf8");
      },
    },
  };
});

import { tryModel } from "./tryModel";
import type { OnboardingFailure, OnboardingResult } from "./envelope";

function expectFailure(result: OnboardingResult | OnboardingFailure): OnboardingFailure {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected OnboardingFailure");
  return result;
}

const STAMP = "2026-12-13T00:00:00.000Z";

describe("tryModel consumes deriveModelAvailability (catalogModelAvailability)", () => {
  let activeWorld: World | null = null;
  let restoreEnv: (() => void) | null = null;

  function openWorld(overrides?: {
    vendor?: Partial<Vendor>;
    model?: Partial<Model>;
    mapping?: Partial<Mapping>;
    withoutMapping?: boolean;
    apiKeysByVendor?: CatalogState["apiKeysByVendor"];
  }): void {
    restoreEnv?.();
    activeWorld?.cleanup();
    const vendor = {
      key: "local-gw",
      name: "Local Gateway",
      enabled: true,
      authType: "bearer",
      baseUrlHint: "http://127.0.0.1:8080",
      ...overrides?.vendor,
    };
    const model = {
      vendorKey: vendor.key,
      modelKey: "demo-image",
      labelZh: "Demo Image",
      kind: "image",
      enabled: true,
      ...overrides?.model,
    };
    const mapping = {
      id: "map-1",
      vendorKey: vendor.key,
      modelKey: model.modelKey,
      taskKind: "text_to_image",
      name: "Demo Image",
      enabled: true,
      create: {
        method: "POST",
        path: "/v1/images/generations",
        body: { model: "{{model}}", prompt: "{{request.prompt}}" },
      },
      responseMapping: { image_url: "$.data[0].url" },
      ...overrides?.mapping,
    };
    activeWorld = buildWorld({
      builtinSeeds: false,
      catalog: {
        vendors: [vendor],
        models: [model],
        mappings: overrides?.withoutMapping ? [] : [mapping],
      },
      encryptedApiKeys: overrides?.apiKeysByVendor as Record<string, Record<string, unknown>> | undefined,
      projects: [],
    });
    restoreEnv = activeWorld.activate();
  }

  beforeEach(() => {
    stateRef.decryptThrows = false;
  });

  afterEach(() => {
    restoreEnv?.();
    restoreEnv = null;
    activeWorld?.cleanup();
    activeWorld = null;
  });

  it("allows a keyless vendor (authType === 'none') to proceed without a saved API key", async () => {
    openWorld({
      vendor: { authType: "none" },
      apiKeysByVendor: {},
    });
    const runTask = vi.fn(async () => ({ id: "task-1", status: "succeeded", assets: [{ type: "image", url: "https://example.com/a.png" }], raw: { ok: true } }));
    const result = await tryModel(
      { runTask: runTask as never, approvalPolicy: () => ({ mode: "direct" }) },
      { vendorKey: "local-gw", modelKey: "demo-image", taskKind: "text_to_image" },
    );
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    expect(runTask).toHaveBeenCalledTimes(1);
  });

  it.each([
    { taskKind: "image_to_video", enabled: true, blocked: "" },
    { taskKind: "", enabled: true, blocked: "" },
    { taskKind: "text_to_video", enabled: true, blocked: "not_found" },
    { taskKind: "image_to_video", enabled: false, blocked: "needs_input" },
  ])("补充反例 试用单独发布的手填调用沿用同一方式 $taskKind 启用 $enabled", async ({ taskKind, enabled, blocked }) => {
    openWorld({
      vendor: { authType: "none" },
      withoutMapping: true,
      model: {
        kind: "video",
        enabled,
        customCall: { script: "return 'data:video/mp4;base64,eA=='", updatedAt: STAMP },
        meta: { customCapabilityContract: {
          version: 1, kind: "video", defaultModeId: "manual", transportTaskKind: "image_to_video",
          modes: [{ id: "manual", intent: "character", vendorTerm: "多参考", hint: "动作", promptRequired: true, params: [],
            slots: [{ kind: "image_ref", min: 0, max: 3, label: "参考图" }] }],
        } },
      },
    });
    const runTask = vi.fn(async () => ({ id: "task-1", status: "succeeded", assets: [{ type: "video", url: "https://example.com/a.mp4" }], raw: { ok: true } }));
    const result = await tryModel(
      { runTask: runTask as never, approvalPolicy: () => ({ mode: "direct" }) },
      { vendorKey: "local-gw", modelKey: "demo-image", ...(taskKind ? { taskKind } : {}) },
    );
    if (blocked) {
      expect(result).toMatchObject({ ok: false, code: blocked });
      expect(runTask).not.toHaveBeenCalled();
      return;
    }
    expect(result, JSON.stringify(result)).toMatchObject({ ok: true });
    expect(runTask).toHaveBeenCalledTimes(1);
    expect(runTask.mock.calls[0]?.at(0)).toMatchObject({ vendor: "local-gw", request: { kind: "image_to_video" } });
  });

  it("refuses credential_missing before claiming a run when bearer vendor has no saved key", async () => {
    openWorld({ vendor: { authType: "bearer" }, apiKeysByVendor: {} });
    const runTask = vi.fn();
    const result = expectFailure(await tryModel({ runTask: runTask as never }, { vendorKey: "local-gw", modelKey: "demo-image" }));
    expect(result).toMatchObject({ ok: false, code: "needs_input" });
    expect(result.message).toContain("has no saved key");
    expect(runTask).not.toHaveBeenCalled();
  });

  it("refuses credential_missing when the saved key record is disabled", async () => {
    openWorld({
      vendor: { authType: "bearer" },
      apiKeysByVendor: {
        "local-gw": {
          vendorKey: "local-gw",
          apiKey: Buffer.from("secret").toString("base64"),
          enc: "safeStorage",
          enabled: false,
          createdAt: STAMP,
          updatedAt: STAMP,
        },
      },
    });
    const runTask = vi.fn();
    const result = expectFailure(await tryModel({ runTask: runTask as never }, { vendorKey: "local-gw", modelKey: "demo-image" }));
    expect(result).toMatchObject({ ok: false, code: "needs_input" });
    expect(result.message).toContain("has no saved key");
    expect(runTask).not.toHaveBeenCalled();
  });

  it("refuses credential_needs_resave for legacy plaintext keys", async () => {
    openWorld({
      vendor: { authType: "bearer" },
      apiKeysByVendor: {
        "local-gw": {
          vendorKey: "local-gw",
          apiKey: "sk-legacy-plain",
          enc: "plain",
          enabled: true,
          createdAt: STAMP,
          updatedAt: STAMP,
        },
      },
    });
    const runTask = vi.fn();
    const result = expectFailure(await tryModel({ runTask: runTask as never }, { vendorKey: "local-gw", modelKey: "demo-image" }));
    expect(result).toMatchObject({ ok: false, code: "needs_input" });
    expect(result.message).toContain("re-saved");
    expect(runTask).not.toHaveBeenCalled();
  });

  it("refuses credential_locked when safeStorage cannot decrypt the key", async () => {
    stateRef.decryptThrows = true;
    openWorld({
      vendor: { authType: "bearer" },
      apiKeysByVendor: {
        "local-gw": {
          vendorKey: "local-gw",
          apiKey: Buffer.from("locked-secret").toString("base64"),
          enc: "safeStorage",
          enabled: true,
          createdAt: STAMP,
          updatedAt: STAMP,
        },
      },
    });
    const runTask = vi.fn();
    const result = expectFailure(await tryModel({ runTask: runTask as never }, { vendorKey: "local-gw", modelKey: "demo-image" }));
    expect(result).toMatchObject({ ok: false, code: "needs_input" });
    expect(result.message).toContain("could not be decrypted");
    expect(runTask).not.toHaveBeenCalled();
  });

  it("refuses vendor_disabled and model_disabled before claiming a run", async () => {
    const runTask = vi.fn();
    openWorld({ vendor: { enabled: false, authType: "none" } });
    const vendorOff = expectFailure(await tryModel({ runTask: runTask as never }, { vendorKey: "local-gw", modelKey: "demo-image" }));
    expect(vendorOff).toMatchObject({ ok: false, code: "needs_input" });
    expect(vendorOff.message).toContain("is disabled");

    openWorld({ vendor: { enabled: true, authType: "none" }, model: { enabled: false } });
    const modelOff = expectFailure(await tryModel({ runTask: runTask as never }, { vendorKey: "local-gw", modelKey: "demo-image" }));
    expect(modelOff).toMatchObject({ ok: false, code: "needs_input" });
    expect(modelOff.message).toContain("is disabled");
    expect(runTask).not.toHaveBeenCalled();
  });

  it("refuses capability_incomplete when declared capability fields are missing", async () => {
    openWorld({
      vendor: { authType: "none" },
      model: { meta: { declarationProjection: { hasMediaContract: true } } },
    });
    const runTask = vi.fn();
    const result = expectFailure(await tryModel({ runTask: runTask as never }, { vendorKey: "local-gw", modelKey: "demo-image" }));
    expect(result).toMatchObject({ ok: false, code: "needs_input" });
    expect(result.message).toContain("incomplete declaration");
    expect(result.message).toContain("customCapabilityContract");
    expect(runTask).not.toHaveBeenCalled();
  });
});
