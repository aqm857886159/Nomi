import { describe, expect, it, vi } from "vitest";
import { createCanvasShotSettledBell } from "./canvasShotSettledBell";
import type { ProductionJob, ProductionJobStatus, ProductionRun } from "../productionRun/productionRunTypes";

const STATUSES: readonly ProductionJobStatus[] = [
  "planned", "authorization_required", "authorized", "submit_intent_persisted", "submitting", "provider_accepted", "polling",
  "retry_wait", "downloading", "validating_technical", "validating_content", "ready", "adopted", "submission_unknown",
  "reconciling", "needs_attention", "cancel_requested", "cancelled_remote", "detached", "too_late",
];
const CODES = [undefined, "provider_rejected", "output_retrieval_failed", "provider_status_unknown"];
const HANDLES = [undefined, "task-1"];

const job = (jobId: string, attempt: number, status: ProductionJobStatus, errorCode?: string, providerTaskId?: string) =>
  ({ jobId, attempt, stageId: "generate", createdAt: `2026-10-24T00:00:0${attempt}.000Z`, status, errorCode, providerTaskId }) as ProductionJob;

function rings(jobs: ProductionJob[]): boolean {
  const notifySettled = vi.fn(() => new Promise(() => undefined));
  const bell = createCanvasShotSettledBell({
    identity: () => ({ lease: { immutableProjectUuid: "u", projectGeneration: 1 } as never, projectRoot: "/nowhere" }),
    notifySettled,
    notifyWithdrawn: async () => undefined,
  });
  const run = { runId: "canvas-r1", projectId: "p", origin: { nodeId: "n" }, jobs } as unknown as ProductionRun;
  bell.handedOff("p", run.runId);
  bell.followRunChange(run);
  return notifySettled.mock.calls.length > 0;
}

describe("画布单镜：哪种收尾才摇", () => {
  it("只摇出了片和确定失败；每种作业状态 × 错误码 × 有无任务号", () => {
    const rung = STATUSES.flatMap((status) => CODES.flatMap((code) => HANDLES.flatMap((handle) =>
      rings([job("a", 1, status, code, handle)]) ? [`${status}|${code ?? "-"}|${handle ? "task" : "-"}`] : [])));
    expect(rung).toEqual([
      ...["ready", "adopted"].flatMap((status) => CODES.flatMap((code) => HANDLES.map((handle) => `${status}|${code ?? "-"}|${handle ? "task" : "-"}`))),
      "needs_attention|-|-", "needs_attention|-|task",
      "needs_attention|provider_rejected|-", "needs_attention|provider_rejected|task",
      "needs_attention|output_retrieval_failed|-",
      "needs_attention|provider_status_unknown|-",
    ]);
  });
  it("最新一笔收尾、旧一笔还开着：不摇", () => {
    expect(rings([job("a", 1, "polling"), job("b", 2, "ready")])).toBe(false);
    expect(rings([job("a", 1, "submission_unknown"), job("b", 2, "needs_attention", "provider_rejected")])).toBe(false);
  });
});
