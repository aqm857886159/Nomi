import { copyFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verbToTransportCall } from "../agentLane/laneVerbTransport";
import { canvasRunRecordIdOf } from "../productionRun/canvasShotRunIndex";
import { createSeenWriteMemory, stamp } from "../shared/agentCapabilities/seenWrite";
import { OPERATION_ID, PROJECT_ID, lease, now, registry, receiptOfCanvasRun, resetSpendFixture, shotsDraft, spendWorld, type SpendWorld } from "./agentPanelSpendConfirmTestUtils";
import { applyAgentRevision, intentStampMeta } from "../../src/workbench/capability/landedShotIntent";
import { normalizeCatalogTaskResults } from "../../src/workbench/generationCanvas/runner/catalogTaskResultParse";
import { createPiGenerationTransportAdapterForTest } from "./generationPlanning.testkit";
import { withFixedCatalog } from "./generationFixedCatalog.testkit";
import { createGenerationPlanningHandler } from "./mcpGenerationTools";
import { hasAgentStoryboardDesign } from "../../src/workbench/creation/storyboard/agentStoryboardDesign";
import { useGenerationCanvasStore } from "../../src/workbench/generationCanvas/store/generationCanvasStore";
import { listNodeResultVersions, setNodeMainResultPatch } from "../../src/workbench/generationCanvas/model/nodeResultLifecycle";
import { attachShotResult } from "../../src/workbench/capability/multiShotCanvasLanding";

const binding = { projectId: PROJECT_ID, immutableProjectUuid: lease.immutableProjectUuid, projectGeneration: lease.projectGeneration };
vi.mock("../../src/workbench/project/projectCanvasReadSurface", () => ({
  withProjectAction: (fn: (context: unknown) => unknown) => fn({ binding, assertCurrent() {}, signal: new AbortController().signal }),
}));

afterEach(() => {
  useGenerationCanvasStore.setState({ nodes: [], edges: [] });
  resetSpendFixture();
});

const image = (id: string) => ({ id, url: "nomi-local://asset/project-1/" + id + ".png", type: "image" as const, createdAt: 1 });
const revised = "纸船靠岸，暖色逆光";

async function fixture() {
  const world = spendWorld();
  await shotsDraft(world, [{}, {}, {}], false);
  const before = world.renderer.nodeOf("shot-1")!;
  await world.operations.patch(PROJECT_ID, OPERATION_ID, { prompt: revised }, now(), "shot-1");
  await world.canvasLanding.settleCanvasLanding(PROJECT_ID);
  const edited = world.renderer.nodeOf("shot-1")!;
  expect(edited).toMatchObject({ nodeId: before.nodeId, prompt: revised, candidateRevision: before.candidateRevision + 1 });

  // An existing result on a canvas card need not have been paid by this draft's offer ledger.
  // The spend fixture owns transport and the simulated vendor. Mirror its landed nodes for the real renderer lookup.
  useGenerationCanvasStore.setState({ edges: [], nodes: [...world.renderer.nodes.values()].map(node => ({
    id: node.nodeId, title: node.shotId, prompt: node.prompt, kind: node.kind, position: { x: 0, y: 0 },
    meta: { productionRunId: node.runId, productionShotId: node.shotId, productionCandidateRevision: node.candidateRevision },
  })) });
  for (const shotId of ["shot-1", "shot-2"]) {
    const nodeId = world.renderer.nodeOf(shotId)!.nodeId;
    expect(attachShotResult({ nodeId, result: image(shotId + "-old") })).toEqual({ attached: true, nodeId });
  }
  const call = canvasTools(world);
  const present = (args: unknown) => call("generate", args);
  return { world, present, edited, current: () => useGenerationCanvasStore.getState().nodes.find(n => n.id === edited.nodeId)! };
}

function canvasTools(world: SpendWorld) {
  const planning = createGenerationPlanningHandler(withFixedCatalog({
    registry, now, operations: world.operations,
    requestRenderer: async (op, data) => {
      if (op !== "storyboard.has-design") throw new Error(op);
      return hasAgentStoryboardDesign(data as Record<string, unknown>);
    },
  }));
  const adapter = createPiGenerationTransportAdapterForTest(binding, {
    planning, leaseFor: () => lease, draftLanding: world.canvasLanding.draftLandingOutcome, approvalPolicy: () => ({ mode: "request" }),
  });
  let seq = 0;
  return (toolName: "generate" | "update_shots", args: unknown, context?: Parameters<typeof adapter.tryExecute>[2]) => {
    const translated = verbToTransportCall({ toolName, toolCallId: "call-" + (++seq), args }, []);
    if (translated?.lane !== "generation") throw new Error(toolName + " not routed");
    return adapter.tryExecute(translated.call, new AbortController().signal, context);
  };
}

