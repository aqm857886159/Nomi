import { describe, expect, it, vi } from "vitest";

const SENTINEL = "sk-sentinel-must-never-leak";
const mocks = vi.hoisted(() => ({
  available: false,
  encryptString: vi.fn<(plain: string) => Buffer>(() => Buffer.from("encrypted")),
}));

vi.mock("electron", () => ({
  safeStorage: {
    isEncryptionAvailable: () => mocks.available,
    encryptString: mocks.encryptString,
    decryptString: (value: Buffer) => value.toString("utf8"),
  },
}));

// The module caches a successful safeStorage probe for the process lifetime.
async function freshWriter() {
  vi.resetModules();
  mocks.encryptString.mockClear();
  return import("./secrets");
}

// Same detection contract as useApimartVerification's retry stage.
const storageFailure = /system (keychain|secure storage)|could not be encrypted/i;

describe("secure API credential writer", () => {
  it("fails closed when safeStorage is unavailable without returning or echoing plaintext", async () => {
    mocks.available = false;
    const { makeApiKeyRecordFromPlain } = await freshWriter();
    let error: unknown;
    try {
      makeApiKeyRecordFromPlain(SENTINEL, "vendor", true, "created", "updated");
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain(SENTINEL);
    expect(String(error)).toMatch(storageFailure);
    expect(String(error)).not.toMatch(/keychain|钥匙串/i);
    expect(mocks.encryptString).not.toHaveBeenCalled();
  });

  it("redacts the submitted secret when safeStorage encryption throws", async () => {
    const { makeApiKeyRecordFromPlain } = await freshWriter();
    mocks.available = true;
    mocks.encryptString.mockImplementationOnce((plain) => {
      throw new Error(`encryption failed for ${plain}`);
    });

    let error: unknown;
    try {
      makeApiKeyRecordFromPlain(SENTINEL, "vendor", true, "created", "updated");
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain(SENTINEL);
    expect(String(error)).toMatch(storageFailure);
    expect(String(error)).not.toMatch(/keychain|钥匙串/i);
  });

  it("reports unavailable custom configuration storage without naming a platform", async () => {
    const { encryptCustomSecretValue } = await freshWriter();
    mocks.available = false;
    let error: unknown;
    try {
      encryptCustomSecretValue(SENTINEL);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toMatch(/本机安全存储/);
    expect(String(error)).not.toMatch(/keychain|钥匙串/i);
    expect(String(error)).not.toContain(SENTINEL);
    expect(mocks.encryptString).not.toHaveBeenCalled();
  });
});
