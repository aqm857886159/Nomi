import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

// 点头绑住的是「要发出去的那一份请求」，不是「哪个节点」。
// 目标：确认卡点了确认之后，供应商收到的那几份，逐字节就是点头时交给主进程封好的那几份；之后谁再递一份别的来，一份都发不出去。
// 走真仓库、真 Run 服务、真收据机构、真提交出口；只有传输换成进程内的假供应商（canvasShotTestUtils）。

import { CANVAS_TEST_PROJECT as PROJECT, canvasTestRequest, setupCanvasShots } from "./canvasShotTestUtils";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { awaitedMediaToken } from "../shared/canvas/approvedRequest";
import type { CanvasShotRequest } from "./appIntegrationCanvasShot";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

function setup(options: Parameters<typeof setupCanvasShots>[0] = {}) {
  const harness = setupCanvasShots(options);
  roots.push(harness.root);
  return harness;
}

/** 2026-12-26 那一笔里的两份：说好的（Mini 480p）和真发出去的（Fast 480p）。 */
const seedance = (nodeId: string, variantId: string, resolution: string, extras: Record<string, unknown> = {}): CanvasShotRequest => ({
  ...canvasTestRequest(nodeId, "雨夜，便利店门口", { modelKey: "doubao-seedance-2.0", archetype: { id: "seedance-2-apimart", modeId: "t2v", variantId }, resolution, ...extras }),
  kind: "text_to_video",
});

const sent = (vendor: ReturnType<typeof setup>["vendor"]) => vendor.executes.map((call) => call.request);

describe("点头的那一份 = 发出去的那一份", () => {
  it.each([
    ["换了更贵的档位（12-26 那一笔）", seedance("node-a", "fast", "480p")],
    ["改了清晰度", seedance("node-a", "mini", "720p")],
  ])("点头之后%s：供应商一份都收不到", async (_label, changed) => {
    const { runs, vendor, consent, gesture } = setup();
    consent([{ nodeId: "node-a", runRecordId: "run-node-a-1", approved: { requests: [seedance("node-a", "mini", "480p")], awaits: [] } }]);

    // 类型上写不出「同意过的再带一份请求」；这里模拟旧渲染层 / 坏掉的调用方硬递。
    await expect(runs.submit({ projectId: PROJECT, nodeId: "node-a", runRecordId: "run-node-a-1", vendor: "acme", request: changed, gesture, senderId: 7 })).rejects.toThrow();

    expect(sent(vendor)).toEqual([]);
  });

  it("什么都不改：三镜各发一次，发的就是点头的那三份", async () => {
    const { vendor, consent, take } = setup();
    const shots = ["node-a", "node-b", "node-c"].map((nodeId) => ({ nodeId, runRecordId: `run-${nodeId}`, request: seedance(nodeId, "mini", "480p") }));
    consent(shots.map(({ request, ...shot }) => ({ ...shot, approved: { requests: [request], awaits: [] } })));

    for (const shot of shots) await take(shot.nodeId, shot.runRecordId);

    expect(sent(vendor)).toEqual(shots.map((shot) => shot.request));
  });

  it("首帧先出、镜头后发：只多出声明过的那一处；填别的东西一份都发不出去", async () => {
    const { vendor, consent, take } = setup();
    const token = awaitedMediaToken("node-frame", "image");
    const video = seedance("node-shot", "mini", "480p", { firstFrameUrl: token });
    consent([
      { nodeId: "node-frame", runRecordId: "run-frame", approved: { requests: [canvasTestRequest("node-frame", "首帧")], awaits: [] } },
      { nodeId: "node-shot", runRecordId: "run-shot", approved: { requests: [video], awaits: [{ token, from: "node-frame", gives: "media" }] } },
      { nodeId: "node-other", runRecordId: "run-other", approved: { requests: [{ ...video, extras: { ...video.extras, nodeId: "node-other" } }], awaits: [{ token, from: "node-frame", gives: "media" }] } },
    ]);
    const frame = await take("node-frame", "run-frame");
    const url = frame.assets[0]!.url;

    // 不是那一步出的图、多填一处没声明过的：都不发。
    await expect(take("node-other", "run-other", { request: 0, values: { [token]: "https://elsewhere.invalid/other.png" } })).rejects.toThrow();
    await expect(take("node-other", "run-other", { request: 0, values: { [token]: url, resolution: "1080p" } })).rejects.toThrow();
    expect(sent(vendor)).toHaveLength(1);

    await take("node-shot", "run-shot", { request: 0, values: { [token]: url } });
    expect(sent(vendor)).toHaveLength(2);
    expect(sent(vendor)[1]).toEqual(seedance("node-shot", "mini", "480p", { firstFrameUrl: url }));
  });
});

