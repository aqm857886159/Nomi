import { describe, expect, it } from "vitest";
import { createLaneRepeatedFailureTracker, LANE_PROGRESSIVE_FAILURE_BLOCK } from "../agentLane/laneRepeatedFailure.mjs";
import { refuseIfStoryboardRejected } from "./generationDocumentPlanPatch";
import { GenerationRefusal } from "./transportFailure";

/**
 * 设计卡 D-main-thread-unblock ★9 Agent 量具（免费）：用真实的「Agent 一直把时长写成 NaN」那一幕重放。
 * 1) 拒收正文点名字段和需要什么（旧版是裸 ZodError 或只有一个码，模型读不懂只会原样重发）；
 * 2) 没有入参快照时，按助手消息累计到渐进上限就拦下。
 */
const reply = { status: "rejected", issues: [{ path: "shots[1].durationSec", problem: "needs number, got nan" }, { path: "status", problem: "Invalid enum value. Expected 'draft' | 'ready'" }] };

function refusal(): GenerationRefusal {
  try { refuseIfStoryboardRejected(reply); } catch (error) { return error as GenerationRefusal; }
  throw new Error("expected a refusal");
}

describe("what the model reads when a storyboard write is refused", () => {
  it("names each field and what it needs, and says nothing was changed", () => {
    const text = refusal().message;
    expect(text).toContain("shots[1].durationSec needs number");
    expect(text).toContain("status Invalid enum value. Expected 'draft' | 'ready'");
    expect(text).toMatch(/not saved and nothing was changed/);
  });

  it("refusals without argument snapshots stop at the progressive message limit", () => {
    const tracker = createLaneRepeatedFailureTracker();
    const error = refusal();
    const identity = { code: error.code, problem: error.problem };
    for (let attempt = 1; attempt < LANE_PROGRESSIVE_FAILURE_BLOCK; attempt += 1) {
      tracker.forMessage(["nomi_storyboard_patch"]).note("nomi_storyboard_patch", true, identity);
      expect(tracker.block("nomi_storyboard_patch")).toBeNull();
    }
    tracker.forMessage(["nomi_storyboard_patch"]).note("nomi_storyboard_patch", true, identity);
    expect(tracker.block("nomi_storyboard_patch")).not.toBeNull();
  });
});
