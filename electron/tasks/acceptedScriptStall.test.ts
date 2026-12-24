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

import { CANVAS_TEST_PROJECT, setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import type { CanvasTaskResult, CanvasTransport } from "../capabilityCore/canvasTransportProvider";
import { resetSpendFixture } from "../capabilityCore/agentPanelSpendConfirmTestUtils";
import { runCustomCallTask } from "../catalog/customCallDispatch";
import { checkpointPaidResponse } from "../productionRun/paidSubmissionReceipt";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { applySystemProxy } from "../systemProxy";
import type { TaskRequest } from "../taskTypes";
import type { Model, Vendor } from "../catalog/types";
import { MAY_STILL_BE_BILLED } from "../shared/nomiErrorCodes";
import { classifyGenerationError } from "../../src/workbench/observability/classifyError";
import { recoverAcceptedTask } from "./acceptedTaskResult";
import { runTaskIpcGuard } from "./taskIpcGuard";

const SCRIPT = "await http.post('/generate', { prompt }); while (true) {}";
const servers: http.Server[] = [];

async function loopback() {
  const paid: string[] = [];
  const server = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      paid.push(String(request.method));
      response.writeHead(200, { "content-type": "application/json", connection: "close" });
      response.end(JSON.stringify({ url: "https://cdn.example/a.png" }));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { origin: `http://127.0.0.1:${(server.address() as net.AddressInfo).port}`, paid };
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
  await applySystemProxy({ setProxy: async () => undefined } as unknown as Session, { mode: "off", customUrl: "" });
});
afterEach(async () => {
  sandbox.runs = 0;
  for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
  resetSpendFixture();
});

const jobOf = (fx: ReturnType<typeof setupCanvasShots>) =>
  fx.repository.read(CANVAS_TEST_PROJECT, canvasRunIdFor("rr-1"))!.jobs.at(-1)!;
const poll = (fx: ReturnType<typeof setupCanvasShots>) =>
  fx.runs.poll({ projectId: CANVAS_TEST_PROJECT, runRecordId: "rr-1", senderId: 7 });

describe("脚本收到回话后停不下来", () => {
  it("提交当场收场：脚本只跑 1 次、付费请求 1 次，卡上说停不下来和可能计费，再发先问", async () => {
    const stand = await loopback();
    const fx = setupCanvasShots({
      transport: transport(async (payload, options) => {
        await options?.beforeSend?.();
        return await runCustomCallTask({
          ...connection(stand.origin), apiKey: "", customConfig: {}, script: SCRIPT, taskKind: "text_to_image", kind: "text_to_image", wantedKind: "image",
          request: payload.request as TaskRequest, projectId: CANVAS_TEST_PROJECT, nodeId: "node-1", grantId: "g", taskId: "task-stall",
          spendGate: (async () => undefined) as never, localizeTaskAsset: (async () => { throw new Error("unreachable"); }) as never,
        }) as CanvasTaskResult;
      }),
    });

    const shown = await runTaskIpcGuard({}, async () => {
      await fx.submit("node-1", "rr-1");
      // 旧行为会回「排队中」，往下是一次次取回、每次把脚本再跑一遍：照样追两次，跑几次由下面的计数说话。
      await poll(fx);
      await poll(fx);
    }).then(() => "", (error: Error) => error.message);

    expect(sandbox.runs, "脚本只许跑 1 次").toBe(1);
    expect(stand.paid).toHaveLength(1);
    expect(jobOf(fx)).toMatchObject({ status: "needs_attention", errorCode: "output_retrieval_failed" });
    expect(jobOf(fx).providerTaskId || "", "没有可再查的任务，不给「重新取回」").toBe("");
    const card = classifyGenerationError(shown);
    expect(card).toMatchObject({ kind: "custom-script-stalled", primary: "open-script" });
    expect(card.hint).toContain("停不下来的循环");
    expect(card.hint).toContain(MAY_STILL_BE_BILLED["zh-CN"]);
    expect(fx.runs.resend.decideResend({ projectId: CANVAS_TEST_PROJECT, nodeId: "node-1", resend: true, initiator: "user", senderId: 7 }).action).toBe("ask");
  }, 60_000);

  // 0.25.1 没有中断：卡死的人只能强退，盘上留下「回话已存、没做完」。升级后第一次取回跑一次就落终态。
  it("老项目里回话已存、没做完：取回只跑 1 次就收场，之后不再跑，付费请求 0 次", async () => {
    const stand = await loopback();
    const { vendor, model } = connection(stand.origin);
    let saved = false;
    const before = setupCanvasShots({
      transport: transport(async (_payload, options) => {
        await options?.beforeSend?.();
        checkpointPaidResponse({ vendor, model, modeId: "text_to_image", source: "script", taskId: "task-old", remoteTaskId: null,
          rawAcceptance: { url: "https://cdn.example/a.png" }, scriptCall: { requestHash: "old", script: "while (true) {}", params: {}, taskKind: "text_to_image" } });
        saved = true;
        return new Promise<never>(() => undefined); // 进程卡死、被强退
      }),
    });
    void before.submit("node-1", "rr-1").catch(() => undefined);
    await vi.waitFor(() => expect(saved).toBe(true));

    const after = setupCanvasShots({ root: before.root, transport: transport(async () => { throw new Error("升级后不许重新提交"); }) });
    expect(sandbox.runs, "只打开项目不跑脚本").toBe(0);
    const first = await poll(after);
    await poll(after);
    await poll(after);

    expect(sandbox.runs, "只许跑 1 次").toBe(1);
    expect(stand.paid).toHaveLength(0);
    expect(first).toMatchObject({ status: "failed" });
    expect(classifyGenerationError(String((first as { error?: string }).error)).kind).toBe("custom-script-stalled");
  }, 60_000);
});
