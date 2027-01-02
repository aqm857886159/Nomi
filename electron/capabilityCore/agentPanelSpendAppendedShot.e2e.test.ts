import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { createCanvasLandingHost } from "../productionRun/canvasLandingHost";
import {
  OPERATION_ID, PROJECT_ID, candidate, lease, now, resetSpendFixture, settleMicrotasks, shotsDraft, spendWorld,
  type SpendWorld,
} from "./agentPanelSpendConfirmTestUtils";

// 草稿里后加的那一镜（#697）：账本要记下它是画布上哪张卡，不然报价里没有它、点生成回「这张卡不是你起草的」。
// 节点号按生产的长度给（36 个字）——错就错在长度上：绑定串超过 200 字以后，4 镜和 5 镜截出来一字不差。

afterEach(resetSpendFixture);

const uuidNode = (sequence: number): string => `${createHash("sha256").update(String(sequence)).digest("hex").slice(0, 8)}-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
const FIVE = ["shot-1", "shot-2", "shot-3", "shot-4", "shot-5"];

async function append(world: SpendWorld): Promise<void> {
  const current = (await world.operations.read(PROJECT_ID, OPERATION_ID))!;
  await world.operations.append!(current, [{ shotId: "shot-5", role: "shot", candidate: { ...candidate("img-model", { size: "1024x1024" }, "第 5 镜：纸船靠岸"), candidateId: "candidate-5" } }], now());
  await world.canvasLanding.settleCanvasLanding(PROJECT_ID);
}

const boundShots = (world: SpendWorld) => world.run().generationPlan!.shots!.filter((shot) => shot.nodeId).map((shot) => shot.shotId);
const bindEvents = (world: SpendWorld) => world.repository.readEvents(PROJECT_ID, OPERATION_ID).filter((event) => event.type === "plan.shot-nodes.bound").length;

/** 模型那一侧的 `generate`：点名画布上的卡。 */
const offerCards = (world: SpendWorld) => world.handler({ capability: "present", params: { shotIds: [...world.renderer.nodes.keys()] }, lease, origin: { host: "nomi", actorId: "project-agent-host" } });

async function expectAllFiveGenerate(world: SpendWorld): Promise<void> {
  await offerCards(world);
  expect(world.pending()!.shots.map((shot) => shot.shotId)).toEqual(FIVE);
  expect(await world.generate()).toEqual({ ok: true, code: "handed_over" });
  await world.renderer.drain();
  await settleMicrotasks();
  expect(world.sentShots().sort()).toEqual(FIVE);
}

/** 0.26.0 及以前的写法：命令号是整串绑定截到 200 字。只用来把「已经断在这里的旧草稿」原样造出来。 */
function oldBinder(world: SpendWorld) {
  return createCanvasLandingHost({
    readRun: (projectId, runId) => world.repository.read(projectId, runId),
    command: async (projectId, runId, command) => {
      const { bindings } = command.payload as { bindings: Array<{ shotId: string; nodeId: string }> };
      const commandId = `canvas-landing:${runId}:bind:${bindings.map((binding) => `${binding.shotId}=${binding.nodeId}`).join(",")}`.slice(0, 200);
      return world.repository.execute(projectId, runId, { ...command, commandId } as Parameters<typeof world.repository.execute>[2]);
    },
    requestRenderer: world.renderer.requestRenderer,
    resolveProjectRoot: () => world.root,
    isProjectOpen: () => true,
  });
}

/** 4 镜记了账、第 5 镜画布上有卡而账本没记。 */
async function brokenDraft(world: SpendWorld): Promise<void> {
  const old = oldBinder(world);
  world.renderer.setLandingFailing(true);
  await shotsDraft(world, [{}, {}, {}, {}], false);
  world.renderer.setLandingFailing(false);
  await old.landBeforeDispatch(PROJECT_ID, OPERATION_ID);
  world.renderer.setLandingFailing(true);
  await append(world);
  world.renderer.setLandingFailing(false);
  await old.landBeforeDispatch(PROJECT_ID, OPERATION_ID);
  expect(world.renderer.nodes.size, "画布上 5 张卡都在").toBe(5);
  expect(boundShots(world), "账本只认得 4 张：这就是要修的那份旧草稿").toEqual(FIVE.slice(0, 4));
}

describe("草稿里后加的那一镜", () => {
  it("4 镜落好再加 1 镜：账本 5 镜都有卡，5 张一起摆得上价、生成得出来", async () => {
    const world = spendWorld({ nodeId: uuidNode });
    await shotsDraft(world, [{}, {}, {}, {}], false);
    await append(world);
    expect(boundShots(world)).toEqual(FIVE);
    await expectAllFiveGenerate(world);
  });

  it("已经断在这里的旧草稿：升级后打开项目，第 5 镜接上、生成得出来，不用重做", async () => {
    const world = spendWorld({ nodeId: uuidNode });
    await brokenDraft(world);
    await world.canvasLanding.reconcileExistingCanvas(PROJECT_ID, OPERATION_ID);
    expect(boundShots(world)).toEqual(FIVE);
    await expectAllFiveGenerate(world);
  });

  it("账本里已经记过的绑定再落地：一条不多记，他拿掉、删掉的那两镜也不回来", async () => {
    const world = spendWorld({ nodeId: uuidNode });
    const old = oldBinder(world);
    world.renderer.setLandingFailing(true);
    await shotsDraft(world, [{}, {}, {}, {}], false);
    world.renderer.setLandingFailing(false);
    await old.landBeforeDispatch(PROJECT_ID, OPERATION_ID);
    await world.handler({ capability: "present", params: { operationId: OPERATION_ID }, lease });
    await world.operations.removeShot!(PROJECT_ID, OPERATION_ID, "shot-2", now());   // 卡上「不生成 ×」
    await world.canvasLanding.settleCanvasLanding(PROJECT_ID);
    const deleted = world.renderer.nodeOf("shot-3")!.nodeId;                          // 画布上删了第 3 张卡
    world.renderer.deleteNode(deleted);
    world.repository.execute(PROJECT_ID, OPERATION_ID, { commandId: "detach-3", expectedRevision: world.run().revision,
      type: "plan.detach-shot-nodes", payload: { nodeIds: [deleted] }, issuedAt: now() });
    await world.canvasLanding.settleCanvasLanding(PROJECT_ID);
    const recorded = bindEvents(world);

    await world.canvasLanding.reconcileExistingCanvas(PROJECT_ID, OPERATION_ID);
    await world.canvasLanding.reconcileExistingCanvas(PROJECT_ID, OPERATION_ID);
    await world.canvasLanding.landBeforeDispatch(PROJECT_ID, OPERATION_ID).catch(() => {});

    expect(bindEvents(world), "绑定没变，账本一条不多记").toBe(recorded);
    const shot = (shotId: string) => world.run().generationPlan!.shots!.find((entry) => entry.shotId === shotId)!;
    expect(shot("shot-2").included).toBe(false);
    expect(shot("shot-3")).toMatchObject({ canvasDetached: true });
    expect(shot("shot-3").nodeId).toBeUndefined();
  });
});