describe("批量镜头沿用选中模板的批准价", () => {
  const first = canvasTestRequest("node-a", "first", { aspectRatio: "1:1" });
  const second = canvasTestRequest("node-a", "second", { aspectRatio: "16:9" });
  const approve = (h: ReturnType<typeof setup>) => h.consent([{
    nodeId: "node-a", runRecordId: "priced", approved: { requests: [first, second], awaits: [] },
  }]);
  const take = (h: ReturnType<typeof setup>) => h.take("node-a", "priced", { request: 1, values: {} });
  const runId = canvasRunIdFor("priced");
  const reservations = (h: ReturnType<typeof setup>) =>
    Object.values(h.repository.readBudgetLedger(PROJECT, runId).reservations).map(row => row.status);

  it("预演期间第二份涨价，第一份正好就是新价：收回同意，不补批", async () => {
    let amount = 7;
    const h = setup({
      quote: ({ request }) => ({ known: true, amount: request.prompt === first.prompt ? 19 : amount }),
      get previewBlock() { queueMicrotask(() => { amount = 19; }); return null; },
    });
    approve(h);
    await expect(take(h)).rejects.toMatchObject({ code: "generation_input_changed" });
    await expect(take(h)).rejects.toMatchObject({ code: "canvas_generation_withdrawn" });
    expect(h.repository.readApprovals(PROJECT, runId)).toHaveLength(0);
    expect(reservations(h)).toEqual([]);
    expect(h.vendor.executes).toHaveLength(0);
  });

  it.each([19, null])("封存后等上传，第二份变为 %s：不发，释放原预留", async (next) => {
    let amount: number | null = 7;
    let posts = 0;
    const h = setup({
      quote: ({ request }) => request.prompt === first.prompt ? { known: true, amount: 19 }
        : amount === null ? { known: false } : { known: true, amount },
      transport: {
        networkTransport: "app-fetch",
        execute: async (_payload, options) => {
          await Promise.resolve();
          amount = next;
          await options.beforeSend!();
          posts += 1;
          return { id: "unexpected", status: "queued", kind: "text_to_image", assets: [] };
        },
        fetchResult: async () => { throw new Error("unexpected poll"); },
      },
    });
    approve(h);
    await expect(take(h)).rejects.toMatchObject({ code: "generation_input_changed" });
    await expect(take(h)).resolves.toMatchObject({ status: "failed" });
    expect(posts).toBe(0);
    const run = h.repository.read(PROJECT, runId)!;
    expect(run.budget).toMatchObject({ authorized: 7, reserved: 0, actual: 0 });
    expect(run.jobs[0]).toMatchObject({ errorCode: "provider_not_reached" });
    expect(h.repository.readApprovals(PROJECT, runId)).toHaveLength(1);
    expect(reservations(h)).toEqual(["released"]);
  });

  it.each([true, false])("确认时已知价=%s，封存第二份 7 点，同一意图只发一次", async (known) => {
    let priced = known;
    const shown = { amount: 7, currency: "credits" as const };
    const h = setup({ quote: ({ request }) => request.prompt === first.prompt ? { known: true, amount: 19 }
      : priced ? { known: true, amount: 7, shown } : { known: false } });
    approve(h);
    priced = true;
    await expect(take(h)).resolves.toMatchObject({ status: "succeeded" });
    await expect(take(h)).resolves.toMatchObject({ status: "succeeded" });
    expect(sent(h.vendor)).toEqual([second]);
    expect(h.repository.read(PROJECT, runId)?.budget).toMatchObject({ authorized: 7, reserved: 7, actual: 0 });
    expect(h.repository.read(PROJECT, runId)?.gates.at(-1)?.shownPrice).toEqual(known ? shown : undefined);
    expect(h.repository.readApprovals(PROJECT, runId)).toHaveLength(1);
    expect(reservations(h)).toEqual(["reserved"]);
  });
});
