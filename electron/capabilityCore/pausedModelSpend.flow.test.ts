import { afterEach, describe, expect, it } from "vitest";
import { GENERATION_METHODS } from "../shared/agentCapabilities/generation";
import { NOTHING_PAUSED } from "../shared/contracts/pausedFeatures";
import { adoptPausedList } from "../update/pausedFeatures";
import { OPERATION_ID, VENDOR, callTool, resetSpendFixture, shotsDraft, spendWorld, type SpendWorld } from "./agentPanelSpendConfirmTestUtils";

// 目标：名单停住一个模型，助手就不再替它摆付款卡；用别的模型的镜照常出卡、照常发。
// 停住的那个排在第二镜：只看第一镜（计划顶层那个）的写法在这里会红。
type Decision = Readonly<{ ok?: boolean; message?: string; problem?: { code: string } }>;
const pause = (...models: string[]) => adoptPausedList({ ...NOTHING_PAUSED, pausedModels: models.map((model) => ({ vendor: VENDOR, model })) }, Date.now());
const generate = async (world: SpendWorld, shotIds?: readonly string[]): Promise<Decision> =>
  await callTool(world.transport("request"), GENERATION_METHODS.plan, { operation: "present", operationId: OPERATION_ID, ...(shotIds ? { shotIds } : {}) }) as Decision;

afterEach(() => { adoptPausedList(NOTHING_PAUSED, Date.now()); resetSpendFixture(); });

describe("助手的付款卡碰到停住的模型", () => {
  it("第二镜的模型停着：不出卡，说停用了、换一个；没停的那一镜照常出卡、照常发", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}, { modelId: "vid-model" }], false);
    pause("vid-model");
    const refused = await generate(world);
    expect(refused.ok).toBe(false);
    expect(refused.problem?.code, "助手拿到的是「停用了」，不是一句笼统的失败").toBe("model_paused");
    expect(refused.message).toContain(`vid-model@${VENDOR}`);
    expect(world.pending(), "没有卡").toBeUndefined();
    expect(world.vendor.executes).toEqual([]);
    expect(await generate(world, ["shot-1"])).toMatchObject({ ok: true });
    await world.generate(["shot-1"]);
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-1"]);
  });

  it("放开以后同一份计划不用重写，直接就能出卡", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}, { modelId: "vid-model" }], false);
    pause("vid-model");
    expect((await generate(world)).ok).toBe(false);
    pause();
    expect(await generate(world)).toMatchObject({ ok: true });
    expect(world.pending()?.shots.map((shot) => shot.shotId)).toEqual(["shot-1", "shot-2"]);
  });

  it("停住之前已经发出去的照常拿回结果", async () => {
    const world = spendWorld();
    await shotsDraft(world, [{}]);
    await world.generate();
    pause("img-model");
    await world.renderer.drain();
    expect(world.sentShots()).toEqual(["shot-1"]);
  });
});
