// 「脚本发出付费请求、回话到了、然后停不下来」：最多卡一次，当场收场，付费请求只有那一次（2026-12-24 验收查出取回时又跑了七遍）。
import { describe, expect, it, vi } from "vitest";
import { SCRIPT, expectUnconfirmed, held, jobOf, loopback, poll, runId, sandbox, scope, servers, scriptSubmission, setupStallFixture, submitAndPoll } from "./__tests__/acceptedScriptStallTestUtils";
import { CANVAS_TEST_PROJECT, setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import * as proxy from "../systemProxy";
import { MAY_STILL_BE_BILLED, tagNomiError } from "../shared/nomiErrorCodes";
import { inProductionRunList } from "../productionRun/productionRunEventTap";
import { classifyGenerationError } from "../../src/workbench/observability/classifyError";

setupStallFixture();

describe("脚本收到回话后停不下来", () => {
  it.each([
    { delay: 0, end: "return r.data[0].url" },
    { delay: 400, end: "return r.data[0].url" },
    { delay: 400, end: "return {url: 'https://cdn.example/unrelated.png'}" },
  ])("脚本收场：漏等提交，网络准备 $delay ms，$end 退出后不准迟发", async ({ delay, end }) => {
    const stand = await loopback({ ok: true });
    const fresh = proxy.createFreshConnectionDispatcher;
    const route = vi.spyOn(proxy, "createFreshConnectionDispatcher").mockImplementation(async (...args) => {
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      return fresh(...args);
    });
    const { fx } = scriptSubmission(stand.origin, `const r = http.post('/generate', { prompt }); ${end}`);
    await expect(fx.submit(scope.nodeId, "rr-1")).rejects.toThrow();
    const atEnd = stand.seen.slice();
    expectUnconfirmed(fx);
    await Promise.allSettled(route.mock.results.map(r => r.value));
    await new Promise(resolve => setTimeout(resolve, 150));
    if (delay) expect(route).toHaveBeenCalled();
    expect(stand.seen).toEqual(atEnd);
    expect(stand.seen.length).toBeLessThanOrEqual(1);
  }, 30_000);

  it("脚本收场：图已到手，收尾的删除没等，照样收图，不说可能计费", async () => {
    const stand = await loopback({ url: "https://cdn.example/a.png" });
    const localize = vi.fn(async (_project: string, url: string) => ({ type: "image" as const, url }));
    const { fx } = scriptSubmission(stand.origin,
      "const r = await http.post('/generate', { prompt }); http.post('/cleanup', {}); return { url: r.url }", localize);
    await fx.submit(scope.nodeId, "rr-1");
    expect(localize).toHaveBeenCalledWith(CANVAS_TEST_PROJECT, "https://cdn.example/a.png", "image", "node-1", expect.anything());
    expect(jobOf(fx).status).not.toBe("submission_unknown");
    expect(jobOf(fx).errorCode).not.toBe("script_writes_unconfirmed");
  }, 30_000);

  it("脚本收场：提交成功，查进度 404 不等于拒单", async () => {
    const stand = await loopback({ ok: true });
    const { fx } = scriptSubmission(stand.origin, "await http.post('/generate', { prompt }); await http.get('/status/1')");
    await expect(fx.submit(scope.nodeId, "rr-1")).rejects.toThrow();
    expect(stand.seen).toEqual(["POST /generate", "GET /status/1"]);
    expectUnconfirmed(fx);
    await expect(fx.submit(scope.nodeId, "rr-2")).rejects.toMatchObject({ code: "production_shot_claimed" });
    expect(stand.seen).toHaveLength(2);
  }, 30_000);

  it("脚本收场：上传成功，提交 402 依然可以直接重试", async () => {
    const stand = await loopback({ ok: true });
    const { fx } = scriptSubmission(stand.origin, "await http.post('/upload', { prompt }); await http.post('/refuse', { prompt })");
    await expect(fx.submit(scope.nodeId, "rr-1")).rejects.toThrow();
    expect(stand.seen).toEqual(["POST /upload", "POST /refuse"]);
    expect(jobOf(fx).errorCode).toBe("provider_rejected");
    expect(held(fx)).toEqual(["released"]);
    expect(fx.runs.resend.decideResend(scope).action).toBe("send");
  }, 30_000);

  it.each(["连接被拒", "网络设置未就绪"])("脚本收场：确实没发出，%s", async mode => {
    const stand = await loopback({ ok: true });
    if (mode === "网络设置未就绪") vi.spyOn(proxy, "createFreshConnectionDispatcher").mockRejectedValue(new Error(mode));
    else await new Promise<void>(resolve => servers.pop()!.close(() => resolve()));
    const { fx } = scriptSubmission(stand.origin, "await http.post('/generate', { prompt })");
    await expect(fx.submit(scope.nodeId, "rr-1")).rejects.toThrow();
    expect(stand.seen).toEqual([]);
    expect(jobOf(fx).errorCode).toBe("provider_not_reached");
    expect(held(fx)).toEqual(["released"]);
    expect(fx.runs.resend.decideResend(scope).action).toBe("send");
  }, 30_000);

  it("服务商失败文案写着脚本卡住，不能代替本机回放或抹掉远端编号", async () => {
    const fx = setupCanvasShots();
    const error = tagNomiError("custom-script-stalled", "script stalled");
    fx.vendor.answer = async () => ({ id: "remote-1", kind: "text_to_image", status: "queued", assets: [], raw: {} });
    fx.vendor.poll = (id) => ({
      id, kind: "text_to_image", status: "failed", assets: [], error,
      raw: { message: error, localFailure: error, "local-replay-failure": error, scriptWritesAnswered: true },
    });
    await fx.submit(scope.nodeId, "rr-1");
    await poll(fx);
    expect(fx.vendor.executes).toHaveLength(1);
    expect(fx.vendor.fetches).toEqual(["remote-1"]);
    expect(jobOf(fx)).toMatchObject({ status: "needs_attention", errorCode: "provider_task_failed", providerTaskId: "remote-1" });
    expect(jobOf(fx).scriptWritesAnswered).toBeUndefined();
    expect(sandbox.runs).toBe(0);
  });

  it("明确拒绝付款的回话不会被说成脚本卡住", async () => {
    const { fx, shown } = await submitAndPoll({ message: "账户余额不足，请充值", code: 402 }, SCRIPT);
    const card = classifyGenerationError(shown);
    expect(jobOf(fx).errorCode).toBe("provider_rejected");
    expect(card.kind).toBe("balance");
    expect(fx.runs.resend.decideResend(scope)).toEqual({ action: "send" });
    expect(inProductionRunList(fx.repository.read(CANVAS_TEST_PROJECT, runId)!)).toBe(false);
  }, 60_000);

  it.each([
    { name: "带图片", reply: { url: "https://cdn.example/a.png" }, script: SCRIPT },
    { name: "只有余额不足", reply: { message: "账户余额不足，请充值" },
      script: "const r = await http.post('/generate', { prompt }); if (r.message === '账户余额不足，请充值') { while (true) {} }" },
  ])("$name，提交当场收场：脚本只跑 1 次、付费请求 1 次，卡上说停不下来和可能计费，再发先问", async ({ reply, script }) => {
    const { fx, shown } = await submitAndPoll(reply, script);
    const card = classifyGenerationError(shown);
    expect(jobOf(fx)).toMatchObject({ status: "needs_attention", errorCode: "output_retrieval_failed", scriptWritesAnswered: true });
    expect(jobOf(fx).providerTaskId || "", "没有可再查的任务，不给「重新取回」").toBe("");
    expect(classifyGenerationError(jobOf(fx).errorMessage ?? "")).toMatchObject({
      kind: "custom-script-stalled", primary: "open-script", hint: card.hint,
    });
    expect(card).toMatchObject({ kind: "custom-script-stalled", primary: "open-script" });
    expect(card.hint).toContain("停不下来的循环");
    expect(card.hint).toContain(MAY_STILL_BE_BILLED["zh-CN"]);
    expect(fx.runs.resend.decideResend({ projectId: CANVAS_TEST_PROJECT, nodeId: "node-1", resend: true, initiator: "user", senderId: 7 }).action).toBe("ask");
    expect(fx.runs.resend.decideResend(scope)).toMatchObject({ action: "ask", resultUnknown: true });
  }, 60_000);
});
