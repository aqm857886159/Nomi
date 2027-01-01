// 目录读缓存（2026-09-25 画布跟手）：盘上字节没变就不再重新解析、解密；
// 但缓存不许改变任何可见行为——调用方就地改返回值、别处改了文件、钥匙串先锁后开，三种情形都要和无缓存时一样。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const keychain = vi.hoisted(() => ({ unlocked: true, decrypts: 0, blocked: [] as string[] }));

const getAllWindows = vi.hoisted(() => vi.fn().mockReturnValue([]));

vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() },
  BrowserWindow: { getAllWindows },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => {
      keychain.decrypts += 1;
      if (!keychain.unlocked || keychain.blocked.includes(value.toString())) throw new Error("keychain locked");
      return value.toString();
    },
  },
}));

let root = "";
const catalogFile = (): string => path.join(root, "model-catalog.json");

async function seededStore() {
  const store = await import("./catalogStore");
  store.upsertModelCatalogVendor({ key: "acme", name: "Acme" });
  store.upsertModelCatalogVendorApiKey("acme", { apiKey: "sk-test-acme" });
  return store;
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-catalog-cache-"));
  vi.stubEnv("NOMI_SETTINGS_DIR", root);
  keychain.unlocked = true;
  keychain.blocked = [];
  keychain.decrypts = 0;
  vi.resetModules();
});

