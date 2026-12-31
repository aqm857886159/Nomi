import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_CATALOG_VERSION } from "./types";

// 「凭据类网络配置」（proxyUrl / extraHeaders）加密落盘 —— 与 customConfigSecrets.test.ts 同范式：
// mock 一个可逆的 safeStorage，用临时 catalog 文件走真实 catalogStore 读写，断言：
//  ① 存量明文可读、迁移前不碰钥匙串、不改盘；② 显式写触发加密、明文不进盘；③ 迁移幂等；
//  ④ safeStorage 不可用时 fail-closed、盘 byte-for-byte 不变；⑤ 渲染 DTO / 导出永不带明文凭据。

const safeStorageState = vi.hoisted(() => ({
  available: true,
  unlocked: true,
  isEncryptionAvailable: vi.fn(() => true),
  encryptString: vi.fn((value: string) => Buffer.from(value, "utf8")),
}));
let mockedUserDataRoot = "";
const tempRoots: string[] = [];

function seal(value: string): Buffer<ArrayBuffer> {
  return Buffer.from(`sealed:${[...value].reverse().join("")}`, "utf8");
}
function unseal(value: Buffer): string {
  if (!safeStorageState.unlocked) throw new Error("keychain locked");
  const text = value.toString("utf8");
  if (!text.startsWith("sealed:")) throw new Error("invalid ciphertext");
  return [...text.slice("sealed:".length)].reverse().join("");
}

vi.mock("electron", () => ({
  app: { getPath: () => mockedUserDataRoot, getAppPath: () => process.cwd() },
  safeStorage: {
    isEncryptionAvailable: safeStorageState.isEncryptionAvailable,
    encryptString: safeStorageState.encryptString,
    decryptString: unseal,
  },
}));

const catalogFile = () => path.join(mockedUserDataRoot, "model-catalog.json");
const timestamp = "2026-09-01T00:00:00.000Z";

