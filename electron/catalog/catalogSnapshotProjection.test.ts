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
import { readGenerationModelDefaults } from "../settings/generationModelDefaultsSettings";
import { registerGenerationModelDefaultsIpc } from "../settings/generationModelDefaultsIpc";
import { registerVendorPreferenceIpc } from "../settings/vendorPreferenceIpc";
import { setMainWindow } from "../appWindowRegistry";
import { readGenerationDefaultModelResolver } from "../capabilityCore/generationDefaultModelResolver";

import { findExecutableModelInMode, modeCandidates } from "./executableModel";
import { adoptPausedList } from "../update/pausedFeatures";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { normalizeSnapshotPayload } from "../../src/config/modelCatalogSnapshot";
import { optionsFromRows } from "../../src/config/modelCatalogCache";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import { resetGenerationModelDefaultsForTest } from "../../src/workbench/generationCanvas/model/generationModelDefaults";
import { initialNodeModelMeta } from "../../src/workbench/generationCanvas/nodes/initialNodeModelMeta";
import { canvasConnectShot } from "../../src/ui/onboarding/apimartCanvasConnectShot";
import { priceRequest } from "../../src/workbench/generationCanvas/spend/useNodePricePreview";
import { quoteFinalRequest } from "../ai/onboarding/vendorPricePreview";