afterEach(() => {
  vi.stubEnv("NOMI_SETTINGS_DIR", undefined);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("catalog read cache", () => {
  it("does not decrypt again while the file bytes are unchanged", async () => {
    const store = await seededStore();
    expect(store.readCatalog().vendors[0]?.hasApiKey).toBe(true);
    const decryptsAfterFirstRead = keychain.decrypts;

    store.readCatalog();
    store.readCatalog();

    expect(keychain.decrypts).toBe(decryptsAfterFirstRead);
  });

  it("hands out copies, so a caller mutating its result cannot leak into the next read", async () => {
    const store = await seededStore();
    store.readCatalog(); // 填缓存
    const hit = store.readCatalog(); // 命中缓存的那一份
    hit.vendors[0]!.name = "mutated in place";

    expect(store.readCatalog().vendors[0]?.name).toBe("Acme");
  });

  it("read-only lists share the frozen cache, so mutating one throws instead of corrupting later reads", async () => {
    const store = await import("./catalogStore");
    store.ensureBuiltinModelSeeds();
    store.listModelCatalogMappings(); // 填缓存
    const [first] = store.listModelCatalogMappings();
    expect(first).toBeDefined();

    expect(() => {
      (first as { enabled?: boolean }).enabled = !first!.enabled;
    }).toThrow(TypeError);
    expect(store.readCatalog().mappings[0]?.enabled).toBe(first!.enabled);
  });

  it("sees a change written to the file by anyone else", async () => {
    const store = await seededStore();
    store.readCatalog();
    const onDisk = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
    onDisk.vendors[0].name = "Edited elsewhere";
    fs.writeFileSync(catalogFile(), JSON.stringify(onDisk), "utf8");

    expect(store.readCatalog().vendors[0]?.name).toBe("Edited elsewhere");
  });

  it("never caches a locked keychain: unlocking shows the key on the next read", async () => {
    const store = await seededStore();
    keychain.unlocked = false;
    // 换一份字节，确保这次读不是命中解锁时留下的缓存。
    const onDisk = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
    onDisk.vendors[0].name = "Acme (locked read)";
    fs.writeFileSync(catalogFile(), JSON.stringify(onDisk), "utf8");
    expect(store.readCatalog().vendors[0]?.hasApiKey).toBe(false);

    keychain.unlocked = true;

    expect(store.readCatalog().vendors[0]?.hasApiKey).toBe(true);
  });

  it("projects persisted material as a saved key even while disabled; a legacy pending mark is not projected", async () => {
    const store = await seededStore();
    const onDisk = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
    onDisk.vendors[0].enabled = false;
    onDisk.apiKeysByVendor.acme.enabled = false;
    onDisk.apiKeysByVendor.acme.verificationPending = true;
    fs.writeFileSync(catalogFile(), JSON.stringify(onDisk), "utf8");

    expect(store.readCatalog().vendors[0]).toMatchObject({
      enabled: false,
      hasApiKey: false,
      credentialMaterialSaved: true,
    });
    expect(store.readCatalog().vendors[0]).not.toHaveProperty("credentialVerificationPending");
  });
});

it("只复查启用的即梦，外部退出后切回窗口须撤下之前已确认的连接", async () => {
  const cli = await import("./dreaminaCli");
  const installed = vi.spyOn(cli, "isDreaminaInstalled").mockReturnValue(true);
  const run = vi.spyOn(cli, "runDreaminaCli").mockResolvedValue({
    code: 0, stdout: JSON.stringify({ total_credit: 1, user_id: 7 }), stderr: "",
  });
  try {
    const store = await import("./catalogStore");
    const { installCatalogBroadcaster } = await import("./catalogBroadcast");
    const refresh = installCatalogBroadcaster();
    store.upsertModelCatalogVendor({ key: "dreamina", name: "Dreamina", enabled: false });
    await refresh();
    expect(run).not.toHaveBeenCalled();
    store.upsertModelCatalogVendor({ key: "dreamina", name: "Dreamina", enabled: true });
    await refresh();
    expect(run).toHaveBeenCalledWith(["user_credit"], expect.anything());
    expect(store.getModelCatalogSnapshot().vendors.find(v => v.key === "dreamina")?.connectionStatus).toBe("ready");
    run.mockResolvedValueOnce({ code: 1, stdout: "", stderr: "please login" });
    await refresh();
    expect(run).toHaveBeenCalledTimes(2);
    expect(store.getModelCatalogSnapshot().vendors.find(v => v.key === "dreamina")?.connectionStatus).toBe("unreachable");
  } finally {
    run.mockRestore();
    installed.mockRestore();
  }
});

it("publishes only successful changes and tolerates a windowless writer", async () => {
  const store = await import("./catalogStore");
  store.upsertModelCatalogVendor({ key: "relay", name: "Relay" });
  const { installCatalogBroadcaster } = await import("./catalogBroadcast");
  const broadcast = vi.fn();
  const secondWindow = vi.fn();
  const skipped = vi.fn();
  getAllWindows.mockReturnValue([
    { isDestroyed: () => true, webContents: { isDestroyed: () => false, send: skipped } },
    { isDestroyed: () => false, webContents: { isDestroyed: () => true, send: skipped } },
    { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: broadcast } },
    { isDestroyed: () => false, webContents: { isDestroyed: () => false, send: secondWindow } },
  ]);
  installCatalogBroadcaster();
  expect(() => store.mutateCatalog((tx) => {
    tx.deleteVendor("relay");
    throw new Error("abort");
  })).toThrow("abort");
  store.mutateCatalog(() => {});
  expect(store.listModelCatalogVendors().map((vendor) => vendor.key)).toContain("relay");
  expect(broadcast).not.toHaveBeenCalled();
  store.upsertModelCatalogVendorApiKey("relay", { apiKey: "sk-test-relay-secret-9999" });
  expect(store.listModelCatalogVendors()[0]?.hasApiKey).toBe(true);
  expect(broadcast).toHaveBeenCalledTimes(1);
  const firstPush = broadcast.mock.calls[0];
  expect(firstPush?.[0]).toBe("nomi:model-catalog:changed");
  expect(firstPush?.[1]).toMatchObject({
    revision: expect.any(Number),
    vendors: [expect.objectContaining({ key: "relay", hasApiKey: true })],
  });
  expect(JSON.stringify(firstPush?.[1])).not.toContain("sk-test-relay-secret-9999");
  const firstRev = (firstPush?.[1] as { revision: number }).revision;
  broadcast.mockClear();
  store.clearModelCatalogVendorApiKey("relay");
  expect(store.listModelCatalogVendors()[0]?.hasApiKey).toBe(false);
  expect(broadcast).toHaveBeenCalledTimes(1);
  const secondPush = broadcast.mock.calls[0];
  expect(secondPush?.[0]).toBe("nomi:model-catalog:changed");
  const secondRev = (secondPush?.[1] as { revision: number }).revision;
  expect(secondRev).toBeGreaterThan(firstRev);
  broadcast.mockClear();
  store.mutateCatalog((tx) => tx.deleteVendor("relay"));
  expect(store.listModelCatalogVendors()).toEqual([]);
  expect(skipped).not.toHaveBeenCalled();
  expect(secondWindow).toHaveBeenCalledTimes(3);
  expect(secondWindow.mock.calls.map((call) => call[0])).toEqual([
    "nomi:model-catalog:changed",
    "nomi:model-catalog:changed",
    "nomi:model-catalog:changed",
  ]);
  expect(broadcast).toHaveBeenCalledTimes(1);
  const thirdRev = (broadcast.mock.calls[0]?.[1] as { revision: number }).revision;
  expect(thirdRev).toBeGreaterThan(secondRev);
});

it("takes one byte observation per snapshot, without cloning the catalog or reprobing healthy keys", async () => {
  const store = await import("./catalogStore");
  store.ensureBuiltinModelSeeds();
  store.upsertModelCatalogVendorApiKey("apimart", { apiKey: "sk-fixture" });
  const before = store.__catalogReadStatsForTests();
  const first = store.getModelCatalogSnapshot();
  const decrypts = keychain.decrypts;
  const second = store.getModelCatalogSnapshot();
  const after = store.__catalogReadStatsForTests();
  expect(first.models.length).toBeGreaterThan(0);
  expect(second).toEqual(first);
  expect(second.vendors.find((v) => v.key === "apimart")?.hasApiKey).toBe(true);
  expect(after.byteReads - before.byteReads).toBe(2);
  expect(after.parses - before.parses).toBe(1);
  expect(after.clones - before.clones).toBe(0);
  expect(keychain.decrypts).toBe(decrypts);
  first.models[0]!.labelZh = "changed";
  expect(second.models[0]!.labelZh).not.toBe("changed");
});

it("positive control: increments byteReads, parses, and clones when readCatalog clones state or file bytes change", async () => {
  const store = await import("./catalogStore");
  store.ensureBuiltinModelSeeds();
  store.getModelCatalogSnapshot();
  const beforeClone = store.__catalogReadStatsForTests();
  store.readCatalog();
  const afterClone = store.__catalogReadStatsForTests();
  expect(afterClone.byteReads - beforeClone.byteReads).toBe(1);
  expect(afterClone.parses - beforeClone.parses).toBe(0);
  expect(afterClone.clones - beforeClone.clones).toBe(1);

  const onDisk = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
  onDisk.vendors[0].name = `${onDisk.vendors[0].name} edited`;
  fs.writeFileSync(catalogFile(), JSON.stringify(onDisk), "utf8");
  store.getModelCatalogSnapshot();
  const afterMiss = store.__catalogReadStatsForTests();
  expect(afterMiss.byteReads - afterClone.byteReads).toBe(1);
  expect(afterMiss.parses - afterClone.parses).toBe(1);
});

it("retries only failed ciphertexts, including a locked header, across edits and unlock", async () => {
  const store = await seededStore();
  const onDisk = JSON.parse(fs.readFileSync(catalogFile(), "utf8"));
  const secret = (text: string) => ({ enc: "safeStorage", value: Buffer.from(text).toString("base64") });
  onDisk.vendors.push({ ...onDisk.vendors[0], key: "locked" });
  onDisk.apiKeysByVendor.locked = { ...onDisk.apiKeysByVendor.acme, vendorKey: "locked", apiKey: secret("locked").value };
  onDisk.apiKeysByVendor.acme.networkConfig = {
    proxyUrl: secret("https://proxy.test"), extraHeaders: { X: secret("healthy"), Y: secret("locked-header") },
  };
  const save = () => fs.writeFileSync(catalogFile(), JSON.stringify(onDisk));
  save();
  keychain.blocked = ["locked", "locked-header"];
  const first = store.readCatalog();
  expect(first.vendors[1]?.hasApiKey).toBe(false);
  expect(store.extractVendorExtraHeaders(first.vendors[0]!)).toEqual({ X: "healthy" });
  onDisk.vendors[0].name = "edited";
  save();
  keychain.decrypts = 0;
  expect(store.readCatalog().vendors[0]).toMatchObject({ name: "edited", network: { proxyUrl: "https://proxy.test" } });
  expect(keychain.decrypts).toBe(2);
  keychain.blocked = ["locked-header"];
  expect(store.readCatalog().vendors[1]?.hasApiKey).toBe(true);
  keychain.blocked = [];
  expect(store.extractVendorExtraHeaders(store.readCatalog().vendors[0]!)).toEqual({ X: "healthy", Y: "locked-header" });
  const decrypted = keychain.decrypts;
  onDisk.apiKeysByVendor.acme.enabled = false;
  save();
  expect(store.readCatalog().vendors[0]?.hasApiKey).toBe(false);
  expect(keychain.decrypts).toBe(decrypted);
});
