/**
 * 三个入口都经过真实目录、rendererBridge、runtime.runTask 和同一个回环 HTTP 服务。
 * 按每次调用分别数卡和 POST，包含返回前断线、重问和另开一单。
 * 局域网和公网是目录里的原始地址，只有 HTTP 传输改投测试服务器。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { reply, startTextUpstream } from "../tests/fixtures/textTasks/textUpstream";
import { buildWorld, type WorldSpec } from "../tests/world";
import { setMainWindow } from "./appWindowRegistry";
import { quoteSpendLine } from "./ai/onboarding/vendorPricePreview";
import { registerBrowserPromptExtractionIpc } from "./browser/prompt/browserPromptExtractionRun";
import { CANVAS_TEST_PROJECT, canvasTestRequest, setupCanvasShots } from "./capabilityCore/canvasShotTestUtils";
import { lazyCanvasTransport } from "./capabilityCore/canvasTransportProvider";
import { tryModel } from "./capabilityCore/modelOnboarding/tryModel";
import { CAPABILITY_APPLY_READY_CHANNEL, CAPABILITY_APPLY_REPLY_CHANNEL, RendererUnavailableError, setRendererTarget } from "./capabilityCore/rendererBridge";
import { readCatalog } from "./catalog/catalogStore";
import { COMFYUI_VENDOR_KEY } from "./catalog/types";
import { candidateLineageMeta, stagedVendorKey } from "./catalog/stagedVendorIdentity";
import { _resetComfyObjectInfoCacheForTest, fetchComfyuiObjectInfoIndex } from "./comfyuiObjectInfo";
import { createRuntimeIntegrationSessionService, integrationSessionRuntimeDependencies } from "./integrationCertification/integrationSessionRuntimeInstall";
import { OperationLedger } from "./integrationCertification/operationLedger";
import { runtimeBridge } from "./preload/runtimeBridge";
import { createProductionRunRepository } from "./productionRun/productionRunRepository";
import { createSubmissionIntent } from "./productionRun/submissionIntent";
import * as runtime from "./runtime";
import { PROMPT_EXTRACTION_SPEND_INTENT } from "./shared/contracts/browserPromptExtraction";
import { UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT } from "./shared/contracts/modelTrialSpend";
import { agreedPriceOf } from "./shared/contracts/vendorCharge";
import { registerTaskIpcHandlers } from "./tasks/taskIpcHandlers";

type Handler = (event: unknown, payload: unknown) => unknown;
vi.mock("./logging/logFiles", async (load) => ({
  ...await load<typeof import("./logging/logFiles")>(),
  createLogFileSink: () => ({ append() {} }),
}));

const ipc = vi.hoisted(() => ({
  handles: new Map<string, Handler>(),
  listeners: new Map<string, Handler>(),
}));
vi.mock("electron", () => ({
  app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd(), on() {} },
  ipcMain: {
    handle: (name: string, fn: Handler) => ipc.handles.set(name, fn),
    on: (name: string, fn: Handler) => ipc.listeners.set(name, fn),
  },
  ipcRenderer: {},
  BrowserWindow: { fromWebContents: () => mainWindow },
  webContents: { getAllWebContents: () => [] },
  safeStorage: { isEncryptionAvailable: () => false },
}));

// 认证成功回包带固定 PNG，省去与花钱路径无关的解码器。
vi.mock("./tasks/taskResultCertification", () => ({ certifyTaskOutputUrls: async () => [] }));

let upstream: Awaited<ReturnType<typeof startTextUpstream>>;
type Answer = "yes" | "no" | "close";
let answer: Answer;
let disconnect: boolean;
let expectedOrigin: string;
let objectInfo: Record<string, unknown> | undefined;
let canvasRuns: ReturnType<typeof setupCanvasShots>["runs"] | undefined;
const cards: string[] = [];
const frame = { routingId: 1, url: "file:///app/index.html", origin: "app://nomi" };
const sender = {
  id: 42, mainFrame: frame, getURL: () => frame.url, isDestroyed: () => false,
  once() {},
  send(channel: string, message: { id: number; op: string; payload: { intent: string } }) {
    expect([channel, message.op]).toEqual(["nomi:capability:apply", "spend.confirm"]);
    expect(upstream.requests.filter(({ method }) => method === "POST"), "确认前已派发").toHaveLength(0);
    cards.push(message.payload.intent);
    queueMicrotask(() => {
      if (answer === "close") return setRendererTarget(null);
      ipc.listeners.get(CAPABILITY_APPLY_REPLY_CHANNEL)!({ sender, senderFrame: frame },
        { id: message.id, ok: true, result: { confirmed: answer === "yes" } });
    });
  },
};
const mainWindow = { id: 1, webContents: sender, isDestroyed: () => false };
const modelKey = "test-image";
const revisionId = "revision-1";
const stagedKey = stagedVendorKey(COMFYUI_VENDOR_KEY, {}, revisionId);
const png = "data:image/png;base64," + fs.readFileSync(path.join(__dirname, "providerAdapter/__fixtures__/certification-media/valid.png"), "base64");
const lan = "http://192.168.1.42:8188";
const loopback = "http://127.0.0.1:8188";

function configure(catalog?: WorldSpec["catalog"]) {
  const world = buildWorld({ builtinSeeds: false, catalog, projects: [] });
  const restore = world.activate();
  onTestFinished(() => { restore(); world.cleanup(); });
  return world.settingsDir;
}

function configureImages(vendorKey: string, baseUrlHint: string, graph?: Record<string, { class_type: string; inputs: Record<string, unknown> }>) {
  const staged = vendorKey === stagedKey;
  const enabled = !staged;
  const vendor = { key: vendorKey, name: vendorKey, baseUrlHint, authType: "none" as const, enabled };
  const root = configure({
    vendors: staged ? [
      { ...vendor, key: COMFYUI_VENDOR_KEY, enabled: Boolean(graph) },
      { ...vendor, meta: candidateLineageMeta({
        vendorKey, isolated: true, revisionId, sourceVendorKey: COMFYUI_VENDOR_KEY, rootVendorKey: COMFYUI_VENDOR_KEY,
        supersededVendorKeys: [], modelPredecessors: {},
      }) },
    ] : [vendor],
    models: [{ vendorKey, modelKey, labelZh: modelKey, kind: "image", enabled,
      ...(staged ? { meta: { adapter: { state: "testing", runId: revisionId } } } : {}) },
      ...(staged && graph ? [{ vendorKey: COMFYUI_VENDOR_KEY, modelKey, labelZh: modelKey, kind: "image" as const, enabled: true }] : [])],
    mappings: (staged && graph ? [vendorKey, COMFYUI_VENDOR_KEY] : [vendorKey]).map(key => ({
      vendorKey: key, modelKey, id: `mapping-${key}`, name: "image", taskKind: "text_to_image", enabled: key === vendorKey ? enabled : true,
      create: { method: "POST", path: vendorKey === "example" ? "/jobs" : "/prompt", body: { prompt: graph || "{{request.prompt}}" },
        ...(graph ? { request_transform: "comfyui-prompt" } : {}),
        response_mapping: { task_id: "id", status: "status", image_url: "image.url" } },
      query: { method: "GET", path: "/jobs/{{providerMeta.task_id}}" },
    })),
  });
  const configured = readCatalog().vendors.find((vendor) => vendor.key === vendorKey);
  // 目录写入时会把空字符串规范化成 null，实际报价和派发都读这个值。
  expect(configured?.baseUrlHint).toBe(baseUrlHint || null);
  expectedOrigin = baseUrlHint || loopback;
  return root;
}

beforeAll(async () => {
  registerBrowserPromptExtractionIpc(async () => runtime);
  registerTaskIpcHandlers(async () => runtime, async () => {
    const runs = canvasRuns;
    if (!runs) throw new Error("unexpected canvas call");
    return {
      canvasOpenRuns: runs.canvasOpenRuns, decideCanvasResend: runs.resend.decideResend,
      consentCanvasShots: runs.consent, submitCanvasShot: runs.submit, pollCanvasShot: runs.poll,
      releaseCanvasShot: runs.release, withdrawCanvasShots: runs.withdraw, releaseCanvasShotSender: runs.releaseSender,
    };
  });
  upstream = await startTextUpstream("openai-compatible", ({ path }, index) => {
    if (path === "/v1/chat/completions") return reply.text("A harbor at dawn");
    if (path === "/object_info") return reply.http(objectInfo ? 200 : 503, objectInfo || {});
    if (disconnect) return reply.reset();
    if (path === "/prompt") return reply.http(200, { id: `workflow-${index}`, status: "succeeded", image: { url: png } });
    return reply.http(200, { id: `job-${index}`, status: "queued" });
  });
});
beforeEach(() => {
  const fetch = globalThis.fetch;
  vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== expectedOrigin) throw new Error(`Unexpected provider: ${url.origin}`);
    return fetch(upstream.origin + url.pathname + url.search, init);
  });

  setMainWindow(mainWindow as never);
  setRendererTarget(sender as never);
  ipc.listeners.get(CAPABILITY_APPLY_READY_CHANNEL)!({ sender, senderFrame: frame }, { ready: true });
  expectedOrigin = upstream.origin;
  answer = "yes";
  disconnect = false;
  objectInfo = undefined;
  canvasRuns = undefined;
  cards.length = upstream.requests.length = 0;
});
afterEach(() => {
  setRendererTarget(null);
  setMainWindow(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  _resetComfyObjectInfoCacheForTest();
});
afterAll(() => upstream?.close());

function check(label: string, intents: string[], posts: string[]) {
  const received = upstream.requests.map(({ method, path }) => `${method} ${path}`);
  console.info(label, JSON.stringify({ cards: cards.length, intents: cards, requests: received.length, received }));
  expect(cards).toEqual(intents);
  expect(received.filter((request) => request !== "GET /object_info")).toEqual(posts.map((path) => `POST ${path}`));
  cards.length = upstream.requests.length = 0;
}

describe("付费入口对照", () => {
  it.each(["yes", "no", "close"] as const)("读图 %s", async (decision) => {
    configure({
      vendors: [{ key: "example", baseUrlHint: upstream.baseURL, providerKind: "openai-compatible", authType: "none" }],
      models: [{ vendorKey: "example", modelKey, kind: "text" }],
    });
    answer = decision;
    const run = ipc.handles.get("browser:prompt-extraction:run")!;
    const result = run({ sender, senderFrame: frame }, {
      vendor: "example", modelKey, prompt: "Describe", imageUrl: png, mode: "style", projectId: null,
      pageUrl: "https://example.invalid/page", imageSourceUrl: "https://example.invalid/poster.png",
    });
    if (decision === "close") await expect(result).rejects.toBeInstanceOf(RendererUnavailableError);
    else await expect(result).resolves.toMatchObject({ outcome: decision === "yes" ? "done" : "not-confirmed" });
    check(`读图 ${decision}`, [PROMPT_EXTRACTION_SPEND_INTENT], decision === "yes" ? ["/v1/chat/completions"] : []);
  });

  it.each([loopback, lan, "https://cloud.example.com", ""])("认证 baseUrlHint=%j", async (baseUrlHint) => {
    const root = configureImages(stagedKey, baseUrlHint);
    const service = createRuntimeIntegrationSessionService({
      ...integrationSessionRuntimeDependencies(),
      filePath: path.join(root, "sessions.json"), comfyOperationLedger: new OperationLedger(path.join(root, "operations.json")),
      certification: {
        analyzeComfyWorkflow: async () => ({ ok: true, analysis: {} }),
        stageComfyWorkflow: () => ({ vendorKey: stagedKey, revisionId, modelKey, taskKind: "text_to_image" }),
        prepareComfyWorkflow: () => ({ binding: { images: [] } }),
      } as never,
    });
    const host = "codex";
    const session = service.begin({ kind: "comfyui-workflow", name: "Workflow", baseUrl: baseUrlHint }, host);
    const graph = JSON.stringify({ "1": { class_type: "SaveImage", inputs: { filename_prefix: "result" } } });
    const workflow = service.submitWorkflow(session.id, session.revision, host, graph, { outputNodeId: "1", outputKind: "image" });
    const ready = service.resolveInput(session.id, workflow.revision, host, {});
    const result = await service.start(session.id, ready.revision, host, "one-attempt");
    expect(result.stage, JSON.stringify(result)).toBe("completed");
    check(`认证 baseUrlHint=${JSON.stringify(baseUrlHint)}`, [], ["/prompt"]);
  });

  it.each([
    { label: "built-in", base: loopback, node: "SaveImage", definition: { python_module: "nodes" }, paid: false },
    { label: "custom", base: loopback, node: "CustomSave", definition: { python_module: "custom_nodes.save" }, paid: false },
    { label: "LAN", base: lan, node: "SaveImage", definition: { python_module: "nodes" }, paid: false },
    { label: "Partner", base: lan, node: "PartnerImage", definition: { api_node: true }, paid: true },
  ])("first ComfyUI canvas send and certification read the $label price facts", async ({ label, base, node, definition, paid }) => {
    const graph = { "1": { class_type: node, inputs: { filename_prefix: "result" } } };
    const root = configureImages(stagedKey, base, graph);
    objectInfo = { [node]: definition };
    const connectedAt = Date.now();
    await fetchComfyuiObjectInfoIndex(base);
    canvasRuns = setupCanvasShots({ vendorKey: COMFYUI_VENDOR_KEY, transport: lazyCanvasTransport(),
      quote: (input) => agreedPriceOf(quoteSpendLine(input, readCatalog("shared")).price) }).runs;
    const event = { sender, senderFrame: frame };
    const run = ipc.handles.get("nomi:tasks:canvas-submit")!;
    let attempt = 0;
    const canvasSend = async (decision: "yes" | "no") => {
      answer = decision;
      const nodeId = `canvas-${++attempt}`;
      const runRecordId = `click-${attempt}`;
      const payload = {
        projectId: CANVAS_TEST_PROJECT, nodeId, runRecordId, vendor: COMFYUI_VENDOR_KEY,
        request: canvasTestRequest(nodeId, "generate", { modelKey, idempotencyKey: runRecordId }),
      };
      const result = await run(event, payload);
      const declined = paid && decision === "no";
      check(`${label} canvas ↑ ${decision}`, paid ? ["generation"] : [], declined ? [] : ["/prompt"]);
      if (declined) expect(result).toMatchObject({ stoppedInQueue: true });
      else {
        await run(event, payload);
        check(`${label} canvas ↑ replay`, [], []);
      }
    };
    await canvasSend(paid ? "no" : "yes");
    vi.setSystemTime(connectedAt + 120_000);
    objectInfo = undefined;
    await canvasSend("yes");

    answer = paid ? "no" : "yes";
    const service = createRuntimeIntegrationSessionService({
      ...integrationSessionRuntimeDependencies(),
      filePath: path.join(root, "sessions.json"), comfyOperationLedger: new OperationLedger(path.join(root, "operations.json")),
      certification: {
        analyzeComfyWorkflow: async () => ({ ok: true, analysis: {} }),
        stageComfyWorkflow: () => ({ vendorKey: stagedKey, revisionId, modelKey, taskKind: "text_to_image" }),
        prepareComfyWorkflow: () => ({ binding: { images: [] } }),
      } as never,
    });
    const session = service.begin({ kind: "comfyui-workflow", name: "Workflow", baseUrl: base }, "codex");
    const workflow = service.submitWorkflow(session.id, session.revision, "codex", JSON.stringify(graph), { outputNodeId: "1", outputKind: "image" });
    const ready = service.resolveInput(session.id, workflow.revision, "codex", {});
    const checked = await service.start(session.id, ready.revision, "codex", "first-certification");
    expect(checked.stage, JSON.stringify(checked)).toBe(paid ? "failed" : "completed");
    check(`${label} certification`, paid ? ["generation"] : [], paid ? [] : ["/prompt"]);
  });

  function trial(mode: "request" | "direct", newAttemptOf?: string) {
    return tryModel({ runTask: runtime.runTask, approvalPolicy: () => ({ mode }) },
      { vendorKey: readCatalog().models[0].vendorKey, modelKey, prompt: "harbor", newAttemptOf });
  }

  it("普通试模型", async () => {
    configureImages("example", upstream.origin);
    const result = await trial("request");
    check("试模型 普通", ["generation"], ["/jobs"]);
    expect(result).toMatchObject({ code: "still_processing" });
  });

  it.each([false, true])("全自动首单及另开新单，原单未知=%s", async (unknown) => {
    configureImages("example", upstream.origin);
    disconnect = unknown;
    const original = await trial("direct");
    const code = unknown ? "submission_unknown" : "still_processing";
    check(`试模型 全自动首单 ${code}`, [], ["/jobs"]);
    const first = { code, submission: { attemptId: "attempt-1", accepted: unknown ? "unknown" : "accepted" } };
    expect(original).toMatchObject(first);
    disconnect = false;
    const replay = await trial("direct");
    check(`试模型 核对原单 ${code}`, [], []);
    expect(replay).toMatchObject(first);
    const next = await trial("direct", "attempt-1");
    check(`试模型 显式新单 原单=${code}`, [unknown ? UNCERTAIN_PRIOR_TRIAL_SPEND_INTENT : "generation"], ["/jobs"]);
    expect(next).toMatchObject({ code: "still_processing", submission: { attemptId: "attempt-2", accepted: "accepted" } });
  });

  it.each([loopback, lan])("普通试 ComfyUI %s", async (baseUrlHint) => {
    configureImages(COMFYUI_VENDOR_KEY, baseUrlHint);
    const result = await trial("request");
    check(`试模型 ComfyUI 普通 ${baseUrlHint}`, [], ["/prompt"]);
    expect(result).toMatchObject({ ok: true });
  });

  it("认领未答时的审批事件与审批账", () => {
    const root = configure();
    const scope = ["model-trial", "example", modelKey];
    const claimed = createSubmissionIntent({ root, scope }).claim({
      vendor: "example", model: modelKey, kind: "text_to_image", prompt: "harbor", params: {}, spendDecidedBy: "user",
    });
    if (!claimed.owned) throw new Error("no initial claim");
    const repo = createProductionRunRepository({ projectDirResolver: () => root });
    const id = claimed.receipt.intentId;
    const events = repo.readEvents("app-executions", id);
    const approvals = repo.readApprovals("app-executions", id);
    const records = events.filter(({ type }) => type === "approval.recorded");
    console.info("认领未答", JSON.stringify({ approvalEvents: records.length, approvals: approvals.length }));
    expect(repo.read("app-executions", id)?.jobs[0].jobId).toBe(claimed.job.jobId);
    expect({ records: records.length, approvals: approvals.length }).toEqual({ records: 0, approvals: 0 });
    check("认领未答", [], []);
  });

  it("主进程和 preload 的 grant-spend 入口", () => {
    expect(ipc.handles.has("nomi:tasks:run")).toBe(true);
    expect(runtimeBridge.tasks.run).toBeTypeOf("function");
    const grant = { ipc: ipc.handles.has("nomi:tasks:grant-spend"), preload: "grantSpend" in runtimeBridge.tasks };
    console.info("grant-spend", JSON.stringify(grant));
    expect(grant).toEqual({ ipc: false, preload: false });
  });
});
