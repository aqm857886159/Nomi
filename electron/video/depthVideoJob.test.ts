import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  pendingBytes: 49_600_000,
  ensureCalls: 0,
  ensureImpl: null as null | ((options: { onProgress?: (p: { assetId: string; fileName: string; doneBytes: number; totalBytes: number }) => void; signal?: AbortSignal }) => Promise<void>),
  resolveImpl: null as null | ((signal?: AbortSignal) => Promise<{ filePath: string; cleanup: () => void }>),
  cleanupCalls: 0,
  spawnCalls: 0,
  frameCount: 2,
  simulateDiskFullOnWrite: false,
  holdExtraction: null as null | ((child: EventEmitter & { kill: () => boolean }, framesDir: string) => void),
}));

vi.mock("../export/ffmpegRunner", () => ({
  resolveFfmpegPath: () => "/mock/ffmpeg",
}));

vi.mock("../export/mediaProbe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../export/mediaProbe")>()),
  resolveFfprobePath: () => "/mock/ffprobe",
}));

vi.mock("../export/ensureExecutable", () => ({
  ensureExecutable: () => undefined,
}));

vi.mock("./extractVideoFrame", () => ({
  resolveVideoLocalPath: vi.fn(async (_url: string, _projectId: string, signal?: AbortSignal) => {
    if (state.resolveImpl) return state.resolveImpl(signal);
    return {
      filePath: __filename, // 量宽高那一处要求源文件真在盘上（spawn 是假的，内容不读）
      cleanup: () => {
        state.cleanupCalls += 1;
      },
    };
  }),
}));

vi.mock("./depthVideoModelCache", () => ({
  pendingVideoDepthDownloadBytes: () => state.pendingBytes,
  ensureVideoDepthModels: vi.fn(async (_assets: unknown, options: { onProgress?: (p: { assetId: string; fileName: string; doneBytes: number; totalBytes: number }) => void; signal?: AbortSignal } = {}) => {
    state.ensureCalls += 1;
    if (state.ensureImpl) return state.ensureImpl(options);
  }),
}));

vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  return {
    ...actual,
    spawn: vi.fn((binary: string, args: string[]) => {
      state.spawnCalls += 1;
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        stdin: PassThrough;
        kill: () => boolean;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = new PassThrough();
      child.kill = vi.fn(() => {
        queueMicrotask(() => child.emit("close", 1));
        return true;
      });

      const lastArg = args[args.length - 1] ?? "";
      if (!binary.includes("ffprobe") && !lastArg.includes("f_%04d.jpg") && state.simulateDiskFullOnWrite) {
        child.stdin.write = (() => {
          queueMicrotask(() => {
            child.stderr.emit("data", "No space left on device");
            child.stdin.destroy();
            child.emit("close", 1);
          });
          return false;
        }) as typeof child.stdin.write;
      }

      queueMicrotask(() => {
        if (binary.includes("ffprobe")) {
          child.stdout.emit(
            "data",
            JSON.stringify({
              streams: [{ codec_type: "video", width: 1280, height: 720 }],
              format: { duration: "1.0" },
            }),
          );
          child.emit("close", 0);
          return;
        }
        if (lastArg.includes("f_%04d.jpg")) {
          const outDir = path.dirname(lastArg);
          if (state.holdExtraction) {
            state.holdExtraction(child, outDir);
            return;
          }
          for (let i = 1; i <= state.frameCount; i += 1) {
            fs.writeFileSync(path.join(outDir, `f_${String(i).padStart(4, "0")}.jpg`), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
          }
          child.emit("close", 0);
          return;
        }
        if (state.simulateDiskFullOnWrite) return;
        child.stdin.on("finish", () => {
          fs.writeFileSync(lastArg, Buffer.from([0, 0, 0, 24]));
          child.emit("close", 0);
        });
      });
      return child;
    }),
  };
});

import {
  VideoDepthJobError,
  cancelVideoDepthJob,
  disposeAllVideoDepthJobs,
  prepareVideoDepthJob,
  writeVideoDepthFrames,
} from "./depthVideoJob";