const graph = useGenerationCanvasStore.getState;

// Read the actual accepted hand-over. Poll through the Run owner and land only its returned asset.
async function receive(world: SpendWorld, nodeId: string, count: number, prompt: string) {
  await world.renderer.drain();
  expect(world.renderer.dispatchErrors).toEqual([]);
  expect(world.vendor.executes).toHaveLength(count);
  const offers = world.run().generationPlan!.presentations!;
  expect(offers).toHaveLength(count);
  const offer = offers.at(-1)!;
  expect(offer.handOvers).toMatchObject([{ shotId: "shot-1", by: "gesture", settled: { outcome: "accepted" } }]);
  const runId = offer.handOvers![0]!.canvasRunId!;
  const runRecordId = canvasRunRecordIdOf(runId);
  const taskId = "image-" + count;
  expect(receiptOfCanvasRun(world, runId)).toMatchObject({ decidedBy: "human:gesture" });
  expect(world.vendor.executes.at(-1)!.request).toMatchObject({
    prompt, extras: { nodeId, productionRunId: OPERATION_ID, productionShotId: "shot-1", idempotencyKey: runRecordId },
  });
  expect(world.run(runId).jobs).toMatchObject([{ status: "provider_accepted", providerTaskId: taskId }]);
  graph().appendNodeRun(nodeId, { id: runRecordId, status: "running", taskId });
  const reply = await world.canvas.runs.poll({ projectId: PROJECT_ID, runRecordId, senderId: world.canvas.senderId });
  if (reply?.kind !== "text_to_image" || reply.status !== "succeeded") throw new Error("missing successful canvas receipt");
  const [asset] = reply.assets;
  if (asset?.type !== "image" || reply.assets.length !== 1) throw new Error("expected one returned image");
  expect(reply.id).toBe(taskId);
  expect(world.run(runId)).toMatchObject({ status: "completed", jobs: [{ status: "ready", providerTaskId: taskId }] });
  const [result] = normalizeCatalogTaskResults({
    id: reply.id, kind: reply.kind, status: reply.status, raw: reply.raw, assets: [{ type: asset.type, url: asset.url }],
  }, graph().nodes.find(node => node.id === nodeId)!);
  expect(attachShotResult({ nodeId, runId: runRecordId, result })).toEqual({ attached: true, nodeId });
  expect(world.pending()).toBeUndefined();
  return { runId, result, offer };
}

