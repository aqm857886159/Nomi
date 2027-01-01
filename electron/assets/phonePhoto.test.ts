import type { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

type MockWorker = EventEmitter & { terminate: ReturnType<typeof vi.fn> };

const state = vi.hoisted(() => ({
  workers: [] as MockWorker[],
  onWorker: null as null | ((worker: MockWorker) => void),
  terminateImpl: () => Promise.resolve(0),
  ffmpegImpl: null as null | ((signal?: AbortSignal, consume?: (bytes: Buffer) => Promise<void>) =>
    Promise<{ code: number; stdout: string; stderr: string }>),
  writeJpeg: async (_bytes: Buffer): Promise<void> => undefined,
}));

vi.mock("node:worker_threads", async () => {
  const { EventEmitter: NodeEventEmitter } = await import("node:events");
  class FakeWorker extends NodeEventEmitter {
    terminate = vi.fn(() => state.terminateImpl());
    constructor() {
      super();
      state.workers.push(this);
      state.onWorker?.(this);
    }
  }
  return { Worker: FakeWorker };
});

vi.mock("../export/ffmpegRunner", () => ({
  resolveFfmpegPath: () => "/mock/ffmpeg",
}));

vi.mock("../export/mediaProbe", () => ({
  runBoundedProcess: vi.fn(async (_cmd: string, _args: string[], options?: {
    signal?: AbortSignal;
    onStdoutChunk?: (bytes: Buffer) => Promise<void>;
  }) => {
    if (state.ffmpegImpl) return state.ffmpegImpl(options?.signal, options?.onStdoutChunk);
    return { code: 0, stdout: "", stderr: "" };
  }),
}));

vi.mock("./scratchCleanup", () => ({
  writePhotoScratch: vi.fn(async (
    _dir: string,
    name: string,
    write: (file: string, handle: { writeFile: (data: Buffer) => Promise<void> }) => Promise<unknown>,
  ) => {
    const file = `/mock/${name}`;
    const value = await write(file, { writeFile: state.writeJpeg });
    return { file, value };
  }),
}));

import { phonePhotoToJpeg } from "./phonePhoto";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("phonePhotoToJpeg worker abort and cleanup", () => {
  beforeEach(() => {
    state.workers.length = 0;
    state.onWorker = null;
    state.terminateImpl = () => Promise.resolve(0);
    state.ffmpegImpl = null;
    state.writeJpeg = async () => undefined;
  });

  it("waits for worker.terminate() to settle before rejecting on abort", async () => {
    const spawned = deferred<MockWorker>();
    const terminateGate = deferred<number>();
    state.onWorker = (worker) => spawned.resolve(worker);
    state.terminateImpl = () => terminateGate.promise;

    const controller = new AbortController();
    let settled = false;
    const pending = phonePhotoToJpeg("/mock/photo.heic", "/mock/dir", controller.signal);
    void pending.then(() => { settled = true; }, () => { settled = true; });

    const worker = await spawned.promise;
    const reason = new Error("user-stop");
    controller.abort(reason);
    expect(worker.terminate).toHaveBeenCalledTimes(1);

    worker.emit("exit", 1);
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);

    terminateGate.resolve(1);
    await expect(pending).rejects.toBe(reason);
  });

  it("absorbs worker.terminate() rejection without triggering an unhandled rejection", async () => {
    const spawned = deferred<MockWorker>();
    state.onWorker = (worker) => spawned.resolve(worker);
    state.terminateImpl = () => Promise.reject(new Error("worker already terminated"));

    const unhandled: unknown[] = [];
    const onUnhandled = (error: unknown) => { unhandled.push(error); };
    process.on("unhandledRejection", onUnhandled);
    try {
      const controller = new AbortController();
      const pending = phonePhotoToJpeg("/mock/photo.heic", "/mock/dir", controller.signal);
      await spawned.promise;
      const reason = new Error("cancelled");
      controller.abort(reason);
      await expect(pending).rejects.toBe(reason);
      await Promise.resolve();
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("detaches the abort listener as soon as decode finishes so later aborts do not terminate a finished worker", async () => {
    state.onWorker = (worker) => {
      queueMicrotask(() => worker.emit("message", { width: 2, height: 2, colorProfile: null }));
    };
    const controller = new AbortController();
    state.ffmpegImpl = async () => {
      controller.abort(new Error("stop-during-ffmpeg"));
      throw new Error("stop-during-ffmpeg");
    };
    await expect(phonePhotoToJpeg("/mock/photo.heic", "/mock/dir", controller.signal)).rejects.toThrow("stop-during-ffmpeg");
    expect(state.workers).toHaveLength(1);
    expect(state.workers[0]!.terminate).not.toHaveBeenCalled();
  });

  it("keeps the JPEG scratch owner alive after the process deadline until the file write settles", async () => {
    const entered = deferred();
    const writeGate = deferred();
    const processDeadline = Object.assign(new Error("process deadline"), { code: "process_cleanup_failed" });
    state.onWorker = (worker) => {
      queueMicrotask(() => worker.emit("message", { width: 2, height: 2, colorProfile: null }));
    };
    state.writeJpeg = () => { entered.resolve(); return writeGate.promise; };
    state.ffmpegImpl = async (_signal, consume) => {
      void consume?.(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      throw processDeadline;
    };
    let settled = false;
    const result = phonePhotoToJpeg("/mock/photo.heic", "/mock/dir")
      .catch(error => { settled = true; return error; });
    try {
      await entered.promise;
      await new Promise<void>(resolve => setImmediate(resolve));
      expect(settled).toBe(false);
    } finally { writeGate.resolve(); }
    await expect(result).resolves.toBe(processDeadline);
  });

  it.each(["message", "error"] as const)(
    "ignores late worker %s events once abort has started worker.terminate()",
    async (lateEvent) => {
      const spawned = deferred<MockWorker>();
      const terminateGate = deferred<number>();
      state.onWorker = (worker) => spawned.resolve(worker);
      state.terminateImpl = () => terminateGate.promise;

      const controller = new AbortController();
      let settled = false;
      const pending = phonePhotoToJpeg("/mock/photo.heic", "/mock/dir", controller.signal);
      void pending.then(() => { settled = true; }, () => { settled = true; });

      const worker = await spawned.promise;
      const reason = new Error("user-stop-barrier");
      controller.abort(reason);
      expect(worker.terminate).toHaveBeenCalledTimes(1);

      if (lateEvent === "message") {
        worker.emit("message", { width: 2, height: 2, colorProfile: null });
      } else {
        worker.emit("error", new Error("late-worker-error"));
      }
      await Promise.resolve();
      await Promise.resolve();
      expect(settled).toBe(false);

      terminateGate.resolve(1);
      await expect(pending).rejects.toBe(reason);
    },
  );
});
