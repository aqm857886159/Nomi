import fs from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { waitForProduction } from "../productionRun/productionRunTestHelpers";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";
import { CANVAS_TEST_PROJECT as projectId, canvasTestRequest, setupCanvasShots, vendorRefusal } from "./canvasShotTestUtils";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function batch(count: number) {
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: `node-${i}`, kind: "image", prompt: `shot ${i}`, meta: { modelKey: "img-model", size: 512 },
  }));
  const shots = nodes.map(({ id: nodeId, prompt }, index) => ({
    nodeId, runRecordId: `row-${index}`, vendor: "acme",
    approved: { requests: [canvasTestRequest(nodeId, prompt, { size: 512 })] as const, awaits: [] },
  }));
  const prices = new Map<string, number>();
  const options: Parameters<typeof setupCanvasShots>[0] = {
    readProject: () => ({ id: projectId, immutableProjectUuid: "uuid-1", projectGeneration: 1, revision: 3,
      payload: { generationCanvas: { nodes, edges: [] } } }) as unknown as WorkspaceProjectRecordV2,
    quote: ({ vendorKey, modelKey, request }) => {
      const nodeId = String(request.extras?.nodeId);
      const amount = prices.get(nodeId) ?? 5;
      // Public USD quotes have no ledger amount. A comparison of ledger fields alone misses this change.
      return nodeId === "node-3"
        ? { known: false, line: { vendorKey, modelKey, price: { origin: "snapshot", kind: "estimate",
          unit: "usd", usd: amount, source: "published rate", asOf: "2026-12-01" } } }
        : { known: true, amount, line: { vendorKey, modelKey, price: { origin: "catalog", kind: "estimate",
          unit: "credits", credits: amount, source: "catalog" } } };
    },
  };
  const first = setupCanvasShots(options);
  roots.push(first.root);
  first.vendor.answer = async call => ({ id: `accepted-${call}`, kind: "text_to_image", status: "queued", assets: [], raw: {} });
  const { runIds } = first.runs.consent({ projectId, shots, senderId: first.senderId, gesture: first.gesture });
  const take = (i: number) => first.take(shots[i]!.nodeId, shots[i]!.runRecordId);
  const restart = () => setupCanvasShots({ ...options, root: first.root });
  return { first, shots, runIds, batchId: runIds[0]!, take, restart, nodes, prices };
}

it("restores five waiting shots behind six accepted tasks and submits each of eleven exactly once", async () => {
  const { first, shots, batchId, take, restart } = batch(11);
  await Promise.all(shots.slice(0, 6).map((_, i) => take(i)));
  expect(first.vendor.executes).toHaveLength(6);
  first.runs.pauseBatch(projectId, batchId);
  first.runs.moveToFront(projectId, batchId, "node-10");
  const next = restart();
  next.vendor.answer = async call => ({ id: `resumed-${call}`, kind: "text_to_image", status: "queued", assets: [], raw: {} });
  next.runs.recoverOrphans(projectId);
  next.runs.recoverOrphans(projectId);
  expect(next.observed).toHaveLength(6);
  const snapshot = next.runs.queueSnapshot(projectId);
  expect(snapshot.batches).toMatchObject([{ id: batchId, total: 11, paused: true }]);
  expect(snapshot.entries.filter(entry => entry.state === "queued").map(entry => entry.nodeId))
    .toEqual(["node-10", "node-6", "node-7", "node-8", "node-9"]);
  expect(JSON.stringify(snapshot)).not.toContain("prompt");
  const poll = (i: number) => next.runs.poll({ projectId, runRecordId: shots[i]!.runRecordId, senderId: next.senderId });
  await poll(0);
  expect(next.vendor.executes).toHaveLength(0);
  next.runs.moveToFront(projectId, batchId, "node-9");
  next.runs.resumeBatch(projectId, batchId);
  await waitForProduction(() => next.observed.length >= 7);
  expect(next.vendor.executes.map(call => call.request.prompt)).toEqual(["shot 9"]);
  for (let i = 1; i < 6; i++) await poll(i);
  await waitForProduction(() => next.observed.length === 11);
  for (let i = 6; i < 11; i++) await poll(i);
  const again = restart();
  again.runs.recoverOrphans(projectId);
  expect(again.vendor.executes).toEqual([]);
  expect(next.runs.queueSnapshot(projectId).entries.map(entry => entry.state)).toEqual(Array(11).fill("success"));
  const sent = [...first.vendor.executes, ...next.vendor.executes];
  expect(sent.map(entry => entry.request.prompt).sort()).toEqual(shots.map(row => row.approved.requests[0].prompt).sort());
  expect(next.vendor.fetches.filter(id => id.startsWith("accepted-"))).toHaveLength(6);
});

