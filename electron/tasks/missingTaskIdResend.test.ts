// 供应商收了单、回了话，结果以后问不到（没给任务号，或没配查询步）：这一单是「不知道出没出来、可能扣过费」，再发要先问。
// 真提交出口 → 真画布传输 → 真 runtime.runTask；只有供应商那一头的 HTTP 是桩。
import { afterEach, describe, expect, it, vi } from "vitest";

const userData = vi.hoisted(() => ({ root: "" }));
let restore = () => {};
vi.mock("electron", () => ({
  app: { getPath: () => userData.root, getAppPath: () => process.cwd() },
  safeStorage: { isEncryptionAvailable: () => true, encryptString: (value: string) => Buffer.from(value), decryptString: (value: Buffer) => value.toString() },
  webContents: { getAllWebContents: () => [] },
}));

import { expectUnconfirmed, jobOf, runId, scope } from "./__tests__/acceptedScriptStallTestUtils";
import { setupCanvasShots } from "../capabilityCore/canvasShotTestUtils";
import { lazyCanvasTransport } from "../capabilityCore/canvasTransportProvider";
import { buildWorld } from "../../tests/world";
import { makeApiKeyRecordFromPlain } from "../catalog/secrets";
import { runTask } from "../runtime";
import { readCatalog } from "../catalog/catalogStore";
import { deriveProductionShotState } from "../shared/productionShotPhase";
import { isMissingTaskId } from "../shared/nomiErrorCodes";
import { readGenerationFailureEvidence } from "../shared/generationFailureDetect";
import { decideProblem } from "../shared/observability/errorTaxonomy";
import { unaskableAcceptance } from "./unaskableAcceptance";
import { approvedSend } from "./approvedRunTestUtils";

const CREATE = { method: "POST", path: "/create", body: { prompt: "{{request.prompt}}" }, response_mapping: { status: "status" } };
const QUERY = { method: "GET", path: "/tasks/{{providerMeta.task_id}}", response_mapping: { status: "status" } };

/** 按主人函数造世界：一家中转（或本机 ComfyUI）、一个图片模型；route 决定它走哪种发法。 */
function seed(vendorKey: string, route: "create+query" | "create" | "none") {
  const at = new Date().toISOString();
  const world = buildWorld({
    projects: [], builtinSeeds: false,
    encryptedApiKeys: { [vendorKey]: makeApiKeyRecordFromPlain("test-key", vendorKey, true, at, at) },
    catalog: {
      vendors: [{ key: vendorKey, name: vendorKey, enabled: true, authType: "bearer", baseUrlHint: "https://missing-id.example.test" }],
      models: [{ vendorKey, modelKey: "img-model", kind: "image", enabled: true }],
      // "none"：模型只声明了改图那条发法，文生图找不到接口映射，走兜底发法。
      mappings: [{ vendorKey, modelKey: "img-model", taskKind: route === "none" ? "image_edit" : "text_to_image", name: "m", create: CREATE,
        ...(route === "create+query" ? { query: QUERY } : {}) }],
    },
  });
  userData.root = world.userDataDir;
  restore = world.activate();
}

function reply(body: unknown, status = 200) {
  const fetchFn = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", fetchFn);
  return fetchFn;
}

afterEach(() => { vi.unstubAllGlobals(); restore(); });

// 每一行是一种改之前的写法（都会让人点重试就再扣一次钱）：谁再这么写，点名的那一条红。
const OLD_WRITINGS = [
  { never: "有查询步、没给单号，就当场记失败", route: "create+query", answer: { status: "IN_QUEUE" }, noId: true },
  { never: "没配查询步、没给单号，就收下等下一轮记失败", route: "create", answer: { status: "IN_QUEUE" }, noId: true },
  { never: "兜底发法没给单号，就收下等下一轮记失败", route: "none", answer: { status: "IN_QUEUE" }, noId: true },
  { never: "给了单号但没配查询步，就收下等下一轮记失败", route: "create", answer: { id: "up-1", status: "IN_QUEUE" }, noId: false },
  { never: "兜底发法给了单号，就收下等下一轮记失败", route: "none", answer: { id: "up-1", status: "IN_QUEUE" }, noId: false },
] as const;

describe("收了单、结果以后问不到", () => {
  it.each(OLD_WRITINGS)("别再写成：$never", async ({ route, answer, noId }) => {
    seed("acme", route);
    const fetchFn = reply(answer);
    const fx = setupCanvasShots({ transport: lazyCanvasTransport() });

    await expect(fx.submit("node-1", "rr-1")).rejects.toThrow("submission-unknown");

    expectUnconfirmed(fx);
    const job = jobOf(fx);
    expect(job.providerTaskId || "").toBe("");
    // 记在 Job 上的那句话决定卡、分镜表、任务中心说什么；「没给单号」只在真没给的时候说。
    const run = fx.repository.read(scope.projectId, runId)!;
    const shown = deriveProductionShotState(run, run.generationPlan!.candidate.candidateId)?.failureMessage;
    expect(job.errorMessage).toContain("NOMI_ERR::submission-unknown::");
    expect(isMissingTaskId(shown)).toBe(noId);
    expect(decideProblem(readGenerationFailureEvidence({ message: shown!, locale: "zh-CN" })).reason)
      .toMatchObject({ key: `generationCommon.observability.error.submissionUnknown.${noId ? "reason_noTaskId" : "reason"}` });
    expect(shown).toContain(noId ? "创建接口" : "up-1");
    await expect(fx.submit("node-1", "rr-2")).rejects.toThrow();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("回话里已经带着结果，可模型声明的读法只看得见进行中：照收，不拦", () => {
    seed("acme", "create");
    const { vendors, models, mappings } = readCatalog();
    const create = { ...mappings[0].create, response_mapping: { status: "state" } };
    expect(unaskableAcceptance({ response: { state: "processing", data: [{ url: "https://cdn.example.test/a.png" }] },
      mapping: { ...mappings[0], create }, operation: create, request: { kind: "text_to_image", prompt: "x" },
      wantedKind: "image", vendor: vendors[0], model: models[0], apiKey: "test-key" })).toBeNull();
  });

  it("供应商明说余额不足：还是明白的失败，直接重试", async () => {
    seed("acme", "create+query");
    reply({ error: { message: "insufficient balance" } }, 402);
    const fx = setupCanvasShots({ transport: lazyCanvasTransport() });

    await expect(fx.submit("node-1", "rr-1")).rejects.toThrow("insufficient balance");

    expect(jobOf(fx)).toMatchObject({ status: "needs_attention", errorCode: "provider_rejected" });
    expect(fx.runs.resend.decideResend(scope)).toEqual({ action: "send" });
  });

  it("本机跑的不花钱：照旧直接算失败，不问钱", async () => {
    seed("comfyui-local", "create+query");
    reply({});

    const result = await runTask(...approvedSend({ vendor: "comfyui-local", request: { kind: "text_to_image", prompt: "x", extras: { modelKey: "img-model" } } }));

    expect(result.status).toBe("failed");
    expect(result.error).not.toContain("submission-unknown");
  });
});
