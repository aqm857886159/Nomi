import { describe, expect, it, vi } from "vitest";

import { observeSingleShotGeneration } from "./singleShotGenerationObserver";
import { notifyNetworkWake } from "../shared/retryPolicy";
import { VendorRequestError } from "../shared/vendorFailure";

describe("single-shot generation observation", () => {
  it("stops between polls when its lifecycle signal is aborted", async () => {
    const controller = new AbortController();
    let releaseSleep!: () => void;
    const sleep = vi.fn(() => new Promise<void>((resolve) => { releaseSleep = resolve; }));
    const submission = {
      poll: vi.fn(async () => ({
        operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
        providerStatus: "processing", nextAction: "poll" as const,
      })),
      materialize: vi.fn(),
    };
    const pending = observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      signal: controller.signal,
      sleep,
      pollHorizonMs: 10_000,
      initialDelayMs: 100,
      maxDelayMs: 100,
    });
    await vi.waitFor(() => expect(sleep).toHaveBeenCalledTimes(1));
    controller.abort();
    releaseSleep();

    await expect(pending).resolves.toMatchObject({ nextAction: "observe", aborted: true, polls: 1 });
    expect(submission.materialize).not.toHaveBeenCalled();
  });

  it("returns an aborted observation before reading with an already aborted signal", async () => {
    const controller = new AbortController();
    controller.abort(NaN);
    const submission = { poll: vi.fn(), materialize: vi.fn() };

    await expect(observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      signal: controller.signal,
    })).resolves.toMatchObject({ nextAction: "observe", aborted: true, polls: 0 });
    expect(submission.poll).not.toHaveBeenCalled();
  });

  it("does not materialize a completed poll after the lifecycle epoch is stale", async () => {
    let current = true;
    const submission = {
      poll: vi.fn(async () => {
        current = false;
        return {
          operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
          providerStatus: "completed", nextAction: "materialize" as const,
        };
      }),
      materialize: vi.fn(),
    };

    await expect(observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      isCurrent: () => current,
      pollHorizonMs: 1_000,
    })).resolves.toMatchObject({ nextAction: "observe", aborted: true, polls: 1 });
    expect(submission.materialize).not.toHaveBeenCalled();
  });

  it("uses only the durable poll/materialize seam during recovery", async () => {
    const start = vi.fn(() => { throw new Error("recovery must never submit"); });
    const submission = {
      start,
      poll: vi.fn(async () => ({
        operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
        providerStatus: "completed", nextAction: "materialize" as const,
      })),
      materialize: vi.fn(async () => ({
        operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
        artifactId: "artifact-1", contentHash: "hash-1", nextAction: "completed" as const,
      })),
    };

    await expect(observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      pollHorizonMs: 1_000,
    })).resolves.toMatchObject({ nextAction: "completed" });
    expect(submission.poll).toHaveBeenCalledTimes(1);
    expect(submission.materialize).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
  });

  it("polls a submitted job, materializes its output, then notifies the canvas owner", async () => {
    const calls: string[] = [];
    const submission = {
      poll: vi.fn(async () => {
        calls.push("poll");
        return {
          operationId: "op-1",
          runId: "op-1",
          jobId: "job-1",
          providerTaskId: "task-1",
          providerStatus: "completed",
          nextAction: "materialize" as const,
        };
      }),
      materialize: vi.fn(async () => {
        calls.push("materialize");
        return {
          operationId: "op-1",
          runId: "op-1",
          jobId: "job-1",
          providerTaskId: "task-1",
          artifactId: "artifact-1",
          contentHash: "hash-1",
          nextAction: "completed" as const,
        };
      }),
    };

    const result = await observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      onMaterialized: async () => { calls.push("canvas"); },
      sleep: async () => { calls.push("sleep"); },
      pollHorizonMs: 1_000,
    });

    expect(result.nextAction).toBe("completed");
    expect(calls).toEqual(["poll", "materialize", "canvas"]);
    expect(submission.poll).toHaveBeenCalledTimes(1);
    expect(submission.materialize).toHaveBeenCalledTimes(1);
  });

  it("continues observing a pending provider without submitting again", async () => {
    const statuses = ["processing", "completed"];
    const sleep = vi.fn(async () => undefined);
    const submission = {
      poll: vi.fn(async () => ({
        operationId: "op-1",
        runId: "op-1",
        jobId: "job-1",
        providerTaskId: "task-1",
        providerStatus: statuses.shift()!,
        nextAction: statuses.length === 0 ? "materialize" as const : "poll" as const,
      })),
      materialize: vi.fn(async () => ({
        operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
        artifactId: "artifact-1", contentHash: "hash-1", nextAction: "completed" as const,
      })),
    };

    await expect(observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      sleep,
      pollHorizonMs: 1_000,
      initialDelayMs: 1,
      maxDelayMs: 1,
    })).resolves.toMatchObject({ nextAction: "completed", polls: 2 });
    expect(submission.poll).toHaveBeenCalledTimes(2);
    expect(submission.materialize).toHaveBeenCalledTimes(1);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("leaves failed observation for attention and never invents an artifact", async () => {
    const submission = {
      poll: vi.fn(async () => ({
        operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
        providerStatus: "failed", nextAction: "attention" as const,
      })),
      materialize: vi.fn(),
    };

    await expect(observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      pollHorizonMs: 1_000,
    })).resolves.toMatchObject({ nextAction: "attention", polls: 1 });
    expect(submission.materialize).not.toHaveBeenCalled();
  });

  it("doubles, caps and clips the wait while still observing at the boundary", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const submission = {
      poll: vi.fn(async () => ({
        operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
        providerStatus: "processing", nextAction: "poll" as const,
      })),
      materialize: vi.fn(),
    };
    await expect(observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      now: () => clock,
      sleep,
      pollHorizonMs: 49,
      initialDelayMs: 10,
      maxDelayMs: 15,
    })).resolves.toMatchObject({ nextAction: "observe", polls: 5 });
    expect(sleep.mock.calls.flat()).toEqual([10, 15, 15, 9]);
    expect(submission.materialize).not.toHaveBeenCalled();
  });

  it("pollHorizon 按墙钟计：poll 的 HTTP 往返也消耗预算，不只累计 sleep", async () => {
    // 修复前：elapsed 只 += waitMs，两次 3000ms 的 poll 往返不占预算，观察窗被拉长。
    let clock = 0;
    const submission = {
      poll: vi.fn(async () => {
        clock += 3_000; // 模拟单次 poll 挂 3s（网络慢/上游排队）
        return {
          operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
          providerStatus: "processing", nextAction: "poll" as const,
        };
      }),
      materialize: vi.fn(),
    };
    const result = await observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      sleep: async () => { clock += 1; },
      now: () => clock,
      pollHorizonMs: 10_000,
      initialDelayMs: 1,
      maxDelayMs: 1,
    });
    expect(result.nextAction).toBe("observe");
    // 墙钟口径：第 4 次 poll 后已 12000ms > 10000ms，停——而不是让 sleep 只攒 3ms。
    expect(submission.poll.mock.calls.length).toBe(4);
  });

  it("pauses horizon while system is offline and resumes immediately on system resume wake without submitting", async () => {
    vi.useFakeTimers();
    try {
      let online = false;
      const submission = {
        poll: vi.fn(async () => ({
          operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
          providerStatus: "completed", nextAction: "materialize" as const,
        })),
        materialize: vi.fn(async () => ({
          operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
          artifactId: "artifact-1", contentHash: "hash-1", nextAction: "completed" as const,
        })),
      };
      const pending = observeSingleShotGeneration({
        submission,
        input: { projectId: "project-1", operationId: "op-1" },
        isOnline: () => online,
        pollHorizonMs: 10_000,
        initialDelayMs: 5_000,
        maxDelayMs: 15_000,
      });
      await vi.advanceTimersByTimeAsync(65_000);
      expect(submission.poll).not.toHaveBeenCalled();
      online = true;
      notifyNetworkWake("resume");
      await vi.advanceTimersByTimeAsync(0);
      await expect(pending).resolves.toMatchObject({ nextAction: "completed", polls: 1 });
      expect(submission.materialize).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps ticking horizon when online and provider stays unreachable, then exits to attention with lastError", async () => {
    let clock = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const unreachable = Object.assign(new TypeError("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED", syscall: "connect" }),
    });
    const submission = {
      poll: vi.fn(async () => {
        throw unreachable;
      }),
      materialize: vi.fn(),
    };
    const result = await observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      isOnline: () => true,
      now: () => clock,
      sleep,
      pollHorizonMs: 25,
      initialDelayMs: 10,
      maxDelayMs: 10,
    });
    expect(result.nextAction).toBe("attention");
    expect(result.lastError).toBe(unreachable);
    expect(clock).toBe(25);
    expect(submission.poll).toHaveBeenCalledTimes(4);
  });

  it("still yields observe for rekick when a healthy slow task hits a brief transient error near horizon", async () => {
    let clock = 0;
    let calls = 0;
    const sleep = vi.fn(async (ms: number) => { clock += ms; });
    const submission = {
      poll: vi.fn(async () => {
        calls += 1;
        if (calls <= 2) {
          return {
            operationId: "op-1", runId: "op-1", jobId: "job-1", providerTaskId: "task-1",
            providerStatus: "processing", nextAction: "poll" as const,
          };
        }
        throw Object.assign(new TypeError("fetch failed"), {
          cause: Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), { code: "ECONNREFUSED", syscall: "connect" }),
        });
      }),
      materialize: vi.fn(),
    };
    const result = await observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      isOnline: () => true,
      now: () => clock,
      sleep,
      pollHorizonMs: 25,
      initialDelayMs: 10,
      maxDelayMs: 10,
    });
    expect(result.nextAction).toBe("observe");
    expect(result.polls).toBe(2);
    expect(clock).toBe(25);
  });

  it("stops immediately when provider explicitly reports HTTP 404 task not found", async () => {
    const notFound = new VendorRequestError("Provider request failed (HTTP 404)", {
      vendorKey: "apimart", method: "GET", url: "https://api.apimart.ai/v1/tasks/missing",
      httpStatus: 404, upstreamMsg: "task not found", category: "input", retryable: false,
    });
    const submission = {
      poll: vi.fn(async () => { throw notFound; }),
      materialize: vi.fn(),
    };
    await expect(observeSingleShotGeneration({
      submission,
      input: { projectId: "project-1", operationId: "op-1" },
      pollHorizonMs: 10_000,
    })).rejects.toBe(notFound);
    expect(submission.poll).toHaveBeenCalledTimes(1);
  });
});
