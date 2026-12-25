// 「脚本发出付费请求、回话到了、然后停不下来」：最多卡一次，当场收场，付费请求只有那一次（2026-12-24 验收查出取回时又跑了七遍）。
// 真自定义调用派发（回话收据由它落）→ 真提交出口 → 真取回；只有供应商是本机回环。
// 每条「卡死」真等满产品的 10 秒上限，所以按场景分三个测试文件并行跑；这里只放它们共用的搭台。
import http from "node:http";
import type net from "node:net";
import type { Session } from "electron";
import { afterEach, beforeAll, expect, vi } from "vitest";

const counter = vi.hoisted(() => ({ runs: 0 }));
vi.mock("../../catalog/customCallSandbox", async (original) => {
  const real = await original<typeof import("../../catalog/customCallSandbox")>();
  return { ...real, runCustomCallSandbox: (input: Parameters<typeof real.runCustomCallSandbox>[0]) => { counter.runs += 1; return real.runCustomCallSandbox(input); } };
});

import { CANVAS_TEST_PROJECT, setupCanvasShots } from "../../capabilityCore/canvasShotTestUtils";
import type { CanvasTaskResult, CanvasTransport } from "../../capabilityCore/canvasTransportProvider";
import { resetSpendFixture } from "../../capabilityCore/agentPanelSpendConfirmTestUtils";
import { runCustomCallTask, type CustomCallDispatchInput } from "../../catalog/customCallDispatch";
import { canvasRunIdFor } from "../../productionRun/canvasShotRunIndex";
import * as proxy from "../../systemProxy";
import type { TaskRequest } from "../../taskTypes";
import type { Model, Vendor } from "../../catalog/types";
import { recoverAcceptedTask } from "../acceptedTaskResult";
import { runTaskIpcGuard } from "../taskIpcGuard";

export const sandbox = counter;
export const SCRIPT = "await http.post('/generate', { prompt }); while (true) {}";
export const servers: http.Server[] = [];

export async function loopback(reply: Record<string, unknown> = { url: "https://cdn.example/a.png" }) {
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

export function connection(origin: string) {
  const vendor = { key: "acme", name: "acme", enabled: true, authType: "none", baseUrlHint: origin, createdAt: "", updatedAt: "" } as unknown as Vendor;
  const model = { vendorKey: "acme", modelKey: "img-model", labelZh: "m", kind: "image", enabled: true, createdAt: "", updatedAt: "" } as unknown as Model;
  return { vendor, model };
}

export function transport(execute: CanvasTransport["execute"]): CanvasTransport {
  return {
    networkTransport: "app-fetch",
    execute,
    recover: (receipt, request) => recoverAcceptedTask(receipt, request as TaskRequest),
    fetchResult: async (input) => ({ result: { id: String(input.taskId), kind: "text_to_image", status: "running", assets: [], raw: {} } }),
  };
}

export function setupStallFixture() {
  beforeAll(async () => {
    await proxy.applySystemProxy({ setProxy: async () => undefined } as unknown as Session, { mode: "off", customUrl: "" });
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    sandbox.runs = 0;
    for (const server of servers.splice(0)) await new Promise<void>((resolve) => server.close(() => resolve()));
    resetSpendFixture();
  });
}

export const jobOf = (fx: ReturnType<typeof setupCanvasShots>) =>
  fx.repository.read(CANVAS_TEST_PROJECT, canvasRunIdFor("rr-1"))!.jobs.at(-1)!;
export const poll = (fx: ReturnType<typeof setupCanvasShots>) =>
  fx.runs.poll({ projectId: CANVAS_TEST_PROJECT, runRecordId: "rr-1", senderId: 7 });

const unreachable = async (): Promise<never> => { throw new Error("unreachable"); };
export function scriptSubmission(origin: string, script: string, localize: CustomCallDispatchInput["localizeTaskAsset"] = unreachable) {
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

export async function submitAndPoll(reply: Record<string, unknown>, script: string) {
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
  return { fx, stand, connectionToVendor, shown };
}

export const scope = { projectId: CANVAS_TEST_PROJECT, nodeId: "node-1", resend: false, initiator: "user", senderId: 7 };
export const runId = canvasRunIdFor("rr-1");
export const held = (fx: ReturnType<typeof setupCanvasShots>) =>
  Object.values(fx.repository.readBudgetLedger(scope.projectId, runId).reservations).map(r => r.status);
export function expectUnconfirmed(fx: ReturnType<typeof setupCanvasShots>) {
  expect.soft(jobOf(fx).status).toBe("submission_unknown");
  expect.soft(held(fx)).toEqual(["unsettled"]);
  expect.soft(fx.runs.resend.decideResend(scope)).toMatchObject({ action: "ask", resultUnknown: true });
  expect.soft(fx.runs.resend.decideResend({ ...scope, initiator: "agent" }).action).toBe("refuse");
}