it("stopping a batch during provider backoff survives process loss without another submission", async () => {
  const { first, runIds, batchId, take, restart } = batch(11);
  await Promise.all(runIds.slice(0, 5).map((_, i) => take(i)));
  vi.useFakeTimers();
  try {
    first.vendor.answer = async () => { throw vendorRefusal(429); };
    await expect(take(5)).resolves.toMatchObject({ providerQueued: true });
    first.runs.pauseBatch(projectId, batchId);
    await vi.advanceTimersByTimeAsync(1200);
    expect(first.vendor.executes).toHaveLength(6);
    first.runs.cancelBatch(projectId, batchId);
    await vi.advanceTimersByTimeAsync(2000);
    expect(first.vendor.executes).toHaveLength(6);
  } finally {
    vi.useRealTimers();
  }
  const next = restart();
  next.runs.recoverOrphans(projectId);
  expect(next.observed).toHaveLength(5);
  for (let i = 0; i < 5; i++) await next.runs.poll({ projectId, runRecordId: `row-${i}`, senderId: next.senderId });
  expect(next.repository.read(projectId, runIds[5]!)?.status).toBe("cancelled");
  expect(next.runs.queueSnapshot(projectId).batches[0]?.cancelRequested).toBe(true);
  for (const id of runIds.slice(6)) {
    const run = next.repository.read(projectId, id)!;
    expect(run.jobs).toEqual([]);
    expect(run.generationPlan?.presentations?.[0]?.closed?.by).toBe("stopped");
  }
  expect(next.vendor.executes).toHaveLength(0);
});

it("withdraws edited, repriced and deleted cards on restart while an unchanged sibling still runs", async () => {
  const { first, take, nodes, prices, restart, shots } = batch(7);
  // One changed price belongs to a sealed refusal. The USD quote is still an unsubmitted draft.
  vi.useFakeTimers();
  first.vendor.answer = async () => { throw vendorRefusal(429); };
  let next: ReturnType<typeof restart>;
  try {
    await expect(take(4)).resolves.toMatchObject({ providerQueued: true });
    nodes[0]!.prompt = "edited";
    nodes[1]!.meta.modelKey = "other";
    nodes[2]!.meta.size = 1024;
    prices.set(nodes[3]!.id, 7);
    prices.set(nodes[4]!.id, 9);
    nodes.splice(5, 1);
    next = restart();
    next.runs.recoverOrphans(projectId);
    await vi.advanceTimersByTimeAsync(1200);
    expect(first.vendor.executes).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
  await waitForProduction(() => next.repository.read(projectId, canvasRunIdFor("row-6"))?.jobs[0]?.status === "ready");
  const { entries } = next.runs.queueSnapshot(projectId);
  expect(entries.map(entry => entry.state)).toEqual([...Array(5).fill("needs_approval"), "cancelled", "success"]);
  expect(entries[3]!.quotes[0]?.price).toMatchObject({ unit: "usd", usd: 5 });
  expect(entries[4]!.quotes[0]?.price).toMatchObject({ unit: "credits", credits: 5 });
  expect(next.vendor.executes.map(call => call.request.prompt)).toEqual(["shot 6"]);
  for (const { runRecordId } of shots.slice(0, 6)) {
    const run = next.repository.read(projectId, canvasRunIdFor(runRecordId))!;
    if (runRecordId === "row-4") expect(run.status).toBe("cancelled");
    else expect(run.jobs).toEqual([]);
  }
});
