import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const jsonFileMock = vi.hoisted(() => ({
  realWriteJsonFileAtomic: undefined as undefined | typeof import("../jsonFile").writeJsonFileAtomic,
  writeJsonFileAtomic: vi.fn<typeof import("../jsonFile").writeJsonFileAtomic>(),
}));

vi.mock("../jsonFile", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../jsonFile")>();
  jsonFileMock.realWriteJsonFileAtomic = actual.writeJsonFileAtomic;
  jsonFileMock.writeJsonFileAtomic.mockImplementation(actual.writeJsonFileAtomic);
  return {
    ...actual,
    writeJsonFileAtomic: jsonFileMock.writeJsonFileAtomic,
  };
});

import { ProductionRunLockBusyError, ProductionRunLockLostError, createProductionRunLock } from "./productionRunLock";

/** 拿着锁干活的人干多久续多久；进程没了（不再续）别人仍在一个租期左右接得走。 */
const dirs: string[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-23T00:00:00.000Z")); });
afterEach(() => {
  vi.useRealTimers();
  if (jsonFileMock.realWriteJsonFileAtomic) {
    jsonFileMock.writeJsonFileAtomic.mockReset().mockImplementation(jsonFileMock.realWriteJsonFileAtomic);
  }
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function locks() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-lock-renew-"));
  dirs.push(dir);
  const filePath = path.join(dir, "run.lock");
  const epochPath = path.join(dir, "run.epoch");
  return {
    holder: createProductionRunLock({ filePath, epochPath, ownerId: "holder" }),
    other: createProductionRunLock({ filePath, epochPath, ownerId: "other" }),
  };
}

describe("run lock renewal while the holder is working", () => {
  it("does not publish a heartbeat delayed past takeover", () => {
    const { holder, other } = locks();
    const lease = holder.acquire();
    // A slow staging write can straddle expiry. Switch owners before publication.
    jsonFileMock.writeJsonFileAtomic.mockImplementationOnce((file, value, options) => {
      vi.setSystemTime(Date.now() + 31_000);
      other.acquire();
      if (!jsonFileMock.realWriteJsonFileAtomic) throw new Error("writeJsonFileAtomic mock not initialized");
      jsonFileMock.realWriteJsonFileAtomic(file, value, options);
    });
    expect(() => holder.renew(lease)).toThrow(ProductionRunLockLostError);
    expect(() => holder.assertOwned(lease)).toThrow(ProductionRunLockLostError);
    expect(() => holder.acquire()).toThrow(ProductionRunLockBusyError);
  });

  it("keeps working through one failed heartbeat and renews on the next tick", async () => {
    const { holder, other } = locks();
    await holder.withLock(async (lease) => {
      jsonFileMock.writeJsonFileAtomic.mockImplementationOnce(() => {
        throw new Error("transient write failure");
      });
      await vi.advanceTimersByTimeAsync(35_000);
      holder.assertOwned(lease);
      expect(() => other.acquire()).toThrow(ProductionRunLockBusyError);
    });
  });

  it.each([20, 35, 45, 100, 150])("keeps the original lease owned after %i seconds of work", async (seconds) => {
    const { holder, other } = locks();
    let finish!: () => void;
    const work = holder.withLock(async (lease) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      holder.assertOwned(lease);
      expect(() => other.acquire()).toThrow(ProductionRunLockBusyError);
      return "done";
    });
    await vi.advanceTimersByTimeAsync(seconds * 1000);
    finish();
    await expect(work).resolves.toBe("done");
    expect(other.acquire().ownerId).toBe("other");
  });

  it("lets another writer take over about one lease after the holder stops renewing", async () => {
    const { holder, other } = locks();
    void holder.withLock(() => new Promise<void>(() => undefined));
    await vi.advanceTimersByTimeAsync(60_000);
    const killedAt = Date.now();
    vi.clearAllTimers(); // 进程被强杀：没有人再续。
    vi.setSystemTime(killedAt); // clearAllTimers 会把假钟拨回真时间。
    expect(() => other.acquire()).toThrow(ProductionRunLockBusyError);
    vi.setSystemTime(Date.now() + 31_000);
    expect(other.acquire().ownerId).toBe("other");
  });
});

// 普查：续租只在 withLock 里。手工拿锁的地方进这份清单（都不许跨 await 长持），新增一处即红。
const MANUAL_ACQUIRE_REGISTRY: Record<string, string> = {
  "capabilityCore/approvalReceipt.ts": "同步临界区",
  "capabilityCore/hostConfigWrite.ts": "同步写栅栏，自己续租",
  "integrationCertification/operationLedger.ts": "同步临界区",
  "integrationCertification/promotionJournal.ts": "同步临界区",
  "productionRun/productionRunRepository.ts": "同步临界区",
  "productionRun/productionRunRuntimeEnvelope.ts": "只抢锁，持锁工作交给 withLock",
  "productionRun/submissionIntent.ts": "只抢锁，跨 await 的部分交给 withLock",
  "providerAdapter/store.ts": "同步临界区",
};

describe("run lock holders census", () => {
  const electronRoot = path.resolve(__dirname, "..");
  const sources = (fs.readdirSync(electronRoot, { recursive: true }) as string[])
    .map((file) => file.split(path.sep).join("/"))
    .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts") && !file.includes("node_modules/"))
    .map((file) => ({ file, text: fs.readFileSync(path.join(electronRoot, file), "utf8") }))
    .filter(({ text }) => /productionRunLock["']/.test(text));

  it("lists every manual holder", () => {
    const found = sources.filter(({ text }) => /\.acquire\(/.test(text)).map(({ file }) => file).sort();
    expect(found).toEqual(Object.keys(MANUAL_ACQUIRE_REGISTRY).sort());
  });

  it("keeps hand renewal out of every other holder", () => {
    const renewers = sources.filter(({ text }) => /\.renew\(/.test(text)).map(({ file }) => file).sort();
    expect(renewers).toEqual(["capabilityCore/hostConfigWrite.ts"]);
  });
});
