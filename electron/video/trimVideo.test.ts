import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { listProjectAssets } from "../runtime";

const validMp4 = fs.readFileSync(path.join(__dirname, "../../tests/ux/fixtures/real-shot-640x360.mp4"));

type MockChild = EventEmitter & {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: ReturnType<typeof vi.fn>;
};

const state = vi.hoisted(() => ({
  cleanupCalls: 0,
  probeCalls: 0,
  spawnCalls: 0,
  resolveImpl: null as null | ((signal?: AbortSignal) => Promise<{ filePath: string; cleanup: () => void }>),
  probeImpl: null as null | ((signal?: AbortSignal) => Promise<{ durationSeconds: number } | null>),
  spawnImpl: null as null | ((args: string[], child: MockChild) => void),
}));

vi.mock("../export/ensureExecutable", () => ({
  ensureExecutable: () => undefined,
}));

vi.mock("../export/mediaProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../export/mediaProbe")>()),
  probeMediaMetadata: vi.fn(async (_filePath: string, options?: { signal?: AbortSignal }) => {
    state.probeCalls += 1;
    if (state.probeImpl) return state.probeImpl(options?.signal);
    return { durationSeconds: 10 };
  }),
}));

vi.mock("./extractVideoFrame", () => ({
  resolveVideoLocalPath: vi.fn(async (_url: string, _projectId: string, signal?: AbortSignal) => {
    if (state.resolveImpl) return state.resolveImpl(signal);
    return {
      filePath: "/mock/source.mp4",
      cleanup: () => {
        state.cleanupCalls += 1;
      },
    };
  }),
}));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawn: vi.fn((_binary: string, args: string[], options?: unknown) => {
      const isTrimSpawn = Array.isArray(args) && String(args[args.length - 1] ?? "").endsWith(".mp4");
      if (!isTrimSpawn) return actual.spawn(_binary, args, options as never);
      state.spawnCalls += 1;
      const child = new EventEmitter() as MockChild;
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = vi.fn(() => {
        queueMicrotask(() => child.emit("close", 1));
        return true;
      });
      if (state.spawnImpl) {
        state.spawnImpl(args, child);
      } else {
        queueMicrotask(() => {
          fs.writeFileSync(args[args.length - 1]!, validMp4);
          child.emit("close", 0);
        });
      }
      return child;
    }),
  };
});

import { cancelTrimJob, trimVideoToAsset } from "./trimVideo";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("trimVideoToAsset cancellation and resource cleanup", () => {
  let world: World;
  let restore: () => void;
  let basePayload: {
    videoUrl: string;
    startSeconds: number;
    endSeconds: number;
    projectId: string;
    jobId: string;
  };

  const writtenAssetCount = () => listProjectAssets({ projectId: basePayload.projectId }).items.length;

  beforeEach(() => {
    world = buildWorld({ builtinSeeds: false, projects: [{ name: "trim", payload: {} }] });
    restore = world.activate();
    const project = world.projects[0] as { id: string };
    basePayload = {
      videoUrl: "https://example.com/clip.mp4",
      startSeconds: 1,
      endSeconds: 4,
      projectId: project.id,
      jobId: "trim-1",
    };
    state.cleanupCalls = 0;
    state.probeCalls = 0;
    state.spawnCalls = 0;
    state.resolveImpl = null;
    state.probeImpl = null;
    state.spawnImpl = null;
  });

  afterEach(() => {
    restore();
    world.cleanup();
  });

  it("aborts in-flight source resolution on cancel without probing or spawning ffmpeg", async () => {
    const entered = deferred<void>();
    let observedSignal: AbortSignal | undefined;
    state.resolveImpl = (signal) =>
      new Promise((_resolve, reject) => {
        observedSignal = signal;
        signal?.addEventListener("abort", () => reject(new Error("fetch aborted")), { once: true });
        entered.resolve();
      });

    const pending = trimVideoToAsset(basePayload);
    await entered.promise;
    expect(cancelTrimJob(basePayload.jobId)).toBe(true);
    expect(observedSignal?.aborted).toBe(true);

    await expect(pending).rejects.toMatchObject({ name: "TrimVideoError" });
    expect(state.probeCalls).toBe(0);
    expect(state.spawnCalls).toBe(0);
    expect(writtenAssetCount()).toBe(0);

    state.resolveImpl = null;
    const retried = await trimVideoToAsset(basePayload);
    expect(retried.url).toContain(`nomi-local://asset/${basePayload.projectId}/`);
    expect(writtenAssetCount()).toBe(1);
  });

  it("aborts probeMediaMetadata on cancel instead of swallowing cancellation and spawning ffmpeg", async () => {
    const entered = deferred<void>();
    let observedSignal: AbortSignal | undefined;
    state.probeImpl = (signal) =>
      new Promise((_resolve, reject) => {
        observedSignal = signal;
        signal?.addEventListener("abort", () => reject(new Error("probe aborted")), { once: true });
        entered.resolve();
      });

    const pending = trimVideoToAsset(basePayload);
    await entered.promise;
    expect(cancelTrimJob(basePayload.jobId)).toBe(true);
    expect(observedSignal?.aborted).toBe(true);

    await expect(pending).rejects.toMatchObject({ name: "TrimVideoError" });
    expect(state.spawnCalls).toBe(0);
    expect(state.cleanupCalls).toBe(1);
    expect(writtenAssetCount()).toBe(0);
  });

  it("removes the abort listener on spawn error and kills ffmpeg with SIGKILL on cancel without publishing", async () => {
    let removeSpy: ReturnType<typeof vi.spyOn> | undefined;
    state.probeImpl = async (signal) => {
      if (signal) removeSpy = vi.spyOn(signal, "removeEventListener");
      return { durationSeconds: 10 };
    };
    state.spawnImpl = (_args, child) => {
      queueMicrotask(() => child.emit("error", new Error("spawn ENOENT")));
    };

    await expect(trimVideoToAsset(basePayload)).rejects.toThrow("spawn ENOENT");
    expect(removeSpy?.mock.calls.filter(([type]: unknown[]) => type === "abort")).toHaveLength(1);
    expect(state.cleanupCalls).toBe(1);
    expect(writtenAssetCount()).toBe(0);

    const started = deferred<void>();
    let spawnedChild: MockChild | undefined;
    state.probeImpl = null;
    state.spawnImpl = (_args, child) => {
      spawnedChild = child;
      started.resolve();
    };
    const pending = trimVideoToAsset(basePayload);
    await started.promise;
    expect(cancelTrimJob(basePayload.jobId)).toBe(true);
    await expect(pending).rejects.toMatchObject({ name: "TrimVideoError" });
    expect(spawnedChild?.kill).toHaveBeenCalledWith("SIGKILL");
    expect(state.cleanupCalls).toBe(2);
    expect(writtenAssetCount()).toBe(0);
  });
});
