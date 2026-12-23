import { describe, expect, it } from "vitest";
import { createOfferEndTable, offerEnd, type ShotEnd } from "./productionOfferEnd";
import type { GenerationHandOver, ProductionJob, ProductionJobStatus, ProductionRun } from "../productionRun/productionRunTypes";

const NOW = "2026-10-24T00:00:00.000Z";
const job = (status: ProductionJobStatus, extra: Partial<ProductionJob> = {}) =>
  ({ jobId: "j", attempt: 1, stageId: "generate", createdAt: NOW, status, ...extra }) as ProductionJob;
const canvasRun = (runId: string, ...jobs: ProductionJob[]) => ({ runId, projectId: "p", jobs }) as unknown as ProductionRun;

type Outcome = NonNullable<GenerationHandOver["settled"]>["outcome"];
const handOver = (shotId: string, outcome?: Outcome, extra: Record<string, unknown> = {}, canvasRunId = `canvas-${shotId}`): GenerationHandOver => ({
  shotId, by: "gesture", at: NOW, canvasRunId, ...(outcome ? { settled: { at: NOW, outcome, ...extra } } : {}),
});
const closed = { at: NOW, by: "handed_to_canvas" as const };
const offer = (presentationId: string | undefined, handOvers: GenerationHandOver[], extra: Record<string, unknown> = {}) =>
  ({ presentationId, shotIds: handOvers.map((entry) => entry.shotId), openedAt: NOW, fromGate: 0, handOvers, closed, ...extra });
function run(presentations: unknown[], extra: Record<string, unknown> = {}): ProductionRun {
  return { runId: "r", projectId: "p", gates: [], jobs: [], generationPlan: { operationId: "op", candidate: { candidateId: "c" }, presentations, ...extra } } as unknown as ProductionRun;
}
const ends = (runs: Record<string, ProductionRun>) => createOfferEndTable((_projectId, runId) => runs[runId] ?? null);
const only = (status: ProductionJobStatus, extra: Partial<ProductionJob> = {}, outcome: Outcome = "accepted") =>
  ends({ "canvas-s1": canvasRun("canvas-s1", job(status, extra)) }).of(run([offer("o1", [handOver("s1", outcome)])]))[0]!;

