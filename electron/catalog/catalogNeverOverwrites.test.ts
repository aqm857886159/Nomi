// 「模型目录不许被静默弄丢」的行为测试（批次 E，2026-09-21）。
//
// 复现的是用户报的那次事故：装了 0.21、再装回旧版 → 设置页空白、「所有模型配置都没了」。
// 根因两条（scratchpad `rootcause-config-loss-on-reinstall.md`）：
//   · 读失败（解析错 / 文件被锁）→ `readCatalog()` 把空目录原子写回覆盖用户文件；
//   · 盘上版本比应用新 → 只读 IPC 顺带的写被拒 → 抛错 → 渲染层裸 catch 置空。
// 这里全部用真实文件系统跑，断言「原始字节逐字节不变」——被覆盖过的文件也还在，只看存在与否证不了事。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() },
  safeStorage: { isEncryptionAvailable: () => false },
}));

let root = "";
const catalogFile = (): string => path.join(root, "model-catalog.json");
const siblings = (pattern: RegExp): string[] => fs.readdirSync(root).filter((name) => pattern.test(name));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-catalog-loss-"));
  vi.stubEnv("NOMI_SETTINGS_DIR", root);
  vi.resetModules();
});

afterEach(() => {
  vi.stubEnv("NOMI_SETTINGS_DIR", undefined);
  fs.rmSync(root, { recursive: true, force: true });
});

describe("a catalog that cannot be read is never overwritten", () => {
  it("keeps a corrupt catalog byte for byte, writes nothing back, and says why", async () => {
    const original = '{"version":13,"vendors":[{"key":"higgsfield"}],"models":[  // 半个文件';
    fs.writeFileSync(catalogFile(), original, "utf8");
    const store = await import("./catalogStore");

    expect(store.readCatalog().vendors).toEqual([]); // 本次以空态运行

    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(original);
    store.ensureBuiltinModelSeeds();
    expect(fs.existsSync(catalogFile())).toBe(false);
    const kept = siblings(/^model-catalog\.broken-.*\.json$/);
    expect(kept).toHaveLength(1);
    expect(fs.readFileSync(path.join(root, kept[0]), "utf8")).toBe(original);

    const status = (await import("./catalogFileAccess")).modelCatalogReadOnlyStatus();
    expect(status?.reason).toBe("unreadable_file");
    expect(status && "quarantinedPath" in status ? status.quarantinedPath : null).toBe(path.join(root, kept[0]));
  });

  it("refuses to write over a catalog it could not open, and does not move it", async () => {
    // 目录顶替文件 = 可移植的 EISDIR，对应 Windows 上杀软/索引器持锁的 EPERM/EBUSY。
    fs.mkdirSync(catalogFile());
    const store = await import("./catalogStore");

    expect(store.readCatalog().models).toEqual([]);
    expect(siblings(/broken/)).toEqual([]);
    expect(fs.statSync(catalogFile()).isDirectory()).toBe(true);
    expect(() => store.upsertModelCatalogVendor({ key: "mine", name: "Mine" })).toThrow(/CATALOG_UNREADABLE_READ_ONLY/);
    expect(() => store.ensureBuiltinModelSeeds()).not.toThrow(); // 只读 IPC 不许因为写不进去就炸
  });
});

describe("a catalog written by a newer app stays readable and untouched", () => {
  it("reads it, reports read-only with both versions, reseeds nothing, and changes no byte", async () => {
    const { CURRENT_CATALOG_VERSION } = await import("./types");
    const future = {
      version: CURRENT_CATALOG_VERSION + 4,
      vendors: [{ key: "higgsfield", name: "Higgsfield", authType: "bearer", enabled: true, createdAt: "a", updatedAt: "a" }],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
      somethingOnlyTheNewAppKnows: true,
    };
    const bytes = `${JSON.stringify(future, null, 2)}\n`;
    fs.writeFileSync(catalogFile(), bytes, "utf8");
    const store = await import("./catalogStore");

    // 用户的配置读得出来——不是空的。这正是事故里「配置没了」其实没丢的那一半。
    expect(store.listModelCatalogVendors().map((vendor) => vendor.key)).toEqual(["higgsfield"]);

    store.ensureBuiltinModelSeeds();
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(bytes);

    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()).toEqual({
      reason: "newer_on_disk",
      diskVersion: CURRENT_CATALOG_VERSION + 4,
      appVersion: CURRENT_CATALOG_VERSION,
    });
    expect(() => store.upsertModelCatalogVendor({ key: "mine", name: "Mine" })).toThrow(/read-only/);
  });
});

