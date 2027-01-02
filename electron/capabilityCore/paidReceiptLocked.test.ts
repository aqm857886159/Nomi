import fs from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Windows 上同步盘 / 杀毒软件占住文件（EBUSY）时，花过钱的单号不能丢，没发出去的不能说成「结果未知」。
// 走真仓库、真提交出口、真回执信封；供应商是进程内假的，「被占」是对 node:fs 的打开 / 改名报 EBUSY。

import { checkpointPaidResponse } from "../productionRun/paidSubmissionReceipt";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { waitForProduction } from "../productionRun/productionRunTestHelpers";
import { CANVAS_TEST_PROJECT as PROJECT, canvasTestRequest, setupCanvasShots } from "./canvasShotTestUtils";
import type { CanvasTransport } from "./canvasTransportProvider";
import type { WorkspaceProjectRecordV2 } from "../workspace/workspaceTypes";

const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

const asset = { type: "image" as const, url: `nomi-local://asset/${PROJECT}/assets/out.png` };

/** 供应商回话的那一刻照生产那样存收据（checkpointPaidResponse），然后回「排队中」。 */
function paidVendor(onReply: () => void = () => undefined) {
  const sent: string[] = [];
  const transport: CanvasTransport = {
    execute: async (_payload, options) => {
      await options?.beforeSend?.();
      sent.push("POST");
      onReply();
      const model = { vendorKey: "acme", modelKey: "img-model", kind: "image", enabled: true } as never;
      checkpointPaidResponse({ vendor: { key: "acme", authType: "none" } as never, model, source: "profile",
        taskId: "remote-1", remoteTaskId: "remote-1", rawAcceptance: { task_id: "remote-1" } });
      return { id: "remote-1", kind: "text_to_image", status: "queued", assets: [], raw: {} };
    },
    fetchResult: async () => ({ result: { id: "remote-1", kind: "text_to_image", status: "succeeded", assets: [asset], raw: {} } }),
  };
  return { sent, transport };
}

function setup(transport: CanvasTransport, root?: string) {
  const harness = setupCanvasShots({ transport, ...(root ? { root } : {}) });
  if (!root) roots.push(harness.root);
  return harness;
}

// 先照常交一次：目录这类首次才写的文件在装上假锁之前就写好，假锁只碰这一单的账。
beforeAll(async () => { await setup(paidVendor().transport).submit("warm-node", "warm-click"); });

/** 让匹配到的文件「被别的程序占着」：写方式打开、改名盖上去都报 EBUSY。读不拦。 */
function occupy(matches: (file: string) => boolean, busy: () => boolean) {
  const hits = { count: 0 };
  const refuse = (file: unknown) => {
    if (!matches(String(file)) || !busy()) return;
    hits.count += 1;
    throw Object.assign(new Error(`EBUSY: resource busy or locked, open '${String(file)}'`), { code: "EBUSY" });
  };
  const open = fs.openSync.bind(fs), rename = fs.renameSync.bind(fs);
  vi.spyOn(fs, "openSync").mockImplementation(((file: string, flags: never, mode: never) => { if (flags !== "r") refuse(file); return open(file, flags, mode); }) as never);
  vi.spyOn(fs, "renameSync").mockImplementation(((from: string, to: string) => { refuse(to); return rename(from, to); }) as never);
  return hits;
}

const isReceipt = (file: string) => /jobs[\\/][^\\/]+[\\/][^\\/]*\.json$/.test(file) && !file.includes("lock");
const ledger = (name: string) => (file: string) => file.endsWith(name);

