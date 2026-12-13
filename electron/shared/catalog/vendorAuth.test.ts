import { describe, expect, it } from "vitest";
import { VENDOR_AUTH_TYPES as CONTRACT_AUTH_TYPES } from "../contracts/modelAccessCapabilities";
import {
  VENDOR_AUTH_TYPES,
  VENDOR_AUTH_TYPE_SET,
  defaultVendorAuthTypeForProviderKind,
  isVendorAuthType,
  normalizeVendorAuthType,
  type VendorAuthType,
} from "./vendorAuth";

describe("vendorAuth canonical single export", () => {
  it("re-exports the exact contract literal list without drift", () => {
    expect(VENDOR_AUTH_TYPES).toBe(CONTRACT_AUTH_TYPES);
    expect([...VENDOR_AUTH_TYPE_SET]).toEqual(["none", "bearer", "x-api-key", "query"]);
  });

  it("validates and normalizes every canonical VendorAuthType value including query", () => {
    for (const authType of VENDOR_AUTH_TYPES) {
      expect(isVendorAuthType(authType)).toBe(true);
      expect(normalizeVendorAuthType(authType)).toBe(authType);
    }
    expect(isVendorAuthType("basic")).toBe(false);
    expect(isVendorAuthType(undefined)).toBe(false);
    expect(isVendorAuthType(null)).toBe(false);
    expect(normalizeVendorAuthType("unknown")).toBe("bearer");
    expect(normalizeVendorAuthType(undefined, "none")).toBe("none");
  });

  it("derives default authType from providerKind consistently", () => {
    expect(defaultVendorAuthTypeForProviderKind("anthropic")).toBe("x-api-key");
    expect(defaultVendorAuthTypeForProviderKind("openai-compatible")).toBe("bearer");
    expect(defaultVendorAuthTypeForProviderKind("openai-responses")).toBe("bearer");
    expect(defaultVendorAuthTypeForProviderKind(undefined)).toBe("bearer");
    expect(defaultVendorAuthTypeForProviderKind(null)).toBe("bearer");

    // Type-level check: query is part of VendorAuthType everywhere
    const queryAuth: VendorAuthType = "query";
    expect(isVendorAuthType(queryAuth)).toBe(true);
  });
});
