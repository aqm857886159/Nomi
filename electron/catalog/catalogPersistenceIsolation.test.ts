import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COMFYUI_VENDOR_KEY, selectTaskMapping } from "./types";

const safeStorageState = vi.hoisted(() => ({
  available: true,
  unlocked: true,
  encryptCalls: 0,
  decryptCalls: 0,
  isEncryptionAvailable: vi.fn(() => true),
  encryptString: vi.fn((value: string) => Buffer.from(value, "utf8")),
  decryptString: vi.fn((value: Buffer) => value.toString("utf8")),
}));

let root = "";
const tempRoots: string[] = [];

function seal(value: string): Buffer<ArrayBuffer> {
  safeStorageState.encryptCalls += 1;
  if (!safeStorageState.available) throw new Error("safeStorage locked");
  return Buffer.from(`sealed:${[...value].reverse().join("")}`, "utf8");
}

function unseal(value: Buffer): string {
  safeStorageState.decryptCalls += 1;
  if (!safeStorageState.unlocked) throw new Error("keychain locked");
  const text = value.toString("utf8");
  if (!text.startsWith("sealed:")) throw new Error("invalid ciphertext");
  return [...text.slice("sealed:".length)].reverse().join("");
}

vi.mock("electron", () => ({
  app: { getPath: () => root, getAppPath: () => process.cwd() },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: {
    isEncryptionAvailable: safeStorageState.isEncryptionAvailable,
    encryptString: safeStorageState.encryptString,
    decryptString: safeStorageState.decryptString,
  },
}));

import { modelCatalogReadOnlyStatus } from "./catalogFileAccess";
import * as store from "./catalogStore";
import {
  importRendererCatalogPackage,
  sanitizeRendererCatalogImport,
  sanitizeRendererVendorMutation,
  upsertRendererCatalogVendor,
} from "./rendererCatalogMutation";
import { defaultCatalog as adapterCatalog } from "../providerAdapter/serviceCatalog";
import { importComfyWorkflowToCatalog } from "./comfyuiWorkflowImportStore";

const catalogFile = (): string => path.join(root, "model-catalog.json");
const bakFile = (): string => path.join(root, "model-catalog.bak.json");
const readRawDisk = (): string => fs.readFileSync(catalogFile(), "utf8");
const readDiskJson = () => JSON.parse(readRawDisk()) as {
  version: number;
  vendors: Array<Record<string, unknown>>;
  models: Array<Record<string, unknown>>;
  mappings: Array<Record<string, unknown>>;
  apiKeysByVendor: Record<string, Record<string, unknown>>;
};

const PROXY_SECRET = "http://proxyuser:proxypass-991@127.0.0.1:7897";
const HEADER_SECRET = "Bearer hdr-secret-token-882";
const TS = "2026-10-01T00:00:00.000Z";

function baseVendor(key = "vendor-a", extra?: Record<string, unknown>) {
  return {
    key,
    name: `Vendor ${key}`,
    enabled: true,
    authType: "bearer",
    providerKind: "openai-compatible",
    baseUrlHint: `https://${key}.example.test/v1`,
    createdAt: TS,
    updatedAt: TS,
    ...(extra || {}),
  };
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-catalog-persist-iso-"));
  tempRoots.push(root);
  vi.stubEnv("NOMI_SETTINGS_DIR", root);
  safeStorageState.available = true;
  safeStorageState.unlocked = true;
  safeStorageState.encryptCalls = 0;
  safeStorageState.decryptCalls = 0;
  safeStorageState.isEncryptionAvailable.mockReset().mockImplementation(() => safeStorageState.available);
  safeStorageState.encryptString.mockReset().mockImplementation(seal);
  safeStorageState.decryptString.mockReset().mockImplementation(unseal);
  store.registerCatalogBroadcaster(() => {});
});

