import { describe, expect, it, vi } from "vitest";
import { applyBuiltinSeeds } from "./seedBuiltins";
import { createCatalogAvailability, projectRendererCatalogVendor, assertModelConnection } from "./catalogModelAvailability";
import { BUILTIN_VENDOR_SEEDS } from "./builtinVendorSeeds";
import { DREAMINA_VENDOR_SEED } from "./dreaminaVendor";
import { VOLCENGINE_SPEECH_VENDOR_SEED } from "./volcengineVendor";
import { LOCAL_SPEECH_VENDOR_SEED } from "./localSpeech";
import { ANTIGRAVITY_VENDOR_KEY } from "../shared/antigravity";
import { isExternalConnectionVendor } from "./connectionChecks";
import { apiKeyDecryptStatus, type ApiKeyRecord } from "./secrets";

vi.mock("electron", () => ({ safeStorage: { decryptString: (bytes: Buffer) => bytes.toString() } }));
vi.mock("./dreaminaCli", () => ({ isDreaminaInstalled: () => true, runDreaminaCli: vi.fn() }));

const { state } = applyBuiltinSeeds({ version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {} }, "2026-06-24T00:00:00.000Z");
const speech = VOLCENGINE_SPEECH_VENDOR_SEED.key;

function fixture(key: string) {
  const vendor = { ...state.vendors.find(v => v.key === key)!, enabled: true };
  const catalog = { ...state, vendors: [vendor], models: state.models.filter(m => m.vendorKey === key).map(m => ({ ...m, enabled: true })) };
  return { vendor, catalog };
}

describe("available channels use evidence for the actual connection", () => {
  it("requires every built-in without an HTTP key to have an explicit policy", () => {
    const unique = new Set([speech, LOCAL_SPEECH_VENDOR_SEED.key, DREAMINA_VENDOR_SEED.key, ANTIGRAVITY_VENDOR_KEY]);
    const roots = BUILTIN_VENDOR_SEEDS.filter(v => v.authType === "none");
    expect(roots.filter(v => !isExternalConnectionVendor(v) && !unique.has(v.key))).toEqual([]);
    expect(roots.some(v => v.key === LOCAL_SPEECH_VENDOR_SEED.key)).toBe(true);
  });

  it.each(BUILTIN_VENDOR_SEEDS.filter(v => v.authType === "none" && v.key !== LOCAL_SPEECH_VENDOR_SEED.key))(
    "a saved, enabled $key without current evidence cannot be chosen", ({ key }) => {
      const { vendor, catalog } = fixture(key);
      const status = projectRendererCatalogVendor(vendor);
      expect(status.connectionStatus).toMatch(/^(unreachable|unknown)$/);
      const available = createCatalogAvailability(catalog);
      expect(catalog.models.filter(m => available.of(m).usable)).toEqual([]);
      expect(() => assertModelConnection(vendor, catalog.models[0])).toThrow();
    },
  );

  it("keeps offline transcription available without opening the keychain", () => {
    const { catalog } = fixture(LOCAL_SPEECH_VENDOR_SEED.key);
    const unlock = vi.fn(() => "missing" as const);
    const available = createCatalogAvailability(catalog, unlock);
    expect(catalog.models.some(m => available.of(m).usable)).toBe(true);
    expect(unlock).not.toHaveBeenCalled();
  });

  it("requires both speech credential parts, shares the probe, and never projects them", () => {
    const { catalog, vendor } = fixture(speech);
    const make = (plain: string) => ({ vendorKey: speech, apiKey: Buffer.from(plain).toString("base64"), enabled: true, enc: "safeStorage" } as ApiKeyRecord);
    expect(apiKeyDecryptStatus(make("unpaired"))).not.toBe("ok");
    expect(apiKeyDecryptStatus(make("app:   "))).not.toBe("ok");
    const key = make("app:fixture");
    expect(apiKeyDecryptStatus(key)).toBe("ok");
    const unlock = vi.fn(apiKeyDecryptStatus);
    const available = createCatalogAvailability({ ...catalog, apiKeysByVendor: { [speech]: key } }, unlock);
    expect(catalog.models.some(m => available.of(m).usable)).toBe(true);
    expect(available.credentialStatusFor(speech)).toBe("ok");
    expect(unlock).toHaveBeenCalledTimes(1);
    expect(() => assertModelConnection(vendor, catalog.models[0], "app:fixture")).not.toThrow();
    expect(() => assertModelConnection(vendor, catalog.models[0], "app: ")).toThrow();
    const projected = projectRendererCatalogVendor({ ...vendor, hasApiKey: true });
    expect(projected.connectionStatus).toBe("ready");
    expect(JSON.stringify(projected)).not.toContain("app:fixture");
  });
});