const ipc = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, payload?: unknown) => unknown>();
  const mainFrame = { routingId: 1, url: "file:///app/index.html" };
  const sender = { id: 1, mainFrame, getURL: () => mainFrame.url, isDestroyed: () => false, once: () => undefined };
  const window = { id: 1, webContents: sender, isDestroyed: () => false };
  const call = async (channel: string, payload: unknown) => handlers.get(channel)!({ sender, senderFrame: mainFrame }, payload);
  return { handlers, window, call };
});
vi.mock("electron", () => ({
  ipcMain: { handle: (channel: string, handler: (event: unknown, payload?: unknown) => unknown) => ipc.handlers.set(channel, handler) },
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => ipc.window },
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
    store.setGenerationRecommendationHealth([]);
    resetGenerationModelDefaultsForTest();
    adoptPausedList(NOTHING_PAUSED, Date.now());
    setMainWindow(null);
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

  it("revises exact recommendations on settings, health and expiry without changing saved preference or the catalog", async () => {
    const pushed: RendererCatalogSnapshotPayload[] = [];
    store.registerCatalogBroadcaster((_channel, snapshot) => { if (snapshot) pushed.push(snapshot); });
    store.mutateCatalog((tx) => {
      for (const vendorKey of ["relay-a", "relay-b"]) {
        tx.upsertVendor({ key: vendorKey, name: vendorKey, authType: "none" });
        tx.upsertModel({ vendorKey, modelKey: "gpt-image-2.6-sunburst", labelZh: "Sunburst", kind: "image", enabled: true });
        tx.upsertMapping({ vendorKey, modelKey: "gpt-image-2.6-sunburst", taskKind: "text_to_image", name: "Generate", enabled: true, create: { method: "POST", path: "/fake", body: {} } });
      }
    });
    const before = store.getModelCatalogSnapshot();
    const addressA = { vendorKey: "relay-a", modelKey: "gpt-image-2.6-sunburst" };
    const addressB = { vendorKey: "relay-b", modelKey: "gpt-image-2.6-sunburst" };
    const settings = { schemaVersion: 2, byKind: { image: addressB } } as const;
    const snapshotRank = () => store.getModelCatalogSnapshot().generationRecommendations.text_to_image;
    const byteReads = store.__catalogReadStatsForTests();
    setMainWindow(ipc.window as unknown as Electron.BrowserWindow);
    registerGenerationModelDefaultsIpc();
    registerVendorPreferenceIpc();
    await ipc.call("nomi:settings:generation-model-defaults-set", settings);
    await ipc.call("nomi:settings:vendor-preference-set", { schemaVersion: 1, orderedVendorKeys: ["relay-b", "relay-a"] });
    expect(pushed.at(-1)!.revision).toBeGreaterThan(before.revision);
    expect(snapshotRank()).toMatchObject({ saved: addressB, short: [addressB, addressA] });
    expect(store.__catalogReadStatsForTests().parses).toBe(byteReads.parses);

    vi.useFakeTimers();
    try {
      const until = Date.now() + 1000;
      const firstAvoidance = [{ ...addressB, until }];
      store.setGenerationRecommendationHealth(firstAvoidance);
      expect(snapshotRank()).toMatchObject({ saved: addressB, short: [addressA, addressB] });
      expect(readGenerationDefaultModelResolver().recommendationForTaskKind("text_to_image")).toMatchObject({ providerId: "relay-a", modelId: addressA.modelKey });
      expect(readGenerationDefaultModelResolver()("text_to_image")).toMatchObject({ providerId: "relay-b", modelId: addressB.modelKey });
      const pushesAfterFirst = pushed.length;
      store.setGenerationRecommendationHealth(firstAvoidance);
      expect(pushed).toHaveLength(pushesAfterFirst);
      store.setGenerationRecommendationHealth([...firstAvoidance, { ...addressA, until }]);
      expect(snapshotRank().short[0]).toMatchObject(addressB);
      const revision = pushed.at(-1)!.revision;
      vi.advanceTimersByTime(1000);
      expect(pushed.at(-1)!.revision).toBeGreaterThan(revision);
      expect(snapshotRank()).toMatchObject({ saved: addressB, short: [addressB, addressA] });
      expect(readGenerationModelDefaults()).toEqual(settings);
      expect(JSON.stringify(pushed.at(-1))).not.toContain('"until"');
    } finally {
      vi.useRealTimers();
    }
  });

  it("filters specialized tasks by actual seeded layer and upscale routes and keeps audio generation recommended by its own task", () => {
    store.ensureBuiltinModelSeeds();
    store.upsertModelCatalogVendorApiKey("apimart", { apiKey: SENTINEL_KEY });
    store.upsertModelCatalogVendorApiKey("kie", { apiKey: SENTINEL_KEY });
    const result = store.getModelCatalogSnapshot().generationRecommendations;
    expect(result.layer_split.short[0]).toMatchObject({ vendorKey: "apimart", modelKey: "seedream-5-5" });
    const dedicated = ["topaz/image-upscale", "recraft/crisp-upscale"];
    expect(result.upscale.short.some((row) => dedicated.includes(row.modelKey))).toBe(true);
    expect(result.image_edit.short.some((row) => dedicated.includes(row.modelKey))).toBe(false);
    expect(result.text_to_audio.short[0]).toMatchObject({ vendorKey: "apimart", modelKey: "seed-audio-1.5" });
    expect(result.text_to_audio.saved).toBeNull();
    store.mutateCatalog((tx) => tx.upsertModel({ vendorKey: "apimart", modelKey: "seedream-5-5", customCall: { modes: { layers: { script: "return ['image']" } } } }));
    const following = store.getModelCatalogSnapshot().generationRecommendations.layer_split;
    expect(following.short.some((row) => row.vendorKey === "apimart" && row.modelKey === "seedream-5-5")).toBe(false);
    expect(following.short[0]).toMatchObject({ vendorKey: "apimart", modelKey: "doubao-seedream-5-0-pro" });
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
    expect(initialSnapshot.generationRecommendations.text_to_image.saved).toBeNull();
    expect(initialSnapshot.generationRecommendations.text_to_image.short[0]).toMatchObject({ vendorKey: "relay", modelKey: "demo-img" });
    expect(pushed[pushed.length - 1]!.generationRecommendations).toEqual(initialSnapshot.generationRecommendations);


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

  const liveSnapshot = () => normalizeSnapshotPayload(store.getModelCatalogSnapshot())!;

  it.each([
    ["image", {}], ["video", {}], ["video", { duration: 20 }],
  ] as const)("quotes the same %s card with %j before and after connecting", (kind, meta) => {
    store.ensureBuiltinModelSeeds();
    resetGenerationModelDefaultsForTest({ starter: "480p", loaded: true });
    const node = createGenerationNode({ id: "new", kind, prompt: "Light through the window" });
    node.meta = { ...meta };
    const graph = { nodes: [node], edges: [] };
    const beforeCatalog = liveSnapshot();
    const before = canvasConnectShot(node, graph, beforeCatalog)!;
    const mode = kind === "image" ? "text_to_image" : "text_to_video";
    expect(node.meta).toEqual(meta);
    expect(before.defaultModel).toBe(true);
    const beforeRequest = before.price.request!;
    expect(beforeRequest).toMatchObject({ vendorKey: "apimart" });
    const modelKey = String(beforeRequest.request.extras?.modelKey);
    expect(beforeCatalog.generationRecommendations?.[mode].short.some(row => row.vendorKey === "apimart")).toBe(false);
    expect(optionsFromRows(beforeCatalog.models, beforeCatalog.vendors, mode).some(row => row.vendor === "apimart")).toBe(false);
    expect(modeCandidates(mode).some(row => row.vendorKey === "apimart")).toBe(false);
    expect(() => findExecutableModelInMode("apimart", modelKey, mode)).toThrow(/API key missing/);
    const beforeQuote = quoteFinalRequest(beforeRequest, store.readCatalog());
    expect(beforeQuote).toMatchObject(kind === "image"
      ? { kind: "rough", basis: "official-token", unit: "usd", usd: expect.any(Number) }
      : { kind: "estimate", unit: "usd", usd: expect.any(Number) });
    expect(canvasConnectShot(node, graph, { ...beforeCatalog, connectionPreview: null })?.price.request).toBeNull();

    store.upsertModelCatalogVendorApiKey("apimart", { apiKey: "local-fixture" });
    const connectedCatalog = liveSnapshot();
    expect(connectedCatalog.generationRecommendations?.[mode]).toEqual(beforeCatalog.connectionPreview?.recommendations[mode]);
    expect(store.getModelCatalogSnapshot().connectionPreview.changes).toEqual({});
    const connectedOptions = optionsFromRows(connectedCatalog.models, connectedCatalog.vendors, mode);
    const connected = { ...node, meta: initialNodeModelMeta(node, graph, connectedOptions, {
      isImageLike: kind === "image", isVideoLike: kind === "video", recommendations: connectedCatalog.generationRecommendations,
    }) };
    const connectedRequest = priceRequest(connected, { ...graph, nodes: [connected] })!;
    expect(connectedRequest).toEqual(beforeRequest);
    expect(findExecutableModelInMode("apimart", modelKey, mode).model.modelKey).toBe(modelKey);
    expect(quoteFinalRequest(connectedRequest, store.readCatalog())).toEqual(beforeQuote);
    if (kind === "video") expect(before.seconds).toBeGreaterThan(0);
  });

  it("preserves exact sibling access, pauses, missing routes, saved defaults and health in the connection preview", async () => {
    store.ensureBuiltinModelSeeds();
    resetGenerationModelDefaultsForTest({ starter: "480p", loaded: true });
    const modelKey = "gpt-image-2.6-sunburst";
    const main = { vendorKey: "apimart", modelKey };
    const other = { vendorKey: "apimart--already-connected", modelKey };
    const pending = { vendorKey: "apimart--pending", modelKey };
    const paused = { vendorKey: "apimart", modelKey: "gpt-image-2.6-flare" };
    const unpublished = { vendorKey: "apimart", modelKey: "preview-without-mapping" };
    store.mutateCatalog((tx, state) => {
      const source = state.vendors.find(vendor => vendor.key === main.vendorKey)!;
      const model = state.models.find(row => row.vendorKey === main.vendorKey && row.modelKey === modelKey)!;
      const mapping = state.mappings.find(row => row.vendorKey === main.vendorKey && row.modelKey === modelKey && row.taskKind === "text_to_image")!;
      for (const { vendorKey } of [other, pending]) {
        tx.upsertVendor({ key: vendorKey, name: vendorKey, authType: source.authType, baseUrlHint: source.baseUrlHint });
        tx.upsertModel({ ...model, vendorKey });
        tx.upsertMapping({ ...mapping, vendorKey, id: undefined });
      }
      tx.upsertApiKey(other.vendorKey, { apiKey: "other-local-fixture" });
      tx.upsertModel({ ...unpublished, labelZh: "No request route", kind: "image", enabled: true });
    });
    adoptPausedList({ ...NOTHING_PAUSED, pausedModels: [{ vendor: paused.vendorKey, model: paused.modelKey }] }, Date.now());
    store.republishCatalog();
    setMainWindow(ipc.window as unknown as Electron.BrowserWindow);
    registerGenerationModelDefaultsIpc();
    registerVendorPreferenceIpc();
    await ipc.call("nomi:settings:generation-model-defaults-set", { schemaVersion: 2, byKind: { image: main }, starterVideoResolution: "480p" });
    await ipc.call("nomi:settings:vendor-preference-set", { schemaVersion: 1, orderedVendorKeys: [pending.vendorKey, main.vendorKey, other.vendorKey] });
    store.setGenerationRecommendationHealth([{ ...main, until: Date.now() + 1000 }]);
    const before = liveSnapshot();
    const preview = before.connectionPreview!.recommendations.text_to_image;
    const live = before.generationRecommendations!.text_to_image;
    expect(live.saved).toBeNull();
    expect(live.short[0]).toMatchObject(other);
    expect(preview.saved).toEqual(main);
    expect(preview.short[0]).toMatchObject(other);
    for (const address of [paused, unpublished, pending]) {
      const row = before.models.find(row => row.vendorKey === address.vendorKey && row.modelKey === address.modelKey);
      expect(row?.availability.usable).toBe(false);
      expect(preview.short.some(row => row.vendorKey === address.vendorKey && row.modelKey === address.modelKey)).toBe(false);
    }
    const node = createGenerationNode({ id: "new", kind: "image", prompt: "Scene" });
    const graph = { nodes: [node], edges: [] };
    const quote = canvasConnectShot(node, graph, before)!.price.request!;
    expect(quote).toMatchObject({ vendorKey: main.vendorKey, request: { extras: { modelKey } } });
    store.upsertModelCatalogVendorApiKey(main.vendorKey, { apiKey: "main-local-fixture" });
    expect(liveSnapshot().generationRecommendations?.text_to_image).toEqual(preview);
    expect(node.meta).toEqual({});
  });

});
