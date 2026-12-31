import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildWorld, type World } from "../../tests/world";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { installFetchCapture, type FetchCapture } from "../parity/generationParityTestUtils";
import { canvasRunIdFor } from "../productionRun/canvasShotRunIndex";
import { resetFingerprintCacheForTests } from "../vendor/fingerprintCache";
import { taskCache } from "../tasks/taskCache";
import { CANVAS_TEST_PROJECT as projectId, setupCanvasShots } from "./canvasShotTestUtils";
import { createRunObservationDrivers } from "./appIntegrationRunObservation";
import { lazyCanvasTransport, type CanvasTaskResult } from "./canvasTransportProvider";
import type { TaskResultDto } from "../../src/workbench/api/taskApi";
import { createGenerationNode } from "../../src/workbench/generationCanvas/model/graphOps";
import { appendNodeResultVersion } from "../../src/workbench/generationCanvas/model/nodeResultLifecycle";
import { finalsMadeFrom, isSampleFinalResult, sampleExpiry, sampleFactsOf, sampleFinalExecutionNode, sampleRowOf } from "../../src/workbench/generationCanvas/model/sampleFacts";
import { buildCatalogTaskRequest } from "../../src/workbench/generationCanvas/runner/catalogTaskActions";
import { normalizeCatalogTaskResults } from "../../src/workbench/generationCanvas/runner/catalogTaskResultParse";
import { runTaskIpcGuard } from "../tasks/taskIpcGuard";
import { readGenerationFailureEvidence } from "../shared/generationFailureDetect";
import { decideProblem } from "../shared/observability/errorTaxonomy";

vi.mock("electron", async () => {
  const { electronStub } = await import("../parity/parityElectronMock");
  const { tmpdir } = await import("node:os");
  return electronStub(tmpdir());
});

// 媒体下载与探测的边界。提交、查询、回执、观察者、找回和节点版本都走生产入口。
vi.mock("../assets/projectAssetRemoteImport", async (original) => ({
  ...await original<typeof import("../assets/projectAssetRemoteImport")>(),
  importRemoteAsset: async ({ url }: { url: string }) => {
    const file = path.basename(new URL(url).pathname);
    fs.writeFileSync(path.join(world.rootDir, "assets", file), file);
    return { id: file, data: { url: `nomi-local://asset/${projectId}/assets/${file}`, durationSeconds: 5.25 } };
  },
}));

const vendor = "apimart";
const modelKey = "doubao-seedance-2.5-sample";
const meta = { modelVendor: vendor, modelKey, archetype: { id: "seedance-2.5-apimart-sample", modeId: "t2v" }, duration: 5 };
const nodeId = "sample-node";
let world: World;
let restore: () => void;
let upstream: FetchCapture;
let queryState: "complete" | "polling" | "missing" = "complete";
let reject4k = false;
const routeMessage = "the account that created this draft cannot render 4k; a video rendered from this draft only supports resolution 1080p (got: 4k)";

beforeEach(() => {
  const now = new Date().toISOString();
  world = buildWorld({ projects: [], encryptedApiKeys: { apimart: makeApiKeyRecordFromPlain("sample-mode-fixture", vendor, true, now, now) } });
  restore = world.activate();
  upstream = installFetchCapture();
  queryState = "complete";
  reject4k = false;
  let orders = 0;
  upstream.respondWith(({ method, url, body }) => {
    const route = new URL(url).pathname;
    if (reject4k && method === "POST" && (body as { resolution?: string })?.resolution === "4k")
      return { status: 400, payload: { code: 400, message: routeMessage } };
    if (method === "POST" && route === "/v1/videos/generations")
      return { status: 200, payload: { code: 200, data: [{ task_id: `sample-order-${++orders}`, status: "submitted" }] } };
    if (method !== "GET" || !route.startsWith("/v1/tasks/")) throw new Error(`Unexpected ${method} ${route}`);
    const id = path.basename(route);
    return { status: 200, payload: { code: 200, data: { id, status: queryState === "polling" ? "processing" : "completed",
      credits_cost: id === "sample-order-1" ? 3 : 9,
      result: { videos: queryState === "missing" ? [] : [{ url: [`https://media.example/${id}.mp4`] }] },
    } } };
  });
});

afterEach(() => { upstream.restore(); restore(); world.cleanup(); });

function restart() {
  taskCache.clear();
  resetFingerprintCacheForTests();
  const host = setupCanvasShots({ root: world.rootDir, vendorKey: vendor, transport: lazyCanvasTransport(),
    observe: (submission, project, runId) => driver.observeSingleShotRun(
      submission as Parameters<typeof driver.observeSingleShotRun>[0], project, runId),
  });
  const driver: ReturnType<typeof createRunObservationDrivers> = createRunObservationDrivers({ repository: host.repository, buildSchedulerForRun: () => null });
  return host;
}