describe("a forward migration leaves the pre-migration file behind", () => {
  it("snapshots model-catalog.v<old>.bak.json with the exact bytes the old app can still read", async () => {
    const { CURRENT_CATALOG_VERSION } = await import("./types");
    const legacy = {
      version: CURRENT_CATALOG_VERSION - 1,
      vendors: [{ key: "mine", name: "Mine", authType: "bearer", enabled: true, createdAt: "a", updatedAt: "a" }],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    };
    const bytes = `${JSON.stringify(legacy, null, 2)}\n`;
    fs.writeFileSync(catalogFile(), bytes, "utf8");
    const store = await import("./catalogStore");

    store.readCatalog();
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(bytes);
    store.ensureBuiltinModelSeeds();

    const snapshot = path.join(root, `model-catalog.v${CURRENT_CATALOG_VERSION - 1}.bak.json`);
    expect(fs.existsSync(snapshot)).toBe(true);
    expect(fs.readFileSync(snapshot, "utf8")).toBe(bytes);
    expect(JSON.parse(fs.readFileSync(snapshot, "utf8")).vendors[0].key).toBe("mine");
  });
});

describe("invalid catalog schemas fail closed in place without quarantine or overwrite", () => {
  const invalidPayloads: Array<[string, unknown]> = [
    ["missing version", { vendors: [], models: [], mappings: [], apiKeysByVendor: {} }],
    ["version 0", { version: 0, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }],
    ["negative version", { version: -2, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }],
    ["decimal version", { version: 13.5, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }],
    ["string version", { version: "13", vendors: [], models: [], mappings: [], apiKeysByVendor: {} }],
    ["root null", null],
    ["root array", []],
    ["vendors not array", { version: 13, vendors: {}, models: [], mappings: [], apiKeysByVendor: {} }],
    ["vendors contains null", { version: 13, vendors: [null], models: [], mappings: [], apiKeysByVendor: {} }],
    ["models contains empty object", { version: 13, vendors: [], models: [{}], mappings: [], apiKeysByVendor: {} }],
    ["mappings contains null", { version: 13, vendors: [], models: [], mappings: [null], apiKeysByVendor: {} }],
    ["v13 mapping missing create", { version: 13, vendors: [], models: [], mappings: [{ vendorKey: "acme" }], apiKeysByVendor: {} }],
    ["v13 missing apiKeysByVendor", { version: 13, vendors: [], models: [], mappings: [] }],
    ["apiKeysByVendor contains null", { version: 13, vendors: [], models: [], mappings: [], apiKeysByVendor: { acme: null } }],
  ];

  it.each(invalidPayloads)(
    "preserves raw bytes in place across consecutive reads, seeding, and writes for %s",
    async (_label, payload) => {
      const rawBytes = `${JSON.stringify(payload, null, 2)}\n`;
      fs.writeFileSync(catalogFile(), rawBytes, "utf8");
      const store = await import("./catalogStore");
      const broadcast = vi.fn();
      store.registerCatalogBroadcaster(broadcast);

      // Consecutive two reads: empty runtime fallback, zero quarantine, bytes unchanged.
      expect(store.readCatalog().vendors).toEqual([]);
      expect(store.readCatalog().vendors).toEqual([]);
      expect(siblings(/\.broken-/)).toEqual([]);
      expect(siblings(/\.bak\.json$/)).toEqual([]);
      expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawBytes);

      // Read-only status reports invalid_schema (not misleading unreadable_file / locked).
      const status = (await import("./catalogFileAccess")).modelCatalogReadOnlyStatus();
      expect(status?.reason).toBe("invalid_schema");
      expect(store.getModelCatalogHealth().readOnly?.reason).toBe("invalid_schema");
      expect(store.getModelCatalogSnapshot().health.readOnly?.reason).toBe("invalid_schema");

      // Seeding skips quietly without touching bytes.
      expect(() => store.ensureBuiltinModelSeeds()).not.toThrow();
      expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawBytes);

      // Any write is refused fail-closed, leaves raw bytes untouched, creates no .bak, and broadcasts nothing.
      expect(() => store.upsertModelCatalogVendor({ key: "mine", name: "Mine" })).toThrow(/CATALOG_INVALID_SCHEMA_READ_ONLY/);
      expect(() => store.mutateCatalog((tx) => tx.upsertVendor({ key: "mine", name: "Mine" }))).toThrow(/CATALOG_INVALID_SCHEMA_READ_ONLY/);
      expect(fs.readFileSync(catalogFile(), "utf8")).toBe(rawBytes);
      expect(siblings(/\.broken-/)).toEqual([]);
      expect(siblings(/\.bak\.json$/)).toEqual([]);
      expect(broadcast).not.toHaveBeenCalled();
    },
  );

  it("recovers automatically after an invalid_schema file is externally repaired on disk", async () => {
    const brokenSchema = JSON.stringify({ version: 0, vendors: [null], models: [], mappings: [] });
    fs.writeFileSync(catalogFile(), brokenSchema, "utf8");
    const store = await import("./catalogStore");
    const { CURRENT_CATALOG_VERSION } = await import("./types");

    expect(store.readCatalog().vendors).toEqual([]);
    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()?.reason).toBe("invalid_schema");
    expect(() => store.upsertModelCatalogVendor({ key: "mine", name: "Mine" })).toThrow(/CATALOG_INVALID_SCHEMA_READ_ONLY/);

    // External repair replaces the file with a valid catalog.
    const repaired = {
      version: CURRENT_CATALOG_VERSION,
      unverifiedUsableRecovered: true,
      modelDeclarationDefaultsApplied: true,
      vendors: [{ key: "restored", name: "Restored", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [],
      apiKeysByVendor: {},
    };
    fs.writeFileSync(catalogFile(), JSON.stringify(repaired, null, 2), "utf8");

    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()).toBeNull();
    expect(store.readCatalog().vendors.map((v) => v.key)).toEqual(["restored"]);
    expect(() => store.upsertModelCatalogVendor({ key: "added", name: "Added" })).not.toThrow();
    expect(store.readCatalog().vendors.map((v) => v.key).sort()).toEqual(["added", "restored"]);
  });

  it("keeps a quarantined corrupt_json catalog from being overwritten on a second read", async () => {
    const original = '{"version":13,"vendors":[broken';
    fs.writeFileSync(catalogFile(), original, "utf8");
    const store = await import("./catalogStore");

    store.ensureBuiltinModelSeeds();
    expect(store.readCatalog().vendors).toEqual([]);
    expect(store.readCatalog().vendors).toEqual([]);
    expect(fs.existsSync(catalogFile())).toBe(false);
    const kept = siblings(/^model-catalog\.broken-.*\.json$/);
    expect(kept).toHaveLength(1);
    expect(fs.readFileSync(path.join(root, kept[0]), "utf8")).toBe(original);
    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()?.reason).toBe("unreadable_file");
    expect(() => store.ensureBuiltinModelSeeds()).not.toThrow();
    expect(fs.existsSync(catalogFile())).toBe(false);
  });

  it("handles an incompatible future catalog skeleton without crashing, quarantining, or writing", async () => {
    const { CURRENT_CATALOG_VERSION } = await import("./types");
    const futureIncompatible = {
      version: CURRENT_CATALOG_VERSION + 10,
      vendors: { byId: { v1: { title: "v23 layout" } } },
      models: [null],
      mappings: "graph-v23",
    };
    const bytes = `${JSON.stringify(futureIncompatible, null, 2)}\n`;
    fs.writeFileSync(catalogFile(), bytes, "utf8");
    const store = await import("./catalogStore");

    expect(() => store.readCatalog()).not.toThrow();
    expect(store.readCatalog().vendors).toEqual([]);
    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()).toEqual({
      reason: "newer_on_disk",
      diskVersion: CURRENT_CATALOG_VERSION + 10,
      appVersion: CURRENT_CATALOG_VERSION,
    });
    expect(() => store.ensureBuiltinModelSeeds()).not.toThrow();
    expect(() => store.upsertModelCatalogVendor({ key: "mine", name: "Mine" })).toThrow(/read-only/i);
    expect(siblings(/\.broken-/)).toEqual([]);
    expect(siblings(/\.bak\.json$/)).toEqual([]);
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(bytes);
  });

  it("normalizes omitted apiKeysByVendor on valid legacy v1 catalogs and migrates forward", async () => {
    const { CURRENT_CATALOG_VERSION } = await import("./types");
    const legacyV1 = {
      version: 1,
      vendors: [{ key: "legacy", name: "Legacy", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [],
    };
    fs.writeFileSync(catalogFile(), JSON.stringify(legacyV1), "utf8");
    const store = await import("./catalogStore");

    const loaded = store.readCatalog();
    expect(loaded.version).toBe(CURRENT_CATALOG_VERSION);
    expect(loaded.vendors.map((v) => v.key)).toEqual(["legacy"]);
    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()).toBeNull();
  });

  it("fails closed in migrateCatalogForward when version is invalid instead of returning defaults", async () => {
    const { migrateCatalogForward } = await import("./catalogMigrations");
    const write = vi.fn((s) => s);

    expect(() => migrateCatalogForward({ version: 0, vendors: [], models: [], mappings: [], apiKeysByVendor: {} } as never, write)).toThrow(/invalid version/i);
    expect(() => migrateCatalogForward({ vendors: [], models: [], mappings: [], apiKeysByVendor: {} } as never, write)).toThrow(/invalid version/i);
    expect(() => migrateCatalogForward({ version: 2.5, vendors: [], models: [], mappings: [], apiKeysByVendor: {} } as never, write)).toThrow(/invalid version/i);
    expect(write).not.toHaveBeenCalled();
  });

  it("preserves valid v2 standalone create and requestProfile mappings during migration and rejects empty v2 requestMapping as invalid_schema", async () => {
    const { CURRENT_CATALOG_VERSION } = await import("./types");

    // 1) v2 standalone create: preserved 1 -> 1 across migration.
    fs.writeFileSync(catalogFile(), JSON.stringify({
      version: 2,
      vendors: [{ key: "v2a", name: "V2A", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [{ id: "m-create", vendorKey: "v2a", taskKind: "chat", name: "Chat", enabled: true, create: { method: "POST", path: "/v2/chat" } }],
      apiKeysByVendor: {},
    }), "utf8");
    const store1 = await import("./catalogStore");
    const migrated1 = store1.readCatalog();
    expect(migrated1.version).toBe(CURRENT_CATALOG_VERSION);
    expect(migrated1.mappings).toHaveLength(1);
    expect(migrated1.mappings[0]?.create.path).toBe("/v2/chat");

    // 2) v2 requestProfile: preserved 1 -> 1 across migration.
    vi.resetModules();
    fs.writeFileSync(catalogFile(), JSON.stringify({
      version: 2,
      vendors: [{ key: "v2b", name: "V2B", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [{ id: "m-profile", vendorKey: "v2b", taskKind: "text_to_image", name: "Img", enabled: true, requestProfile: { method: "POST", path: "/v2/img" } }],
      apiKeysByVendor: {},
    }), "utf8");
    const store2 = await import("./catalogStore");
    const migrated2 = store2.readCatalog();
    expect(migrated2.version).toBe(CURRENT_CATALOG_VERSION);
    expect(migrated2.mappings).toHaveLength(1);
    expect(migrated2.mappings[0]?.create.path).toBe("/v2/img");

    // 3) v2 empty requestMapping: rejected as invalid_schema in place (never silently dropped 1 -> 0).
    vi.resetModules();
    const emptyV2Bytes = JSON.stringify({
      version: 2,
      vendors: [{ key: "v2c", name: "V2C", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [{ id: "m-empty", vendorKey: "v2c", taskKind: "chat", requestMapping: {} }],
      apiKeysByVendor: {},
    }, null, 2);
    fs.writeFileSync(catalogFile(), emptyV2Bytes, "utf8");
    const store3 = await import("./catalogStore");
    expect(store3.readCatalog().mappings).toEqual([]);
    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()?.reason).toBe("invalid_schema");
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(emptyV2Bytes);
    expect(siblings(/\.broken-/)).toEqual([]);
  });

  it("classifies newer catalogs with null mapping.create as incompatible_projection without crashing", async () => {
    const { CURRENT_CATALOG_VERSION } = await import("./types");
    const { validateCatalogDiskShape } = await import("./catalogFileAccess");
    const futureNullCreate = {
      version: CURRENT_CATALOG_VERSION + 5,
      vendors: [{ key: "v99", name: "V99", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [{ id: "m99", vendorKey: "v99", taskKind: "chat", create: null }],
      apiKeysByVendor: {},
    };
    expect(validateCatalogDiskShape(futureNullCreate)).toEqual({
      kind: "newer",
      version: CURRENT_CATALOG_VERSION + 5,
      compatibility: "incompatible_projection",
    });

    const bytes = JSON.stringify(futureNullCreate, null, 2);
    fs.writeFileSync(catalogFile(), bytes, "utf8");
    const store = await import("./catalogStore");
    expect(() => store.readCatalog()).not.toThrow();
    expect(() => store.getModelCatalogSnapshot()).not.toThrow();
    expect(store.readCatalog().mappings).toEqual([]);
    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()?.reason).toBe("newer_on_disk");
    expect(fs.readFileSync(catalogFile(), "utf8")).toBe(bytes);
  });

  it("handles hostile version objects without throwing and never leaks raw secret version strings in diagnostics", async () => {
    const { validateCatalogDiskShape } = await import("./catalogFileAccess");
    const hostileObj = { version: { toString: 123 }, vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
    expect(validateCatalogDiskShape(hostileObj)).toEqual({
      kind: "invalid_schema",
      detail: "catalog version must be a positive integer (got object)",
    });

    const secretVersion = { version: "Bearer sk-version-secret-999999", vendors: [], models: [], mappings: [], apiKeysByVendor: {} };
    const verdict = validateCatalogDiskShape(secretVersion);
    expect(verdict.kind).toBe("invalid_schema");
    if (verdict.kind === "invalid_schema") {
      expect(verdict.detail).not.toContain("sk-version-secret-999999");
      expect(verdict.detail).toContain("got string");
    }
  });

  it("clears stale readFailures when an invalid_schema catalog is externally deleted", async () => {
    fs.writeFileSync(catalogFile(), JSON.stringify({ version: 0, vendors: [], models: [], mappings: [] }), "utf8");
    const store = await import("./catalogStore");

    expect(store.readCatalog().vendors).toEqual([]);
    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()?.reason).toBe("invalid_schema");
    expect(() => store.upsertModelCatalogVendor({ key: "x", name: "X" })).toThrow(/CATALOG_INVALID_SCHEMA_READ_ONLY/);

    // External deletion removes the broken file completely (no quarantine notice exists).
    fs.rmSync(catalogFile(), { force: true });

    expect((await import("./catalogFileAccess")).modelCatalogReadOnlyStatus()).toBeNull();
    expect(() => store.readCatalog()).not.toThrow();
    expect(() => store.upsertModelCatalogVendor({ key: "fresh", name: "Fresh" })).not.toThrow();
    expect(store.readCatalog().vendors.map((v) => v.key)).toEqual(["fresh"]);
  });

  it("preserves both create and query and byte-identical statusMapping regardless of v2 row order ([create, query] vs [query, create])", async () => {
    const { resolveTaskStatus } = await import("../tasks/responseParsing");
    const createRow = {
      id: "m-job-create",
      vendorKey: "v2ord",
      taskKind: "text_to_image",
      name: "Image (create)",
      enabled: true,
      requestMapping: { method: "POST", path: "/jobs" },
      statusMapping: { succeeded: ["create_ok"], failed: ["create_err"] },
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    const queryRow = {
      id: "m-job-query",
      vendorKey: "v2ord",
      taskKind: "text_to_image",
      name: "Image (query)",
      enabled: false,
      requestMapping: { method: "GET", path: "/status" },
      statusMapping: { succeeded: ["poll_ok"], running: ["poll_run"] },
      createdAt: "2026-01-02T00:00:00.000Z",
    };
    const makeV2 = (mappings: unknown[]) => ({
      version: 2,
      vendors: [{ key: "v2ord", name: "V2Ord", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings,
      apiKeysByVendor: {},
    });

    // Order A: [create, query]
    fs.writeFileSync(catalogFile(), JSON.stringify(makeV2([createRow, queryRow])), "utf8");
    const storeA = await import("./catalogStore");
    const migratedA = storeA.readCatalog();
    expect(migratedA.mappings).toHaveLength(1);
    expect(migratedA.mappings[0]).toMatchObject({
      id: "m-job-create",
      enabled: true,
      create: { method: "POST", path: "/jobs" },
      query: { method: "GET", path: "/status" },
    });

    // Order B: [query, create] -> must produce identical create + query + metadata + byte-identical statusMapping!
    vi.resetModules();
    fs.writeFileSync(catalogFile(), JSON.stringify(makeV2([queryRow, createRow])), "utf8");
    const storeB = await import("./catalogStore");
    const migratedB = storeB.readCatalog();
    expect(migratedB.mappings).toHaveLength(1);
    expect(migratedB.mappings[0]).toMatchObject({
      id: "m-job-create",
      enabled: true,
      create: { method: "POST", path: "/jobs" },
      query: { method: "GET", path: "/status" },
    });
    expect(JSON.stringify(migratedA.mappings[0]?.statusMapping)).toBe(JSON.stringify(migratedB.mappings[0]?.statusMapping));
    expect(migratedA.mappings[0]?.statusMapping).toEqual({
      failed: ["create_err"],
      running: ["poll_run"],
      succeeded: ["poll_ok", "create_ok"],
    });
    expect(resolveTaskStatus({ status: "poll_ok" }, null, migratedB.mappings[0]?.statusMapping, []).status).toBe("succeeded");
    expect(resolveTaskStatus({ status: "create_ok" }, null, migratedB.mappings[0]?.statusMapping, []).status).toBe("succeeded");

    // Order C: standalone query-only row -> preserved without silent drop.
    vi.resetModules();
    fs.writeFileSync(catalogFile(), JSON.stringify(makeV2([queryRow])), "utf8");
    const storeC = await import("./catalogStore");
    const migratedC = storeC.readCatalog();
    expect(migratedC.mappings).toHaveLength(1);
    expect(migratedC.mappings[0]?.query).toEqual({ method: "GET", path: "/status" });
  });

  it("handles hostile non-string mapping.name without throwing and redacts path-like apiKeysByVendor keys in validation details", async () => {
    const { validateCatalogDiskShape } = await import("./catalogFileAccess");

    // 1) Hostile `name: { toString: 1 }` on a v2 mapping must not throw during validation or migration.
    const hostileNameV2 = {
      version: 2,
      vendors: [{ key: "v2h", name: "V2H", authType: "bearer", enabled: true, createdAt: "t", updatedAt: "t" }],
      models: [],
      mappings: [{ id: "m-h", vendorKey: "v2h", taskKind: "chat", name: { toString: 1 }, requestMapping: { method: "POST", path: "/chat" } }],
      apiKeysByVendor: {},
    };
    expect(() => validateCatalogDiskShape(hostileNameV2)).not.toThrow();
    expect(validateCatalogDiskShape(hostileNameV2).kind).toBe("ok");
    fs.writeFileSync(catalogFile(), JSON.stringify(hostileNameV2), "utf8");
    const store = await import("./catalogStore");
    expect(() => store.readCatalog()).not.toThrow();
    expect(store.readCatalog().mappings).toHaveLength(1);

    // 2) Path-like key inside apiKeysByVendor must be redacted in invalid_schema detail.
    const syntheticPathKey = ["", "var", "secret", "alice", "keys.json"].join("/");
    const verdict = validateCatalogDiskShape({
      version: 13,
      vendors: [],
      models: [],
      mappings: [],
      apiKeysByVendor: { [syntheticPathKey]: null },
    });
    expect(verdict.kind).toBe("invalid_schema");
    if (verdict.kind === "invalid_schema") {
      expect(verdict.detail).not.toContain(syntheticPathKey);
      expect(verdict.detail).not.toContain("alice");
      expect(verdict.detail).toContain("[redacted-key]");
    }
  });
});