function vendor(extra?: Record<string, unknown>, key = "relay") {
  return {
    key,
    name: "Relay",
    enabled: true,
    authType: "bearer",
    providerKind: "openai-compatible",
    baseUrlHint: "https://relay.example/v1",
    ...(extra || {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function writeCatalog(value: unknown): void {
  fs.writeFileSync(catalogFile(), JSON.stringify(value), "utf8");
}

beforeEach(() => {
  mockedUserDataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-network-config-secrets-"));
  tempRoots.push(mockedUserDataRoot);
  safeStorageState.available = true;
  safeStorageState.unlocked = true;
  safeStorageState.isEncryptionAvailable.mockReset().mockImplementation(() => safeStorageState.available);
  safeStorageState.encryptString.mockReset().mockImplementation(seal);
  vi.resetModules();
});

afterEach(() => {
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("credential-bearing network config secure persistence", () => {
  it("reads a v11 legacy plaintext proxy/headers without probing safeStorage or rewriting bytes", async () => {
    const persisted = {
      version: 11,
      vendors: [
        vendor({
          network: { proxyUrl: "http://user:pass@127.0.0.1:7897" },
          meta: { extraHeaders: { Authorization: "Bearer legacy-token" } },
        }),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    };
    writeCatalog(persisted);
    const before = fs.readFileSync(catalogFile(), "utf8");
    const store = await import("./catalogStore");

    const state = store.readCatalog();
    // Version stays at 11 until an explicit write can migrate the secret atomically.
    expect(state.version).toBe(11);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(before);
    expect(safeStorageState.isEncryptionAvailable).not.toHaveBeenCalled();
    // Outbound consumers still read the effective values (legacy fallback under the overlay).
    const readVendor = state.vendors[0];
    expect(readVendor.network?.proxyUrl).toBe("http://user:pass@127.0.0.1:7897");
    const { extractVendorExtraHeaders } = store;
    expect(extractVendorExtraHeaders(readVendor)).toEqual({ Authorization: "Bearer legacy-token" });
  });

  it("encrypts legacy proxy/headers on the next explicit vendor write and removes all plaintext", async () => {
    writeCatalog({
      version: 11,
      vendors: [
        vendor({
          network: { proxyUrl: "http://user:pass@127.0.0.1:7897" },
          meta: { extraHeaders: { "HTTP-Referer": "secret-referer" } },
        }),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const store = await import("./catalogStore");
    const network = await import("./networkConfigStore");

    // A plain re-save (no network fields supplied) must migrate, not drop, the legacy secrets.
    store.upsertModelCatalogVendor({ key: "relay", name: "Renamed relay" });

    const disk = fs.readFileSync(catalogFile(), "utf8");
    expect(disk).not.toContain("user:pass");
    expect(disk).not.toContain("secret-referer");
    const state = store.readCatalog();
    expect(state.version).toBe(CURRENT_CATALOG_VERSION);
    // Effective values still resolve after migration (now from the encrypted record).
    const record = state.apiKeysByVendor["relay"];
    expect(network.decryptProxyUrl(record.networkConfig)).toBe("http://user:pass@127.0.0.1:7897");
    expect(network.decryptExtraHeaders(record.networkConfig)).toEqual({ "HTTP-Referer": "secret-referer" });
    // The persisted vendor row carries no plaintext credential fields.
    const diskVendor = JSON.parse(disk).vendors[0];
    expect(diskVendor.network).toBeUndefined();
    expect(diskVendor.meta?.extraHeaders).toBeUndefined();
  });

  it("is idempotent: re-saving an already-migrated vendor keeps the same decrypted values", async () => {
    writeCatalog({
      version: 11,
      vendors: [vendor({ network: { proxyUrl: "socks5://127.0.0.1:1080" }, meta: { extraHeaders: { "X-Key": "v1" } } })],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const store = await import("./catalogStore");
    const network = await import("./networkConfigStore");

    store.upsertModelCatalogVendor({ key: "relay", name: "First save" });
    store.upsertModelCatalogVendor({ key: "relay", name: "Second save" });
    store.upsertModelCatalogVendor({ key: "relay", name: "Third save" });

    const state = store.readCatalog();
    expect(state.version).toBe(CURRENT_CATALOG_VERSION);
    expect(state.vendors[0].name).toBe("Third save");
    const record = state.apiKeysByVendor["relay"];
    expect(network.decryptProxyUrl(record.networkConfig)).toBe("socks5://127.0.0.1:1080");
    expect(network.decryptExtraHeaders(record.networkConfig)).toEqual({ "X-Key": "v1" });
    expect(fs.readFileSync(catalogFile(), "utf8")).not.toContain("socks5://127.0.0.1:1080".replace("socks5", "socks5"));
  });

  it("encrypts a freshly supplied proxy and headers on save and never writes them as plaintext", async () => {
    writeCatalog({ version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
    const store = await import("./catalogStore");
    const network = await import("./networkConfigStore");

    store.upsertModelCatalogVendor({
      ...vendor(),
      network: { proxyUrl: "http://user:pass@proxy.local:8080" },
      meta: { extraHeaders: { Authorization: "Bearer fresh-token" } },
    });

    const disk = fs.readFileSync(catalogFile(), "utf8");
    expect(disk).not.toContain("user:pass");
    expect(disk).not.toContain("fresh-token");
    const record = store.readCatalog().apiKeysByVendor["relay"];
    expect(network.decryptProxyUrl(record.networkConfig)).toBe("http://user:pass@proxy.local:8080");
    expect(network.decryptExtraHeaders(record.networkConfig)).toEqual({ Authorization: "Bearer fresh-token" });
  });

  it("clears the encrypted proxy when a save supplies an empty proxy", async () => {
    writeCatalog({
      version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true,
      vendors: [],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const store = await import("./catalogStore");
    const network = await import("./networkConfigStore");

    store.upsertModelCatalogVendor({ ...vendor(), network: { proxyUrl: "http://127.0.0.1:7897" } });
    expect(network.decryptProxyUrl(store.readCatalog().apiKeysByVendor["relay"].networkConfig)).toBe("http://127.0.0.1:7897");

    // Explicit empty proxy clears it; other credentials (none here) would remain.
    store.upsertModelCatalogVendor({ key: "relay", name: "Relay", network: { proxyUrl: "" } });
    const record = store.readCatalog().apiKeysByVendor["relay"];
    expect(record?.networkConfig?.proxyUrl).toBeUndefined();
  });

  it("preserves an already-encrypted proxy on an unrelated re-save without re-encrypting", async () => {
    writeCatalog({ version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
    const store = await import("./catalogStore");
    const network = await import("./networkConfigStore");

    store.upsertModelCatalogVendor({ ...vendor(), network: { proxyUrl: "http://keep.me:7897" } });
    const encryptCallsAfterFirstSave = safeStorageState.encryptString.mock.calls.length;

    // A rename with no network payload must not touch the encrypted proxy at all.
    store.upsertModelCatalogVendor({ key: "relay", name: "Renamed" });
    expect(safeStorageState.encryptString.mock.calls.length).toBe(encryptCallsAfterFirstSave);
    expect(network.decryptProxyUrl(store.readCatalog().apiKeysByVendor["relay"].networkConfig)).toBe("http://keep.me:7897");
  });

  it("never surfaces proxy or headers through the renderer vendor DTO", async () => {
    writeCatalog({ version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
    const store = await import("./catalogStore");

    store.upsertModelCatalogVendor({
      ...vendor(),
      network: { proxyUrl: "http://user:pass@127.0.0.1:7897" },
      meta: { extraHeaders: { Authorization: "Bearer dto-token" }, label: "safe" },
    });

    const dto = store.listModelCatalogVendors()[0];
    expect(dto.network?.proxyUrl).toBeUndefined();
    const meta = dto.meta as Record<string, unknown> | undefined;
    expect(meta?.extraHeaders).toBeUndefined();
    // Non-credential meta survives.
    expect(meta?.label).toBe("safe");
    expect(JSON.stringify(dto)).not.toContain("user:pass");
    expect(JSON.stringify(dto)).not.toContain("dto-token");
  });

  it("never includes plaintext proxy/headers in renderer-facing catalog exports without keys", async () => {
    writeCatalog({ version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
    const store = await import("./catalogStore");
    store.upsertModelCatalogVendor({
      ...vendor(),
      network: { proxyUrl: "http://user:pass@127.0.0.1:7897" },
      meta: { extraHeaders: { Authorization: "Bearer export-token" } },
    });

    const exported = JSON.stringify(store.exportModelCatalogPackage());
    expect(exported).not.toContain("user:pass");
    expect(exported).not.toContain("export-token");
  });

  /**
   * 2026-09-21：导出侧不再带凭据（`includeApiKeys` 已删，理由在 catalogPackageFormat.ts），
   * 所以这条用例改成从**手写的包**导入——那正是它现在唯一的真实来源：
   * 用户（或他的 AI）照着供应商文档写一份配置文件，其中带上代理与请求头。
   * 要证的那件事没变、而且更重要了：写进来的凭据在本机重新加密落盘，明文一个字节都不许留在盘上。
   */
  it("re-encrypts proxy/headers that arrive in a hand-written import package", async () => {
    const importRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-network-config-import-"));
    tempRoots.push(importRoot);
    mockedUserDataRoot = importRoot;
    writeCatalog({ version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
    vi.resetModules();
    const store2 = await import("./catalogStore");
    const network2 = await import("./networkConfigStore");

    const result = store2.importModelCatalogPackage({
      vendors: [
        {
          vendor: {
            ...vendor(),
            network: { proxyUrl: "http://user:pass@127.0.0.1:7897" },
            meta: { extraHeaders: { Authorization: "Bearer portable-token" } },
          },
          models: [],
          mappings: [],
        },
      ],
    });
    expect(result).toEqual({
      imported: { vendors: 1, models: 0, mappings: 0 },
      kept: { vendors: 0, models: 0, mappings: 0 },
      conflicts: [],
      errors: [],
    });
    const disk = fs.readFileSync(catalogFile(), "utf8");
    expect(disk).not.toContain("user:pass");
    expect(disk).not.toContain("portable-token");
    const record = store2.readCatalog().apiKeysByVendor["relay"];
    expect(network2.decryptProxyUrl(record.networkConfig)).toBe("http://user:pass@127.0.0.1:7897");
    expect(network2.decryptExtraHeaders(record.networkConfig)).toEqual({ Authorization: "Bearer portable-token" });
  });

  it("fails closed and leaves a v11 legacy catalog byte-for-byte unchanged when safeStorage is unavailable", async () => {
    safeStorageState.available = false;
    writeCatalog({
      version: 11,
      vendors: [vendor({ network: { proxyUrl: "http://user:pass@127.0.0.1:7897" } })],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const before = fs.readFileSync(catalogFile(), "utf8");
    const store = await import("./catalogStore");

    expect(() => store.upsertModelCatalogVendor({ key: "relay", name: "Renamed" })).toThrow(/安全存储不可用/);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(before);
  });

  it("fails closed when a fresh proxy save hits unavailable safeStorage and writes nothing", async () => {
    safeStorageState.available = false;
    writeCatalog({ version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
    const before = fs.readFileSync(catalogFile(), "utf8");
    const store = await import("./catalogStore");

    expect(() =>
      store.upsertModelCatalogVendor({ ...vendor(), network: { proxyUrl: "http://user:pass@127.0.0.1:7897" } }),
    ).toThrow(/安全存储不可用/);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(before);
  });

  it("advances a clean v11 catalog at startup without probing safeStorage", async () => {
    writeCatalog({ version: 11, vendors: [vendor()], models: [], mappings: [], apiKeysByVendor: {} });
    const store = await import("./catalogStore");

    expect(store.readCatalog().version).toBe(CURRENT_CATALOG_VERSION);
    expect(JSON.parse(fs.readFileSync(catalogFile(), "utf8")).version).toBe(11);
    store.recoverCatalogForStartup();
    expect(JSON.parse(fs.readFileSync(catalogFile(), "utf8")).version).toBe(CURRENT_CATALOG_VERSION);
    expect(safeStorageState.isEncryptionAvailable).not.toHaveBeenCalled();
  });

  it("recovers F29 polluted v13 catalogs by stripping redundant leaked plaintext on write while keeping historical backups intact", async () => {
    const proxySecret = "http://proxyuser:proxypass-991@127.0.0.1:7897";
    const headerSecret = "Bearer hdr-secret-token-882";
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    const polluted = {
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({
          network: { proxyEnabled: true, proxyUrl: proxySecret },
          meta: { extraHeaders: { Authorization: headerSecret }, customFlag: 1 },
        }, "relay"),
        vendor({}, "other"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: sealed("sk-relay").value,
          enc: "safeStorage",
          enabled: true,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: {
            proxyUrl: sealed(proxySecret),
            extraHeaders: { Authorization: sealed(headerSecret) },
          },
        },
      },
    };
    const pollutedBytes = JSON.stringify(polluted, null, 2);
    const historicalVersionBackup = path.join(mockedUserDataRoot, "model-catalog.v12.bak.json");
    fs.writeFileSync(catalogFile(), pollutedBytes, "utf8");
    fs.writeFileSync(historicalVersionBackup, '{"version":12,"note":"historical"}', "utf8");

    const store = await import("./catalogStore");

    // Read-only access never modifies disk bytes.
    const projected = store.readCatalog();
    expect(projected.vendors.find((v) => v.key === "relay")?.network?.proxyUrl).toBe(proxySecret);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(pollutedBytes);

    // No-op mutateCatalog writes nothing and does not rotate .bak.
    const bakFile = path.join(mockedUserDataRoot, "model-catalog.bak.json");
    store.mutateCatalog(() => {});
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(pollutedBytes);
    expect(fs.existsSync(bakFile)).toBe(false);

    // Next write to unrelated vendor strips relay's redundant leaked plaintext with zero re-encryption.
    safeStorageState.encryptString.mockClear();
    store.upsertModelCatalogModel({ vendorKey: "other", modelKey: "text-b", labelZh: "Text B", kind: "text", enabled: true });
    expect(safeStorageState.encryptString).not.toHaveBeenCalled();

    const diskAfter = fs.readFileSync(catalogFile(), "utf8");
    expect(diskAfter).not.toContain("proxypass-991");
    expect(diskAfter).not.toContain("hdr-secret-token-882");
    const parsedAfter = JSON.parse(diskAfter);
    const relayDisk = parsedAfter.vendors.find((v: { key: string }) => v.key === "relay");
    expect(relayDisk.network).toEqual({ proxyEnabled: true });
    expect(relayDisk.meta).toEqual({ customFlag: 1 });
    expect(parsedAfter.apiKeysByVendor.relay).toEqual(polluted.apiKeysByVendor.relay);
    expect(fs.readFileSync(historicalVersionBackup, "utf8")).toBe('{"version":12,"note":"historical"}');
  });

  it("handles partially mixed polluted v13 catalogs per field without dropping plaintext-only legacy headers", async () => {
    const proxySecret = "http://proxyuser:proxypass-992@127.0.0.1:7897";
    const headerSecret = "Bearer hdr-secret-token-883";
    const legacyOnly = "legacy-only-header-773";
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    writeCatalog({
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({
          network: { proxyEnabled: true, proxyUrl: proxySecret },
          meta: { extraHeaders: { Authorization: headerSecret, "X-Legacy": legacyOnly } },
        }, "relay"),
        vendor({}, "other"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: "",
          enc: "plain",
          enabled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: {
            proxyUrl: sealed(proxySecret),
            extraHeaders: { Authorization: sealed(headerSecret) },
          },
        },
      },
    });
    const store = await import("./catalogStore");

    safeStorageState.encryptString.mockClear();
    store.upsertModelCatalogModel({ vendorKey: "other", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true });
    expect(safeStorageState.encryptString).not.toHaveBeenCalled();

    const afterUnrelated = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
    const relayRow = afterUnrelated.vendors.find((v: { key: string }) => v.key === "relay");
    expect(relayRow.network).toEqual({ proxyEnabled: true });
    expect(relayRow.meta.extraHeaders).toEqual({ "X-Legacy": legacyOnly });

    // Explicit re-save of relay encrypts ONLY X-Legacy (1 call), keeping existing proxy/Authorization ciphertexts.
    const existingProxyCipher = afterUnrelated.apiKeysByVendor.relay.networkConfig.proxyUrl;
    const existingAuthCipher = afterUnrelated.apiKeysByVendor.relay.networkConfig.extraHeaders.Authorization;
    store.upsertModelCatalogVendor({ key: "relay", name: "Relay Renamed" });
    expect(safeStorageState.encryptString).toHaveBeenCalledTimes(1);

    const diskAfter = fs.readFileSync(catalogFile(), "utf8");
    expect(diskAfter).not.toContain(legacyOnly);
    const parsedFinal = JSON.parse(diskAfter);
    expect(parsedFinal.apiKeysByVendor.relay.networkConfig.proxyUrl).toEqual(existingProxyCipher);
    expect(parsedFinal.apiKeysByVendor.relay.networkConfig.extraHeaders.Authorization).toEqual(existingAuthCipher);
    expect(parsedFinal.apiKeysByVendor.relay.networkConfig.extraHeaders["X-Legacy"]).toBeDefined();
  });

  it("refuses writes fail-closed when polluted plaintext conflicts with ciphertext", async () => {
    const proxySecret = "http://proxyuser:proxypass-993@127.0.0.1:7897";
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    const conflicted = {
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({ network: { proxyUrl: "http://different-proxy@127.0.0.1:9999" } }, "relay"),
        vendor({}, "other"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: "",
          enc: "plain",
          enabled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: { proxyUrl: sealed(proxySecret) },
        },
      },
    };
    const rawConflicted = JSON.stringify(conflicted, null, 2);
    fs.writeFileSync(catalogFile(), rawConflicted, "utf8");
    const store = await import("./catalogStore");
    const broadcast = vi.fn();
    store.registerCatalogBroadcaster(broadcast);

    expect(() =>
      store.upsertModelCatalogModel({ vendorKey: "other", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true }),
    ).toThrow(/CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED/);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawConflicted);
    expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.bak.json"))).toBe(false);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("refuses writes on a polluted v13 catalog while safeStorage is locked, then recovers cleanly after unlock", async () => {
    const proxySecret = "http://proxyuser:proxypass-994@127.0.0.1:7897";
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    const polluted = {
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({ network: { proxyUrl: proxySecret } }, "relay"),
        vendor({}, "other"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: "",
          enc: "plain",
          enabled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: { proxyUrl: sealed(proxySecret) },
        },
      },
    };
    const rawPolluted = JSON.stringify(polluted, null, 2);
    fs.writeFileSync(catalogFile(), rawPolluted, "utf8");
    safeStorageState.unlocked = false;
    const store = await import("./catalogStore");

    expect(() =>
      store.upsertModelCatalogModel({ vendorKey: "other", modelKey: "m2", labelZh: "M2", kind: "text", enabled: true }),
    ).toThrow(/CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED/);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawPolluted);

    safeStorageState.unlocked = true;
    expect(() =>
      store.upsertModelCatalogModel({ vendorKey: "other", modelKey: "m2", labelZh: "M2", kind: "text", enabled: true }),
    ).not.toThrow();
    expect(fs.readFileSync(catalogFile(), "utf8")).not.toContain("proxypass-994");
  });

  it("refuses renaming, toggling, or clearing API key on a conflicted polluted vendor itself without deleting plaintext or ciphertext", async () => {
    const proxySecret = "http://proxyuser:proxypass-995@127.0.0.1:7897";
    const headerSecret = "Bearer hdr-conflict-995";
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    const conflicted = {
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({
          network: { proxyUrl: "http://different-proxy@127.0.0.1:9999" },
          meta: { extraHeaders: { Authorization: "Bearer different-header" } },
        }, "relay"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: sealed("sk-relay-995").value,
          enc: "safeStorage",
          enabled: true,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: {
            proxyUrl: sealed(proxySecret),
            extraHeaders: { Authorization: sealed(headerSecret) },
          },
        },
      },
    };
    const rawConflicted = JSON.stringify(conflicted, null, 2);
    fs.writeFileSync(catalogFile(), rawConflicted, "utf8");
    const store = await import("./catalogStore");
    const broadcast = vi.fn();
    store.registerCatalogBroadcaster(broadcast);

    // 1) Renaming the conflicted vendor itself must be refused fail-closed.
    expect(() => store.upsertModelCatalogVendor({ key: "relay", name: "Renamed" })).toThrow(/CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED/);
    // 2) Toggling the conflicted vendor itself via mutateCatalog must be refused fail-closed.
    expect(() =>
      store.mutateCatalog((tx) => tx.upsertVendor({ key: "relay", enabled: false, networkCredentials: { mode: "preserve" } })),
    ).toThrow(/CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED/);
    // 3) Clearing the API key on the conflicted vendor must be refused fail-closed (never wipes ciphertext while keeping plaintext).
    expect(() => store.clearModelCatalogVendorApiKey("relay")).toThrow(/CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED/);
    // 4) Importing a package while conflicted must return errors and write nothing.
    const importRes = store.importModelCatalogPackage({
      version: "desktop-local-v1",
      vendors: [{ vendor: vendor({}, "extra"), models: [], mappings: [] }],
    });
    expect(importRes.errors.length).toBeGreaterThan(0);
    expect(importRes.imported).toEqual({ vendors: 0, models: 0, mappings: 0 });

    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawConflicted);
    expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.bak.json"))).toBe(false);
    expect(broadcast).not.toHaveBeenCalled();
  });

  it("preserves encrypted networkConfig when clearing an API key on a healthy vendor without exposing plaintext", async () => {
    writeCatalog({ version: CURRENT_CATALOG_VERSION, unverifiedUsableRecovered: true, modelDeclarationDefaultsApplied: true, vendors: [], models: [], mappings: [], apiKeysByVendor: {} });
    const store = await import("./catalogStore");
    const network = await import("./networkConfigStore");

    store.upsertModelCatalogVendor({
      ...vendor(),
      network: { proxyEnabled: true, proxyUrl: "http://u:keep-proxy-pass@127.0.0.1:7897" },
      meta: { extraHeaders: { Authorization: "Bearer keep-hdr-token" } },
    });
    store.upsertModelCatalogVendorApiKey("relay", { apiKey: "sk-to-clear" });
    const cipherBefore = structuredClone(JSON.parse(fs.readFileSync(catalogFile(), "utf8")).apiKeysByVendor.relay.networkConfig);

    store.clearModelCatalogVendorApiKey("relay");

    const diskAfter = fs.readFileSync(catalogFile(), "utf8");
    expect(diskAfter).not.toContain("keep-proxy-pass");
    expect(diskAfter).not.toContain("keep-hdr-token");
    const parsedAfter = JSON.parse(diskAfter);
    expect(parsedAfter.apiKeysByVendor.relay.apiKey).toBe("");
    expect(parsedAfter.apiKeysByVendor.relay.networkConfig).toEqual(cipherBefore);
    expect(network.decryptProxyUrl(store.readCatalog().apiKeysByVendor.relay.networkConfig)).toBe("http://u:keep-proxy-pass@127.0.0.1:7897");
    expect(network.decryptExtraHeaders(store.readCatalog().apiKeysByVendor.relay.networkConfig)).toEqual({ Authorization: "Bearer keep-hdr-token" });
  });

  it("recovers equal-value F29 pollution before v12→v13 migration and v13 repair-flag writes", async () => {
    const proxySecret = "http://proxyuser:proxypass-v12@127.0.0.1:7897";
    const headerSecret = "Bearer hdr-v12-token";
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    const v12Polluted = {
      version: 12,
      vendors: [
        vendor({
          network: { proxyEnabled: true, proxyUrl: proxySecret },
          meta: { extraHeaders: { Authorization: headerSecret } },
        }, "relay"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: sealed("sk-v12").value,
          enc: "safeStorage",
          enabled: true,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: {
            proxyUrl: sealed(proxySecret),
            extraHeaders: { Authorization: sealed(headerSecret) },
          },
        },
      },
    };
    const v12Raw = JSON.stringify(v12Polluted, null, 2);
    fs.writeFileSync(catalogFile(), v12Raw, "utf8");
    const store = await import("./catalogStore");

    safeStorageState.encryptString.mockClear();
    expect(store.readCatalog().version).toBe(CURRENT_CATALOG_VERSION);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(v12Raw);
    store.recoverCatalogForStartup();
    const migrated = store.readCatalog();
    expect(migrated.version).toBe(CURRENT_CATALOG_VERSION);
    expect(safeStorageState.encryptString).not.toHaveBeenCalled();
    expect(fs.readFileSync(catalogFile(), "utf8")).not.toContain("proxypass-v12");
    expect(fs.readFileSync(catalogFile(), "utf8")).not.toContain("hdr-v12-token");
    expect(fs.readFileSync(path.join(mockedUserDataRoot, "model-catalog.v12.bak.json"), "utf8")).toBe(v12Raw);
    expect(migrated.vendors[0]?.network?.proxyUrl).toBe(proxySecret);
    expect(store.extractVendorExtraHeaders(migrated.vendors[0]!)).toEqual({ Authorization: headerSecret });

    // Also verify v13 missing repair flags with equal-value pollution recovers cleanly on read & seed.
    vi.resetModules();
    const v13MissingFlags = {
      version: CURRENT_CATALOG_VERSION,
      vendors: v12Polluted.vendors,
      models: [],
      mappings: [],
      apiKeysByVendor: v12Polluted.apiKeysByVendor,
    };
    fs.writeFileSync(catalogFile(), JSON.stringify(v13MissingFlags, null, 2), "utf8");
    const store2 = await import("./catalogStore");
    expect(() => store2.ensureBuiltinModelSeeds()).not.toThrow();
    expect(fs.readFileSync(catalogFile(), "utf8")).not.toContain("proxypass-v12");
    expect(store2.readCatalog().unverifiedUsableRecovered).toBe(true);
  });

  it("merges decrypted and plaintext-only legacy headers per field in projection and preserves unspecified legacy fields on partial set", async () => {
    const proxySecret = "http://u:legacy-proxy-only@127.0.0.1:7897";
    const encHeaderSecret = "Bearer encrypted-auth-header";
    const legacyHeaderSecret = "plain-legacy-header-only";
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    writeCatalog({
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({
          network: { proxyEnabled: true, proxyUrl: proxySecret },
          meta: { extraHeaders: { "X-Legacy": legacyHeaderSecret } },
        }, "relay"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: "",
          enc: "plain",
          enabled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: {
            extraHeaders: { Authorization: sealed(encHeaderSecret) },
          },
        },
      },
    });
    const store = await import("./catalogStore");

    // Runtime projection must merge encrypted Authorization AND plaintext-only X-Legacy without clobbering.
    const projected = store.readCatalog().vendors[0]!;
    expect(store.extractVendorExtraHeaders(projected)).toEqual({
      Authorization: encHeaderSecret,
      "X-Legacy": legacyHeaderSecret,
    });
    expect(projected.network?.proxyUrl).toBe(proxySecret);

    // Explicitly setting proxyUrl alone via typed mode: "set" must NOT drop unspecified plaintext-only X-Legacy.
    store.mutateCatalog((tx) => {
      tx.upsertVendor({
        key: "relay",
        networkCredentials: { mode: "set", proxyUrl: "http://u:new-enc-proxy@127.0.0.1:8888" },
      });
    });

    const diskAfterProxySet = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
    expect(diskAfterProxySet.vendors[0].network).toEqual({ proxyEnabled: true });
    expect(diskAfterProxySet.vendors[0].meta.extraHeaders).toEqual({ "X-Legacy": legacyHeaderSecret });
    expect(store.extractVendorExtraHeaders(store.readCatalog().vendors[0]!)).toEqual({
      Authorization: encHeaderSecret,
      "X-Legacy": legacyHeaderSecret,
    });
    expect(store.readCatalog().vendors[0]?.network?.proxyUrl).toBe("http://u:new-enc-proxy@127.0.0.1:8888");
  });

  it("matches HTTP header names case-insensitively across conflict refusal, F29 recovery, partial set, and runtime projection", async () => {
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });

    // 1) Conflicting case-variant: plaintext `authorization` vs encrypted `Authorization` -> fail-closed & no duplicate in projection.
    const conflicted = {
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({ meta: { extraHeaders: { authorization: "Bearer plain-different", "X-Legacy": "keep-me" } } }, "relay"),
        vendor({}, "other"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: "",
          enc: "plain",
          enabled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: { extraHeaders: { Authorization: sealed("Bearer enc-real") } },
        },
      },
    };
    const rawConflicted = JSON.stringify(conflicted, null, 2);
    fs.writeFileSync(catalogFile(), rawConflicted, "utf8");
    const store1 = await import("./catalogStore");

    // Runtime projection must NOT emit both `authorization` and `Authorization`; encrypted wins + legacy X-Legacy survives.
    const projectedHeaders = store1.extractVendorExtraHeaders(store1.readCatalog().vendors[0]!)!;
    expect(projectedHeaders).toEqual({ Authorization: "Bearer enc-real", "X-Legacy": "keep-me" });
    expect(Object.keys(projectedHeaders).filter((k) => k.toLowerCase() === "authorization")).toEqual(["Authorization"]);

    // Regular model write must be refused fail-closed, leaving raw bytes untouched.
    expect(() =>
      store1.upsertModelCatalogModel({ vendorKey: "other", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true }),
    ).toThrow(/CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED/);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawConflicted);
    expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.bak.json"))).toBe(false);

    // 2) Equal-value case-variant: plaintext `authorization` === encrypted `Authorization` -> reconciles cleanly, partial set preserves X-Legacy without case duplicates.
    vi.resetModules();
    const equalCase = {
      ...conflicted,
      vendors: [
        vendor({ meta: { extraHeaders: { authorization: "Bearer enc-real", "X-Legacy": "keep-me" } } }, "relay"),
        vendor({}, "other"),
      ],
    };
    fs.writeFileSync(catalogFile(), JSON.stringify(equalCase, null, 2), "utf8");
    const store2 = await import("./catalogStore");

    safeStorageState.encryptString.mockClear();
    store2.mutateCatalog((tx) => {
      tx.upsertVendor({ key: "relay", networkCredentials: { mode: "set", proxyUrl: "http://u:set-proxy@127.0.0.1:7898" } });
    });
    expect(safeStorageState.encryptString).toHaveBeenCalledTimes(1);
    const afterDisk = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
    expect(afterDisk.vendors[0].meta.extraHeaders).toEqual({ "X-Legacy": "keep-me" });
    expect(fs.readFileSync(catalogFile(), "utf8")).not.toContain("enc-real");
    expect(store2.extractVendorExtraHeaders(store2.readCatalog().vendors[0]!)).toEqual({
      Authorization: "Bearer enc-real",
      "X-Legacy": "keep-me",
    });
  });

  it("tolerates hostile non-string legacy header values without throwing and redacts path-like field keys in errors", async () => {
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    const syntheticPathKey = ["", "var", "secret", "alice", "private-header"].join("/");

    // 1) Hostile header value `{ toString: 1 }` must never throw in readCatalog or getModelCatalogSnapshot.
    writeCatalog({
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({ meta: { extraHeaders: { "X-Hostile": { toString: 1 }, "X-Good": "ok-val" } } }, "relay"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const store1 = await import("./catalogStore");
    expect(() => store1.readCatalog()).not.toThrow();
    expect(() => store1.getModelCatalogSnapshot()).not.toThrow();
    expect(store1.extractVendorExtraHeaders(store1.readCatalog().vendors[0]!)).toEqual({ "X-Good": "ok-val" });

    // 2) Path-like header name in conflict refusal must be redacted in both direct throws and import errors.
    vi.resetModules();
    writeCatalog({
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({ meta: { extraHeaders: { [syntheticPathKey]: "plain-conflict" } } }, "relay"),
        vendor({}, "other"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        relay: {
          vendorKey: "relay",
          apiKey: "",
          enc: "plain",
          enabled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: { extraHeaders: { [syntheticPathKey]: sealed("enc-value") } },
        },
      },
    });
    const store2 = await import("./catalogStore");

    let thrownMessage = "";
    try {
      store2.upsertModelCatalogModel({ vendorKey: "other", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true });
    } catch (error) {
      thrownMessage = error instanceof Error ? error.message : String(error);
    }
    expect(thrownMessage).toContain("CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED");
    expect(thrownMessage).not.toContain(syntheticPathKey);
    expect(thrownMessage).not.toContain("alice");

    const importRes = store2.importModelCatalogPackage({
      version: "desktop-local-v1",
      vendors: [{ vendor: vendor({}, "new-v"), models: [], mappings: [] }],
    });
    expect(importRes.errors.length).toBeGreaterThan(0);
    expect(importRes.errors.join("\n")).not.toContain(syntheticPathKey);
    expect(importRes.errors.join("\n")).not.toContain("alice");

    // 3) Synthetic path string, secret tokens, overlong (>48) tokens, and malformed pre-releases must be sanitized.
    const { importRendererCatalogPackage } = await import("./rendererCatalogMutation");
    const { safePackageVersionLabel } = await import("./catalogPackageFormat");
    const syntheticVersionPath = ["", "Users", "secret", "path"].join("/");
    const overlongVersion = `desktop-local-v${"9".repeat(40)}`;
    for (const badVersion of [syntheticVersionPath, "sk-1234567890abcdef", "nomi-sentinel-secret-value", overlongVersion, "1-rc..."]) {
      expect(safePackageVersionLabel(badVersion)).toBe("[unsupported-version]");
      for (const res of [
        store2.importModelCatalogPackage({ version: badVersion, vendors: [] }),
        importRendererCatalogPackage({ version: badVersion, vendors: [] }),
      ]) {
        expect(res.errors.length).toBeGreaterThan(0);
        const joined = res.errors.join("\n");
        expect(joined).not.toContain(badVersion);
        expect(joined).not.toContain("secret");
        expect(joined).not.toContain("1234567890abcdef");
        expect(joined).toContain("[unsupported-version]");
      }
    }
    // Legitimate version tokens are preserved cleanly.
    for (const goodVersion of ["desktop-local-v2", "1.2.3-rc.1", "2.0.0-beta2"]) {
      expect(safePackageVersionLabel(goodVersion)).toBe(goodVersion);
      const res = store2.importModelCatalogPackage({ version: goodVersion, vendors: [] });
      expect(res.errors.join("\n")).toContain(goodVersion);
    }
  });

  it("preserves .v8.bak.json and .v11.bak.json original bytes across deferred migrations and subsequent .bak overwrites", async () => {
    // 1) Deferred v8 custom-config migration -> explicit upsertModelCatalogCustomCallConfig -> subsequent writes overwrite .bak -> .v8.bak.json retains exact v8 bytes.
    const v8Raw = JSON.stringify({
      version: 8,
      vendors: [vendor({ meta: { customConfig: { region: "cn-beijing", accessSecret: "legacy-v8-secret" } } }, "relay")],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    }, null, 2);
    fs.writeFileSync(catalogFile(), v8Raw, "utf8");
    const storeV8 = await import("./catalogStore");

    expect(storeV8.readCatalog().version).toBe(8);
    expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.v8.bak.json"))).toBe(false);

    storeV8.upsertModelCatalogCustomCallConfig("relay", [
      { key: "region", value: "cn-beijing", secret: false },
      { key: "accessSecret", value: "new-v8-secret", secret: true },
    ]);
    // Trigger forward migration to v13 + subsequent writes that rotate model-catalog.bak.json.
    expect(storeV8.readCatalog().version).toBe(CURRENT_CATALOG_VERSION);
    storeV8.upsertModelCatalogModel({ vendorKey: "relay", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true });
    storeV8.upsertModelCatalogModel({ vendorKey: "relay", modelKey: "m2", labelZh: "M2", kind: "text", enabled: true });

    const v8Snapshot = path.join(mockedUserDataRoot, "model-catalog.v8.bak.json");
    expect(fs.existsSync(v8Snapshot)).toBe(true);
    expect(fs.readFileSync(v8Snapshot, "utf8")).toBe(v8Raw);
    expect(fs.readFileSync(path.join(mockedUserDataRoot, "model-catalog.bak.json"), "utf8")).not.toBe(v8Raw);

    // 2) Deferred v11 network-config migration -> explicit upsertModelCatalogVendor -> subsequent writes overwrite .bak -> .v11.bak.json retains exact v11 bytes.
    vi.resetModules();
    fs.rmSync(mockedUserDataRoot, { recursive: true, force: true });
    fs.mkdirSync(mockedUserDataRoot, { recursive: true });
    const v11Raw = JSON.stringify({
      version: 11,
      vendors: [
        vendor({
          network: { proxyEnabled: true, proxyUrl: "http://u:legacy-v11-proxy@127.0.0.1:7897" },
          meta: { extraHeaders: { Authorization: "Bearer legacy-v11-token" } },
        }, "relay"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    }, null, 2);
    fs.writeFileSync(catalogFile(), v11Raw, "utf8");
    const storeV11 = await import("./catalogStore");

    expect(storeV11.readCatalog().version).toBe(11);
    expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.v11.bak.json"))).toBe(false);

    storeV11.upsertModelCatalogVendor({ ...vendor({}, "relay"), name: "Relay Updated" });
    expect(storeV11.readCatalog().version).toBe(CURRENT_CATALOG_VERSION);
    storeV11.upsertModelCatalogModel({ vendorKey: "relay", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true });
    storeV11.upsertModelCatalogModel({ vendorKey: "relay", modelKey: "m2", labelZh: "M2", kind: "text", enabled: true });

    const v11Snapshot = path.join(mockedUserDataRoot, "model-catalog.v11.bak.json");
    expect(fs.existsSync(v11Snapshot)).toBe(true);
    expect(fs.readFileSync(v11Snapshot, "utf8")).toBe(v11Raw);
    expect(fs.readFileSync(path.join(mockedUserDataRoot, "model-catalog.bak.json"), "utf8")).not.toBe(v11Raw);
  });

  it("reads v12 auto-migration and v13 missing-repair-flag catalogs with conflicting encrypted headers without crashing, while keeping disk untouched and refusing explicit writes", async () => {
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    const makeConflictedCatalog = (base: Record<string, unknown>) => ({
      ...base,
      vendors: [
        vendor({}, "healthy"),
        vendor({}, "conflicted"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {
        conflicted: {
          vendorKey: "conflicted",
          apiKey: "",
          enc: "plain",
          enabled: false,
          createdAt: timestamp,
          updatedAt: timestamp,
          networkConfig: {
            extraHeaders: {
              authorization: sealed("Bearer enc-one"),
              Authorization: sealed("Bearer enc-two"),
            },
          },
        },
      },
    });

    const cases = [
      { label: "v12 auto-migration", payload: makeConflictedCatalog({ version: 12 }) },
      { label: "v13 missing repair flags", payload: makeConflictedCatalog({ version: CURRENT_CATALOG_VERSION }) },
    ];

    for (const testCase of cases) {
      vi.resetModules();
      const rawDisk = JSON.stringify(testCase.payload, null, 2);
      fs.writeFileSync(catalogFile(), rawDisk, "utf8");
      const store = await import("./catalogStore");

      // Read paths & startup seed check must NOT crash and must return BOTH vendors safely.
      const catalog = store.readCatalog();
      expect(catalog.vendors.map((v) => v.key), testCase.label).toEqual(["healthy", "conflicted"]);
      const snapshot = store.getModelCatalogSnapshot();
      expect(snapshot.vendors.map((v) => v.key), testCase.label).toEqual(["healthy", "conflicted"]);
      expect(() => store.ensureBuiltinModelSeeds()).not.toThrow();

      // Disk bytes remain byte-for-byte unchanged and no backup/snapshot was written.
      expect(fs.readFileSync(catalogFile(), "utf8"), testCase.label).toBe(rawDisk);
      expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.bak.json"))).toBe(false);
      expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.v12.bak.json"))).toBe(false);
      expect(fs.existsSync(path.join(mockedUserDataRoot, "model-catalog.v13.bak.json"))).toBe(false);

      // Explicit writes MUST still fail closed with CATALOG_NETWORK_HEADER_CONFLICT and zero disk changes.
      expect(() =>
        store.upsertModelCatalogModel({ vendorKey: "healthy", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true }),
      ).toThrow(/CATALOG_NETWORK_HEADER_CONFLICT/);
      expect(fs.readFileSync(catalogFile(), "utf8"), testCase.label).toBe(rawDisk);
    }
  });

  it("rejects same-source conflicting case-variant headers, collapses identical variants, and fails closed regardless of encrypted key order", async () => {
    const sealed = (plain: string) => ({ enc: "safeStorage" as const, value: seal(plain).toString("base64") });
    writeCatalog({
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [vendor({}, "relay")],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const beforeRaw = fs.readFileSync(catalogFile(), "utf8");
    const store1 = await import("./catalogStore");

    // 1) Same-source conflicting values fail closed on both direct upsert and typed networkCredentials.set.
    expect(() =>
      store1.upsertModelCatalogVendor({
        ...vendor({}, "relay"),
        meta: { extraHeaders: { authorization: "first", Authorization: "second" } },
      }),
    ).toThrow(/CATALOG_NETWORK_HEADER_CONFLICT/);
    expect(() =>
      store1.mutateCatalog((tx) => {
        tx.upsertVendor({
          key: "relay",
          networkCredentials: { mode: "set", extraHeaders: { authorization: "first", Authorization: "second" } },
        });
      }),
    ).toThrow(/CATALOG_NETWORK_HEADER_CONFLICT/);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(beforeRaw);

    // 2) Same-source identical trimmed values collapse to one single key on disk and in projection.
    store1.upsertModelCatalogVendor({
      ...vendor({}, "relay"),
      meta: { extraHeaders: { authorization: " Bearer same ", Authorization: "Bearer same" } },
    });
    const saved = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
    expect(Object.keys(saved.apiKeysByVendor.relay.networkConfig.extraHeaders)).toHaveLength(1);
    const projected = store1.extractVendorExtraHeaders(store1.readCatalog().vendors[0]!)!;
    expect(Object.keys(projected)).toHaveLength(1);
    expect(Object.values(projected)).toEqual(["Bearer same"]);

    // 3) Swapped-order conflicting duplicate encrypted headers on disk refuse writes identically in both orders
    //    and collapse deterministically to one key in runtime projection.
    const orders: Array<Record<string, { enc: "safeStorage"; value: string }>> = [
      { authorization: sealed("Bearer v1"), Authorization: sealed("Bearer v2") },
      { Authorization: sealed("Bearer v2"), authorization: sealed("Bearer v1") },
    ];
    const projectedByOrder: Array<Record<string, string>> = [];
    for (const encryptedExtraHeaders of orders) {
      vi.resetModules();
      const diskObj = {
        version: CURRENT_CATALOG_VERSION,
        unverifiedUsableRecovered: true,
        modelDeclarationDefaultsApplied: true,
        vendors: [
          vendor({ meta: { extraHeaders: { Authorization: "Bearer v1" } } }, "relay"),
          vendor({}, "other"),
        ],
        models: [],
        mappings: [],
        apiKeysByVendor: {
          relay: {
            vendorKey: "relay",
            apiKey: "",
            enc: "plain",
            enabled: false,
            createdAt: timestamp,
            updatedAt: timestamp,
            networkConfig: { extraHeaders: encryptedExtraHeaders },
          },
        },
      };
      const rawDisk = JSON.stringify(diskObj, null, 2);
      fs.writeFileSync(catalogFile(), rawDisk, "utf8");
      const s = await import("./catalogStore");
      const proj = s.extractVendorExtraHeaders(s.readCatalog().vendors[0]!)!;
      expect(Object.keys(proj).filter((k) => k.toLowerCase() === "authorization")).toHaveLength(1);
      projectedByOrder.push(proj);
      expect(() =>
        s.upsertModelCatalogModel({ vendorKey: "other", modelKey: "m1", labelZh: "M1", kind: "text", enabled: true }),
      ).toThrow(/CATALOG_NETWORK_PLAINTEXT_LEAK_REFUSED|CATALOG_NETWORK_HEADER_CONFLICT/);
      expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawDisk);
    }
    expect(projectedByOrder[0]).toEqual(projectedByOrder[1]);
  });

  it("strips hostile-only legacy extraHeaders in projection and never throws in extractVendorExtraHeaders or buildProfileHttpRequest", async () => {
    writeCatalog({
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [
        vendor({ baseUrlHint: "https://relay.example.com", meta: { keepMe: true, extraHeaders: { X: { toString: 1 } } } }, "relay"),
      ],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    });
    const store = await import("./catalogStore");
    const { buildProfileHttpRequest } = await import("./profileHttpRequest");

    const projectedVendor = store.readCatalog().vendors[0]!;
    expect(projectedVendor.meta).toEqual({ keepMe: true });
    expect(store.getModelCatalogSnapshot().vendors[0]?.meta).toEqual({ keepMe: true });
    expect(store.extractVendorExtraHeaders(projectedVendor)).toBeUndefined();

    // Even if a raw hostile vendor object bypasses projection directly into extractVendorExtraHeaders / buildProfileHttpRequest, never throw.
    const rawHostileVendor: typeof projectedVendor = {
      ...projectedVendor,
      meta: { extraHeaders: { X: { toString: 1 } } },
    };
    expect(store.extractVendorExtraHeaders(rawHostileVendor)).toBeUndefined();
    expect(() =>
      buildProfileHttpRequest({
        vendor: rawHostileVendor,
        model: {
          modelKey: "m1",
          vendorKey: "relay",
          labelZh: "M1",
          kind: "image",
          enabled: true,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        apiKey: "sk-test",
        request: { kind: "text_to_image", prompt: "hi" },
        operation: { method: "POST", path: "/v1/images" },
      }),
    ).not.toThrow();
  });
});
