import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  RuntimeEnvelopeConflictError,
  createProductionRunRuntimeEnvelope,
} from "./productionRunRuntimeEnvelope";
import { ProductionRunLockBusyError } from "./productionRunLock";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("ProductionRunRuntimeEnvelope", () => {
  it("seals a provider-neutral request durably and returns the same envelope after restart", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-envelope-"));
    tempDirs.push(dir);
    const input = {
      runId: "run-1",
      jobId: "job-1",
      runtimeTaskId: "task-1",
      contractHash: "a".repeat(64),
      providerIdempotencyKey: "run-1:job-1:attempt-1",
      requestFingerprint: "b".repeat(64),
      request: { providerId: "provider.image", modelId: "model.image.v1", prompt: "fox" },
    };
    const first = createProductionRunRuntimeEnvelope({ filePath: path.join(dir, "envelope.json"), now: () => "2026-08-23T00:00:00.000Z" });
    const sealed = first.seal(input);
    expect(sealed).toMatchObject({ state: "sealed", contractHash: input.contractHash, request: input.request });
    const restarted = createProductionRunRuntimeEnvelope({ filePath: path.join(dir, "envelope.json"), now: () => "2026-08-23T00:01:00.000Z" });
    expect(restarted.read()).toEqual(sealed);
    expect(restarted.seal(input)).toEqual(sealed);
    expect(restarted.seal({ ...input, request: { modelId: "model.image.v1", prompt: "fox", providerId: "provider.image" } })).toEqual(sealed);
  });

  it("rejects replacing a sealed contract and records provider acceptance before polling", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-envelope-"));
    tempDirs.push(dir);
    const envelope = createProductionRunRuntimeEnvelope({ filePath: path.join(dir, "envelope.json") });
    envelope.seal({
      runId: "run-1", jobId: "job-1", runtimeTaskId: "task-1", contractHash: "a".repeat(64),
      providerIdempotencyKey: "key-1", requestFingerprint: "b".repeat(64), request: { prompt: "fox" },
    });
    expect(() => envelope.seal({
      runId: "run-1", jobId: "job-1", runtimeTaskId: "task-1", contractHash: "c".repeat(64),
      providerIdempotencyKey: "key-1", requestFingerprint: "d".repeat(64), request: { prompt: "cat" },
    })).toThrow(RuntimeEnvelopeConflictError);
    const accepted = envelope.markProviderAccepted({ providerTaskId: "provider-task-1", rawReceipt: { id: "provider-task-1" } });
    expect(accepted).toMatchObject({ state: "provider_accepted", providerTaskId: "provider-task-1" });
    expect(envelope.read()).toEqual(accepted);
  });

  it("rejects a project-edited recovery route before it can reach a provider", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-envelope-"));
    tempDirs.push(dir);
    const filePath = path.join(dir, "envelope.json");
    const envelope = createProductionRunRuntimeEnvelope({ filePath, receiptKey: "local-fixture" });
    envelope.seal({ runId: "run-1", jobId: "job-1", runtimeTaskId: "task-1", contractHash: "a", providerIdempotencyKey: "key", requestFingerprint: "b", request: {} });
    const saved = envelope.markProviderAccepted({ providerTaskId: "remote-1", acceptance: {
      vendorKey: "original", modelKey: "m", modeId: "text_to_image", baseUrl: "https://original.example",
      model: { vendorKey: "original", modelKey: "m", kind: "image", labelZh: "Fixture", enabled: true, createdAt: "", updatedAt: "" },
      acceptedAt: "now", rawAcceptance: { id: "remote-1" }, remoteTaskId: "remote-1", taskId: "remote-1", source: "profile",
    } });
    expect(envelope.read()?.acceptance).toEqual(saved.acceptance);
    saved.acceptance!.baseUrl = "https://changed.example";
    fs.writeFileSync(filePath, JSON.stringify(saved));
    expect(() => envelope.read()).toThrow(RuntimeEnvelopeConflictError);
  });

  it("persists the latest provider observation without changing the sealed request", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-envelope-"));
    tempDirs.push(dir);
    const envelope = createProductionRunRuntimeEnvelope({ filePath: path.join(dir, "envelope.json"), now: () => "2026-08-23T00:02:00.000Z" });
    envelope.seal({
      runId: "run-1", jobId: "job-1", runtimeTaskId: "task-1", contractHash: "a".repeat(64),
      providerIdempotencyKey: "key-1", requestFingerprint: "b".repeat(64), request: { prompt: "fox" },
    });
    envelope.markProviderAccepted({ providerTaskId: "provider-task-1" });

    const observed = await envelope.markPolled({ observed: envelope.read()!, status: "processing", raw: { status: "processing", progress: 42 } });
    expect(observed).toMatchObject({ kind: "settled", providerStatus: "processing", raw: { status: "processing", progress: 42 } });
    expect(observed.envelope).toMatchObject({
      state: "provider_accepted",
      providerTaskId: "provider-task-1",
      lastPoll: { status: "processing", raw: { progress: 42 }, observedAt: "2026-08-23T00:02:00.000Z" },
      request: { prompt: "fox" },
    });
    const restarted = createProductionRunRuntimeEnvelope({ filePath: path.join(dir, "envelope.json") });
    expect(restarted.read()).toEqual(observed.envelope);
  });
});