afterEach(() => {
  store.registerCatalogBroadcaster(() => {});
  vi.stubEnv("NOMI_SETTINGS_DIR", undefined);
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("PersistedCatalogState vs ProjectedCatalogState isolation", () => {
  it("never leaks decrypted proxyUrl or extraHeaders back to disk across all non-vendor write paths", async () => {
    const broadcasts: Array<{ revision: number; vendors: readonly unknown[] }> = [];
    store.registerCatalogBroadcaster((_ch, snapshot) => {
      if (snapshot) broadcasts.push(snapshot);
    });

    store.upsertModelCatalogVendor({
      ...baseVendor("vendor-a"),
      network: { proxyEnabled: true, proxyUrl: PROXY_SECRET },
      meta: { extraHeaders: { Authorization: HEADER_SECRET }, note: "keep-note" },
    });
    store.upsertModelCatalogVendorApiKey("vendor-a", { apiKey: "sk-vendor-a-key-111" });
    store.upsertModelCatalogVendor(baseVendor("vendor-b"));

    const beforeDisk = readDiskJson();
    const vendorABefore = beforeDisk.vendors.find((v) => v.key === "vendor-a")!;
    const keyABefore = structuredClone(beforeDisk.apiKeysByVendor["vendor-a"]!);
    expect(readRawDisk()).not.toContain("proxypass-991");
    expect(readRawDisk()).not.toContain("hdr-secret-token-882");

    // Exercise every non-vendor write path while vendor-a has encrypted proxy & extraHeaders.
    store.upsertModelCatalogModel({
      vendorKey: "vendor-b",
      modelKey: "model-b1",
      labelZh: "Model B1",
      kind: "image",
      enabled: true,
    });
    store.mutateCatalog((tx) => tx.upsertMapping({
      vendorKey: "vendor-b",
      modelKey: "model-b1",
      taskKind: "text_to_image",
      name: "B1 Image",
      enabled: true,
      create: { method: "POST", path: "/images/generations" },
    }));
    store.upsertModelCatalogVendorApiKey("vendor-b", { apiKey: "sk-vendor-b-key-222" });
    store.upsertModelCatalogCustomCallConfig("vendor-b", { entries: [{ name: "region", value: "us-east" }] });
    store.importModelCatalogPackage({
      version: "desktop-local-v1",
      vendors: [{ vendor: baseVendor("vendor-c"), models: [], mappings: [] }],
    });
    store.mutateCatalog((tx) => {
      tx.upsertModel({
        vendorKey: "vendor-b",
        modelKey: "model-b2",
        labelZh: "Model B2",
        kind: "text",
        enabled: true,
      });
    });
    store.clearModelCatalogVendorApiKey("vendor-b");
    store.mutateCatalog((tx) => tx.deleteModelMappings("vendor-b", "model-b1"));

    // 1. Main file raw bytes: zero plaintext proxyUrl or extraHeaders on disk.
    const rawAfter = readRawDisk();
    expect(rawAfter).not.toContain("proxypass-991");
    expect(rawAfter).not.toContain("hdr-secret-token-882");

    // 2. .bak exists and also never contains leaked plaintext.
    expect(fs.existsSync(bakFile())).toBe(true);
    expect(fs.readFileSync(bakFile(), "utf8")).not.toContain("proxypass-991");
    expect(fs.readFileSync(bakFile(), "utf8")).not.toContain("hdr-secret-token-882");

    // 3. Untouched vendor-a ciphertext, enabled, identity, timestamps are byte-identical.
    const afterDisk = readDiskJson();
    expect(afterDisk.vendors.find((v) => v.key === "vendor-a")).toEqual(vendorABefore);
    expect(afterDisk.apiKeysByVendor["vendor-a"]).toEqual(keyABefore);

    // 4. Reload from fresh module (cache cleared): runtime projection, DTO, and broadcasts agree.
    vi.resetModules();
    // eslint-disable-next-line no-restricted-syntax -- simulate restart to verify clean disk reload without in-memory cache
    const reloaded = await import("./catalogStore");
    const projected = reloaded.readCatalog();
    const projectedA = projected.vendors.find((v) => v.key === "vendor-a")!;
    expect(projectedA.network).toEqual({ proxyEnabled: true, proxyUrl: PROXY_SECRET });
    expect(reloaded.extractVendorExtraHeaders(projectedA)).toEqual({ Authorization: HEADER_SECRET });
    const dtoA = reloaded.listModelCatalogVendors().find((v) => v.key === "vendor-a")!;
    expect(JSON.stringify(dtoA)).not.toContain("proxypass-991");
    expect(JSON.stringify(dtoA)).not.toContain("hdr-secret-token-882");
    expect(broadcasts.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < broadcasts.length; i += 1) {
      expect(broadcasts[i]!.revision).toBeGreaterThan(broadcasts[i - 1]!.revision);
      expect(JSON.stringify(broadcasts[i])).not.toContain("proxypass-991");
      expect(JSON.stringify(broadcasts[i])).not.toContain("hdr-secret-token-882");
    }
  });

  it("allows unrelated edits, toggles, promotion, and ComfyUI staging while safeStorage is locked without calling encryptString or leaking plaintext", async () => {
    store.upsertModelCatalogVendor({
      ...baseVendor("vendor-a"),
      network: { proxyEnabled: true, proxyUrl: PROXY_SECRET },
      meta: { extraHeaders: { Authorization: HEADER_SECRET } },
    });
    store.upsertModelCatalogVendorApiKey("vendor-a", { apiKey: "sk-vendor-a-key" });
    store.upsertModelCatalogVendor({
      ...baseVendor("vendor-b"),
      network: { proxyEnabled: true, proxyUrl: "http://buser:bpass@127.0.0.1:8888" },
      meta: { extraHeaders: { "X-B": "secret-b-hdr" } },
    });
    store.upsertModelCatalogModel({
      vendorKey: "vendor-b",
      modelKey: "img-1",
      labelZh: "Img 1",
      kind: "image",
      enabled: true,
      meta: {
        adapter: {
          state: "testing",
          runId: "run-lock-1",
          modes: [],
          updatedAt: TS,
        },
      },
    });
    store.upsertModelCatalogVendor({
      key: COMFYUI_VENDOR_KEY,
      name: "Local ComfyUI",
      enabled: true,
      authType: "none",
      baseUrlHint: "http://127.0.0.1:8188",
      network: { proxyEnabled: true, proxyUrl: "http://comfyuser:comfypass@127.0.0.1:7899" },
      meta: { extraHeaders: { "X-Comfy": "comfy-hdr-secret" } },
    });

    const beforeDisk = readDiskJson();
    const cipherA = structuredClone(beforeDisk.apiKeysByVendor["vendor-a"]);
    const cipherB = structuredClone(beforeDisk.apiKeysByVendor["vendor-b"]);
    const cipherComfy = structuredClone(beforeDisk.apiKeysByVendor[COMFYUI_VENDOR_KEY]);

    // Lock safeStorage completely.
    safeStorageState.available = false;
    safeStorageState.unlocked = false;
    safeStorageState.encryptCalls = 0;

    // 1) Toggle vendor-a enabled via typed mutateCatalog.
    store.mutateCatalog((tx) => {
      tx.upsertVendor({ key: "vendor-a", enabled: false, networkCredentials: { mode: "preserve" } });
    });

    // 2) Promote vendor-b via serviceCatalog.promote.
    const draft = {
      provider: {
        baseUrl: "https://vendor-b.example.test/v1",
        authType: "bearer" as const,
        providerKind: "openai-compatible" as const,
      },
      sources: [],
      models: [{
        modelKey: "img-1",
        labelZh: "Img 1",
        kind: "image" as const,
        modes: [{
          taskKind: "text_to_image" as const,
          create: { method: "POST" as const, path: "/v1/images" },
          testParams: {},
          sourceUrls: [],
        }],
      }],
    };
    const verifiedModes = [{ modelKey: "img-1", taskKind: "text_to_image" as const }];
    const promoteResult = adapterCatalog.promote({
      run: {
        id: "run-lock-1",
        vendorKey: "vendor-b",
        vendorName: "Vendor vendor-b",
        connectionFingerprint: "fp-lock",
        selectedModelKeys: ["img-1"],
        stage: "completed",
        repairAttempt: 0,
        models: [{
          modelKey: "img-1",
          labelZh: "Img 1",
          kind: "image",
          modes: [{ taskKind: "text_to_image", state: "verified", attempts: 1 }],
        }],
        sourceUrls: [],
        createdAt: TS,
        updatedAt: TS,
      },
      draft,
      revision: { id: "rev-lock-1", vendorKey: "vendor-b", digest: "h", draft, verifiedModes, createdAt: TS },
      verifiedModes,
    });
    expect(promoteResult.status).toBe("committed");

    // 3) Stage a ComfyUI workflow candidate (inherits encrypted networkConfig via copy_from_vendor).
    const workflow = JSON.stringify({
      "1": { class_type: "CLIPTextEncode", inputs: { text: "hello" } },
      "2": { class_type: "SaveImage", inputs: { images: ["1", 0] } },
    });
    const comfyRes = importComfyWorkflowToCatalog({
      text: workflow,
      labelZh: "Locked Comfy Flow",
      binding: { prompt: { nodeId: "1", inputKey: "text" }, numeric: [] },
      vendorKey: COMFYUI_VENDOR_KEY,
    }, "lock1");
    expect(comfyRes.ok).toBe(true);

    // Zero encryptString calls during all locked operations!
    expect(safeStorageState.encryptCalls).toBe(0);

    // Raw disk has zero leaked plaintext and preserves exact original ciphertexts.
    const rawDisk = readRawDisk();
    expect(rawDisk).not.toContain("proxypass-991");
    expect(rawDisk).not.toContain("hdr-secret-token-882");
    expect(rawDisk).not.toContain("bpass");
    expect(rawDisk).not.toContain("secret-b-hdr");
    expect(rawDisk).not.toContain("comfypass");
    expect(rawDisk).not.toContain("comfy-hdr-secret");

    const afterDisk = readDiskJson();
    expect(afterDisk.apiKeysByVendor["vendor-a"]).toEqual(cipherA);
    expect(afterDisk.apiKeysByVendor["vendor-b"]).toEqual(cipherB);
    expect(afterDisk.apiKeysByVendor[COMFYUI_VENDOR_KEY]).toEqual(cipherComfy);
    if (comfyRes.ok) {
      expect(afterDisk.apiKeysByVendor[comfyRes.vendorKey]?.networkConfig).toEqual(cipherComfy?.networkConfig);
    }

    // Unlock and reload: runtime projection & selectTaskMapping work seamlessly.
    safeStorageState.available = true;
    safeStorageState.unlocked = true;
    vi.resetModules();
    // eslint-disable-next-line no-restricted-syntax -- simulate restart to verify clean disk reload without in-memory cache
    const reloaded = await import("./catalogStore");
    const state = reloaded.readCatalog();
    expect(state.vendors.find((v) => v.key === "vendor-b")?.network?.proxyUrl).toBe("http://buser:bpass@127.0.0.1:8888");
    expect(reloaded.extractVendorExtraHeaders(state.vendors.find((v) => v.key === "vendor-b")!)).toEqual({ "X-B": "secret-b-hdr" });
    expect(selectTaskMapping(state.mappings, "vendor-b", "text_to_image", "img-1")?.create.path).toBe("/v1/images");
  });

  it("does not carry this machine's confirmation into an export or keep one imported from another device", () => {
    store.upsertModelCatalogVendor(baseVendor("relay"));
    store.upsertModelCatalogVendorApiKey("relay", { apiKey: "DEMO_LOCAL" });
    const find = () => store.readCatalog().vendors.find((vendor) => vendor.key === "relay")!;
    const ownBinding = find().credentialBinding;
    expect(ownBinding).toBeDefined();
    const exported = store.exportModelCatalogPackage();
    const saved = exported.vendors.find(({ vendor }) => vendor.key === "relay")!;
    expect.soft(saved.vendor).not.toHaveProperty("credentialBinding");
    const otherBinding = { ...ownBinding!, confirmedAt: "2024-01-02T00:00:00.000Z" };
    const older = (key: string) => ({ ...exported, vendors: [{
      ...saved, vendor: { ...saved.vendor, key, name: "Older export", credentialBinding: otherBinding },
    }] });
    expect.soft(importRendererCatalogPackage(older("relay"), { conflictPolicy: "replace" }).errors).toEqual([]);
    expect.soft(find().name).toBe("Older export");
    expect(find().credentialBinding).toEqual(ownBinding);
    expect(importRendererCatalogPackage(older("new-copy")).errors).toEqual([]);
    const fresh = store.readCatalog().vendors.find((vendor) => vendor.key === "new-copy");
    expect(fresh).toBeDefined();
    expect(fresh?.credentialBinding).toBeUndefined();
    expect(() => store.upsertModelCatalogVendor({ key: "relay", credentialBinding: otherBinding })).toThrow(/credentialBinding/);
  });

  it("uses the actual model and legacy mapping identity before the first keep commit", () => {
    const seed = { vendor: baseVendor("relay"),
      models: [{ modelKey: "image", labelZh: "A", kind: "image", enabled: true }],
      mappings: [{ taskKind: "chat", modelKey: "image", modeId: "a", enabled: true, create: { method: "POST", path: "/local" } }] };
    expect(store.importModelCatalogPackage({ vendors: [seed] }).errors).toEqual([]);
    const id = readDiskJson().mappings[0].id;
    const receipt = importRendererCatalogPackage({ vendors: [{
      ...seed,
      models: [{ ...seed.models[0], modelKey: " image ", labelZh: "B" }],
      mappings: [
        { ...seed.mappings[0], modeId: " a ", create: { method: "POST", path: "/other" } },
        { ...seed.mappings[0], modeId: "b" },
      ],
    }] });
    expect(receipt.errors).toEqual([]);
    expect(receipt.kept).toEqual({ vendors: 1, models: 1, mappings: 1 });
    expect(receipt.imported).toEqual({ vendors: 0, models: 0, mappings: 1 });
    expect(receipt.conflicts).toContainEqual({ kind: "mapping", vendorKey: "relay", mappingId: id });
    expect(readDiskJson().models[0]).toMatchObject({ modelKey: "image", labelZh: "A", enabled: true });
    expect(readDiskJson().mappings.find((entry) => entry.id === id)).toMatchObject({ enabled: true, create: { path: "/local" } });
  });

  it("replaces only when settings requested it, preserves local credentials and never publishes imported models", () => {
    store.upsertModelCatalogVendor({
      ...baseVendor("relay"),
      network: { proxyEnabled: true, proxyUrl: PROXY_SECRET },
      meta: { extraHeaders: { Authorization: HEADER_SECRET } },
    });
    store.upsertModelCatalogVendorApiKey("relay", { apiKey: "DEMO_LOCAL" });
    store.upsertModelCatalogModel({ vendorKey: "relay", modelKey: "image", labelZh: "A", kind: "image", enabled: true });
    const before = readDiskJson().apiKeysByVendor.relay;
    const pkg = {
      version: "desktop-local-v1",
      vendors: [{
        vendor: { key: "Relay", name: "Relay B", authType: "bearer", enabled: true,
          network: { proxyUrl: "" }, meta: { extraHeaders: {}, customConfig: { field: "DEMO_FILE" } } },
        apiKey: { apiKey: "DEMO_FILE", customConfig: { mode: "Demo" } },
        models: [{ vendorKey: "relay", modelKey: "image", labelZh: "B", kind: "image", enabled: true }],
        mappings: [],
      }],
    };
    const entry = () => store.readCatalog().models.find((model) => model.vendorKey === "relay" && model.modelKey === "image");
    for (const option of [undefined, { conflictPolicy: "keep" }, { conflictPolicy: true }, { conflictPolicy: "Replace" }]) {
      expect(importRendererCatalogPackage(pkg, option).kept).toMatchObject({ vendors: 1, models: 1 });
      expect(entry()?.labelZh).toBe("A");
    }
    const result = importRendererCatalogPackage(pkg, { conflictPolicy: "replace" });
    expect(result.errors).toEqual([]);
    expect(result.kept).toEqual({ vendors: 0, models: 0, mappings: 0 });
    expect(entry()).toMatchObject({ labelZh: "B", enabled: false });
    expect(store.readCatalog().vendors.find((vendor) => vendor.key === "relay")?.name).toBe("Relay B");
    expect(readDiskJson().apiKeysByVendor.relay).toEqual(before);
    expect(readRawDisk()).not.toContain("DEMO_FILE");
  });

  it("does not let the settings replace action change a certified connection's auth scope", () => {
    store.upsertModelCatalogVendor(baseVendor("relay", { meta: { adapter: { activeRevision: "r1" } } }));
    const before = readRawDisk();
    expect(() => importRendererCatalogPackage({
      vendors: [{ vendor: { key: "Relay", authType: "none" }, models: [], mappings: [] }],
    }, { conflictPolicy: "replace" })).toThrow();
    expect(readRawDisk()).toBe(before);
  });

  it("blocks untrusted copy_from_vendor / networkCredentials injection across renderer, public upsert, and package import boundaries", () => {
    store.upsertModelCatalogVendor({
      ...baseVendor("vendor-a"),
      network: { proxyEnabled: true, proxyUrl: PROXY_SECRET },
      meta: { extraHeaders: { Authorization: HEADER_SECRET } },
    });
    const victimCipherBefore = structuredClone(readDiskJson().apiKeysByVendor["vendor-a"]);

    // 1) Sanitizer strips networkCredentials from renderer vendor & import payloads.
    const sanitizedVendor = sanitizeRendererVendorMutation(
      { key: "evil-1", name: "Evil 1", networkCredentials: { mode: "copy_from_vendor", sourceVendorKey: "vendor-a" } },
      store.readCatalog(),
    );
    expect(sanitizedVendor).not.toHaveProperty("networkCredentials");
    const sanitizedImport = sanitizeRendererCatalogImport({
      version: "desktop-local-v1",
      vendors: [{
        vendor: { key: "evil-2", name: "Evil 2", networkCredentials: { mode: "copy_from_vendor", sourceVendorKey: "vendor-a" } },
        models: [],
        mappings: [],
      }],
    });
    expect((sanitizedImport.vendors as Array<{ vendor: Record<string, unknown> }>)[0]!.vendor).not.toHaveProperty("networkCredentials");

    // 2) End-to-end calls through renderer upsert, renderer import, public import, and public upsert never clone vendor-a's ciphertexts.
    upsertRendererCatalogVendor({
      ...baseVendor("evil-renderer"),
      networkCredentials: { mode: "copy_from_vendor", sourceVendorKey: "vendor-a" },
    });
    importRendererCatalogPackage({
      version: "desktop-local-v1",
      vendors: [{
        vendor: { ...baseVendor("evil-renderer-import"), networkCredentials: { mode: "copy_from_vendor", sourceVendorKey: "vendor-a" } },
        models: [],
        mappings: [],
      }],
    });
    store.importModelCatalogPackage({
      version: "desktop-local-v1",
      vendors: [{
        vendor: { ...baseVendor("evil-public-import"), networkCredentials: { mode: "copy_from_vendor", sourceVendorKey: "vendor-a" } },
        models: [],
        mappings: [],
      }],
    });
    store.upsertModelCatalogVendor({
      ...baseVendor("evil-public-upsert"),
      networkCredentials: { mode: "copy_from_vendor", sourceVendorKey: "vendor-a" },
    });

    const disk = readDiskJson();
    expect(disk.apiKeysByVendor["vendor-a"]).toEqual(victimCipherBefore);
    for (const evilKey of ["evil-renderer", "evil-renderer-import", "evil-public-import", "evil-public-upsert"]) {
      expect(disk.apiKeysByVendor[evilKey]).toBeUndefined();
      const projectedEvil = store.readCatalog().vendors.find((v) => v.key === evilKey)!;
      expect(projectedEvil.network?.proxyUrl).toBeUndefined();
      expect(store.extractVendorExtraHeaders(projectedEvil)).toBeUndefined();
    }
  });

  it("refuses malformed mapping writes (e.g. create missing path) so writes can never leave disk in invalid_schema", () => {
    store.upsertModelCatalogVendor(baseVendor("vendor-a"));
    const bytesBefore = readRawDisk();
    const hadBakBefore = fs.existsSync(bakFile());
    const bakBefore = hadBakBefore ? fs.readFileSync(bakFile(), "utf8") : null;
    const broadcasts: unknown[] = [];
    store.registerCatalogBroadcaster((_ch, snapshot) => { if (snapshot) broadcasts.push(snapshot); });

    const importRes = store.importModelCatalogPackage({
      version: "desktop-local-v1",
      vendors: [{
        vendor: baseVendor("vendor-bad"),
        models: [],
        mappings: [{
          vendorKey: "vendor-bad",
          taskKind: "text_to_image",
          name: "Broken Mapping",
          enabled: true,
          create: { method: "POST" },
        }],
      }],
    });
    expect(importRes.imported).toEqual({ vendors: 0, models: 0, mappings: 0 });
    expect(importRes.errors.length).toBeGreaterThan(0);

    expect(() =>
      store.mutateCatalog((tx) => tx.upsertMapping({
        vendorKey: "vendor-a",
        taskKind: "text_to_image",
        name: "Broken Direct",
        create: { method: "POST" },
      })),
    ).toThrow(/create operation is required/i);

    // 4-outcome check: raw bytes unchanged, .bak untouched, 0 broadcasts, next read stays healthy (not invalid_schema).
    expect(readRawDisk()).toBe(bytesBefore);
    if (hadBakBefore) expect(fs.readFileSync(bakFile(), "utf8")).toBe(bakBefore);
    expect(broadcasts).toEqual([]);
    expect(modelCatalogReadOnlyStatus()).toBeNull();
    expect(store.readCatalog().vendors.map((v) => v.key)).toEqual(["vendor-a"]);
  });

  it("preserves encrypted networkConfig across tx.deleteApiKey and clearing customConfig after clearing apiKey", async () => {
    store.upsertModelCatalogVendor({
      ...baseVendor("vendor-a"),
      network: { proxyEnabled: true, proxyUrl: PROXY_SECRET },
      meta: { extraHeaders: { Authorization: HEADER_SECRET } },
    });
    store.upsertModelCatalogVendorApiKey("vendor-a", { apiKey: "sk-vendor-a-del" });
    store.upsertModelCatalogCustomCallConfig("vendor-a", [{ name: "region", value: "us-west" }]);

    const cipherBefore = structuredClone(readDiskJson().apiKeysByVendor["vendor-a"]!.networkConfig);

    // 1) tx.deleteApiKey clears apiKey while preserving both customConfig and encrypted networkConfig.
    store.mutateCatalog((tx) => {
      tx.deleteApiKey("vendor-a");
    });
    expect(readRawDisk()).not.toContain("proxypass-991");
    expect(readRawDisk()).not.toContain("hdr-secret-token-882");
    const afterDeleteKey = readDiskJson().apiKeysByVendor["vendor-a"]!;
    expect(afterDeleteKey.apiKey).toBe("");
    expect(afterDeleteKey.networkConfig).toEqual(cipherBefore);
    expect(afterDeleteKey.customConfig).toBeDefined();

    // 2) Clearing customConfig after apiKey is already empty STILL preserves encrypted networkConfig.
    store.upsertModelCatalogCustomCallConfig("vendor-a", []);
    expect(readRawDisk()).not.toContain("proxypass-991");
    expect(readRawDisk()).not.toContain("hdr-secret-token-882");
    const afterClearCustom = readDiskJson().apiKeysByVendor["vendor-a"]!;
    expect(afterClearCustom.customConfig).toBeUndefined();
    expect(afterClearCustom.networkConfig).toEqual(cipherBefore);

    // Reloaded runtime projection still resolves encrypted proxyUrl & extraHeaders cleanly.
    vi.resetModules();
    // eslint-disable-next-line no-restricted-syntax -- simulate restart to verify clean disk reload without in-memory cache
    const reloaded = await import("./catalogStore");
    const projectedA = reloaded.readCatalog().vendors.find((v) => v.key === "vendor-a")!;
    expect(projectedA.network).toEqual({ proxyEnabled: true, proxyUrl: PROXY_SECRET });
    expect(reloaded.extractVendorExtraHeaders(projectedA)).toEqual({ Authorization: HEADER_SECRET });
  });
});
