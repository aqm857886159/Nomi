// 「脚本发出付费请求、回话到了、然后停不下来」：最多卡一次，当场收场，付费请求只有那一次（2026-12-24 验收查出取回时又跑了七遍）。
import { describe, expect, it, vi } from "vitest";
import { connection, expectUnconfirmed, jobOf, loopback, poll, runId, sandbox, scope, setupStallFixture, transport } from "./__tests__/acceptedScriptStallTestUtils";
import { canvasTestRequest, setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import { checkpointPaidResponse } from "../productionRun/paidSubmissionReceipt";
import { matchNomiErrorCode } from "../shared/nomiErrorCodes";
import { inProductionRunList } from "../productionRun/productionRunEventTap";
import { markSingleShotAttention } from "../productionRun/singleShotRunLifecycle";
import * as localization from "../assets/localizeTaskAsset";
import type { CanvasTransport } from "../capabilityCore/canvasTransportProvider";

setupStallFixture();

describe("脚本收到回话后停不下来：旧单取回", () => {
  // 旧项目拿到一份回话，不代表脚本的全部写入都已回答。只重读原回话，不给新写入。
  async function interruptedScript(script = "while (true) {}") {
    const stand = await loopback();
    const { vendor, model } = connection(stand.origin);
    let saved = false;
    const before = setupCanvasShots({
      transport: transport(async (_payload, options) => {
        await options?.beforeSend?.();
        checkpointPaidResponse({ vendor, model, modeId: "text_to_image", source: "script", taskId: "task-old", remoteTaskId: null,
          rawAcceptance: { url: "https://cdn.example/a.png" }, scriptCall: { requestHash: "old", script, params: {}, taskKind: "text_to_image" } });
        saved = true;
        return new Promise<never>(() => undefined); // 进程卡死、被强退
      }),
    });
    void before.submit("node-1", "rr-1").catch(() => undefined);
    await vi.waitFor(() => expect(saved).toBe(true));

    return { before, stand, model };
  }

  it.each(["卡死", "正常"])("脚本收场：旧单需要处理，后台取回%s", async mode => {
    const url = `nomi-local://asset/${scope.projectId}/assets/out.png`;
    // 画布夹具的 out.png 已在临时项目。只跳过再次导入它，仍走脚本重放、取回、落盘与结清。
    const localize = localization.localizeTaskAssets;
    if (mode === "正常") vi.spyOn(localization, "localizeTaskAssets").mockImplementationOnce((_project, urls, type) => localize(null, urls, type));
    const { before, stand } = await interruptedScript(mode === "正常" ? `return {url: "${url}"}` : undefined);
    const row = before.repository.read(scope.projectId, runId)!;
    before.repository.execute(scope.projectId, runId, { commandId: "old-attention", type: "job.status", expectedRevision: row.revision,
      issuedAt: row.updatedAt, payload: { jobId: jobOf(before).jobId, status: "needs_attention",
        patch: { errorCode: "output_retrieval_failed", errorMessage: "NOMI_ERR::retrieval-download:: x" } } });
    const execute = vi.fn(async () => { throw new Error("旧单不得重交"); });
    const reopen = () => setupCanvasShots({ root: before.root, transport: transport(execute) });
    const after = reopen();
    const background = () => after.runs.poll({ projectId: scope.projectId, runRecordId: "rr-1", senderId: 7, transient: true });
    const first = await background();
    if (mode === "正常") {
      expect(first).toMatchObject({ status: "succeeded", assets: [{ url }] });
    } else {
      expect(matchNomiErrorCode(first?.error ?? "")).toBe("submission-unknown");
      await background();
      await poll(after);
      await background();
      expectUnconfirmed(reopen());
    }
    expect(sandbox.runs).toBe(1);
    expect(stand.seen).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  }, 60_000);

  it.each(["没有记录", "未全部回答"])("旧项目%s：读原回话一次，仍不明就进入任务中心；不提交、不把预留释放掉", async kind => {
    const { before, stand, model } = await interruptedScript();
    if (kind === "未全部回答") {
      const row = before.repository.read(scope.projectId, runId)!;
      before.repository.execute(scope.projectId, runId, { commandId: "partial-script", type: "job.patch", expectedRevision: row.revision,
        issuedAt: row.updatedAt, payload: { jobId: jobOf(before).jobId, patch: { scriptWritesAnswered: false } } });
    }
    const after = setupCanvasShots({ root: before.root, transport: transport(async () => { throw new Error("升级后不许重新提交"); }) });
    expect(sandbox.runs, "只打开项目不跑脚本").toBe(0);
    const first = await poll(after);
    await poll(after);
    await poll(after);

    expect(sandbox.runs, "只许跑 1 次").toBe(1);
    expect(stand.paid).toHaveLength(0);
    expect.soft(matchNomiErrorCode(first?.error ?? "")).toBe("submission-unknown");
    expect.soft(jobOf(after)).toMatchObject({ status: "submission_unknown" });
    expect.soft(jobOf(after).providerTaskId).toBeFalsy();
    const readRun = () => after.repository.read(scope.projectId, runId)!;
    expect.soft(inProductionRunList(readRun())).toBe(true);
    const jobId = jobOf(after).jobId;
    markSingleShotAttention(after.repository, scope.projectId, runId, jobId);
    expect.soft(jobOf(after).status).toBe("submission_unknown");
    const decision = after.runs.resend.decideResend(scope);
    const claim = { runId, jobId };
    const entry = expect.objectContaining({ reason: "needs_reconcile", hasTaskId: false, nodeId: scope.nodeId });
    expect(decision).toMatchObject({ action: "ask", resultUnknown: true, open: [entry], release: [claim] });
    expect(after.runs.resend.decideResend({ ...scope, initiator: "agent" }).action).toBe("refuse");
    expect(after.runs.resend.decideResend({ ...scope, nodeId: "unrelated" }).action).toBe("send");
    expect(after.runs.canvasOpenRuns(scope)).toEqual([entry]);
    expect(after.observed).toEqual([]);
    // Delivery of the error and an application restart do not constitute permission.
    const execute = vi.fn<CanvasTransport["execute"]>(async (_payload, options) => {
      await options?.beforeSend?.();
      return { status: "queued", id: "real-task", kind: "text_to_image", raw: {}, assets: [] };
    });
    const reopened = setupCanvasShots({ root: before.root, transport: transport(execute) });
    const retry = (resendDecisionId?: string, senderId = 7) => reopened.runs.submit({
      projectId: scope.projectId, nodeId: scope.nodeId, runRecordId: "rr-2", vendor: model.vendorKey,
      request: canvasTestRequest(scope.nodeId), gesture: reopened.gesture, senderId, resendDecisionId,
    });
    expect(reopened.runs.resend.decideResend(scope)).toMatchObject({ action: "ask", resultUnknown: true, open: [entry] });
    await expect(retry()).rejects.toMatchObject({ code: "production_shot_claimed" });
    if (decision.action !== "ask") throw new Error("missing decision");
    const identity = { ...claim, projectId: scope.projectId, senderId: 7 };
    expect(reopened.runs.resend.covers(decision.decisionId, identity)).toBe(false);
    const permit = reopened.resendDecisionFor(scope.nodeId);
    expect(reopened.runs.resend.covers(permit, { ...identity, senderId: 8 })).toBe(false);
    expect(reopened.runs.resend.covers(permit, identity)).toBe(true);
    expect(execute).not.toHaveBeenCalled();
    const row = reopened.repository.read(scope.projectId, runId)!;
    await reopened.service.command(scope.projectId, runId, {
      commandId: "human-checked", type: "job.reconcile", expectedRevision: row.revision,
      issuedAt: row.updatedAt, humanGesture: true, payload: { jobId, outcome: "user_checked_abandon", resendDecisionId: permit },
    });
    expect(inProductionRunList(reopened.repository.read(scope.projectId, runId)!)).toBe(false);
    expect(execute).not.toHaveBeenCalled();
    await expect(retry(permit)).resolves.toMatchObject({ id: "real-task" });
    await expect(retry(permit)).resolves.toMatchObject({ id: "real-task" });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(reopened.runs.resend.decideResend(scope)).toMatchObject({ action: "ask", resultUnknown: false });
    expect(stand.paid).toHaveLength(0);
  }, 60_000);
});