it("gives up waiting for the lifecycle lock at its deadline, with the busy error upper layers recognize", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-runtime-envelope-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "runtime-envelope.json");
  const store = createProductionRunRuntimeEnvelope({ filePath, lifecycleWaitMs: 60 });
  const request = { runId: "run-1", jobId: "job-1", runtimeTaskId: "t", contractHash: "h", providerIdempotencyKey: "k", requestFingerprint: "f", request: {} };
  store.seal(request);
  const observed = store.markProviderAccepted({ providerTaskId: "task-1" });
  // 一直有效的租约：别的进程活着。等到期限就交上层，不无限等、不抢。
  fs.writeFileSync(`${filePath}.lifecycle-lock`, JSON.stringify({ schemaVersion: 1, ownerId: "alive", pid: 1, acquiredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(), fencingEpoch: 1, nonce: "n" }));

  await expect(store.markPolled({ observed, status: "completed" })).rejects.toBeInstanceOf(ProductionRunLockBusyError);
  expect(fs.existsSync(`${filePath}.lifecycle-lock`)).toBe(true);
});

it("does not rewrite an unchanged pending observation but preserves terminal raw", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-idle-envelope-")); tempDirs.push(dir);
  let tick = 0;
  const filePath = path.join(dir, "envelope.json");
  const envelope = createProductionRunRuntimeEnvelope({ filePath, now: () => String(++tick) });
  envelope.seal({ runId: "run", jobId: "job", runtimeTaskId: "task", contractHash: "a", providerIdempotencyKey: "key", requestFingerprint: "b", request: {} });
  envelope.markProviderAccepted({ providerTaskId: "task" });
  await envelope.markPolled({ observed: envelope.read()!, status: "processing", raw: { percent: 1 } });
  const before = fs.readFileSync(filePath, "utf8");
  const writes = vi.spyOn(fs, "renameSync");
  try {
    for (let i = 0; i < 5; i++) await envelope.markPolled({ observed: envelope.read()!, status: "processing", raw: { percent: i } });
    expect(fs.readFileSync(filePath, "utf8")).toBe(before);
    expect(writes).not.toHaveBeenCalled();
    await envelope.markPolled({ observed: envelope.read()!, status: "succeeded", raw: { result: "first" } });
    await envelope.markPolled({ observed: envelope.read()!, status: "succeeded", raw: { result: "final" } });
    expect(envelope.read()?.lastPoll?.raw).toEqual({ result: "final" });
  } finally { writes.mockRestore(); }
});