function deferred<T = void>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("depthVideoJob per-project mutex before download and extraction", () => {
  beforeEach(() => {
    disposeAllVideoDepthJobs();
    state.pendingBytes = 49_600_000;
    state.ensureCalls = 0;
    state.ensureImpl = null;
    state.resolveImpl = null;
    state.cleanupCalls = 0;
    state.spawnCalls = 0;
    state.frameCount = 2;
    state.simulateDiskFullOnWrite = false;
    state.holdExtraction = null;
  });

  afterEach(() => {
    disposeAllVideoDepthJobs();
  });

  it("rejects a second prepare in the same project immediately while weight download is still running, without starting a second download", async () => {
    const downloadEntered = deferred<void>();
    const downloadGate = deferred<void>();
    state.ensureImpl = async () => {
      downloadEntered.resolve();
      await downloadGate.promise;
    };

    const first = prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-1", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    await downloadEntered.promise;

    const second = prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-2", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    second.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 25));
    const callsDuringFirstDownload = state.ensureCalls;
    downloadGate.resolve();
    const prepared = await first;
    cancelVideoDepthJob({ jobId: prepared.jobId });
    await second
      .then((res) => cancelVideoDepthJob({ jobId: res.jobId }))
      .catch(() => undefined);

    expect(callsDuringFirstDownload).toBe(1);
    await expect(second).rejects.toMatchObject({
      name: "VideoDepthJobError",
      code: "already-running",
      retryable: false,
    });
    expect(prepared.totalFrames).toBe(2);
  });

  it("releases the project lock when weight download fails so retrying immediately succeeds", async () => {
    let attempt = 0;
    state.ensureImpl = async () => {
      attempt += 1;
      if (attempt === 1) throw new Error("network reset during weight stream");
    };

    await expect(
      prepareVideoDepthJob(
        { projectId: "proj-1", nodeId: "node-1", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
        () => undefined,
      ),
    ).rejects.toBeInstanceOf(VideoDepthJobError);
    expect(state.cleanupCalls).toBe(1);

    const retry = await prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-2", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    expect(retry.totalFrames).toBe(2);
    expect(state.ensureCalls).toBe(2);
    cancelVideoDepthJob({ jobId: retry.jobId });
  });

  it("aborts in-flight weight download and releases the project lock when cancelled mid-download", async () => {
    const downloadEntered = deferred<void>();
    const fallbackRelease = deferred<void>();
    let observedSignal: AbortSignal | undefined;
    state.ensureImpl = ({ signal }) =>
      new Promise<void>((resolve, reject) => {
        observedSignal = signal;
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        void fallbackRelease.promise.then(resolve);
        downloadEntered.resolve();
      });

    let emittedJobId = "";
    const first = prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-1", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      (event) => {
        if (event.jobId) emittedJobId = event.jobId;
      },
    );
    first.catch(() => undefined);
    await downloadEntered.promise;
    expect(emittedJobId).not.toBe("");

    cancelVideoDepthJob({ jobId: "node-1" });
    try {
      expect(observedSignal?.aborted).toBe(true);
      await expect(first).rejects.toThrow();
    } finally {
      fallbackRelease.resolve();
      await first.catch(() => undefined);
    }

    state.ensureImpl = null;
    const second = await prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-2", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    expect(second.totalFrames).toBe(2);
    cancelVideoDepthJob({ jobId: second.jobId });
  });

  it("scopes the mutex per project so another project is not blocked while proj-1 downloads", async () => {
    const downloadEntered = deferred<void>();
    const downloadGate = deferred<void>();
    state.ensureImpl = async () => {
      if (state.ensureCalls === 1) {
        downloadEntered.resolve();
        await downloadGate.promise;
      }
    };

    const p1 = prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-1", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    await downloadEntered.promise;

    const p2 = await prepareVideoDepthJob(
      { projectId: "proj-2", nodeId: "node-9", sourceUrl: "nomi-local://asset/proj-2/b.mp4" },
      () => undefined,
    );
    expect(p2.totalFrames).toBe(2);
    cancelVideoDepthJob({ jobId: p2.jobId });

    downloadGate.resolve();
    const prepared1 = await p1;
    cancelVideoDepthJob({ jobId: prepared1.jobId });
  });

  it("U031: rejects promptly and frees the project mutex when encoder dies under stdin backpressure (disk full)", async () => {
    const prepared = await prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-1", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    state.simulateDiskFullOnWrite = true;

    await expect(
      Promise.race([
        writeVideoDepthFrames({ jobId: prepared.jobId, frames: [new Uint8Array(64)] }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("drain-hang-timeout")), 400)),
      ]),
    ).rejects.toMatchObject({ name: "VideoDepthJobError", code: "media-failed" });

    state.simulateDiskFullOnWrite = false;
    const retry = await prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-2", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    expect(retry.totalFrames).toBe(2);
    cancelVideoDepthJob({ jobId: retry.jobId });
  });

  it("aborts in-flight source resolution on disposeAllVideoDepthJobs, never spawns ffprobe/ffmpeg, and runs cleanup once", async () => {
    const resolveEntered = deferred<void>();
    const resolveGate = deferred<{ filePath: string; cleanup: () => void }>();
    let observedSignal: AbortSignal | undefined;
    state.resolveImpl = (signal) => {
      observedSignal = signal;
      resolveEntered.resolve();
      return resolveGate.promise;
    };

    const pending = prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-1", sourceUrl: "https://example.com/clip.mp4" },
      () => undefined,
    );
    await resolveEntered.promise;
    disposeAllVideoDepthJobs();
    expect(observedSignal?.aborted).toBe(true);

    resolveGate.resolve({
      filePath: "/mock/late.mp4",
      cleanup: () => {
        state.cleanupCalls += 1;
      },
    });
    await expect(pending).rejects.toMatchObject({ name: "VideoDepthJobError", code: "media-failed" });
    expect(state.spawnCalls).toBe(0);
    expect(state.cleanupCalls).toBe(1);
  });

  it("disposes cancelled mid-download sessions idempotently so source cleanup executes exactly once", async () => {
    const downloadEntered = deferred<void>();
    const downloadGate = deferred<void>();
    state.ensureImpl = ({ signal }) =>
      new Promise<void>((resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        void downloadGate.promise.then(resolve);
        downloadEntered.resolve();
      });

    const pending = prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-1", sourceUrl: "nomi-local://asset/proj-1/a.mp4" },
      () => undefined,
    );
    await downloadEntered.promise;
    cancelVideoDepthJob({ jobId: "node-1" });
    downloadGate.resolve();
    await expect(pending).rejects.toBeInstanceOf(VideoDepthJobError);
    expect(state.cleanupCalls).toBe(1);
  });

  it.each(["EBUSY", "EPERM"])(
    "defers source unlink and workDir cleanup until extraction child closes so %s locks leave zero orphaned files",
    async (code) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-depth-cancel-test-"));
      const sourcePath = path.join(root, "nomi-relay-src-test.mp4");
      const extractionStarted = deferred<{
        child: EventEmitter & { kill: () => boolean };
        framesDir: string;
      }>();

      const tmpdir = vi.spyOn(os, "tmpdir").mockReturnValue(root);
      const realUnlink = fs.unlinkSync;
      const attempts: string[] = [];
      let childOpen = false;
      let jobId = "";

      const unlink = vi.spyOn(fs, "unlinkSync").mockImplementation((file) => {
        if (file === sourcePath) {
          attempts.push(childOpen ? "open" : "closed");
          if (childOpen) {
            throw Object.assign(new Error(`${code}: source is still open`), { code, syscall: "unlink", path: sourcePath });
          }
        }
        realUnlink(file);
      });

      state.resolveImpl = async () => {
        fs.writeFileSync(sourcePath, Buffer.from([0, 0, 0, 24]));
        return {
          filePath: sourcePath,
          cleanup: () => {
            try {
              fs.unlinkSync(sourcePath);
            } catch {
              // extractVideoFrame cleanup swallows best-effort unlink errors.
            }
          },
        };
      };

      state.holdExtraction = (child, framesDir) => {
        childOpen = true;
        child.kill = vi.fn(() => true);
        child.once("close", () => {
          childOpen = false;
        });
        fs.writeFileSync(path.join(framesDir, "f_0001.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
        extractionStarted.resolve({ child, framesDir });
      };

      const pending = prepareVideoDepthJob(
        { projectId: "proj-1", nodeId: "node-1", sourceUrl: "https://example.com/clip.mp4" },
        (event) => {
          jobId = event.jobId;
        },
      );
      pending.catch(() => undefined);

      let extractionChild: EventEmitter | undefined;
      try {
        const { child, framesDir } = await extractionStarted.promise;
        extractionChild = child;

        expect(jobId).not.toBe("");
        expect(fs.existsSync(sourcePath)).toBe(true);
        expect(fs.existsSync(path.join(framesDir, "f_0001.jpg"))).toBe(true);

        cancelVideoDepthJob({ jobId });

        expect(child.kill).toHaveBeenCalledTimes(1);
        expect(childOpen).toBe(true);
        // Zero premature unlink attempts while FFmpeg still holds the file handle.
        expect(attempts).toEqual([]);
        expect(fs.existsSync(sourcePath)).toBe(true);
        expect(fs.existsSync(framesDir)).toBe(true);

        childOpen = false;
        child.emit("close", 1);

        await expect(pending).rejects.toMatchObject({ name: "VideoDepthJobError", code: "media-failed" });

        expect(attempts).toEqual(["closed"]);
        expect(fs.existsSync(sourcePath)).toBe(false);
        expect(fs.readdirSync(root)).toEqual([]);
      } finally {
        if (childOpen && extractionChild) {
          childOpen = false;
          extractionChild.emit("close", 1);
        }
        await pending.catch(() => undefined);
        unlink.mockRestore();
        tmpdir.mockRestore();
        fs.rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("awaits deferred child-close cleanup during disposeAllVideoDepthJobs before resolving quit drain", async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "nomi-depth-quit-drain-test-"));
    const sourcePath = path.join(root, "nomi-relay-src-quit.mp4");
    const extractionStarted = deferred<{
      child: EventEmitter & { kill: () => boolean };
      framesDir: string;
    }>();
    const tmpdir = vi.spyOn(os, "tmpdir").mockReturnValue(root);
    let childOpen = false;

    state.resolveImpl = async () => {
      fs.writeFileSync(sourcePath, Buffer.from([0, 0, 0, 24]));
      return {
        filePath: sourcePath,
        cleanup: () => {
          fs.unlinkSync(sourcePath);
        },
      };
    };

    state.holdExtraction = (child, framesDir) => {
      childOpen = true;
      child.kill = vi.fn(() => true);
      child.once("close", () => {
        childOpen = false;
      });
      fs.writeFileSync(path.join(framesDir, "f_0001.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
      extractionStarted.resolve({ child, framesDir });
    };

    const pending = prepareVideoDepthJob(
      { projectId: "proj-1", nodeId: "node-1", sourceUrl: "https://example.com/clip.mp4" },
      () => undefined,
    );
    pending.catch(() => undefined);

    let extractionChild: EventEmitter | undefined;
    try {
      const { child } = await extractionStarted.promise;
      extractionChild = child;

      let drainResolved = false;
      const drain = disposeAllVideoDepthJobs().then(() => {
        drainResolved = true;
      });
      await Promise.resolve();
      await Promise.resolve();

      expect(child.kill).toHaveBeenCalledTimes(1);
      expect(drainResolved).toBe(false);
      expect(fs.existsSync(sourcePath)).toBe(true);

      childOpen = false;
      child.emit("close", 1);
      await drain;

      expect(drainResolved).toBe(true);
      expect(fs.existsSync(sourcePath)).toBe(false);
      expect(fs.readdirSync(root)).toEqual([]);
      await expect(pending).rejects.toMatchObject({ name: "VideoDepthJobError", code: "media-failed" });
    } finally {
      if (childOpen && extractionChild) {
        childOpen = false;
        extractionChild.emit("close", 1);
      }
      await pending.catch(() => undefined);
      tmpdir.mockRestore();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
