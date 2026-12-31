import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { agreedPriceOf, spentOf, type ChargedTake } from "../shared/contracts/vendorCharge";
import type { VendorPriceQuote } from "../shared/contracts/vendorPricePreview";
import { CANVAS_TEST_PROJECT as PROJECT, canvasTestRequest, setupCanvasShots } from "./canvasShotTestUtils";

// 花了多少 = 供应商真扣的 → 他点头那一刻键上印的价。那个价点头时记在批准这一笔的门上，取回片子时从门上抄，
// 中间价目怎么变都不重算；真扣费只会盖掉它，反过来不行。

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }); });

/** 公开价目上的价：账本不认（授权按「估不出」走），键上照样印得出来。 */
const listed = (usd: number): VendorPriceQuote => ({ kind: usd === PRICES.small ? "lower-bound" : "estimate", origin: "snapshot", source: "test", asOf: "2026-12-01", unit: "usd", usd });
/** `small` 那一档键上印的是「至少」。 */
const PRICES: Record<string, number> = { big: 0.27, small: 0.05 };

function setup(priceOf: (prompt: string) => number | null, root?: string) {
  const harness = setupCanvasShots({
    ...(root ? { root } : {}),
    quote: ({ request }) => { const usd = priceOf(request!.prompt ?? ""); return agreedPriceOf(usd === null ? null : listed(usd)); },
  });
  if (!root) roots.push(harness.root);
  const poll = (runRecordId: string) => harness.runs.poll({ projectId: PROJECT, runRecordId, senderId: harness.senderId });
  const gateOf = (runRecordId: string) => harness.repository.read(PROJECT, canvasRunIdFor(runRecordId))!.gates.at(-1)!;
  return { ...harness, poll, gateOf };
}
type Result = Awaited<ReturnType<ReturnType<typeof setup>["poll"]>>;
const costOf = (result: Result) => {
  const { provenance, priceAtLeast } = (result ?? {}) as ChargedTake;
  return provenance?.cost && { ...provenance.cost, ...(priceAtLeast ? { priceAtLeast } : {}) };
};
const agreed = (amount: number) => ({ amount, currency: "usd", unit: "estimate", ...(amount === PRICES.small ? { priceAtLeast: true } : {}) });

describe("花了多少，按他点头那一刻键上的价", () => {
  it("当场出、查回来、重开项目再查，都是点头那个价；之后价目怎么变都不动，也不进授权上限", async () => {
    const harness = setup((prompt) => PRICES[prompt] ?? null);
    expect(costOf(await harness.submit("node-a", "run-now", "big"))).toEqual(agreed(0.27));

    const landed = harness.vendor.answer;
    harness.vendor.answer = async () => ({ id: "task-later", kind: "text_to_image", status: "queued", assets: [], raw: {} });
    expect(costOf(await harness.submit("node-b", "run-later", "small"))).toBeUndefined();
    harness.vendor.answer = landed;
    expect(costOf(await harness.poll("run-later"))).toEqual(agreed(0.05));

    const reopened = setup(() => 9, harness.root);
    for (const again of [1, 2]) expect([again, costOf(await reopened.poll("run-now")), costOf(await reopened.poll("run-later"))]).toEqual([again, agreed(0.27), agreed(0.05)]);
    const { shownPrice, requestedSpend, requestedUnknownJobs, authorizationEnvelope } = harness.gateOf("run-now");
    expect([shownPrice, requestedSpend, requestedUnknownJobs]).toEqual([{ amount: 0.27, currency: "usd" }, 0, 1]);
    expect(JSON.stringify(authorizationEnvelope)).not.toContain("0.27");
  });

  it("整批点一次头，每一镜各记各的；停掉没发出去的那一镜没有价可算；排队时价目变了，记的还是点头那个", async () => {
    let since = 1;
    const harness = setup((prompt) => PRICES[prompt] * since);
    const shot = (nodeId: string, prompt: string) => ({ nodeId, runRecordId: `run-${nodeId}`, approved: { requests: [canvasTestRequest(nodeId, prompt)] as const, awaits: [] } });
    harness.consent([shot("a", "big"), shot("b", "small"), shot("c", "big")] as unknown as Parameters<typeof harness.consent>[0]);
    harness.withdraw(["run-c"], "stopped");
    since = 2;
    expect([costOf(await harness.take("a", "run-a")), costOf(await harness.take("b", "run-b"))]).toEqual([agreed(0.27), agreed(0.05)]);
    await expect(harness.take("c", "run-c")).rejects.toMatchObject({ code: "canvas_generation_withdrawn" });
    expect(harness.repository.read(PROJECT, canvasRunIdFor("run-c"))!.gates).toEqual([]);
  });

  it("供应商回了真扣费就只认真扣的；没拍成的不算；键上没印过价的就空着，不拿现在的价猜", async () => {
    const harness = setup((prompt) => PRICES[prompt] ?? null);
    const answer = harness.vendor.answer;
    harness.vendor.answer = async (n) => ({ ...await answer(n), settledUsd: 0.21 });
    const charged = await harness.submit("node-a", "run-charged", "big");
    expect([costOf(charged), spentOf("acme", charged as ChargedTake)]).toMatchObject([undefined, { actual: true, price: { usd: 0.21 } }]);

    harness.vendor.answer = async () => ({ id: "task-failed", kind: "text_to_image", status: "failed", assets: [], raw: {}, error: "no" });
    expect(costOf(await harness.submit("node-b", "run-failed", "big").catch(() => null))).toBeUndefined();

    harness.vendor.answer = answer;
    expect(costOf(await harness.submit("node-c", "run-unpriced", "unlisted"))).toBeUndefined();
    expect(costOf(await setup(() => 9, harness.root).poll("run-unpriced"))).toBeUndefined();
  });
});