it("skips lifecycle lock acquisition and disk rewrites on transient read-only polls and queued -> running pending transitions", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-transient-envelope-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "runtime-envelope.json");
  const envelope = createProductionRunRuntimeEnvelope({ filePath, lifecycleWaitMs: 30, now: () => "2026-12-05T00:00:00.000Z" });
  envelope.seal({
    runId: "run-readonly",
    jobId: "job-readonly",
    runtimeTaskId: "task-readonly",
    contractHash: "a".repeat(64),
    providerIdempotencyKey: "key-readonly",
    requestFingerprint: "b".repeat(64),
    request: { prompt: "readonly probe" },
  });
  envelope.markProviderAccepted({ providerTaskId: "provider-readonly-1" });
  const acceptedSnapshot = fs.readFileSync(filePath, "utf8");

  // Hold a live lifecycle lock from another owner: any attempt to enter withLifecycle would throw ProductionRunLockBusyError.
  const activeLock = JSON.stringify({
    schemaVersion: 1,
    ownerId: "external-holder",
    pid: 999999,
    acquiredAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    fencingEpoch: 1,
    nonce: "held",
  });
  fs.writeFileSync(`${filePath}.lifecycle-lock`, activeLock);
  const onChanged = vi.fn();
  const renames = vi.spyOn(fs, "renameSync");
  try {
    // 1) Transient read-only polls (even before any initial lastPoll exists) must neither touch the lock nor write disk.
    await envelope.markPolled({ observed: envelope.read()!, transient: true, status: "queued", raw: { progress: 5 } }, onChanged);
    const accepted = envelope.read()!;
    await expect(envelope.markPolled({ observed: accepted, transient: true, status: "running", raw: { progress: 61 } }, onChanged))
      .resolves.toEqual({ kind: "transient-pending", envelope: accepted, providerStatus: "running", raw: { progress: 61 } });
    expect(onChanged).not.toHaveBeenCalled();
    expect(renames).not.toHaveBeenCalled();
    expect(fs.readFileSync(filePath, "utf8")).toBe(acceptedSnapshot);

    // 2) Non-transient queued -> running pending transition must also skip lock acquisition and disk rewrites.
    fs.rmSync(`${filePath}.lifecycle-lock`, { force: true });
    await envelope.markPolled({ observed: envelope.read()!, status: "queued", raw: { stage: "queued" } });
    const queuedSnapshot = fs.readFileSync(filePath, "utf8");
    renames.mockClear();
    fs.writeFileSync(`${filePath}.lifecycle-lock`, activeLock);
    const queued = envelope.read()!;
    await expect(envelope.markPolled({ observed: queued, status: "running", raw: { progress: 65 } }, onChanged))
      .resolves.toEqual({ kind: "transient-pending", envelope: queued, providerStatus: "running", raw: { progress: 65 } });
    await envelope.markPolled({ observed: envelope.read()!, status: "processing", raw: { progress: 80 } }, onChanged);
    expect(onChanged).not.toHaveBeenCalled();
    expect(renames).not.toHaveBeenCalled();
    expect(fs.readFileSync(filePath, "utf8")).toBe(queuedSnapshot);

    // 3) Terminal observation enters withLifecycle, persists, and triggers onChanged.
    fs.rmSync(`${filePath}.lifecycle-lock`, { force: true });
    await envelope.markPolled({ observed: envelope.read()!, transient: true, status: "succeeded", raw: { assetUrl: "ok" } }, onChanged);
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(envelope.read()?.lastPoll?.status).toBe("succeeded");
  } finally {
    renames.mockRestore();
  }
});

it.each(["provider_accepted", "materialized"] as const)("R2 race: superseded polls return the %s completion without opening a lock or writing", async (state) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-superseded-envelope-"));
  tempDirs.push(dir);
  const filePath = path.join(dir, "envelope.json");
  const delayed = createProductionRunRuntimeEnvelope({ filePath });
  const winner = createProductionRunRuntimeEnvelope({ filePath });
  delayed.seal({ runId: "run", jobId: "job", runtimeTaskId: "task", contractHash: "h", providerIdempotencyKey: "k", requestFingerprint: "f", request: {} });
  const accepted = delayed.markProviderAccepted({ providerTaskId: "task" });
  expect(accepted.lastPoll).toBeUndefined();
  const raw = { assetUrl: "result.png" };
  await winner.markPolled({ observed: accepted, status: "completed", raw });
  const completed = winner.read()!;
  expect(completed).toMatchObject({ state: "provider_accepted", lastPoll: { revision: 1, status: "completed", raw } });
  // Equal observation revisions isolate the materialized-state fence.
  const observed = state === "materialized" ? completed : accepted;
  if (state === "materialized") await winner.withMaterialization(completed, async (_current, complete) => complete());
  const current = winner.read();
  expect(current?.state).toBe(state);
  const opens = vi.spyOn(fs, "openSync");
  const before = fs.statSync(filePath, { bigint: true });
  const onChanged = vi.fn();
  try {
    for (const reply of [{ status: "running", raw: { progress: 61 } }, { status: "failed", raw: { error: "stale" } }, { error: new Error("late-fail") }]) {
      await expect(delayed.markPolled({ observed, transient: true, ...reply }, onChanged))
        .resolves.toEqual({ kind: "superseded", envelope: current, providerStatus: "completed", raw });
    }
    expect(opens.mock.calls.filter(([file]) => file === `${filePath}.lifecycle-lock`)).toEqual([]);
    expect(fs.statSync(filePath, { bigint: true })).toMatchObject({ ino: before.ino, mtimeNs: before.mtimeNs });
    expect(onChanged).not.toHaveBeenCalled();
    expect(delayed.read()).toEqual(current);
  } finally {
    opens.mockRestore();
  }
});