describe("文件被别的程序占着", () => {
  it("批量卡交之前收据被占，已告知没发出去的那一镜重启后不再自动交", async () => {
    const vendor = paidVendor();
    const nodeId = "node-batch", runRecordId = "click-batch";
    const request = canvasTestRequest(nodeId);
    const readProject = () => ({
      id: PROJECT, immutableProjectUuid: "uuid-1", projectGeneration: 1, revision: 3,
      payload: { generationCanvas: { nodes: [{ id: nodeId, kind: "image", prompt: request.prompt }], edges: [] } },
    }) as unknown as WorkspaceProjectRecordV2;
    const options = { transport: vendor.transport, readProject };
    const h = setupCanvasShots(options);
    roots.push(h.root);
    const { runIds } = h.runs.consent({ projectId: PROJECT, senderId: h.senderId, gesture: h.gesture,
      shots: [{ nodeId, runRecordId, vendor: "acme", approved: { requests: [request], awaits: [] } }] });
    const hits = occupy(isReceipt, () => true);
    await expect(h.take(nodeId, runRecordId)).rejects.toMatchObject({ code: "submission_not_sent" });
    vi.restoreAllMocks();
    expect(hits.count).toBeGreaterThan(0);
    const restarted = setupCanvasShots({ ...options, root: h.root });
    restarted.runs.recoverOrphans(PROJECT);
    const job = () => restarted.repository.read(PROJECT, runIds[0]!)?.jobs[0];
    await waitForProduction(() => job()?.status === "needs_attention" || Boolean(job()?.providerTaskId));
    expect(vendor.sent).toHaveLength(0);
    expect(job()).toMatchObject({
      status: "needs_attention", errorCode: "provider_not_reached",
    });
  });

  it("收据被占 5 秒：放开后单号落盘、图取得回来，供应商只收到一次", async () => {
    let locked = false;
    let replied!: () => void;
    const reply = new Promise<void>((resolve) => { replied = resolve; });
    const vendor = paidVendor(() => {
      locked = true;
      setTimeout(() => { locked = false; }, 5_000);
      replied();
    });
    const h = setup(vendor.transport);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const hits = occupy(isReceipt, () => locked);
    const run = () => h.repository.read(PROJECT, canvasRunIdFor("click-1"))!;
    let said = "ok";
    const submitted = h.submit("node-1", "click-1").catch((error: Error) => { said = error.message; });
    await Promise.race([reply, submitted]);
    await vi.advanceTimersByTimeAsync(4_900);
    expect(hits.count).toBeGreaterThan(0);
    expect(run().jobs[0]!.status).toBe("submitting");
    await vi.advanceTimersByTimeAsync(500);
    await submitted;
    vi.useRealTimers();
    expect(said).toBe("ok");
    expect(run().jobs[0]).toMatchObject({ status: expect.not.stringContaining("unknown"), providerTaskId: "remote-1" });
    const result = await h.runs.poll({ projectId: PROJECT, runRecordId: "click-1", senderId: h.senderId });
    expect(result).toMatchObject({ status: "succeeded", assets: [{ url: asset.url }] });
    expect(vendor.sent).toHaveLength(1);
  });

  it("花费账、命令账在发之前被占 0.3 秒：照常发出去", async () => {
    for (const name of ["budget-ledger.ndjson", "commands.ndjson"]) {
      const vendor = paidVendor();
      const h = setup(vendor.transport);
      let since: number | undefined;
      const hits = occupy(ledger(name), () => {
        since ??= process.uptime();
        return process.uptime() - since < 0.3;
      });
      await h.submit("node-1", "click-1");
      vi.restoreAllMocks();
      expect(hits.count, name).toBeGreaterThan(0);
      expect(vendor.sent, name).toHaveLength(1);
    }
  });

  it("发之前一直占着不放：说「没发出去」，不说「结果未知」，放开后再点只发一次", async () => {
    const locks = { "花费账": ledger("budget-ledger.ndjson"), "命令账": ledger("commands.ndjson"), "意向账": ledger("intents.ndjson"), "收据": isReceipt,
      "封好信封以后快照": ledger("run.json") };
    for (const [name, matches] of Object.entries(locks)) {
      const vendor = paidVendor();
      const h = setup(vendor.transport);
      const jobs = `${h.root}/.nomi/runs/${canvasRunIdFor("click-1")}/jobs`;
      const sealed = () => fs.existsSync(jobs) && fs.readdirSync(jobs).some((job) => fs.readdirSync(`${jobs}/${job}`).some((file) => file.endsWith(".json")));
      const hits = occupy((file) => file.includes(canvasRunIdFor("click-1")) && matches(file), name === "封好信封以后快照" ? sealed : () => true);
      const error = await h.submit("node-1", "click-1").then(() => null, (reason: Error & { code?: string }) => reason);
      vi.restoreAllMocks();
      expect(hits.count, name).toBeGreaterThan(0);
      expect(vendor.sent, name).toHaveLength(0);
      expect(error?.code, name).toBe("submission_not_sent");
      // 重开软件：这一笔不许被补判成「结果未知」。
      const restarted = setup(vendor.transport, h.root);
      restarted.runs.recoverOrphans(PROJECT);
      const job = restarted.repository.read(PROJECT, canvasRunIdFor("click-1"))?.jobs[0];
      expect(job?.status ?? "none", name).not.toBe("submission_unknown");
      const reservations = Object.values(restarted.repository.readBudgetLedger(PROJECT, canvasRunIdFor("click-1")).reservations);
      expect(reservations.filter((reservation) => reservation.status !== "released"), name).toEqual([]);
      await restarted.submit("node-1", "click-2");
      expect(vendor.sent, name).toHaveLength(1);
    }
  });
});
