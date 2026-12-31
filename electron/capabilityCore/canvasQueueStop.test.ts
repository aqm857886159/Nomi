import fs from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { CANVAS_TEST_PROJECT as PROJECT, setupCanvasShots } from "./canvasShotTestUtils";
import { canvasRunIdFor, openCanvasRuns } from "../productionRun/canvasShotRunIndex";
import { VendorRequestError } from "../vendor/vendorHttp";

// 停一笔画布生成：确定没交到供应商手里的真停、一次都不再发；收下了的、说不清收没收下的一律不动。
// 真仓库、真提交出口、真退避，只有供应商是假的。

const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const refusal = (httpStatus: number, busy: boolean) => new VendorRequestError(`HTTP ${httpStatus}`, {
  vendorKey: "acme", method: "POST", url: "x", httpStatus, upstreamMsg: `HTTP ${httpStatus}`, category: busy ? "rate_limit" : "server", retryable: true,
} as ConstructorParameters<typeof VendorRequestError>[1], { httpStatus, taskIdReturned: false, envelopeFailure: false, ...(busy ? { concurrencyBusy: true } : {}) });
const busy = () => refusal(429, true);
const accepted = (id: string) => ({ id, kind: "text_to_image", status: "queued" as const, assets: [], raw: {} });

function setup() {
  const h = setupCanvasShots();
  roots.push(h.root);
  const run = (id: string) => h.repository.read(PROJECT, canvasRunIdFor(id))!;
  return { ...h, run, job: (id: string) => run(id).jobs[0], stopped: () => h.withdrawnNotices.flatMap((notice) => notice.runRecordIds) };
}

/** 供应商手里压着的那一下，什么时候回、回什么由测试说。 */
function held(h: ReturnType<typeof setup>) {
  let answer!: (value: ReturnType<typeof accepted>) => void;
  let fail!: (error: unknown) => void;
  h.vendor.answer = () => new Promise((resolve, reject) => { answer = resolve as typeof answer; fail = reject; });
  return { accept: (id: string) => answer(accepted(id)), refuse: (error: unknown) => fail(error) };
}

it("供应商说忙、本机排着再试的那一笔：停了一次都不再发，这张卡马上能再点", async () => {
  vi.useFakeTimers();
  const h = setup();
  h.vendor.answer = async () => { throw busy(); };
  await h.submit("node-a", "waiting");
  h.withdraw(["waiting"], "removed");
  expect(h.run("waiting").status).toBe("cancelled");
  expect(h.stopped()).toEqual(["waiting"]);
  expect(openCanvasRuns(h.root)).toEqual([]);

  h.vendor.answer = async () => accepted("again");
  await expect(h.submit("node-a", "clicked-again")).resolves.toMatchObject({ id: "again" });
  await vi.advanceTimersByTimeAsync(40_000);
  expect(h.vendor.executes).toHaveLength(2);
  await expect(h.runs.poll({ projectId: PROJECT, runRecordId: "waiting", senderId: h.senderId })).resolves.toMatchObject({ error: "cancelled", stoppedInQueue: true });
  expect(h.job("clicked-again").providerTaskId).toBe("again");
});

it.each([
  ["忙、没收", (vendor: ReturnType<typeof held>) => vendor.refuse(busy()), true],
  ["收下了", (vendor: ReturnType<typeof held>) => vendor.accept("task-1"), false],
  ["没有回音", (vendor: ReturnType<typeof held>) => vendor.refuse(refusal(504, false)), false],
] as const)("停的时候那一下正在路上，供应商回「%s」", async (_answer, reply, stops) => {
  const h = setup();
  const vendor = held(h);
  const click = h.submit("node-a", "on-the-wire").catch(() => undefined);
  await vi.waitFor(() => expect(h.job("on-the-wire")?.status).toBe("submitting"));
  await vi.waitFor(() => expect(h.vendor.executes).toHaveLength(1));
  h.withdraw(["on-the-wire"], "user_closed");
  expect(h.run("on-the-wire").status).not.toBe("cancelled");
  reply(vendor);
  await click;
  await new Promise((resolve) => setTimeout(resolve, 1_300));
  expect(h.vendor.executes).toHaveLength(1);
  expect(h.run("on-the-wire").status === "cancelled").toBe(stops);
  expect(h.stopped()).toEqual(stops ? ["on-the-wire"] : []);
});

it("窗口还在准备的时候就停了：到了主进程也不发", async () => {
  const h = setup();
  h.withdraw(["preparing"], "removed");
  await expect(h.submit("node-a", "preparing")).rejects.toMatchObject({ code: "canvas_generation_withdrawn" });
  expect(h.vendor.executes).toHaveLength(0);
});

it("让助手停：正在重试的那一下有了回音才算数", async () => {
  const h = setup();
  h.vendor.answer = async () => { throw busy(); };
  await h.submit("node-a", "retrying");
  const vendor = held(h);
  await vi.waitFor(() => expect(h.vendor.executes).toHaveLength(2), { timeout: 3_000 });
  const stopping = h.runs.stopRuns({ projectId: PROJECT, canvasRunIds: [canvasRunIdFor("retrying")] });
  setTimeout(() => vendor.refuse(busy()), 150);
  await stopping;
  expect(h.run("retrying").status).toBe("cancelled");
});

it("一批跑完收回剩下的同意，不碰还在排着再试的", async () => {
  const h = setup();
  h.vendor.answer = async () => { throw busy(); };
  await h.submit("node-a", "waiting");
  h.withdraw(["waiting"], "stopped");
  expect(h.run("waiting").status).not.toBe("cancelled");
  h.withdraw(["waiting"], "removed");
});
