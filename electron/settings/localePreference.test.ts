import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configBackupPath } from "../configFileStore";
import { readPersistedLocale, writePersistedLocale } from "./localePreference";

const tempRoots: string[] = [];
function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-locale-pref-"));
  tempRoots.push(dir);
  return dir;
}

afterEach(() => {
  vi.restoreAllMocks();
  for (const dir of tempRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("localePreference atomic persistence", () => {
  it("writes atomically via configFileStore, rotates .bak, and keeps existing preferences intact on ENOSPC", () => {
    const root = makeTempDir();
    const prefs = path.join(root, "preferences.json");
    writePersistedLocale(root, "zh-CN");
    const previous = fs.readFileSync(prefs, "utf8");

    const enospc = Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
    const renameSpy = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => { throw enospc; });
    expect(() => writePersistedLocale(root, "en")).toThrow(/ENOSPC/);
    renameSpy.mockRestore();
    expect(fs.readFileSync(prefs, "utf8")).toBe(previous);

    writePersistedLocale(root, "en");
    expect(readPersistedLocale(root)).toBe("en");
    expect(JSON.parse(fs.readFileSync(configBackupPath(prefs), "utf8"))).toEqual({
      preferences: { language: "zh-CN" },
    });
  });
});
