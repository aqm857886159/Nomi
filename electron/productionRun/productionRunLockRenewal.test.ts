import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProductionRunLockBusyError, createProductionRunLock } from "./productionRunLock";

/** 拿着锁干活的人干多久续多久；进程没了（不再续）别人仍在一个租期左右接得走。 */
const dirs: string[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-23T00:00:00.000Z")); });
afterEach(() => {
  vi.useRealTimers();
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