describe("附表一：账本状态归到哪", () => {
  it.each<[ProductionJobStatus, Partial<ProductionJob>, ShotEnd | "none"]>([
    ["ready", {}, "done"], ["adopted", {}, "done"],
    ["needs_attention", { errorCode: "provider_rejected" }, "failed"],
    ["too_late", {}, "failed"],
    ["needs_attention", { errorCode: "output_retrieval_failed", providerTaskId: "t" }, "unretrieved"],
    ["submission_unknown", {}, "unknown"], ["reconciling", {}, "unknown"],
    ["cancel_requested", {}, "cancelled"], ["cancelled_remote", {}, "cancelled"],
    ["detached", {}, "none"],
    ["polling", {}, "running"], ["planned", {}, "running"], ["authorized", {}, "running"], ["downloading", {}, "running"],
  ])("%s %o → %s", (status, extra, expected) => {
    const result = only(status, extra);
    expect(result.shots.map((shot) => shot.end)).toEqual(expected === "none" ? [] : [expected]);
    expect(result.ended).toBe(expected !== "running");
  });

  it("交接写的结论：结果未知、没发出去、被停下的要说；他自己去掉、取消、打字收走的不数", () => {
    const [result] = ends({}).of(run([offer("o1", [
      handOver("s1", "unknown"), handOver("s2", "not_sent"),
      handOver("s3", "withdrawn", { withdrawnBy: "stopped" }), handOver("s4", "withdrawn", { withdrawnBy: "removed" }),
      handOver("s5", "withdrawn", { withdrawnBy: "user_closed" }), handOver("s6", "withdrawn", { withdrawnBy: "user_wrote" }),
    ])]));
    expect(result).toEqual({ presentationId: "o1", ended: true, shots: [
      { shotId: "s1", end: "unknown" }, { shotId: "s2", end: "not_sent" }, { shotId: "s3", end: "not_sent" },
    ] });
  });

  it("他自己点了不生成的镜不数；出价还开着没有结论", () => {
    const table = ends({ "canvas-s1": canvasRun("canvas-s1", job("ready")) });
    const removed = offer("o1", [handOver("s1", "accepted")], { shotIds: ["s1", "s2"], removed: [{ shotId: "s2", at: NOW }] });
    expect(table.of(run([removed]))[0]!.shots).toEqual([{ shotId: "s1", end: "done" }]);
    expect(table.of(run([offer("o2", [handOver("s1", "accepted")], { closed: undefined })]))).toEqual([]);
  });

  it("10 镜 2 败 1 待取回：这一批到头（待取回不许让它永远不到头）", () => {
    const shots = Array.from({ length: 10 }, (_, index) => `s${index + 1}`);
    const runs = Object.fromEntries(shots.map((shotId, index) => [`canvas-${shotId}`, canvasRun(`canvas-${shotId}`,
      index < 2 ? job("needs_attention", { errorCode: "provider_rejected" })
        : index === 2 ? job("needs_attention", { errorCode: "output_retrieval_failed", providerTaskId: "t" }) : job("ready"))]));
    const [result] = ends(runs).of(run([offer("o1", shots.map((shotId) => handOver(shotId, "accepted")))]));
    expect(result!.ended).toBe(true);
    expect(result!.shots.map((shot) => shot.end).sort()).toEqual([...Array(7).fill("done"), "failed", "failed", "unretrieved"].sort());
  });

  it("同一份草稿出两次价：按批号取，第二批在跑不挡第一批到头", () => {
    const source = run([offer("o1", [handOver("s1", "accepted")]), offer("o2", [handOver("s1", "accepted", {}, "canvas-again")])]);
    const all = ends({ "canvas-s1": canvasRun("canvas-s1", job("ready")), "canvas-again": canvasRun("canvas-again", job("polling")) }).of(source);
    expect(all.map((entry) => [entry.presentationId, entry.ended])).toEqual([["o1", true], ["o2", false]]);
  });

  it("旧数据没编号：照读盘时的补法按号取得到", () => {
    expect(offerEnd(run([offer(undefined, [handOver("s1", "not_sent")])]), "op:presentation:1", () => undefined)?.shots).toEqual([{ shotId: "s1", end: "not_sent" }]);
  });

  it("画布上自己拿走的看认领记着的那一笔；旧认领没记是哪一笔就不数", () => {
    const source = run([offer("o1", [], { shotIds: ["s1", "s2"] })], {
      shots: [{ shotId: "s1", claim: { by: "canvas", via: "node", presentationId: "o1", canvasRunId: "canvas-mine" } }, { shotId: "s2", claim: { by: "canvas" } }],
    });
    expect(ends({ "canvas-mine": canvasRun("canvas-mine", job("ready")) }).of(source)[0]!.shots).toEqual([{ shotId: "s1", end: "done" }]);
  });

  it("制作流程批过的镜看制作 Run 自己那一笔", () => {
    const gate = { gateId: "g", scope: "budget_envelope", status: "approved", authorizationDigest: "d", authorizationEnvelope: { jobs: [{ shotId: "s1", jobId: "j" }] } };
    const source = { ...run([offer("o1", [], { shotIds: ["s1"] })], { shots: [{ shotId: "s1" }] }), gates: [gate],
      jobs: [job("ready", { authorizationDigest: "d", metadata: { shotId: "s1" } })] } as unknown as ProductionRun;
    expect(ends({}).of(source)[0]).toEqual({ presentationId: "o1", ended: true, shots: [{ shotId: "s1", end: "done" }] });
  });

  it("只在第一次读盘；之后账本事件带着 Run 来改那一格", () => {
    let reads = 0;
    const table = createOfferEndTable(() => { reads += 1; return canvasRun("canvas-s1", job("polling")); });
    const source = run([offer("o1", [handOver("s1", "accepted")])]);
    expect(table.of(source)[0]!.ended).toBe(false);
    table.follow(canvasRun("canvas-s1", job("ready")));
    expect(table.of(source)[0]).toMatchObject({ ended: true, shots: [{ end: "done" }] });
    expect(reads).toBe(1);
  });
});
