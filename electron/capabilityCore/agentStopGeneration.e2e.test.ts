import { afterEach, describe, expect, it } from "vitest";

import { createLaneApprovalGate } from "../agentLane/laneApprovalGate";
import { createLaneExtendedDesktopPorts } from "../agentLane/laneExtendedDesktopPorts";
import { extendedLaneInputs } from "../../tests/setup/extendedLanePorts";
import type { PreparedExportWrite } from "./phase4SurfaceTransportAdapters";
import { sentWithin, vendorRefusal } from "./canvasShotTestUtils";
import { GENERATION_METHODS } from "../shared/agentCapabilities/generation";
import { OPERATION_ID, PROJECT_ID, callTool, resetSpendFixture, settleMicrotasks, shotsDraft, spendWorld } from "./agentPanelSpendConfirmTestUtils";

// Agent 的「停掉这个生成」（`cancel_job` 生成域）。一条规矩：没花的钱不再花，花出去的如实说。
// 交给画布之后它和付费卡的「取消」走同一条收回链：还没交出去的当场收回，已经交到供应商门口的撤不回、也不许报 cancelled。

afterEach(resetSpendFixture);

type Shots = Array<{ number: number }>;
type Stopped = { ok: boolean; result: { operation: { state: string; stop?: { alreadySent: Shots; notSent: Shots; unclear?: Shots } } } };

const numbers = (entries: ReadonlyArray<{ number: number }> | undefined) => (entries ?? []).map((entry) => entry.number);

async function stop(world: ReturnType<typeof spendWorld>): Promise<Stopped["result"]["operation"]> {
  const reply = await callTool(world.transport(), GENERATION_METHODS.status, { operation: "cancel", operationId: OPERATION_ID }) as unknown as Stopped;
  expect(reply.ok).toBe(true);
  return reply.result.operation;
}

/** 供应商那一头扣住：第 1 镜停在供应商门口，后面的在排队。 */
function holdVendor(world: ReturnType<typeof spendWorld>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const original = world.vendor.answer;
  world.vendor.answer = async (call) => { await gate; return original(call); };
  return release;
}

describe("Agent 停生成：交给画布之后", () => {
  it("三镜都已发给供应商：不报 cancelled，三镜都说撤不回", async () => {
    const world = spendWorld();
    await shotsDraft(world);
    await world.generate();
    await world.renderer.drain();
    const operation = await stop(world);
    expect(operation.state).not.toBe("cancelled");
    expect(numbers(operation.stop?.alreadySent)).toEqual([1, 2, 3]);
    expect(numbers(operation.stop?.notSent)).toEqual([]);
  });

  it("第 1 镜在供应商门口、2 / 3 还在排队：2 / 3 供应商一次都收不到；回执分开说", async () => {
    const world = spendWorld();
    await shotsDraft(world);
    const release = holdVendor(world);
    await world.generate();
    await settleMicrotasks();
    const operation = await stop(world);
    expect(operation.state).not.toBe("cancelled");
    expect(numbers(operation.stop?.alreadySent)).toEqual([1]);
    expect(numbers(operation.stop?.notSent)).toEqual([2, 3]);
    // 收回当场告诉渲染层（画布不再写「排队中」）：只报第 2、3 镜的运行记录号，第 1 镜不在里面。
    const told = world.canvas.withdrawnNotices.flatMap((notice) => notice.runRecordIds);
    expect(told.map((id) => id.replace(/-\d+$/, "")).sort()).toEqual(["rr-node-2", "rr-node-3"]);
    release();
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-1"]);
  });

  it("一镜都还没发：真停，报 cancelled，供应商零请求", async () => {
    const world = spendWorld({ holdDispatch: true });
    await shotsDraft(world);
    await world.generate();
    const operation = await stop(world);
    expect(operation.state).toBe("cancelled");
    expect(numbers(operation.stop?.alreadySent)).toEqual([]);
    expect(numbers(operation.stop?.notSent)).toEqual([1, 2, 3]);
    world.renderer.releaseDispatch();
    await world.renderer.drain();
    expect(world.vendor.executes).toEqual([]);
  });

  it("第 2 镜供应商说忙、排着再试：照旧先问他；停了一次都不再发", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}, {}]);
    const original = world.vendor.answer;
    world.vendor.answer = async (call) => { if (call > 1) throw vendorRefusal(429); return original(call); };
    await world.generate();
    await world.renderer.drain();
    expect(await asksFirst(world)).toBe(true);
    const operation = await stop(world);
    expect([numbers(operation.stop?.alreadySent), numbers(operation.stop?.notSent)]).toEqual([[1], [2]]);
    expect(await sentWithin(() => world.sentShots().length, 1_600)).toBe(0);
  });

  it("供应商没有回音的那一镜：单列说不清，不算停了", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}]);
    world.vendor.answer = async () => { throw vendorRefusal(504); };
    await world.generate();
    await world.renderer.drain();
    const operation = await stop(world);
    expect(operation.state).not.toBe("cancelled");
    expect(operation.stop).toMatchObject({ alreadySent: [], notSent: [], unclear: [{ number: 1 }] });
  });

  it("没交给过画布的草稿：照旧取消，不带逐镜清单", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}, {}], false);
    const operation = await stop(world);
    expect(operation.state).toBe("cancelled");
    expect(operation.stop).toBeUndefined();
  });
});

/**
 * 闸那一层：真传输 → lane 端口 `prepare` 判「撤不撤得回」→ 真审批闸。返回这一次调用有没有出确认卡。
 */