type Host = ReturnType<typeof setupCanvasShots>;
const posts = () => upstream.calls.filter(call => call.method === "POST");
const poll = (h: Host, runRecordId: string) => h.runs.poll({ projectId, runRecordId, senderId: h.senderId });
const node = () => ({ ...createGenerationNode({ id: nodeId, kind: "video", prompt: "灯塔" }), meta });
function submit(h: Host, runRecordId: string, request: ReturnType<typeof buildCatalogTaskRequest>["request"], resendDecisionId?: string) {
  return h.runs.submit({ projectId, runRecordId, nodeId, gesture: h.gesture, senderId: h.senderId, vendor,
    request: { ...request, extras: { ...request.extras, projectId } }, resendDecisionId });
}
function land(current: ReturnType<typeof node>, receipt: CanvasTaskResult | null) {
  expect(receipt?.status).toBe("succeeded");
  const [result] = normalizeCatalogTaskResults(receipt as TaskResultDto, current);
  return { ...current, ...appendNodeResultVersion(current, result) };
}
async function makeSample(h: Host) {
  const current = node();
  const { request } = buildCatalogTaskRequest(current);
  const accepted = await submit(h, "draft", request);
  expect(posts().map(call => call.body)).toEqual([expect.objectContaining({ resolution: "480p", draft: true })]);
  h.runs.releaseSender(h.senderId);
  await vi.waitFor(() => expect(h.settled.map(n => n.runRecordId)).toContain("draft"));
  const settled = await poll(h, "draft");
  const online = land(current, settled);
  const fresh = restart();
  const recovered = await poll(fresh, "draft");
  expect(recovered).toEqual(settled);
  expect(await submit(fresh, "draft", request)).toEqual(settled);
  const restored = land(current, recovered);
  const sample = sampleFactsOf(restored, restored.result)!;
  expect(sample).toEqual(sampleFactsOf(online, online.result));
  expect(sample).toMatchObject({ vendorKey: vendor, modelKey, draftTaskId: accepted.id,
    createdAt: restored.result.provenance!.timestamp, extras: { ...JSON.parse(JSON.stringify(request.extras)), projectId } });
  expect(restored.result).toMatchObject({ durationSeconds: 5.25, provenance: { cost: { amount: 3, currency: "credits", unit: "actual" } } });
  expect(sampleRowOf(restored)?.sample).toEqual(sample);
  expect(sampleExpiry(sample.createdAt, sample.archetype.sampleOf.spec.ttlHours, sample.createdAt + 1)).toMatchObject({ kind: "days", count: 6 });
  expect(posts()).toHaveLength(1);
  const finalRequest = (id: string, resolution = "1080p") => {
    const final = { draftTaskId: sample.draftTaskId, resolution };
    const execution = sampleFinalExecutionNode(restored, sample, final);
    return buildCatalogTaskRequest(execution, { idempotencyKey: id, sampleFinal: final }).request;
  };
  return { fresh, restored, finalRequest };
}