describe("canvas retake follows the card all the way to consent", () => {
  it("keeps the first submitted Run when a later edit is confirmed twice and v1 is selected again", async () => {
    const world = spendWorld();
    // Distinct URLs in this fixture's own project. The vendor accepts now and answers on poll.
    world.vendor.answer = async n => {
      const id = "image-" + n;
      const dir = join(world.root, "assets");
      await copyFile(join(dir, "out.png"), join(dir, id + ".png"));
      return { id, kind: "text_to_image", status: "queued", assets: [] };
    };
    world.vendor.poll = id => ({ id, kind: "text_to_image", status: "succeeded",
      assets: [{ type: "image", url: "nomi-local://asset/" + PROJECT_ID + "/assets/" + id + ".png" }] });

    const original = "纸船漂过水洼，冷光";
    await shotsDraft(world, [{ prompt: original }], false);
    const { nodeId, shotId, candidateRevision, modelKey, vendor, parameters } = world.renderer.nodeOf("shot-1")!;
    const wire = () => world.renderer.payloads.at(-1)!.shots[0]!;
    const current = () => graph().nodes.find(node => node.id === nodeId)!;
    // Mirror the landing once. Keep the node, its runs and its versions across both turns.
    useGenerationCanvasStore.setState({ edges: [], nodes: [{
      id: nodeId, kind: "image", position: { x: 0, y: 0 }, title: wire().title ?? shotId, prompt: wire().prompt,
      meta: { productionRunId: OPERATION_ID, productionShotId: shotId, productionCandidateRevision: candidateRevision,
        ...parameters, modelKey, modelVendor: vendor, ...intentStampMeta(wire()) },
    }] });
    const call = canvasTools(world);
    const named = { shotIds: [nodeId] };
    const memory = createSeenWriteMemory({ ...binding, sessionId: "retake-session" });
    const editReader = { origin: memory.origin, capture: memory.capture, show: vi.fn() };
    expect(await call("generate", named, { turnId: "initial", editReader })).toMatchObject({ ok: true, result: { shots: [shotId] } });
    const first = world.pending()!;
    expect(first.shots).toMatchObject([{ nodeId, shotId, offer: "undecided" }]);
    expect(world.vendor.executes).toHaveLength(0);
    expect(await world.generate(undefined, first)).toMatchObject({ ok: true });
    const v1 = await receive(world, nodeId, 1, original);
    // The image has no authored title. Editing its prompt also changes the derived title.
    const seen = current();
    expect(seen).toMatchObject({ title: original, prompt: original, result: { id: v1.result.id, versionNo: 1 } });

    const target = ["draft", OPERATION_ID, shotId] as const;
    memory.delivered([
      { target, field: "prompt", coverage: "full", stamp: stamp(seen.prompt) },
      { target, field: "title", coverage: "full", stamp: stamp(seen.title) },
    ]);
    const turn = { turnId: "retake", editReader };
    const edit = await call("update_shots", { operationId: OPERATION_ID, items: [{ shotId: nodeId, prompt: revised }] }, turn);
    expect(editReader.show).not.toHaveBeenCalled();
    expect(edit).toMatchObject({ ok: true, result: { editedShots: [{ shotId, changedFields: ["prompt"] }] } });
    await world.canvasLanding.settleCanvasLanding(PROJECT_ID);
    const change = wire();
    expect(change).toMatchObject({ shotId, prompt: revised, candidate: { revision: candidateRevision + 1 } });
    applyAgentRevision(current(), current(), change, new Map(), { productionCandidateRevision: change.candidate!.revision }, fn => fn());
    expect(current()).toMatchObject({ prompt: revised, result: { id: v1.result.id } });
    expect(world.pending()).toBeUndefined();
    expect(await call("generate", { operationId: OPERATION_ID }, turn)).toMatchObject({ ok: false, code: "generation_input_invalid" });
    expect(world.pending()).toBeUndefined();
    expect(world.run().generationPlan!.presentations).toEqual([v1.offer]);

    expect(await call("generate", { ...named, anotherTake: true }, turn)).toMatchObject({ ok: true, result: { shots: [shotId] } });
    const fresh = world.pending()!;
    expect(fresh.shots).toMatchObject([{ nodeId, shotId, offer: "undecided" }]);
    expect(fresh.quoteId).not.toBe(first.quoteId);
    expect(await world.generate(undefined, first)).toMatchObject({ ok: false, message: "generation_quote_changed" });
    expect(world.vendor.executes).toHaveLength(1);
    world.renderer.holdDispatch();
    const click = () => world.generate(undefined, fresh);
    expect(await Promise.all([click(), click()])).toMatchObject([{ ok: true }, { ok: false, message: "generation_quote_changed" }]);
    expect(world.renderer.queuedDispatches()).toBe(1);
    world.renderer.releaseDispatch();
    const v2 = await receive(world, nodeId, 2, revised);
    expect(v2.runId).not.toBe(v1.runId);
    expect(v2.result.url).not.toBe(v1.result.url);
    expect(world.vendor.fetches).toEqual(["image-1", "image-2"]);
    expect(graph().nodes).toMatchObject([{ id: nodeId, result: { id: v2.result.id, versionNo: 2 } }]);
    graph().setNodeMainResult(nodeId, v1.result.id);
    expect(current().result).toMatchObject({ id: v1.result.id, url: v1.result.url, versionNo: 1 });
    expect(listNodeResultVersions(current()).map(v => [v.id, v.versionNo])).toEqual([[v2.result.id, 2], [v1.result.id, 1]]);
    expect(await world.generate(undefined, fresh)).toMatchObject({ ok: false });
    await world.renderer.drain();
    expect(world.sentShots()).toEqual([shotId, shotId]);
    expect(world.run(v1.runId)).toMatchObject({ status: "completed", jobs: [{ providerTaskId: v1.result.taskId, status: "ready" }] });
    expect(world.run().generationPlan!.presentations).toEqual([v1.offer, v2.offer]);
  });

  it("never offers or submits a completed sibling when only the remainder was requested", async () => {
    const { world, present } = await fixture();
    expect(await present({ operationId: OPERATION_ID })).toMatchObject({ ok: true, result: { shots: ["shot-3"] } });
    expect(world.pending()?.shots.map(s => s.shotId)).toEqual(["shot-3"]);
    expect(world.vendor.executes).toHaveLength(0);
    expect(await world.generate()).toMatchObject({ ok: true });
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-3"]);
  });

  it("quotes and sends the revised card exactly once, and the simulated return appends a switchable version", async () => {
    const { world, present, edited, current } = await fixture();
    expect(await present({ shotIds: [edited.nodeId], anotherTake: true })).toMatchObject({ ok: true, result: { shots: ["shot-1"] } });
    const quote = world.pending()!;
    expect(quote.shots.map(s => [s.shotId, s.nodeId])).toEqual([["shot-1", edited.nodeId]]);
    expect(world.vendor.executes).toHaveLength(0);
    const inputStamp = stamp("gesture input for shot-1")!;
    const gesture = { ...world.identityOf(quote), handOverRevision: quote.handOverRevision,
      shotIds: ["shot-1"], inputStamps: { "shot-1": inputStamp } };
    expect(await world.card.handOverShots(gesture)).toMatchObject({ ok: true });
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-1"]);
    expect(world.renderer.handOverCalls[0]?.shots).toEqual([
      expect.objectContaining({ shotId: "shot-1", nodeId: edited.nodeId, inputStamp, canvasStamp: expect.stringMatching(/^sha256-/) }),
    ]);
    const { request } = world.vendor.executes[0]!;
    expect(request).toMatchObject({ prompt: revised, extras: { nodeId: edited.nodeId, productionShotId: "shot-1" } });
    const nodeId = String(request.extras?.nodeId);
    expect(attachShotResult({ nodeId, result: image("retake") })).toEqual({ attached: true, nodeId });
    expect(listNodeResultVersions(current()).map(v => [v.id, v.versionNo])).toEqual([["retake", 2], ["shot-1-old", 1]]);
    expect(setNodeMainResultPatch(current(), "shot-1-old")?.result?.id).toBe("shot-1-old");
  });

  it("点了有图的镜、没写「再出一版」：一张不报价，说得出哪一镜已有图；写了才报价，没改过字也算", async () => {
    const { world, present } = await fixture();
    const [first, second, third] = ["shot-1", "shot-2", "shot-3"].map(shotId => world.renderer.nodeOf(shotId)!.nodeId);
    expect(await present({ shotIds: [first] })).toMatchObject({ ok: true, result: { status: "nothing_to_generate", shots: [], leftOut: [{ shotId: first, reason: "done" }] } });
    expect(world.pending()).toBeUndefined();

    expect(await present({ shotIds: [first, third] })).toMatchObject({ ok: true, result: { shots: ["shot-3"], leftOut: [{ shotId: first, reason: "done" }] } });
    expect(world.pending()?.shots.map(s => s.shotId)).toEqual(["shot-3"]);

    const again = await present({ shotIds: [second], anotherTake: true });
    expect(again).toMatchObject({ ok: true, result: { shots: ["shot-2"] } });
    expect(again).not.toHaveProperty("result.leftOut");
    expect(world.pending()?.shots.map(s => s.shotId)).toEqual(["shot-2"]);
    expect(world.vendor.executes, "他还没点头").toHaveLength(0);
  });

  it("同一镜他复制成两张卡：不替他挑，写了「再出一版」也不报价", async () => {
    const { world, present, edited } = await fixture();
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: [...nodes, { ...nodes.find(n => n.id === edited.nodeId)!, id: "copy-1" }] }));
    const refused = await present({ shotIds: [edited.nodeId], anotherTake: true });
    expect(refused).toMatchObject({ ok: false, code: "generation_input_invalid" });
    expect(JSON.stringify(refused)).toContain(`nomi:canvas/${edited.nodeId}, nomi:canvas/copy-1`);
    // 只点着复制出来的（或他自己放的）那一张：说清在哪儿点，带一个点得过去的链接。
    const his = await present({ shotIds: ["copy-1"], anotherTake: true });
    expect(his).toMatchObject({ ok: false, code: "generation_input_invalid" });
    expect(JSON.stringify(his)).toContain("Generate below that card makes another version, with a link he can click: nomi:canvas/copy-1");
    expect(world.pending()).toBeUndefined();
  });

  it("他定了稿的那张：写了「再出一版」也不动，说得出是因为定稿", async () => {
    const { world, present, edited } = await fixture();
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: nodes.map(n => n.id === edited.nodeId ? { ...n, meta: { ...n.meta, frozen: { at: 1 } } } : n) }));
    expect(await present({ shotIds: [edited.nodeId], anotherTake: true })).toMatchObject({ ok: true, result: { status: "nothing_to_generate", leftOut: [{ shotId: edited.nodeId, reason: "frozen" }] } });
    expect(world.pending()).toBeUndefined();
  });

  it("does not reinterpret a retained hand edit as a successful prompt change, even with the new revision", async () => {
    const { world, present, edited, current } = await fixture();
    const prompt = "手写镜头，不要替换";
    world.renderer.editNode(edited.nodeId, { prompt });
    useGenerationCanvasStore.setState(({ nodes }) => ({ nodes: nodes.map(n => n.id === edited.nodeId ? { ...n, prompt } : n) }));
    const before = world.run();
    expect(await present({ shotIds: [edited.nodeId], anotherTake: true })).toMatchObject({ ok: false, code: "generation_input_invalid" });
    expect(current().prompt).toBe(prompt);
    expect(world.pending()).toBeUndefined();
    expect(world.run()).toEqual(before);
    expect(world.vendor.executes).toHaveLength(0);
  });
});
