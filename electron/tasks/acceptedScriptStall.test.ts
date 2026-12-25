// 「脚本发出付费请求、回话到了、然后停不下来」：最多卡一次，当场收场，付费请求只有那一次（2026-12-24 验收查出取回时又跑了七遍）。
// 真自定义调用派发（回话收据由它落）→ 真提交出口 → 真取回；只有供应商是本机回环。
import http from "node:http";
import type net from "node:net";
import type { Session } from "electron";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const sandbox = vi.hoisted(() => ({ runs: 0 }));
vi.mock("../catalog/customCallSandbox", async (original) => {
  const real = await original<typeof import("../catalog/customCallSandbox")>();
  return { ...real, runCustomCallSandbox: (input: Parameters<typeof real.runCustomCallSandbox>[0]) => { sandbox.runs += 1; return real.runCustomCallSandbox(input); } };
});

import { CANVAS_TEST_PROJECT, canvasTestRequest, setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import type { CanvasTaskResult, CanvasTransport } from "../capabilityCore/canvasTransportProvider";
import { resetSpendFixture } from "../capabilityCore/agentPanelSpendConfirmTestUtils";
import { runCustomCallTask, type CustomCallDispatchInput } from "../catalog/customCallDispatch";
import { checkpointPaidResponse } from "../productionRun/paidSubmissionReceipt";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import * as proxy from "../systemProxy";
import * as localization from "../assets/localizeTaskAsset";
import type { TaskRequest } from "../taskTypes";
import type { Model, Vendor } from "../catalog/types";
import { MAY_STILL_BE_BILLED, matchNomiErrorCode, tagNomiError } from "../shared/nomiErrorCodes";
import { inProductionRunList } from "../productionRun/productionRunEventTap";
import { markSingleShotAttention } from "../productionRun/singleShotRunLifecycle";
import { classifyGenerationError } from "../../src/workbench/observability/classifyError";
import { recoverAcceptedTask } from "./acceptedTaskResult";
import { runTaskIpcGuard } from "./taskIpcGuard";

const SCRIPT = "await http.post('/generate', { prompt }); while (true) {}";
const servers: http.Server[] = [];

async function loopback(reply: Record<string, unknown> = { url: "https://cdn.example/a.png" }) {
  const paid: string[] = [];
  const seen: string[] = [];
  const server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      paid.push(String(request.method));
      seen.push(`${request.method} ${request.url}`);
      const status = request.method === "GET" ? 404 : request.url === "/refuse" ? 402 : 200;
      response.writeHead(status, { "content-type": "application/json", connection: "close" });
      response.end(JSON.stringify(status === 200 ? reply : { message: "not found" }));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, paid, seen };
}

function connection(origin: string) {
  const vendor = { key: "acme", name: "acme", enabled: true, authType: "none", baseUrlHint: origin, createdAt: "", updatedAt: "" } as unknown as Vendor;
  const model = { vendorKey: "acme", modelKey: "img-model", labelZh: "m", kind: "image", enabled: true, createdAt: "", updatedAt: "" } as unknown as Model;
  return { vendor, model };
}

function transport(execute: CanvasTransport["execute"]): CanvasTransport {
  return {
    networkTransport: "app-fetch",
    execute,
    recover: (receipt, request) => recoverAcceptedTask(receipt, request as TaskRequest),
    fetchResult: async (input) => ({ result: { id: String(input.taskId), kind: "text_to_image", status: "running", assets: [], raw: {} } }),
  };
}

beforeAll(async () => {
  await proxy.applySystemProxy({ setProxy: async () => undefined } as unknown as Session, { mode: "off", customUrl: "" });
});
afterEach(async () => {
  vi.restoreAllMocks();
  sandbox.runs = 0;
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
  resetSpendFixture();
});

const jobOf = (fx: ReturnType<typeof setupCanvasShots>) =>
  fx.repository.read(CANVAS_TEST_PROJECT, canvasRunIdFor("rr-1"))!.jobs.at(-1)!;
const poll = (fx: ReturnType<typeof setupCanvasShots>) =>
  fx.runs.poll({ projectId: CANVAS_TEST_PROJECT, runRecordId: "rr-1", senderId: 7 });

describe("脚本收到回话后停不下来", () => {
  const unreachable = async (): Promise<never> => { throw new Error("unreachable"); };
  function scriptSubmission(origin: string, script: string, localize: CustomCallDispatchInput["localizeTaskAsset"] = unreachable) {
    const connectionToVendor = transport(async (payload, options) => {
      await options?.beforeSend?.();
      return await runCustomCallTask({
        ...connection(origin), apiKey: "", customConfig: {}, script, taskKind: "text_to_image", kind: "text_to_image", wantedKind: "image",
        request: payload.request as TaskRequest, projectId: CANVAS_TEST_PROJECT, nodeId: "node-1", grantId: "g", taskId: "task-stall",
        spendGate: (async () => undefined) as never, localizeTaskAsset: localize,
      }) as CanvasTaskResult;
    });
    const fx = setupCanvasShots({ transport: connectionToVendor });
    return { fx, connectionToVendor };
  }

  async function submitAndPoll(reply: Record<string, unknown>, script: string) {
    const stand = await loopback(reply);
    const { fx, connectionToVendor } = scriptSubmission(stand.origin, script);

    const shown = await runTaskIpcGuard({}, async () => {
      await fx.submit("node-1", "rr-1");
      // 旧行为会回「排队中」，往下是一次次取回、每次把脚本再跑一遍：照样追两次，跑几次由下面的计数说话。
      await poll(fx);
      await poll(fx);
    }).then(() => "", (error: Error) => error.message);

    expect(sandbox.runs, "脚本只许跑 1 次").toBe(1);
    expect(stand.paid).toHaveLength(1);
    return { fx, stand, connectionToVendor, card: classifyGenerationError(shown) };
  }

  const scope = { projectId: CANVAS_TEST_PROJECT, nodeId: "node-1", resend: false, initiator: "user", senderId: 7 };
  const runId = canvasRunIdFor("rr-1");
  const held = (fx: ReturnType<typeof setupCanvasShots>) =>
    Object.values(fx.repository.readBudgetLedger(scope.projectId, runId).reservations).map(r => r.status);
  function expectUnconfirmed(fx: ReturnType<typeof setupCanvasShots>) {
    expect.soft(jobOf(fx).status).toBe("submission_unknown");
    expect.soft(held(fx)).toEqual(["unsettled"]);
    expect.soft(fx.runs.resend.decideResend(scope)).toMatchObject({ action: "ask", resultUnknown: true });
    expect.soft(fx.runs.resend.decideResend({ ...scope, initiator: "agent" }).action).toBe("refuse");
  }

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
    const { fx, card } = await submitAndPoll({ message: "账户余额不足，请充值", code: 402 }, SCRIPT);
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
    const { fx, card } = await submitAndPoll(reply, script);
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
    expect(reopened.runs.canvasOpenRuns(scope)).toEqual([]);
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