describe("样片和高清按原单找回", () => {
  it("4k 明确拒绝时保留原样片，不自动降档。下一次手动选择 1080p 只发一单", async () => {
    const { fresh, restored, finalRequest } = await makeSample(restart());
    expect(() => finalRequest("bad", "2160p")).toThrow();
    reject4k = true;
    const request = finalRequest("high", "4k");
    const message = await runTaskIpcGuard({ request }, () => submit(fresh, "high", request))
      .then(() => "", (error: Error) => error.message);
    expect(fresh.repository.read(projectId, canvasRunIdFor("high"))?.jobs[0]?.errorCode).toBe("provider_rejected");
    const explain = (message: string) => decideProblem(readGenerationFailureEvidence({ message, locale: "en" }));
    expect(explain(message)).toMatchObject({ titleKey: "generationCommon.sample.channelLimit", unchangedResend: "not-offered" });
    expect(explain(routeMessage).titleKey).not.toBe("generationCommon.sample.channelLimit");
    expect(posts()).toHaveLength(2);
    const task = await submit(fresh, "manual", finalRequest("manual"));
    expect(task.id).not.toBe(restored.result.taskId);
    expect(posts().slice(1).map(call => call.body)).toEqual(["4k", "1080p"].map(resolution =>
      ({ model: "seedance-2.5", draft_task_id: restored.result.taskId, resolution })));
  });

  it("4k 在途时重启，另一档的点击仍附着原单，不重提", async () => {
    const { fresh, finalRequest } = await makeSample(restart());
    queryState = "polling";
    const first = await submit(fresh, "high", finalRequest("high", "4k"));
    await poll(fresh, "high");
    expect(await submit(restart(), "other", finalRequest("other"))).toMatchObject({ id: first.id });
    expect(posts()).toHaveLength(2);
    expect(posts()[1].body).toMatchObject({ resolution: "4k" });
  });

  it.each(["polling", "missing"] as const)("样片后台结案；高清在 %s 时重启，再点出高清附着原单", async (state) => {
    const { fresh, restored, finalRequest } = await makeSample(restart());
    const first = await submit(fresh, "hd", finalRequest("hd"));
    queryState = state;
    if (state === "missing") {
      fresh.runs.releaseSender(fresh.senderId);
      await vi.waitFor(() => expect(fresh.repository.read(projectId, canvasRunIdFor("hd"))?.jobs[0]?.errorCode).toBe("output_retrieval_failed"));
    } else {
      await poll(fresh, "hd");
      expect(fresh.repository.read(projectId, canvasRunIdFor("hd"))?.jobs[0]?.status).toBe("polling");
    }
    const next = restart();
    expect(await submit(next, "another-click", finalRequest("another-click"))).toMatchObject({ id: first.id });
    expect(posts()).toHaveLength(2);
    queryState = "complete";
    const complete = await poll(next, "another-click");
    const reboot = restart();
    expect(await poll(reboot, "hd")).toEqual(complete);
    const hd = land(restored, complete);
    expect(hd.result).toMatchObject({ versionNo: 2, durationSeconds: 5.25, provenance: { cost: { amount: 9, currency: "credits", unit: "actual" } } });
    expect(isSampleFinalResult(hd.result)).toBe(true);
    expect(finalsMadeFrom(hd, restored.result.taskId!)).toEqual([hd.result]);
    await expect(submit(reboot, "no-consent", finalRequest("no-consent"))).rejects.toMatchObject({ reason: "resend_confirmation_required" });
    expect(posts().map(call => call.body)).toEqual([expect.objectContaining({ draft: true }),
      { model: "seedance-2.5", draft_task_id: restored.result.taskId, resolution: "1080p" }]);
  });

  it("在同一会话确认再出高清，复用第二版且只付一笔高清", async () => {
    const { fresh, restored, finalRequest } = await makeSample(restart());
    await submit(fresh, "hd", finalRequest("hd"));
    const hd = land(restored, await poll(fresh, "hd"));
    await expect(submit(fresh, "repeat", finalRequest("repeat"))).rejects.toMatchObject({ reason: "resend_confirmation_required" });
    const confirmed = await submit(fresh, "confirmed", finalRequest("confirmed"), fresh.resendDecisionFor(nodeId));
    expect(posts()).toHaveLength(2);
    const reused = land({ ...hd, result: restored.result }, confirmed);
    expect(reused.result.id).toBe(hd.result.id);
    expect(reused.result.versionNo).toBe(2);
    expect(reused.history).toHaveLength(2);
  });

  it.each(["hd", "fhd"])("FLUX 样片重开后用原任务号出 %s，另一档在途点击不再付费下单", async (resolution) => {
    const host = restart();
    const key = "flux-3-video-sample";
    const draft = { ...node(), meta: { ...meta, modelKey: key, archetype: { id: key, modeId: "t2v" } } };
    const receipt = await submit(host, "flux-draft", buildCatalogTaskRequest(draft).request);
    expect(posts()[0].body).toMatchObject({ model: "flux-3-video", draft: true, resolution: "hd" });
    host.runs.releaseSender(host.senderId);
    await vi.waitFor(() => expect(host.settled.map(n => n.runRecordId)).toContain("flux-draft"));
    const fresh = restart();
    const restored = land(draft, await poll(fresh, "flux-draft"));
    const sample = sampleFactsOf(restored, restored.result)!;
    expect(sample).toMatchObject({ modelKey: key, draftTaskId: receipt.id, vendorKey: vendor });
    const final = (target: string) => {
      const sampleFinal = { draftTaskId: sample.draftTaskId, resolution: target };
      // 用户后来把节点切回了另一款模型，成片仍归样片那一行。
      const execution = sampleFinalExecutionNode({ ...restored, meta }, sample, sampleFinal);
      return buildCatalogTaskRequest(execution, { sampleFinal }).request;
    };
    expect(() => final("4k")).toThrow();
    queryState = "polling";
    const accepted = await submit(fresh, "flux-final", final(resolution));
    await poll(fresh, "flux-final");
    const other = resolution === "hd" ? "fhd" : "hd";
    expect(await submit(restart(), "flux-reopen", final(other))).toMatchObject({ id: accepted.id });
    expect(posts().slice(1).map(call => call.body)).toEqual([
      { model: "flux-3-video", draft_from_task_id: receipt.id, resolution },
    ]);
  });
});
