import { describe, expect, it, vi } from "vitest";

const lifecycle = vi.hoisted(() => ({
  active: vi.fn(), resolve: vi.fn(), fail: vi.fn(),
}));
vi.mock("../catalog/comfyuiCandidateLifecycle", () => ({
  activeComfyCandidateRevision: lifecycle.active,
  resolveComfyStagedCandidate: lifecycle.resolve,
  failComfyCandidateRevision: lifecycle.fail,
}));

import { runComfyCandidateTest } from "./comfyCandidateTest";
import type { TaskResult } from "../runtime";

const payload = {
  vendor: "candidate-vendor",
  candidate: { revisionId: "revision-1", modelKey: "workflow-1", taskKind: "text_to_video" as const },
  request: { kind: "text_to_video" as const, prompt: "test", extras: {
    modelKey: "workflow-1", comfyCertificationRevisionId: "revision-1", certifyOutput: true,
  } },
};

describe("Comfy candidate test lifecycle", () => {
  it("deduplicates repeated clicks and returns only after atomic promotion", async () => {
    lifecycle.active.mockReset().mockReturnValueOnce(null).mockReturnValue({ vendorKey: "candidate-vendor", modelKey: "workflow-1" });
    lifecycle.resolve.mockReset(); lifecycle.fail.mockReset();
    let finish!: (value: TaskResult) => void;
    const runTask = vi.fn(() => new Promise<TaskResult>((resolve) => { finish = resolve; }));
    const deps = { runTask, fetchTaskResult: vi.fn() };
    const first = runComfyCandidateTest(payload, deps);
    const second = runComfyCandidateTest(payload, deps);
    expect(second).toBe(first);
    finish({ id: "task-1", kind: "text_to_video", status: "succeeded", assets: [{ type: "video", url: "local" }], raw: {} });
    await expect(first).resolves.toMatchObject({ ok: true, revisionId: "revision-1" });
    expect(runTask).toHaveBeenCalledOnce();
    expect(lifecycle.fail).not.toHaveBeenCalled();
  });

  it("reports the remote task id before polling so the ledger can reconcile a crash", async () => {
    lifecycle.active.mockReset().mockReturnValueOnce(null).mockReturnValue({ vendorKey: "candidate-vendor", modelKey: "workflow-1" });
    const onSubmitted = vi.fn();
    await expect(runComfyCandidateTest(payload, {
      runTask: vi.fn().mockResolvedValue({
        id: "prompt-accepted-1", kind: "text_to_video", status: "succeeded", assets: [{ type: "video", url: "local" }], raw: {},
      } satisfies TaskResult),
      fetchTaskResult: vi.fn(),
      onSubmitted,
    })).resolves.toMatchObject({ ok: true, remoteTaskId: "prompt-accepted-1" });
    expect(onSubmitted).toHaveBeenCalledWith("prompt-accepted-1");
  });

  it("keeps waiting when a submitted ComfyUI workflow is still running at five minutes", async () => {
    vi.useFakeTimers();
    try {
      const startedAt = Date.now();
      const accepted: TaskResult = {
        id: "long-local-video", kind: "text_to_video", status: "queued", assets: [], raw: {},
      };
      lifecycle.active.mockReset().mockReturnValue(null);
      lifecycle.resolve.mockReset();
      lifecycle.fail.mockReset();
      const runTask = vi.fn().mockResolvedValue(accepted);
      const fetchTaskResult = vi.fn(async () => {
        if (Date.now() < startedAt + 304_000) {
          return { vendor: payload.vendor, result: { ...accepted, status: "running" as const } };
        }
        lifecycle.active.mockReturnValue({ vendorKey: payload.vendor, modelKey: "workflow-1" });
        return { vendor: payload.vendor, result: { ...accepted, status: "succeeded" as const,
          assets: [{ type: "video" as const, url: "local" }] } };
      });
      const onSubmitted = vi.fn();
      const result = runComfyCandidateTest(payload, { runTask, fetchTaskResult, onSubmitted });
      await vi.advanceTimersByTimeAsync(305_000);

      await expect(result).resolves.toMatchObject({ ok: true, remoteTaskId: accepted.id });
      expect(onSubmitted).toHaveBeenCalledExactlyOnceWith(accepted.id);
      expect(runTask).toHaveBeenCalledOnce();
      expect(lifecycle.fail).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns an idempotent success after the same revision already promoted", async () => {
    lifecycle.active.mockReset().mockReturnValue({ vendorKey: "candidate-vendor", modelKey: "workflow-1" });
    const runTask = vi.fn();
    await expect(runComfyCandidateTest(payload, { runTask, fetchTaskResult: vi.fn() })).resolves.toMatchObject({ ok: true });
    expect(runTask).not.toHaveBeenCalled();
  });

  it("reports a stale revision without cleaning a newer candidate", async () => {
    lifecycle.active.mockReset().mockReturnValue(null);
    lifecycle.resolve.mockReset().mockImplementation(() => { throw new Error("stale"); });
    lifecycle.fail.mockReset();
    await expect(runComfyCandidateTest(payload, { runTask: vi.fn(), fetchTaskResult: vi.fn() }))
      .resolves.toMatchObject({ ok: false, reasonCode: "candidate_stale" });
    expect(lifecycle.fail).not.toHaveBeenCalled();
  });

  it("uses the trusted candidate envelope to clean malformed request payloads without throwing", async () => {
    lifecycle.active.mockReset().mockReturnValue(null); lifecycle.resolve.mockReset(); lifecycle.fail.mockReset();
    const malformed = { ...payload, request: { kind: "text_to_video", prompt: "test", extras: {} } };
    await expect(runComfyCandidateTest(malformed, { runTask: vi.fn(), fetchTaskResult: vi.fn() }))
      .resolves.toMatchObject({ ok: false, revisionId: "revision-1", reasonCode: "candidate_invalid_request" });
    expect(lifecycle.fail).toHaveBeenCalledWith(expect.objectContaining({
      revisionId: "revision-1", modelKey: "workflow-1", taskKind: "text_to_video",
    }));
  });

  it.each(["failed", "throw", "poll"])("keeps an accepted candidate available for recovery on %s", async (failure) => {
    lifecycle.active.mockReset().mockReturnValue(null); lifecycle.resolve.mockReset(); lifecycle.fail.mockReset();
    const runTask = failure === "throw" ? vi.fn().mockRejectedValue(new Error("network"))
      : vi.fn().mockResolvedValue({ id: "task-1", kind: "text_to_video", status: failure === "poll" ? "queued" : "failed", assets: [], raw: {} });
    const fetchTaskResult = failure === "poll" ? vi.fn().mockRejectedValue(new Error("poll network")) : vi.fn();
    const sleep = vi.fn().mockResolvedValue(undefined);
    await expect(runComfyCandidateTest(payload, { runTask, fetchTaskResult, sleep, timeoutMs: 2_000 }))
      .resolves.toMatchObject({ ok: false, revisionId: "revision-1" });
    if (failure === "poll") expect(lifecycle.fail).not.toHaveBeenCalled();
    else expect(lifecycle.fail).toHaveBeenCalledWith(expect.objectContaining({ revisionId: "revision-1" }));
  });

  it("times out a provider submission that never settles, cleans the exact staged revision and frees it for another try", async () => {
    lifecycle.active.mockReset().mockReturnValue(null); lifecycle.resolve.mockReset(); lifecycle.fail.mockReset();
    const runTask = vi.fn(() => new Promise<TaskResult>(() => undefined));

    await expect(runComfyCandidateTest(payload, {
      runTask,
      fetchTaskResult: vi.fn(),
      timeoutMs: 10,
    })).resolves.toMatchObject({ ok: false, revisionId: "revision-1", reasonCode: "candidate_timeout" });
    expect(lifecycle.fail).toHaveBeenCalledWith(expect.objectContaining({ revisionId: "revision-1" }));

    const secondRun = vi.fn().mockResolvedValue({
      id: "task-2", kind: "text_to_video", status: "failed", assets: [], raw: {},
    } satisfies TaskResult);
    await expect(runComfyCandidateTest(payload, { runTask: secondRun, fetchTaskResult: vi.fn() }))
      .resolves.toMatchObject({ ok: false });
    expect(secondRun).toHaveBeenCalledOnce();
  });
});