async function asksFirst(world: ReturnType<typeof spendWorld>, args: Record<string, unknown> = { domain: "generation", jobId: OPERATION_ID },
  transport = world.transport()) {
  const input = extendedLaneInputs({ projectId: PROJECT_ID, immutableProjectUuid: "uuid-1", projectGeneration: 1 });
  const ports = createLaneExtendedDesktopPorts({
    ...input,
    generation: () => transport,
    phase4: { ...input.phase4, prepareWrite: async call => ({ call, invocation: { actionHash: "hash" } as PreparedExportWrite["invocation"] }) },
  });
  const call = { toolCallId: "stop-1", toolName: "cancel_job", args };
  const abort = new AbortController();
  await ports.toolLifecycle.prepare(call, abort.signal);
  const gate = createLaneApprovalGate({ specs: ports.tools, hasUserInterface: true, spendPolicy: () => ({ mode: 'request' }) });
  const decision = gate.preflight({ ...call, nothingToRevoke: ports.toolLifecycle.nothingToRevoke(call.toolCallId) }, abort.signal);
  const asked = Boolean(gate.pending());
  abort.abort();
  await decision;
  return asked;
}

describe("停之前先看还有没有撤得回的：没有就不弹确认卡", () => {
  it("三镜都已发给供应商：不弹卡，回执照实说撤不回", async () => {
    const world = spendWorld();
    await shotsDraft(world);
    await world.generate();
    await world.renderer.drain();
    expect(await asksFirst(world)).toBe(false);
    expect((await stop(world)).state).not.toBe("cancelled");
  });

  it("单镜已经在供应商门口（账本上还没落定）：不弹卡", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}]);
    const release = holdVendor(world);
    await world.generate();
    await settleMicrotasks();
    expect(await asksFirst(world)).toBe(false);
    expect(numbers((await stop(world)).stop?.alreadySent)).toEqual([1]);
    release();
    await world.renderer.drain();
  });

  it("单镜还在排队（账本上和上一条长得一样）：照旧弹卡", async () => {
    const world = spendWorld({ holdDispatch: true });
    await shotsDraft(world, [{}]);
    await world.generate();
    expect(await asksFirst(world)).toBe(true);
    world.renderer.releaseDispatch();
    await world.renderer.drain();
  });

  it.each([
    ["读回 undefined", () => undefined],
    ["读回 null", () => null as never],
    ["读的时候抛错", () => { throw new Error("unreadable"); }],
  ])("排队那一镜的账本%s：不知道收不收得回，照旧弹卡", async (_name, unreadable) => {
    const world = spendWorld({ holdDispatch: true });
    await shotsDraft(world, [{}]);
    await world.generate();
    const transport = world.transport(undefined, (projectId, runId) =>
      runId === OPERATION_ID ? world.repository.read(projectId, runId) ?? undefined : unreadable());
    expect(await asksFirst(world, undefined, transport)).toBe(true);
    world.renderer.releaseDispatch();
    await world.renderer.drain();
  });

  it("第 1 镜在供应商门口、2 / 3 还在排队：照旧弹卡", async () => {
    const world = spendWorld();
    await shotsDraft(world);
    const release = holdVendor(world);
    await world.generate();
    await settleMicrotasks();
    expect(await asksFirst(world)).toBe(true);
    release();
    await world.renderer.drain();
  });

  it("排队的已经被收回、发出去的撤不回（应用里打字说停就是这条路）：不弹卡", async () => {
    const world = spendWorld();
    await shotsDraft(world);
    const release = holdVendor(world);
    await world.generate();
    await settleMicrotasks();
    await world.transport().withdrawPresentation(OPERATION_ID, "user_wrote");
    expect(await asksFirst(world)).toBe(false);
    const operation = await stop(world);
    expect(numbers(operation.stop?.alreadySent)).toEqual([1]);
    expect(numbers(operation.stop?.notSent)).toEqual([2, 3]);
    release();
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-1"]);
  });

  it("没交给过画布的草稿、导出任务：照旧弹卡", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}, {}], false);
    expect(await asksFirst(world)).toBe(true);
    expect(await asksFirst(world, { domain: "export", jobId: "export-1" })).toBe(true);
  });
});

describe("停和查不受创作页分镜方案范围限制", () => {
  const elsewhere = { projectId: PROJECT_ID, sourceDocumentId: "doc-other", plans: [] };
  const call = (world: ReturnType<typeof spendWorld>, toolName: string, args: Record<string, unknown>, projectId = PROJECT_ID) =>
    world.transport().tryExecute({ toolCallId: `scope-${toolName}-${String(args.operation)}`, toolName, args }, new AbortController().signal,
      { storyboardTarget: { ...elsewhere, projectId } } as never) as Promise<{ ok: boolean }>;

  it("方案不在本次请求的清单上：查和停照做，改稿仍拒；别的工程的请求连停也拒", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}], false);
    expect(await call(world, GENERATION_METHODS.status, { operation: "cancel", operationId: OPERATION_ID }, "other-project")).toMatchObject({ ok: false });
    expect(await call(world, GENERATION_METHODS.status, { operation: "read", operationId: OPERATION_ID })).toMatchObject({ ok: true });
    expect(await call(world, GENERATION_METHODS.present, { operationId: OPERATION_ID })).toMatchObject({ ok: false });
    expect(await call(world, GENERATION_METHODS.status, { operation: "cancel", operationId: OPERATION_ID })).toMatchObject({ ok: true });
  });
});
