// 「脚本发出付费请求、回话到了、然后停不下来」：最多卡一次，当场收场，付费请求只有那一次（2026-12-24 验收查出取回时又跑了七遍）。
import { describe, expect, it } from "vitest";
import { SCRIPT, sandbox, scope, setupStallFixture, submitAndPoll } from "./__tests__/acceptedScriptStallTestUtils";
import { canvasTestRequest, setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";

setupStallFixture();

describe("脚本收到回话后停不下来：再发先问", () => {
  it("这次写入都有回话但卡住，关掉再开仍要问；确认只管一回，第二次卡住再问", async () => {
    const { fx, stand, connectionToVendor } = await submitAndPoll({ url: "https://cdn.example/a.png" }, SCRIPT);
    const stale = fx.resendDecisionFor(scope.nodeId);
    const reopened = setupCanvasShots({ root: fx.root, transport: connectionToVendor });
    const retry = (resendDecisionId?: string, senderId = 7, runRecordId = "rr-2") => reopened.runs.submit({
      projectId: scope.projectId, nodeId: scope.nodeId, runRecordId, vendor: "acme",
      request: canvasTestRequest(scope.nodeId), gesture: reopened.gesture, senderId, resendDecisionId,
    });
    expect(reopened.runs.resend.decideResend(scope)).toMatchObject({ action: "ask", resultUnknown: true, open: [], release: [] });
    expect(reopened.runs.resend.decideResend({ ...scope, initiator: "agent" }).action).toBe("refuse");
    const outstanding = reopened.runs.canvasOpenRuns({ projectId: scope.projectId });
    expect(outstanding).toMatchObject([{ nodeId: scope.nodeId, reason: "unretrieved", hasTaskId: false }]);
    expect(reopened.runs.canvasOpenRuns(scope)).toEqual(outstanding);
    expect(reopened.runs.canvasOpenRuns({ ...scope, nodeId: "other" })).toEqual([]);
    const blocked = { code: "node_generation_in_flight", reason: "resend_confirmation_required" };
    await expect(retry()).rejects.toMatchObject(blocked);
    await expect(retry(stale)).rejects.toMatchObject(blocked);
    const first = reopened.resendDecisionFor(scope.nodeId);
    await expect(retry(first, 8)).rejects.toMatchObject(blocked);
    reopened.runs.resend.dropSender(7);
    await expect(retry(first)).rejects.toMatchObject(blocked);
    const cancelled = reopened.resendDecisionFor(scope.nodeId);
    const permit = reopened.resendDecisionFor(scope.nodeId);
    expect(stand.paid).toEqual(["POST"]);
    await expect(retry(permit)).rejects.toThrow("custom-script-stalled");
    await expect(retry(permit)).resolves.toMatchObject({ status: "failed" });
    expect(reopened.runs.resend.decideResend(scope)).toMatchObject({ action: "ask", resultUnknown: true, release: [] });
    await expect(retry(permit, 7, "rr-3")).rejects.toMatchObject(blocked);
    await expect(retry(cancelled, 7, "rr-3")).rejects.toMatchObject(blocked);
    expect(stand.paid).toEqual(["POST", "POST"]);
    expect(sandbox.runs).toBe(2);
  }, 60_000);
});
