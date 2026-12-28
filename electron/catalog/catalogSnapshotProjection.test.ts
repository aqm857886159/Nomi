import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  projectRendererCatalogHealth,
  projectRendererCatalogMapping,
  sanitizeRendererDiagnosticText,
  type RendererCatalogSnapshotPayload,
} from "./catalogSnapshotProjection";
import * as store from "./catalogStore";
import type { Mapping } from "./types";

vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() },
  BrowserWindow: { getAllWindows: () => [] },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

const SENTINEL_KEY = "nomi-sentinel-projection-88X2";
const SENTINEL_HEADER_SECRET = "sk-literal-header-leak-99999999";
const SENTINEL_PROXY_PASS = "proxy-pass-secret-777";
const SYNTHETIC_MAC_PATH = ["", "Us" + "ers", "alice", "Library", "Application Support", "Nomi", "model-catalog.corrupt.json"].join("/");
const SYNTHETIC_WIN_PATH = ["C:", "Us" + "ers", "alice", "AppData", "Nomi", "model-catalog.corrupt.json"].join("\\");

describe("catalogSnapshotProjection privacy & monotonic revision boundary", () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-snap-proj-"));
    vi.stubEnv("NOMI_SETTINGS_DIR", root);
    store.registerCatalogBroadcaster(() => {});
  });

  afterEach(() => {
    store.registerCatalogBroadcaster(() => {});
    vi.stubEnv("NOMI_SETTINGS_DIR", undefined);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("strips literal auth headers and sensitive query values from mappings while keeping template placeholders", () => {
    const raw: Mapping = {
      id: "map-1",
      vendorKey: "relay",
      modelKey: "demo-img",
      taskKind: "text_to_image",
      name: "Demo Image",
      enabled: true,
      create: {
        method: "POST",
        path: "/v1/images",
        headers: {
          Authorization: `Bearer ${SENTINEL_HEADER_SECRET}`,
          "X-Template-Auth": "Bearer {{vendor.apiKey}}",
          "X-Api-Key": "hardcoded-raw-key",
          "Content-Type": "application/json",
        },
        query: {
          api_key: "literal-query-secret",
          token: "{{vendor.apiKey}}",
          format: "json",
        },
      },
      createdAt: "t",
      updatedAt: "t",
    };

    const projected = projectRendererCatalogMapping(raw);
    expect(projected.create.headers).toEqual({
      "X-Template-Auth": "Bearer {{vendor.apiKey}}",
      "Content-Type": "application/json",
    });
    expect(projected.create.query).toEqual({
      token: "{{vendor.apiKey}}",
      format: "json",
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain(SENTINEL_HEADER_SECRET);
    expect(serialized).not.toContain("hardcoded-raw-key");
    expect(serialized).not.toContain("literal-query-secret");
  });

  it("scrubs host home paths, URL credentials, and secret tokens from health readOnly and issues", () => {
    const projected = projectRendererCatalogHealth({
      ok: false,
      readOnly: {
        reason: "unreadable_file",
        detail: `Failed reading ${SYNTHETIC_MAC_PATH} via https://user:${SENTINEL_PROXY_PASS}@proxy.example.test with Bearer ${SENTINEL_HEADER_SECRET}`,
        quarantinedPath: SYNTHETIC_WIN_PATH,
      },
      counts: {
        vendors: 1, enabledVendors: 1, models: 1, enabledModels: 1, mappings: 0, enabledMappings: 0, enabledApiKeys: 0,
      },
      byKind: [{ kind: "image", enabledModels: 1, executableModels: 0 }],
      issues: [{
        code: "vendor_api_key_locked",
        severity: "error",
        message: `Cannot decrypt ${SYNTHETIC_MAC_PATH} (${SENTINEL_KEY})`,
        vendorKey: "relay",
      }],
    });

    expect(projected.readOnly).toEqual({
      reason: "unreadable_file",
      detail: expect.not.stringContaining("alice"),
      quarantinedPath: "model-catalog.corrupt.json",
    });
    const serialized = JSON.stringify(projected);
    expect(serialized).not.toContain("alice");
    expect(serialized).not.toContain(SENTINEL_PROXY_PASS);
    expect(serialized).not.toContain(SENTINEL_HEADER_SECRET);
    expect(serialized).not.toContain(SENTINEL_KEY);
    expect(sanitizeRendererDiagnosticText(`error at ${SYNTHETIC_WIN_PATH}`)).toBe("error at model-catalog.corrupt.json");

    const invalidSchemaProjected = projectRendererCatalogHealth({
      ok: false,
      readOnly: {
        reason: "invalid_schema",
        detail: `Invalid catalog at ${SYNTHETIC_MAC_PATH} with Bearer ${SENTINEL_HEADER_SECRET}`,
      },
      counts: {
        vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0,
      },
      byKind: [],
      issues: [],
    });
    expect(invalidSchemaProjected.readOnly).toEqual({
      reason: "invalid_schema",
      detail: expect.not.stringContaining("alice"),
    });
    expect(JSON.stringify(invalidSchemaProjected.readOnly)).not.toContain(SENTINEL_HEADER_SECRET);
  });

  it("enforces identical zero-leak projection and monotonic revisions across initial getModelCatalogSnapshot and commitCatalogChange pushes", () => {
    const pushed: RendererCatalogSnapshotPayload[] = [];
    store.registerCatalogBroadcaster((_channel, snapshot) => {
      if (snapshot) pushed.push(snapshot);
    });

    store.upsertModelCatalogVendor({
      key: "relay",
      name: "Relay",
      baseUrlHint: "https://relay.example.test/v1",
      network: { proxyUrl: `http://alice:${SENTINEL_PROXY_PASS}@127.0.0.1:7890` },
      meta: {
        extraHeaders: { Authorization: `Bearer ${SENTINEL_HEADER_SECRET}` },
        customConfig: { secret: SENTINEL_KEY },
      },
    });
    store.upsertModelCatalogVendorApiKey("relay", { apiKey: SENTINEL_KEY });
    store.upsertModelCatalogModel({
      vendorKey: "relay",
      modelKey: "demo-img",
      labelZh: "Demo",
      kind: "image",
      enabled: true,
      meta: {
        adapter: {
          state: "verified",
          evidence: `Authorization: Bearer ${SENTINEL_KEY}`,
        },
      },
    });
    store.mutateCatalog((tx) => tx.upsertMapping({
      vendorKey: "relay",
      modelKey: "demo-img",
      taskKind: "text_to_image",
      name: "Demo Image",
      enabled: true,
      create: {
        method: "POST",
        path: "/v1/images",
        headers: { Authorization: `Bearer ${SENTINEL_HEADER_SECRET}` },
      },
    }));

    const initialSnapshot = store.getModelCatalogSnapshot();
    expect(pushed.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < pushed.length; i += 1) {
      expect(pushed[i]!.revision).toBeGreaterThan(pushed[i - 1]!.revision);
    }
    expect(initialSnapshot.revision).toBe(pushed[pushed.length - 1]!.revision);

    // Neither initial load nor any pushed snapshot may leak secrets, extraHeaders, customConfig, or adapter evidence.
    for (const payload of [initialSnapshot, ...pushed]) {
      const json = JSON.stringify(payload);
      expect(json).not.toContain(SENTINEL_KEY);
      expect(json).not.toContain(SENTINEL_HEADER_SECRET);
      expect(json).not.toContain(SENTINEL_PROXY_PASS);
      expect(json).not.toContain("extraHeaders");
      expect(json).not.toContain("customConfig");
    }

    // Aborted transaction must not bump revision or push.
    const revBeforeAbort = store.getModelCatalogSnapshot().revision;
    const pushCountBeforeAbort = pushed.length;
    expect(() => store.mutateCatalog((tx) => {
      tx.deleteVendor("relay");
      throw new Error("rollback");
    })).toThrow("rollback");
    expect(store.getModelCatalogSnapshot().revision).toBe(revBeforeAbort);
    expect(pushed.length).toBe(pushCountBeforeAbort);
  });
});
